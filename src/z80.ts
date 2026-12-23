/**
 * Z80 CPU Emulator for MSX BASIC machine-code routines (BLOAD / DEFUSR / USR / CALL).
 * Supports standard Z80 opcodes, CB/ED/DD/FD/DDCB/FDCB prefixes, shadow registers,
 * shared 64KB RAM, I/O ports, and MSX BIOS call interception.
 */

export const FLAG_C = 0x01;
export const FLAG_N = 0x02;
export const FLAG_PV = 0x04;
export const FLAG_3 = 0x08;
export const FLAG_H = 0x10;
export const FLAG_5 = 0x20;
export const FLAG_Z = 0x40;
export const FLAG_S = 0x80;

export interface Z80Bus {
  ram: Uint8Array;
  readPort(port: number): number;
  writePort(port: number, val: number): void;
  /** Optional custom memory read (e.g. Page 0 ROM/RAM banking via PPI &HA8 and secondary slot &HFFFF). */
  readMem?(addr: number): number;
  /** Optional custom memory write (e.g. Page 0 ROM/RAM banking via PPI &HA8 and secondary slot &HFFFF). */
  writeMem?(addr: number, val: number): void;
  /** Optional check whether Page 0 (0x0000..0x3FFF) currently maps MSX Main ROM (default: true). */
  isPage0Rom?(): boolean;
  /**
   * Called when PC enters the MSX BIOS region (< 0x4000).
   * Return true if the BIOS routine was handled (the CPU will then execute RET),
   * or 'wait' to yield the frame slice and retry on the next 60Hz tick (e.g. blocking CHGET).
   */
  handleBiosCall(addr: number, cpu: Z80Cpu): boolean | 'wait';
  /**
   * Optional system-call interceptor for BDOS (&HF37D / &H0005) and Page 1 ROM (&H4000..&H7FFF).
   * - 'handled': handled, pop return address and continue
   * - 'return_to_host': terminate subroutine cleanly back to BASIC
   * - 'unhandled': unimplemented ROM call, pop return address (or terminate if stack empty)
   * - 'pass': execute Z80 instruction at PC normally
   */
  handleSystemCall?(addr: number, cpu: Z80Cpu): 'handled' | 'unhandled' | 'return_to_host' | 'wait' | 'pass';
  /** Optional debug hook fired when an unimplemented/unknown Z80 opcode is encountered. */
  onUnknownOpcode?(pc: number, bytes: number[], step: number, cpu: Z80Cpu): void;
  /** Optional debug hook fired when PC enters the BIOS region (< 0x4000) without a handler. */
  onUnhandledBiosCall?(addr: number, step: number, cpu: Z80Cpu): void;
  /** Optional debug hook fired when the CPU executes a long run of NOPs (0x00) in zeroed memory. */
  onNopSlide?(pc: number, step: number, cpu: Z80Cpu, aborted: boolean): void;
  /** Optional check for a pending maskable /INT (e.g. VBlank) to deliver as soon as IFF1 becomes true. */
  hasPendingInterrupt?(): boolean;
  /** Optional handler invoked to service a pending maskable /INT when IFF1 is enabled (outside EI delay). */
  serviceInterrupt?(cpu: Z80Cpu): void;
}

const SZP_TABLE = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let f = 0;
  if (i === 0) f |= FLAG_Z;
  if (i & 0x80) f |= FLAG_S;
  f |= i & (FLAG_3 | FLAG_5);
  let parity = 0;
  for (let b = 0; b < 8; b++) {
    if (i & (1 << b)) parity ^= 1;
  }
  if (parity === 0) f |= FLAG_PV;
  SZP_TABLE[i] = f;
}

const CALL_RETURN_SENTINEL = 0xfffe;

export type Z80SliceStatus = 'running' | 'returned' | 'vsync_halt' | 'halted';

export interface Z80SliceResult {
  steps: number;
  status: Z80SliceStatus;
  finalPc?: number;
  finalRegs?: string;
  finalOps?: string;
}

export class Z80Cpu {
  public a = 0;
  public f = 0;
  public b = 0;
  public c = 0;
  public d = 0;
  public e = 0;
  public h = 0;
  public l = 0;

  // Shadow registers
  public a_ = 0;
  public f_ = 0;
  public b_ = 0;
  public c_ = 0;
  public d_ = 0;
  public e_ = 0;
  public h_ = 0;
  public l_ = 0;

  // Index & control registers
  public ix = 0;
  public iy = 0;
  public sp = 0xf180;
  public pc = 0;
  public i = 0;
  public r = 0;
  public iff1 = false;
  public iff2 = false;
  private eiDelay = false;
  public im = 1;
  public halted = false;
  public stepCount = 0;
  public extraBiosSteps = 0;

  private lastUnhandledBiosPc = -2;
  private inInterruptHook = false;
  private hookEntryAddr = -1;
  private hookFirstTarget = -1;
  private hookFirstTargetSp = -1;
  private hookFirstTargetVisits = 0;
  private entrySp = 0xf180;
  private consecutiveNops = 0;
  private nopSlideCount = 0;
  private recentPcs = new Uint16Array(32);
  private recentIdx = 0;
  private recentCount = 0;
  private bus: Z80Bus;

  constructor(bus: Z80Bus) {
    this.bus = bus;
  }

  public reset(): void {
    this.a = 0;
    this.f = 0;
    this.b = 0;
    this.c = 0;
    this.d = 0;
    this.e = 0;
    this.h = 0;
    this.l = 0;
    this.a_ = 0;
    this.f_ = 0;
    this.b_ = 0;
    this.c_ = 0;
    this.d_ = 0;
    this.e_ = 0;
    this.h_ = 0;
    this.l_ = 0;
    this.ix = 0;
    this.iy = 0;
    this.sp = 0xf180;
    this.pc = 0;
    this.i = 0;
    this.r = 0;
    this.iff1 = false;
    this.iff2 = false;
    this.eiDelay = false;
    this.im = 1;
    this.halted = false;
    this.stepCount = 0;
    this.extraBiosSteps = 0;
    this.lastUnhandledBiosPc = -2;
    this.inInterruptHook = false;
    this.entrySp = 0xf180;
    this.consecutiveNops = 0;
    this.nopSlideCount = 0;
    this.recentIdx = 0;
    this.recentCount = 0;
  }

  public exportState() {
    return {
      a: this.a, f: this.f, b: this.b, c: this.c, d: this.d, e: this.e, h: this.h, l: this.l,
      a_: this.a_, f_: this.f_, b_: this.b_, c_: this.c_, d_: this.d_, e_: this.e_, h_: this.h_, l_: this.l_,
      ix: this.ix, iy: this.iy, sp: this.sp, pc: this.pc,
      i: this.i, r: this.r, iff1: this.iff1, iff2: this.iff2, im: this.im, halted: this.halted,
    };
  }

  public importState(s: {
    a: number; f: number; b: number; c: number; d: number; e: number; h: number; l: number;
    a_: number; f_: number; b_: number; c_: number; d_: number; e_: number; h_: number; l_: number;
    ix: number; iy: number; sp: number; pc: number;
    i: number; r: number; iff1: boolean; iff2: boolean; im: number; halted: boolean;
  }): void {
    this.a = s.a & 0xff; this.f = s.f & 0xff;
    this.b = s.b & 0xff; this.c = s.c & 0xff;
    this.d = s.d & 0xff; this.e = s.e & 0xff;
    this.h = s.h & 0xff; this.l = s.l & 0xff;
    this.a_ = s.a_ & 0xff; this.f_ = s.f_ & 0xff;
    this.b_ = s.b_ & 0xff; this.c_ = s.c_ & 0xff;
    this.d_ = s.d_ & 0xff; this.e_ = s.e_ & 0xff;
    this.h_ = s.h_ & 0xff; this.l_ = s.l_ & 0xff;
    this.ix = s.ix & 0xffff; this.iy = s.iy & 0xffff;
    this.sp = s.sp & 0xffff; this.pc = s.pc & 0xffff;
    this.i = s.i & 0xff; this.r = s.r & 0xff;
    this.iff1 = Boolean(s.iff1); this.iff2 = Boolean(s.iff2);
    this.eiDelay = false;
    this.im = s.im & 0x03;
    this.halted = Boolean(s.halted);
    this.inInterruptHook = false;
    this.consecutiveNops = 0;
    this.nopSlideCount = 0;
    this.entrySp = this.sp;
  }

  public getRecentTrace(maxEntries = 4): Array<{ pc: number; bytes: number[] }> {
    const count = Math.min(maxEntries, this.recentCount);
    const out: Array<{ pc: number; bytes: number[] }> = [];
    for (let i = count; i > 0; i--) {
      const idx = (this.recentIdx - i + 32) & 31;
      const pc = this.recentPcs[idx];
      out.push({
        pc,
        bytes: [this.read8(pc), this.read8((pc + 1) & 0xffff), this.read8((pc + 2) & 0xffff)],
      });
    }
    return out;
  }

  // ---------- 16-bit Register Accessors ----------

  public get af(): number {
    return (this.a << 8) | this.f;
  }
  public set af(v: number) {
    this.a = (v >> 8) & 0xff;
    this.f = v & 0xff;
  }

  public get bc(): number {
    return (this.b << 8) | this.c;
  }
  public set bc(v: number) {
    this.b = (v >> 8) & 0xff;
    this.c = v & 0xff;
  }

  public get de(): number {
    return (this.d << 8) | this.e;
  }
  public set de(v: number) {
    this.d = (v >> 8) & 0xff;
    this.e = v & 0xff;
  }

  public get hl(): number {
    return (this.h << 8) | this.l;
  }
  public set hl(v: number) {
    this.h = (v >> 8) & 0xff;
    this.l = v & 0xff;
  }

  // ---------- Memory & Stack Helpers ----------

  public read8(addr: number): number {
    const a = addr & 0xffff;
    if (this.bus.readMem) {
      return this.bus.readMem(a) & 0xff;
    }
    return this.bus.ram[a];
  }

  public write8(addr: number, val: number): void {
    const a = addr & 0xffff;
    if (this.bus.writeMem) {
      this.bus.writeMem(a, val & 0xff);
      return;
    }
    // MSX Main ROM occupies 0x0000..0x3FFF; ignore writes to ROM area
    if (a < 0x4000) return;
    this.bus.ram[a] = val & 0xff;
  }

  public read16(addr: number): number {
    const lo = this.read8(addr);
    const hi = this.read8(addr + 1);
    return lo | (hi << 8);
  }

  public write16(addr: number, val: number): void {
    this.write8(addr, val & 0xff);
    this.write8(addr + 1, (val >> 8) & 0xff);
  }

  private fetch8(): number {
    const v = this.read8(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return v;
  }

  private fetchSigned8(): number {
    const v = this.fetch8();
    return v >= 0x80 ? v - 0x100 : v;
  }

  private fetch16(): number {
    const lo = this.fetch8();
    const hi = this.fetch8();
    return lo | (hi << 8);
  }

  public push16(val: number): void {
    this.sp = (this.sp - 1) & 0xffff;
    this.write8(this.sp, (val >> 8) & 0xff);
    this.sp = (this.sp - 1) & 0xffff;
    this.write8(this.sp, val & 0xff);
  }

  public pop16(): number {
    const lo = this.read8(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    const hi = this.read8(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    return lo | (hi << 8);
  }

  // ---------- Top-Level Subroutine Execution ----------

  public beginSubroutine(startAddr: number, initialSp = 0xf180): void {
    this.halted = false;
    this.stepCount = 0;
    this.extraBiosSteps = 0;
    this.lastUnhandledBiosPc = -2;
    this.inInterruptHook = false;
    this.consecutiveNops = 0;
    this.nopSlideCount = 0;
    this.recentIdx = 0;
    this.recentCount = 0;
    // MSX BASIC enters USR / BLOAD,R / CALL with interrupts enabled (EI)
    this.iff1 = true;
    this.iff2 = true;
    this.eiDelay = false;
    const safeSp = initialSp & 0xffff;
    this.sp = safeSp;
    this.entrySp = safeSp;
    this.push16(CALL_RETURN_SENTINEL);
    this.pc = startAddr & 0xffff;
  }

  public stepSlice(maxSteps: number): Z80SliceResult {
    let sliceSteps = 0;
    const diGraceLimit = !this.inInterruptHook ? maxSteps + 64 : maxSteps;
    while (
      sliceSteps < maxSteps ||
      (!this.inInterruptHook && !this.iff1 && sliceSteps < diGraceLimit)
    ) {
      if (this.pc === CALL_RETURN_SENTINEL) {
        return { steps: sliceSteps, status: 'returned' };
      }
      // Break self-chained interrupt hooks (e.g. a resident FM driver reloaded at the same address
      // that copied its own JP/CALL/RST 30h vector into OLD_TIMI and chains back to itself).
      if (this.inInterruptHook && sliceSteps > 0) {
        if (sliceSteps > 2 && this.pc === this.hookEntryAddr) {
          this.pc = CALL_RETURN_SENTINEL;
          return { steps: sliceSteps, status: 'returned' };
        }
        if (this.hookFirstTarget >= 0 && this.pc === this.hookFirstTarget) {
          if (this.hookFirstTargetVisits === 0) {
            this.hookFirstTargetSp = this.sp;
            this.hookFirstTargetVisits = 1;
          } else {
            this.hookFirstTargetVisits++;
            if (this.sp >= this.hookFirstTargetSp || this.hookFirstTargetVisits >= 3) {
              this.pc = CALL_RETURN_SENTINEL;
              return { steps: sliceSteps, status: 'returned' };
            }
          }
        }
      }
      if (this.halted) {
        if (this.iff1) {
          if (!this.inInterruptHook && this.bus.hasPendingInterrupt?.()) {
            this.halted = false;
            this.bus.serviceInterrupt?.(this);
            continue;
          }
          // EI + HALT waits for next 60Hz VBlank interrupt, then resumes after HALT
          this.halted = false;
          return { steps: sliceSteps, status: 'vsync_halt' };
        }
        return { steps: sliceSteps, status: 'halted' };
      }
      // Deliver a pending level-triggered VBlank /INT as soon as interrupts are enabled (past 1-instr EI shadow)
      if (!this.inInterruptHook && this.iff1 && !this.eiDelay && this.bus.hasPendingInterrupt?.()) {
        this.bus.serviceInterrupt?.(this);
      }
      if (this.bus.handleSystemCall) {
        this.extraBiosSteps = 0;
        const sysRes = this.bus.handleSystemCall(this.pc, this);
        if (sysRes === 'handled') {
          this.eiDelay = false;
          this.pc = this.pop16();
          this.lastUnhandledBiosPc = -2;
          this.consecutiveNops = 0;
          const cost = 1 + this.extraBiosSteps;
          this.extraBiosSteps = 0;
          sliceSteps += cost;
          this.stepCount += cost;
          continue;
        }
        if (sysRes === 'wait') {
          return { steps: sliceSteps, status: 'vsync_halt' };
        }
        if (sysRes === 'return_to_host') {
          this.pc = CALL_RETURN_SENTINEL;
          return { steps: sliceSteps, status: 'returned' };
        }
        if (sysRes === 'unhandled') {
          this.eiDelay = false;
          this.consecutiveNops = 0;
          if (this.sp >= this.entrySp) {
            this.pc = CALL_RETURN_SENTINEL;
            return { steps: sliceSteps, status: 'returned' };
          }
          const retAddr = this.pop16();
          this.pc = retAddr === 0x0000 ? CALL_RETURN_SENTINEL : retAddr;
          sliceSteps++;
          this.stepCount++;
          continue;
        }
      }
      if (this.pc < 0x4000 && (this.bus.isPage0Rom ? this.bus.isPage0Rom() : true)) {
        this.extraBiosSteps = 0;
        const biosRes = this.bus.handleBiosCall(this.pc, this);
        if (biosRes === 'wait') {
          return { steps: sliceSteps, status: 'vsync_halt' };
        }
        if (biosRes) {
          this.eiDelay = false;
          this.pc = this.pop16();
          this.lastUnhandledBiosPc = -2;
          this.consecutiveNops = 0;
          const cost = 1 + this.extraBiosSteps;
          this.extraBiosSteps = 0;
          sliceSteps += cost;
          this.stepCount += cost;
          continue;
        }
        // In an interrupt hook (e.g. H.TIMI), jumping to 0x0000 typically means chaining to an
        // uninitialized hook vector; return cleanly without logging per-frame warnings or sliding through ROM.
        if (this.inInterruptHook && this.pc === 0x0000) {
          this.pc = CALL_RETURN_SENTINEL;
          return { steps: sliceSteps, status: 'returned' };
        }
        // Log the unhandled BIOS entry once and return immediately instead of NOP-sliding through empty ROM
        // (which would otherwise execute 0x0000..0x000B and accidentally trigger 0x000C RDSLT).
        if (this.pc !== this.lastUnhandledBiosPc) {
          this.bus.onUnhandledBiosCall?.(this.pc, this.stepCount, this);
        }
        this.lastUnhandledBiosPc = this.pc;
        this.consecutiveNops = 0;
        if (this.sp >= this.entrySp) {
          this.pc = CALL_RETURN_SENTINEL;
          return { steps: sliceSteps, status: 'returned' };
        }
        const retAddr = this.pop16();
        this.pc = retAddr === 0x0000 ? CALL_RETURN_SENTINEL : retAddr;
        sliceSteps++;
        this.stepCount++;
        continue;
      } else {
        this.lastUnhandledBiosPc = -2;
      }
      this.eiDelay = false;
      this.step();
      sliceSteps++;
      this.stepCount++;
      // Detect runaway NOP slide (256+ consecutive 0x00 bytes in uninitialized RAM / Page 1)
      if (this.consecutiveNops >= 256) {
        this.consecutiveNops = 0;
        this.nopSlideCount++;
        const shouldAbort =
          this.inInterruptHook || this.nopSlideCount >= 4 || this.sp >= this.entrySp;
        this.bus.onNopSlide?.(this.pc, this.stepCount, this, shouldAbort);
        if (shouldAbort) {
          this.pc = CALL_RETURN_SENTINEL;
          return { steps: sliceSteps, status: 'returned' };
        }
        const retAddr = this.pop16();
        this.pc = retAddr === 0x0000 ? CALL_RETURN_SENTINEL : retAddr;
      }
    }
    if (this.pc === CALL_RETURN_SENTINEL) {
      return { steps: sliceSteps, status: 'returned' };
    }
    if (this.halted) {
      if (this.iff1) {
        this.halted = false;
        return { steps: sliceSteps, status: 'vsync_halt' };
      }
      return { steps: sliceSteps, status: 'halted' };
    }
    return { steps: sliceSteps, status: 'running' };
  }

  public callSubroutine(
    startAddr: number,
    maxSteps = 500_000
  ): { steps: number; timedOut: boolean; halted: boolean } {
    this.beginSubroutine(startAddr);
    const res = this.stepSlice(maxSteps);
    return {
      steps: res.steps,
      timedOut: res.status === 'running',
      halted: res.status === 'halted' || res.status === 'vsync_halt',
    };
  }

  /**
   * Invokes an MSX BIOS interrupt hook (e.g. H.TIMI at &HFD9F) on a 60Hz VSync tick,
   * saving and restoring all CPU registers like MSX BIOS KEYINT (&H0038).
   */
  public runInterruptHook(hookAddr: number, maxSteps = 250_000): Z80SliceResult {
    const savedA = this.a;
    const savedF = this.f;
    const savedB = this.b;
    const savedC = this.c;
    const savedD = this.d;
    const savedE = this.e;
    const savedH = this.h;
    const savedL = this.l;
    const savedA_ = this.a_;
    const savedF_ = this.f_;
    const savedB_ = this.b_;
    const savedC_ = this.c_;
    const savedD_ = this.d_;
    const savedE_ = this.e_;
    const savedH_ = this.h_;
    const savedL_ = this.l_;
    const savedIx = this.ix;
    const savedIy = this.iy;
    const savedSp = this.sp;
    const savedPc = this.pc;
    const savedIff1 = this.iff1;
    const savedIff2 = this.iff2;
    const savedEiDelay = this.eiDelay;
    const savedHalted = this.halted;
    const savedStepCount = this.stepCount;
    const savedExtraBiosSteps = this.extraBiosSteps;
    const savedLastUnhandled = this.lastUnhandledBiosPc;
    const savedInInterruptHook = this.inInterruptHook;
    const savedHookEntryAddr = this.hookEntryAddr;
    const savedHookFirstTarget = this.hookFirstTarget;
    const savedHookFirstTargetSp = this.hookFirstTargetSp;
    const savedHookFirstTargetVisits = this.hookFirstTargetVisits;
    const savedEntrySp = this.entrySp;
    const savedConsecutiveNops = this.consecutiveNops;
    const savedNopSlideCount = this.nopSlideCount;

    this.halted = false;
    this.iff1 = false;
    this.iff2 = false;
    this.eiDelay = false;
    this.extraBiosSteps = 0;
    this.lastUnhandledBiosPc = -2;
    this.inInterruptHook = true;
    this.hookEntryAddr = hookAddr & 0xffff;
    this.hookFirstTarget = -1;
    this.hookFirstTargetSp = -1;
    this.hookFirstTargetVisits = 0;
    const firstOp = this.read8(this.hookEntryAddr);
    if (firstOp === 0xc3 || firstOp === 0xcd) {
      this.hookFirstTarget =
        this.read8((this.hookEntryAddr + 1) & 0xffff) |
        (this.read8((this.hookEntryAddr + 2) & 0xffff) << 8);
    } else if (firstOp === 0xf7) {
      // Inter-slot RST 30h hook: F7 <slot> <lo> <hi> C9
      this.hookFirstTarget =
        this.read8((this.hookEntryAddr + 2) & 0xffff) |
        (this.read8((this.hookEntryAddr + 3) & 0xffff) << 8);
    }
    this.consecutiveNops = 0;
    this.nopSlideCount = 0;
    // Use current SP if it points to valid RAM stack area up to standard MSX HIMEM (&HF380)
    if (this.sp < 0x8000 || this.sp > 0xf380) {
      this.sp = 0xf160;
    }
    this.entrySp = this.sp;
    this.push16(CALL_RETURN_SENTINEL);
    this.pc = this.hookEntryAddr;

    const res = this.stepSlice(maxSteps);
    const finalPc = this.pc;
    let finalRegs: string | undefined;
    let finalOps: string | undefined;
    if (res.status === 'running') {
      const h2 = (n: number) => (n & 0xff).toString(16).toUpperCase().padStart(2, '0');
      const h4 = (n: number) => (n & 0xffff).toString(16).toUpperCase().padStart(4, '0');
      const topStack = this.read16(this.sp);
      finalRegs = `A=${h2(this.a)} BC=${h4(this.bc)} DE=${h4(this.de)} HL=${h4(this.hl)} SP=${h4(this.sp)} (SP)=${h4(topStack)}`;
      const opAtPc = `${h2(this.read8(finalPc))} ${h2(this.read8((finalPc + 1) & 0xffff))} ${h2(this.read8((finalPc + 2) & 0xffff))}`;
      const preStart = (finalPc - 16) & 0xffff;
      const preBytes: string[] = [];
      for (let i = 0; i < 16; i++) {
        preBytes.push(h2(this.read8((preStart + i) & 0xffff)));
      }
      finalOps = `${opAtPc} PRE[${h4(preStart)}]=${preBytes.join(' ')}`;
    }

    this.a = savedA;
    this.f = savedF;
    this.b = savedB;
    this.c = savedC;
    this.d = savedD;
    this.e = savedE;
    this.h = savedH;
    this.l = savedL;
    this.a_ = savedA_;
    this.f_ = savedF_;
    this.b_ = savedB_;
    this.c_ = savedC_;
    this.d_ = savedD_;
    this.e_ = savedE_;
    this.h_ = savedH_;
    this.l_ = savedL_;
    this.ix = savedIx;
    this.iy = savedIy;
    this.sp = savedSp;
    this.pc = savedPc;
    this.iff1 = savedIff1;
    this.iff2 = savedIff2;
    this.eiDelay = savedEiDelay;
    this.halted = savedHalted;
    this.stepCount = savedStepCount;
    this.extraBiosSteps = savedExtraBiosSteps;
    this.lastUnhandledBiosPc = savedLastUnhandled;
    this.inInterruptHook = savedInInterruptHook;
    this.hookEntryAddr = savedHookEntryAddr;
    this.hookFirstTarget = savedHookFirstTarget;
    this.hookFirstTargetSp = savedHookFirstTargetSp;
    this.hookFirstTargetVisits = savedHookFirstTargetVisits;
    this.entrySp = savedEntrySp;
    this.consecutiveNops = savedConsecutiveNops;
    this.nopSlideCount = savedNopSlideCount;

    return { ...res, finalPc, finalRegs, finalOps };
  }

  // ---------- ALU & Flag Helpers ----------

  private inc8(val: number): number {
    const res = (val + 1) & 0xff;
    let f = this.f & FLAG_C;
    if (res === 0) f |= FLAG_Z;
    if (res & 0x80) f |= FLAG_S;
    if ((val & 0x0f) === 0x0f) f |= FLAG_H;
    if (val === 0x7f) f |= FLAG_PV;
    f |= res & (FLAG_3 | FLAG_5);
    this.f = f;
    return res;
  }

  private dec8(val: number): number {
    const res = (val - 1) & 0xff;
    let f = (this.f & FLAG_C) | FLAG_N;
    if (res === 0) f |= FLAG_Z;
    if (res & 0x80) f |= FLAG_S;
    if ((val & 0x0f) === 0x00) f |= FLAG_H;
    if (val === 0x80) f |= FLAG_PV;
    f |= res & (FLAG_3 | FLAG_5);
    this.f = f;
    return res;
  }

  private add8(val: number, carry: number): void {
    const a = this.a;
    const sum = a + val + carry;
    const res = sum & 0xff;
    let f = 0;
    if (res === 0) f |= FLAG_Z;
    if (res & 0x80) f |= FLAG_S;
    if (((a & 0x0f) + (val & 0x0f) + carry) > 0x0f) f |= FLAG_H;
    if ((~(a ^ val) & (a ^ res) & 0x80) !== 0) f |= FLAG_PV;
    if (sum > 0xff) f |= FLAG_C;
    f |= res & (FLAG_3 | FLAG_5);
    this.a = res;
    this.f = f;
  }

  private sub8(val: number, carry: number, store = true): void {
    const a = this.a;
    const diff = a - val - carry;
    const res = diff & 0xff;
    let f = FLAG_N;
    if (res === 0) f |= FLAG_Z;
    if (res & 0x80) f |= FLAG_S;
    if (((a & 0x0f) - (val & 0x0f) - carry) < 0) f |= FLAG_H;
    if (((a ^ val) & (a ^ res) & 0x80) !== 0) f |= FLAG_PV;
    if (diff < 0) f |= FLAG_C;
    f |= (store ? res : val) & (FLAG_3 | FLAG_5);
    if (store) this.a = res;
    this.f = f;
  }

  private and8(val: number): void {
    this.a = (this.a & val) & 0xff;
    this.f = SZP_TABLE[this.a] | FLAG_H;
  }

  private xor8(val: number): void {
    this.a = (this.a ^ val) & 0xff;
    this.f = SZP_TABLE[this.a];
  }

  private or8(val: number): void {
    this.a = (this.a | val) & 0xff;
    this.f = SZP_TABLE[this.a];
  }

  private aluOp(op: number, val: number): void {
    switch (op) {
      case 0: this.add8(val, 0); break;
      case 1: this.add8(val, this.f & FLAG_C ? 1 : 0); break;
      case 2: this.sub8(val, 0, true); break;
      case 3: this.sub8(val, this.f & FLAG_C ? 1 : 0, true); break;
      case 4: this.and8(val); break;
      case 5: this.xor8(val); break;
      case 6: this.or8(val); break;
      case 7: this.sub8(val, 0, false); break;
    }
  }

  private add16(a: number, b: number): number {
    const sum = a + b;
    const res = sum & 0xffff;
    let f = this.f & (FLAG_S | FLAG_Z | FLAG_PV);
    if (((a & 0x0fff) + (b & 0x0fff)) > 0x0fff) f |= FLAG_H;
    if (sum > 0xffff) f |= FLAG_C;
    f |= (res >> 8) & (FLAG_3 | FLAG_5);
    this.f = f;
    return res;
  }

  private adc16(a: number, b: number): number {
    const c = this.f & FLAG_C ? 1 : 0;
    const sum = a + b + c;
    const res = sum & 0xffff;
    let f = 0;
    if (res === 0) f |= FLAG_Z;
    if (res & 0x8000) f |= FLAG_S;
    if (((a & 0x0fff) + (b & 0x0fff) + c) > 0x0fff) f |= FLAG_H;
    if ((~(a ^ b) & (a ^ res) & 0x8000) !== 0) f |= FLAG_PV;
    if (sum > 0xffff) f |= FLAG_C;
    f |= (res >> 8) & (FLAG_3 | FLAG_5);
    this.f = f;
    return res;
  }

  private sbc16(a: number, b: number): number {
    const c = this.f & FLAG_C ? 1 : 0;
    const diff = a - b - c;
    const res = diff & 0xffff;
    let f = FLAG_N;
    if (res === 0) f |= FLAG_Z;
    if (res & 0x8000) f |= FLAG_S;
    if (((a & 0x0fff) - (b & 0x0fff) - c) < 0) f |= FLAG_H;
    if (((a ^ b) & (a ^ res) & 0x8000) !== 0) f |= FLAG_PV;
    if (diff < 0) f |= FLAG_C;
    f |= (res >> 8) & (FLAG_3 | FLAG_5);
    this.f = f;
    return res;
  }

  private daa(): void {
    let a = this.a;
    let corr = 0;
    let carry = (this.f & FLAG_C) !== 0;
    if ((this.f & FLAG_H) || (a & 0x0f) > 9) corr |= 0x06;
    if (carry || a > 0x99) {
      corr |= 0x60;
      carry = true;
    }
    const prevA = a;
    if (this.f & FLAG_N) {
      a = (a - corr) & 0xff;
    } else {
      a = (a + corr) & 0xff;
    }
    const half = ((prevA ^ a) & 0x10) !== 0;
    this.a = a;
    this.f =
      SZP_TABLE[a] |
      (this.f & FLAG_N) |
      (half ? FLAG_H : 0) |
      (carry ? FLAG_C : 0);
  }

  private checkCond(cc: number): boolean {
    switch (cc & 7) {
      case 0: return (this.f & FLAG_Z) === 0;  // NZ
      case 1: return (this.f & FLAG_Z) !== 0;  // Z
      case 2: return (this.f & FLAG_C) === 0;  // NC
      case 3: return (this.f & FLAG_C) !== 0;  // C
      case 4: return (this.f & FLAG_PV) === 0; // PO
      case 5: return (this.f & FLAG_PV) !== 0; // PE
      case 6: return (this.f & FLAG_S) === 0;  // P
      case 7: return (this.f & FLAG_S) !== 0;  // M
      default: return false;
    }
  }

  // ---------- Register Index Helpers ----------

  private getReg8(idx: number, hlAddr?: number, xyReg?: 'ix' | 'iy'): number {
    switch (idx & 7) {
      case 0: return this.b;
      case 1: return this.c;
      case 2: return this.d;
      case 3: return this.e;
      case 4:
        if (xyReg === 'ix') return (this.ix >> 8) & 0xff;
        if (xyReg === 'iy') return (this.iy >> 8) & 0xff;
        return this.h;
      case 5:
        if (xyReg === 'ix') return this.ix & 0xff;
        if (xyReg === 'iy') return this.iy & 0xff;
        return this.l;
      case 6: return this.read8(hlAddr !== undefined ? hlAddr : this.hl);
      case 7: return this.a;
      default: return 0;
    }
  }

  private setReg8(idx: number, val: number, hlAddr?: number, xyReg?: 'ix' | 'iy'): void {
    const v = val & 0xff;
    switch (idx & 7) {
      case 0: this.b = v; break;
      case 1: this.c = v; break;
      case 2: this.d = v; break;
      case 3: this.e = v; break;
      case 4:
        if (xyReg === 'ix') this.ix = (v << 8) | (this.ix & 0xff);
        else if (xyReg === 'iy') this.iy = (v << 8) | (this.iy & 0xff);
        else this.h = v;
        break;
      case 5:
        if (xyReg === 'ix') this.ix = (this.ix & 0xff00) | v;
        else if (xyReg === 'iy') this.iy = (this.iy & 0xff00) | v;
        else this.l = v;
        break;
      case 6: this.write8(hlAddr !== undefined ? hlAddr : this.hl, v); break;
      case 7: this.a = v; break;
    }
  }

  private getRP(idx: number, xyReg?: 'ix' | 'iy'): number {
    switch (idx & 3) {
      case 0: return this.bc;
      case 1: return this.de;
      case 2: return xyReg === 'ix' ? this.ix : xyReg === 'iy' ? this.iy : this.hl;
      case 3: return this.sp;
      default: return 0;
    }
  }

  private setRP(idx: number, val: number, xyReg?: 'ix' | 'iy'): void {
    const v = val & 0xffff;
    switch (idx & 3) {
      case 0: this.bc = v; break;
      case 1: this.de = v; break;
      case 2:
        if (xyReg === 'ix') this.ix = v;
        else if (xyReg === 'iy') this.iy = v;
        else this.hl = v;
        break;
      case 3: this.sp = v; break;
    }
  }

  private syncEntrySpOnExplicitLoad(): void {
    // ROMs/MegaROMs commonly relocate SP to &HF380 (above the initial &HF180 entrySp).
    // Keep entrySp tracking the highest stack base so unhandled-BIOS / NOP-slide recovery
    // does not falsely treat a relocated stack as underflowed and abort execution.
    if (!this.inInterruptHook && this.sp > this.entrySp && this.sp <= 0xf800) {
      this.entrySp = this.sp;
    }
  }

  private getRP2(idx: number, xyReg?: 'ix' | 'iy'): number {
    switch (idx & 3) {
      case 0: return this.bc;
      case 1: return this.de;
      case 2: return xyReg === 'ix' ? this.ix : xyReg === 'iy' ? this.iy : this.hl;
      case 3: return this.af;
      default: return 0;
    }
  }

  private setRP2(idx: number, val: number, xyReg?: 'ix' | 'iy'): void {
    const v = val & 0xffff;
    switch (idx & 3) {
      case 0: this.bc = v; break;
      case 1: this.de = v; break;
      case 2:
        if (xyReg === 'ix') this.ix = v;
        else if (xyReg === 'iy') this.iy = v;
        else this.hl = v;
        break;
      case 3: this.af = v; break;
    }
  }

  // ---------- Main Instruction Fetch & Decode ----------

  public step(): void {
    this.r = (this.r & 0x80) | ((this.r + 1) & 0x7f);
    const instrPc = this.pc;
    this.recentPcs[this.recentIdx] = instrPc;
    this.recentIdx = (this.recentIdx + 1) & 31;
    if (this.recentCount < 32) this.recentCount++;
    const op = this.fetch8();
    if (op === 0x00) {
      this.consecutiveNops++;
      return;
    }
    this.consecutiveNops = 0;
    this.execMain(op, undefined, instrPc);
  }

  private execMain(op: number, xyReg?: 'ix' | 'iy', instrPc = (this.pc - 1) & 0xffff): void {
    if (op === 0xcb) {
      if (xyReg) {
        const disp = this.fetchSigned8();
        const addr = ((xyReg === 'ix' ? this.ix : this.iy) + disp) & 0xffff;
        const cbOp = this.fetch8();
        this.execCB(cbOp, addr);
      } else {
        const cbOp = this.fetch8();
        this.execCB(cbOp);
      }
      return;
    }
    if (op === 0xed) {
      const edOp = this.fetch8();
      this.execED(edOp, instrPc);
      return;
    }
    if (op === 0xdd) {
      const next = this.fetch8();
      this.execMain(next, 'ix', instrPc);
      return;
    }
    if (op === 0xfd) {
      const next = this.fetch8();
      this.execMain(next, 'iy', instrPc);
      return;
    }

    const x = (op >> 6) & 3;
    const y = (op >> 3) & 7;
    const z = op & 7;
    const p = (y >> 1) & 3;
    const q = y & 1;

    const getIndexedAddr = (): number => {
      if (xyReg) {
        const disp = this.fetchSigned8();
        return ((xyReg === 'ix' ? this.ix : this.iy) + disp) & 0xffff;
      }
      return this.hl;
    };

    if (x === 0) {
      switch (z) {
        case 0:
          switch (y) {
            case 0: /* NOP */ break;
            case 1: {
              // EX AF, AF'
              const ta = this.a; const tf = this.f;
              this.a = this.a_; this.f = this.f_;
              this.a_ = ta; this.f_ = tf;
              break;
            }
            case 2: {
              // DJNZ d
              const d = this.fetchSigned8();
              this.b = (this.b - 1) & 0xff;
              if (this.b !== 0) {
                this.pc = (this.pc + d) & 0xffff;
              }
              break;
            }
            case 3: {
              // JR d
              const d = this.fetchSigned8();
              this.pc = (this.pc + d) & 0xffff;
              break;
            }
            default: {
              // JR cc, d (y = 4..7 -> cc = 0..3)
              const d = this.fetchSigned8();
              if (this.checkCond(y - 4)) {
                this.pc = (this.pc + d) & 0xffff;
              }
              break;
            }
          }
          break;
        case 1:
          if (q === 0) {
            // LD rp[p], nn
            this.setRP(p, this.fetch16(), xyReg);
            if (p === 3) this.syncEntrySpOnExplicitLoad();
          } else {
            // ADD HL/IX/IY, rp[p]
            const lhs = xyReg === 'ix' ? this.ix : xyReg === 'iy' ? this.iy : this.hl;
            const rhs = this.getRP(p, xyReg);
            const res = this.add16(lhs, rhs);
            if (xyReg === 'ix') this.ix = res;
            else if (xyReg === 'iy') this.iy = res;
            else this.hl = res;
          }
          break;
        case 2:
          if (q === 0) {
            switch (p) {
              case 0: this.write8(this.bc, this.a); break;
              case 1: this.write8(this.de, this.a); break;
              case 2: {
                const addr = this.fetch16();
                this.write16(addr, xyReg === 'ix' ? this.ix : xyReg === 'iy' ? this.iy : this.hl);
                break;
              }
              case 3: this.write8(this.fetch16(), this.a); break;
            }
          } else {
            switch (p) {
              case 0: this.a = this.read8(this.bc); break;
              case 1: this.a = this.read8(this.de); break;
              case 2: {
                const val = this.read16(this.fetch16());
                if (xyReg === 'ix') this.ix = val;
                else if (xyReg === 'iy') this.iy = val;
                else this.hl = val;
                break;
              }
              case 3: this.a = this.read8(this.fetch16()); break;
            }
          }
          break;
        case 3:
          if (q === 0) {
            this.setRP(p, (this.getRP(p, xyReg) + 1) & 0xffff, xyReg);
          } else {
            this.setRP(p, (this.getRP(p, xyReg) - 1) & 0xffff, xyReg);
          }
          break;
        case 4: {
          // INC r[y]
          const addr = y === 6 ? getIndexedAddr() : undefined;
          const v = this.getReg8(y, addr, y === 6 ? undefined : xyReg);
          this.setReg8(y, this.inc8(v), addr, y === 6 ? undefined : xyReg);
          break;
        }
        case 5: {
          // DEC r[y]
          const addr = y === 6 ? getIndexedAddr() : undefined;
          const v = this.getReg8(y, addr, y === 6 ? undefined : xyReg);
          this.setReg8(y, this.dec8(v), addr, y === 6 ? undefined : xyReg);
          break;
        }
        case 6: {
          // LD r[y], n
          const addr = y === 6 ? getIndexedAddr() : undefined;
          const n = this.fetch8();
          this.setReg8(y, n, addr, y === 6 ? undefined : xyReg);
          break;
        }
        case 7:
          switch (y) {
            case 0: {
              // RLCA
              const c = (this.a >> 7) & 1;
              this.a = ((this.a << 1) | c) & 0xff;
              this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_PV)) | (this.a & (FLAG_3 | FLAG_5)) | c;
              break;
            }
            case 1: {
              // RRCA
              const c = this.a & 1;
              this.a = ((this.a >> 1) | (c << 7)) & 0xff;
              this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_PV)) | (this.a & (FLAG_3 | FLAG_5)) | c;
              break;
            }
            case 2: {
              // RLA
              const oldC = this.f & FLAG_C ? 1 : 0;
              const newC = (this.a >> 7) & 1;
              this.a = ((this.a << 1) | oldC) & 0xff;
              this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_PV)) | (this.a & (FLAG_3 | FLAG_5)) | newC;
              break;
            }
            case 3: {
              // RRA
              const oldC = this.f & FLAG_C ? 1 : 0;
              const newC = this.a & 1;
              this.a = ((this.a >> 1) | (oldC << 7)) & 0xff;
              this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_PV)) | (this.a & (FLAG_3 | FLAG_5)) | newC;
              break;
            }
            case 4: this.daa(); break;
            case 5: {
              // CPL
              this.a = (~this.a) & 0xff;
              this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_PV | FLAG_C)) | FLAG_H | FLAG_N | (this.a & (FLAG_3 | FLAG_5));
              break;
            }
            case 6: {
              // SCF
              this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_PV)) | FLAG_C | (this.a & (FLAG_3 | FLAG_5));
              break;
            }
            case 7: {
              // CCF
              const oldC = (this.f & FLAG_C) !== 0;
              this.f =
                (this.f & (FLAG_S | FLAG_Z | FLAG_PV)) |
                (oldC ? FLAG_H : FLAG_C) |
                (this.a & (FLAG_3 | FLAG_5));
              break;
            }
          }
          break;
      }
      return;
    }

    if (x === 1) {
      if (y === 6 && z === 6) {
        this.halted = true;
        return;
      }
      // LD r[y], r[z]
      if (y === 6 || z === 6) {
        const addr = getIndexedAddr();
        // When (IX+d)/(IY+d) is used, H/L in the other operand are normal H/L (not IXH/IXL)
        const val = this.getReg8(z, addr);
        this.setReg8(y, val, addr);
      } else {
        const val = this.getReg8(z, undefined, xyReg);
        this.setReg8(y, val, undefined, xyReg);
      }
      return;
    }

    if (x === 2) {
      // ALU A, r[z]
      const addr = z === 6 ? getIndexedAddr() : undefined;
      const val = this.getReg8(z, addr, z === 6 ? undefined : xyReg);
      this.aluOp(y, val);
      return;
    }

    // x === 3
    switch (z) {
      case 0:
        // RET cc[y]
        if (this.checkCond(y)) {
          this.pc = this.pop16();
        }
        break;
      case 1:
        if (q === 0) {
          // POP rp2[p]
          this.setRP2(p, this.pop16(), xyReg);
        } else {
          switch (p) {
            case 0:
              // RET
              this.pc = this.pop16();
              break;
            case 1: {
              // EXX
              let t = this.b; this.b = this.b_; this.b_ = t;
              t = this.c; this.c = this.c_; this.c_ = t;
              t = this.d; this.d = this.d_; this.d_ = t;
              t = this.e; this.e = this.e_; this.e_ = t;
              t = this.h; this.h = this.h_; this.h_ = t;
              t = this.l; this.l = this.l_; this.l_ = t;
              break;
            }
            case 2:
              // JP (HL/IX/IY)
              this.pc = xyReg === 'ix' ? this.ix : xyReg === 'iy' ? this.iy : this.hl;
              break;
            case 3:
              // LD SP, HL/IX/IY
              this.sp = xyReg === 'ix' ? this.ix : xyReg === 'iy' ? this.iy : this.hl;
              this.syncEntrySpOnExplicitLoad();
              break;
          }
        }
        break;
      case 2: {
        // JP cc[y], nn
        const addr = this.fetch16();
        if (this.checkCond(y)) this.pc = addr;
        break;
      }
      case 3:
        switch (y) {
          case 0:
            // JP nn
            this.pc = this.fetch16();
            break;
          case 2: {
            // OUT (n), A
            const port = this.fetch8();
            this.bus.writePort(port, this.a);
            break;
          }
          case 3: {
            // IN A, (n)
            const port = this.fetch8();
            this.a = this.bus.readPort(port) & 0xff;
            break;
          }
          case 4: {
            // EX (SP), HL/IX/IY
            const mem = this.read16(this.sp);
            const cur = xyReg === 'ix' ? this.ix : xyReg === 'iy' ? this.iy : this.hl;
            this.write16(this.sp, cur);
            if (xyReg === 'ix') this.ix = mem;
            else if (xyReg === 'iy') this.iy = mem;
            else this.hl = mem;
            break;
          }
          case 5: {
            // EX DE, HL
            const tmp = this.de;
            this.de = this.hl;
            this.hl = tmp;
            break;
          }
          case 6:
            this.iff1 = false;
            this.iff2 = false;
            this.eiDelay = false;
            break;
          case 7:
            this.iff1 = true;
            this.iff2 = true;
            this.eiDelay = true;
            break;
        }
        break;
      case 4: {
        // CALL cc[y], nn
        const addr = this.fetch16();
        if (this.checkCond(y)) {
          this.push16(this.pc);
          this.pc = addr;
        }
        break;
      }
      case 5:
        if (q === 0) {
          // PUSH rp2[p]
          this.push16(this.getRP2(p, xyReg));
        } else if (p === 0) {
          // CALL nn
          const addr = this.fetch16();
          this.push16(this.pc);
          this.pc = addr;
        }
        break;
      case 6: {
        // ALU A, n
        const n = this.fetch8();
        this.aluOp(y, n);
        break;
      }
      case 7:
        // RST y*8
        this.push16(this.pc);
        this.pc = y * 8;
        break;
    }
  }

  // ---------- CB Prefix (Bit, Rotate, Shift) ----------

  private execCB(op: number, indexedAddr?: number): void {
    const x = (op >> 6) & 3;
    const y = (op >> 3) & 7;
    const z = op & 7;

    const val = indexedAddr !== undefined ? this.read8(indexedAddr) : this.getReg8(z);

    if (x === 0) {
      let res = val;
      let carry = 0;
      switch (y) {
        case 0: // RLC
          carry = (val >> 7) & 1;
          res = ((val << 1) | carry) & 0xff;
          break;
        case 1: // RRC
          carry = val & 1;
          res = ((val >> 1) | (carry << 7)) & 0xff;
          break;
        case 2: // RL
          carry = (val >> 7) & 1;
          res = ((val << 1) | (this.f & FLAG_C ? 1 : 0)) & 0xff;
          break;
        case 3: // RR
          carry = val & 1;
          res = ((val >> 1) | (this.f & FLAG_C ? 0x80 : 0)) & 0xff;
          break;
        case 4: // SLA
          carry = (val >> 7) & 1;
          res = (val << 1) & 0xff;
          break;
        case 5: // SRA
          carry = val & 1;
          res = ((val >> 1) | (val & 0x80)) & 0xff;
          break;
        case 6: // SLL (undocumented)
          carry = (val >> 7) & 1;
          res = ((val << 1) | 1) & 0xff;
          break;
        case 7: // SRL
          carry = val & 1;
          res = (val >> 1) & 0xff;
          break;
      }
      this.f = SZP_TABLE[res] | carry;
      if (indexedAddr !== undefined) {
        this.write8(indexedAddr, res);
        if (z !== 6) this.setReg8(z, res);
      } else {
        this.setReg8(z, res);
      }
      return;
    }

    if (x === 1) {
      // BIT y, r
      const bitSet = (val & (1 << y)) !== 0;
      let f = (this.f & FLAG_C) | FLAG_H;
      if (!bitSet) f |= FLAG_Z | FLAG_PV;
      if (y === 7 && bitSet) f |= FLAG_S;
      f |= val & (FLAG_3 | FLAG_5);
      this.f = f;
      return;
    }

    if (x === 2) {
      // RES y, r
      const res = val & ~(1 << y) & 0xff;
      if (indexedAddr !== undefined) {
        this.write8(indexedAddr, res);
        if (z !== 6) this.setReg8(z, res);
      } else {
        this.setReg8(z, res);
      }
      return;
    }

    // x === 3: SET y, r
    const res = (val | (1 << y)) & 0xff;
    if (indexedAddr !== undefined) {
      this.write8(indexedAddr, res);
      if (z !== 6) this.setReg8(z, res);
    } else {
      this.setReg8(z, res);
    }
  }

  // ---------- ED Prefix (Block ops, 16-bit ADC/SBC, I/O, etc.) ----------

  private execED(op: number, instrPc = (this.pc - 2) & 0xffff): void {
    const x = (op >> 6) & 3;
    const y = (op >> 3) & 7;
    const z = op & 7;
    const p = (y >> 1) & 3;
    const q = y & 1;

    if (x === 1) {
      switch (z) {
        case 0: {
          // IN r[y], (C)
          const v = this.bus.readPort(this.c) & 0xff;
          if (y !== 6) this.setReg8(y, v);
          this.f = (this.f & FLAG_C) | SZP_TABLE[v];
          break;
        }
        case 1: {
          // OUT (C), r[y]
          const v = y === 6 ? 0 : this.getReg8(y);
          this.bus.writePort(this.c, v);
          break;
        }
        case 2:
          if (q === 0) {
            this.hl = this.sbc16(this.hl, this.getRP(p));
          } else {
            this.hl = this.adc16(this.hl, this.getRP(p));
          }
          break;
        case 3:
          if (q === 0) {
            this.write16(this.fetch16(), this.getRP(p));
          } else {
            this.setRP(p, this.read16(this.fetch16()));
            if (p === 3) this.syncEntrySpOnExplicitLoad();
          }
          break;
        case 4: {
          // NEG
          const prev = this.a;
          this.a = 0;
          this.sub8(prev, 0, true);
          break;
        }
        case 5:
          // RETN / RETI
          this.iff1 = this.iff2;
          this.pc = this.pop16();
          break;
        case 6:
          // IM 0/1/2
          this.im = y === 2 || y === 6 ? 1 : y === 3 || y === 7 ? 2 : 0;
          break;
        case 7:
          switch (y) {
            case 0: this.i = this.a; break;
            case 1: this.r = this.a; break;
            case 2:
              this.a = this.i;
              this.f = (this.f & FLAG_C) | (this.a === 0 ? FLAG_Z : 0) | (this.a & FLAG_S) | (this.iff2 ? FLAG_PV : 0);
              break;
            case 3:
              this.a = this.r;
              this.f = (this.f & FLAG_C) | (this.a === 0 ? FLAG_Z : 0) | (this.a & FLAG_S) | (this.iff2 ? FLAG_PV : 0);
              break;
            case 4: {
              // RRD
              const m = this.read8(this.hl);
              this.write8(this.hl, ((this.a & 0x0f) << 4) | ((m >> 4) & 0x0f));
              this.a = (this.a & 0xf0) | (m & 0x0f);
              this.f = (this.f & FLAG_C) | SZP_TABLE[this.a];
              break;
            }
            case 5: {
              // RLD
              const m = this.read8(this.hl);
              this.write8(this.hl, ((m << 4) & 0xf0) | (this.a & 0x0f));
              this.a = (this.a & 0xf0) | ((m >> 4) & 0x0f);
              this.f = (this.f & FLAG_C) | SZP_TABLE[this.a];
              break;
            }
            default:
              this.bus.onUnknownOpcode?.(instrPc, [0xed, op], this.stepCount, this);
              break;
          }
          break;
      }
      return;
    }

    if (x === 2 && y >= 4 && z <= 3) {
      const dir = (y & 1) === 0 ? 1 : -1;
      const repeat = y >= 6;

      if (z === 0) {
        // LDI / LDD / LDIR / LDDR
        const val = this.read8(this.hl);
        this.write8(this.de, val);
        this.hl = (this.hl + dir) & 0xffff;
        this.de = (this.de + dir) & 0xffff;
        this.bc = (this.bc - 1) & 0xffff;
        const n = (val + this.a) & 0xff;
        this.f =
          (this.f & (FLAG_S | FLAG_Z | FLAG_C)) |
          (this.bc !== 0 ? FLAG_PV : 0) |
          (n & FLAG_3) |
          ((n & 0x02) ? FLAG_5 : 0);
        if (repeat && this.bc !== 0) {
          this.pc = (this.pc - 2) & 0xffff;
        }
      } else if (z === 1) {
        // CPI / CPD / CPIR / CPDR
        const val = this.read8(this.hl);
        const diff = (this.a - val) & 0xff;
        const half = ((this.a & 0x0f) - (val & 0x0f)) < 0;
        this.hl = (this.hl + dir) & 0xffff;
        this.bc = (this.bc - 1) & 0xffff;
        this.f =
          (this.f & FLAG_C) |
          FLAG_N |
          (diff === 0 ? FLAG_Z : 0) |
          (diff & FLAG_S) |
          (half ? FLAG_H : 0) |
          (this.bc !== 0 ? FLAG_PV : 0);
        if (repeat && this.bc !== 0 && diff !== 0) {
          this.pc = (this.pc - 2) & 0xffff;
        }
      } else if (z === 2) {
        // INI / IND / INIR / INDR
        const val = this.bus.readPort(this.c) & 0xff;
        this.write8(this.hl, val);
        this.hl = (this.hl + dir) & 0xffff;
        this.b = (this.b - 1) & 0xff;
        this.f = (this.f & FLAG_C) | FLAG_N | (this.b === 0 ? FLAG_Z : 0) | (this.b & FLAG_S);
        if (repeat && this.b !== 0) {
          this.pc = (this.pc - 2) & 0xffff;
        }
      } else if (z === 3) {
        // OUTI / OUTD / OTIR / OTDR
        const val = this.read8(this.hl);
        this.b = (this.b - 1) & 0xff;
        this.bus.writePort(this.c, val);
        this.hl = (this.hl + dir) & 0xffff;
        this.f = (this.f & FLAG_C) | FLAG_N | (this.b === 0 ? FLAG_Z : 0) | (this.b & FLAG_S);
        if (repeat && this.b !== 0) {
          this.pc = (this.pc - 2) & 0xffff;
        }
      }
      return;
    }

    // Unimplemented / unknown ED-prefixed opcode (e.g. R800 MULUB/MULUW or invalid bytes)
    this.bus.onUnknownOpcode?.(instrPc, [0xed, op], this.stepCount, this);
  }
}
