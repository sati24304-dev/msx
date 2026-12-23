import type { RetroAudio } from './audio';
import { autoFixBasicProgram } from './basicAutoFix';
import {
  copyTokenizedBasicLineBody,
  detokenizeMsxBasic,
  detokenizeMsxBasicLine,
  isTokenizedBasic,
} from './basicDetokenizer';
import { fillBuiltinFontRom, type LogicalOp, type MsxDisplay, toMsxCharCode } from './msxDisplay';
import { joinWrappedBasicLines } from './renum';
import type { AutoFixEntry, RunStatus } from './types';
import {
  buildMsxBinBytes,
  decodeBasicBuffer,
  decodeTextBuffer,
  DEFAULT_RAW_LOAD_ADDR,
  formatHex16,
  normalizeBinFilename,
  parseBinFile,
  scoreMsxFileCandidate,
  toFat83Filename,
  type VirtualBinFile,
} from './virtualDisk';
import { FLAG_C, FLAG_PV, FLAG_S, FLAG_Z, Z80Cpu } from './z80';
import type { AssembleSegment } from './z80Assembler';
import { DebugLogger, hex8, hex16, hexVram } from './debugLog';
import {
  base64ToUint8,
  uint8ToBase64,
  type InterpreterStateSnapshot,
} from './stateSave';
import { detectMegaRomMapper, MegaRomMapper } from './megaRom';
import {
  extractDskImage,
  findEmbeddedDskOffset,
  mountSectorFat12Volume,
  type SectorFat12Entry,
  type SectorFat12Volume,
} from './dskReader';

const MSX_BIOS_NAMES: Record<number, string> = {
  0x0000: 'CHKRAM',
  0x0008: 'SYNCHR',
  0x000c: 'RDSLT',
  0x0010: 'CHRGTR',
  0x0014: 'WRSLT',
  0x0018: 'OUTDO',
  0x001c: 'CALSLT',
  0x0020: 'DCOMPR',
  0x0024: 'ENASLT',
  0x0028: 'GETYPR',
  0x0030: 'CALLF',
  0x0038: 'KEYINT',
  0x003b: 'INITIO',
  0x003e: 'INIFNK',
  0x0041: 'DISSCR',
  0x0044: 'ENASCR',
  0x0047: 'WRTVDP',
  0x004a: 'RDVRM',
  0x004d: 'WRTVRM',
  0x0050: 'SETRD',
  0x0053: 'SETWRT',
  0x0056: 'FILVRM',
  0x0059: 'LDIRMV',
  0x005c: 'LDIRVM',
  0x005f: 'CHGMOD',
  0x0062: 'CHGCLR',
  0x0066: 'NMI',
  0x0069: 'CLRSPR',
  0x006c: 'INITXT',
  0x006f: 'INIT32',
  0x0072: 'INIGRP',
  0x0075: 'INIMLT',
  0x0078: 'SETTXT',
  0x007b: 'SETT32',
  0x007e: 'SETGRP',
  0x0081: 'SETMLT',
  0x0084: 'CALPAT',
  0x0087: 'CALATR',
  0x008a: 'GSPSIZ',
  0x008d: 'GRPPRT',
  0x0090: 'GICINI',
  0x0093: 'WRTPSG',
  0x0096: 'RDPSG',
  0x0099: 'STRTMS',
  0x009c: 'CHSNS',
  0x009f: 'CHGET',
  0x00a2: 'CHPUT',
  0x00a5: 'LPTOUT',
  0x00a8: 'LPTSTT',
  0x00ab: 'CNVCHR',
  0x00ae: 'PINLIN',
  0x00b1: 'INLIN',
  0x00b4: 'QINLIN',
  0x00b7: 'BREAKX',
  0x00ba: 'ISCNTC',
  0x00bd: 'CKCNTC',
  0x00c0: 'BEEP',
  0x00c3: 'CLS',
  0x00c6: 'POSIT',
  0x00c9: 'FNKSB',
  0x00cc: 'ERAFNK',
  0x00cf: 'DSPFNK',
  0x00d2: 'TOTEXT',
  0x00d5: 'GTSTCK',
  0x00d8: 'GTTRIG',
  0x00db: 'GTPAD',
  0x00de: 'GTPDL',
  0x00e1: 'TAPION',
  0x00e4: 'TAPIN',
  0x00e7: 'TAPIOF',
  0x00ea: 'TAPOON',
  0x00ed: 'TAPOUT',
  0x00f0: 'TAPOOF',
  0x00f3: 'STMOTR',
  0x00f6: 'LFTQ',
  0x00f9: 'PUTQ',
  0x00fc: 'RIGHTC',
  0x00ff: 'LEFTC',
  0x0102: 'UPC',
  0x0105: 'TUPC',
  0x0108: 'DOWNC',
  0x010b: 'TDOWNC',
  0x010e: 'SCALXY',
  0x0111: 'MAPXY',
  0x0114: 'FETCHC',
  0x0117: 'STORE',
  0x011a: 'SETATR',
  0x011d: 'READC',
  0x0120: 'SETWRT2',
  0x0123: 'SETRD2',
  0x0126: 'GTASPC',
  0x0129: 'PNTINI',
  0x012c: 'SCANR',
  0x012f: 'SCANL',
  0x0132: 'CHGCAP',
  0x0135: 'CHGSND',
  0x0138: 'RSLREG',
  0x013b: 'WSLREG',
  0x013d: 'SETPAG',
  0x013e: 'RDVDP',
  0x0141: 'SNSMAT',
  0x0144: 'PHYDIO',
  0x0147: 'FORMAT',
  0x014a: 'ISFLIO',
  0x014d: 'OUTDLP',
  0x0150: 'GETVCP',
  0x0153: 'GETVC2',
  0x0156: 'KILBUF',
  0x0159: 'CALBAS',
  0x015c: 'SUBROM',
  0x015f: 'EXTROM',
  0x0162: 'CHKSLZ',
  0x0165: 'CHKNEW',
  0x0168: 'EOL',
  0x016b: 'BIGFIL',
  0x016e: 'NSETRD',
  0x0171: 'NSTWRT',
  0x0174: 'NRDVRM',
  0x0177: 'NWRVRM',
  0x0180: 'CHGCPU',
  0x0183: 'GETCPU',
  0x01ad: 'NEWPAD',
  // MSX1 Main BIOS ROM internal entry points called directly by some MSX1 machine-code routines
  0x07cd: 'WRTVRM (MSX1 ROM)',
  // MSX1 Main ROM MATH-PACK routines (called directly by MSX-BACON / compiled BASIC binaries)
  0x268c: 'DECSUB',
  0x269a: 'DECADD',
  0x27e6: 'DECMUL',
  0x289f: 'DECDIV',
  0x2993: 'COS',
  0x29ac: 'SIN',
  0x29fb: 'TAN',
  0x2a14: 'ATN',
  0x2a72: 'LOG',
  0x2ab1: 'SQR',
  0x2b4a: 'EXP',
  0x2bdf: 'RND',
  0x2c4d: 'MAF',
  0x2f4d: 'ICOMP',
  0x2f5c: 'XDCOMP',
  0x2f8a: 'FRCINT',
  0x2fb2: 'FRCSNG',
  0x303a: 'FRCDBL',
  0x30be: 'FIX',
  0x30cf: 'INT',
  0x3193: 'IMULT',
  0x31e6: 'IDIV',
  0x3299: 'FIN',
  0x3425: 'FOUT',
  0x3426: 'PUFOUT',
};

/**
 * MSX BIOS entry points that execute EI before returning on real MSX hardware
 * (VDP, screen mode, VRAM, PSG-write, console, and input routines).
 * Restoring IFF1/IFF2 = true ensures a subsequent HALT yields for 60Hz VSync
 * instead of permanently halting when the caller previously executed DI.
 */
const MSX_BIOS_ENABLES_INT = new Set<number>([
  0x0018, // OUTDO
  0x0038, // KEYINT
  0x0041, // DISSCR
  0x0044, // ENASCR
  0x0047, // WRTVDP
  0x004a, // RDVRM
  0x004d, // WRTVRM
  0x07cd, // WRTVRM (MSX1 Main ROM internal entry)
  0x0050, // SETRD
  0x0053, // SETWRT
  0x0056, // FILVRM
  0x0059, // LDIRMV
  0x005c, // LDIRVM
  0x005f, // CHGMOD
  0x0062, // CHGCLR
  0x0069, // CLRSPR
  0x006c, // INITXT
  0x006f, // INIT32
  0x0072, // INIGRP
  0x0075, // INIMLT
  0x0078, // SETTXT
  0x007b, // SETT32
  0x007e, // SETGRP
  0x0081, // SETMLT
  0x0090, // GICINI
  0x0093, // WRTPSG
  0x0099, // STRTMS
  0x009c, // CHSNS
  0x009f, // CHGET
  0x00a2, // CHPUT
  0x00ba, // ISCNTC
  0x00bd, // CKCNTC
  0x00c0, // BEEP
  0x00c3, // CLS
  0x00c6, // POSIT
  0x00c9, // FNKSB
  0x00cc, // ERAFNK
  0x00cf, // DSPFNK
  0x00d2, // TOTEXT
  0x00d5, // GTSTCK
  0x00d8, // GTTRIG
  0x00db, // GTPAD
  0x00de, // GTPDL
  0x0156, // KILBUF
  0x015c, // SUBROM
  0x015f, // EXTROM
  0x016b, // BIGFIL
  0x016e, // NSETRD
  0x0171, // NSTWRT
  0x0174, // NRDVRM
  0x0177, // NWRVRM
]);

export interface AssembledBinaryPayload {
  segments: AssembleSegment[];
  startAddr: number;
  execAddr: number;
  binFile: VirtualBinFile;
}

type BasicVal = number | string;

interface Token {
  type: 'num' | 'str' | 'ident' | 'op' | 'punct';
  val: string;
}

type CompiledStmt =
  | { kind: 'stmt'; text: string }
  | { kind: 'if'; cond: string; falseTarget: number }
  | { kind: 'jump'; target: number };

interface ProgramLine {
  lineNum: number;
  rawText: string;
  stmts: CompiledStmt[];
}

interface DataItem {
  lineNum: number;
  value: string;
}

interface UserFnDef {
  params: string[];
  expr: string;
}

interface ArrayEntry {
  dims: number[];
  data: BasicVal[];
}

interface FieldDef {
  varName: string;
  offset: number;
  length: number;
}

interface VirtualFileHandle {
  filename: string;
  mode: 'INPUT' | 'OUTPUT' | 'APPEND' | 'RANDOM';
  device?: 'GRP' | 'CRT';
  lines: string[];
  readIdx: number;
  colIdx?: number;
  recordLen?: number;
  rawBytes?: Uint8Array;
  recordBuffer?: Uint8Array;
  fields?: FieldDef[];
  currentRecord?: number;
  dirty?: boolean;
}

interface ForFrame {
  varName: string;
  endVal: number;
  stepVal: number;
  returnLineIdx: number;
  returnStmtIdx: number;
  totalIters?: number;
}

interface GosubFrame {
  returnLineIdx: number;
  returnStmtIdx: number;
  interruptKind?: 'interval' | 'sprite' | 'strig' | 'key' | 'stop';
}

interface PendingInput {
  varName: string;
  targets: string[];
  prompt: string;
  isLineInput?: boolean;
}

export interface InterpreterCallbacks {
  onStatusChange: (status: RunStatus, activeLineNum: number | null, errorMsg?: string) => void;
  onInputRequest: (prompt: string) => void;
  onInputResolved: () => void;
  onAutoFix?: (fixes: AutoFixEntry[], fixedCode: string) => void;
  onBinFileMissing?: (filename: string) => void;
  onBinFilesChanged?: () => void;
  onProgramLoadedFromDisk?: (filename: string, source: string) => void;
}

class BasicRuntimeError extends Error {
  constructor(
    public readonly enMsg: string,
    public readonly jaMsg: string,
    public readonly code = 2
  ) {
    super(enMsg);
  }
}

// Ordered longest-first so prefix matching works even when MSX BASIC omits spaces (e.g. SCREEN1,2,0)
const STATEMENT_KEYWORDS = [
  'LINE INPUT',
  'PUT SPRITE',
  'PUTSPRITE',
  'PUT KANJI',
  'PUTKANJI',
  'GET TIME',
  'GET DATE',
  'GETTIME',
  'GETDATE',
  'OPTION BASE',
  'MAX FILES',
  'MAXFILES',
  'INTERVAL',
  'PALETTE',
  'PCMPLAY',
  'PCMREC',
  'RESTORE',
  'DEFINT',
  'DEFSNG',
  'DEFDBL',
  'DEFSTR',
  'DEF USR',
  'DEFUSR',
  'DEF FN',
  'PRESET',
  'CIRCLE',
  'COMMON',
  'LOCATE',
  'RETURN',
  'SCREEN',
  'SPRITE$',
  'SPRITE',
  'RESUME',
  'STRIG',
  'SOUND',
  'WIDTH',
  'WHILE',
  'COLOR',
  'PRINT',
  'INPUT',
  'GOSUB',
  'PAINT',
  'VPOKE',
  'CLEAR',
  'ERASE',
  'CLOSE',
  'BLOAD',
  'BSAVE',
  'FILES',
  'FIELD',
  'MERGE',
  'CHAIN',
  'ERROR',
  'KANJI',
  'BEEP',
  'PLAY',
  'STOP',
  'GOTO',
  'NEXT',
  'READ',
  'DATA',
  'PSET',
  'LINE',
  'POKE',
  'DRAW',
  'COPY',
  'SWAP',
  'CALL',
  'OPEN',
  'KILL',
  'NAME',
  'LOAD',
  'SAVE',
  'WAIT',
  'WEND',
  'LSET',
  'RSET',
  'MID$',
  'TIME',
  'BASE',
  'DEF',
  'KEY',
  'CLS',
  'DIM',
  'FOR',
  'LET',
  'END',
  'REM',
  'RUN',
  'SET',
  'OUT',
  'VDP',
  'ANK',
  'GET',
  'PUT',
  'ON',
];

const Z80_YIELD_SIGNAL = Symbol('Z80_YIELD');
const INPUT_YIELD_SIGNAL = Symbol('INPUT_YIELD');
const Z80_STEPS_PER_FRAME = 5_000;
// MSX1 3.579545 MHz Z80 (~59,659 T-states / 60Hz frame, accounting for M1 wait states & VBlank ISR)
const Z80_MSX1_STEPS_PER_FRAME = 3_600;
// MSX1 BASIC (~700-850 simple statements/sec; e.g. FOR I=1 TO 1000:NEXT ≈ 1.2s)
const MSX1_BASIC_STMTS_PER_FRAME = 14;

type UsrStringArgLoc =
  | { kind: 'array'; name: string; indices: number[] }
  | { kind: 'var'; name: string };

interface ActiveZ80Task {
  addr: number;
  arg16: number;
  callerLabel: string;
  totalSteps: number;
  frames: number;
  loggedStall: boolean;
  lastSnapDp?: number;
  dpChangedAtFrame?: number;
  mode: 'usr' | 'stmt' | 'asm';
  usrLine?: number;
  usrStmt?: number;
  usrIdx?: number;
  usrOrdinal?: number;
  strArgLoc?: UsrStringArgLoc;
  origArgStr?: string;
}

export class BasicInterpreter {
  private display: MsxDisplay;
  private audio: RetroAudio;
  private callbacks: InterpreterCallbacks;

  private program: ProgramLine[] = [];
  private lineIndexMap = new Map<number, number>();
  private dataPool: DataItem[] = [];
  private dataPtr = 0;

  private vars = new Map<string, BasicVal>();
  private arrays = new Map<string, ArrayEntry>();
  private intLetters = new Set<string>();
  private strLetters = new Set<string>();
  private dblLetters = new Set<string>();
  private optionBase = 0;
  private userFns = new Map<string, UserFnDef>();
  private forStack: ForFrame[] = [];
  private gosubStack: GosubFrame[] = [];
  private whileStack: Array<{ lineIdx: number; stmtIdx: number }> = [];

  // Virtual in-memory filesystem for OPEN / CLOSE / PRINT# / INPUT# / BLOAD / BSAVE
  private virtualFiles = new Map<string, string>();
  private binFiles = new Map<string, VirtualBinFile>();
  private openFiles = new Map<number, VirtualFileHandle>();
  private copyArrayBuffers = new Map<string, Uint8Array>();

  // Shared 64KB MSX RAM & Z80 CPU for PEEK/POKE/BLOAD/BSAVE/DEFUSR/USR/CALL/VARPTR
  private ram = new Uint8Array(65536);
  // Dedicated 16KB RAM banks for Page 0 (&H0000..&H3FFF) and Page 1 (&H4000..&H7FFF) when switched to Slot 3 via PPI &HA8
  private page0Ram = new Uint8Array(0x4000);
  private page1Ram = new Uint8Array(0x4000);
  private page1RamBloaded = false;
  // Mounted MSX Cartridge ROM in Primary Slot 2 (Pages 0..2, &H0000..&HBFFF)
  private cartRom: Uint8Array | null = null;
  private megaRom: MegaRomMapper | null = null;
  /** Files mounted from a MegaROM embedded FAT12 ROM-disk (direct scan or H.PHYD) */
  private romDiskFiles = new Map<string, VirtualBinFile>();
  private romDiskVolume: SectorFat12Volume | null = null;
  private romDiskMountAttempted = false;
  private romDiskHimem = 0;
  private z80InStepSlice = false;
  private inHookFileDispatch = false;
  private cartRomStartAddr = 0x4000;
  private cartRomEndAddr = 0x7fff;
  private cartRomName: string | null = null;
  private cartRomStmtAddr = 0;
  private cartRomDevAddr = 0;
  private cartRomSlotReg = 0xf0;
  private pendingNewsttCommand: string | null = null;
  private pendingNewsttRunRam: { startLine: number | null } | null = null;
  private isDirectNewsttProgram = false;
  private pendingRomPostBoot: {
    romLabel: string;
    romName: string;
    headerBase: number;
    statementAddr: number;
    deviceAddr: number;
    textAddr: number;
    romSlotReg: number;
    postInitSlotReg: number;
    preInitTxttab: number;
    preInitRamSnapshot: Uint8Array;
    initReturned: boolean;
    pendingHooks: Array<{ name: string; addr: number }>;
  } | null = null;
  private comProgramRunning = false;
  // MSX2 512KB Memory Mapper (ports &HFC..&HFF, 32 x 16KB segments):
  // default segments [3, 2, 1, 0] map to page0Ram, page1Ram, ram[8000..BFFF], ram[C000..FFFF]
  private static readonly MAPPER_TOTAL_SEGMENTS = 32;
  private static readonly MAPPER_SEG_MASK = 0x1f;
  private static readonly MAPPER_PRIMARY_SLOT = 0x03;
  private static readonly MAPPER_JUMP_TABLE_ADDR = 0xf2b0;
  private static readonly MEMMAN_FAST_CALL_ADDR = 0xf2e0;
  private static readonly MEMMAN_FAST_CALL_8_ADDR = 0xf2e3;
  private static readonly MAPPER_VAR_TABLE_ADDR = 0xf2e8;
  private static readonly MEMMAN_FAST_CALL_3_ADDR = 0xf2f4;
  private static readonly MEMMAN_FAST_CALL_1_ADDR = 0xf2f7;
  private static readonly MEMMAN_FAST_CALL_2_ADDR = 0xf2fa;
  private static readonly MEMMAN_PAGE3_POOL_START = 0xf108;
  private static readonly MEMMAN_PAGE3_POOL_END = 0xf2af;
  private static readonly MEMMAN_PAGE3_OVERFLOW_START = 0xe800;
  private static readonly MEMMAN_PAGE3_OVERFLOW_END = 0xef00;
  private mapperRegs = new Uint8Array([3, 2, 1, 0]);
  private mapperExtraBanks = new Map<number, Uint8Array>();
  // Segment allocation table: 0 = free, 1 = system/TPA, 2 = user-allocated (MEMMAN / MSX-DOS2)
  private mapperSegState = new Uint8Array(32);
  private memmanPage3PoolPtr = BasicInterpreter.MEMMAN_PAGE3_POOL_START;
  private memmanPage3OverflowPtr = BasicInterpreter.MEMMAN_PAGE3_OVERFLOW_START;
  // MEMMAN 2.4 registered TSR table (persists across .COM launches until full machine reset)
  private memmanTsrs = new Map<
    string,
    { id: number; name: string; seg: number; slot: number; addr: number; sourceFile?: string }
  >();
  private memmanNextTsrId = 1;
  private pendingTsrInstall: {
    seg: number;
    slot: number;
    entryAddr: number;
    filename: string;
    headerName: string | null;
    registeredNames: string[];
  } | null = null;
  // MSX-DOS / Disk-BASIC BDOS (&HF37D / &H0005) state
  private bdosDtaAddr = 0x0080;
  private bdosSearchMatches: Array<{ name: string; bytes: Uint8Array }> = [];
  private bdosSearchIndex = 0;
  private bdosDos2SearchMatches: Array<{ name: string; bytes: Uint8Array }> = [];
  private bdosDos2SearchIndex = 0;
  private bdosHandles = new Map<number, { name: string; bytes: Uint8Array; pos: number; writable: boolean }>();
  private bdosNextHandle = 3;
  private bdosLastError = 0;
  private bdosRedirState = 0;
  private bdosEnvVars = new Map<string, string>();
  private bdosConsoleLineBuf = '';
  private bdosCallStats = new Map<number, number>();
  private comProgramName = '';
  private comCommandArgs = '';
  private varPtrMap = new Map<string, number>();
  private varPtrReverseMap = new Map<number, { key: string; kind: 'int' | 'sng' | 'str'; arrayName?: string; arrayFlat?: number }>();
  private nextVarPtrAddr = 0x8800;
  private z80: Z80Cpu;
  private vblankInterruptPending = false;
  private defUsrAddrs = new Uint16Array(10);
  private bloadRamRanges: Array<{ start: number; end: number }> = [];
  private assembledBinary: AssembledBinaryPayload | null = null;
  private psgRegLatch = 0;
  private opllRegLatch = 0;
  private opllIoLogged = false;
  // 8255 PPI state: Port A (&HA8) = primary slot select (default &HF0: P3/P2=Slot3 RAM, P1/P0=Slot0 ROM)
  private primarySlotReg = 0xf0;
  private secondarySlotRegs = new Uint8Array(4);
  private recentEnasltLog: string[] = [];
  private ppiPortC = 0;
  private ppiControl = 0x82;
  private activeZ80Task: ActiveZ80Task | null = null;
  private z80RasterSliceStartStep = 0;
  private z80RasterSliceBudget = 0;
  private z80RasterSliceActive = false;
  private completedUsrResults: Array<{
    line: number;
    stmt: number;
    ordinal: number;
    idx: number;
    value: BasicVal;
  }> = [];
  private currentStmtUsrOrdinal = 0;
  private heldKeyCodes = new Set<string>();

  // MSX BASIC 4.0/4.1 turbo R CPU mode (0=Z80, 1=R800 ROM, 2=R800 DRAM)
  public cpuMode = 0;
  // User-togglable MSX1 3.58MHz / MSX1 BASIC speed throttling mode (persists across RUN/reset)
  private msx1SpeedMode = false;

  public setMsx1SpeedMode(enabled: boolean): void {
    this.msx1SpeedMode = Boolean(enabled);
  }

  public isMsx1SpeedMode(): boolean {
    return this.msx1SpeedMode;
  }
  private kanjiMode: number | null = null;
  private useKanjiByteStrings = false;
  // MSX Kanji ROM I/O port latches (17-bit byte address: A16..A11 from &HD9/&HDB, A10..A5 from &HD8/&HDA, A4..A0 auto-inc)
  private kanji1Addr = 0;
  private kanji2Addr = 0;
  // MSX2 Clock-IC (RP5C01) 4-bit registers (4 blocks x 16 regs) for Sub-ROM REDCLK/WRTCLK
  private rtcRegs = new Uint8Array(64);
  // Compact diagnostic history for MSX2 128KB VRAM Page 2/3 debugging
  private vramDiagR14Mask = 0;
  private vramDiagAcpageMask = 0;
  private vramDiagCmdMask = 0;
  private vramDiagBiosMask = 0;
  private vramDiagSubRomMask = 0;
  private vramDiagNstwrtApMask = 0;
  private vramDiagNstwrtAMask = 0;
  private vramDiagCmdDstPageMask = 0;
  private vramDiagClsCount = 0;
  private vramDiagLastClsPc = 0;
  private vramDiagNstwrtPairs = 0;
  private timeTicks = 0;
  private hostFrameTicks = 0;
  private rngState = 0x12345678;
  private lastRnd = 0;

  // ON INTERVAL=n GOSUB line state (60Hz VDP ticks)
  private intervalPeriod = 0;
  private intervalTargetLine: number | null = null;
  private intervalInterruptState: 'off' | 'on' | 'stop' = 'off';
  private intervalAccumulator = 0;
  private inIntervalHandler = false;

  // ON SPRITE GOSUB state (MSX BASIC: OFF / ON / STOP + VBlank-latched pending event)
  private spriteInterruptLine: number | null = null;
  private spriteInterruptState: 'off' | 'on' | 'stop' = 'off';
  private spriteInterruptPending = false;
  private inSpriteHandler = false;

  // ON STRIG GOSUB state
  private strigInterruptLines = new Map<number, number>();
  private strigInterruptEnabled = new Set<number>();
  private prevStrigStates = [false, false, false, false, false];
  private inStrigHandler = false;

  // ON KEY GOSUB state (F1..F10 -> index 1..10)
  private keyInterruptLines = new Map<number, number>();
  private keyInterruptEnabled = new Set<number>();
  private pendingKeyInterrupts: number[] = [];
  private inKeyHandler = false;

  // ON STOP GOSUB state (CTRL+STOP / Break key interrupt)
  private stopInterruptLine: number | null = null;
  private stopInterruptState: 'off' | 'on' | 'stop' = 'off';
  private stopInterruptPending = false;
  private inStopHandler = false;

  // ON ERROR GOTO / RESUME / ERR / ERL state
  private onErrorLine = 0;
  private errCode = 0;
  private errLine = 0;
  private inErrorHandler = false;
  private errorPcLine = 0;
  private errorPcStmt = 0;

  // Auto-fix log for current run
  private currentFixes: AutoFixEntry[] = [];
  private runtimeFixKeys = new Set<string>();
  private lastFixedCode = '';

  // Input state (STICK, STRIG, INKEY$, PAD, Mouse, USB Gamepad)
  private keyStickDir = 0;
  private keyStrigPressed = false;
  private pendingStrigTap = false;
  private keyStrig1Pressed = false;
  private pendingStrig1Tap = false;
  private keyStrigBPressed = false;
  private pendingStrigBTap = false;
  private waitingForBlockingKey = false;
  private opllControlReg = 0x01;
  private breakPressed = false;
  private pad1StickDir = 0;
  private pad1TrigA = false;
  private pad1TrigB = false;
  private pad2StickDir = 0;
  private pad2TrigA = false;
  private pad2TrigB = false;
  private mouseLeftPressed = false;
  private mouseRightPressed = false;
  private pendingMouseLeftTap = false;
  private pendingMouseRightTap = false;
  private consumedMouseLeftTapThisStep = false;
  private consumedMouseRightTapThisStep = false;
  private strigStepLatch: Array<boolean | null> = [null, null, null, null, null];
  private pendingKeyMatrixCodes = new Set<string>();
  private pendingMatrixConfirmTap = false;
  private pendingMatrixCancelTap = false;
  private pendingMatrixClickTap = false;
  private inkeyQueue: string[] = [];
  private padX = 0;
  private padY = 0;
  private padPressed = false;
  // Per-port STICK(0..2) tap debounce (DAS-style initial repeat delay) so a quick tap
  // reliably moves 1 cell instead of 2 while holding still repeats smoothly.
  private static readonly STICK_REPEAT_DELAY_FRAMES = 10; // ~167ms at 60Hz
  private stickDebounce: Array<{
    rawDir: number;
    pendingTapDir: number;
    deliveredInitial: boolean;
    holdFrames: number;
    stepLatchedDir: number | null;
  }> = [
    { rawDir: 0, pendingTapDir: 0, deliveredInitial: false, holdFrames: 0, stepLatchedDir: null },
    { rawDir: 0, pendingTapDir: 0, deliveredInitial: false, holdFrames: 0, stepLatchedDir: null },
    { rawDir: 0, pendingTapDir: 0, deliveredInitial: false, holdFrames: 0, stepLatchedDir: null },
  ];
  // MSX Mouse relative delta accumulators & latched values (Port 1: PAD 12-14, Port 2: PAD 16-18)
  private mouseAccumX1 = 0;
  private mouseAccumY1 = 0;
  private mouseLatchX1 = 0;
  private mouseLatchY1 = 0;
  private mouseAccumX2 = 0;
  private mouseAccumY2 = 0;
  private mouseLatchX2 = 0;
  private mouseLatchY2 = 0;
  // Direct PSG R#15/R#14 MSX Mouse 4-nibble strobe protocol state (Port 1 & Port 2)
  private psgMousePhase: [number, number] = [0, 0];
  private psgMousePrevPin8: [number, number] = [0, 0];
  private psgMouseLastToggleStep: [number, number] = [0, 0];
  private psgMouseLatchedNegX: [number, number] = [0, 0];
  private psgMouseLatchedNegY: [number, number] = [0, 0];

  // Pacing control for tight STICK/STRIG/PUTSPRITE/graphics/COLOR/SOUND loops
  private pollCooldownFrames = 0;
  private pauseRemainingFrames = 0;
  private polledThisStep = false;
  private polledStickThisStep = false;
  private firstStickPollExecuted = -1;
  private currentStepExecuted = 0;
  private polledMouseThisStep = false;
  private putSpriteThisStep = false;
  private visibleSpritePlanesThisStep = new Set<number>();
  private yieldBeforeCurrentStmt = false;
  private yieldCooldownFrames = 2;
  private visualChangedThisStep = false;
  private scrolledThisStep = false;
  private bgColorChangesThisStep = 0;
  private paletteChangedThisStep = false;
  private paletteWritesThisStep = new Map<number, number>();
  private consecutiveColorOnlyFrames = 0;
  private lastInkeyPollTick = -1000;
  private psgRegsWrittenThisStep = new Set<number>();
  private extraStepCost = 0;
  private stallWindowTicks = 0;
  private stallVisitedLines = new Set<number>();
  private stallLineCounts = new Map<number, number>();
  private stallLineOverflow = false;
  private stallScreenMutated = false;
  private stallPrevWindowLines = new Set<number>();
  private stallWaitFlags = new Set<string>();
  private stallLastLoggedSig = '';

  private pcLine = 0;
  private pcStmt = 0;
  private status: RunStatus = 'READY';
  private pausedFromStatus: 'RUNNING' | 'INPUT' | null = null;
  private pendingInput: PendingInput | null = null;
  private runToken = 0;
  private lastError: string | null = null;
  private debugLog: DebugLogger;
  private vramPortWriteStart: number | null = null;
  private vramPortWriteCount = 0;
  private biosWrtvrmStart: number | null = null;
  private biosWrtvrmCount = 0;
  private biosVoiceEnvShape = [8, 8, 8];
  private interSlotCallDepth = 0;
  private interSlotReturnStack: Array<{
    prevPrimary: number;
    primary: number;
    prevSec: number;
    prevMapperPage?: number;
    prevMapperSeg?: number;
    fastCaltsrLog?: {
      tag?: string;
      label: string;
      seg: number;
      slot: number;
      target: number;
      inA: number;
      inHl: number;
    };
  }> = [];
  private hCmdActive = false;
  private hCmdReturnedUnhandled = false;

  constructor(
    display: MsxDisplay,
    audio: RetroAudio,
    callbacks: InterpreterCallbacks,
    debugLog?: DebugLogger
  ) {
    this.display = display;
    this.audio = audio;
    this.callbacks = callbacks;
    this.debugLog = debugLog ?? new DebugLogger(500);
    this.z80 = new Z80Cpu({
      ram: this.ram,
      readPort: (port) => this.readIoPort(port),
      writePort: (port, val) => this.writeIoPort(port, val),
      readMem: (addr) => this.readZ80Memory(addr),
      writeMem: (addr, val) => this.writeZ80Memory(addr, val),
      isPage0Rom: () => (this.primarySlotReg & 0x03) === 0,
      handleBiosCall: (addr, cpu) => this.handleBiosCall(addr, cpu),
      handleSystemCall: (addr, cpu) => this.handleSystemCall(addr, cpu),
      hasPendingInterrupt: () => this.vblankInterruptPending,
      serviceInterrupt: () => this.deliverPendingVblankInterrupt(),
      onUnknownOpcode: (pc, bytes, step, cpu) => {
        const hexBytes = bytes.map((b) => (b & 0xff).toString(16).toUpperCase().padStart(2, '0')).join(' ');
        this.debugLog.error('Z80', `未実装/不明な Z80 命令: ${hexBytes}`, {
          pc,
          step,
          detail: `A=${hex8(cpu.a)} HL=${hex16(cpu.hl)} DE=${hex16(cpu.de)} BC=${hex16(cpu.bc)} SP=${hex16(cpu.sp)}`,
          dedupeKey: `z80-unk|${pc}|${hexBytes}`,
        });
      },
      onUnhandledBiosCall: (addr, step, cpu) => {
        const a16 = addr & 0xffff;
        const name = MSX_BIOS_NAMES[a16];
        const label = name ? `${hex16(a16)} (${name})` : hex16(a16);
        const topStack = cpu.read16(cpu.sp);
        const trace = cpu
          .getRecentTrace(4)
          .map(
            (t) =>
              `${hex16(t.pc)}[${t.bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}]`
          )
          .join(' -> ');
        this.debugLog.warn('BIOS', `未実装 BIOS 呼出: ${label}`, {
          pc: a16,
          step,
          detail: `A=${hex8(cpu.a)} HL=${hex16(cpu.hl)} DE=${hex16(cpu.de)} BC=${hex16(cpu.bc)} SP=${hex16(cpu.sp)} (SP)=${hex16(topStack)} IX=${hex16(cpu.ix)} IY=${hex16(cpu.iy)} &HA8=${hex8(this.primarySlotReg)}${trace ? ` | trace: ${trace}` : ''}`,
          dedupeKey: `bios-unhandled|${a16}`,
        });
      },
      onNopSlide: (pc, step, cpu, aborted) => {
        const p1NonZero = this.page1Ram.some((b) => b !== 0);
        this.debugLog.warn(
          'Z80',
          `ゼロ埋め領域でのNOP暴走を検出 (${hex16(pc)}) -> ${aborted ? 'サブルーチン中断' : '呼出元へ復帰'}`,
          {
            pc: pc & 0xffff,
            step,
            detail: `SP=${hex16(cpu.sp)} A=${hex8(cpu.a)} HL=${hex16(cpu.hl)} DE=${hex16(cpu.de)} BC=${hex16(cpu.bc)} &HA8=${hex8(this.primarySlotReg)} P1RAM=${p1NonZero ? 'loaded' : 'empty'}`,
            dedupeKey: `z80-nop-slide|${pc & 0xf000}|${this.primarySlotReg}`,
          }
        );
      },
    });
    this.initSystemHooks();
    this.z80.iff1 = true;
    this.z80.iff2 = true;
    this.syncSystemWorkAreaToRam();
  }

  public getDebugLogger(): DebugLogger {
    return this.debugLog;
  }

  private flushVramWriteSummary(): void {
    if (this.vramPortWriteCount > 0 && this.vramPortWriteStart !== null) {
      const start = this.vramPortWriteStart;
      const count = this.vramPortWriteCount;
      this.vramPortWriteStart = null;
      this.vramPortWriteCount = 0;
      const dedupeKey = count === 1 ? `vram-port-1b|${start & 0xf800}` : `vram-port|${start}|${count}`;
      this.debugLog.info('VRAM', `VRAMポート書込 (&H98): ${hexVram(start)}〜 (${count}B)`, {
        dedupeKey,
      });
    }
    if (this.biosWrtvrmCount > 0 && this.biosWrtvrmStart !== null) {
      const start = this.biosWrtvrmStart;
      const count = this.biosWrtvrmCount;
      this.biosWrtvrmStart = null;
      this.biosWrtvrmCount = 0;
      this.debugLog.info('VRAM', `BIOS WRTVRM 書込: ${hexVram(start)}〜 (${count}B)`, {
        dedupeKey: `bios-wrtvrm|${start}|${count}`,
      });
    }
  }

  // ---------- Virtual Disk (Multi-File / .BIN / .BAS / .DAT) & Shared RAM Public API ----------

  public addBinFile(rawName: string, bytes: Uint8Array, relativePath?: string): VirtualBinFile {
    const parsed = parseBinFile(rawName, bytes, relativePath);
    const existing = this.binFiles.get(parsed.name);
    if (
      existing &&
      existing.relativePath &&
      parsed.relativePath &&
      existing.relativePath !== parsed.relativePath &&
      scoreMsxFileCandidate(existing) > scoreMsxFileCandidate(parsed)
    ) {
      return parsed;
    }
    this.binFiles.set(parsed.name, parsed);
    this.virtualFiles.delete(parsed.name);
    this.callbacks.onBinFilesChanged?.();
    return parsed;
  }

  public removeBinFile(rawName: string): boolean {
    const key = normalizeBinFilename(rawName);
    const removedBin = this.binFiles.delete(key);
    const removedTxt = this.virtualFiles.delete(key);
    if (removedBin || removedTxt) {
      this.callbacks.onBinFilesChanged?.();
    }
    return removedBin || removedTxt;
  }

  public clearBinFiles(): number {
    const removedCount = this.binFiles.size;
    const hadAny = this.binFiles.size > 0 || this.virtualFiles.size > 0;
    this.binFiles.clear();
    this.virtualFiles.clear();
    this.openFiles.clear();
    this.clearMemmanTsrs();
    if (hadAny) {
      this.callbacks.onBinFilesChanged?.();
    }
    return removedCount;
  }

  public listMemmanTsrs(): Array<{
    id: number;
    name: string;
    seg: number;
    slot: number;
    addr: number;
    sourceFile?: string;
  }> {
    return Array.from(this.memmanTsrs.values()).map((t) => ({ ...t }));
  }

  public clearMemmanTsrs(): void {
    this.memmanTsrs.clear();
    this.memmanNextTsrId = 1;
    this.pendingTsrInstall = null;
    this.mapperExtraBanks.clear();
    this.resetMapperAllocator();
  }

  public listBinFiles(): VirtualBinFile[] {
    return Array.from(this.binFiles.values());
  }

  public getDiskFile(rawName: string, fallbackExts: string[] = []): VirtualBinFile | undefined {
    const key = normalizeBinFilename(rawName);
    if (!key) return undefined;

    const tryKey = (candidate: string): VirtualBinFile | undefined => {
      const exact = this.binFiles.get(candidate);
      if (exact) return exact;
      if (!candidate.includes('.')) {
        for (const ext of fallbackExts) {
          const hit = this.binFiles.get(`${candidate}${ext}`);
          if (hit) return hit;
        }
      }
      return undefined;
    };

    const direct = tryKey(key);
    if (direct) return direct;

    // Fallback: MSX-DOS FAT 8.3 truncation (e.g. "OPENING12.BAS" -> "OPENING1.BAS")
    const fat83 = toFat83Filename(key);
    if (fat83 && fat83 !== key) {
      const truncated = tryKey(fat83);
      if (truncated) return truncated;
    }

    // Fallback: match against relativePath (e.g. "SUB/DATA.BIN" or "DISK.DSK/SUB/DATA.BIN")
    const normRawPath = rawName
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/^[A-Za-z0-9]{1,4}:/, '')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .trim()
      .toUpperCase();
    if (normRawPath) {
      for (const entry of this.binFiles.values()) {
        if (!entry.relativePath) continue;
        const relUpper = entry.relativePath.replace(/\\/g, '/').toUpperCase();
        if (relUpper === normRawPath || relUpper.endsWith(`/${normRawPath}`)) {
          return entry;
        }
      }
    }

    return this.getRomDiskFile(rawName, fallbackExts);
  }

  private clearRomDiskMount(): void {
    this.romDiskFiles.clear();
    this.romDiskVolume = null;
    this.romDiskMountAttempted = false;
    this.romDiskHimem = 0;
  }

  /**
   * Reads a single 512-byte logical sector from an active Disk-ROM / MegaROM
   * via its installed H.PHYD (&HFFA7) hook (MSX PHYDIO convention: CF=0 read,
   * A=0 drive A:, B=1 sector, C=mediaDesc, DE=sector, HL=buffer in Page 3 RAM).
   * Preserves all Z80 registers, slot/mapper banks, scratch buffer, and stack RAM.
   */
  private readRomDiskSectorViaPhydio(sector: number, mediaDesc: number): Uint8Array | null {
    if (this.z80InStepSlice) return null;
    const op = this.ram[0xffa7];
    if (op === 0xc9 || op === 0x00) return null;

    // Place 512B sector scratch buffer at &HC000..&HC1FF (Page 3 RAM) and keep SP
    // strictly below the Disk-ROM's HIMEM work area (recorded at mount time) so
    // BASIC programs running CLEAR 200,&HD000 never push SP into Disk-ROM buffers.
    const scratchAddr = 0xc000;
    const curHimem = this.ram[0xfc4a] | (this.ram[0xfc4b] << 8);
    const mountHimem =
      this.romDiskHimem >= 0xc600 && this.romDiskHimem <= 0xf380 ? this.romDiskHimem : 0;
    const himemBound =
      mountHimem > 0
        ? mountHimem
        : curHimem >= 0xc600 && curHimem <= 0xf380
          ? curHimem
          : 0xe800;
    const safeTop = Math.min(0xf100, Math.max(0xc600, himemBound - 0x40));
    const stkTop = this.ram[0xf674] | (this.ram[0xf675] << 8);
    const sp = stkTop >= 0xc600 && stkTop <= safeTop ? stkTop : safeTop;
    const stackBackupSize = 0x200;
    const stackBackupBase = sp - stackBackupSize;

    const savedPrimarySlot = this.primarySlotReg;
    const savedInterSlot = this.interSlotReturnStack.slice();
    const savedMegaBanks = this.megaRom ? this.megaRom.getBanks() : null;
    const savedMegaScc = this.megaRom ? this.megaRom.isSccEnabled() : false;

    const savedZ80 = {
      a: this.z80.a,
      f: this.z80.f,
      b: this.z80.b,
      c: this.z80.c,
      d: this.z80.d,
      e: this.z80.e,
      h: this.z80.h,
      l: this.z80.l,
      ix: this.z80.ix,
      iy: this.z80.iy,
      sp: this.z80.sp,
      pc: this.z80.pc,
      iff1: this.z80.iff1,
      iff2: this.z80.iff2,
      halted: this.z80.halted,
    };

    const scratchBackup = new Uint8Array(512);
    for (let i = 0; i < 512; i++) {
      scratchBackup[i] = this.readZ80Memory(scratchAddr + i);
    }
    const stackBackup = new Uint8Array(stackBackupSize);
    for (let i = 0; i < stackBackupSize; i++) {
      stackBackup[i] = this.readZ80Memory(stackBackupBase + i);
    }

    try {
      this.primarySlotReg = 0xf0;
      this.interSlotReturnStack = [];
      this.z80.a = 0; // Drive 0 (A:)
      this.z80.b = 1; // 1 sector
      this.z80.c = mediaDesc & 0xff;
      this.z80.de = sector & 0xffff;
      this.z80.hl = scratchAddr;
      this.z80.f = 0; // Carry=0 (read)

      this.z80.beginSubroutine(0xffa7, sp);
      this.z80InStepSlice = true;
      const slice = this.z80.stepSlice(300_000);
      this.z80InStepSlice = false;

      if (slice.status !== 'returned' || (this.z80.f & FLAG_C) !== 0) {
        return null;
      }

      const out = new Uint8Array(512);
      for (let i = 0; i < 512; i++) {
        out[i] = this.readZ80Memory(scratchAddr + i);
      }
      return out;
    } catch {
      return null;
    } finally {
      this.z80InStepSlice = false;
      for (let i = 0; i < 512; i++) {
        this.writeZ80Memory(scratchAddr + i, scratchBackup[i]);
      }
      for (let i = 0; i < stackBackupSize; i++) {
        this.writeZ80Memory(stackBackupBase + i, stackBackup[i]);
      }
      this.primarySlotReg = savedPrimarySlot;
      this.interSlotReturnStack = savedInterSlot;
      if (this.megaRom && savedMegaBanks) {
        this.megaRom.setBanks(savedMegaBanks, savedMegaScc);
      }
      this.z80.a = savedZ80.a;
      this.z80.f = savedZ80.f;
      this.z80.b = savedZ80.b;
      this.z80.c = savedZ80.c;
      this.z80.d = savedZ80.d;
      this.z80.e = savedZ80.e;
      this.z80.h = savedZ80.h;
      this.z80.l = savedZ80.l;
      this.z80.ix = savedZ80.ix;
      this.z80.iy = savedZ80.iy;
      this.z80.sp = savedZ80.sp;
      this.z80.pc = savedZ80.pc;
      this.z80.iff1 = savedZ80.iff1;
      this.z80.iff2 = savedZ80.iff2;
      this.z80.halted = savedZ80.halted;
    }
  }

  /**
   * Attempts to mount an embedded FAT12 ROM-disk from the currently loaded MegaROM.
   * Strategy 1: fast direct scan of MegaROM bytes on 8KB boundaries (zero Z80 side-effects).
   * Strategy 2: mount via Z80 H.PHYD (&HFFA7) sector reads (supports compressed / custom-banked ROM-disks).
   */
  private ensureRomDiskMounted(): void {
    if (this.romDiskMountAttempted) return;
    const hasPhyd = this.ram[0xffa7] !== 0xc9 && this.ram[0xffa7] !== 0x00;
    if (!this.megaRom && !hasPhyd) return;

    this.romDiskMountAttempted = true;

    // Strategy 1: direct scan for uncompressed embedded FAT12 image in MegaROM bytes
    if (this.megaRom) {
      const dskOffset = findEmbeddedDskOffset(this.megaRom.romBytes);
      if (dskOffset >= 0) {
        try {
          const extracted = extractDskImage(this.megaRom.romBytes.subarray(dskOffset));
          if (extracted.length > 0) {
            for (const entry of extracted) {
              const parsed = parseBinFile(entry.name, entry.bytes, entry.path);
              this.romDiskFiles.set(parsed.name, parsed);
            }
            const sampleNames = extracted
              .slice(0, 6)
              .map((e) => e.name)
              .join(', ');
            this.debugLog.info(
              'DISK',
              `MegaROM 内蔵ディスクをマウント: ${extracted.length}件 (FAT12 @ ${hex16(dskOffset)} / 直接解析)`,
              {
                detail: `${sampleNames}${extracted.length > 6 ? `, ... (計${extracted.length}件)` : ''}`,
              }
            );
            return;
          }
        } catch {
          // Fall through to H.PHYD sector-based mount
        }
      }
    }

    // Strategy 2: mount via Z80 H.PHYD (&HFFA7) sector reads (handles compressed / custom ROM-disks)
    if (hasPhyd && !this.z80InStepSlice) {
      const himemNow = this.ram[0xfc4a] | (this.ram[0xfc4b] << 8);
      if (himemNow >= 0xc600 && himemNow <= 0xf380) {
        this.romDiskHimem = himemNow;
      }
      const volume = mountSectorFat12Volume((sec, media) =>
        this.readRomDiskSectorViaPhydio(sec, media)
      );
      if (volume && volume.entries.length > 0) {
        this.romDiskVolume = volume;
        const sampleNames = volume.entries
          .slice(0, 6)
          .map((e) => e.name)
          .join(', ');
        this.debugLog.info(
          'DISK',
          `MegaROM 内蔵ディスクをマウント: ${volume.entries.length}件 (FAT12 / H.PHYD &HFFA7 経由)`,
          {
            detail: `${sampleNames}${volume.entries.length > 6 ? `, ... (計${volume.entries.length}件)` : ''}`,
          }
        );
      }
    }
  }

  private getRomDiskFile(rawName: string, fallbackExts: string[] = []): VirtualBinFile | undefined {
    this.ensureRomDiskMounted();
    if (this.romDiskFiles.size === 0 && !this.romDiskVolume) return undefined;

    const key = normalizeBinFilename(rawName);
    if (!key) return undefined;

    const tryCached = (candidate: string): VirtualBinFile | undefined => {
      const exact = this.romDiskFiles.get(candidate);
      if (exact) return exact;
      if (!candidate.includes('.')) {
        for (const ext of fallbackExts) {
          const hit = this.romDiskFiles.get(`${candidate}${ext}`);
          if (hit) return hit;
        }
      }
      return undefined;
    };

    const cachedDirect = tryCached(key);
    if (cachedDirect) return cachedDirect;

    const fat83 = toFat83Filename(key);
    if (fat83 && fat83 !== key) {
      const cachedTrunc = tryCached(fat83);
      if (cachedTrunc) return cachedTrunc;
    }

    const normRawPath = rawName
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/^[A-Za-z0-9]{1,4}:/, '')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .trim()
      .toUpperCase();

    if (normRawPath) {
      for (const entry of this.romDiskFiles.values()) {
        if (!entry.relativePath) continue;
        const relUpper = entry.relativePath.replace(/\\/g, '/').toUpperCase();
        if (relUpper === normRawPath || relUpper.endsWith(`/${normRawPath}`)) {
          return entry;
        }
      }
    }

    // Lazy read from H.PHYD-backed FAT12 volume
    if (this.romDiskVolume) {
      const findVolEntry = (candidate: string): SectorFat12Entry | undefined => {
        const exact = this.romDiskVolume!.entries.find((e) => e.name === candidate);
        if (exact) return exact;
        if (!candidate.includes('.')) {
          for (const ext of fallbackExts) {
            const full = `${candidate}${ext}`;
            const hit = this.romDiskVolume!.entries.find((e) => e.name === full);
            if (hit) return hit;
          }
        }
        return undefined;
      };

      let match = findVolEntry(key);
      if (!match && fat83 && fat83 !== key) {
        match = findVolEntry(fat83);
      }
      if (!match && normRawPath) {
        match = this.romDiskVolume.entries.find((e) => {
          const relUpper = e.path.replace(/\\/g, '/').toUpperCase();
          return relUpper === normRawPath || relUpper.endsWith(`/${normRawPath}`);
        });
      }

      if (match) {
        const bytes = this.romDiskVolume.readFileBytes(match);
        if (match.fileSize > 0 && bytes.length === 0) {
          this.debugLog.warn(
            'DISK',
            `MegaROM 内蔵ディスク "${match.name}" の読込に失敗 (期待 ${match.fileSize}B / 取得 0B)`
          );
          return undefined;
        }
        const parsed = parseBinFile(match.name, bytes, match.path);
        this.romDiskFiles.set(parsed.name, parsed);
        return parsed;
      }
    }

    return undefined;
  }

  private listRomDiskFilenames(): string[] {
    this.ensureRomDiskMounted();
    const names = new Set<string>();
    for (const key of this.romDiskFiles.keys()) {
      names.add(key);
    }
    if (this.romDiskVolume) {
      for (const entry of this.romDiskVolume.entries) {
        names.add(entry.name);
      }
    }
    return Array.from(names);
  }


  public getBinFile(rawName: string): VirtualBinFile | undefined {
    return this.getDiskFile(rawName, ['.BIN', '.ROM', '.DAT']);
  }

  public getVirtualTextFile(rawName: string, fallbackExts: string[] = []): string | undefined {
    const resolved = this.resolveVirtualTextFile(rawName, fallbackExts);
    return resolved?.content;
  }

  private resolveVirtualTextFile(
    rawName: string,
    fallbackExts: string[] = []
  ): { resolvedName: string; content: string; source: 'virtual' | 'disk' } | undefined {
    const key = normalizeBinFilename(rawName);
    if (!key) return undefined;

    const tryVirtualMap = (candidate: string): { resolvedName: string; content: string } | undefined => {
      if (this.virtualFiles.has(candidate)) {
        return { resolvedName: candidate, content: this.virtualFiles.get(candidate)! };
      }
      if (!candidate.includes('.')) {
        for (const ext of fallbackExts) {
          const full = `${candidate}${ext}`;
          if (this.virtualFiles.has(full)) {
            return { resolvedName: full, content: this.virtualFiles.get(full)! };
          }
        }
      }
      return undefined;
    };

    const directVirtual = tryVirtualMap(key);
    if (directVirtual) {
      return { ...directVirtual, source: 'virtual' };
    }
    const fat83 = toFat83Filename(key);
    if (fat83 && fat83 !== key) {
      const truncVirtual = tryVirtualMap(fat83);
      if (truncVirtual) {
        return { ...truncVirtual, source: 'virtual' };
      }
    }

    const diskEntry = this.getDiskFile(rawName, fallbackExts);
    if (diskEntry) {
      const content =
        diskEntry.fileKind === 'bas' || isTokenizedBasic(diskEntry.bytes)
          ? decodeBasicBuffer(diskEntry.bytes)
          : decodeTextBuffer(diskEntry.bytes);
      return { resolvedName: diskEntry.name, content, source: 'disk' };
    }
    return undefined;
  }

  public setAssembledBinary(payload: AssembledBinaryPayload | null): void {
    this.assembledBinary = payload;
  }

  private applyAssembledBinaryToRam(): void {
    if (!this.assembledBinary) return;
    for (const seg of this.assembledBinary.segments) {
      for (let i = 0; i < seg.bytes.length; i++) {
        this.ram[(seg.addr + i) & 0xffff] = seg.bytes[i];
      }
      if (seg.bytes.length > 0) {
        const start = seg.addr & 0xffff;
        this.bloadRamRanges.push({
          start,
          end: Math.min(0xffff, start + seg.bytes.length - 1),
        });
      }
    }
    const exec = this.assembledBinary.execAddr & 0xffff;
    this.defUsrAddrs[0] = exec;
    this.ram[0xf39a] = exec & 0xff;
    this.ram[0xf39b] = (exec >> 8) & 0xff;
  }

  public getRamByte(addr: number): number {
    return this.ram[addr & 0xffff];
  }

  public setRamByte(addr: number, val: number): void {
    this.ram[addr & 0xffff] = Math.floor(val) & 0xff;
  }

  public getStatus(): RunStatus {
    return this.status;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public getLastFixes(): AutoFixEntry[] {
    return this.currentFixes.slice();
  }

  public getLastFixedCode(): string {
    return this.lastFixedCode;
  }

  public getCurrentLineNumber(): number | null {
    if (this.status !== 'RUNNING' && this.status !== 'INPUT' && this.status !== 'PAUSED') return null;
    return this.program[this.pcLine]?.lineNum ?? null;
  }

  public setStickDirection(dir: number): void {
    const clamped = Math.max(0, Math.min(8, Math.floor(dir)));
    if (clamped === this.keyStickDir) return;
    this.keyStickDir = clamped;
    this.syncStickRawDirs();
  }

  public setStrigPressed(pressed: boolean): void {
    if (pressed !== this.keyStrigPressed) {
      if (pressed) {
        this.pendingStrigTap = true;
        this.pendingMatrixConfirmTap = true;
      }
      if (this.pollCooldownFrames > 0) {
        this.pollCooldownFrames = 0;
      }
    }
    this.keyStrigPressed = pressed;
  }

  public setStrig1Pressed(pressed: boolean): void {
    if (pressed !== this.keyStrig1Pressed) {
      if (pressed) {
        this.pendingStrig1Tap = true;
        this.pendingMatrixConfirmTap = true;
      }
      if (this.pollCooldownFrames > 0) {
        this.pollCooldownFrames = 0;
      }
    }
    this.keyStrig1Pressed = pressed;
  }

  public setStrigBPressed(pressed: boolean): void {
    if (pressed !== this.keyStrigBPressed) {
      if (pressed) {
        this.pendingStrigBTap = true;
        this.pendingMatrixCancelTap = true;
      }
      if (this.pollCooldownFrames > 0) {
        this.pollCooldownFrames = 0;
      }
    }
    this.keyStrigBPressed = pressed;
  }

  public setGamepadState(port: 1 | 2, dir: number, trigA: boolean, trigB = false): void {
    const clampedDir = Math.max(0, Math.min(8, Math.floor(dir)));
    if (port === 1) {
      const prevDir = this.pad1StickDir;
      const dirChanged = clampedDir !== prevDir;
      const trigARising = trigA && !this.pad1TrigA;
      const trigBRising = trigB && !this.pad1TrigB;
      const trigChanged = trigA !== this.pad1TrigA || trigB !== this.pad1TrigB;
      this.pad1StickDir = clampedDir;
      this.pad1TrigA = trigA;
      this.pad1TrigB = trigB;
      if (trigARising) this.pendingMatrixConfirmTap = true;
      if (trigBRising) this.pendingMatrixCancelTap = true;
      if (this.waitingForBlockingKey || this.hostFrameTicks - this.lastInkeyPollTick <= 180) {
        if (trigARising) this.pushInkey(' ');
        else if (trigBRising) this.pushInkey('\x1b');
        else if (dirChanged && clampedDir !== 0) {
          if (clampedDir === 1) this.pushInkey('\x1e'); // Up (CHR$(30))
          else if (clampedDir === 3) this.pushInkey('\x1c'); // Right (CHR$(28))
          else if (clampedDir === 5) this.pushInkey('\x1f'); // Down (CHR$(31))
          else if (clampedDir === 7) this.pushInkey('\x1d'); // Left (CHR$(29))
        }
      }
      if (trigChanged && this.pollCooldownFrames > 0) this.pollCooldownFrames = 0;
      if (dirChanged) this.syncStickRawDirs();
    } else {
      const dirChanged = clampedDir !== this.pad2StickDir;
      const trigChanged = trigA !== this.pad2TrigA || trigB !== this.pad2TrigB;
      this.pad2StickDir = clampedDir;
      this.pad2TrigA = trigA;
      this.pad2TrigB = trigB;
      if (trigChanged && this.pollCooldownFrames > 0) this.pollCooldownFrames = 0;
      if (dirChanged) this.syncStickRawDirs();
    }
  }

  private syncStickRawDirs(): void {
    const rawDirs = [
      this.keyStickDir !== 0 ? this.keyStickDir : this.pad1StickDir,
      this.pad1StickDir,
      this.pad2StickDir,
    ];
    let wokeNewDirection = false;
    for (let i = 0; i < 3; i++) {
      const st = this.stickDebounce[i];
      const nextDir = rawDirs[i];
      if (nextDir === st.rawDir) continue;

      const prevDir = st.rawDir;
      st.rawDir = nextDir;
      if (nextDir === 0) {
        // Released to neutral: reset hold state so the next tap responds immediately.
        // Keep pendingTapDir intact if a brief tap occurred between 60Hz frames.
        st.deliveredInitial = false;
        st.holdFrames = 0;
      } else {
        // Preserve continuous repeat when rolling directly between directions while already repeating
        const wasRepeating =
          prevDir !== 0 &&
          st.deliveredInitial &&
          st.holdFrames >= BasicInterpreter.STICK_REPEAT_DELAY_FRAMES;
        st.pendingTapDir = nextDir;
        st.deliveredInitial = false;
        st.holdFrames = wasRepeating ? BasicInterpreter.STICK_REPEAT_DELAY_FRAMES : 0;
        wokeNewDirection = true;
      }
    }
    if (wokeNewDirection && this.pollCooldownFrames > 0) {
      this.pollCooldownFrames = 0;
    }
  }

  public setPadState(x: number, y: number, pressed: boolean, rightPressed = false): void {
    const maxY = this.display.screenMode >= 5 ? Math.max(191, this.display.gfxHeight - 1) : 191;
    this.padX = Math.max(0, Math.min(255, Math.round(x)));
    this.padY = Math.max(0, Math.min(maxY, Math.round(y)));
    this.padPressed = pressed;
    const inkeyActive =
      this.waitingForBlockingKey || this.hostFrameTicks - this.lastInkeyPollTick <= 180;
    if (pressed && !this.mouseLeftPressed) {
      this.pendingMouseLeftTap = true;
      this.pendingMatrixConfirmTap = true;
      this.pendingMatrixClickTap = true;
      if (inkeyActive) {
        this.pushInkey(' ');
      }
      if (this.pollCooldownFrames > 0) this.pollCooldownFrames = 0;
    } else if (!pressed && this.mouseLeftPressed && this.pollCooldownFrames > 0) {
      this.pollCooldownFrames = 0;
    }
    if (rightPressed && !this.mouseRightPressed) {
      this.pendingMouseRightTap = true;
      this.pendingMatrixCancelTap = true;
      if (inkeyActive) {
        this.pushInkey('\x1b');
      }
      if (this.pollCooldownFrames > 0) this.pollCooldownFrames = 0;
    } else if (!rightPressed && this.mouseRightPressed && this.pollCooldownFrames > 0) {
      this.pollCooldownFrames = 0;
    }
    this.mouseLeftPressed = pressed;
    this.mouseRightPressed = rightPressed;
  }

  public addMouseDelta(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const clamp = (v: number): number => Math.max(-1024, Math.min(1024, v));
    this.mouseAccumX1 = clamp(this.mouseAccumX1 + dx);
    this.mouseAccumY1 = clamp(this.mouseAccumY1 + dy);
    this.mouseAccumX2 = clamp(this.mouseAccumX2 + dx);
    this.mouseAccumY2 = clamp(this.mouseAccumY2 + dy);
  }

  public resetMouseDelta(): void {
    this.mouseAccumX1 = 0;
    this.mouseAccumY1 = 0;
    this.mouseLatchX1 = 0;
    this.mouseLatchY1 = 0;
    this.mouseAccumX2 = 0;
    this.mouseAccumY2 = 0;
    this.mouseLatchX2 = 0;
    this.mouseLatchY2 = 0;
    this.psgMousePhase = [0, 0];
    this.psgMousePrevPin8 = [0, 0];
    this.psgMouseLastToggleStep = [0, 0];
    this.psgMouseLatchedNegX = [0, 0];
    this.psgMouseLatchedNegY = [0, 0];
  }

  private getStickDirection(id: number): number {
    const n = Math.floor(id);
    if (n < 0 || n > 2) return 0;
    const st = this.stickDebounce[n];
    // Return the same latched value for all STICK(n) calls within the same step()
    // so multi-branch checks (IF STICK(0)=1 ... IF STICK(0)=3 ...) stay consistent.
    if (st.stepLatchedDir !== null) {
      return st.stepLatchedDir;
    }

    const effectiveDir = st.rawDir !== 0 ? st.rawDir : st.pendingTapDir;
    if (effectiveDir === 0) {
      st.stepLatchedDir = 0;
      return 0;
    }

    if (!st.deliveredInitial) {
      st.deliveredInitial = true;
      st.pendingTapDir = 0;
      st.stepLatchedDir = effectiveDir;
      return effectiveDir;
    }

    if (st.holdFrames >= BasicInterpreter.STICK_REPEAT_DELAY_FRAMES) {
      st.stepLatchedDir = effectiveDir;
      return effectiveDir;
    }

    st.stepLatchedDir = 0;
    return 0;
  }

  private getStrigState(id: number, consumeTap = false): boolean {
    const n = Math.floor(id);
    if (n < 0 || n > 4) return false;
    if (consumeTap && this.strigStepLatch[n] !== null) {
      return this.strigStepLatch[n]!;
    }
    let pressed = false;
    // STRIG(0): Space/Z/Enter key + USB gamepad 1 button A + canvas left click (keep B button strictly on STRIG(3))
    if (n === 0) {
      if (this.keyStrigPressed || this.pad1TrigA || this.mouseLeftPressed) {
        if (consumeTap) {
          this.pendingStrigTap = false;
          if (this.pendingMouseLeftTap) this.consumedMouseLeftTapThisStep = true;
        }
        pressed = true;
      } else if (this.pendingStrigTap || this.pendingMouseLeftTap) {
        if (consumeTap) {
          this.pendingStrigTap = false;
          if (this.pendingMouseLeftTap) this.consumedMouseLeftTapThisStep = true;
        }
        pressed = true;
      }
    } else if (n === 1) {
      // STRIG(1): Joystick port 1 trigger A (Z key, USB pad 1 A, or mouse left button)
      if (this.pad1TrigA || this.keyStrig1Pressed || this.mouseLeftPressed) {
        if (consumeTap) {
          this.pendingStrig1Tap = false;
          if (this.pendingMouseLeftTap) this.consumedMouseLeftTapThisStep = true;
        }
        pressed = true;
      } else if (this.pendingStrig1Tap || this.pendingMouseLeftTap) {
        if (consumeTap) {
          this.pendingStrig1Tap = false;
          if (this.pendingMouseLeftTap) this.consumedMouseLeftTapThisStep = true;
        }
        pressed = true;
      }
    } else if (n === 2) {
      // STRIG(2): Joystick port 2 trigger A (or mouse left button)
      if (this.pad2TrigA || this.mouseLeftPressed) {
        if (consumeTap && this.pendingMouseLeftTap) this.consumedMouseLeftTapThisStep = true;
        pressed = true;
      } else if (this.pendingMouseLeftTap) {
        if (consumeTap) this.consumedMouseLeftTapThisStep = true;
        pressed = true;
      }
    } else if (n === 3) {
      // STRIG(3): Joystick port 1 trigger B / Cancel (X/ESC/BS keys, USB pad 1 B, or mouse right button)
      if (this.pad1TrigB || this.keyStrigBPressed || this.mouseRightPressed) {
        if (consumeTap) {
          this.pendingStrigBTap = false;
          if (this.pendingMouseRightTap) this.consumedMouseRightTapThisStep = true;
        }
        pressed = true;
      } else if (this.pendingStrigBTap || this.pendingMouseRightTap) {
        if (consumeTap) {
          this.pendingStrigBTap = false;
          if (this.pendingMouseRightTap) this.consumedMouseRightTapThisStep = true;
        }
        pressed = true;
      }
    } else if (n === 4) {
      // STRIG(4): Joystick port 2 trigger B (or mouse right button)
      if (this.pad2TrigB || this.mouseRightPressed) {
        if (consumeTap && this.pendingMouseRightTap) this.consumedMouseRightTapThisStep = true;
        pressed = true;
      } else if (this.pendingMouseRightTap) {
        if (consumeTap) this.consumedMouseRightTapThisStep = true;
        pressed = true;
      }
    }
    if (consumeTap) {
      this.strigStepLatch[n] = pressed;
    }
    return pressed;
  }

  private readPad(n: number): number {
    this.polledThisStep = true;
    const id = Math.floor(n);
    // Touchpad (Port 1: 0..3, Port 2: 4..7) & Lightpen (8..11)
    if (id === 0 || id === 4 || id === 8 || id === 3 || id === 7 || id === 11) {
      if (id === 0 || id === 4 || id === 8) {
        this.ram[0xfc9d] = this.padX & 0xff; // PADX
        this.ram[0xfc9c] = this.padY & 0xff; // PADY
      }
      const pressed = this.padPressed || this.getStrigState(1, true);
      return pressed ? -1 : 0;
    }
    if (id === 1 || id === 5 || id === 9) return this.padX;
    if (id === 2 || id === 6 || id === 10) return this.padY;
    // MSX Mouse Port 1 (12: latch & status, 13: delta X, 14: delta Y, 15: unused/0)
    if (id >= 12 && id <= 19) {
      this.polledMouseThisStep = true;
    }
    if (id === 12) {
      const dx = Math.max(-128, Math.min(127, Math.round(this.mouseAccumX1)));
      const dy = Math.max(-128, Math.min(127, Math.round(this.mouseAccumY1)));
      this.mouseLatchX1 = dx;
      this.mouseLatchY1 = dy;
      this.mouseAccumX1 -= dx;
      this.mouseAccumY1 -= dy;
      this.ram[0xfc9d] = dx & 0xff; // PADX
      this.ram[0xfc9c] = dy & 0xff; // PADY
      return -1;
    }
    if (id === 13) return this.mouseLatchX1;
    if (id === 14) return this.mouseLatchY1;
    if (id === 15) return 0;
    // MSX Mouse Port 2 (16: latch & status, 17: delta X, 18: delta Y, 19: unused/0)
    if (id === 16) {
      const dx = Math.max(-128, Math.min(127, Math.round(this.mouseAccumX2)));
      const dy = Math.max(-128, Math.min(127, Math.round(this.mouseAccumY2)));
      this.mouseLatchX2 = dx;
      this.mouseLatchY2 = dy;
      this.mouseAccumX2 -= dx;
      this.mouseAccumY2 -= dy;
      this.ram[0xfc9d] = dx & 0xff; // PADX
      this.ram[0xfc9c] = dy & 0xff; // PADY
      return -1;
    }
    if (id === 17) return this.mouseLatchX2;
    if (id === 18) return this.mouseLatchY2;
    if (id === 19) return 0;
    return 0;
  }

  public triggerFunctionKey(keyNum: number): void {
    if (keyNum >= 1 && keyNum <= 10 && this.keyInterruptEnabled.has(keyNum)) {
      if (this.pendingKeyInterrupts.length < 8) {
        this.pendingKeyInterrupts.push(keyNum);
      }
    }
  }

  public isInkeyPollingActive(): boolean {
    if (this.status !== 'RUNNING') return false;
    return this.waitingForBlockingKey || this.hostFrameTicks - this.lastInkeyPollTick <= 180;
  }

  public pushInkey(ch: string): void {
    if (!ch) return;
    if (this.inkeyQueue.length >= 16) {
      this.inkeyQueue.shift();
    }
    this.inkeyQueue.push(ch);
    if (this.pollCooldownFrames > 0) {
      this.pollCooldownFrames = 0;
    }
  }

  public setBreakPressed(pressed: boolean): void {
    this.breakPressed = pressed;
    if (
      pressed &&
      !this.inStopHandler &&
      (this.stopInterruptState === 'on' || this.stopInterruptState === 'stop')
    ) {
      this.stopInterruptPending = true;
    }
  }

  public setHeldKeyCodes(codes: ReadonlySet<string>): void {
    let addedNew = false;
    for (const c of codes) {
      if (!this.heldKeyCodes.has(c)) {
        this.pendingKeyMatrixCodes.add(c);
        addedNew = true;
      }
    }
    this.heldKeyCodes.clear();
    for (const c of codes) {
      this.heldKeyCodes.add(c);
    }
    if (addedNew && this.pollCooldownFrames > 0) {
      this.pollCooldownFrames = 0;
    }
  }

  /**
   * Returns live, un-debounced stick direction for Z80 BIOS GTSTCK (&H00D5)
   * so 60Hz machine-language sprite loops move smoothly every frame.
   */
  private getRawStickDirection(id: number): number {
    const n = Math.floor(id);
    if (n < 0 || n > 2) return 0;
    const st = this.stickDebounce[n];
    if (st.rawDir !== 0) {
      st.pendingTapDir = 0;
      return st.rawDir;
    }
    if (st.pendingTapDir !== 0) {
      const dir = st.pendingTapDir;
      st.pendingTapDir = 0;
      return dir;
    }
    return 0;
  }

  /**
   * Standard MSX keyboard matrix (active-low: bit=0 pressed, bit=1 released)
   * used by BIOS SNSMAT (&H0141), PEEK(&HFBE5..&HFBEF), and PPI port &HA9/&HAA.
   */
  private readKeyMatrixRow(row: number): number {
    const r = row & 0x0f;
    const has = (code: string): boolean =>
      this.heldKeyCodes.has(code) || this.pendingKeyMatrixCodes.has(code);
    let mask = 0xff;
    const clearBit = (bit: number): void => {
      mask &= ~(1 << bit);
    };
    switch (r) {
      case 0:
        if (has('Digit0')) clearBit(0);
        if (has('Digit1')) clearBit(1);
        if (has('Digit2')) clearBit(2);
        if (has('Digit3')) clearBit(3);
        if (has('Digit4')) clearBit(4);
        if (has('Digit5')) clearBit(5);
        if (has('Digit6')) clearBit(6);
        if (has('Digit7')) clearBit(7);
        break;
      case 1:
        if (has('Digit8')) clearBit(0);
        if (has('Digit9')) clearBit(1);
        if (has('Minus')) clearBit(2);
        if (has('Equal')) clearBit(3);
        if (has('Backslash') || has('IntlYen')) clearBit(4);
        if (has('BracketLeft')) clearBit(5);
        if (has('BracketRight')) clearBit(6);
        if (has('Semicolon')) clearBit(7);
        break;
      case 2:
        if (has('Quote')) clearBit(0);
        if (has('Backquote')) clearBit(1);
        if (has('Comma')) clearBit(2);
        if (has('Period')) clearBit(3);
        if (has('Slash')) clearBit(4);
        if (has('IntlRo')) clearBit(5);
        if (has('KeyA')) clearBit(6);
        if (has('KeyB')) clearBit(7);
        break;
      case 3:
        if (has('KeyC')) clearBit(0);
        if (has('KeyD')) clearBit(1);
        if (has('KeyE')) clearBit(2);
        if (has('KeyF')) clearBit(3);
        if (has('KeyG')) clearBit(4);
        if (has('KeyH')) clearBit(5);
        if (has('KeyI')) clearBit(6);
        if (has('KeyJ')) clearBit(7);
        break;
      case 4:
        if (has('KeyK')) clearBit(0);
        if (has('KeyL')) clearBit(1);
        if (has('KeyM')) clearBit(2);
        if (has('KeyN')) clearBit(3);
        if (has('KeyO')) clearBit(4);
        if (has('KeyP')) clearBit(5);
        if (has('KeyQ')) clearBit(6);
        if (has('KeyR')) clearBit(7);
        break;
      case 5:
        if (has('KeyS')) clearBit(0);
        if (has('KeyT')) clearBit(1);
        if (has('KeyU')) clearBit(2);
        if (has('KeyV')) clearBit(3);
        if (has('KeyW')) clearBit(4);
        if (has('KeyX')) clearBit(5);
        if (has('KeyY')) clearBit(6);
        if (has('KeyZ')) clearBit(7);
        break;
      case 6:
        if (has('ShiftLeft') || has('ShiftRight')) clearBit(0);
        if (has('ControlLeft') || has('ControlRight')) clearBit(1);
        if (has('AltLeft')) clearBit(2);
        if (has('CapsLock')) clearBit(3);
        if (has('AltRight')) clearBit(4);
        if (has('F1')) clearBit(5);
        if (has('F2')) clearBit(6);
        if (has('F3')) clearBit(7);
        break;
      case 7:
        if (has('F4')) clearBit(0);
        if (has('F5')) clearBit(1);
        if (
          has('Escape') ||
          this.keyStrigBPressed ||
          this.mouseRightPressed ||
          this.pendingMatrixCancelTap
        ) {
          clearBit(2);
        }
        if (has('Tab')) clearBit(3);
        if (this.breakPressed || has('Pause')) clearBit(4);
        if (has('Backspace')) clearBit(5);
        if (has('End')) clearBit(6);
        if (
          has('Enter') ||
          has('NumpadEnter') ||
          this.mouseLeftPressed ||
          this.pendingMatrixClickTap
        ) {
          clearBit(7);
        }
        break;
      case 8: {
        // Use live rawDir (not stickDebounce.pendingTapDir, which only clears on STICK(0) calls)
        // plus 1-frame pendingKeyMatrixCodes/pendingMatrixConfirmTap so PEEK(&HFBED) catches fast taps without sticking.
        const dir = this.stickDebounce[0].rawDir;
        const up = has('ArrowUp') || dir === 1 || dir === 2 || dir === 8;
        const right = has('ArrowRight') || dir === 2 || dir === 3 || dir === 4;
        const down = has('ArrowDown') || dir === 4 || dir === 5 || dir === 6;
        const left = has('ArrowLeft') || dir === 6 || dir === 7 || dir === 8;
        if (
          has('Space') ||
          this.keyStrigPressed ||
          this.pad1TrigA ||
          this.mouseLeftPressed ||
          this.pendingMatrixConfirmTap
        ) {
          clearBit(0);
        }
        if (has('Home')) clearBit(1);
        if (has('Insert')) clearBit(2);
        if (has('Delete')) clearBit(3);
        if (left) clearBit(4);
        if (up) clearBit(5);
        if (down) clearBit(6);
        if (right) clearBit(7);
        break;
      }
      case 9:
        if (has('NumpadMultiply')) clearBit(0);
        if (has('NumpadAdd')) clearBit(1);
        if (has('NumpadDivide')) clearBit(2);
        if (has('Numpad0')) clearBit(3);
        if (has('Numpad1')) clearBit(4);
        if (has('Numpad2')) clearBit(5);
        if (has('Numpad3')) clearBit(6);
        if (has('Numpad4')) clearBit(7);
        break;
      case 10:
        if (has('Numpad5')) clearBit(0);
        if (has('Numpad6')) clearBit(1);
        if (has('Numpad7')) clearBit(2);
        if (has('Numpad8')) clearBit(3);
        if (has('Numpad9')) clearBit(4);
        if (has('NumpadSubtract')) clearBit(5);
        if (has('NumpadComma')) clearBit(6);
        if (has('NumpadDecimal')) clearBit(7);
        break;
      default:
        break;
    }
    return mask & 0xff;
  }

  public clearInput(): void {
    this.heldKeyCodes.clear();
    this.pendingKeyMatrixCodes.clear();
    this.pendingMatrixConfirmTap = false;
    this.pendingMatrixCancelTap = false;
    this.pendingMatrixClickTap = false;
    this.keyStickDir = 0;
    this.keyStrigPressed = false;
    this.pendingStrigTap = false;
    this.keyStrig1Pressed = false;
    this.pendingStrig1Tap = false;
    this.keyStrigBPressed = false;
    this.pendingStrigBTap = false;
    this.waitingForBlockingKey = false;
    this.breakPressed = false;
    this.pad1StickDir = 0;
    this.pad1TrigA = false;
    this.pad1TrigB = false;
    this.pad2StickDir = 0;
    this.pad2TrigA = false;
    this.pad2TrigB = false;
    this.mouseLeftPressed = false;
    this.mouseRightPressed = false;
    this.pendingMouseLeftTap = false;
    this.pendingMouseRightTap = false;
    this.consumedMouseLeftTapThisStep = false;
    this.consumedMouseRightTapThisStep = false;
    this.strigStepLatch.fill(null);
    this.prevStrigStates.fill(false);
    this.inkeyQueue = [];
    this.padPressed = false;
    for (const st of this.stickDebounce) {
      st.rawDir = 0;
      st.pendingTapDir = 0;
      st.deliveredInitial = false;
      st.holdFrames = 0;
      st.stepLatchedDir = null;
    }
    this.resetMouseDelta();
  }

  /**
   * Clears one-shot tap latches at the end of a 60Hz execution step (both BASIC and Z80)
   * so brief taps are observed for at most one active frame and can never stick on.
   */
  private flushOneShotInputTaps(): void {
    this.pendingKeyMatrixCodes.clear();
    this.pendingMatrixConfirmTap = false;
    this.pendingMatrixCancelTap = false;
    this.pendingMatrixClickTap = false;
    this.pendingStrigTap = false;
    this.pendingStrig1Tap = false;
    this.pendingStrigBTap = false;
    this.pendingMouseLeftTap = false;
    this.pendingMouseRightTap = false;
    this.consumedMouseLeftTapThisStep = false;
    this.consumedMouseRightTapThisStep = false;
  }

  private resetRuntimeState(preserveResident = false, preserveOpenFiles = false): void {
    this.vars.clear();
    this.arrays.clear();
    this.copyArrayBuffers.clear();
    this.varPtrMap.clear();
    this.varPtrReverseMap.clear();
    this.nextVarPtrAddr = 0x8800;
    this.intLetters.clear();
    this.strLetters.clear();
    this.dblLetters.clear();
    this.optionBase = 0;
    this.userFns.clear();
    this.forStack = [];
    this.gosubStack = [];
    this.whileStack = [];
    if (!preserveOpenFiles) {
      this.openFiles.clear();
    }
    this.dataPtr = 0;
    this.cpuMode = 0;
    this.timeTicks = 0;
    this.rngState = (Math.floor(Math.random() * 0x7fffffff) ^ 0x5a5a5a5a) >>> 0 || 1;
    this.lastRnd = 0;
    this.intervalPeriod = 0;
    this.intervalTargetLine = null;
    this.intervalInterruptState = 'off';
    this.intervalAccumulator = 0;
    this.inIntervalHandler = false;
    this.spriteInterruptLine = null;
    this.spriteInterruptState = 'off';
    this.spriteInterruptPending = false;
    this.inSpriteHandler = false;
    this.display.clearSpriteCollisionLatch();
    this.display.resetDefaultWidths();
    this.strigInterruptLines.clear();
    this.strigInterruptEnabled.clear();
    this.prevStrigStates.fill(false);
    this.pendingStrigTap = false;
    this.pendingStrig1Tap = false;
    this.pendingStrigBTap = false;
    this.pendingMouseLeftTap = false;
    this.pendingMouseRightTap = false;
    this.consumedMouseLeftTapThisStep = false;
    this.consumedMouseRightTapThisStep = false;
    this.waitingForBlockingKey = false;
    this.strigStepLatch.fill(null);
    this.pendingKeyMatrixCodes.clear();
    this.pendingMatrixConfirmTap = false;
    this.pendingMatrixCancelTap = false;
    this.pendingMatrixClickTap = false;
    this.inStrigHandler = false;
    this.resetMouseDelta();
    this.keyInterruptLines.clear();
    this.keyInterruptEnabled.clear();
    this.pendingKeyInterrupts = [];
    this.inKeyHandler = false;
    this.stopInterruptLine = null;
    this.stopInterruptState = 'off';
    this.stopInterruptPending = false;
    this.inStopHandler = false;
    this.onErrorLine = 0;
    this.errCode = 0;
    this.errLine = 0;
    this.inErrorHandler = false;
    this.pollCooldownFrames = 0;
    this.pauseRemainingFrames = 0;
    this.firstStickPollExecuted = -1;
    this.currentStepExecuted = 0;
    for (const st of this.stickDebounce) {
      st.pendingTapDir = 0;
      st.deliveredInitial = false;
      st.holdFrames = 0;
      st.stepLatchedDir = null;
    }
    this.visibleSpritePlanesThisStep.clear();
    this.yieldBeforeCurrentStmt = false;
    this.yieldCooldownFrames = 2;
    this.visualChangedThisStep = false;
    this.scrolledThisStep = false;
    this.bgColorChangesThisStep = 0;
    this.paletteWritesThisStep.clear();
    this.consecutiveColorOnlyFrames = 0;
    this.lastInkeyPollTick = -1000;
    this.psgRegsWrittenThisStep.clear();
    this.extraStepCost = 0;
    this.stallWindowTicks = 0;
    this.stallVisitedLines.clear();
    this.stallLineCounts.clear();
    this.stallLineOverflow = false;
    this.stallScreenMutated = false;
    this.stallPrevWindowLines.clear();
    this.stallWaitFlags.clear();
    this.stallLastLoggedSig = '';
    this.psgRegLatch = 0;
    this.opllRegLatch = 0;
    this.opllIoLogged = false;
    this.kanji1Addr = 0;
    this.kanji2Addr = 0;
    this.ppiPortC = 0;
    this.activeZ80Task = null;
    this.pendingNewsttCommand = null;
    this.pendingNewsttRunRam = null;
    this.isDirectNewsttProgram = false;
    this.pendingRomPostBoot = null;
    this.completedUsrResults = [];
    this.currentStmtUsrOrdinal = 0;
    this.interSlotReturnStack = [];
    if (!preserveResident) {
      this.kanjiMode = null;
      this.useKanjiByteStrings = false;
      this.display.setKanjiMode(null);
      this.defUsrAddrs.fill(0);
      this.bloadRamRanges = [];
      this.initSystemHooks();
    } else {
      // Preserve DEFUSR0..9 (USRTAB), H.TIMI/system hooks, Page 0/1 RAM drivers, Kanji mode, and HIMEM
      // across chained RUN "FILE.BAS" (matching real MSX-BASIC behavior).
      this.primarySlotReg = 0xf0;
    }
    this.display.resetVdpLatch();
    this.vblankInterruptPending = false;
    this.z80.iff1 = true;
    this.z80.iff2 = true;
    this.syncSystemWorkAreaToRam();
  }

  public isPaused(): boolean {
    return this.status === 'PAUSED';
  }

  public pauseExecution(): boolean {
    if (this.status !== 'RUNNING' && this.status !== 'INPUT') return false;
    this.pausedFromStatus = this.status;
    this.status = 'PAUSED';
    this.audio.pauseProgramAudio();
    this.callbacks.onStatusChange('PAUSED', this.program[this.pcLine]?.lineNum ?? null);
    return true;
  }

  public resumeExecution(): boolean {
    if (this.status !== 'PAUSED') return false;
    const nextStatus = this.pausedFromStatus ?? 'RUNNING';
    this.pausedFromStatus = null;
    this.status = nextStatus;
    this.audio.resumeProgramAudio();
    this.callbacks.onStatusChange(nextStatus, this.program[this.pcLine]?.lineNum ?? null);
    return true;
  }

  public stop(): void {
    this.runToken++;
    this.pausedFromStatus = null;
    this.pauseRemainingFrames = 0;
    this.waitingForBlockingKey = false;
    this.vblankInterruptPending = false;
    if (this.activeZ80Task) {
      this.flushVramWriteSummary();
      this.debugLog.info(
        'Z80',
        `${this.activeZ80Task.callerLabel} (${hex16(this.activeZ80Task.addr)}) 停止 (${this.activeZ80Task.totalSteps} steps)`,
        {
          pc: this.z80.pc,
          step: this.activeZ80Task.totalSteps,
        }
      );
      this.activeZ80Task = null;
      this.completedUsrResults = [];
      this.currentStmtUsrOrdinal = 0;
    }
    this.pendingNewsttCommand = null;
    this.pendingNewsttRunRam = null;
    this.isDirectNewsttProgram = false;
    this.pendingRomPostBoot = null;
    this.interSlotReturnStack = [];
    this.initSystemHooks();
    this.ram[0xfb3f] = 0; // MUSICF: stop BIOS background music
    this.ram[0xfb40] = 0; // PLYCNT: clear queued BIOS music blocks
    this.audio.stopAllProgramAudio();
    this.pendingInput = null;
    this.intervalInterruptState = 'off';
    this.intervalAccumulator = 0;
    this.inIntervalHandler = false;
    this.spriteInterruptState = 'off';
    this.spriteInterruptPending = false;
    this.inSpriteHandler = false;
    this.stopInterruptState = 'off';
    this.stopInterruptPending = false;
    this.inStopHandler = false;
    this.display.clearSpriteCollisionLatch();
    this.callbacks.onInputResolved();
    if (this.status === 'RUNNING' || this.status === 'INPUT' || this.status === 'PAUSED') {
      const r1 = this.display.getVdp(1);
      if ((r1 & 0x40) === 0) {
        this.display.setVdp(1, r1 | 0x40);
      }
      const lineNum = this.program[this.pcLine]?.lineNum;
      this.display.printLine(lineNum ? `Break in ${lineNum}` : 'Break');
      this.display.printLine('Ok');
      this.display.render();
      this.status = 'STOPPED';
      this.callbacks.onStatusChange('STOPPED', null);
    }
  }

  /**
   * Detects whether an MSX BASIC program uses the International MSX1 graphic charset
   * (0x01..0x10 = ☺☻♥♦♣♠•◘..., 0x1D..0x1F = ╱╲╳) rather than the Japanese kanji/kana
   * charset (月火水木...年... / hiragana / katakana).
   */
  private detectInternationalCharset(source: string): boolean {
    // Any fullwidth Japanese hiragana, katakana, or CJK kanji -> Japanese charset
    if (/[\u3040-\u309f\u30a0-\u30ff\u4e00-\u9fff]/.test(source)) {
      return false;
    }
    // 3+ distinct halfwidth katakana characters (e.g. ｽｺｱ, ｹﾞｰﾑ) -> Japanese charset
    const kataSet = new Set<number>();
    let hasGraphicEscape = false;
    let hasHighGraphicTile = false;
    for (let i = 0; i < source.length; i++) {
      const code = source.charCodeAt(i);
      if (code >= 0xff61 && code <= 0xff9f) {
        kataSet.add(code);
        if (code === 0xff83) hasHighGraphicTile = true; // 0xC3 (ﾃ / graphic block)
        if (kataSet.size >= 3) return false;
      } else if (code === 0x01 && i + 1 < source.length) {
        const next = source.charCodeAt(i + 1);
        if (next >= 0x40 && next <= 0x5f) {
          hasGraphicEscape = true;
        }
      }
    }
    if (hasGraphicEscape || hasHighGraphicTile) {
      return true;
    }
    // Also detect explicit CHR$(1) graphic escape usage in non-Japanese programs
    if (/\bCHR\$\s*\(\s*1\s*\)/i.test(source)) {
      return true;
    }
    return false;
  }

  public run(source: string): void {
    this.runToken++;
    this.pausedFromStatus = null;
    this.clearInput();
    this.audio.resetMmlState();
    this.pendingInput = null;
    this.callbacks.onInputResolved();

    this.resetRuntimeState();
    this.display.setInternationalCharset(this.detectInternationalCharset(source));
    if (this.display.screenMode !== 1 || this.display.hasCustomVram()) {
      this.display.setScreen(1);
    } else if ((this.display.getVdp(1) & 0x40) === 0) {
      this.display.setVdp(1, this.display.getVdp(1) | 0x40);
    }
    this.applyAssembledBinaryToRam();
    this.dataPool = [];
    this.inkeyQueue = [];
    this.lastError = null;
    this.currentFixes = [];
    this.runtimeFixKeys.clear();

    // Auto-fix static syntax issues before compiling so malformed code can still run
    const fixResult = autoFixBasicProgram(source);
    const effectiveSource = fixResult.code;
    this.lastFixedCode = effectiveSource;
    if (fixResult.fixes.length > 0) {
      this.currentFixes.push(...fixResult.fixes);
      this.callbacks.onAutoFix?.(this.currentFixes.slice(), this.lastFixedCode);
    } else {
      this.callbacks.onAutoFix?.([], source);
    }

    const parsed = this.parseProgram(effectiveSource);
    if (parsed.error) {
      this.recordRuntimeFix(parsed.error.lineNum, parsed.error.jaMsg);
    }

    this.program = parsed.lines;
    this.dataPool = parsed.dataPool;
    this.lineIndexMap.clear();
    this.program.forEach((l, idx) => this.lineIndexMap.set(l.lineNum, idx));
    this.syncProgramTextToRam();

    if (this.program.length === 0) {
      this.display.printLine('Ok');
      this.display.render();
      this.status = 'READY';
      this.callbacks.onStatusChange('READY', null);
      return;
    }

    this.pcLine = 0;
    this.pcStmt = 0;
    this.status = 'RUNNING';
    this.callbacks.onStatusChange('RUNNING', this.program[0].lineNum);
  }

  public runMachineCodeOnly(): void {
    this.runToken++;
    this.pausedFromStatus = null;
    this.clearInput();
    this.audio.resetMmlState();
    this.pendingInput = null;
    this.callbacks.onInputResolved();

    this.resetRuntimeState();
    this.applyAssembledBinaryToRam();
    this.dataPool = [];
    this.inkeyQueue = [];
    this.lastError = null;
    this.currentFixes = [];
    this.runtimeFixKeys.clear();
    this.callbacks.onAutoFix?.([], '');
    this.program = [];
    this.lineIndexMap.clear();

    this.display.setScreen(0);
    this.display.cls();

    if (!this.assembledBinary) {
      this.display.printLine('Ok');
      this.display.render();
      this.status = 'READY';
      this.callbacks.onStatusChange('READY', null);
      return;
    }

    this.status = 'RUNNING';
    this.callbacks.onStatusChange('RUNNING', null);
    this.debugLog.info(
      'CALL',
      `ASM 直接実行開始: ${hex16(this.assembledBinary.execAddr)} (${this.assembledBinary.binFile.payloadLength}B)`,
      {
        pc: this.assembledBinary.execAddr,
        detail: `読込開始=${hex16(this.assembledBinary.startAddr)}`,
      }
    );
    this.runZ80Routine(this.assembledBinary.execAddr, 0, 'ASM', 'asm');
    if (!this.activeZ80Task && this.status === 'RUNNING') {
      this.display.printLine('Ok');
      this.display.render();
      this.status = 'READY';
      this.callbacks.onStatusChange('READY', null);
    }
  }

  public submitInput(rawValue: string): void {
    if (this.status !== 'INPUT' || !this.pendingInput) return;
    const { targets, isLineInput } = this.pendingInput;
    this.pendingInput = null;
    this.callbacks.onInputResolved();

    this.display.printLine(rawValue);

    const assignOne = (target: string, rawField: string): void => {
      const targetBase =
        target.match(/^([A-Za-z][A-Za-z0-9$%!#]*)/)?.[1]?.toUpperCase() ??
        target.toUpperCase();
      const canonBase = this.canonicalVarName(targetBase);
      if (this.isStringVarName(canonBase)) {
        this.assignTarget(target, rawField);
      } else {
        this.assignTarget(target, this.parseBasicNumber(rawField));
      }
    };

    if (isLineInput || targets.length <= 1) {
      if (targets[0]) {
        assignOne(targets[0], rawValue);
      }
    } else {
      const fields = this.splitTopLevelArgs(rawValue).map((f) => {
        const t = f.trim();
        if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
          return t.slice(1, -1);
        }
        return t;
      });
      for (let i = 0; i < targets.length; i++) {
        assignOne(targets[i], fields[i] ?? '');
      }
    }

    this.status = 'RUNNING';
    this.advancePc();
    this.callbacks.onStatusChange('RUNNING', this.program[this.pcLine]?.lineNum ?? null);
  }

  private recordRuntimeFix(lineNum: number | null, reason: string, original?: string): void {
    const key = `${lineNum ?? 'x'}:${reason}`;
    if (this.runtimeFixKeys.has(key) || this.currentFixes.length >= 30) return;
    this.runtimeFixKeys.add(key);
    this.currentFixes.push({
      lineNum,
      reason,
      original,
      kind: 'runtime',
    });
    this.debugLog.warn(
      'BASIC',
      `行 ${lineNum ?? '?'} ${reason}`,
      {
        detail: original ? original.slice(0, 96) : undefined,
        dedupeKey: `basic-fix|${key}`,
      }
    );
    this.callbacks.onAutoFix?.(this.currentFixes.slice(), this.lastFixedCode);
  }

  private findNearestExistingLine(target: number): number | null {
    if (this.program.length === 0) return null;
    for (const l of this.program) {
      if (l.lineNum >= target) return l.lineNum;
    }
    return this.program[this.program.length - 1].lineNum;
  }

  /**
   * Executes up to `budget` BASIC statements per 60Hz frame (scaled up in turbo R CPU mode),
   * or one 60Hz VSync-synchronized time slice of an active Z80 machine-language routine.
   */
  public step(budget = 260): void {
    const canRunTimi =
      this.status === 'RUNNING' || this.status === 'INPUT' || this.status === 'READY';
    if (!canRunTimi) return;

    if (this.status !== 'RUNNING') {
      // Even when BASIC is at READY or waiting on INPUT, MSX 60Hz VSync still runs H.KEYI/H.TIMI
      // and BIOS background music (INTPLY / STRTMS) when interrupts are enabled.
      const hasKeyi = this.z80.iff1 && this.isKeyiHookInstalled();
      const hasTimi = this.z80.iff1 && this.isTimiHookInstalled();
      const hasMusic = this.z80.iff1 && this.isBiosMusicActive();
      if (hasKeyi || hasTimi || hasMusic) {
        this.hostFrameTicks++;
        this.timeTicks = (this.timeTicks + 1) & 0xffff;
        this.display.signalVBlank();
        this.syncSystemWorkAreaToRam();
        if (hasKeyi) {
          this.runKeyiHook();
        }
        if (hasTimi) {
          this.runTimiHook();
        }
        this.stepBiosMusicQueue();
        this.audio.tickPsgEnvelope();
      }
      return;
    }

    this.hostFrameTicks++;
    this.timeTicks = (this.timeTicks + 1) & 0xffff;
    // When a Z80 routine is running with interrupts disabled (DI), VBlank F (S#0 bit 7)
    // is latched at scanline 192 inside the frame slice rather than pre-set at scanline 0.
    const deferVBlankToRaster = this.activeZ80Task !== null && !this.z80.iff1;
    this.display.signalVBlank(!deferVBlankToRaster);
    this.syncSystemWorkAreaToRam();
    this.vblankInterruptPending = true;
    if (this.z80.iff1) {
      this.deliverPendingVblankInterrupt();
      if (this.activeZ80Task) {
        this.display.rearmS2Vr();
      }
    }
    this.audio.tickPsgEnvelope();
    const effectiveBudget = this.msx1SpeedMode
      ? MSX1_BASIC_STMTS_PER_FRAME
      : this.cpuMode > 0
        ? budget * 3
        : budget;

    // Advance 60Hz stick hold timers (even during poll cooldown) and reset per-step latches
    this.strigStepLatch.fill(null);
    for (const st of this.stickDebounce) {
      st.stepLatchedDir = null;
      if (st.deliveredInitial && st.rawDir !== 0) {
        st.holdFrames++;
      }
    }

    // Advance 60Hz VDP interval timer even during poll cooldown (cap at intervalPeriod
    // so a slow handler or INTERVAL STOP never builds an unbounded interrupt backlog).
    if (
      (this.intervalInterruptState === 'on' || this.intervalInterruptState === 'stop') &&
      this.intervalPeriod > 0 &&
      this.intervalAccumulator < this.intervalPeriod
    ) {
      this.intervalAccumulator += 1;
    }

    // 60Hz VBlank: TMS9918A scans active sprites and latches S#0 bit 5 (C).
    // BIOS reads/clears S#0 and queues an ON SPRITE event if SPRITE ON or STOP (not inside handler).
    this.display.latchSpriteCollision();
    if (this.spriteInterruptState === 'on' || this.spriteInterruptState === 'stop') {
      if (this.display.consumeSpriteCollisionLatch() && !this.inSpriteHandler) {
        this.spriteInterruptPending = true;
      }
    }

    // If a Z80 routine (USR / BLOAD,R / CALL / ASM) is active, run one 60Hz frame slice and yield
    if (this.activeZ80Task) {
      this.stepActiveZ80Task();
      this.flushOneShotInputTaps();
      return;
    }

    // Active CALL PAUSE / _PAUSE wait (1 tick = 1/60s NTSC frame)
    if (this.pauseRemainingFrames > 0) {
      if (
        this.stopInterruptState === 'on' &&
        !this.inStopHandler &&
        this.stopInterruptLine !== null &&
        this.stopInterruptPending
      ) {
        this.pauseRemainingFrames = 0;
      } else {
        this.pauseRemainingFrames--;
        if (this.pauseRemainingFrames > 0) {
          this.stallWaitFlags.add('PAUSE');
          this.recordStallTick(true);
          return;
        }
      }
    }

    const intervalPending =
      this.intervalInterruptState === 'on' &&
      !this.inIntervalHandler &&
      this.intervalPeriod > 0 &&
      this.intervalTargetLine !== null &&
      this.intervalAccumulator >= this.intervalPeriod;

    if (this.pollCooldownFrames > 0) {
      const interruptPending =
        intervalPending ||
        (this.stopInterruptState === 'on' && !this.inStopHandler && this.stopInterruptPending) ||
        (!this.inKeyHandler && this.pendingKeyInterrupts.length > 0);
      if (interruptPending) {
        this.pollCooldownFrames = 0;
      } else {
        this.pollCooldownFrames--;
        this.recordStallTick(true);
        return;
      }
    }

    this.polledThisStep = false;
    this.polledStickThisStep = false;
    this.firstStickPollExecuted = -1;
    this.currentStepExecuted = 0;
    this.polledMouseThisStep = false;
    this.consumedMouseLeftTapThisStep = false;
    this.consumedMouseRightTapThisStep = false;
    this.putSpriteThisStep = false;
    this.visibleSpritePlanesThisStep.clear();
    this.yieldBeforeCurrentStmt = false;
    this.yieldCooldownFrames = this.msx1SpeedMode ? 0 : this.cpuMode > 0 ? 1 : 2;
    this.visualChangedThisStep = false;
    this.scrolledThisStep = false;
    this.bgColorChangesThisStep = 0;
    this.paletteChangedThisStep = false;
    this.paletteWritesThisStep.clear();
    this.psgRegsWrittenThisStep.clear();
    this.extraStepCost = 0;

    let executed = 0;
    while (this.status === 'RUNNING' && executed < effectiveBudget) {
      // 1. Check ON INTERVAL interrupt
      if (
        this.intervalInterruptState === 'on' &&
        !this.inIntervalHandler &&
        this.intervalPeriod > 0 &&
        this.intervalTargetLine !== null &&
        this.intervalAccumulator >= this.intervalPeriod
      ) {
        this.intervalAccumulator = 0;
        this.gosubStack.push({
          returnLineIdx: this.pcLine,
          returnStmtIdx: this.pcStmt,
          interruptKind: 'interval',
        });
        this.inIntervalHandler = true;
        this.jumpToLineSafe(this.intervalTargetLine);
      }

      // 2. Check ON SPRITE GOSUB interrupt (VBlank-latched TMS9918A collision)
      if (
        this.spriteInterruptState === 'on' &&
        !this.inSpriteHandler &&
        this.spriteInterruptLine !== null &&
        this.spriteInterruptPending
      ) {
        this.spriteInterruptPending = false;
        this.gosubStack.push({
          returnLineIdx: this.pcLine,
          returnStmtIdx: this.pcStmt,
          interruptKind: 'sprite',
        });
        this.inSpriteHandler = true;
        this.jumpToLineSafe(this.spriteInterruptLine);
      }

      // 3. Check ON STRIG GOSUB interrupt (rising edge for triggers 0..4)
      if (!this.inStrigHandler && this.strigInterruptEnabled.size > 0) {
        for (const [trigId, targetLine] of this.strigInterruptLines.entries()) {
          if (
            trigId >= 0 &&
            trigId < this.prevStrigStates.length &&
            this.strigInterruptEnabled.has(trigId) &&
            !this.prevStrigStates[trigId] &&
            this.getStrigState(trigId, true)
          ) {
            this.gosubStack.push({
              returnLineIdx: this.pcLine,
              returnStmtIdx: this.pcStmt,
              interruptKind: 'strig',
            });
            this.inStrigHandler = true;
            this.jumpToLineSafe(targetLine);
            break;
          }
        }
      }
      if (this.strigInterruptLines.size > 0) {
        for (let i = 0; i < this.prevStrigStates.length; i++) {
          this.prevStrigStates[i] = this.getStrigState(i);
        }
      }

      // 4. Check ON KEY GOSUB interrupt
      if (!this.inKeyHandler && this.pendingKeyInterrupts.length > 0) {
        const keyNum = this.pendingKeyInterrupts.shift()!;
        const targetLine = this.keyInterruptLines.get(keyNum);
        if (targetLine !== undefined && this.keyInterruptEnabled.has(keyNum)) {
          this.gosubStack.push({
            returnLineIdx: this.pcLine,
            returnStmtIdx: this.pcStmt,
            interruptKind: 'key',
          });
          this.inKeyHandler = true;
          this.jumpToLineSafe(targetLine);
        }
      }

      // 5. Check ON STOP GOSUB interrupt
      if (
        this.stopInterruptState === 'on' &&
        !this.inStopHandler &&
        this.stopInterruptLine !== null &&
        this.stopInterruptPending
      ) {
        this.stopInterruptPending = false;
        this.gosubStack.push({
          returnLineIdx: this.pcLine,
          returnStmtIdx: this.pcStmt,
          interruptKind: 'stop',
        });
        this.inStopHandler = true;
        this.jumpToLineSafe(this.stopInterruptLine);
      }

      if (this.pcLine >= this.program.length) {
        const lastLine = this.program[this.program.length - 1]?.lineNum ?? null;
        this.debugLog.info(
          'BASIC',
          `プログラム末尾に到達して終了 (最終行 ${lastLine ?? '?'})`,
          { dedupeKey: `basic-eof|${lastLine ?? 'none'}` }
        );
        this.finishProgram();
        return;
      }

      const line = this.program[this.pcLine];
      if (this.pcStmt >= line.stmts.length) {
        this.pcLine++;
        this.pcStmt = 0;
        continue;
      }

      const compiled = line.stmts[this.pcStmt];
      if (this.stallVisitedLines.has(line.lineNum)) {
        this.stallLineCounts.set(line.lineNum, (this.stallLineCounts.get(line.lineNum) ?? 0) + 1);
      } else if (this.stallVisitedLines.size < 48) {
        this.stallVisitedLines.add(line.lineNum);
        this.stallLineCounts.set(line.lineNum, 1);
      } else {
        this.stallLineOverflow = true;
      }
      executed++;
      this.currentStepExecuted = executed;
      this.currentStmtUsrOrdinal = 0;

      try {
        if (compiled.kind === 'jump') {
          this.pcStmt = compiled.target;
          continue;
        }
        if (compiled.kind === 'if') {
          const condVal = this.evalExpr(compiled.cond);
          const isTrue = typeof condVal === 'number' ? condVal !== 0 : condVal.length > 0;
          if (isTrue) {
            this.pcStmt++;
          } else {
            this.pcStmt = compiled.falseTarget;
          }
          continue;
        }

        const stmt = compiled.text.trim();
        if (!stmt) {
          this.pcStmt++;
          continue;
        }

        const prevLine = this.pcLine;
        const prevStmt = this.pcStmt;
        const jumped = this.executeStatement(stmt);
        if (this.status !== 'RUNNING') return;
        if (this.yieldBeforeCurrentStmt) {
          this.yieldBeforeCurrentStmt = false;
          this.pollCooldownFrames = this.yieldCooldownFrames;
          break;
        }
        if (this.extraStepCost > 0) {
          const scaledCost = this.msx1SpeedMode
            ? Math.max(1, Math.round((this.extraStepCost * MSX1_BASIC_STMTS_PER_FRAME) / 120))
            : this.extraStepCost;
          executed += scaledCost;
          this.currentStepExecuted = executed;
          this.extraStepCost = 0;
        }
        if (!jumped) {
          this.advancePc();
        }
        if (this.pauseRemainingFrames > 0) {
          break;
        }

        const jumpedBack =
          jumped &&
          (this.pcLine < prevLine || (this.pcLine === prevLine && this.pcStmt <= prevStmt));

        if (this.polledMouseThisStep && (jumpedBack || executed >= 40)) {
          this.pollCooldownFrames = 0;
          break;
        }
        if (
          this.polledStickThisStep &&
          (jumpedBack ||
            (this.firstStickPollExecuted >= 0 && executed - this.firstStickPollExecuted >= 28))
        ) {
          this.pollCooldownFrames = this.msx1SpeedMode ? 0 : this.cpuMode > 0 ? 1 : 2;
          break;
        }
        if (this.putSpriteThisStep && jumpedBack && this.forStack.length === 0) {
          this.pollCooldownFrames = this.msx1SpeedMode ? 0 : this.cpuMode > 0 ? 1 : 2;
          break;
        }
        if (
          this.paletteChangedThisStep &&
          jumpedBack &&
          this.forStack.length === 0 &&
          this.consecutiveColorOnlyFrames < 45
        ) {
          this.pollCooldownFrames = 0;
          break;
        }
        if (this.polledThisStep && (jumpedBack || executed >= 40)) {
          this.pollCooldownFrames = jumpedBack ? 0 : 1;
          break;
        }
      } catch (err) {
        if (err === Z80_YIELD_SIGNAL) {
          break;
        }
        if (err === INPUT_YIELD_SIGNAL) {
          this.pollCooldownFrames = 0;
          break;
        }
        const bErr =
          err instanceof BasicRuntimeError
            ? err
            : new BasicRuntimeError('Syntax error', '構文エラー', 2);

        // If program registered ON ERROR GOTO, dispatch to user's error handler
        if (this.onErrorLine > 0 && !this.inErrorHandler && this.lineIndexMap.has(this.onErrorLine)) {
          this.errCode = bErr.code;
          this.errLine = line.lineNum;
          this.errorPcLine = this.pcLine;
          this.errorPcStmt = this.pcStmt;
          this.inErrorHandler = true;
          this.debugLog.info(
            'BASIC',
            `ON ERROR GOTO ${this.onErrorLine} (行 ${line.lineNum}, ERR=${bErr.code}: ${bErr.message})`,
            {
              detail: compiled.kind === 'stmt' ? compiled.text : undefined,
              dedupeKey: `on-error|${line.lineNum}|${bErr.code}|${this.onErrorLine}`,
            }
          );
          this.jumpToLine(this.onErrorLine);
          continue;
        }

        // Otherwise, auto-recover and continue execution while logging the adjustment!
        // If this step already wrote to PSG (e.g. SOUND 7,7:SOUND 8,15:LINE(...) failing before SOUND 8,0),
        // silence PSG so sound effects do not get stuck on forever.
        if (this.psgRegsWrittenThisStep.size > 0) {
          this.audio.silencePsg();
          this.psgRegsWrittenThisStep.clear();
        }
        const stmtPreview = compiled.kind === 'stmt' ? compiled.text : undefined;
        this.recordRuntimeFix(
          line.lineNum,
          `実行時エラーを自動回避して続行 (${bErr.jaMsg})`,
          stmtPreview
        );
        if (compiled.kind === 'if') {
          this.pcStmt = compiled.falseTarget;
        } else {
          this.advancePc();
        }
      }
    }

    const didColorOnly =
      (this.paletteChangedThisStep || this.bgColorChangesThisStep > 0) &&
      !this.polledThisStep &&
      !this.polledStickThisStep &&
      !this.polledMouseThisStep;
    if (didColorOnly) {
      this.consecutiveColorOnlyFrames++;
    } else {
      this.consecutiveColorOnlyFrames = 0;
    }

    this.flushOneShotInputTaps();

    if (this.status === 'RUNNING') {
      this.recordStallTick(false);
      this.display.render();
      this.callbacks.onStatusChange('RUNNING', this.program[this.pcLine]?.lineNum ?? null);
    }
  }

  private recordStallTick(isEarlyReturn: boolean): void {
    if (!isEarlyReturn) {
      if (this.visualChangedThisStep) {
        this.stallScreenMutated = true;
        this.stallWaitFlags.add('DRAW');
      }
      if (this.paletteChangedThisStep) {
        this.stallScreenMutated = true;
        this.stallWaitFlags.add('PAL');
      }
    }

    const curLine = this.program[this.pcLine];
    if (curLine) {
      if (this.stallVisitedLines.has(curLine.lineNum)) {
        this.stallLineCounts.set(curLine.lineNum, (this.stallLineCounts.get(curLine.lineNum) ?? 0) + 1);
      } else if (this.stallVisitedLines.size < 48) {
        this.stallVisitedLines.add(curLine.lineNum);
        this.stallLineCounts.set(curLine.lineNum, 1);
      } else {
        this.stallLineOverflow = true;
      }
    }
    if (this.waitingForBlockingKey) this.stallWaitFlags.add('INPUT$');
    if (!isEarlyReturn) {
      if (this.polledStickThisStep) this.stallWaitFlags.add('STICK');
      if (this.polledMouseThisStep) this.stallWaitFlags.add('PAD');
      if (this.putSpriteThisStep) this.stallWaitFlags.add('SPRITE');
      if (this.polledThisStep && this.stallWaitFlags.size === 0) {
        this.stallWaitFlags.add('POLL');
      }
    }

    this.stallWindowTicks++;
    if (this.stallWindowTicks < 180) return;

    const visited = Array.from(this.stallVisitedLines).sort((a, b) => a - b);
    const sameAsPrev =
      visited.length > 0 &&
      visited.length === this.stallPrevWindowLines.size &&
      visited.every((ln) => this.stallPrevWindowLines.has(ln));
    const hasWaitPoll =
      this.waitingForBlockingKey ||
      this.stallWaitFlags.has('INKEY$') ||
      this.stallWaitFlags.has('INPUT$') ||
      this.stallWaitFlags.has('STICK') ||
      this.stallWaitFlags.has('PAD') ||
      this.stallWaitFlags.has('KEYBUF') ||
      this.stallWaitFlags.has('TIME') ||
      this.stallWaitFlags.has('PAUSE') ||
      this.stallWaitFlags.has('PLAY') ||
      this.stallWaitFlags.has('POLL') ||
      Array.from(this.stallWaitFlags).some(
        (f) => f.startsWith('STRIG(') || f.startsWith('KEYMAT(') || f.startsWith('INP(') || f.startsWith('VDP(')
      );

    const isStalled =
      !this.stallLineOverflow &&
      visited.length > 0 &&
      (!this.stallScreenMutated || hasWaitPoll || sameAsPrev);

    if (isStalled) {
      const flags = Array.from(this.stallWaitFlags);
      if (this.forStack.length > 0) flags.push(`FORx${this.forStack.length}`);
      if (this.gosubStack.length > 0) flags.push(`GOSUBx${this.gosubStack.length}`);
      if (this.whileStack.length > 0) flags.push(`WHILEx${this.whileStack.length}`);
      const flagText = flags.join(',') || 'LOOP';
      const sig = `${visited.join(',')}|${flagText}`;

      if (sig !== this.stallLastLoggedSig) {
        this.stallLastLoggedSig = sig;
        const lineNum = curLine?.lineNum ?? visited[0] ?? -1;
        const rawPreview = (curLine?.rawText ?? '').slice(0, 96);
        const hotEntries = Array.from(this.stallLineCounts.entries())
          .sort((a, b) => b[1] - a[1] || a[0] - b[0])
          .slice(0, 8);
        const hotLines = hotEntries.map(([ln, cnt]) => `${ln}x${cnt}`).join(',');
        const visitedText =
          visited.length > 1 ? ` | 巡回(${visited.length}行)=[${hotLines}]` : '';
        const otherPreviews =
          visited.length > 1 && visited.length <= 8
            ? hotEntries
                .filter(([ln]) => ln !== lineNum)
                .slice(0, 3)
                .map(([ln]) => {
                  const idx = this.lineIndexMap.get(ln);
                  const txt = idx !== undefined ? this.program[idx]?.rawText ?? '' : '';
                  return txt ? txt.slice(0, 80) : '';
                })
                .filter(Boolean)
                .join(' / ')
            : '';
        const otherText = otherPreviews ? ` | 関連行: ${otherPreviews}` : '';
        const inputDiag = ` | INKEY=${this.inkeyQueue.length} STRIG0=${this.getStrigState(0, false) ? -1 : 0} STRIG1=${this.getStrigState(1, false) ? -1 : 0} STICK0=${this.stickDebounce[0].rawDir} WAITKEY=${this.waitingForBlockingKey ? 1 : 0}`;
        this.debugLog.warn(
          'BASIC',
          `BASIC 待機/ループ継続中 (3秒経過): 行 ${lineNum} [${flagText}]`,
          {
            detail: `${rawPreview}${visitedText}${otherText}${inputDiag}`,
            dedupeKey: `basic-stall|${sig}`,
          }
        );
      }
    } else if (this.stallScreenMutated || this.stallLineOverflow) {
      this.stallLastLoggedSig = '';
    }

    this.stallPrevWindowLines = new Set(visited);
    this.stallWindowTicks = 0;
    this.stallVisitedLines.clear();
    this.stallLineCounts.clear();
    this.stallLineOverflow = false;
    this.stallScreenMutated = false;
    this.stallWaitFlags.clear();
  }

  private jumpToLineSafe(targetLine: number): void {
    if (this.lineIndexMap.has(targetLine)) {
      this.jumpToLine(targetLine);
      return;
    }
    const nearest = this.findNearestExistingLine(targetLine);
    if (nearest !== null) {
      this.recordRuntimeFix(
        this.program[this.pcLine]?.lineNum ?? null,
        `ジャンプ先 ${targetLine} が未定義のため ${nearest} 行目へ補正`
      );
      this.jumpToLine(nearest);
    }
  }

  private advancePc(): void {
    const line = this.program[this.pcLine];
    if (!line) return;
    this.pcStmt++;
    if (this.pcStmt >= line.stmts.length) {
      this.pcLine++;
      this.pcStmt = 0;
    }
  }

  private getNextPc(): { lineIdx: number; stmtIdx: number } {
    let nextLine = this.pcLine;
    let nextStmt = this.pcStmt + 1;
    if (nextStmt >= this.program[this.pcLine].stmts.length) {
      nextLine++;
      nextStmt = 0;
    }
    return { lineIdx: nextLine, stmtIdx: nextStmt };
  }

  private finishProgram(): void {
    this.pauseRemainingFrames = 0;
    this.intervalInterruptState = 'off';
    this.intervalAccumulator = 0;
    this.inIntervalHandler = false;
    this.spriteInterruptState = 'off';
    this.spriteInterruptPending = false;
    this.inSpriteHandler = false;
    this.stopInterruptState = 'off';
    this.stopInterruptPending = false;
    this.inStopHandler = false;
    this.display.clearSpriteCollisionLatch();
    this.ram[0xfb3f] = 0; // MUSICF: stop BIOS background music
    this.ram[0xfb40] = 0; // PLYCNT: clear queued BIOS music blocks
    this.audio.stopAllProgramAudio();
    const r1 = this.display.getVdp(1);
    if ((r1 & 0x40) === 0) {
      this.display.setVdp(1, r1 | 0x40);
    }
    if (this.display.cursorX > 0) {
      this.display.print('', true);
    }
    this.display.printLine('Ok');
    this.display.render();
    this.status = 'READY';
    this.callbacks.onStatusChange('READY', null);
  }

  // ---------- Program & Statement Compiler ----------

  private parseProgram(source: string): {
    lines: ProgramLine[];
    dataPool: DataItem[];
    error?: { lineNum: number | null; enMsg: string; jaMsg: string };
  } {
    const rawLines = joinWrappedBasicLines(source);
    const map = new Map<number, { lineNum: number; rawText: string; body: string }>();
    let autoNum = 10;

    for (const raw of rawLines) {
      const trimmed = raw.trim();
      if (!trimmed) continue;

      const m = trimmed.match(/^(\d{1,5})(?:\s+(.*)|([A-Za-z?'_:].*)|)$/);
      let lineNum: number;
      let body: string;
      if (m) {
        lineNum = parseInt(m[1], 10);
        body = (m[2] ?? m[3] ?? '').trim();
        autoNum = Math.max(autoNum, lineNum + 10);
      } else {
        lineNum = autoNum;
        body = trimmed;
        autoNum += 10;
      }

      map.set(lineNum, { lineNum, rawText: trimmed, body });
    }

    const sorted = Array.from(map.values()).sort((a, b) => a.lineNum - b.lineNum);
    const lines: ProgramLine[] = [];
    const dataPool: DataItem[] = [];

    for (const entry of sorted) {
      const stmts: CompiledStmt[] = [];
      this.compileSegment(entry.body, stmts, entry.lineNum, dataPool);
      lines.push({ lineNum: entry.lineNum, rawText: entry.rawText, stmts });
    }

    return { lines, dataPool };
  }

  private isIfStatement(trimmed: string): boolean {
    if (!/^IF/i.test(trimmed)) return false;
    const nextCh = trimmed[2] ?? '';
    if (!nextCh || !/[A-Za-z0-9$]/.test(nextCh)) {
      return true;
    }
    // Space-omitted IF (e.g. IFPOINT(X,Y)<>1THENSCREEN1..., IFX=1GOTO10)
    const rest = trimmed.slice(2);
    return (
      this.findTopLevelKeyword(rest, 'THEN') >= 0 ||
      this.findTopLevelKeyword(rest, 'GOTO') >= 0
    );
  }

  private compileSegment(
    raw: string,
    out: CompiledStmt[],
    lineNum: number,
    dataPool: DataItem[]
  ): void {
    const parts = this.splitTopLevelStatements(raw);
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed || trimmed.startsWith("'") || /^REM(?![A-Za-z0-9$])/i.test(trimmed)) {
        continue;
      }

      // Collect DATA items at compile time (including space-omitted DATA10011001)
      if (/^DATA/i.test(trimmed) && !this.isAssignmentExpr(trimmed)) {
        const dataBody = trimmed.slice(4);
        const items = this.parseDataItems(dataBody);
        for (const value of items) {
          dataPool.push({ lineNum, value });
        }
        continue;
      }

      // Flatten IF ... THEN ... [ELSE ...] into jump-indexed CompiledStmts
      if (this.isIfStatement(trimmed)) {
        this.compileIf(trimmed.slice(2).trim(), out, lineNum, dataPool);
        continue;
      }

      out.push({ kind: 'stmt', text: trimmed });
    }
  }

  private compileIf(
    rest: string,
    out: CompiledStmt[],
    lineNum: number,
    dataPool: DataItem[]
  ): void {
    const foundThen = this.findTopLevelKeyword(rest, 'THEN');
    const foundGoto = this.findTopLevelKeyword(rest, 'GOTO');
    let thenIdx = -1;
    if (foundThen >= 0 && foundGoto >= 0) {
      thenIdx = Math.min(foundThen, foundGoto);
    } else if (foundThen >= 0) {
      thenIdx = foundThen;
    } else if (foundGoto >= 0) {
      thenIdx = foundGoto;
    }
    const kwLen = 4;

    if (thenIdx < 0) {
      out.push({ kind: 'stmt', text: 'IF ' + rest });
      return;
    }

    const condStr = rest.slice(0, thenIdx).trim();
    const afterThen = rest.slice(thenIdx + kwLen).trim();

    // Find matching ELSE for THIS IF (respecting nested IF ... ELSE)
    const elseIdx = this.findMatchingElse(afterThen);
    const thenBranch = elseIdx >= 0 ? afterThen.slice(0, elseIdx).trim() : afterThen;
    const elseBranch = elseIdx >= 0 ? afterThen.slice(elseIdx + 4).trim() : '';

    const ifStmtIdx = out.length;
    out.push({ kind: 'if', cond: condStr, falseTarget: -1 });

    const thenLineMatch = thenBranch.match(/^(\d+)\s*(?::(.*))?$/);
    if (/^\d+$/.test(thenBranch)) {
      out.push({ kind: 'stmt', text: `GOTO ${thenBranch}` });
    } else if (thenLineMatch) {
      out.push({ kind: 'stmt', text: `GOTO ${thenLineMatch[1]}` });
      if (thenLineMatch[2]?.trim()) {
        this.compileSegment(thenLineMatch[2], out, lineNum, dataPool);
      }
    } else if (thenBranch) {
      this.compileSegment(thenBranch, out, lineNum, dataPool);
    }

    if (elseBranch) {
      const skipElseIdx = out.length;
      out.push({ kind: 'jump', target: -1 });
      (out[ifStmtIdx] as { kind: 'if'; cond: string; falseTarget: number }).falseTarget =
        out.length;

      const elseLineMatch = elseBranch.match(/^(\d+)\s*(?::(.*))?$/);
      if (/^\d+$/.test(elseBranch)) {
        out.push({ kind: 'stmt', text: `GOTO ${elseBranch}` });
      } else if (elseLineMatch) {
        out.push({ kind: 'stmt', text: `GOTO ${elseLineMatch[1]}` });
        if (elseLineMatch[2]?.trim()) {
          this.compileSegment(elseLineMatch[2], out, lineNum, dataPool);
        }
      } else {
        this.compileSegment(elseBranch, out, lineNum, dataPool);
      }

      (out[skipElseIdx] as { kind: 'jump'; target: number }).target = out.length;
    } else {
      (out[ifStmtIdx] as { kind: 'if'; cond: string; falseTarget: number }).falseTarget =
        out.length;
    }
  }

  private findMatchingElse(str: string): number {
    const upper = str.toUpperCase();
    let inStr = false;
    let depth = 0;
    let ifDepth = 0;

    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '"') {
        inStr = !inStr;
        continue;
      }
      if (inStr) continue;
      if (ch === "'") break; // inline comment
      if (ch === '(' || ch === '[') {
        depth++;
        continue;
      }
      if (ch === ')' || ch === ']') {
        depth = Math.max(0, depth - 1);
        continue;
      }
      if (depth > 0) continue;

      const before = i === 0 ? ' ' : upper[i - 1];

      if (
        upper.startsWith('REM', i) &&
        !/[A-Z0-9$]/.test(before) &&
        !/[A-Z0-9$]/.test(upper[i + 3] ?? ' ')
      ) {
        break;
      }
      if (upper.startsWith('IF', i)) {
        const atStmtStart =
          i === 0 ||
          before === ':' ||
          before === ' ' ||
          before === '\t' ||
          (i >= 4 && upper.slice(i - 4, i) === 'THEN') ||
          (i >= 4 && upper.slice(i - 4, i) === 'GOTO') ||
          (i >= 4 && upper.slice(i - 4, i) === 'ELSE');
        if (atStmtStart && this.isIfStatement(str.slice(i))) {
          ifDepth++;
          i += 1;
          continue;
        }
      }
      // In MSX BASIC, ELSE is a reserved keyword and may be concatenated directly
      // after line numbers/statements or before IF/statements/line numbers when spaces
      // are omitted (e.g. 1020ELSELOCATE3,Y, 1050ELSEIFSTRIG(0)..., GOTO1090ELSE1040).
      if (upper.startsWith('ELSE', i)) {
        if (ifDepth === 0) {
          return i;
        }
        ifDepth--;
        i += 3;
      }
    }
    return -1;
  }

  private splitTopLevelStatements(body: string): string[] {
    const parts: string[] = [];
    let current = '';
    let inStr = false;
    let inData = false;
    let parenDepth = 0;
    let i = 0;
    let atStmtStart = true;

    while (i < body.length) {
      if (atStmtStart && !inStr) {
        while (i < body.length && (body[i] === ' ' || body[i] === '\t')) i++;
        if (i >= body.length) break;
        const rest = body.slice(i);
        if (rest.startsWith("'")) {
          break;
        }
        if (/^REM(?![A-Za-z0-9$])/i.test(rest)) {
          parts.push(rest.trim());
          current = '';
          break;
        }
        // DATA owns raw literal bytes (including apostrophes) until an unquoted ':' or EOL
        if (/^DATA/i.test(rest) && !this.isAssignmentExpr(rest)) {
          inData = true;
          atStmtStart = false;
          current += body.slice(i, i + 4);
          i += 4;
          continue;
        }
        // IF owns the rest of the line (its colons and ELSE are compiled inside compileIf)
        if (this.isIfStatement(rest)) {
          // Strip trailing inline ' comment outside quotes
          let inQ = false;
          let end = rest.length;
          for (let k = 0; k < rest.length; k++) {
            if (rest[k] === '"') inQ = !inQ;
            else if (!inQ && rest[k] === "'") {
              end = k;
              break;
            }
          }
          parts.push(rest.slice(0, end).trim());
          current = '';
          break;
        }
        atStmtStart = false;
      }

      const ch = body[i];
      if (ch === '"') {
        inStr = !inStr;
        current += ch;
        i++;
        continue;
      }
      if (!inStr) {
        if (ch === "'" && !inData) {
          break; // Rest of line is comment
        }
        if (!inData) {
          if (ch === '(' || ch === '[') {
            parenDepth++;
          } else if (ch === ')' || ch === ']') {
            parenDepth = Math.max(0, parenDepth - 1);
          } else if (
            parenDepth === 0 &&
            body.slice(i, i + 4).toUpperCase() === 'ELSE' &&
            (i === 0 || !/[A-Za-z0-9_$]/.test(body[i - 1]))
          ) {
            // In MSX BASIC, sequential execution encountering an unowned ELSE (stored as :ELSE)
            // terminates the preceding statement and skips the rest of the line.
            if (current.trim().length > 0) {
              parts.push(current.trim());
              current = '';
            }
            break;
          }
        }
        if (ch === ':') {
          parts.push(current.trim());
          current = '';
          i++;
          inData = false;
          parenDepth = 0;
          atStmtStart = true;
          continue;
        }
      }
      current += ch;
      i++;
    }

    if (current.trim().length > 0) {
      parts.push(current.trim());
    }
    return parts;
  }

  private parseDataItems(dataBody: string): string[] {
    const items: string[] = [];
    let i = 0;
    const len = dataBody.length;

    while (i < len) {
      // Skip leading spaces
      while (i < len && (dataBody[i] === ' ' || dataBody[i] === '\t')) i++;
      if (i >= len) break;

      if (dataBody[i] === '"') {
        i++; // skip opening quote
        let val = '';
        while (i < len && dataBody[i] !== '"') {
          val += dataBody[i++];
        }
        if (i < len && dataBody[i] === '"') i++; // skip closing quote
        items.push(val);
        // Skip to comma
        while (i < len && dataBody[i] !== ',') i++;
        if (i < len && dataBody[i] === ',') i++;
      } else {
        let val = '';
        while (i < len && dataBody[i] !== ',') {
          val += dataBody[i++];
        }
        items.push(val.trim());
        if (i < len && dataBody[i] === ',') i++;
      }
    }

    // Handle trailing comma producing empty item if body ended with ','
    if (dataBody.trimEnd().endsWith(',')) {
      items.push('');
    }
    // In MSX BASIC, a bare DATA statement with no items (e.g. `1100 DATA`) yields one empty item ""
    if (items.length === 0) {
      items.push('');
    }
    return items;
  }

  // ---------- Statement Execution ----------

  private matchStatementKeyword(trimmed: string): { kw: string; rest: string } | null {
    const upper = trimmed.toUpperCase();
    // Plain variable or array assignment like PLAYING = 1 or PLAY(1) = 0 should not be split as PLAY/END
    const isPlainAssign = this.isAssignmentExpr(trimmed);

    for (const kw of STATEMENT_KEYWORDS) {
      if (!upper.startsWith(kw)) continue;
      const nextCh = trimmed[kw.length] ?? '';
      const rest = trimmed.slice(kw.length).trim();

      if (kw === 'COLOR') {
        // COLOR fg, bg, bd | COLOR=(p,r,g,b) | COLOR=NEW | COLOR SPRITE(...) | space-omitted COLORC1 / COLORSPRITE(0)=15
        if (!nextCh || nextCh === ' ' || nextCh === '\t' || nextCh === '=' || nextCh === ',') {
          return { kw, rest };
        }
        if (/^SPRITE\$?\s*\(/i.test(rest)) {
          return { kw, rest };
        }
        if ((nextCh >= '0' && nextCh <= '9') || nextCh === '(' || !isPlainAssign) {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'SPRITE$') {
        if (nextCh === '(' || nextCh === '[' || nextCh === ' ') {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'MID$') {
        if (nextCh === '(' || nextCh === ' ') {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'VDP' || kw === 'BASE' || kw === 'STRIG') {
        if (nextCh === '(' || nextCh === ' ') {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'TIME') {
        if (nextCh === '=' || nextCh === ' ' || nextCh === '\t') {
          if (rest.startsWith('=')) return { kw, rest };
        }
        continue;
      }
      if (kw === 'MAX FILES' || kw === 'MAXFILES') {
        if (nextCh === '=' || nextCh === ' ' || nextCh === '\t') {
          if (rest.startsWith('=')) return { kw, rest };
        }
        continue;
      }
      if (kw === 'GET TIME' || kw === 'GET DATE') {
        if (nextCh !== '=') {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'GETTIME' || kw === 'GETDATE') {
        if (!isPlainAssign && nextCh !== '=') {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'DEF USR' || kw === 'DEFUSR') {
        if (!nextCh || nextCh === '=' || nextCh === ' ' || (nextCh >= '0' && nextCh <= '9')) {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'FOR') {
        if (nextCh === ' ' || nextCh === '\t') {
          return { kw, rest };
        }
        if ((nextCh >= 'A' && nextCh <= 'Z') || (nextCh >= 'a' && nextCh <= 'z')) {
          const eqIdx = rest.indexOf('=');
          if (eqIdx > 0 && this.findTopLevelKeyword(rest.slice(eqIdx + 1), 'TO') >= 0) {
            return { kw, rest };
          }
        }
        continue;
      }
      if (kw === 'DEFINT' || kw === 'DEFSNG' || kw === 'DEFDBL' || kw === 'DEFSTR') {
        if (nextCh === ' ' || nextCh === '\t') {
          return { kw, rest };
        }
        if (/^[A-Z](?:\s*-\s*[A-Z])?(?:\s*,\s*[A-Z](?:\s*-\s*[A-Z])?)*$/i.test(rest)) {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'CLS' || kw === 'BEEP' || kw === 'END' || kw === 'ANK') {
        if (!nextCh || nextCh === ' ' || nextCh === '\t' || nextCh === "'") {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'STOP') {
        if (
          !nextCh ||
          nextCh === ' ' ||
          nextCh === '\t' ||
          nextCh === "'" ||
          (!isPlainAssign && /^(?:ON|OFF|STOP)(?:\s|$|')/i.test(rest))
        ) {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'FIELD' || kw === 'GET' || kw === 'PUT') {
        if (
          nextCh === '#' ||
          nextCh === ' ' ||
          nextCh === '\t' ||
          (!isPlainAssign && nextCh !== '=' && nextCh !== '(')
        ) {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'RUN' || kw === 'RESUME' || kw === 'CLEAR' || kw === 'CLOSE' || kw === 'FILES') {
        if (!isPlainAssign && nextCh !== '=') {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'ON') {
        if (nextCh === ' ' || nextCh === '\t') {
          return { kw, rest };
        }
        if (
          /^INTERVAL\s*=/i.test(rest) &&
          this.findTopLevelKeyword(rest, 'GOSUB') >= 0
        ) {
          return { kw, rest };
        }
        if (
          !isPlainAssign &&
          (/^(INTERVAL|SPRITE|STRIG|KEY|ERROR|STOP)/i.test(rest) ||
            this.findTopLevelKeyword(rest, 'GOTO') >= 0 ||
            this.findTopLevelKeyword(rest, 'GOSUB') >= 0)
        ) {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'SET') {
        if (nextCh === ' ' || nextCh === '\t') {
          return { kw, rest };
        }
        if (
          !isPlainAssign &&
          /^(PAGE|ADJUST|CPU|VIDEO|BEEP|TITLE|PROMPT|PASSWORD|SCREEN|TIME|DATE|SCROLL)/i.test(rest)
        ) {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'LET' || kw === 'LSET' || kw === 'RSET') {
        if (nextCh === ' ' || nextCh === '\t') {
          return { kw, rest };
        }
        if (this.isAssignmentExpr(rest)) {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'REM') {
        if (!nextCh || nextCh === ' ' || nextCh === '\t' || nextCh === ':') {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'DATA') {
        if (!isPlainAssign && nextCh !== '=') {
          return { kw, rest };
        }
        continue;
      }
      if (kw === 'DEF') {
        if (nextCh === ' ' || nextCh === '\t' || /^FN/i.test(rest) || /^USR/i.test(rest)) {
          return { kw, rest };
        }
        continue;
      }
      if (nextCh === '=') {
        continue;
      }
      if (
        !nextCh ||
        !((nextCh >= 'A' && nextCh <= 'Z') || (nextCh >= 'a' && nextCh <= 'z') || nextCh === '$')
      ) {
        return { kw, rest };
      }
      if (!isPlainAssign) {
        return { kw, rest };
      }
    }
    return null;
  }

  private executeStatement(stmt: string): boolean {
    const trimmed = stmt.trim();
    if (!trimmed) return false;

    if (trimmed.startsWith("'")) return false;

    if (trimmed.startsWith('?')) {
      this.execPrint(trimmed.slice(1).trim());
      return false;
    }

    // MSX BASIC CALL shorthand: _TURBO ON, _KANJI, _SYSTEM, _MUSIC, etc.
    if (trimmed.startsWith('_')) {
      return this.execCall(trimmed.slice(1).trim());
    }

    const matched = this.matchStatementKeyword(trimmed);
    if (matched) {
      const { kw, rest } = matched;
      switch (kw) {
        case 'REM':
        case 'DATA':
        case 'WAIT':
        case 'PCMREC':
          return false;
        case 'ANK':
          this.setKanjiMode(null);
          return false;
        case 'MAX FILES':
        case 'MAXFILES': {
          const valExpr = rest.replace(/^=\s*/, '').trim();
          const n = valExpr ? Math.max(0, Math.min(15, Math.floor(this.evalNum(valExpr)))) : 0;
          this.ram[0xf85f] = n & 0xff; // MAXFIL (&HF85F)
          if (n === 0) {
            // MSX Disk-BASIC MAXFILES=0 frees FCB buffers and restores HIMEM/MEMSIZ/FRETOP/FILTAB to &HF380
            this.ram[0xfc4a] = 0x80;
            this.ram[0xfc4b] = 0xf3;
            this.ram[0xf672] = 0x80;
            this.ram[0xf673] = 0xf3;
            this.ram[0xf69b] = 0x80;
            this.ram[0xf69c] = 0xf3;
            this.ram[0xf860] = 0x80; // FILTAB (&HF860..&HF861)
            this.ram[0xf861] = 0xf3;
          }
          this.debugLog.info('DISK', `MAXFILES=${n} を設定`, {
            dedupeKey: `maxfiles|${n}`,
          });
          return false;
        }
        case 'DEF USR':
        case 'DEFUSR':
          this.execDefUsr(rest);
          return false;
        case 'POKE':
          this.execPoke(rest);
          return false;
        case 'OUT':
          this.execOut(rest);
          return false;
        case 'PCMPLAY': {
          this.audio.playBeep();
          return false;
        }
        case 'KANJI': {
          const mode = rest.trim() ? Math.floor(this.evalNum(rest)) : 0;
          this.setKanjiMode(mode);
          return false;
        }
        case 'CALL': {
          return this.execCall(rest);
        }
        case 'SET': {
          this.execSet(rest);
          return false;
        }
        case 'PALETTE': {
          this.execPalette(rest);
          return false;
        }
        case 'DEFINT':
          this.execDefType(rest, 'int');
          return false;
        case 'DEFSNG':
          this.execDefType(rest, 'num');
          return false;
        case 'DEFDBL':
          this.execDefType(rest, 'dbl');
          return false;
        case 'DEFSTR':
          this.execDefType(rest, 'str');
          return false;
        case 'OPTION BASE': {
          const b = rest.trim() ? Math.floor(this.evalNum(rest)) : 0;
          this.optionBase = b === 1 ? 1 : 0;
          return false;
        }
        case 'DEF FN':
          this.execDefFn(rest);
          return false;
        case 'DEF': {
          if (/^USR/i.test(rest)) {
            this.execDefUsr(rest.slice(3));
            return false;
          }
          if (/^FN/i.test(rest)) {
            this.execDefFn(rest.slice(2).trim());
            return false;
          }
          return false;
        }
        case 'WIDTH': {
          if (rest.trim()) {
            const w = this.evalNum(rest);
            if (Number.isFinite(w) && w > 0) {
              this.display.setWidth(w);
            }
          }
          return false;
        }
        case 'PRINT':
          this.execPrint(rest);
          return false;
        case 'CLS':
          if (this.visualChangedThisStep) {
            this.yieldBeforeCurrentStmt = true;
            this.yieldCooldownFrames = 0;
            return false;
          }
          this.display.cls();
          return false;
        case 'SCREEN': {
          if (this.visualChangedThisStep) {
            this.yieldBeforeCurrentStmt = true;
            this.yieldCooldownFrames = this.cpuMode > 0 ? 1 : 2;
            return false;
          }
          const args = rest ? this.splitTopLevelArgs(rest) : [];
          const hasMode = Boolean(args[0]?.trim());
          const hasSpriteSize = Boolean(args[1]?.trim());
          if (args.length === 0 || hasMode || hasSpriteSize) {
            const mode = hasMode ? this.evalNum(args[0]) : this.display.screenMode;
            const spriteSize = hasSpriteSize ? this.evalNum(args[1]) : undefined;
            this.display.setScreen(mode, spriteSize);
            if (this.display.screenMode < 5) {
              this.kanjiMode = null;
              this.useKanjiByteStrings = false;
            }
            this.syncSystemWorkAreaToRam();
          }
          return false;
        }
        case 'COLOR': {
          this.execColor(rest);
          return false;
        }
        case 'LOCATE': {
          const args = this.splitTopLevelArgs(rest);
          if (args.length < 1) {
            throw new BasicRuntimeError('Missing operand', 'LOCATEは座標が必要です');
          }
          const x = args[0]?.trim() ? this.evalNum(args[0]) : this.display.cursorX;
          const y = args[1]?.trim() ? this.evalNum(args[1]) : this.display.cursorY;
          this.display.locate(x, y);
          return false;
        }
        case 'VPOKE': {
          const args = this.splitTopLevelArgs(rest);
          if (args.length < 2) {
            throw new BasicRuntimeError('Missing operand', 'VPOKE はアドレスと値が必要です');
          }
          this.display.vpoke(this.resolveBasicVramAddr(this.evalNum(args[0])), this.evalNum(args[1]));
          return false;
        }
        case 'VDP': {
          this.execVdpAssign(rest);
          return false;
        }
        case 'BASE': {
          this.execBaseAssign(rest);
          return false;
        }
        case 'TIME': {
          const eq = rest.indexOf('=');
          if (eq >= 0) {
            this.timeTicks = Math.max(0, Math.floor(this.evalNum(rest.slice(eq + 1))));
          }
          return false;
        }
        case 'GET TIME':
        case 'GETTIME': {
          this.execGetTime(rest);
          return false;
        }
        case 'GET DATE':
        case 'GETDATE': {
          this.execGetDate(rest);
          return false;
        }
        case 'MID$': {
          this.execMidAssign(rest);
          return false;
        }
        case 'SPRITE$': {
          this.execSpriteDef(rest);
          return false;
        }
        case 'SPRITE': {
          const mode = rest.trim().toUpperCase();
          if (mode === 'ON') {
            this.spriteInterruptState = 'on';
            this.inSpriteHandler = false;
          } else if (mode === 'STOP') {
            // MSX BASIC SPRITE STOP suspends interrupt dispatch while retaining latched collisions
            this.spriteInterruptState = 'stop';
          } else if (mode === 'OFF') {
            this.spriteInterruptState = 'off';
            this.spriteInterruptPending = false;
            this.inSpriteHandler = false;
            this.display.clearSpriteCollisionLatch();
          }
          return false;
        }
        case 'STRIG': {
          this.execStrigToggle(rest);
          return false;
        }
        case 'KEY': {
          this.execKeyStmt(rest);
          return false;
        }
        case 'PUT SPRITE':
        case 'PUTSPRITE': {
          this.execPutSprite(rest);
          return false;
        }
        case 'PUT KANJI':
        case 'PUTKANJI': {
          this.execPutKanji(rest);
          return false;
        }
        case 'SOUND': {
          const args = this.splitTopLevelArgs(rest);
          if (args.length >= 2) {
            const reg = Math.floor(this.evalNum(args[0])) & 0x0f;
            if (reg <= 10 && this.psgRegsWrittenThisStep.has(reg)) {
              this.yieldBeforeCurrentStmt = true;
              this.yieldCooldownFrames = this.cpuMode > 0 ? 0 : 1;
              return false;
            }
            const val = this.evalNum(args[1]);
            this.audio.setPsgRegister(reg, val);
            if (reg <= 10) {
              this.psgRegsWrittenThisStep.add(reg);
            }
          }
          return false;
        }
        case 'INTERVAL': {
          const mode = rest.trim().toUpperCase();
          if (mode === 'ON') {
            this.intervalInterruptState = 'on';
            this.inIntervalHandler = false;
          } else if (mode === 'STOP') {
            // MSX BASIC INTERVAL STOP suspends dispatch while retaining the elapsed timer
            this.intervalInterruptState = 'stop';
          } else if (mode === 'OFF') {
            this.intervalInterruptState = 'off';
            this.intervalAccumulator = 0;
            this.inIntervalHandler = false;
          }
          return false;
        }
        case 'RESTORE': {
          this.execRestore(rest);
          return false;
        }
        case 'READ': {
          this.execRead(rest);
          return false;
        }
        case 'SWAP': {
          this.execSwap(rest);
          return false;
        }
        case 'ERASE': {
          this.execErase(rest);
          return false;
        }
        case 'CLEAR': {
          let stringSpace = 200;
          let highMem: number | null = null;
          if (rest.trim()) {
            const args = this.splitTopLevelArgs(rest);
            if (args[0] && args[0].trim()) {
              const s = Math.floor(this.evalNum(args[0]));
              if (Number.isFinite(s) && s >= 0) stringSpace = s;
            }
            if (args[1] && args[1].trim()) {
              highMem = Math.floor(this.evalNum(args[1])) & 0xffff;
            }
          }
          this.applyBasicClear(stringSpace, highMem);
          return false;
        }
        case 'LET':
          this.execAssign(rest);
          return false;
        case 'DIM':
          this.execDim(rest);
          return false;
        case 'LINE INPUT':
          return this.execLineInput(rest);
        case 'INPUT':
          return this.execInput(rest);
        case 'OPEN':
          this.execOpen(rest);
          return false;
        case 'CLOSE':
          this.execClose(rest);
          return false;
        case 'FIELD':
          this.execField(rest);
          return false;
        case 'GET':
          this.execGetFile(rest);
          return false;
        case 'PUT':
          this.execPutFile(rest);
          return false;
        case 'LSET':
          this.execFieldSet(rest, false);
          return false;
        case 'RSET':
          this.execFieldSet(rest, true);
          return false;
        case 'BLOAD':
          return this.execBload(rest);
        case 'BSAVE':
          this.execBsave(rest);
          return false;
        case 'LOAD':
          return this.execLoad(rest);
        case 'CLOAD':
          return this.execCload(rest);
        case 'SAVE':
          this.execSave(rest);
          return false;
        case 'CSAVE':
          return false;
        case 'MERGE':
          return this.execMerge(rest);
        case 'CHAIN':
          return this.execChain(rest);
        case 'COMMON':
          return false;
        case 'KILL':
          this.execKill(rest);
          return false;
        case 'NAME':
          this.execName(rest);
          return false;
        case 'FILES': {
          this.execFiles(rest);
          return false;
        }
        case 'GOTO': {
          const target = Math.floor(this.evalNum(rest));
          this.jumpToLine(target);
          return true;
        }
        case 'GOSUB': {
          const target = Math.floor(this.evalNum(rest));
          if (!this.lineIndexMap.has(target)) {
            this.jumpToLine(target);
          }
          const next = this.getNextPc();
          this.gosubStack.push({ returnLineIdx: next.lineIdx, returnStmtIdx: next.stmtIdx });
          this.jumpToLine(target);
          return true;
        }
        case 'RETURN': {
          if (this.gosubStack.length === 0) {
            throw new BasicRuntimeError('RETURN without GOSUB', 'GOSUBなしのRETURNです', 3);
          }
          const targetStr = rest.trim();
          let targetLine: number | null = null;
          if (targetStr && !/^ELSE(?:\s|$|:)/i.test(targetStr)) {
            targetLine = Math.floor(this.evalNum(targetStr));
            if (!this.lineIndexMap.has(targetLine)) {
              this.jumpToLine(targetLine);
            }
          }
          const frame = this.gosubStack.pop()!;
          if (frame.interruptKind === 'interval') this.inIntervalHandler = false;
          else if (frame.interruptKind === 'sprite') this.inSpriteHandler = false;
          else if (frame.interruptKind === 'strig') this.inStrigHandler = false;
          else if (frame.interruptKind === 'key') this.inKeyHandler = false;
          else if (frame.interruptKind === 'stop') this.inStopHandler = false;
          if (targetLine !== null) {
            this.jumpToLine(targetLine);
          } else {
            this.pcLine = frame.returnLineIdx;
            this.pcStmt = frame.returnStmtIdx;
          }
          return true;
        }
        case 'RESUME': {
          return this.execResume(rest);
        }
        case 'ERROR': {
          const code = rest.trim() ? Math.floor(this.evalNum(rest)) : 2;
          throw new BasicRuntimeError(`Error ${code}`, `エラーコード ${code}`, code);
        }
        case 'FOR':
          this.execFor(rest);
          return false;
        case 'NEXT':
          return this.execNext(rest);
        case 'WHILE':
          return this.execWhile(rest);
        case 'WEND':
          return this.execWend();
        case 'ON':
          return this.execOn(rest);
        case 'PSET':
          this.execPset(rest, false);
          this.visualChangedThisStep = true;
          this.extraStepCost += 18;
          return false;
        case 'PRESET':
          this.execPset(rest, true);
          this.visualChangedThisStep = true;
          this.extraStepCost += 18;
          return false;
        case 'LINE':
          this.execLineGfx(rest);
          this.visualChangedThisStep = true;
          this.extraStepCost += 90;
          return false;
        case 'CIRCLE':
          this.execCircle(rest);
          this.visualChangedThisStep = true;
          this.extraStepCost += 260;
          return false;
        case 'PAINT':
          this.execPaint(rest);
          this.visualChangedThisStep = true;
          this.extraStepCost += 260;
          return false;
        case 'DRAW': {
          const macro = String(this.evalExpr(rest));
          this.display.drawMacro(macro, (varName) => this.resolveMacroVar(varName));
          this.visualChangedThisStep = true;
          this.extraStepCost += 90;
          return false;
        }
        case 'COPY': {
          this.execCopy(rest);
          this.visualChangedThisStep = true;
          this.extraStepCost += 90;
          return false;
        }
        case 'BEEP':
          this.audio.playBeep();
          return false;
        case 'PLAY': {
          // Match MSX BASIC finite MML buffer: wait when >= 1.2s is already queued ahead
          // so tight loops like `10 N=RND(1)*95+1 : 20 PLAY "n=N;" : 30 GOTO 10` play continuously.
          if (this.audio.getMmlQueuedMs() >= 1200) {
            this.yieldBeforeCurrentStmt = true;
            return false;
          }
          const args = this.splitTopLevelArgs(rest);
          let device = 1;
          let channelArgs = args;
          if (args.length > 0 && args[0].trim().startsWith('#')) {
            const devExpr = args[0].trim().slice(1).trim();
            device = devExpr ? Math.floor(this.evalNum(devExpr)) : 1;
            channelArgs = args.slice(1);
          }
          const channels = channelArgs.map((a) => (a.trim() ? String(this.evalExpr(a)) : ''));
          this.audio.playMml(channels, (varName) => this.resolveMacroVar(varName), device);
          return false;
        }
        case 'RUN': {
          return this.execRunStmt(rest);
        }
        case 'STOP': {
          const mode = rest.trim().toUpperCase();
          if (mode === 'ON') {
            this.stopInterruptState = 'on';
            this.inStopHandler = false;
            return false;
          }
          if (mode === 'OFF') {
            this.stopInterruptState = 'off';
            this.stopInterruptPending = false;
            this.inStopHandler = false;
            return false;
          }
          if (mode === 'STOP') {
            this.stopInterruptState = 'stop';
            return false;
          }
          this.debugLog.info(
            'BASIC',
            `STOP 命令により停止 (行 ${this.program[this.pcLine]?.lineNum ?? '?'})`
          );
          this.finishProgram();
          return true;
        }
        case 'END':
          this.debugLog.info(
            'BASIC',
            `END 命令により終了 (行 ${this.program[this.pcLine]?.lineNum ?? '?'})`
          );
          this.finishProgram();
          return true;
      }
    }

    // Implicit assignment: VAR = EXPR, ARR(I) = EXPR, ARR(I, J) = EXPR, ARR[I] = EXPR
    if (this.isAssignmentExpr(trimmed)) {
      this.execAssign(trimmed);
      return false;
    }

    throw new BasicRuntimeError(
      `Syntax error (${trimmed.slice(0, 16)})`,
      `構文エラー: ${trimmed.slice(0, 20)}`,
      2
    );
  }

  private canonicalVarName(rawName: string): string {
    const up = rawName.trim().toUpperCase();
    if (!up) return up;
    const last = up[up.length - 1];
    if (last === '%' || last === '!' || last === '#' || last === '$') {
      return up;
    }
    const first = up[0];
    if (this.intLetters.has(first)) return `${up}%`;
    if (this.strLetters.has(first)) return `${up}$`;
    if (this.dblLetters.has(first)) return `${up}#`;
    return `${up}!`;
  }

  private resolveMacroVar(varName: string): BasicVal {
    const up = varName.trim().toUpperCase();
    if (!up) return 0;
    const canon = this.canonicalVarName(up);
    if (this.vars.has(canon)) return this.vars.get(canon)!;
    if (this.vars.has(up)) return this.vars.get(up)!;
    const stripped = up.replace(/[%!#]$/, '');
    if (stripped !== up) {
      const strippedCanon = this.canonicalVarName(stripped);
      if (this.vars.has(strippedCanon)) return this.vars.get(strippedCanon)!;
      if (this.vars.has(stripped)) return this.vars.get(stripped)!;
    }
    try {
      return this.evalExpr(up);
    } catch {
      return up.endsWith('$') ? '' : 0;
    }
  }

  private jumpToLine(lineNum: number): void {
    const idx = this.lineIndexMap.get(lineNum);
    if (idx === undefined) {
      throw new BasicRuntimeError(
        `Undefined line number ${lineNum}`,
        `ジャンプ先の ${lineNum} 行目が見つかりません`,
        8
      );
    }
    this.pcLine = idx;
    this.pcStmt = 0;
  }

  private isStringVarName(varName: string): boolean {
    if (varName.endsWith('$')) return true;
    if (varName.endsWith('%') || varName.endsWith('!') || varName.endsWith('#')) return false;
    const first = varName[0]?.toUpperCase() ?? '';
    return this.strLetters.has(first);
  }

  private msxCint(n: number): number {
    if (!Number.isFinite(n)) return 0;
    return n >= 0 ? Math.floor(n + 0.5) : Math.ceil(n - 0.5);
  }

  private coerceForVar(varName: string, val: BasicVal): BasicVal {
    if (this.isStringVarName(varName)) return String(val);
    const num = typeof val === 'number' ? val : this.parseBasicNumber(val);
    if (varName.endsWith('%')) {
      return this.msxCint(num);
    }
    if (varName.endsWith('!') || varName.endsWith('#')) {
      return num;
    }
    const first = varName[0]?.toUpperCase() ?? '';
    if (this.intLetters.has(first)) {
      return this.msxCint(num);
    }
    return num;
  }

  private setVarValue(varName: string, val: BasicVal): void {
    this.vars.set(varName, val);
    if (this.varPtrMap.has(varName)) {
      this.syncVarKeyToRam(varName, val);
    }
  }

  private syncVarKeyToRam(key: string, val: BasicVal): void {
    const addr = this.varPtrMap.get(key);
    if (addr === undefined) return;
    if (key.endsWith('$') || key.includes('$[')) {
      const str = String(val);
      const len = Math.min(255, str.length);
      const strDataAddr = (addr + 3) & 0xffff;
      this.ram[addr] = len;
      this.ram[(addr + 1) & 0xffff] = strDataAddr & 0xff;
      this.ram[(addr + 2) & 0xffff] = (strDataAddr >> 8) & 0xff;
      for (let i = 0; i < len; i++) {
        this.ram[(strDataAddr + i) & 0xffff] = str.charCodeAt(i) & 0xff;
      }
      return;
    }
    // Integer (% / DEFINT) or numeric variable: store 16-bit little-endian signed integer
    // (MSX BASIC integer format: low byte at VARPTR(v), high byte at VARPTR(v)+1)
    const v16 = Math.trunc(Number(val) || 0) & 0xffff;
    this.ram[addr] = v16 & 0xff;
    this.ram[(addr + 1) & 0xffff] = (v16 >> 8) & 0xff;
  }

  private toSigned16(addr: number): number {
    const u = addr & 0xffff;
    return u >= 0x8000 ? u - 0x10000 : u;
  }

  private getVarPtr(rawName: string): number {
    const key = this.canonicalVarName(rawName);
    let addr = this.varPtrMap.get(key);
    if (addr === undefined) {
      const isStr = this.isStringVarName(key);
      const stride = isStr ? 260 : 8;
      const varPtrLimit = Math.min(0xbe00, this.getProgramRamUpperBound(0x8800 + stride));
      if (this.nextVarPtrAddr + stride > varPtrLimit) {
        this.nextVarPtrAddr = 0x8800;
      }
      addr = this.nextVarPtrAddr;
      this.nextVarPtrAddr += stride;
      this.varPtrMap.set(key, addr);
      const kind: 'int' | 'sng' | 'str' = isStr ? 'str' : key.endsWith('%') ? 'int' : 'sng';
      this.varPtrReverseMap.set(addr, { key, kind });
      if (!isStr) {
        this.varPtrReverseMap.set((addr + 1) & 0xffff, { key, kind });
      }
    }
    const curVal = this.vars.get(key) ?? (this.isStringVarName(key) ? '' : 0);
    this.syncVarKeyToRam(key, curVal);
    return this.toSigned16(addr);
  }

  private getArrayVarPtr(rawName: string, indices: number[]): number {
    const name = this.canonicalVarName(rawName);
    let entry = this.arrays.get(name);
    if (!entry) {
      const defVal = this.isStringVarName(name) ? '' : 0;
      const dims = indices.map((idx) => Math.max(11, Math.max(0, idx - this.optionBase) + 1));
      const total = dims.reduce((a, b) => a * b, 1);
      entry = { dims, data: new Array(total).fill(defVal) };
      this.arrays.set(name, entry);
    }
    const flat = this.computeFlatIndex(entry.dims, indices);
    const key = `${name}[${flat}]`;
    let addr = this.varPtrMap.get(key);
    if (addr === undefined) {
      const isStr = this.isStringVarName(name);
      const stride = isStr ? 260 : 8;
      const varPtrLimit = Math.min(0xbe00, this.getProgramRamUpperBound(0x8800 + stride));
      if (this.nextVarPtrAddr + stride > varPtrLimit) {
        this.nextVarPtrAddr = 0x8800;
      }
      addr = this.nextVarPtrAddr;
      this.nextVarPtrAddr += stride;
      this.varPtrMap.set(key, addr);
      const kind: 'int' | 'sng' | 'str' = isStr ? 'str' : name.endsWith('%') ? 'int' : 'sng';
      this.varPtrReverseMap.set(addr, { key, kind, arrayName: name, arrayFlat: flat });
      if (!isStr) {
        this.varPtrReverseMap.set((addr + 1) & 0xffff, { key, kind, arrayName: name, arrayFlat: flat });
      }
    }
    const curVal = flat >= 0 && flat < entry.data.length ? entry.data[flat] : (this.isStringVarName(name) ? '' : 0);
    this.syncVarKeyToRam(key, curVal);
    return this.toSigned16(addr);
  }

  private execDefType(rest: string, kind: 'int' | 'num' | 'dbl' | 'str'): void {
    const parts = rest.toUpperCase().split(',');
    for (const part of parts) {
      const m = part.trim().match(/^([A-Z])(?:\s*-\s*([A-Z]))?$/);
      if (!m) continue;
      const start = m[1].charCodeAt(0);
      const end = (m[2] ?? m[1]).charCodeAt(0);
      for (let c = start; c <= end; c++) {
        const ch = String.fromCharCode(c);
        this.intLetters.delete(ch);
        this.strLetters.delete(ch);
        this.dblLetters.delete(ch);
        if (kind === 'int') this.intLetters.add(ch);
        else if (kind === 'str') this.strLetters.add(ch);
        else if (kind === 'dbl') this.dblLetters.add(ch);
      }
    }
  }

  private setKanjiMode(mode: number | null): void {
    if (mode === null) {
      this.kanjiMode = null;
      this.useKanjiByteStrings = false;
      this.display.setKanjiMode(null);
      return;
    }
    const clamped = Math.max(0, Math.min(3, Math.floor(mode)));
    this.kanjiMode = clamped;
    this.useKanjiByteStrings = true;
    this.display.setKanjiMode(clamped);
  }

  /**
   * MSX2 Kanji-BASIC CALL AKCNV(src$, dst$):
   * Converts 1-byte ANK characters (ASCII & half-width katakana with dakuten/handakuten)
   * into full-width Japanese characters while leaving existing Kanji/full-width chars intact.
   */
  private convertAnkToKanji(src: string): string {
    const HALF_KATA =
      '。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン゛゜';
    const DAKUTEN_MAP: Record<string, string> = {
      ｳ: 'ヴ', ｶ: 'ガ', ｷ: 'ギ', ｸ: 'グ', ｹ: 'ゲ', ｺ: 'ゴ',
      ｻ: 'ザ', ｼ: 'ジ', ｽ: 'ズ', ｾ: 'ゼ', ｿ: 'ゾ',
      ﾀ: 'ダ', ﾁ: 'ヂ', ﾂ: 'ヅ', ﾃ: 'デ', ﾄ: 'ド',
      ﾊ: 'バ', ﾋ: 'ビ', ﾌ: 'ブ', ﾍ: 'ベ', ﾎ: 'ボ',
    };
    const HANDAKUTEN_MAP: Record<string, string> = {
      ﾊ: 'パ', ﾋ: 'ピ', ﾌ: 'プ', ﾍ: 'ペ', ﾎ: 'ポ',
    };

    let out = '';
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      const code = ch.charCodeAt(0);
      if (code === 0x20) {
        out += '\u3000';
      } else if (code === 0x5c) {
        out += '￥';
      } else if (code >= 0x21 && code <= 0x7e) {
        out += String.fromCharCode(code + 0xfee0);
      } else if (code >= 0xff61 && code <= 0xff9f) {
        const next = i + 1 < src.length ? src[i + 1] : '';
        if (next === 'ﾞ' && DAKUTEN_MAP[ch]) {
          out += DAKUTEN_MAP[ch];
          i++;
        } else if (next === 'ﾟ' && HANDAKUTEN_MAP[ch]) {
          out += HANDAKUTEN_MAP[ch];
          i++;
        } else {
          out += HALF_KATA[code - 0xff61] ?? ch;
        }
      } else {
        out += ch;
      }
    }
    return out;
  }

  /**
   * Inverse of AKCNV (CALL KACNV(src$, dst$)):
   * Converts full-width ASCII / spaces back into 1-byte ANK characters.
   */
  private convertKanjiToAnk(src: string): string {
    let out = '';
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      const code = ch.charCodeAt(0);
      if (code === 0x3000) {
        out += ' ';
      } else if (ch === '￥') {
        out += '\\';
      } else if (code >= 0xff01 && code <= 0xff5e) {
        out += String.fromCharCode(code - 0xfee0);
      } else {
        out += ch;
      }
    }
    return out;
  }

  private msxCharByteLen(ch: string): number {
    const code = ch.charCodeAt(0);
    if (code <= 0x7f || (code >= 0xff61 && code <= 0xff9f)) return 1;
    return 2;
  }

  private msxByteLength(s: string): number {
    let total = 0;
    for (let i = 0; i < s.length; i++) {
      total += this.msxCharByteLen(s[i]);
    }
    return total;
  }

  /**
   * Slices a string using 0-based Shift-JIS byte offset and byte length (MSX2 Kanji-BASIC).
   */
  private msxByteSlice(s: string, byteStart: number, byteLen?: number): string {
    if (byteLen !== undefined && byteLen <= 0) return '';
    const start = Math.max(0, Math.floor(byteStart));
    const end = byteLen !== undefined ? start + Math.floor(byteLen) : Number.POSITIVE_INFINITY;
    let curByte = 0;
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      const w = this.msxCharByteLen(ch);
      const chEnd = curByte + w;
      if (curByte >= end) break;
      if (chEnd > start) {
        out += ch;
      }
      curByte = chEnd;
    }
    return out;
  }

  private msxByteIndexOf(hay: string, needle: string, byteStart: number): number {
    if (!needle) return byteStart + 1;
    let curByte = 0;
    let startCharIdx = hay.length;
    for (let i = 0; i < hay.length; i++) {
      if (curByte >= byteStart) {
        startCharIdx = i;
        break;
      }
      curByte += this.msxCharByteLen(hay[i]);
    }
    const foundIdx = hay.indexOf(needle, startCharIdx);
    if (foundIdx < 0) return 0;
    let offset = 0;
    for (let i = 0; i < foundIdx; i++) {
      offset += this.msxCharByteLen(hay[i]);
    }
    return offset + 1;
  }

  private prepareCallBuffers(
    trimmed: string
  ): { procName: string; bufAddr: number; firstArgByte: number; initFlags: number } | null {
    const nameMatch = trimmed.match(/^([A-Za-z_][A-Za-z0-9_$%#!]*)(.*)$/);
    if (!nameMatch) return null;
    const procName = nameMatch[1].toUpperCase().slice(0, 15);
    const argTail = (nameMatch[2] ?? '').trimStart();

    // Write null-terminated uppercase statement name to MSX BASIC PROCNM (&HFD89..&HFD98)
    this.ram.fill(0, 0xfd89, 0xfd99);
    for (let i = 0; i < procName.length; i++) {
      this.ram[0xfd89 + i] = procName.charCodeAt(i) & 0xff;
    }
    // Write raw argument tail to MSX BASIC BUF (&HF55E) for STMT/H.CMD parsing via CHRGTR/FRMEVL/HL
    const bufAddr = 0xf55e;
    const maxArgLen = Math.min(250, argTail.length);
    for (let i = 0; i < maxArgLen; i++) {
      this.ram[bufAddr + i] = argTail.charCodeAt(i) & 0xff;
    }
    this.ram[bufAddr + maxArgLen] = 0x00;

    const firstArgByte = this.ram[bufAddr];
    const initFlags =
      (firstArgByte === 0 || firstArgByte === 0x3a ? FLAG_Z : 0) |
      (firstArgByte >= 0x30 && firstArgByte <= 0x39 ? FLAG_C : 0);
    return { procName, bufAddr, firstArgByte, initFlags };
  }

  private readSlotByte(slotId: number, addr: number): number {
    const target = addr & 0xffff;
    const primary = slotId & 0x03;
    const isExpandedReq = (slotId & 0x80) !== 0;
    const sub = (slotId >> 2) & 0x03;
    if (isExpandedReq && (this.ram[0xfcc1 + primary] & 0x80) === 0 && sub !== 0) {
      return 0xff;
    }
    if (target < 0x4000) {
      if (primary === 3) {
        return this.readMapperSegment(this.mapperRegs[0], target);
      }
      if (primary === 0) {
        return this.readBiosRomByte(target);
      }
      if (primary === 1 || slotId === this.ram[0xfaf8]) {
        return this.readSubRomByte(target);
      }
      if (primary === 2 && this.isCartRomAddr(target)) {
        return this.readCartRomByte(target);
      }
      return 0xff;
    }
    if (target < 0x8000) {
      if (primary === 3) {
        return this.readMapperSegment(this.mapperRegs[1], target - 0x4000);
      }
      if (primary === 0) {
        return this.page1RamBloaded ? this.page1Ram[target - 0x4000] : this.ram[target];
      }
      if (primary === 1) {
        return this.readMusicRomByte(target);
      }
      if (primary === 2) {
        return this.isCartRomAddr(target)
          ? this.readCartRomByte(target)
          : this.readDiskRomByte(target);
      }
      return 0xff;
    }
    if (target < 0xc000) {
      if (primary === 3) {
        return this.readMapperSegment(this.mapperRegs[2], target - 0x8000);
      }
      if (primary === 2 && this.isCartRomAddr(target)) {
        return this.readCartRomByte(target);
      }
      return 0xff;
    }
    return primary === 3
      ? this.readMapperSegment(this.mapperRegs[3], target - 0xc000)
      : primary === 2 && this.isCartRomAddr(target)
        ? this.readCartRomByte(target)
        : 0xff;
  }

  private tryDispatchCartRomCall(trimmed: string): boolean {
    if (
      (!this.megaRom && !this.cartRom) ||
      this.cartRomStmtAddr < 0x4010 ||
      this.cartRomStmtAddr >= 0xc000
    ) {
      return false;
    }
    const prep = this.prepareCallBuffers(trimmed);
    if (!prep) return false;
    const { procName, bufAddr, firstArgByte, initFlags } = prep;

    const savedSlotReg = this.primarySlotReg;
    this.primarySlotReg = this.cartRomSlotReg;
    const romLabel = this.cartRomName ? `ROM "${this.cartRomName}" STMT` : 'ROM STMT';
    this.debugLog.info('CALL', `カートリッジ STMT (${hex16(this.cartRomStmtAddr)}) へ CALL ${procName} を転送`, {
      pc: this.cartRomStmtAddr,
      detail: `PROCNM="${procName}" HL=${hex16(bufAddr)} &HA8=${hex8(this.cartRomSlotReg)}`,
    });
    this.runZ80Routine(
      this.cartRomStmtAddr,
      0,
      `${romLabel} (${procName})`,
      'stmt',
      undefined,
      2,
      0,
      undefined,
      undefined,
      {
        hl: bufAddr,
        a: firstArgByte,
        f: initFlags,
      }
    );
    this.primarySlotReg = savedSlotReg;
    // MSX BASIC STMT convention: Carry CLEAR = handled by ROM, Carry SET = unrecognized command
    if ((this.z80.f & FLAG_C) === 0) {
      this.visualChangedThisStep = true;
      return true;
    }
    return false;
  }

  private tryDispatchSltatrCall(trimmed: string): boolean {
    const prep = this.prepareCallBuffers(trimmed);
    if (!prep) return false;
    const { procName, bufAddr, firstArgByte, initFlags } = prep;

    for (let primary = 0; primary < 4; primary++) {
      const isExpanded = (this.ram[0xfcc1 + primary] & 0x80) !== 0;
      const maxSub = isExpanded ? 3 : 0;
      for (let sub = 0; sub <= maxSub; sub++) {
        const slotId = isExpanded ? 0x80 | (sub << 2) | primary : primary;
        for (let page = 1; page <= 2; page++) {
          const attr = this.ram[0xfcc9 + primary * 16 + sub * 4 + page];
          if ((attr & 0x20) === 0) continue;

          const base = page * 0x4000;
          if (this.readSlotByte(slotId, base) !== 0x41 || this.readSlotByte(slotId, base + 1) !== 0x42) {
            continue;
          }
          const stmtAddr =
            this.readSlotByte(slotId, base + 4) | (this.readSlotByte(slotId, base + 5) << 8);
          if (stmtAddr < base + 0x10 || stmtAddr >= base + 0x4000) continue;
          // Skip mounted cartridge ROM STMT already attempted by tryDispatchCartRomCall
          if (
            primary === 2 &&
            (this.megaRom || this.cartRom) &&
            stmtAddr === this.cartRomStmtAddr
          ) {
            continue;
          }

          // Re-populate PROCNM/BUF before each candidate in case a prior handler touched them
          this.prepareCallBuffers(trimmed);
          const savedPrimary = this.primarySlotReg;
          const savedSec = this.secondarySlotRegs[primary];
          const shift = page * 2;
          const targetSlotReg = (0xf0 & ~(0x03 << shift)) | (primary << shift);
          this.primarySlotReg = targetSlotReg;
          if (isExpanded) {
            this.secondarySlotRegs[primary] = (savedSec & ~(0x03 << shift)) | (sub << shift);
          }

          this.debugLog.info(
            'CALL',
            `SLTATR STMT (Slot ${hex8(slotId)}, ${hex16(stmtAddr)}) へ CALL ${procName} を転送`,
            {
              pc: stmtAddr,
              detail: `PROCNM="${procName}" HL=${hex16(bufAddr)} &HA8=${hex8(targetSlotReg)}`,
              dedupeKey: `call-sltatr|${slotId}|${stmtAddr}|${procName}`,
            }
          );

          this.runZ80Routine(
            stmtAddr,
            0,
            `SLTATR STMT (${procName})`,
            'stmt',
            undefined,
            2,
            0,
            undefined,
            undefined,
            {
              hl: bufAddr,
              a: firstArgByte,
              f: initFlags,
            }
          );
          this.primarySlotReg = savedPrimary;
          this.secondarySlotRegs[primary] = savedSec;

          // MSX BASIC STMT convention: Carry CLEAR = handled, Carry SET = unrecognized
          if ((this.z80.f & FLAG_C) === 0) {
            this.visualChangedThisStep = true;
            return true;
          }
        }
      }
    }
    return false;
  }

  private tryDispatchHCmdCall(trimmed: string): boolean {
    const op = this.ram[0xfe0d];
    if (op === 0xc9 || op === 0x00) return false;
    const prep = this.prepareCallBuffers(trimmed);
    if (!prep) return false;
    const { procName, bufAddr, firstArgByte, initFlags } = prep;

    this.hCmdActive = true;
    this.hCmdReturnedUnhandled = false;
    this.debugLog.info('CALL', `H.CMD (&HFE0D) へ CALL ${procName} を転送`, {
      pc: 0xfe0d,
      detail: `PROCNM="${procName}" HL=${hex16(bufAddr)}`,
      dedupeKey: `call-hcmd|${procName}`,
    });

    // Authentic MSX BASIC H.CMD stack convention:
    //   (SP+0) = 0xFFFA (unhandled sentinel -> falls through to SYNERR on real MSX)
    //   (SP+2) = 0xFFFE (CALL_RETURN_SENTINEL -> NEWSTT; handler pops (SP+0) via POP AF; RET when handled)
    this.runZ80Routine(
      0xfe0d,
      0,
      `H.CMD (${procName})`,
      'stmt',
      undefined,
      2,
      0,
      undefined,
      undefined,
      {
        hl: bufAddr,
        a: firstArgByte,
        f: initFlags,
        pushExtraReturnAddr: 0xfffa,
      }
    );

    const handled = !this.hCmdReturnedUnhandled || (this.z80.hl & 0xffff) !== bufAddr;
    this.hCmdActive = false;
    this.hCmdReturnedUnhandled = false;
    if (handled) {
      this.visualChangedThisStep = true;
      return true;
    }
    return false;
  }

  private parseCallNumericArgs(afterName: string): number[] {
    const s = afterName.trim();
    if (!s) return [];
    const inner = s.startsWith('(') ? (this.extractParenGroup(s)?.inside ?? s) : s;
    const out: number[] = [];
    for (const part of this.splitTopLevelArgs(inner)) {
      if (part.trim()) {
        const val = this.evalNum(part);
        out.push(Number.isFinite(val) ? Math.floor(val) : 0);
      }
    }
    return out;
  }

  private formatVramAddr(addr: number): string {
    const a = addr & 0x1ffff;
    return a > 0xffff ? `&H${a.toString(16).toUpperCase().padStart(5, '0')}` : hex16(a);
  }

  private execCall(rest: string): boolean {
    const trimmed = rest.trim();
    const upper = trimmed.toUpperCase();
    if (!upper) return false;

    // Numeric address CALL (e.g. CALL &HC000 or CALL 49152) executes Z80 machine code directly
    if (/^(?:&[HOB]|[0-9(+-])/i.test(trimmed)) {
      const addr = Math.floor(this.evalNum(trimmed)) & 0xffff;
      this.debugLog.info('CALL', `CALL ${hex16(addr)} 呼出`, {
        pc: addr,
      });
      this.runZ80Routine(addr, 0, 'CALL', 'stmt');
      if (this.pendingNewsttRunRam && this.runPendingNewsttRunRam()) {
        return true;
      }
      if (this.pendingNewsttCommand && this.runPendingNewsttCommand()) {
        return true;
      }
      return false;
    }

    // Authentic MSX BASIC CALL dispatch order:
    //   1. Mounted cartridge ROM STMT (&H4004)
    //   2. SLTATR (&HFCC9..&HFD08) registered RAM/pseudo-ROM STMT handlers (e.g. NKGR-LIB in Page 1 RAM)
    //   3. H.CMD (&HFE0D) RAM-resident extended CALL hook
    // If none recognize the command, fall through to built-in JS extension handlers.
    if (
      this.tryDispatchCartRomCall(trimmed) ||
      this.tryDispatchSltatrCall(trimmed) ||
      this.tryDispatchHCmdCall(trimmed)
    ) {
      if (this.pendingNewsttRunRam && this.runPendingNewsttRunRam()) {
        return true;
      }
      if (this.pendingNewsttCommand && this.runPendingNewsttCommand()) {
        return true;
      }
      return false;
    }

    // NKGR-LIB / MSX2 VRAM block transfer: CALL RM2VM(ramAddr, vramPage, vramAddr, size)
    if (/^RM2VM(?=$|[\s(])/i.test(upper)) {
      const args = this.parseCallNumericArgs(trimmed.slice(5));
      if (args.length >= 4) {
        const srcRam = args[0] & 0xffff;
        const vramPage = args[1];
        const vramAddr = args[2] & 0xffff;
        const rawSize = args[3];
        const size = rawSize < 0 ? rawSize & 0xffff : Math.min(0x10000, rawSize);
        const dstVram = ((vramPage * 0x10000) + vramAddr) & 0x1ffff;
        if (size > 0) {
          this.display.writeVramBlock(dstVram, this.ram, srcRam, size, false);
          this.visualChangedThisStep = true;
          this.debugLog.info(
            'VRAM',
            `CALL RM2VM RAM ${hex16(srcRam)} -> VRAM ${this.formatVramAddr(dstVram)} (${size}B)`,
            {
              dedupeKey: `call-rm2vm|${srcRam}|${dstVram}|${size}`,
            }
          );
        }
      }
      return false;
    }

    // NKGR-LIB / MSX2 VRAM-to-VRAM block transfer: CALL VM2VM(srcPage, srcAddr, dstPage, dstAddr, size)
    if (/^VM2VM(?=$|[\s(])/i.test(upper)) {
      const args = this.parseCallNumericArgs(trimmed.slice(5));
      if (args.length >= 5) {
        const srcPage = args[0];
        const srcAddr = args[1] & 0xffff;
        const dstPage = args[2];
        const dstAddr = args[3] & 0xffff;
        const rawSize = args[4];
        const size = rawSize < 0 ? rawSize & 0xffff : Math.min(0x20000, rawSize);
        const srcVram = ((srcPage * 0x10000) + srcAddr) & 0x1ffff;
        const dstVram = ((dstPage * 0x10000) + dstAddr) & 0x1ffff;
        if (size > 0) {
          this.display.copyVramBlock(srcVram, dstVram, size);
          this.visualChangedThisStep = true;
          this.debugLog.info(
            'VRAM',
            `CALL VM2VM VRAM ${this.formatVramAddr(srcVram)} -> VRAM ${this.formatVramAddr(dstVram)} (${size}B)`,
            {
              dedupeKey: `call-vm2vm|${srcVram}|${dstVram}|${size}`,
            }
          );
        }
      }
      return false;
    }

    // NKGR-LIB / MSX2 VRAM fill: CALL VMFIL(vramPage, vramAddr, value, size)
    if (/^VMFIL(?=$|[\s(])/i.test(upper)) {
      const args = this.parseCallNumericArgs(trimmed.slice(5));
      if (args.length >= 4) {
        const vramPage = args[0];
        const vramAddr = args[1] & 0xffff;
        const value = args[2] & 0xff;
        const rawSize = args[3];
        const size = rawSize < 0 ? rawSize & 0xffff : Math.min(0x20000, rawSize);
        const dstVram = ((vramPage * 0x10000) + vramAddr) & 0x1ffff;
        if (size > 0) {
          this.display.fillVram(dstVram, size, value, false);
          this.visualChangedThisStep = true;
          this.debugLog.info(
            'VRAM',
            `CALL VMFIL VRAM ${this.formatVramAddr(dstVram)}, 値=${hex8(value)} (${size}B)`,
            {
              dedupeKey: `call-vmfil|${dstVram}|${value}|${size}`,
            }
          );
        }
      }
      return false;
    }

    // NKGR-LIB / BASIC extension frame wait: CALL WAIT(frames) / CALL WAIT frames (1 tick = 1/60s)
    if (/^WAIT(?=$|[\s(0-9&+-])/i.test(upper)) {
      const args = this.parseCallNumericArgs(trimmed.slice(4));
      const ticks = args.length > 0 ? Math.max(0, Math.min(65535, args[0])) : 1;
      if (ticks > 0) {
        this.pauseRemainingFrames = ticks;
      }
      return false;
    }

    // NKGR-LIB BGM driver control: CALL BGMPL(...) (acknowledge without warning)
    if (/^BGMPL(?=$|[\s(])/i.test(upper)) {
      this.debugLog.info('CALL', `拡張 CALL 実行: CALL ${trimmed}`, {
        dedupeKey: `call-ext|${upper}`,
      });
      return false;
    }

    // MSX-BASIC 4.0/4.1 (MSX turbo R): CALL PAUSE [<time>] / CALL PAUSE(<time>) / _PAUSE [<time>]
    if (/^PAUSE(?=$|[\s(0-9&+-])/i.test(upper)) {
      const argStr = trimmed.slice(5).trim();
      let ticks = 60; // Default 1 second (60 ticks at 60Hz NTSC) when omitted
      if (argStr.length > 0) {
        const rawVal = this.evalNum(argStr);
        ticks = Number.isFinite(rawVal) ? Math.max(0, Math.min(65535, Math.floor(rawVal))) : 0;
      }
      if (ticks > 0) {
        this.pauseRemainingFrames = ticks;
      }
      return false;
    }
    // MSX turbo R: CALL TURBO ON / _TURBO ON / _TURBOON / CALL TURBO OFF / _TURBO OFF / _TURBOOFF
    if (upper.startsWith('TURBO')) {
      const arg = upper.slice(5).trim();
      if (arg === 'OFF' || arg === '0' || arg === '(0)') {
        this.cpuMode = 0;
      } else {
        this.cpuMode = 2;
      }
      return false;
    }
    // MSX2+ / DM-SYSTEM2 / Kanji-BASIC extension: CALL PALETTE [(c, r, g, b)]
    if (/^PALETTE(?=$|[\s(])/i.test(upper)) {
      this.execPalette(trimmed.slice(7).trim());
      return false;
    }
    // MSX2 Kanji-BASIC: CALL KANJI / CALL KANJI0..3 / CALL KANJI(expr) / _KANJI
    if (/^KANJI(?=$|[\s(0-3])/i.test(upper)) {
      const suffix = trimmed.slice(5).trim();
      let mode = 0;
      if (suffix) {
        const g = suffix.startsWith('(') ? this.extractParenGroup(suffix) : null;
        const expr = (g ? g.inside : suffix).trim();
        if (expr) {
          mode = Math.floor(this.evalNum(expr));
        }
      }
      this.setKanjiMode(mode);
      return false;
    }
    // MSX2 Kanji-BASIC: CALL ANK (return to ANK text mode)
    if (/^ANK(?=$|[\s(])/i.test(upper)) {
      this.setKanjiMode(null);
      return false;
    }
    // MSX2 Kanji-BASIC: CALL AKCNV(src$, dst$) / CALL KACNV(src$, dst$)
    if (/^(?:AKCNV|KACNV)(?=$|[\s(])/i.test(upper)) {
      const isAk = upper.startsWith('AKCNV');
      const argPart = trimmed.slice(5).trim();
      const g = argPart.startsWith('(') ? this.extractParenGroup(argPart) : null;
      const args = this.splitTopLevelArgs(g ? g.inside : argPart);
      if (args.length >= 2) {
        const srcVal = String(this.evalExpr(args[0]));
        const dstTarget = args[1].trim();
        const converted = isAk ? this.convertAnkToKanji(srcVal) : this.convertKanjiToAnk(srcVal);
        if (isAk) {
          this.useKanjiByteStrings = true;
        }
        if (dstTarget) {
          this.assignTarget(dstTarget, converted);
        }
      }
      return false;
    }
    // MSX-MUSIC FM sound initialization: CALL MUSIC [(ch1, ch2, ...)] / _MUSIC(...) / CALL FMPAC
    if (upper.startsWith('MUSIC') || upper.startsWith('FMPAC')) {
      const afterName = trimmed.slice(5).trim();
      const parsedArgs: number[] = [];
      if (afterName.startsWith('(')) {
        const g = this.extractParenGroup(afterName);
        if (g) {
          for (const part of this.splitTopLevelArgs(g.inside)) {
            if (part.trim()) {
              parsedArgs.push(Math.floor(this.evalNum(part)));
            }
          }
        }
      } else if (afterName) {
        for (const part of this.splitTopLevelArgs(afterName)) {
          if (part.trim()) {
            parsedArgs.push(Math.floor(this.evalNum(part)));
          }
        }
      }
      this.audio.initFmMusic(parsedArgs);
      this.debugLog.info('CALL', `MSX-MUSIC FM音源を初期化: CALL ${trimmed}`);
      return false;
    }
    if (upper === 'CLS' || /^CLS(?=$|[\s(])/i.test(upper)) {
      this.display.cls();
      return false;
    }
    if (upper.startsWith('SYSTEM')) {
      this.finishProgram();
      return true;
    }
    // MSX Disk-BASIC / DM-SYSTEM2 extension CALL statements
    if (/^(?:SYSON|SYSOFF|HELP|CHGDRV|FORMAT|MEMINI)(?=$|[\s(])/i.test(upper)) {
      this.debugLog.info('CALL', `拡張 CALL 実行: CALL ${trimmed}`, {
        dedupeKey: `call-ext|${upper}`,
      });
      return false;
    }
    // Gracefully accept other extension CALL statements (CALL PCMPLAY, CALL MEMINI, etc.)
    this.debugLog.warn('CALL', `未対応の拡張 CALL: ${trimmed}`, {
      dedupeKey: `call-ext|${upper}`,
    });
    return false;
  }

  // ---------- Z80 CPU, MSX BIOS, I/O Ports, POKE/OUT/DEFUSR/USR/BLOAD/BSAVE ----------

  private initSystemHooks(clearMemmanTsrs = false): void {
    // Clear Main ROM area (0x0000..0x3FFF) so stale bytes from prior runs cannot corrupt BIOS traps
    this.ram.fill(0x00, 0x0000, 0x4000);
    // Initialize MSX Main ROM header constants (&H0004 CGTABL, &H0006/&H0007 VDP ports, &H002B..&H002E version IDs)
    this.ram[0x0004] = 0xbf; // CGTABL low  (&H1BBF: 2KB MSX ROM 8x8 character font)
    this.ram[0x0005] = 0x1b; // CGTABL high
    this.ram[0x0006] = 0x98; // VDP.DR (VDP read data port base)
    this.ram[0x0007] = 0x98; // VDP.DW (VDP write data port base)
    this.ram[0x002b] = 0x00; // MSX ROM version / 60Hz NTSC / Japanese charset (0x00 = JP, YY/MM/DD, 60Hz)
    this.ram[0x002c] = 0x00; // Keyboard / BASIC version
    this.ram[0x002d] = 0x02; // MSX version ID (2 = MSX2+)
    this.ram[0x002e] = 0x00;
    fillBuiltinFontRom(this.ram, 0x1bbf);
    // Initialize MSX RAM boundaries & BASIC memory work area:
    //   BOTTOM (&HFC48..&HFC49) = &H8000 (lowest RAM address available to BASIC)
    //   HIMEM  (&HFC4A..&HFC4B) = &HF380 (highest RAM address available to BASIC)
    //   MEMSIZ (&HF672..&HF673) = &HF380 (top of string/variable space)
    //   STKTOP (&HF674..&HF675) = &HF180 (top of BASIC stack below string space)
    this.ram[0xfc48] = 0x00;
    this.ram[0xfc49] = 0x80;
    this.ram[0xfc4a] = 0x80;
    this.ram[0xfc4b] = 0xf3;
    this.ram[0xf672] = 0x80;
    this.ram[0xf673] = 0xf3;
    this.ram[0xf674] = 0x80;
    this.ram[0xf675] = 0xf1;
    this.ram[0xf69b] = 0x80;
    this.ram[0xf69c] = 0xf3;
    this.ram[0xf860] = 0x80; // FILTAB (&HF860..&HF861)
    this.ram[0xf861] = 0xf3;
    this.ram[0xf3f2] = 0x0f; // ATRBYT (&HF3F2): default graphic attribute color (FORCLR=15)
    // Reset PPI & slot state: Page 3/2 = Slot 3 (RAM), Page 1/0 = Slot 0 (Main/BASIC ROM)
    this.primarySlotReg = 0xf0;
    this.secondarySlotRegs.fill(0x00);
    this.page0Ram.fill(0x00);
    this.page1Ram.fill(0x00);
    this.page1RamBloaded = false;
    this.cartRom = null;
    this.megaRom = null;
    this.clearRomDiskMount();
    this.cartRomStartAddr = 0x4000;
    this.cartRomEndAddr = 0x7fff;
    this.cartRomName = null;
    this.cartRomStmtAddr = 0;
    this.cartRomDevAddr = 0;
    this.cartRomSlotReg = 0xf0;
    this.mapperRegs.set([3, 2, 1, 0]);
    this.pendingTsrInstall = null;
    if (clearMemmanTsrs || this.memmanTsrs.size === 0) {
      this.mapperExtraBanks.clear();
      this.memmanTsrs.clear();
      this.memmanNextTsrId = 1;
      this.resetMapperAllocator();
    } else {
      // Preserve resident MEMMAN 2.4 TSRs and their allocated mapper segments across .COM / BASIC runs
      this.ensureMapperJumpTables();
    }
    this.bdosDtaAddr = 0x0080;
    this.bdosSearchMatches = [];
    this.bdosSearchIndex = 0;
    this.bdosDos2SearchMatches = [];
    this.bdosDos2SearchIndex = 0;
    this.bdosHandles.clear();
    this.bdosNextHandle = 3;
    this.bdosLastError = 0;
    this.bdosRedirState = 0;
    this.bdosEnvVars.clear();
    this.bdosConsoleLineBuf = '';
    this.bdosCallStats.clear();
    this.comProgramName = '';
    this.comCommandArgs = '';
    this.ppiPortC = 0x00;
    this.ppiControl = 0x82;
    // Initialize Disk-BASIC RAM slot IDs: RAMAD0..RAMAD3 (&HF341..&HF344) = Slot 3, MASTERS (&HF348) = Slot 2
    this.ram[0xf341] = 0x03; // RAMAD0 (Page 0 RAM slot)
    this.ram[0xf342] = 0x03; // RAMAD1 (Page 1 RAM slot)
    this.ram[0xf343] = 0x03; // RAMAD2 (Page 2 RAM slot)
    this.ram[0xf344] = 0x03; // RAMAD3 (Page 3 RAM slot)
    this.ram[0xf348] = 0x02; // MASTERS (Disk ROM slot)
    // Disk-BASIC BDOS entry vector at &HF37D: JP &H0005 (intercepted by handleSystemCall)
    this.ram[0xf37d] = 0xc3;
    this.ram[0xf37e] = 0x05;
    this.ram[0xf37f] = 0x00;
    // Initialize EXPTBL (&HFCC1..&HFCC4), SLTTBL (&HFCC5..&HFCC8), SLTATR (&HFCC9..&HFD08), and EXBRSA (&HFAF8)
    this.ram.fill(0x00, 0xfcc1, 0xfd09);
    // Mark Slot 1 Page 1 (Kanji-BASIC / MSX-MUSIC) and Slot 2 Page 1 (Disk-BASIC) as having CALL statements (bit 5)
    this.ram[0xfcc9 + 1 * 16 + 1] = 0x20;
    this.ram[0xfcc9 + 2 * 16 + 1] = 0x20;
    this.ram[0xfaf8] = 0x01; // EXBRSA: MSX2 Sub-ROM slot ID
    this.ram[0xfafc] = 0x04; // MODE: bits 1-2 = 10b (128KB VRAM: 00=16K, 01=64K, 10=128K, 11=192K)
    this.ram[0xfb20] = 0x01; // HOKVLD: bit 0 = 1 (Extended BIOS / Kanji driver hook valid)
    this.kanji1Addr = 0;
    this.kanji2Addr = 0;
    this.vramDiagR14Mask = 0;
    this.vramDiagAcpageMask = 0;
    this.vramDiagCmdMask = 0;
    this.vramDiagBiosMask = 0;
    this.vramDiagSubRomMask = 0;
    this.vramDiagNstwrtApMask = 0;
    this.vramDiagNstwrtAMask = 0;
    this.vramDiagCmdDstPageMask = 0;
    this.vramDiagClsCount = 0;
    this.vramDiagLastClsPc = 0;
    this.vramDiagNstwrtPairs = 0;
    this.opllControlReg = 0x01; // Enable MSX-MUSIC / FM-PAC I/O (&H7C/&H7D)
    // Initialize OLDKEY (&HFBDA..&HFBE4) and NEWKEY (&HFBE5..&HFBEF) to 0xFF (all keys released)
    this.ram.fill(0xff, 0xfbda, 0xfbf0);
    // Initialize PUTPNT (&HF3F8..&HF3F9) and GETPNT (&HF3FA..&HF3FB) to KEYBUF (&HFBF0)
    this.ram[0xf3f8] = 0xf0;
    this.ram[0xf3f9] = 0xfb;
    this.ram[0xf3fa] = 0xf0;
    this.ram[0xf3fb] = 0xfb;
    // Initialize MSX BIOS hook table (&HFD9A..&HFFC9, including H.KEYI &HFD9A and H.TIMI &HFD9F) to RET (0xC9)
    this.ram.fill(0xc9, 0xfd9a, 0xffca);
    // Initialize Disk-BASIC DRVTBL (&HFB21..&HFB22: 1 drive in Disk ROM Slot 2) and H.BINL (&HFE76..&HFE7A)
    // hook (RST 30h, Slot 2, &H4060, RET) so machine-code programs calling/inspecting H.BINL execute Disk BLOAD.
    this.ram[0xfb21] = 0x01;
    this.ram[0xfb22] = 0x02;
    this.ram[0xfe76] = 0xf7;
    this.ram[0xfe77] = 0x02;
    this.ram[0xfe78] = 0x60;
    this.ram[0xfe79] = 0x40;
    this.ram[0xfe7a] = 0xc9;
    // Populate MSX1/MSX2 Main ROM STMDSP entry for BLOAD (&HCF -> &H39CA..&H39CB = &H6E92)
    this.ram[0x39ca] = 0x92;
    this.ram[0x39cb] = 0x6e;
    // Install MSX2/MSX2+ Extended BIOS (EXTBIO &HFFCA..&HFFCE) hook: RST 30h, slot 01h, addr &H4000, RET
    // Matches HOKVLD (&HFB20) bit 0 = 1 so PEEK(&HFFCA) <> &HC9 and CALL &HFFCA dispatches to handleExtBioCall().
    this.ram[0xffca] = 0xf7;
    this.ram[0xffcb] = 0x01;
    this.ram[0xffcc] = 0x00;
    this.ram[0xffcd] = 0x40;
    this.ram[0xffce] = 0xc9;
    this.hCmdActive = false;
    this.hCmdReturnedUnhandled = false;
    this.initPsgWorkArea();
  }

  /**
   * Initializes MSX BIOS PSG & PLAY music queue work areas (GICINI &H0090):
   * - QUEUES (&HF3F3) -> &HF959
   * - VCTBL1..3 (&HF959, &HF95F, &HF965) -> buffers &HF975, &HF9F5, &HFA75 (size &H80 each)
   * - RS2IQ QCB (&HF96B) -> buffer &HFAF5 (size &H40)
   * - MUSICF (&HFB3F) = 0, PLYCNT (&HFB40) = 0
   * - VCBA/B/C (&HFB41, &HFB66, &HFB8B, 37 bytes each)
   */
  private initPsgWorkArea(): void {
    // QUEUES pointer (&HF3F3..&HF3F4) -> &HF959
    this.ram[0xf3f3] = 0x59;
    this.ram[0xf3f4] = 0xf9;

    const qcbs: Array<[number, number, number]> = [
      [0xf959, 0x80, 0xf975], // VCTBL1 / VOICAQ
      [0xf95f, 0x80, 0xf9f5], // VCTBL2 / VOICBQ
      [0xf965, 0x80, 0xfa75], // VCTBL3 / VOICCQ
      [0xf96b, 0x40, 0xfaf5], // RS2IQ
    ];
    for (const [qcbAddr, size, bufAddr] of qcbs) {
      this.ram[qcbAddr + 0] = 0; // put ptr
      this.ram[qcbAddr + 1] = 0; // get ptr
      this.ram[qcbAddr + 2] = 0; // backup flag
      this.ram[qcbAddr + 3] = size & 0xff;
      this.ram[qcbAddr + 4] = bufAddr & 0xff;
      this.ram[qcbAddr + 5] = (bufAddr >> 8) & 0xff;
    }

    this.ram[0xfb3f] = 0; // MUSICF
    this.ram[0xfb40] = 0; // PLYCNT
    this.biosVoiceEnvShape = [8, 8, 8];

    // Clear VCBA (&HFB41), VCBB (&HFB66), VCBC (&HFB8B) (3 * 37 = 111 bytes)
    this.ram.fill(0, 0xfb41, 0xfbb0);
    for (let v = 0; v < 3; v++) {
      const vcb = 0xfb41 + v * 37;
      this.ram[vcb + 0] = 1; // duration low
      this.ram[vcb + 1] = 0; // duration high
      this.ram[vcb + 2] = v; // voice index
    }
  }

  private getQueueControlBlockAddr(queueIdx: number): number {
    const base = this.ram[0xf3f3] | (this.ram[0xf3f4] << 8);
    const tableBase = base >= 0x8000 ? base : 0xf959;
    return (tableBase + (queueIdx & 0x03) * 6) & 0xffff;
  }

  private readQueueByte(queueIdx: number): number | null {
    const qcb = this.getQueueControlBlockAddr(queueIdx);
    const put = this.ram[qcb];
    const get = this.ram[(qcb + 1) & 0xffff];
    if (get === put) return null;
    const size = this.ram[(qcb + 3) & 0xffff] || 256;
    const bufAddr = this.ram[(qcb + 4) & 0xffff] | (this.ram[(qcb + 5) & 0xffff] << 8);
    // MSX BIOS GETQ pre-increments GET before reading buf[GET]
    const nextGet = get + 1 >= size ? 0 : (get + 1) & 0xff;
    this.ram[(qcb + 1) & 0xffff] = nextGet;
    return this.ram[(bufAddr + nextGet) & 0xffff];
  }

  private writeQueueByte(queueIdx: number, val: number): boolean {
    const qcb = this.getQueueControlBlockAddr(queueIdx);
    const put = this.ram[qcb];
    const get = this.ram[(qcb + 1) & 0xffff];
    const size = this.ram[(qcb + 3) & 0xffff] || 256;
    const nextPut = put + 1 >= size ? 0 : (put + 1) & 0xff;
    if (nextPut === get) return false; // queue full
    const bufAddr = this.ram[(qcb + 4) & 0xffff] | (this.ram[(qcb + 5) & 0xffff] << 8);
    // MSX BIOS PUTQ pre-increments PUT before writing buf[PUT]
    this.ram[(bufAddr + nextPut) & 0xffff] = val & 0xff;
    this.ram[qcb] = nextPut;
    return true;
  }

  private getQueueFreeBytes(queueIdx: number): number {
    const qcb = this.getQueueControlBlockAddr(queueIdx);
    const put = this.ram[qcb];
    const get = this.ram[(qcb + 1) & 0xffff];
    const size = this.ram[(qcb + 3) & 0xffff] || 256;
    const used = (put - get + size) % size;
    return Math.max(0, size - 1 - used);
  }

  private isBiosMusicActive(): boolean {
    return (this.ram[0xfb3f] & 0x07) !== 0 || this.ram[0xfb40] !== 0;
  }

  /**
   * MSX BIOS STRTMS (&H0099): starts background music playback from VOICAQ/B/C
   * when MUSICF (&HFB3F) is 0 and PLYCNT (&HFB40) > 0.
   */
  private startBiosMusic(): void {
    if ((this.ram[0xfb3f] & 0x07) !== 0) return;
    const plyCnt = this.ram[0xfb40];
    if (plyCnt === 0) return;

    this.ram[0xfb40] = (plyCnt - 1) & 0xff;
    for (let v = 0; v < 3; v++) {
      const vcb = 0xfb41 + v * 37;
      // Set duration counter to 1 so next 60Hz INTPLY tick decrements 1->0 and pops the 1st event immediately
      this.ram[vcb] = 1;
      this.ram[vcb + 1] = 0;
    }
    this.ram[0xfb3f] = 0x07;
  }

  /**
   * MSX BIOS 60Hz INTPLY / BGPLAY driver (invoked by KEYINT &H0038 after H.TIMI):
   * Advances VCBA/B/C duration counters and pops compiled PLAY binary packets from VCTBL1..3.
   *
   * Compiled MSX1 BIOS PLAY queue packet format:
   * - 0xFF: End of music block for this voice (mute R#(8+v), clear MUSICF bit)
   * - Header byte bits:
   *   - Bit 5 (0x20): 1-byte duration follows (0 = 256 ticks); else if bit 4 (0x10): 2-byte duration (lo, hi)
   *   - Bit 7 (0x80): Envelope period (2B: lo->R#11, hi->R#12) + shape (1B: 0x80|shape -> R#13, R#(8+v)=0x10)
   *                   + big-endian 12-bit tone period (2B: hi->R#(2v+1), lo->R#(2v))
   *   - Bit 6 (0x40, bit 7=0): Volume (1B: 0x80|vol -> R#(8+v); if bit 4 set, retrigger R#13)
   *                            + big-endian 12-bit tone period (2B: hi->R#(2v+1), lo->R#(2v))
   *   - Bits 7..6 = 00 (e.g. 0x20): Rest / volume-only (1B: 0x80|vol -> R#(8+v), no tone bytes)
   */
  private stepBiosMusicQueue(): void {
    let musicf = this.ram[0xfb3f] & 0x07;
    if (musicf === 0) {
      if (this.ram[0xfb40] !== 0) {
        this.startBiosMusic();
        musicf = this.ram[0xfb3f] & 0x07;
      }
      if (musicf === 0) return;
    }

    const endVoice = (v: number, mask: number): void => {
      this.audio.setPsgRegister(8 + v, 0);
      musicf &= ~mask;
      this.ram[0xfb3f] = (this.ram[0xfb3f] & ~mask) & 0xff;
    };

    for (let v = 0; v < 3; v++) {
      const mask = 1 << v;
      if ((musicf & mask) === 0) continue;

      const vcb = 0xfb41 + v * 37;
      let dur = (this.ram[vcb] | (this.ram[vcb + 1] << 8)) - 1;
      if (dur < 0) dur = 0;
      this.ram[vcb] = dur & 0xff;
      this.ram[vcb + 1] = (dur >> 8) & 0xff;
      if (dur > 0) continue;

      // Duration reached 0: consume packet(s) until a duration > 0 or 0xFF/empty ends this voice
      let safety = 16;
      while (safety-- > 0) {
        const hdr = this.readQueueByte(v);
        if (hdr === null || hdr === 0xff || hdr === 0x00) {
          endVoice(v, mask);
          break;
        }

        // Duration: bit 5 (0x20) = 1-byte duration (0 means 256); bit 4 (0x10) = 2-byte duration
        let hasDuration = false;
        if ((hdr & 0x20) !== 0) {
          const d = this.readQueueByte(v);
          if (d === null) {
            endVoice(v, mask);
            break;
          }
          const nextDur = d === 0 ? 256 : d;
          this.ram[vcb] = nextDur & 0xff;
          this.ram[vcb + 1] = (nextDur >> 8) & 0xff;
          hasDuration = true;
        } else if ((hdr & 0x10) !== 0) {
          const dLo = this.readQueueByte(v);
          const dHi = this.readQueueByte(v);
          if (dLo === null || dHi === null) {
            endVoice(v, mask);
            break;
          }
          const nextDur = (dLo | (dHi << 8)) || 1;
          this.ram[vcb] = nextDur & 0xff;
          this.ram[vcb + 1] = (nextDur >> 8) & 0xff;
          hasDuration = true;
        }

        if ((hdr & 0x80) !== 0) {
          // Envelope period (lo, hi) + envelope shape byte + big-endian tone period (hi, lo)
          const eLo = this.readQueueByte(v);
          const eHi = this.readQueueByte(v);
          const shapeByte = this.readQueueByte(v);
          const tHi = this.readQueueByte(v);
          const tLo = this.readQueueByte(v);
          if (eLo === null || eHi === null || shapeByte === null || tHi === null || tLo === null) {
            endVoice(v, mask);
            break;
          }
          const shape = shapeByte & 0x0f;
          this.biosVoiceEnvShape[v] = shape;
          this.audio.setPsgRegister(11, eLo);
          this.audio.setPsgRegister(12, eHi);
          this.audio.setPsgRegister(13, shape);
          this.audio.setPsgRegister(8 + v, 0x10);
          this.audio.setPsgRegister(v * 2, tLo);
          this.audio.setPsgRegister(v * 2 + 1, tHi & 0x0f);
        } else if ((hdr & 0x40) !== 0) {
          // Volume byte + big-endian tone period (hi, lo)
          const volByte = this.readQueueByte(v);
          const tHi = this.readQueueByte(v);
          const tLo = this.readQueueByte(v);
          if (volByte === null || tHi === null || tLo === null) {
            endVoice(v, mask);
            break;
          }
          const vol = volByte & 0x1f;
          this.audio.setPsgRegister(v * 2, tLo);
          this.audio.setPsgRegister(v * 2 + 1, tHi & 0x0f);
          this.audio.setPsgRegister(8 + v, vol);
          if ((vol & 0x10) !== 0) {
            // Retrigger hardware envelope on each envelope-driven note (MSX BIOS INTPLY behavior)
            this.audio.setPsgRegister(13, this.biosVoiceEnvShape[v]);
          }
        } else {
          // Rest / volume-only packet (e.g. 0x20, dur, 0x80)
          const volByte = this.readQueueByte(v);
          if (volByte === null) {
            endVoice(v, mask);
            break;
          }
          this.audio.setPsgRegister(8 + v, volByte & 0x1f);
        }

        if (hasDuration) break;
      }
    }

    // If all 3 voices finished and another PLAY block is queued in PLYCNT, start it immediately
    if ((this.ram[0xfb3f] & 0x07) === 0 && this.ram[0xfb40] !== 0) {
      this.startBiosMusic();
    }
  }

  private deliverPendingVblankInterrupt(): void {
    if (!this.vblankInterruptPending) return;
    this.vblankInterruptPending = false;

    const ie0Enabled = (this.display.getVdp(1) & 0x20) !== 0;
    const ie1Enabled = (this.display.getVdp(0) & 0x10) !== 0;

    const deliverCustomIsrFrame = (entryAddr: number): void => {
      if ((this.display.getVdp(0) & 0x10) !== 0) {
        for (let hCount = 0; hCount < 4; hCount++) {
          const prevR19 = this.display.getVdp(19);
          this.runCustomIsr(entryAddr, false, true);
          if ((this.display.getVdp(0) & 0x10) === 0) break;
          const nextR19 = this.display.getVdp(19);
          if (nextR19 <= prevR19 || nextR19 >= 212) break;
        }
      }
      if ((this.display.getVdp(1) & 0x20) !== 0) {
        this.runCustomIsr(entryAddr, true, false);
      }
      if (this.activeZ80Task) {
        this.display.rearmS2Vr();
      }
    };

    // Support Z80 IM 2 custom interrupt vector or Page 0 RAM (&H0038) custom ISR
    if (this.z80.im === 2) {
      const vecTableAddr = ((this.z80.i & 0xff) << 8) | 0xff;
      const isrAddr = this.z80.read16(vecTableAddr);
      if (isrAddr !== 0x0000 && (isrAddr >= 0x4000 || (this.primarySlotReg & 0x03) !== 0)) {
        deliverCustomIsrFrame(isrAddr);
        return;
      }
    } else if ((this.primarySlotReg & 0x03) === 3) {
      const op38 = this.readMapperSegment(this.mapperRegs[0], 0x0038);
      const lo38 = this.readMapperSegment(this.mapperRegs[0], 0x0039);
      const hi38 = this.readMapperSegment(this.mapperRegs[0], 0x003a);
      const isDosDefaultStub38 =
        this.comProgramRunning && op38 === 0xc3 && lo38 === 0x38 && hi38 === 0x00;
      if (!isDosDefaultStub38 && op38 !== 0x00 && op38 !== 0xc9 && op38 !== 0xfb) {
        deliverCustomIsrFrame(0x0038);
        return;
      }
    }

    if (this.isKeyiHookInstalled()) {
      this.runKeyiHook();
    }
    if (ie0Enabled) {
      // Authentic MSX BIOS KEYINT (&H0038) reads VDP S#0 into STATFL (&HF3E7) on every VBlank
      // (clearing VDP S#0's collision latch) even when H.KEYI and H.TIMI hooks are inactive (RET).
      const spriteHit =
        this.display.consumeSpriteCollisionLatch() || this.display.checkSpriteCollision();
      this.ram[0xf3e7] = 0x80 | (spriteHit ? 0x20 : 0x00);
    }
    if (this.isTimiHookInstalled() && ie0Enabled) {
      this.runTimiHook(false);
    }
    this.stepBiosMusicQueue();
    if (this.activeZ80Task) {
      this.display.rearmS2Vr();
    }
  }

  private runCustomIsr(entryAddr: number, vblank: boolean, hblank: boolean): void {
    this.display.setVdpInterruptFlags(vblank, hblank);
    this.display.resetVdpLatch();
    const savedPrimary = this.primarySlotReg;
    const savedSec = this.secondarySlotRegs.slice();
    const savedMapper = this.mapperRegs.slice();
    const savedMegaBanks = this.megaRom ? this.megaRom.getBanks() : null;
    const savedMegaScc = this.megaRom ? this.megaRom.isSccEnabled() : false;
    const savedR15 = this.display.getVdp(15);
    const savedInterSlot = this.interSlotReturnStack.slice();
    this.interSlotReturnStack = [];
    const res = this.z80.runInterruptHook(entryAddr, 250_000);
    if (res.status === 'running') {
      this.primarySlotReg = savedPrimary;
      this.secondarySlotRegs.set(savedSec);
      this.mapperRegs.set(savedMapper);
      if (this.megaRom && savedMegaBanks) {
        this.megaRom.setBanks(savedMegaBanks, savedMegaScc);
      }
      this.display.setVdp(15, savedR15, true);
    }
    this.interSlotReturnStack = savedInterSlot;
    this.display.render();
  }

  private isKeyiHookInstalled(): boolean {
    const op = this.ram[0xfd9a];
    return op !== 0xc9 && op !== 0x00;
  }

  private runKeyiHook(): void {
    const runOnce = (vblank: boolean, hblank: boolean): void => {
      this.display.setVdpInterruptFlags(vblank, hblank);
      this.display.resetVdpLatch();
      const savedPrimary = this.primarySlotReg;
      const savedSec = this.secondarySlotRegs.slice();
      const savedMapper = this.mapperRegs.slice();
      const savedMegaBanks = this.megaRom ? this.megaRom.getBanks() : null;
      const savedMegaScc = this.megaRom ? this.megaRom.isSccEnabled() : false;
      const savedR15 = this.display.getVdp(15);
      const savedInterSlot = this.interSlotReturnStack.slice();
      this.interSlotReturnStack = [];
      const res = this.z80.runInterruptHook(0xfd9a, 250_000);
      const stuckSlot = this.primarySlotReg;
      const stuckMapper = Array.from(this.mapperRegs)
        .map((m) => (m & 0x0f).toString(16).toUpperCase())
        .join('');
      this.primarySlotReg = savedPrimary;
      this.secondarySlotRegs.set(savedSec);
      if (res.status === 'running') {
        this.mapperRegs.set(savedMapper);
        if (this.megaRom && savedMegaBanks) {
          this.megaRom.setBanks(savedMegaBanks, savedMegaScc);
        }
        this.display.setVdp(15, savedR15, true);
      }
      this.interSlotReturnStack = savedInterSlot;
      if (res.status === 'running') {
        const stuckPc = res.finalPc ?? 0xfd9a;
        const hookBytes = Array.from(this.ram.subarray(0xfd9a, 0xfd9f))
          .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
          .join(' ');
        const extra = [
          res.finalRegs,
          `&HA8=${hex8(stuckSlot)}`,
          `MAP=${stuckMapper}`,
          `HOOK=[${hookBytes}]`,
          res.finalOps ? `OP=${res.finalOps}` : '',
        ]
          .filter(Boolean)
          .join(' ');
        this.debugLog.warn('Z80', 'KEYI 割り込みフック (&HFD9A) がタイムアウトしました', {
          pc: stuckPc,
          step: res.steps,
          detail: `停止PC=${hex16(stuckPc)}${extra ? ` ${extra}` : ''}`,
          dedupeKey: `keyi-timeout|${stuckPc}`,
        });
      }
    };

    // If V9938/V9958 horizontal line interrupt (R#0 bit 4 = IE1) is enabled, deliver H-Int(s) first
    if ((this.display.getVdp(0) & 0x10) !== 0) {
      for (let hCount = 0; hCount < 4; hCount++) {
        const prevR19 = this.display.getVdp(19);
        runOnce(false, true);
        if ((this.display.getVdp(0) & 0x10) === 0) break;
        const nextR19 = this.display.getVdp(19);
        if (nextR19 <= prevR19 || nextR19 >= 212) break;
      }
    }
    // Deliver VBlank interrupt to H.KEYI only when VDP IE0 (R#1 bit 5) is enabled
    if ((this.display.getVdp(1) & 0x20) !== 0) {
      runOnce(true, false);
    }
  }

  private isTimiHookInstalled(): boolean {
    const op = this.ram[0xfd9f];
    return op !== 0xc9 && op !== 0x00;
  }

  private runTimiHook(updateStatfl = true): void {
    if (updateStatfl) {
      const spriteHit =
        this.display.consumeSpriteCollisionLatch() || this.display.checkSpriteCollision();
      this.ram[0xf3e7] = 0x80 | (spriteHit ? 0x20 : 0x00); // STATFL: VBlank + sprite collision status
    }
    this.display.resetVdpLatch();
    const savedPrimary = this.primarySlotReg;
    const savedSec = this.secondarySlotRegs.slice();
    const savedMapper = this.mapperRegs.slice();
    const savedMegaBanks = this.megaRom ? this.megaRom.getBanks() : null;
    const savedMegaScc = this.megaRom ? this.megaRom.isSccEnabled() : false;
    const savedR15 = this.display.getVdp(15);
    const savedInterSlot = this.interSlotReturnStack.slice();
    this.interSlotReturnStack = [];
    const res = this.z80.runInterruptHook(0xfd9f, 250_000);
    const stuckSlot = this.primarySlotReg;
    const stuckMapper = Array.from(this.mapperRegs)
      .map((m) => (m & 0x0f).toString(16).toUpperCase())
      .join('');
    this.primarySlotReg = savedPrimary;
    this.secondarySlotRegs.set(savedSec);
    if (res.status === 'running') {
      this.mapperRegs.set(savedMapper);
      if (this.megaRom && savedMegaBanks) {
        this.megaRom.setBanks(savedMegaBanks, savedMegaScc);
      }
      this.display.setVdp(15, savedR15, true);
    }
    this.interSlotReturnStack = savedInterSlot;
    if (res.status === 'running') {
      const stuckPc = res.finalPc ?? 0xfd9f;
      const hookBytes = Array.from(this.ram.subarray(0xfd9f, 0xfda4))
        .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
        .join(' ');
      const extra = [
        res.finalRegs,
        `&HA8=${hex8(stuckSlot)}`,
        `MAP=${stuckMapper}`,
        `HOOK=[${hookBytes}]`,
        res.finalOps ? `OP=${res.finalOps}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      this.debugLog.warn('Z80', 'TIMI 割り込みフック (&HFD9F) がタイムアウトしました', {
        pc: stuckPc,
        step: res.steps,
        detail: `停止PC=${hex16(stuckPc)}${extra ? ` ${extra}` : ''}`,
        dedupeKey: `timi-timeout|${stuckPc}`,
      });
    }
    this.display.render();
  }

  /**
   * Returns the highest exclusive RAM address that BASIC program text / VARPTR
   * mirroring may safely write to without overwriting HIMEM, STKTOP, BLOAD-loaded
   * machine-code binaries, or DEFUSR entry points.
   */
  private getProgramRamUpperBound(minFloor = 0x8003): number {
    let limit = 0xf300;
    const himem = this.ram[0xfc4a] | (this.ram[0xfc4b] << 8);
    if (himem >= minFloor && himem < limit) {
      limit = himem;
    }
    const stkTop = this.ram[0xf674] | (this.ram[0xf675] << 8);
    if (stkTop >= minFloor && stkTop < limit) {
      limit = stkTop;
    }
    for (const range of this.bloadRamRanges) {
      if (range.start >= minFloor && range.start < limit) {
        limit = range.start;
      }
    }
    for (let i = 0; i < this.defUsrAddrs.length; i++) {
      const uAddr = this.defUsrAddrs[i];
      if (uAddr >= minFloor && uAddr < limit) {
        limit = uAddr;
      }
    }
    return limit;
  }

  /**
   * Mirrors the current BASIC program into MSX RAM starting at &H8001 (TXTTAB)
   * using the standard MSX BASIC linked-line format:
   *   [0..1] next-line pointer (little-endian uint16, 0x0000 after last line)
   *   [2..3] line number (little-endian uint16)
   *   [4..]  line body bytes (MSX 8-bit character codes) + 0x00 terminator
   * Updates TXTTAB (&HF676), VARTAB (&HF6C2), ARYTAB (&HF6C4), STREND (&HF6C6).
   * Stops strictly before HIMEM, STKTOP, any BLOAD-loaded RAM binary, or DEFUSR target
   * so large chained BASIC programs (e.g. RUN "MAIN.FFF") never clobber resident Z80 code.
   */
  private syncProgramTextToRam(): void {
    const TXTTAB = 0x8001;
    const MAX_END = this.getProgramRamUpperBound(TXTTAB + 2);
    this.ram[0x8000] = 0x00;
    let addr = TXTTAB;

    for (const line of this.program) {
      // Strip leading line number and single separator space to match MSX BASIC line body
      const body = line.rawText.replace(/^\s*\d+\s?/, '');
      const bodyBytes: number[] = [];
      let startIdx = 0;
      let inString = false;
      let inComment = false;
      // On real MSX BASIC, a leading apostrophe remark (') is tokenized as 3 bytes:
      // 0x3A (':'), 0x8F (REM), 0xE6 ('''), placing the first comment data byte at TXTTAB+7 (&H8008).
      if (body.startsWith("'")) {
        bodyBytes.push(0x3a, 0x8f, 0xe6);
        startIdx = 1;
        inComment = true;
      }
      for (let i = startIdx; i < body.length; i++) {
        const ch = body[i];
        if (!inComment) {
          if (inString) {
            if (ch === '"') inString = false;
          } else if (ch === '"') {
            inString = true;
          } else if (ch === "'") {
            bodyBytes.push(0x3a, 0x8f, 0xe6);
            inComment = true;
            continue;
          } else if (
            (ch === 'R' || ch === 'r') &&
            /^REM(?![A-Za-z0-9$])/i.test(body.slice(i)) &&
            (i === startIdx || !/[A-Za-z0-9$]/.test(body[i - 1]))
          ) {
            bodyBytes.push(0x8f);
            inComment = true;
            i += 2;
            continue;
          } else if (
            (ch === 'C' || ch === 'c') &&
            /^CLEAR(?![A-Za-z$])/i.test(body.slice(i)) &&
            (i === startIdx || !/[A-Za-z0-9$]/.test(body[i - 1]))
          ) {
            bodyBytes.push(0x92);
            i += 4;
            continue;
          } else if (ch === '&' && i + 1 < body.length) {
            const prefix = body[i + 1].toUpperCase();
            if (prefix === 'H') {
              const m = body.slice(i + 2).match(/^[0-9A-Fa-f]+/);
              if (m) {
                const val = parseInt(m[0], 16) & 0xffff;
                bodyBytes.push(0x0c, val & 0xff, (val >> 8) & 0xff);
                i += 1 + m[0].length;
                continue;
              }
            } else if (prefix === 'O') {
              const m = body.slice(i + 2).match(/^[0-7]+/);
              if (m) {
                const val = parseInt(m[0], 8) & 0xffff;
                bodyBytes.push(0x0b, val & 0xff, (val >> 8) & 0xff);
                i += 1 + m[0].length;
                continue;
              }
            }
          }
        }
        const code = ch.charCodeAt(0);
        const byte = code <= 0xff ? code : toMsxCharCode(ch);
        bodyBytes.push(byte === 0 ? 0x20 : byte & 0xff);
      }
      if (addr + 4 + bodyBytes.length + 3 > MAX_END) {
        break;
      }
      const nextAddr = addr + 4 + bodyBytes.length + 1;
      this.ram[addr] = nextAddr & 0xff;
      this.ram[addr + 1] = (nextAddr >> 8) & 0xff;
      this.ram[addr + 2] = line.lineNum & 0xff;
      this.ram[addr + 3] = (line.lineNum >> 8) & 0xff;
      let p = addr + 4;
      for (let i = 0; i < bodyBytes.length; i++) {
        this.ram[p++] = bodyBytes[i];
      }
      this.ram[p] = 0x00;
      addr = nextAddr;
    }

    // End-of-program double zero link pointer
    if (addr + 1 < MAX_END) {
      this.ram[addr] = 0x00;
      this.ram[addr + 1] = 0x00;
    }
    const varTab = (addr + 2) & 0xffff;

    // MSX BASIC system work area pointers
    this.ram[0xf676] = TXTTAB & 0xff;
    this.ram[0xf677] = (TXTTAB >> 8) & 0xff;
    this.ram[0xf6c2] = varTab & 0xff;
    this.ram[0xf6c3] = (varTab >> 8) & 0xff;
    this.ram[0xf6c4] = varTab & 0xff;
    this.ram[0xf6c5] = (varTab >> 8) & 0xff;
    this.ram[0xf6c6] = varTab & 0xff;
    this.ram[0xf6c7] = (varTab >> 8) & 0xff;
  }

  private syncVdpRegsToRam(): void {
    // MSX1 VDP shadow registers: RG0SAV..RG7SAV (&HF3DF..&HF3E6)
    for (let r = 0; r <= 7; r++) {
      this.ram[0xf3df + r] = this.display.getVdp(r) & 0xff;
    }
    // MSX2 VDP shadow registers: RG8SAV..RG23SAV (&HFFE7..&HFFF6)
    for (let r = 8; r <= 23; r++) {
      this.ram[0xffe7 + (r - 8)] = this.display.getVdp(r) & 0xff;
    }
    // MSX2+ VDP shadow registers: RG25SAV..RG27SAV (&HFFFA..&HFFFC)
    for (let r = 25; r <= 27; r++) {
      this.ram[0xfffa + (r - 25)] = this.display.getVdp(r) & 0xff;
    }
  }

  private syncSingleVdpRegToRam(reg: number): void {
    const r = Math.floor(reg);
    if (r >= 0 && r <= 7) {
      this.ram[0xf3df + r] = this.display.getVdp(r) & 0xff;
    } else if (r >= 8 && r <= 23) {
      this.ram[0xffe7 + (r - 8)] = this.display.getVdp(r) & 0xff;
    } else if (r >= 25 && r <= 27) {
      this.ram[0xfffa + (r - 25)] = this.display.getVdp(r) & 0xff;
    }
  }

  private syncSystemWorkAreaToRam(): void {
    if (!this.activeZ80Task) {
      this.ram[0xf3ae] = this.display.linl40 & 0xff; // LINL40
      this.ram[0xf3af] = this.display.linl32 & 0xff; // LINL32
      this.ram[0xf3b0] = this.display.textCols & 0xff; // LINLEN
      this.ram[0xf3b1] = this.display.crtcnt & 0xff; // CRTCNT
      // MSX1/MSX2 VRAM table base addresses: TXTNAM..MLTPAT (&HF3B3..&HF3DA) = BASE(0)..BASE(19)
      //   &HF3B3 TXTNAM, &HF3B5 TXTCOL, &HF3B7 TXTCGP, &HF3B9 TXTATR, &HF3BB TXTPAT
      //   &HF3BD T32NAM, &HF3BF T32COL (&H2000), &HF3C1 T32CGP, &HF3C3 T32ATR, &HF3C5 T32PAT
      //   &HF3C7 GRPNAM, &HF3C9 GRPCOL (&H2000), &HF3CB GRPCGP, &HF3CD GRPATR, &HF3CF GRPPAT
      //   &HF3D1 MLTNAM, &HF3D3 MLTCOL, &HF3D5 MLTCGP, &HF3D7 MLTATR, &HF3D9 MLTPAT
      for (let i = 0; i < 20; i++) {
        const baseAddr = this.display.getBase(i) & 0xffff;
        this.ram[0xf3b3 + i * 2] = baseAddr & 0xff;
        this.ram[0xf3b3 + i * 2 + 1] = (baseAddr >> 8) & 0xff;
      }
      this.ram[0xf3e9] = this.display.fgColor & 0xff; // FORCLR
      this.ram[0xf3ea] = this.display.bgColor & 0xff; // BAKCLR
      this.ram[0xf3eb] = this.display.bdColor & 0xff; // BDRCLR
      this.ram[0xfcaf] = this.display.screenMode & 0xff; // SCRMOD
      this.ram[0xfaf5] = this.display.displayPage & 0xff; // DPPAGE
      this.ram[0xfaf6] = this.display.activePage & 0xff; // ACPAGE
      this.ram[0xfb02] = this.display.getLogOpCode() & 0xff; // LOGOPR
      const nambas = this.display.getPrintNameTableBase();
      this.ram[0xf922] = nambas & 0xff; // NAMBAS low
      this.ram[0xf923] = (nambas >> 8) & 0xff; // NAMBAS high
      const modeBaseIdx = Math.min(12, Math.max(0, this.display.screenMode)) * 5;
      const cgpbas = this.display.getBase(modeBaseIdx + 2) & 0xffff;
      const atrbas = this.display.getBase(modeBaseIdx + 3) & 0xffff;
      const patbas = this.display.getBase(modeBaseIdx + 4) & 0xffff;
      this.ram[0xf924] = cgpbas & 0xff; // CGPBAS low
      this.ram[0xf925] = (cgpbas >> 8) & 0xff; // CGPBAS high
      this.ram[0xf926] = patbas & 0xff; // PATBAS low
      this.ram[0xf927] = (patbas >> 8) & 0xff; // PATBAS high
      this.ram[0xf928] = atrbas & 0xff; // ATRBAS low
      this.ram[0xf929] = (atrbas >> 8) & 0xff; // ATRBAS high
      this.syncVdpRegsToRam();
    }
    // Mirror live active-low MSX keyboard matrix (OLDKEY: &HFBDA..&HFBE4, NEWKEY: &HFBE5..&HFBEF)
    for (let r = 0; r <= 10; r++) {
      this.ram[0xfbda + r] = this.ram[0xfbe5 + r];
      this.ram[0xfbe5 + r] = this.readKeyMatrixRow(r);
    }
    // Mirror keyboard buffer (KEYBUF: &HFBF0..&HFC17, GETPNT: &HF3FA, PUTPNT: &HF3F8)
    this.syncKeyBufToRam();
    this.ram[0xfc9e] = this.timeTicks & 0xff; // JIFFY low
    this.ram[0xfc9f] = (this.timeTicks >> 8) & 0xff; // JIFFY high
    for (let i = 0; i < 10; i++) {
      const a = this.defUsrAddrs[i];
      this.ram[0xf39a + i * 2] = a & 0xff;
      this.ram[0xf39a + i * 2 + 1] = (a >> 8) & 0xff;
    }
  }

  private syncKeyBufToRam(): void {
    const qLen = Math.min(39, this.inkeyQueue.length);
    for (let i = 0; i < qLen; i++) {
      this.ram[0xfbf0 + i] = toMsxCharCode(this.inkeyQueue[i]) & 0xff;
    }
    const putPtr = 0xfbf0 + qLen;
    this.ram[0xf3f8] = putPtr & 0xff;
    this.ram[0xf3f9] = (putPtr >> 8) & 0xff;
    this.ram[0xf3fa] = 0xf0;
    this.ram[0xf3fb] = 0xfb;
  }

  private execPoke(rest: string): void {
    const args = this.splitTopLevelArgs(rest);
    if (args.length < 2) {
      throw new BasicRuntimeError('Missing operand', 'POKE はアドレスと値が必要です');
    }
    const addr = Math.floor(this.evalNum(args[0])) & 0xffff;
    const val = Math.floor(this.evalNum(args[1])) & 0xff;
    // MSX Main ROM occupies 0x0000..0x3FFF; ignore writes to ROM area
    if (addr < 0x4000) return;
    this.ram[addr] = val;

    // Mirror MSX system work area writes
    if (addr === 0xf3fa || addr === 0xf3fb || addr === 0xf3f8 || addr === 0xf3f9) {
      // Classic MSX BASIC KILBUF idioms: POKE &HF3FA, PEEK(&HF3F8) or POKE &HF3F8, PEEK(&HF3FA)
      const livePutPtr = 0xfbf0 + Math.min(39, this.inkeyQueue.length);
      const getPtr =
        addr === 0xf3fa || addr === 0xf3fb
          ? this.ram[0xf3fa] | (this.ram[0xf3fb] << 8)
          : 0xfbf0;
      const putPtr =
        addr === 0xf3f8 || addr === 0xf3f9
          ? this.ram[0xf3f8] | (this.ram[0xf3f9] << 8)
          : livePutPtr;
      if (
        getPtr === putPtr ||
        ((addr === 0xf3fa || addr === 0xf3f8) && (getPtr & 0xff) === (putPtr & 0xff))
      ) {
        this.inkeyQueue = [];
      }
    } else if (addr === 0xfc9e) {
      this.timeTicks = (this.timeTicks & 0xff00) | (val & 0xff);
    } else if (addr === 0xfc9f) {
      this.timeTicks = (this.timeTicks & 0x00ff) | ((val & 0xff) << 8);
    } else if (addr === 0xf3b1) {
      this.display.setCrtcnt(val);
    } else if (addr === 0xf3e9) {
      this.display.setColor(val, undefined, undefined);
    } else if (addr === 0xf3ea) {
      this.display.setColor(undefined, val, undefined);
    } else if (addr === 0xf3eb) {
      this.display.setColor(undefined, undefined, val);
    } else if (addr >= 0xf3b3 && addr <= 0xf3da) {
      const idx = (addr - 0xf3b3) >> 1;
      const baseAddr = this.ram[0xf3b3 + idx * 2] | (this.ram[0xf3b3 + idx * 2 + 1] << 8);
      this.display.setBase(idx, baseAddr);
    } else if (addr === 0xf922 || addr === 0xf923) {
      const nambas = this.ram[0xf922] | (this.ram[0xf923] << 8);
      this.display.setPrintNameTableBase(nambas);
    } else if (addr === 0xfb02) {
      this.display.setLogOpCode(val);
    } else if (addr >= 0xf39a && addr <= 0xf3ad) {
      const idx = (addr - 0xf39a) >> 1;
      this.defUsrAddrs[idx] = this.ram[0xf39a + idx * 2] | (this.ram[0xf39a + idx * 2 + 1] << 8);
    } else {
      const varEntry = this.varPtrReverseMap.get(addr);
      if (varEntry && varEntry.kind !== 'str') {
        const baseAddr = this.varPtrMap.get(varEntry.key);
        if (baseAddr !== undefined) {
          const raw16 = this.ram[baseAddr] | (this.ram[(baseAddr + 1) & 0xffff] << 8);
          const signed16 = raw16 >= 0x8000 ? raw16 - 0x10000 : raw16;
          if (varEntry.arrayName !== undefined && varEntry.arrayFlat !== undefined) {
            const arr = this.arrays.get(varEntry.arrayName);
            if (arr && varEntry.arrayFlat >= 0 && varEntry.arrayFlat < arr.data.length) {
              arr.data[varEntry.arrayFlat] = signed16;
            }
          } else {
            this.vars.set(varEntry.key, signed16);
          }
        }
      }
    }
  }

  private execOut(rest: string): void {
    const args = this.splitTopLevelArgs(rest);
    if (args.length < 2) {
      throw new BasicRuntimeError('Missing operand', 'OUT はポート番号と値が必要です');
    }
    const port = Math.floor(this.evalNum(args[0])) & 0xff;
    const val = Math.floor(this.evalNum(args[1])) & 0xff;
    this.writeIoPort(port, val);
  }

  private execDefUsr(rest: string): void {
    // Supports: DEFUSR = &HC000, DEFUSR0 = &HC000 .. DEFUSR9 = &HC900
    const m = rest.trim().match(/^(\d)?\s*=\s*(.+)$/);
    if (!m) {
      throw new BasicRuntimeError('Syntax error', 'DEFUSR は DEFUSR[0-9] = アドレス の形式で指定します');
    }
    const idx = m[1] !== undefined ? parseInt(m[1], 10) : 0;
    if (idx < 0 || idx > 9) {
      throw new BasicRuntimeError('Illegal function call', 'DEFUSR の番号は 0〜9 です', 5);
    }
    const addr = Math.floor(this.evalNum(m[2])) & 0xffff;
    this.defUsrAddrs[idx] = addr;
    this.ram[0xf39a + idx * 2] = addr & 0xff;
    this.ram[0xf39a + idx * 2 + 1] = (addr >> 8) & 0xff;
    this.debugLog.info('USR', `DEFUSR${idx} = ${hex16(addr)}`, {
      pc: addr,
      dedupeKey: `defusr|${idx}|${addr}`,
    });
  }

  private readUsrStringDescriptor(descAddr: number): string {
    const base = descAddr & 0xffff;
    const strLen = this.ram[base];
    const strPtr = this.ram[(base + 1) & 0xffff] | (this.ram[(base + 2) & 0xffff] << 8);
    let out = '';
    for (let i = 0; i < strLen; i++) {
      out += String.fromCharCode(this.ram[(strPtr + i) & 0xffff]);
    }
    return out;
  }

  private execUsr(
    idx: number,
    argVal: BasicVal,
    strArgLoc?: UsrStringArgLoc
  ): BasicVal {
    const ordinal = this.currentStmtUsrOrdinal++;
    const completedIdx = this.completedUsrResults.findIndex(
      (r) =>
        r.line === this.pcLine &&
        r.stmt === this.pcStmt &&
        r.ordinal === ordinal &&
        r.idx === idx
    );
    if (completedIdx >= 0) {
      const val = this.completedUsrResults[completedIdx].value;
      this.completedUsrResults.splice(completedIdx, 1);
      return val;
    }

    const addr = this.defUsrAddrs[idx] ?? 0;
    if (addr === 0) {
      this.debugLog.warn('USR', `USR${idx} 呼出: エントリアドレス未設定 (0)`, {
        dedupeKey: `usr-unset|${idx}`,
      });
      return 0;
    }
    const isMainRomBios = addr < 0x4000 && (this.primarySlotReg & 0x03) === 0;
    // Guard against jumping into uninitialized zeroed RAM (e.g. when BLOAD file was missing),
    // while allowing MSX Main ROM BIOS entry points (< &H4000) such as DISSCR (&H0041),
    // ENASCR (&H0044), INIFNK (&H003E), INITXT (&H006C), INIGRP (&H0072), SETGRP (&H007E), KILBUF (&H0156).
    if (
      !isMainRomBios &&
      this.ram[addr] === 0 &&
      this.ram[(addr + 1) & 0xffff] === 0 &&
      this.ram[(addr + 2) & 0xffff] === 0 &&
      this.ram[(addr + 3) & 0xffff] === 0
    ) {
      this.debugLog.warn('USR', `USR${idx} (${hex16(addr)}) 呼出スキップ: マシン語コード未読込`, {
        pc: addr,
        dedupeKey: `usr-empty|${idx}|${addr}`,
      });
      return 0;
    }
    const isStringArg = typeof argVal === 'string';
    const valType = isStringArg ? 3 : 2;
    let argNum = isStringArg ? 0 : argVal;
    let formattedArg: string;
    let origArgStr: string | undefined;
    if (isStringArg) {
      const strBufAddr = 0xf200;
      const descAddr = 0xf1f8;
      const maxLen = Math.min(255, argVal.length);
      let normalizedOrig = '';
      for (let i = 0; i < maxLen; i++) {
        const b = toMsxCharCode(argVal[i]) & 0xff;
        this.ram[(strBufAddr + i) & 0xffff] = b;
        normalizedOrig += String.fromCharCode(b);
      }
      origArgStr = normalizedOrig;
      this.ram[(strBufAddr + maxLen) & 0xffff] = 0;
      this.ram[descAddr] = maxLen & 0xff;
      this.ram[descAddr + 1] = strBufAddr & 0xff;
      this.ram[descAddr + 2] = (strBufAddr >> 8) & 0xff;
      argNum = descAddr;
      const sanitized = argVal
        .slice(0, 48)
        .replace(/[\x00-\x1f\x7f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
      formattedArg = `"${sanitized}${argVal.length > 48 ? '…' : ''}"`;
    } else {
      formattedArg = String(Math.trunc(argNum));
    }
    const biosName = isMainRomBios ? MSX_BIOS_NAMES[addr] : undefined;
    this.debugLog.info(
      'USR',
      `USR${idx}(${formattedArg}) 呼出 -> ${hex16(addr)}${biosName ? ` (${biosName})` : ''}`,
      {
        pc: addr,
        dedupeKey: `usr-call|${idx}|${addr}|${valType}`,
      }
    );
    return this.runZ80Routine(
      addr,
      argNum,
      `USR${idx}`,
      'usr',
      idx,
      valType,
      ordinal,
      isStringArg ? strArgLoc : undefined,
      origArgStr
    );
  }

  private getZ80FrameStepBudget(): number {
    if (this.msx1SpeedMode) {
      return Z80_MSX1_STEPS_PER_FRAME;
    }
    return this.cpuMode > 0 ? Z80_STEPS_PER_FRAME * 2.5 : Z80_STEPS_PER_FRAME;
  }

  private finalizeZ80Task(
    addr: number,
    arg16: number,
    callerLabel: string,
    totalSteps: number,
    halted: boolean,
    strArgLoc?: UsrStringArgLoc,
    origArgStr?: string
  ): BasicVal {
    const postSlotReg = this.primarySlotReg & 0xff;
    const postBanks = this.megaRom ? this.megaRom.getBanks() : null;
    const wantShortExitDiag =
      !this.pendingRomPostBoot && totalSteps > 0 && totalSteps <= 256;
    const preResetTrace =
      (this.pendingRomPostBoot && !this.pendingRomPostBoot.initReturned) || wantShortExitDiag
        ? this.z80
            .getRecentTrace(wantShortExitDiag ? 24 : 5)
            .map(
              (t) =>
                `${hex16(t.pc)}[${t.bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}]`
            )
            .join(' -> ')
        : '';
    let shortEntryBytes = '';
    if (wantShortExitDiag && totalSteps <= 64) {
      const bytes: string[] = [];
      for (let i = 0; i < 32; i++) {
        bytes.push(this.z80.read8((addr + i) & 0xffff).toString(16).toUpperCase().padStart(2, '0'));
      }
      shortEntryBytes = ` | CODE=${bytes.join(' ')}`;
    }
    this.flushVramWriteSummary();
    this.flushBdosConsoleLog();
    if (this.bdosCallStats.size > 0) {
      const entries = Array.from(this.bdosCallStats.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([fn, cnt]) => `${hex8(fn)}(${cnt})`)
        .join(', ');
      this.debugLog.info('BIOS', `BDOS 呼出統計: ${entries}`, {
        dedupeKey: `bdos-stats|${callerLabel}|${totalSteps}`,
      });
      this.bdosCallStats.clear();
    }
    this.comProgramRunning = false;
    this.interSlotReturnStack = [];
    this.hCmdActive = false;
    this.waitingForBlockingKey = false;
    if (this.pendingTsrInstall) {
      const tsr = this.pendingTsrInstall;
      this.pendingTsrInstall = null;
      this.finalizePendingTsrInstall(tsr);
    }
    // Ensure Page 3/2 map back to Slot 3 RAM and Page 1/0 map back to Slot 0 Main/BASIC ROM when control returns to BASIC
    this.primarySlotReg = 0xf0;

    // If a string lvalue was passed to USR(s$) and the Z80 routine mutated the input
    // descriptor (&HF1F8) or its buffer (&HF200) in-place, sync it back just like real MSX BASIC.
    if (strArgLoc && origArgStr !== undefined) {
      const inPlaceStr = this.readUsrStringDescriptor(0xf1f8);
      if (inPlaceStr !== origArgStr) {
        this.writeLValue(strArgLoc, inPlaceStr);
      }
    }

    const valTyp = this.ram[0xf663];
    let retVal: BasicVal;
    let retSuffix = '';
    if (valTyp === 3) {
      // Standard MSX BASIC string USR return: DAC+2 (&HF7F8..&HF7F9) points to a 3-byte descriptor [len, ptrLo, ptrHi]
      const descAddr = this.ram[0xf7f8] | (this.ram[0xf7f9] << 8);
      const strLen = this.ram[descAddr & 0xffff];
      const strPtr =
        this.ram[(descAddr + 1) & 0xffff] | (this.ram[(descAddr + 2) & 0xffff] << 8);
      retVal = this.readUsrStringDescriptor(descAddr);
      retSuffix = ` STR(len=${strLen}, ptr=${hex16(strPtr)})`;
    } else {
      // Standard MSX BASIC integer USR return: 16-bit signed integer stored in DAC+2 (&HF7F8..&HF7F9)
      const dacAfter = this.ram[0xf7f8] | (this.ram[0xf7f9] << 8);
      retVal = dacAfter >= 0x8000 ? dacAfter - 0x10000 : dacAfter;
    }

    let romDiagSuffix = '';
    if (this.pendingRomPostBoot && !this.pendingRomPostBoot.initReturned) {
      this.pendingRomPostBoot.initReturned = true;
      this.pendingRomPostBoot.postInitSlotReg = postSlotReg;
      const hookSummary = this.describeInstalledRomHooks();
      const bankSummary = postBanks ? ` BANKS=[${postBanks.join(',')}]` : '';
      const himemNow = this.ram[0xfc4a] | (this.ram[0xfc4b] << 8);
      romDiagSuffix = ` | &HA8=${hex8(postSlotReg)}${bankSummary} DE=${hex16(this.z80.de)} BC=${hex16(this.z80.bc)} SP=${hex16(this.z80.sp)} HIMEM=${hex16(himemNow)} HOOKS=${hookSummary}${preResetTrace ? ` | trace: ${preResetTrace}` : ''}`;
    } else if (this.pendingRomPostBoot) {
      const hookSummary = this.describeInstalledRomHooks();
      const himemNow = this.ram[0xfc4a] | (this.ram[0xfc4b] << 8);
      const stktopNow = this.ram[0xf674] | (this.ram[0xf675] << 8);
      romDiagSuffix = ` | SP=${hex16(this.z80.sp)} HIMEM=${hex16(himemNow)} STKTOP=${hex16(stktopNow)} HOOKS=${hookSummary}`;
    } else if (wantShortExitDiag) {
      const p1Head = Array.from(this.page1Ram.subarray(0, 4))
        .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
        .join(' ');
      const p1At10 = Array.from(this.page1Ram.subarray(0x10, 0x14))
        .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
        .join(' ');
      const mapStr = `${this.mapperRegs[0]},${this.mapperRegs[1]},${this.mapperRegs[2]},${this.mapperRegs[3]}`;
      const usr0Now = this.ram[0xf39a] | (this.ram[0xf39b] << 8);
      const enasltSuffix =
        this.recentEnasltLog.length > 0 ? ` ENASLT=[${this.recentEnasltLog.join('; ')}]` : '';
      romDiagSuffix = ` | &HA8=${hex8(postSlotReg)} MAP=[${mapStr}] DE=${hex16(this.z80.de)} BC=${hex16(this.z80.bc)} SP=${hex16(this.z80.sp)} F=${hex8(this.z80.f)} RAMAD1=${hex8(this.ram[0xf342])} EXPTBL=${hex8(this.ram[0xfcc1])} USR0=${hex16(usr0Now)}${enasltSuffix} P1[00:${p1Head} 10:${p1At10}]${preResetTrace ? ` | trace: ${preResetTrace}` : ''}${shortEntryBytes}`;
    }

    if (halted) {
      this.debugLog.warn('Z80', `${callerLabel} (${hex16(addr)}) HALT 命令で終了 (${totalSteps} steps)`, {
        pc: this.z80.pc,
        step: totalSteps,
        detail: `HL=${hex16(this.z80.hl)} A=${hex8(this.z80.a)}${retSuffix}${romDiagSuffix}`,
        dedupeKey: `z80-halt|${addr}|${this.z80.pc}`,
      });
    } else {
      this.debugLog.info('Z80', `${callerLabel} (${hex16(addr)}) 終了 (${totalSteps} steps)`, {
        pc: addr & 0xffff,
        step: totalSteps,
        detail: `戻り値 HL=${hex16(this.z80.hl)} A=${hex8(this.z80.a)}${retSuffix}${romDiagSuffix}`,
        dedupeKey: `z80-ret|${callerLabel}|${addr}`,
      });
    }

    this.display.render();
    return retVal;
  }

  private runZ80Routine(
    addr: number,
    argNum: number,
    callerLabel = 'Z80',
    mode: 'usr' | 'stmt' | 'asm' = 'stmt',
    usrIdx?: number,
    valType = 2,
    usrOrdinal = 0,
    strArgLoc?: UsrStringArgLoc,
    origArgStr?: string,
    regOverrides?: {
      a?: number;
      f?: number;
      hl?: number;
      de?: number;
      bc?: number;
      pushExtraReturnAddr?: number;
    }
  ): BasicVal {
    this.interSlotReturnStack = [];
    this.recentEnasltLog = [];
    this.syncSystemWorkAreaToRam();
    const arg16 = Math.trunc(argNum) & 0xffff;

    // Standard MSX BASIC USR convention:
    //   VALTYP (&HF663) = 2 (integer) or 3 (string)
    //   DAC    (&HF7F6..&HF7FD):
    //     VALTYP = 2: DAC+2 (&HF7F8..&HF7F9) = 16-bit integer argument, DE = &HF7F8
    //     VALTYP = 3: DAC+2 (&HF7F8..&HF7F9) = address of 3-byte string descriptor, DE = descriptor address
    //   A = VALTYP, F = result of CP 3, HL = &HF7F6 (DAC base address)
    this.ram[0xf663] = valType & 0xff;
    this.ram[0xf7f6] = 0;
    this.ram[0xf7f7] = 0;
    this.ram[0xf7f8] = arg16 & 0xff;
    this.ram[0xf7f9] = (arg16 >> 8) & 0xff;

    this.z80.a = regOverrides?.a !== undefined ? regOverrides.a & 0xff : valType & 0xff;
    this.z80.f =
      regOverrides?.f !== undefined
        ? regOverrides.f & 0xff
        : valType === 2
          ? FLAG_C | FLAG_S | FLAG_PV
          : valType === 3
            ? FLAG_Z | FLAG_PV
            : 0;
    this.z80.bc = regOverrides?.bc !== undefined ? regOverrides.bc & 0xffff : 0;
    this.z80.de =
      regOverrides?.de !== undefined ? regOverrides.de & 0xffff : valType === 3 ? arg16 : 0xf7f8;
    this.z80.hl = regOverrides?.hl !== undefined ? regOverrides.hl & 0xffff : 0xf7f6;

    // Place Z80 stack safely below USR string buffer (&HF1F8..&HF2FF) and Disk-BASIC work area
    // using STKTOP (&HF674) when valid and <= &HF180. For MSX-DOS .COM programs, start at TPA top (&HF100).
    const start16 = addr & 0xffff;
    const stkTop = this.ram[0xf674] | (this.ram[0xf675] << 8);
    const initialSp = this.comProgramRunning
      ? 0xf100
      : stkTop >= 0x8400 && stkTop <= 0xf180 && (stkTop < start16 || stkTop > start16 + 0x0200)
        ? stkTop
        : 0xf180;

    const budget = this.getZ80FrameStepBudget();
    this.z80.beginSubroutine(start16, initialSp);
    if (regOverrides?.pushExtraReturnAddr !== undefined) {
      this.z80.push16(regOverrides.pushExtraReturnAddr & 0xffff);
    }
    this.z80RasterSliceStartStep = this.z80.stepCount;
    this.z80RasterSliceBudget = budget;
    this.z80RasterSliceActive = true;
    this.display.beginRasterFrame();
    this.audio.beginZ80PcmFrame(budget);
    this.z80InStepSlice = true;
    let slice: ReturnType<Z80Cpu['stepSlice']>;
    try {
      slice = this.z80.stepSlice(budget);
    } finally {
      this.z80InStepSlice = false;
    }
    this.syncZ80RasterScanline();
    this.z80RasterSliceActive = false;
    this.display.endRasterFrame();
    this.audio.endZ80PcmFrame(slice.steps);

    if (slice.status === 'returned' || slice.status === 'halted') {
      return this.finalizeZ80Task(
        start16,
        arg16,
        callerLabel,
        slice.steps,
        slice.status === 'halted',
        strArgLoc,
        origArgStr
      );
    }

    // Long-running Z80 loop or EI+HALT VSync wait: yield to 60Hz frame loop
    // so keyboard/gamepad input, JIFFY/VBlank, and canvas rendering stay responsive.
    this.activeZ80Task = {
      addr: start16,
      arg16,
      callerLabel,
      totalSteps: slice.steps,
      frames: 1,
      loggedStall: false,
      mode,
      usrLine: mode === 'usr' ? this.pcLine : undefined,
      usrStmt: mode === 'usr' ? this.pcStmt : undefined,
      usrIdx,
      usrOrdinal: mode === 'usr' ? usrOrdinal : undefined,
      strArgLoc,
      origArgStr,
    };
    this.display.render();

    if (mode !== 'asm') {
      throw Z80_YIELD_SIGNAL;
    }
    return 0;
  }

  private syncZ80RasterScanline(): void {
    if (!this.z80RasterSliceActive || this.z80RasterSliceBudget <= 0) return;
    const elapsed = Math.max(0, this.z80.stepCount - this.z80RasterSliceStartStep);
    const scanline = Math.min(261, Math.floor((elapsed * 262) / this.z80RasterSliceBudget));
    this.display.updateRasterScanline(scanline);
  }

  private stepActiveZ80Task(): void {
    const task = this.activeZ80Task;
    if (!task) return;

    const budget = this.getZ80FrameStepBudget();
    this.z80RasterSliceStartStep = this.z80.stepCount;
    this.z80RasterSliceBudget = budget;
    this.z80RasterSliceActive = true;
    this.display.beginRasterFrame();
    this.audio.beginZ80PcmFrame(budget);
    this.z80InStepSlice = true;
    let slice: ReturnType<Z80Cpu['stepSlice']>;
    try {
      slice = this.z80.stepSlice(budget);
    } finally {
      this.z80InStepSlice = false;
    }
    this.syncZ80RasterScanline();
    this.z80RasterSliceActive = false;
    this.display.endRasterFrame();
    this.audio.endZ80PcmFrame(slice.steps);
    task.totalSteps += slice.steps;
    task.frames++;

    if (slice.status === 'returned' || slice.status === 'halted') {
      this.activeZ80Task = null;
      const retVal = this.finalizeZ80Task(
        task.addr,
        task.arg16,
        task.callerLabel,
        task.totalSteps,
        slice.status === 'halted',
        task.strArgLoc,
        task.origArgStr
      );
      if (this.status !== 'RUNNING') return;

      if (task.mode === 'asm') {
        this.display.printLine('Ok');
        this.display.render();
        this.status = 'READY';
        this.callbacks.onStatusChange('READY', null);
      } else if (task.mode === 'stmt') {
        if (this.pendingNewsttRunRam && this.runPendingNewsttRunRam()) {
          return;
        }
        if (this.pendingNewsttCommand && this.runPendingNewsttCommand()) {
          return;
        }
        if (this.pendingRomPostBoot) {
          const startedNext = this.continueRomPostBoot(false);
          if (startedNext) {
            return;
          }
        }
        this.advancePc();
        this.callbacks.onStatusChange('RUNNING', this.program[this.pcLine]?.lineNum ?? null);
      } else if (task.mode === 'usr' && task.usrLine !== undefined && task.usrStmt !== undefined) {
        this.completedUsrResults.push({
          line: task.usrLine,
          stmt: task.usrStmt,
          ordinal: task.usrOrdinal ?? 0,
          idx: task.usrIdx ?? 0,
          value: retVal,
        });
        this.callbacks.onStatusChange('RUNNING', this.program[this.pcLine]?.lineNum ?? null);
      }
      return;
    }

    // Non-intrusive diagnostic snapshot if a Z80 routine runs > 3s without returning,
    // plus one follow-up snapshot 3s after switching to a new display page (e.g. SETPAG DP=1).
    const curDp = this.display.displayPage;
    if (task.loggedStall && task.lastSnapDp !== undefined && curDp !== task.lastSnapDp) {
      if (task.dpChangedAtFrame === undefined) {
        task.dpChangedAtFrame = task.frames;
      }
    }
    const shouldLogInitial = !task.loggedStall && task.frames >= 180;
    const shouldLogPostPageSwitch =
      task.loggedStall &&
      task.dpChangedAtFrame !== undefined &&
      task.frames - task.dpChangedAtFrame >= 180;
    if (shouldLogInitial || shouldLogPostPageSwitch) {
      task.loggedStall = true;
      task.lastSnapDp = curDp;
      task.dpChangedAtFrame = undefined;
      const pc = this.z80.pc & 0xffff;
      const op0 = this.z80.read8(pc).toString(16).toUpperCase().padStart(2, '0');
      const op1 = this.z80.read8((pc + 1) & 0xffff).toString(16).toUpperCase().padStart(2, '0');
      const op2 = this.z80.read8((pc + 2) & 0xffff).toString(16).toUpperCase().padStart(2, '0');
      const satBase = this.display.getSpriteAttrBase();
      const satHex = Array.from({ length: 32 }, (_, i) =>
        this.display.vpeek128(satBase + i).toString(16).toUpperCase().padStart(2, '0')
      ).join(' ');
      const codeStart = (pc - 16) & 0xffff;
      const codeHex = Array.from({ length: 48 }, (_, i) =>
        this.z80.read8((codeStart + i) & 0xffff).toString(16).toUpperCase().padStart(2, '0')
      ).join('');
      const sp = this.z80.sp & 0xffff;
      const stkWords = Array.from({ length: 4 }, (_, i) => {
        const a = (sp + i * 2) & 0xffff;
        const w = this.z80.read8(a) | (this.z80.read8((a + 1) & 0xffff) << 8);
        return hex16(w);
      }).join(' ');
      const cloc = (this.ram[0xf92a] | (this.ram[0xf92b] << 8)) & 0xffff;
      const cmask = this.ram[0xf92c] & 0xff;
      const clocVram = this.display.vpeek(this.getActiveVramBankBit(cloc) | cloc);
      const palParts: string[] = [];
      for (let i = 0; i < 16; i++) {
        const pe = this.display.getPaletteEntry(i);
        palParts.push(`${i.toString(16).toUpperCase()}:(${pe.r7},${pe.g7},${pe.b7})`);
      }
      const pntSample =
        this.display.screenMode <= 4
          ? ` PNT[192D]=${Array.from({ length: 6 }, (_, i) =>
              this.display.vpeek128(0x192d + i).toString(16).toUpperCase().padStart(2, '0')
            ).join(' ')} CT[2DF0]=${this.display.vpeek128(0x2df0).toString(16).toUpperCase().padStart(2, '0')}/${this.display.vpeek128(0x2e00).toString(16).toUpperCase().padStart(2, '0')}`
          : '';
      const [p0Nz, p1Nz, p2Nz, p3Nz] = this.display.getVramPageNonZeroCounts();
      const jiffy = this.ram[0xfc9e] | (this.ram[0xfc9f] << 8);
      const traceStr = this.z80
        .getRecentTrace(6)
        .map((t) => `${hex16(t.pc)}:${t.bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join('')}`)
        .join(' ');
      const vdpSummary =
        `SCR=${this.display.screenMode} EXT=${this.display.isVramExtendedColor() ? 1 : 0} ` +
        `DP=${curDp} AP=${this.display.activePage} ACPAGE=${this.ram[0xfaf6]} ` +
        `VRAM_NZ=[P0:${p0Nz} P1:${p1Nz} P2:${p2Nz} P3:${p3Nz}] ` +
        `R0=${hex8(this.display.getVdp(0))} R1=${hex8(this.display.getVdp(1))} R2=${hex8(this.display.getVdp(2))} ` +
        `R3=${hex8(this.display.getVdp(3))} R4=${hex8(this.display.getVdp(4))} R5=${hex8(this.display.getVdp(5))} ` +
        `R6=${hex8(this.display.getVdp(6))} R7=${hex8(this.display.getVdp(7))} R8=${hex8(this.display.getVdp(8))} ` +
        `R10=${hex8(this.display.getVdp(10))} R14=${hex8(this.display.getVdp(14))} R15=${hex8(this.display.getVdp(15))} ` +
        `R23=${hex8(this.display.getVdp(23))} R25=${hex8(this.display.getVdp(25))} ` +
        `PAL=[${palParts.join(' ')}]${pntSample} ` +
        `KEYI=${this.isKeyiHookInstalled() ? hex8(this.ram[0xfd9a]) : 'OFF'} ` +
        `TIMI=${this.isTimiHookInstalled() ? hex8(this.ram[0xfd9f]) : 'OFF'} ` +
        `STATFL=${hex8(this.ram[0xf3e7])} JIFFY=${hex16(jiffy)} ` +
        `CLOC=${hex16(cloc)}(${hex8(clocVram)}) CMASK=${hex8(cmask)} ` +
        `SAT[${hex16(satBase)}]=[${satHex}]`;
      const phaseLabel = shouldLogPostPageSwitch
        ? `DP=${curDp} 切替後3秒経過`
        : '3秒経過';
      this.debugLog.info(
        'Z80',
        `${task.callerLabel} 実行継続中 (${phaseLabel} / ${task.totalSteps} steps)`,
        {
          pc,
          step: task.totalSteps,
          detail: `SP=${hex16(sp)} STK=[${stkWords}] A=${hex8(this.z80.a)} HL=${hex16(this.z80.hl)} DE=${hex16(this.z80.de)} BC=${hex16(this.z80.bc)} IX=${hex16(this.z80.ix)} IY=${hex16(this.z80.iy)} &HA8=${hex8(this.primarySlotReg)} IFF1=${this.z80.iff1 ? 1 : 0}${this.waitingForBlockingKey ? ' WAITKEY=1' : ''} OP=${op0} ${op1} ${op2} CODE[${hex16(codeStart)}]=${codeHex} TRACE=[${traceStr}] | ${vdpSummary}`,
          dedupeKey: `z80-running-snap|${task.addr}|dp${curDp}`,
        }
      );
    }

    // Render updated VRAM/sprites at 60Hz while the Z80 loop runs
    this.display.render();
    this.callbacks.onStatusChange('RUNNING', this.program[this.pcLine]?.lineNum ?? null);
  }

  private readRtcRegister(c: number): number {
    const block = (c >> 4) & 0x03;
    const reg = c & 0x0f;
    if (block === 0) {
      const now = new Date();
      switch (reg) {
        case 0: return now.getSeconds() % 10;
        case 1: return Math.floor(now.getSeconds() / 10);
        case 2: return now.getMinutes() % 10;
        case 3: return Math.floor(now.getMinutes() / 10);
        case 4: return now.getHours() % 10;
        case 5: return Math.floor(now.getHours() / 10);
        case 6: return now.getDay();
        case 7: return now.getDate() % 10;
        case 8: return Math.floor(now.getDate() / 10);
        case 9: return (now.getMonth() + 1) % 10;
        case 10: return Math.floor((now.getMonth() + 1) / 10);
        case 11: return Math.max(0, now.getFullYear() - 1980) % 10;
        case 12: return Math.floor(Math.max(0, now.getFullYear() - 1980) / 10) % 10;
        default: return 0;
      }
    }
    if (block === 1 && reg === 10) {
      // 24-hour mode bit defaults to 1 if uninitialized
      return (this.rtcRegs[(block << 4) | reg] || 1) & 0x0f;
    }
    return this.rtcRegs[(block << 4) | reg] & 0x0f;
  }

  private writeRtcRegister(c: number, val: number): void {
    const block = (c >> 4) & 0x03;
    const reg = c & 0x0f;
    if (block >= 1 && reg <= 12) {
      this.rtcRegs[(block << 4) | reg] = val & 0x0f;
    }
  }

  private getActiveVramBankBit(vramAddr16?: number): number {
    const acpage = this.ram[0xfaf6] & 0x03;
    if (this.display.screenMode >= 7) {
      return (acpage & 0x01) << 16;
    }
    if (this.display.screenMode >= 5) {
      // MSX2 SCREEN 5/6:
      // Sprite/palette tables (&H7400..&H7FFF) reside in Page 0 (A15=0); never OR bit 15
      // when ACPAGE=1/3 so NWRVRM/NRDVRM/NSTWRT/NSETRD to SAT (&H7600) or SPT (&H7800)
      // while ACPAGE=1 still target &H07600/&H07800 instead of &H0F600/&H0F800.
      if (vramAddr16 !== undefined) {
        const a16 = vramAddr16 & 0xffff;
        if (a16 >= 0x7400 && a16 < 0x8000) {
          return ((acpage >> 1) & 0x01) << 16;
        }
      }
      // For bitmap addresses (&H0000..&H73FF), ORing (acpage << 15) supports both
      // page-relative HL (&H0000..&H73FF with ACPAGE 0..3) and 64KB-window HL (&H8000..&HFFFF).
      return (acpage & 0x03) << 15;
    }
    return 0;
  }

  private resolveBasicVramAddr(addr: number): number {
    const n = Math.floor(addr);
    if (n > 0xffff) {
      return n & 0x1ffff;
    }
    const page = this.display.activePage & 0x03;
    const base =
      this.display.screenMode >= 7
        ? (page & 0x01) << 16
        : this.display.screenMode >= 5
          ? (page & 0x03) << 15
          : 0;
    return (base | (n & 0xffff)) & 0x1ffff;
  }

  private describeInstalledRomHooks(): string {
    const knownHookNames: Record<number, string> = {
      0xfd9a: 'H.KEYI',
      0xfd9f: 'H.TIMI',
      0xfda4: 'H.CHPU',
      0xfda9: 'H.DSPC',
      0xfdae: 'H.ERAC',
      0xfdb3: 'H.DSPF',
      0xfdb8: 'H.ERAF',
      0xfdbd: 'H.TOTE',
      0xfdc2: 'H.CHGE',
      0xfdc7: 'H.INIP',
      0xfdcc: 'H.KEYC',
      0xfdd1: 'H.KYEA',
      0xfdd6: 'H.NMI',
      0xfddb: 'H.PINL',
      0xfde0: 'H.QINL',
      0xfde5: 'H.INLI',
      0xfdea: 'H.ONGO',
      0xfdef: 'H.DSKO',
      0xfdf4: 'H.SETS',
      0xfdf9: 'H.NAME',
      0xfdfe: 'H.KILL',
      0xfe03: 'H.IPL',
      0xfe08: 'H.COPY',
      0xfe0d: 'H.CMD',
      0xfe12: 'H.DSKF',
      0xfe17: 'H.DSKI',
      0xfe1c: 'H.ATTR',
      0xfe21: 'H.LSET',
      0xfe26: 'H.RSET',
      0xfe2b: 'H.FIEL',
      0xfe30: 'H.MKI$',
      0xfe35: 'H.MKS$',
      0xfe3a: 'H.MKD$',
      0xfe3f: 'H.CVI',
      0xfe44: 'H.CVS',
      0xfe49: 'H.CVD',
      0xfe4e: 'H.GETP',
      0xfe53: 'H.SETF',
      0xfe58: 'H.NOFO',
      0xfe5d: 'H.NULO',
      0xfe62: 'H.NTFL',
      0xfe67: 'H.MERG',
      0xfe6c: 'H.SAVE',
      0xfe71: 'H.BINS',
      0xfe76: 'H.BINL',
      0xfe7b: 'H.FILE',
      0xfe80: 'H.DGET',
      0xfe85: 'H.FILO',
      0xfe8a: 'H.INDS',
      0xfe8f: 'H.RSLF',
      0xfe94: 'H.SAVD',
      0xfe99: 'H.LOC',
      0xfe9e: 'H.LOF',
      0xfea3: 'H.EOF',
      0xfea8: 'H.FPOS',
      0xfead: 'H.BAKU',
      0xfeb2: 'H.PARD',
      0xfeb7: 'H.NODE',
      0xfebc: 'H.POSD',
      0xfec1: 'H.DEVN',
      0xfec6: 'H.GEND',
      0xfecb: 'H.RUNC',
      0xfed0: 'H.CLEA',
      0xfed5: 'H.LOPD',
      0xfeda: 'H.STKE',
      0xfedf: 'H.ISFL',
      0xfee4: 'H.OUTD',
      0xfee9: 'H.CRDO',
      0xfeee: 'H.DSKC',
      0xfef3: 'H.DOGR',
      0xfef8: 'H.PRGE',
      0xfefd: 'H.ERRP',
      0xff02: 'H.ERRF',
      0xff07: 'H.READ',
      0xff0c: 'H.MAIN',
      0xff11: 'H.DIRD',
      0xff16: 'H.FINI',
      0xff1b: 'H.FINE',
      0xff20: 'H.CRUN',
      0xff25: 'H.CRUS',
      0xff2a: 'H.ISRE',
      0xff2f: 'H.NTFN',
      0xff34: 'H.NOTR',
      0xff39: 'H.SNGF',
      0xff3e: 'H.NEWS',
      0xff43: 'H.GONE',
      0xff48: 'H.CHRG',
      0xff4d: 'H.RETU',
      0xff52: 'H.PRTF',
      0xff57: 'H.COMP',
      0xff5c: 'H.FINP',
      0xff61: 'H.TRMN',
      0xff66: 'H.FRME',
      0xff6b: 'H.NTPL',
      0xff70: 'H.EVAL',
      0xff75: 'H.OKNO',
      0xff7a: 'H.FING',
      0xff7f: 'H.ISMI',
      0xff84: 'H.WIDT',
      0xff89: 'H.LIST',
      0xff8e: 'H.BUFL',
      0xff93: 'H.FRQI',
      0xff98: 'H.SCNE',
      0xff9d: 'H.FRET',
      0xffa2: 'H.PTRG',
      0xffa7: 'H.PHYD',
      0xffac: 'H.FORM',
      0xffb1: 'H.ERRO',
      0xffb6: 'H.LPTO',
      0xffbb: 'H.LPTS',
      0xffc0: 'H.SCRE',
      0xffc5: 'H.PLAY',
      0xffca: 'H.EXTBIO',
    };
    const active: string[] = [];
    for (let addr = 0xfd9a; addr <= 0xffca; addr += 5) {
      const op = this.ram[addr];
      if (op !== 0xc9 && op !== 0x00) {
        const name = knownHookNames[addr] ?? hex16(addr);
        const bytes = Array.from(this.ram.subarray(addr, addr + 5))
          .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
          .join(' ');
        active.push(`${name}=[${bytes}]`);
      }
    }
    return active.length > 0 ? active.join(', ') : 'none';
  }

  private clearStandaloneRomStubRam(): void {
    const isStandaloneStub =
      this.program.length <= 1 ||
      (this.pcLine === this.program.length - 1 &&
        this.program
          .slice(0, this.pcLine)
          .every((l) => /^\s*(?:REM\b|')/i.test(l.rawText)));
    if (!isStandaloneStub) return;

    const prevVarTab = (this.ram[0xf6c2] | (this.ram[0xf6c3] << 8)) & 0xffff;
    const clearEnd =
      prevVarTab > 0x8003 && prevVarTab <= 0x9000 ? prevVarTab : 0x8200;
    this.ram.fill(0x00, 0x8000, clearEnd);
    this.ram[0xf676] = 0x01;
    this.ram[0xf677] = 0x80;
    this.ram[0xf6c2] = 0x03;
    this.ram[0xf6c3] = 0x80;
    this.ram[0xf6c4] = 0x03;
    this.ram[0xf6c5] = 0x80;
    this.ram[0xf6c6] = 0x03;
    this.ram[0xf6c7] = 0x80;
  }

  private prepareRomPostBoot(
    romLabel: string,
    romName: string,
    headerBase: number,
    romSlotReg: number
  ): { statementAddr: number; deviceAddr: number; textAddr: number } {
    // Disarm MSX BIOS hooks (&HFD9A..&HFFC9) while preserving EXTBIO (&HFFCA) and reset cold-boot Disk/Slot tables
    // (MASTERS &HF348, DRVTBL &HFB21..&HFB28, SLTWRK &HFD09..&HFD88) so Disk-ROMs / MegaROMs
    // observe an authentic MSX cold-boot state and installed hooks are cleanly detected.
    this.ram.fill(0xc9, 0xfd9a, 0xffca);
    this.ram[0xf348] = 0x00; // MASTERS: clear pre-installed Disk-ROM slot before cartridge INIT
    this.ram.fill(0x00, 0xfb21, 0xfb29); // DRVTBL: 0 drives registered prior to INIT
    this.ram.fill(0x00, 0xfd09, 0xfd89); // SLTWRK: clean 2-byte per-slot work area table
    let statementAddr = 0;
    let deviceAddr = 0;
    let textAddr = 0;
    if (
      headerBase >= 0 &&
      this.readCartRomByte(headerBase) === 0x41 &&
      this.readCartRomByte(headerBase + 1) === 0x42
    ) {
      const initAddr =
        this.readCartRomByte(headerBase + 2) | (this.readCartRomByte(headerBase + 3) << 8);
      // Only interpret bytes +4..+9 as MSX STMT/DEV/TEXT vectors when INIT does not overlap them
      const overlapsHeaderVectors = initAddr >= headerBase + 4 && initAddr < headerBase + 10;
      if (!overlapsHeaderVectors) {
        statementAddr =
          this.readCartRomByte(headerBase + 4) | (this.readCartRomByte(headerBase + 5) << 8);
        deviceAddr =
          this.readCartRomByte(headerBase + 6) | (this.readCartRomByte(headerBase + 7) << 8);
        textAddr =
          this.readCartRomByte(headerBase + 8) | (this.readCartRomByte(headerBase + 9) << 8);
      }
      // Populate SLTATR (&HFCC9..&HFD08) for Slot 2 (primary=2, sub=0, page=1 or 2)
      const page = (headerBase >> 14) & 0x03;
      const sltatrIdx = 2 * 16 + page;
      let attr = 0;
      if (textAddr !== 0) attr |= 0x80;
      if (deviceAddr !== 0) attr |= 0x40;
      if (statementAddr !== 0) attr |= 0x20;
      this.ram[0xfcc9 + sltatrIdx] = attr;
    }

    this.cartRomStmtAddr = statementAddr;
    this.cartRomDevAddr = deviceAddr;
    this.cartRomSlotReg = romSlotReg;

    const preInitTxttab = (this.ram[0xf676] | (this.ram[0xf677] << 8)) & 0xffff;
    const preInitRamSnapshot = new Uint8Array(64);
    for (let i = 0; i < preInitRamSnapshot.length; i++) {
      preInitRamSnapshot[i] = this.ram[(preInitTxttab + i) & 0xffff];
    }

    this.pendingRomPostBoot = {
      romLabel,
      romName,
      headerBase,
      statementAddr,
      deviceAddr,
      textAddr,
      romSlotReg,
      postInitSlotReg: romSlotReg,
      preInitTxttab,
      preInitRamSnapshot,
      initReturned: false,
      pendingHooks: [
        { name: 'H.RUNC', addr: 0xfecb },
        { name: 'H.CLEA', addr: 0xfed0 },
        { name: 'H.STKE', addr: 0xfeda },
        { name: 'H.LOPD', addr: 0xfed5 },
        { name: 'H.MAIN', addr: 0xff0c },
        { name: 'H.DIRD', addr: 0xff11 },
        { name: 'H.OKNO', addr: 0xff75 },
        { name: 'H.PINL', addr: 0xfddb },
        { name: 'H.INLI', addr: 0xfde5 },
      ],
    };
    return { statementAddr, deviceAddr, textAddr };
  }

  private runRomBasicText(textAddr: number, romLabel: string): boolean {
    if (textAddr < 0x4010 || textAddr >= 0xc000) return false;
    if (!this.isCartRomAddr(textAddr)) return false;
    // Standard MSX ROM BASIC TEXT starts with a 0x00 byte followed by linked tokenized lines
    // ending with 0x00 0x00. detokenizeMsxBasic expects a leading 0xFF marker.
    const upperBound = this.megaRom ? 0xc000 : Math.min(0xc000, this.cartRomEndAddr + 1);
    const maxLen = Math.min(0x8000, Math.max(0, upperBound - textAddr) + 4);
    const buf = new Uint8Array(maxLen);
    buf[0] = 0xff;
    let len = 1;
    let addr = textAddr + (this.readCartRomByte(textAddr) === 0x00 ? 1 : 0);
    const linePtrMap = new Map<number, number>();
    const readRom = (a: number): number => this.readCartRomByte(a);
    while (len + 4 < maxLen && addr + 2 < upperBound) {
      const lineStart = addr;
      const nextLo = readRom(addr);
      const nextHi = readRom(addr + 1);
      addr += 2;
      const nextPtr = nextLo | (nextHi << 8);
      if (nextPtr === 0x0000) {
        buf[len++] = 0x00;
        buf[len++] = 0x00;
        break;
      }
      if (addr + 2 >= upperBound) break;
      const lineLo = readRom(addr++);
      const lineHi = readRom(addr++);
      if (nextPtr === 0xffff && lineLo === 0xff && lineHi === 0xff) {
        buf[len++] = 0x00;
        buf[len++] = 0x00;
        break;
      }
      buf[len++] = nextLo;
      buf[len++] = nextHi;
      buf[len++] = lineLo;
      buf[len++] = lineHi;
      linePtrMap.set(lineStart, lineLo | (lineHi << 8));

      const copied = copyTokenizedBasicLineBody(readRom, addr, upperBound, buf, len, maxLen);
      len += copied.bytesWritten;
      addr = copied.nextAddr;
      if (!copied.terminated && len < maxLen) {
        buf[len++] = 0x00;
      }
      if (nextPtr > lineStart && nextPtr <= lineStart + 512 && nextPtr < upperBound) {
        addr = nextPtr;
      }
    }
    const source = detokenizeMsxBasic(buf.subarray(0, len), { linePtrMap });
    if (!source.trim()) return false;

    const fixResult = autoFixBasicProgram(source);
    const parsed = this.parseProgram(fixResult.code);
    if (parsed.lines.length === 0) return false;

    this.display.setInternationalCharset(this.detectInternationalCharset(source));
    this.program = parsed.lines;
    this.dataPool = parsed.dataPool;
    this.lineIndexMap.clear();
    this.program.forEach((l, idx) => this.lineIndexMap.set(l.lineNum, idx));
    this.syncProgramTextToRam();
    this.pcLine = 0;
    this.pcStmt = 0;
    this.debugLog.info(
      'BLOAD',
      `${romLabel} ROM内BASICテキスト (${hex16(textAddr)}) を起動 (${this.program.length}行)`
    );
    return true;
  }

  private applyBasicClear(stringSpace: number, highMem: number | null): void {
    this.vars.clear();
    this.arrays.clear();
    this.varPtrMap.clear();
    this.varPtrReverseMap.clear();
    this.nextVarPtrAddr = 0x8800;
    this.forStack = [];
    this.gosubStack = [];
    this.dataPtr = 0;
    if (highMem !== null) {
      // Self-modifying loaders (e.g. DM-SYSTEM2) patch `CLEAR 200,&H0` in RAM to restore HIMEM;
      // treat 0 as restoring default HIMEM (&HF380).
      const effectiveHimem = highMem === 0 ? 0xf380 : highMem;
      if (effectiveHimem >= 0x8000 && effectiveHimem <= 0xf380) {
        this.ram[0xfc4a] = effectiveHimem & 0xff;
        this.ram[0xfc4b] = (effectiveHimem >> 8) & 0xff;
        this.ram[0xf672] = effectiveHimem & 0xff;
        this.ram[0xf673] = (effectiveHimem >> 8) & 0xff;
        this.ram[0xf69b] = effectiveHimem & 0xff;
        this.ram[0xf69c] = (effectiveHimem >> 8) & 0xff;
        const stkTop = Math.max(0x8000, effectiveHimem - Math.min(stringSpace, 0x2000)) & 0xffff;
        this.ram[0xf674] = stkTop & 0xff;
        this.ram[0xf675] = (stkTop >> 8) & 0xff;
      }
    }
    // Reset ARYTAB (&HF6C4) and STREND (&HF6C6) to VARTAB (&HF6C2), preserving TXTTAB program RAM
    const varTabLo = this.ram[0xf6c2];
    const varTabHi = this.ram[0xf6c3];
    this.ram[0xf6c4] = varTabLo;
    this.ram[0xf6c5] = varTabHi;
    this.ram[0xf6c6] = varTabLo;
    this.ram[0xf6c7] = varTabHi;
  }

  private runBasicProgramFromTxttab(
    startLine: number | null,
    reason: string,
    opts?: { preferCartRom?: boolean; guardRomSelfBloadName?: string }
  ): boolean {
    const txttab = (this.ram[0xf676] | (this.ram[0xf677] << 8)) & 0xffff;
    let useCartRom = false;
    if (txttab >= 0x4000 && txttab < 0x8000) {
      if (!this.isCartRomAddr(txttab)) return false;
      useCartRom = true;
    } else if (txttab >= 0x8000) {
      const canReadCartRom =
        txttab < 0xc000 &&
        this.isCartRomAddr(txttab) &&
        (this.readCartRomByte(txttab) | (this.readCartRomByte((txttab + 1) & 0xffff) << 8)) !== 0;
      const ramNext = this.ram[txttab] | (this.ram[(txttab + 1) & 0xffff] << 8);
      if (opts?.preferCartRom && canReadCartRom) {
        useCartRom = true;
      } else if (ramNext === 0 && canReadCartRom) {
        useCartRom = true;
      }
    } else {
      return false;
    }

    const readByte = (addr: number): number =>
      useCartRom ? this.readCartRomByte(addr & 0xffff) : this.ram[addr & 0xffff];

    const firstNext = readByte(txttab) | (readByte((txttab + 1) & 0xffff) << 8);
    if (firstNext === 0x0000) {
      const preview = Array.from({ length: 8 }, (_, i) =>
        readByte((txttab + i) & 0xffff)
          .toString(16)
          .toUpperCase()
          .padStart(2, '0')
      ).join(' ');
      this.debugLog.info(
        'BASIC',
        `${reason}: TXTTAB (${hex16(txttab)}) に有効なBASICプログラムが見つかりません`,
        { detail: `bytes=[${preview}]` }
      );
      return false;
    }

    const upperBound = useCartRom ? 0xc000 : 0xf400;
    const maxLen = Math.min(0x8000, Math.max(0, upperBound - txttab) + 4);
    const buf = new Uint8Array(maxLen);
    buf[0] = 0xff;
    let len = 1;
    let addr = txttab;
    let lineGuard = 0;
    const linePtrMap = new Map<number, number>();

    while (len + 4 < maxLen && addr + 2 < upperBound && lineGuard < 4096) {
      lineGuard++;
      const lineStart = addr;
      const nextLo = readByte(addr);
      const nextHi = readByte(addr + 1);
      buf[len++] = nextLo;
      buf[len++] = nextHi;
      addr += 2;
      const nextPtr = nextLo | (nextHi << 8);
      if (nextPtr === 0x0000) break;
      if (addr + 2 >= upperBound) break;
      const lineLo = readByte(addr++);
      const lineHi = readByte(addr++);
      buf[len++] = lineLo;
      buf[len++] = lineHi;
      linePtrMap.set(lineStart, lineLo | (lineHi << 8));

      const copied = copyTokenizedBasicLineBody(readByte, addr, upperBound, buf, len, maxLen);
      len += copied.bytesWritten;
      addr = copied.nextAddr;
      if (!copied.terminated && len < maxLen) {
        buf[len++] = 0x00;
      }
      if (nextPtr > lineStart && nextPtr <= lineStart + 512 && nextPtr < upperBound) {
        addr = nextPtr;
      }
    }

    const source = detokenizeMsxBasic(buf.subarray(0, len), { linePtrMap });
    if (!source.trim()) return false;

    const fixResult = autoFixBasicProgram(source);
    const parsed = this.parseProgram(fixResult.code);
    if (parsed.lines.length === 0) return false;

    if (opts?.guardRomSelfBloadName) {
      const escapedRomName = opts.guardRomSelfBloadName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const selfBloadRe = new RegExp(`^\\s*\\d*\\s*BLOAD\\s*"[^"]*${escapedRomName}"\\s*,\\s*R\\b`, 'i');
      const nonCommentLines = parsed.lines.filter(
        (l) => !/^\s*\d*\s*(?:REM\b|')/i.test(l.rawText) && l.rawText.trim().length > 0
      );
      if (nonCommentLines.length > 0 && nonCommentLines.every((l) => selfBloadRe.test(l.rawText))) {
        this.debugLog.info(
          'BASIC',
          `${reason}: TXTTAB (${hex16(txttab)}) が同一ROMの BLOAD ローダ自身のため再起動をスキップ`
        );
        return false;
      }
    }

    this.program = parsed.lines;
    this.dataPool = parsed.dataPool;
    this.lineIndexMap.clear();
    this.program.forEach((l, idx) => this.lineIndexMap.set(l.lineNum, idx));
    this.audio.resetMmlState();
    this.resetRuntimeState(true);
    if (!useCartRom) {
      this.primarySlotReg = 0xf0;
    }
    this.ensureRomDiskMounted();
    this.isDirectNewsttProgram = false;
    if (startLine !== null && this.lineIndexMap.has(startLine)) {
      this.jumpToLine(startLine);
    } else {
      this.pcLine = 0;
      this.pcStmt = 0;
    }
    const firstPreview = parsed.lines[0]?.rawText.slice(0, 60) ?? '';
    this.debugLog.info(
      'BASIC',
      `${reason}: TXTTAB (${hex16(txttab)}${useCartRom ? ' ROM' : ''}) のBASICプログラムを起動 (${this.program.length}行)`,
      { detail: `先頭行: ${firstPreview}` }
    );
    return true;
  }

  private runPendingNewsttRunRam(): boolean {
    const req = this.pendingNewsttRunRam;
    this.pendingNewsttRunRam = null;
    if (!req) return false;
    this.pendingRomPostBoot = null;
    return this.runBasicProgramFromTxttab(req.startLine, 'NEWSTT RUN');
  }

  private runPendingNewsttCommand(): boolean {
    const cmd = this.pendingNewsttCommand;
    this.pendingNewsttCommand = null;
    if (!cmd || !cmd.trim()) return false;
    this.pendingRomPostBoot = null;
    const fixResult = autoFixBasicProgram(`10 ${cmd.trim()}`);
    const parsed = this.parseProgram(fixResult.code);
    if (parsed.lines.length === 0) return false;
    this.program = parsed.lines;
    this.dataPool = parsed.dataPool;
    this.lineIndexMap.clear();
    this.program.forEach((l, idx) => this.lineIndexMap.set(l.lineNum, idx));
    // Direct-mode NEWSTT commands execute from KBUF/BUF and must not overwrite TXTTAB RAM
    this.isDirectNewsttProgram = true;
    this.pcLine = 0;
    this.pcStmt = 0;
    this.debugLog.info('BASIC', `NEWSTT (&H4601) からのコマンドを実行: ${cmd.trim()}`);
    return true;
  }

  /**
   * Synchronizes BASIC memory boundaries (MEMSIZ &HF672, FRETOP &HF69B, STKTOP &HF674)
   * with HIMEM (&HFC4A) after cartridge INIT / H.RUNC lowers HIMEM, mirroring MSX-BASIC
   * cold-boot setup so subsequent hooks (H.RUNC / H.CLEA / H.STKE) receive a valid stack
   * strictly below HIMEM rather than colliding with newly allocated Disk-ROM buffers.
   */
  private syncBasicMemoryBoundsFromHimem(): void {
    const himem = (this.ram[0xfc4a] | (this.ram[0xfc4b] << 8)) & 0xffff;
    if (himem < 0x8400 || himem > 0xf380) return;

    const memsiz = (this.ram[0xf672] | (this.ram[0xf673] << 8)) & 0xffff;
    if (memsiz > himem || memsiz < 0x8000) {
      this.ram[0xf672] = himem & 0xff;
      this.ram[0xf673] = (himem >> 8) & 0xff;
    }

    const fretop = (this.ram[0xf69b] | (this.ram[0xf69c] << 8)) & 0xffff;
    if (fretop > himem || fretop < 0x8000) {
      this.ram[0xf69b] = himem & 0xff;
      this.ram[0xf69c] = (himem >> 8) & 0xff;
    }

    // MSX Disk-ROM H.RUNC allocates FILTAB (default MAXFIL=1 -> 2 x 265B = &H0212 bytes)
    // immediately below HIMEM while shifting STKTOP/SP down by the same HIMEM delta.
    // Keep STKTOP at least &H0380 bytes below HIMEM (covering FILTAB + 200B string space +
    // call-stack margin) so FCB initialization never collides with active return addresses.
    const stkTop = (this.ram[0xf674] | (this.ram[0xf675] << 8)) & 0xffff;
    if (stkTop > himem - 0x0300 || stkTop < 0x8400) {
      const nextStkTop = Math.max(0x8400, himem - 0x0380) & 0xffff;
      this.ram[0xf674] = nextStkTop & 0xff;
      this.ram[0xf675] = (nextStkTop >> 8) & 0xff;
    }
  }

  /**
   * Executes the authentic MSX BIOS post-INIT boot chain after a cartridge ROM's
   * INIT routine returns via RET: invokes any installed startup hooks (H.RUNC,
   * H.CLEA, H.STKE, H.LOPD, H.MAIN, H.DIRD, H.OKNO, H.PINL, H.INLI), then falls
   * back to embedded ROM-disk AUTOEXEC.BAS, TXTTAB RAM BASIC, or ROM TEXT BASIC if present.
   * Returns true if a hook yielded/took over or a BASIC program was started.
   */
  private continueRomPostBoot(allowYieldThrow: boolean): boolean {
    const info = this.pendingRomPostBoot;
    if (!info) return false;

    while (info.pendingHooks.length > 0) {
      const hook = info.pendingHooks.shift()!;
      const op = this.ram[hook.addr];
      if (op === 0xc9 || op === 0x00) continue;

      this.syncBasicMemoryBoundsFromHimem();

      const hookBytes = Array.from(this.ram.subarray(hook.addr, hook.addr + 5))
        .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
        .join(' ');
      // Standard MSX BIOS invokes startup hooks with Page 0/1 = Slot 0, Page 2/3 = Slot 3 RAM.
      // If a cartridge wrote a direct JP/CALL into Page 1 (0x4000..0x7FFF) or Page 2 ROM without RST 30h,
      // keep the corresponding cartridge page mapped to Slot 2.
      let hookSlotReg = 0xf0;
      if (op === 0xc3 || op === 0xcd) {
        const target = this.ram[hook.addr + 1] | (this.ram[hook.addr + 2] << 8);
        if (target >= 0x4000 && target < 0x8000) {
          hookSlotReg = 0xf8;
        } else if (
          target >= 0x8000 &&
          target < 0xc000 &&
          this.isCartRomAddr(target) &&
          this.ram[target] === 0x00
        ) {
          hookSlotReg = 0xe8;
        }
      }
      this.primarySlotReg = hookSlotReg;
      const himemNow = (this.ram[0xfc4a] | (this.ram[0xfc4b] << 8)) & 0xffff;
      const stktopNow = (this.ram[0xf674] | (this.ram[0xf675] << 8)) & 0xffff;
      this.debugLog.info(
        'Z80',
        `${info.romLabel} INIT 復帰後に ${hook.name} (${hex16(hook.addr)}) を実行`,
        {
          pc: hook.addr,
          detail: `HOOK=[${hookBytes}] / &HA8=${hex8(hookSlotReg)} / HIMEM=${hex16(himemNow)} STKTOP=${hex16(stktopNow)}`,
        }
      );

      try {
        this.runZ80Routine(hook.addr, 0, `${info.romLabel} ${hook.name}`, 'stmt');
      } catch (err) {
        if (err === Z80_YIELD_SIGNAL) {
          if (allowYieldThrow) {
            throw err;
          }
          return true;
        }
        this.pendingRomPostBoot = null;
        throw err;
      }

      if (this.pendingNewsttRunRam && this.runPendingNewsttRunRam()) {
        return true;
      }
      if (this.pendingNewsttCommand && this.runPendingNewsttCommand()) {
        return true;
      }
    }

    this.pendingRomPostBoot = null;
    this.ensureRomDiskMounted();
    if (this.getRomDiskFile('AUTOEXEC.BAS')) {
      this.debugLog.info(
        'DISK',
        `${info.romLabel} 内蔵ディスクの AUTOEXEC.BAS を自動起動`
      );
      if (this.loadChainedBasicProgram('AUTOEXEC.BAS', true, { cmdLabel: 'AUTOEXEC' })) {
        return true;
      }
    }
    const txttab = (this.ram[0xf676] | (this.ram[0xf677] << 8)) & 0xffff;
    const txttabMoved = txttab !== info.preInitTxttab;
    let ramChangedAtTxttab = txttabMoved;
    if (!ramChangedAtTxttab) {
      for (let i = 0; i < info.preInitRamSnapshot.length; i++) {
        if (this.ram[(txttab + i) & 0xffff] !== info.preInitRamSnapshot[i]) {
          ramChangedAtTxttab = true;
          break;
        }
      }
    }
    const ramNext =
      txttab >= 0x8000 && txttab < 0xf000
        ? this.ram[txttab] | (this.ram[(txttab + 1) & 0xffff] << 8)
        : 0;
    const hasNewRamBasic = ramChangedAtTxttab && ramNext !== 0;
    const romNext =
      txttab >= 0x4000 && txttab < 0xc000 && this.isCartRomAddr(txttab)
        ? this.readCartRomByte(txttab) | (this.readCartRomByte((txttab + 1) & 0xffff) << 8)
        : 0;
    // Only consider ROM-resident BASIC at TXTTAB when the ROM itself moved TXTTAB (e.g. &H8011)
    // or placed TXTTAB in Page 1 (&H4000..&H7FFF), so plain machine-code ROMs that leave TXTTAB
    // at &H8001 never have random ROM code mistaken for BASIC text.
    const hasRomBasic = romNext !== 0 && (txttabMoved || txttab < 0x8000);
    const page2WasCartRom = ((info.postInitSlotReg >> 4) & 0x03) === 2;
    const preferCartRom =
      hasRomBasic && (txttab < 0x8000 || !hasNewRamBasic || (txttabMoved && page2WasCartRom));
    if (
      (hasNewRamBasic || hasRomBasic) &&
      this.runBasicProgramFromTxttab(null, `${info.romLabel} post-boot`, {
        preferCartRom,
        guardRomSelfBloadName: info.romName,
      })
    ) {
      return true;
    }
    if (info.textAddr >= 0x4010 && info.textAddr < 0xc000) {
      return this.runRomBasicText(info.textAddr, info.romLabel);
    }
    if (info.statementAddr >= 0x4010 && info.statementAddr < 0xc000) {
      this.debugLog.info(
        'BLOAD',
        `${info.romLabel} INIT 完了 (拡張 CALL STMT=${hex16(info.statementAddr)}${info.deviceAddr ? ` / DEV=${hex16(info.deviceAddr)}` : ''} を登録済 — BASIC から CALL 命令で呼出可能)`
      );
    }
    return false;
  }

  private execBload(rest: string): boolean {
    const args = this.splitTopLevelArgs(rest);
    if (args.length < 1 || !args[0].trim()) {
      throw new BasicRuntimeError('Missing operand', 'BLOAD にはファイル名が必要です');
    }

    const rawFilename = String(this.evalExpr(args[0]));
    const normalizedName = normalizeBinFilename(rawFilename);
    let autoRun = false;
    let loadToVram = false;
    let offset = 0;
    let hasOffset = false;

    for (let i = 1; i < args.length; i++) {
      const part = args[i].trim();
      if (!part) continue;
      const upper = part.toUpperCase();
      if (upper === 'R') {
        autoRun = true;
      } else if (upper === 'S') {
        loadToVram = true;
      } else {
        offset = Math.floor(this.evalNum(part));
        hasOffset = true;
      }
    }

    let comCmdArgs = '';
    let binFile = this.getBinFile(rawFilename);
    if (!binFile) {
      const trimmedRaw = rawFilename.trim();
      const spIdx = trimmedRaw.search(/\s/);
      if (spIdx > 0) {
        const candidateFile = this.getBinFile(trimmedRaw.slice(0, spIdx));
        if (candidateFile?.isCom || candidateFile?.isTsr) {
          binFile = candidateFile;
          comCmdArgs = trimmedRaw.slice(spIdx + 1).trim();
        }
      }
    }
    if (!binFile) {
      binFile = this.assembledBinary?.binFile;
    }
    if (!binFile && /^CAS:/i.test(rawFilename.trim()) && !normalizedName) {
      binFile = this.listBinFiles().find((f) => f.fileKind === 'bin');
    }
    if (!binFile) {
      const isBuiltinBinl =
        this.ram[0xfe76] === 0xf7 &&
        this.ram[0xfe77] === 0x02 &&
        this.ram[0xfe78] === 0x60 &&
        this.ram[0xfe79] === 0x40;
      if (!isBuiltinBinl && this.ram[0xfe76] !== 0xc9 && this.ram[0xfe76] !== 0x00) {
        const argParts: string[] = [`"${rawFilename}"`];
        if (loadToVram) argParts.push('S');
        if (autoRun) argParts.push('R');
        if (hasOffset) argParts.push(String(offset & 0xffff));
        const bufStr = argParts.join(',');
        const bufAddr = 0xf55e;
        const maxLen = Math.min(250, bufStr.length);
        for (let i = 0; i < maxLen; i++) {
          this.ram[bufAddr + i] = bufStr.charCodeAt(i) & 0xff;
        }
        this.ram[bufAddr + maxLen] = 0x00;
        const savedSlotReg = this.primarySlotReg;
        this.primarySlotReg = 0xf0;
        this.debugLog.info('BLOAD', `H.BINL (&HFE76) へ BLOAD ${bufStr} を転送`, {
          pc: 0xfe76,
          detail: `HL=${hex16(bufAddr)}`,
        });
        this.runZ80Routine(0xfe76, 0, 'H.BINL (BLOAD)', 'stmt', undefined, 2, 0, undefined, undefined, {
          hl: bufAddr,
          a: this.ram[bufAddr],
          f: this.ram[bufAddr] === 0 ? FLAG_Z : 0,
        });
        this.primarySlotReg = savedSlotReg;
        if (this.pendingNewsttRunRam && this.runPendingNewsttRunRam()) {
          return true;
        }
        if (this.pendingNewsttCommand && this.runPendingNewsttCommand()) {
          return true;
        }
        return false;
      }
      const displayName = normalizedName || rawFilename;
      this.debugLog.error('BLOAD', `BLOAD "${displayName}" 失敗: 仮想ディスクにファイルが見つかりません`);
      if (this.display.screenMode < 2) {
        this.display.printLine(`File not found: ${displayName}`);
        this.display.printLine('「仮想ディスク」から .BIN を読み込んでください');
        this.display.render();
      }
      this.callbacks.onBinFileMissing?.(displayName);
      if (this.onErrorLine > 0 && !this.inErrorHandler) {
        throw new BasicRuntimeError(
          `File not found (${displayName})`,
          `仮想ディスクに「${displayName}」が見つかりません`,
          53
        );
      }
      return false;
    }

    if (loadToVram) {
      const pageBase = this.display.getActiveVramPageBase();
      const vramMask = this.display.getVramAddressMask();
      const headerStart = binFile.hasMsxHeader ? binFile.startAddr : 0;
      const normOffset = offset < 0 ? (offset & 0xffff) : offset;
      const is64kPageMode = this.display.screenMode >= 7;
      const baseVram = is64kPageMode
        ? (pageBase + ((headerStart + normOffset) & 0xffff)) & vramMask
        : (pageBase + headerStart + normOffset) & vramMask;
      for (let i = 0; i < binFile.payloadLength; i++) {
        const dstAddr = is64kPageMode
          ? (pageBase + ((headerStart + normOffset + i) & 0xffff)) & vramMask
          : (baseVram + i) & vramMask;
        this.display.vpoke(dstAddr, binFile.bytes[binFile.payloadOffset + i]);
      }
      const addrLabel =
        baseVram > 0xffff
          ? `&H${baseVram.toString(16).toUpperCase().padStart(5, '0')}`
          : hex16(baseVram);
      this.debugLog.info(
        'BLOAD',
        `BLOAD "${binFile.name}",S -> VRAM ${addrLabel} (${binFile.payloadLength}B)`
      );
      this.display.render();
      return false;
    }

    if (binFile.isRom) {
      if (binFile.isMegaRom) {
        const detection = detectMegaRomMapper(binFile.bytes);
        const mapperType = binFile.megaRomMapper ?? detection.mapper;
        const mapper = new MegaRomMapper(binFile.bytes, mapperType);
        const sizeKb = Math.round(binFile.bytes.length / 1024);
        const hdrLabel =
          binFile.romHeaderOffset === 0
            ? 'AB@0000'
            : binFile.romHeaderOffset === 0x4000
              ? 'AB@4000'
              : 'なし';

        this.megaRom = mapper;
        this.clearRomDiskMount();
        this.cartRom = null;
        this.cartRomStartAddr = 0x4000;
        this.cartRomEndAddr = 0xbfff;
        this.cartRomName = binFile.name;
        this.comProgramRunning = false;

        const execAddr = hasOffset
          ? (binFile.execAddr + offset) & 0xffff
          : binFile.execAddr & 0xffff;
        const headerBase =
          binFile.romHeaderOffset === 0 ? 0x4000 : binFile.romHeaderOffset === 0x4000 ? 0x8000 : -1;
        // Authentic MSX BIOS cartridge boot:
        // - Page 3 (&HC000..&HFFFF): Slot 3 (Main RAM / Stack / System Work Area)
        // - Page 2 (&H8000..&HBFFF): Slot 3 (RAM) when booting a Page-1 header (AB@0000, INIT < &H8000),
        //   or Slot 2 (MegaROM) when the header/INIT itself is in Page 2 (AB@4000 or INIT >= &H8000).
        //   MegaROMs that map ROM into Page 2 call ENASLT(&H0024) / OUT (&HA8) themselves during INIT;
        //   MegaROMs that copy/decompress code into Page 2 RAM (e.g. 56KB ASCII8 ROMs using 6000h/6800h)
        //   rely on Page 2 being writable RAM on entry.
        // - Page 1 (&H4000..&H7FFF): Slot 2 (MegaROM)
        // - Page 0 (&H0000..&H3FFF): Slot 0 (Main BIOS ROM)
        const p2Slot = headerBase === 0x8000 || (execAddr >= 0x8000 && execAddr < 0xc000) ? 2 : 3;
        const romSlotReg = ((3 << 6) | (p2Slot << 4) | (2 << 2) | 0) & 0xff;
        const romLabel = `MegaROM "${binFile.name}" (${mapper.label})`;
        if (autoRun) {
          this.clearStandaloneRomStubRam();
        }
        const hdrVecs = autoRun
          ? this.prepareRomPostBoot(romLabel, binFile.name, headerBase, romSlotReg)
          : { statementAddr: 0, deviceAddr: 0, textAddr: 0 };
        const extraVecs: string[] = [];
        if (hdrVecs.statementAddr) extraVecs.push(`STMT=${hex16(hdrVecs.statementAddr)}`);
        if (hdrVecs.deviceAddr) extraVecs.push(`DEV=${hex16(hdrVecs.deviceAddr)}`);
        if (hdrVecs.textAddr) extraVecs.push(`TEXT=${hex16(hdrVecs.textAddr)}`);

        this.debugLog.info(
          'BLOAD',
          `MegaROM "${binFile.name}"${autoRun ? ',R' : ''} -> Slot 2 &H4000〜&HBFFF (${sizeKb}KB / Mapper: ${mapper.label})`,
          {
            pc: autoRun ? execAddr : 0x4000,
            detail: `マッパー=${mapper.label} (${detection.bankSizeKb}KB×${mapper.bankCount}バンク) / ${detection.reason} / ヘッダ=${hdrLabel} / INIT=${hex16(execAddr)}${extraVecs.length > 0 ? ` / ${extraVecs.join(' ')}` : ''} / &HA8=${hex8(romSlotReg)}`,
          }
        );

        if (autoRun) {
          this.primarySlotReg = romSlotReg;
          this.runZ80Routine(execAddr, 0, romLabel, 'stmt');
          return this.continueRomPostBoot(true);
        }
        return false;
      }

      const loadAddr = hasOffset ? offset & 0xffff : binFile.startAddr & 0xffff;
      const copyLen = Math.min(binFile.payloadLength, 0x10000 - loadAddr);
      const romBuf = new Uint8Array(0x10000);
      romBuf.fill(0xff);
      romBuf.set(
        binFile.bytes.subarray(binFile.payloadOffset, binFile.payloadOffset + copyLen),
        loadAddr
      );
      let mappedEnd = Math.min(0xffff, loadAddr + Math.max(0, copyLen - 1));
      // Mirror 8KB cartridge ROM within its 16KB page (matching real MSX 8KB cartridge hardware)
      if (copyLen === 0x2000 && (loadAddr === 0x4000 || loadAddr === 0x8000)) {
        romBuf.set(
          binFile.bytes.subarray(binFile.payloadOffset, binFile.payloadOffset + 0x2000),
          loadAddr + 0x2000
        );
        mappedEnd = loadAddr + 0x3fff;
      }

      this.megaRom = null;
      this.clearRomDiskMount();
      this.cartRom = romBuf;
      this.cartRomStartAddr = loadAddr;
      this.cartRomEndAddr = mappedEnd;
      this.cartRomName = binFile.name;
      this.comProgramRunning = false;

      const execAddr = hasOffset
        ? (binFile.execAddr + offset) & 0xffff
        : binFile.execAddr & 0xffff;
      const headerBase =
        binFile.romHeaderOffset !== undefined && binFile.romHeaderOffset >= 0
          ? (loadAddr + binFile.romHeaderOffset) & 0xffff
          : -1;
      // Configure Primary Slot Register (&HA8) for Cartridge ROM in Slot 2:
      //   Page 3 (&HC000..&HFFFF): Slot 3 (Main RAM / Stack / System Work Area)
      //   Page 2 (&H8000..&HBFFF): Slot 2 if ROM spans Page 2, else Slot 3 (RAM)
      //   Page 1 (&H4000..&H7FFF): Slot 0 (BASIC ROM) when the "AB" header lives only in Page 2 (&H8000)
      //     matching real MSX BIOS Page-2 cartridge boot; otherwise Slot 2 if ROM spans Page 1, else Slot 0.
      //   Page 0 (&H0000..&H3FFF): Slot 0 (Main BIOS ROM) unless INIT itself is in Page 0
      const p3 = 3;
      const p2 = loadAddr <= 0xbfff && mappedEnd >= 0x8000 ? 2 : 3;
      const p1 =
        headerBase === 0x8000 && execAddr >= 0x8000
          ? 0
          : loadAddr <= 0x7fff && mappedEnd >= 0x4000
            ? 2
            : 0;
      const p0 = execAddr < 0x4000 && loadAddr < 0x4000 ? 2 : 0;
      const romSlotReg = ((p3 << 6) | (p2 << 4) | (p1 << 2) | p0) & 0xff;
      const romLabel = `ROM "${binFile.name}"`;
      if (autoRun) {
        this.clearStandaloneRomStubRam();
      }
      const hdrVecs = autoRun
        ? this.prepareRomPostBoot(romLabel, binFile.name, headerBase, romSlotReg)
        : { statementAddr: 0, deviceAddr: 0, textAddr: 0 };
      const extraVecs: string[] = [];
      if (hdrVecs.statementAddr) extraVecs.push(`STMT=${hex16(hdrVecs.statementAddr)}`);
      if (hdrVecs.deviceAddr) extraVecs.push(`DEV=${hex16(hdrVecs.deviceAddr)}`);
      if (hdrVecs.textAddr) extraVecs.push(`TEXT=${hex16(hdrVecs.textAddr)}`);

      const rawHeaderInit =
        headerBase >= 0
          ? this.readCartRomByte(headerBase + 2) | (this.readCartRomByte(headerBase + 3) << 8)
          : execAddr;
      const effectiveInit = !hasOffset && headerBase >= 0 ? rawHeaderInit : execAddr;

      this.debugLog.info(
        'BLOAD',
        `ROM "${binFile.name}"${autoRun ? ',R' : ''} -> Slot 2 ${hex16(loadAddr)}〜${hex16(mappedEnd)} (${copyLen}B)`,
        {
          pc: autoRun ? effectiveInit || hdrVecs.textAddr || loadAddr : loadAddr,
          detail: `INIT=${hex16(effectiveInit)}${extraVecs.length > 0 ? ` / ${extraVecs.join(' ')}` : ''} / ヘッダ=MSX ROM (${(binFile.romKind ?? 'rom').toUpperCase()}) / &HA8=${hex8(romSlotReg)}`,
        }
      );

      if (autoRun) {
        this.primarySlotReg = romSlotReg;
        const skipInitForHeaderOnlyRom =
          !hasOffset &&
          headerBase >= 0 &&
          rawHeaderInit === 0 &&
          ((hdrVecs.textAddr >= 0x4010 && hdrVecs.textAddr < 0xc000) ||
            (hdrVecs.statementAddr >= 0x4010 && hdrVecs.statementAddr < 0xc000) ||
            (hdrVecs.deviceAddr >= 0x4010 && hdrVecs.deviceAddr < 0xc000));
        if (!skipInitForHeaderOnlyRom) {
          this.runZ80Routine(execAddr, 0, romLabel, 'stmt');
        }
        return this.continueRomPostBoot(true);
      }
      return false;
    }

    if (binFile.isCom) {
      // MSX-DOS .COM executable: map Slot 3 RAM across Pages 0..3 (&HA8 = &HFF),
      // initialize CP/M / MSX-DOS zero-page (&H0000..&H00FF), and load payload at &H0100.
      const loadAddr = 0x0100;
      const maxLen = Math.min(binFile.payloadLength, 0xf000 - loadAddr);
      this.primarySlotReg = 0xff;
      this.mapperRegs[0] = 3;
      this.mapperRegs[1] = 2;
      this.mapperRegs[2] = 1;
      this.mapperRegs[3] = 0;
      this.initDosZeroPage(binFile.name, comCmdArgs);

      for (let i = 0; i < maxLen; i++) {
        const addr = loadAddr + i;
        const b = binFile.bytes[binFile.payloadOffset + i];
        this.writeZ80Memory(addr, b);
      }

      this.debugLog.info(
        'BLOAD',
        `MSX-DOS .COM "${binFile.name}"${comCmdArgs ? ` ${comCmdArgs}` : ''}${autoRun ? ',R' : ''} -> RAM &H0100 (${maxLen}B)`,
        {
          pc: loadAddr,
          detail: `TPA=&H0100〜&HF0FF / BDOS=&H0005 / &HA8=&HFF${comCmdArgs ? ` / ARGS="${comCmdArgs}"` : ''}`,
        }
      );

      if (autoRun) {
        this.ram.fill(0xc9, 0xfd9a, 0xfda4);
        this.comProgramRunning = true;
        // In MSX-DOS, RET from a .COM program jumps to &H0000 (warm boot)
        this.runZ80Routine(
          loadAddr,
          0,
          `COM "${binFile.name}"`,
          'stmt',
          undefined,
          2,
          0,
          undefined,
          undefined,
          { a: 0, bc: 0, de: 0, hl: 0, pushExtraReturnAddr: 0x0000 }
        );
      }
      return false;
    }

    if (binFile.isTsr) {
      // MEMMAN 2.4 .TSR resident driver: allocate a dedicated 16KB mapper segment,
      // parse optional MST TSR header, load Page 1 (&H4000..&H7FFF) code image, and register in MEMMAN TSR table.
      const rawLen = Math.min(binFile.payloadLength, 0x4000);
      const rawPayload = binFile.bytes.subarray(binFile.payloadOffset, binFile.payloadOffset + rawLen);
      const headerInfo = this.extractMemmanTsrHeaderInfo(rawPayload);
      const upperFilename = binFile.name.toUpperCase();
      const stem = upperFilename.replace(/\.[^.]+$/, '').slice(0, 8).trim();
      const preResolvedName = (headerInfo.detectedName || stem || '').trim().toUpperCase();
      let tsrSeg: number | null = null;
      for (const [key, existing] of this.memmanTsrs.entries()) {
        if (
          (existing.sourceFile === upperFilename || (preResolvedName && key === preResolvedName)) &&
          existing.seg >= 4 &&
          existing.seg < BasicInterpreter.MAPPER_TOTAL_SEGMENTS
        ) {
          tsrSeg = existing.seg;
          break;
        }
      }
      if (tsrSeg === null) {
        tsrSeg = this.allocateMapperSegment(true);
      }
      if (tsrSeg === null) {
        this.debugLog.error('BLOAD', `MEMMAN TSR "${binFile.name}" の読込失敗: 空きマッパーセグメントがありません`);
        return false;
      }
      // Clear any stale registration for this TSR/segment before wiping the bank and running INIT,
      // otherwise INIT's CHKTSR self-check falsely sees "already installed" and skips initialization.
      for (const [key, existing] of Array.from(this.memmanTsrs.entries())) {
        if (
          existing.sourceFile === upperFilename ||
          existing.seg === tsrSeg ||
          (preResolvedName && key === preResolvedName)
        ) {
          this.memmanTsrs.delete(key);
        }
      }
      this.mapperSegState[tsrSeg] = 1; // System/resident segment (protected from FREALL)
      let bank = this.mapperExtraBanks.get(tsrSeg);
      if (!bank) {
        bank = new Uint8Array(0x4000);
        this.mapperExtraBanks.set(tsrSeg, bank);
      } else {
        bank.fill(0);
      }
      const loadOff = Math.max(0, Math.min(0x3fff, headerInfo.loadOffsetInPage1));
      const codeLen = Math.min(headerInfo.codeImage.length, 0x4000 - loadOff);
      bank.set(headerInfo.codeImage.subarray(0, codeLen), loadOff);

      const resolvedTsrName = headerInfo.detectedName || stem || `TSR_${tsrSeg}`;
      // Populate MEMMAN 2.4 Page 1 segment header (&H4000..origStart-1) when code starts past &H4000 (e.g. &H4024)
      if (loadOff >= 3 && headerInfo.entryAddr >= 0x4000 && headerInfo.entryAddr < 0x8000) {
        bank[0x0000] = 0xc3; // JP entryAddr
        bank[0x0001] = headerInfo.entryAddr & 0xff;
        bank[0x0002] = (headerInfo.entryAddr >> 8) & 0xff;
      }
      if (loadOff >= 6) {
        if (headerInfo.removeAddr >= 0x4000 && headerInfo.removeAddr < 0x8000) {
          bank[0x0003] = 0xc3; // JP removeAddr
          bank[0x0004] = headerInfo.removeAddr & 0xff;
          bank[0x0005] = (headerInfo.removeAddr >> 8) & 0xff;
        } else {
          bank[0x0003] = 0xc9; // RET
        }
      }
      if (loadOff >= 14) {
        const paddedName = resolvedTsrName.padEnd(8, ' ').slice(0, 8);
        for (let i = 0; i < 8; i++) {
          bank[0x0006 + i] = paddedName.charCodeAt(i) & 0xff;
        }
      }

      const loadPc = (0x4000 + loadOff) & 0xffff;
      const mstStructInfo = headerInfo.mstStructured
        ? ` INIT=${hex16(headerInfo.initAddr)}(${headerInfo.initLen}B) REM=${hex16(headerInfo.removeAddr)} RES=${headerInfo.residentLen}B RELOC=${headerInfo.relocCount}`
        : '';
      this.debugLog.info(
        'BLOAD',
        `MEMMAN .TSR "${binFile.name}"${comCmdArgs ? ` ${comCmdArgs}` : ''}${autoRun ? ',R' : ''} -> Seg ${tsrSeg} Page 1 ${hex16(loadPc)} (${codeLen}B${headerInfo.isMstTsr ? ` / raw ${rawLen}B MST TSR` : ''})`,
        {
          pc: headerInfo.entryAddr,
          detail: `SEG=${tsrSeg} SLOT=${hex8(BasicInterpreter.MAPPER_PRIMARY_SLOT)} MST=${headerInfo.isMstTsr ? '1' : '0'} CODE_OFF=${hex16(headerInfo.codeOffsetInFile)} ENTRY=${hex16(headerInfo.entryAddr)}${mstStructInfo} HDR_NAME=${headerInfo.detectedName ? `"${headerInfo.detectedName}"` : 'なし'} JP=${headerInfo.jpTargets.map((t) => hex16(t)).join(',') || 'なし'}${headerInfo.entryBytesHex ? ` ENTRY_BYTES=[${headerInfo.entryBytesHex}]` : ''} HEAD=[${headerInfo.headHex}]${headerInfo.mstMetaHex ? ` MST_META=[${headerInfo.mstMetaHex}]` : ''}`,
        }
      );

      const hasMstInitRoutine =
        headerInfo.isMstTsr &&
        headerInfo.mstStructured &&
        headerInfo.initLen > 0 &&
        headerInfo.initAddr >= 0x4000 &&
        headerInfo.initAddr < 0x8000;

      if (!autoRun || (headerInfo.isMstTsr && !hasMstInitRoutine)) {
        // Passive MST TSR without an init section, or non-,R load: register directly in MEMMAN TSR table
        const entry = this.registerMemmanTsrEntry(
          resolvedTsrName,
          tsrSeg,
          BasicInterpreter.MAPPER_PRIMARY_SLOT,
          headerInfo.entryAddr,
          upperFilename
        );
        this.debugLog.info(
          'BIOS',
          `MEMMAN TSR "${binFile.name}" を登録: "${entry.name}" (Seg=${entry.seg}, Slot=${hex8(entry.slot)}, Entry=${hex16(entry.addr)})`
        );
      } else {
        this.primarySlotReg = 0xff;
        this.mapperRegs[0] = 3;
        this.mapperRegs[1] = tsrSeg;
        this.mapperRegs[2] = 1;
        this.mapperRegs[3] = 0;
        this.initDosZeroPage(binFile.name, comCmdArgs);
        this.ram.fill(0xc9, 0xfd9a, 0xfda4);
        this.comProgramRunning = true;
        this.pendingTsrInstall = {
          seg: tsrSeg,
          slot: BasicInterpreter.MAPPER_PRIMARY_SLOT,
          entryAddr: headerInfo.entryAddr,
          filename: upperFilename,
          headerName: headerInfo.detectedName,
          registeredNames: [],
        };
        const runAddr = hasMstInitRoutine ? headerInfo.initAddr : headerInfo.entryAddr;
        const runLabel = hasMstInitRoutine ? `TSR INIT "${binFile.name}"` : `TSR "${binFile.name}"`;
        this.runZ80Routine(
          runAddr,
          0,
          runLabel,
          'stmt',
          undefined,
          2,
          0,
          undefined,
          undefined,
          {
            a: tsrSeg,
            bc: (BasicInterpreter.MAPPER_PRIMARY_SLOT << 8) | tsrSeg,
            de: 0x0240,
            hl: 0x0080,
            pushExtraReturnAddr: hasMstInitRoutine ? undefined : 0x0000,
          }
        );
      }
      return false;
    }

    let loadAddr: number;
    if (binFile.hasMsxHeader) {
      loadAddr = (binFile.startAddr + offset) & 0xffff;
    } else if (hasOffset) {
      loadAddr = offset & 0xffff;
    } else if (this.defUsrAddrs[0] !== 0) {
      loadAddr = this.defUsrAddrs[0];
    } else {
      loadAddr = DEFAULT_RAW_LOAD_ADDR;
    }

    // If H.TIMI (&HFD9F) currently points inside the RAM region being overwritten by this BLOAD
    // (e.g. loading COMPANY.FM or BGM.DDD over a previous resident FM driver at &H9DAF),
    // disarm H.TIMI to RET (0xC9) before loading so the new installer doesn't chain to itself.
    if (this.isTimiHookInstalled() && binFile.payloadLength > 0) {
      const timiOp = this.ram[0xfd9f];
      let timiTarget = -1;
      if (timiOp === 0xc3 || timiOp === 0xcd) {
        timiTarget = this.ram[0xfda0] | (this.ram[0xfda1] << 8);
      } else if (timiOp === 0xf7) {
        timiTarget = this.ram[0xfda1] | (this.ram[0xfda2] << 8);
      }
      const loadEnd = loadAddr + binFile.payloadLength;
      if (timiTarget >= loadAddr && timiTarget < loadEnd) {
        this.ram.fill(0xc9, 0xfd9f, 0xfda4);
      }
    }

    if (binFile.unrecognizedRomReason) {
      this.debugLog.warn(
        'BLOAD',
        `"${binFile.name}" は標準 MSX カートリッジ ROM として認識されませんでした: ${binFile.unrecognizedRomReason}`,
        { detail: `${binFile.bytes.length}B / RAW として ${hex16(loadAddr)} へ読込` }
      );
    }

    let copyLen = binFile.payloadLength;
    if (!binFile.hasMsxHeader && loadAddr < 0xf380 && loadAddr + copyLen > 0xf380) {
      // Prevent oversized RAW binaries (e.g. non-MSX 32KB .ROM loaded at &HC000)
      // from overwriting MSX system work area (&HF380..&HFFFF), H.KEYI/H.TIMI hooks,
      // or wrapping around to &H0000.
      const clampedLen = 0xf380 - loadAddr;
      this.debugLog.warn(
        'BLOAD',
        `RAW "${binFile.name}" (${copyLen}B) が MSX システムワークエリア (&HF380〜) を超えるため ${clampedLen}B で切り詰めました`,
        { detail: `読込先=${hex16(loadAddr)}〜${hex16(loadAddr + clampedLen - 1)}` }
      );
      copyLen = clampedLen;
    } else if (loadAddr + copyLen > 0x10000) {
      copyLen = 0x10000 - loadAddr;
    }

    for (let i = 0; i < copyLen; i++) {
      const dst = (loadAddr + i) & 0xffff;
      const b = binFile.bytes[binFile.payloadOffset + i];
      this.ram[dst] = b;
      if (dst >= 0x4000 && dst < 0x8000) {
        this.page1Ram[dst - 0x4000] = b;
        this.page1RamBloaded = true;
      }
    }
    if (copyLen > 0) {
      this.bloadRamRanges.push({
        start: loadAddr,
        end: Math.min(0xffff, loadAddr + copyLen - 1),
      });
    }

    const execAddr = binFile.hasMsxHeader
      ? (binFile.execAddr + offset) & 0xffff
      : loadAddr;

    this.debugLog.info(
      'BLOAD',
      `BLOAD "${binFile.name}"${autoRun ? ',R' : ''} -> RAM ${hex16(loadAddr)} (${copyLen}B)`,
      {
        pc: autoRun ? execAddr : loadAddr,
        detail: `実行=${hex16(execAddr)} / ヘッダ=${binFile.hasMsxHeader ? 'MSX BIN' : 'RAW'}`,
      }
    );

    if (autoRun) {
      this.runZ80Routine(execAddr, 0, `BLOAD "${binFile.name}"`, 'stmt');
      if (this.pendingNewsttRunRam && this.runPendingNewsttRunRam()) {
        return true;
      }
      if (this.pendingNewsttCommand && this.runPendingNewsttCommand()) {
        return true;
      }
    }
    return false;
  }

  private initDosZeroPage(programName: string, comCmdArgs: string): void {
    // Initialize zero page (0x0000..0x00FF) in Page 0 RAM
    this.page0Ram.fill(0, 0x0000, 0x0100);
    // 0x0000: JP 0x0000 (warm boot -> intercepted as program exit)
    this.page0Ram[0x0000] = 0xc3;
    this.page0Ram[0x0001] = 0x00;
    this.page0Ram[0x0002] = 0x00;
    // 0x0005: JP 0xF100 (BDOS entry intercepted at 0x0005 & 0xF100; (0x0006) = 0xF100 reports TPA top)
    this.page0Ram[0x0005] = 0xc3;
    this.page0Ram[0x0006] = 0x00;
    this.page0Ram[0x0007] = 0xf1;
    // MSX-DOS Page 0 inter-slot BIOS vectors (intercepted by handleSystemCall when comProgramRunning)
    for (const vec of [0x000c, 0x0014, 0x001c, 0x0024, 0x0030, 0x0038]) {
      this.page0Ram[vec] = 0xc3;
      this.page0Ram[vec + 1] = vec & 0xff;
      this.page0Ram[vec + 2] = (vec >> 8) & 0xff;
    }
    // Default FCB1 (0x005C) & FCB2 (0x006C) filled with spaces
    this.page0Ram.fill(0x20, 0x005d, 0x0068);
    this.page0Ram.fill(0x20, 0x006d, 0x0078);
    // Populate command line tail at 0x0080 and FCB1/FCB2 when arguments are supplied
    this.comProgramName = programName.toUpperCase();
    this.comCommandArgs = comCmdArgs;
    if (comCmdArgs.length > 0) {
      const tailStr = ` ${comCmdArgs}`.slice(0, 126);
      this.page0Ram[0x0080] = tailStr.length;
      for (let i = 0; i < tailStr.length; i++) {
        this.page0Ram[0x0081 + i] = tailStr.charCodeAt(i) & 0xff;
      }
      this.page0Ram[0x0081 + tailStr.length] = 0x0d;
      const tokens = comCmdArgs.split(/\s+/).filter(Boolean);
      if (tokens[0]) this.writeBdosFcbToPage0(0x005c, tokens[0]);
      if (tokens[1]) this.writeBdosFcbToPage0(0x006c, tokens[1]);
    } else {
      this.page0Ram[0x0080] = 0x00;
      this.page0Ram[0x0081] = 0x0d;
    }
    this.bdosDtaAddr = 0x0080;
    this.bdosHandles.clear();
    this.bdosNextHandle = 3;
    this.bdosLastError = 0;
    this.bdosRedirState = 0;
    this.bdosEnvVars.clear();
    this.bdosConsoleLineBuf = '';
    this.bdosCallStats.clear();
    this.ensureMapperJumpTables();
  }

  private tryReadPrintableTsrId(bytes: Uint8Array, offset: number): string | null {
    if (offset < 0 || offset + 8 > bytes.length) return null;
    let chars = '';
    let alphaCount = 0;
    for (let i = 0; i < 8; i++) {
      const b = bytes[offset + i];
      if (b < 0x20 || b > 0x7e) return null;
      if ((b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a)) {
        alphaCount++;
      }
      chars += String.fromCharCode(b);
    }
    const trimmed = chars.trim().toUpperCase();
    if (trimmed.length < 2 || alphaCount < 2) return null;
    if (!/^[A-Z0-9][A-Z0-9 _.-]*$/.test(trimmed)) return null;
    return trimmed;
  }

  private extractMemmanTsrHeaderInfo(payload: Uint8Array): {
    isMstTsr: boolean;
    mstStructured: boolean;
    codeImage: Uint8Array;
    loadOffsetInPage1: number;
    entryAddr: number;
    initAddr: number;
    removeAddr: number;
    residentLen: number;
    initLen: number;
    relocCount: number;
    codeOffsetInFile: number;
    jpTargets: number[];
    detectedName: string | null;
    headHex: string;
    mstMetaHex: string;
    entryBytesHex: string;
  } {
    const headLen = Math.min(24, payload.length);
    const headHexParts: string[] = [];
    for (let i = 0; i < headLen; i++) {
      headHexParts.push(payload[i].toString(16).toUpperCase().padStart(2, '0'));
    }

    const formatHexSlice = (buf: Uint8Array, start: number, maxLen: number): string => {
      if (start < 0 || start >= buf.length) return '';
      const end = Math.min(buf.length, start + maxLen);
      const parts: string[] = [];
      for (let i = start; i < end; i++) {
        parts.push(buf[i].toString(16).toUpperCase().padStart(2, '0'));
      }
      return parts.join(' ');
    };

    const collectJpTargets = (buf: Uint8Array): number[] => {
      const targets: number[] = [];
      let off = 0;
      while (off + 2 < buf.length && buf[off] === 0xc3 && targets.length < 16) {
        const target = buf[off + 1] | (buf[off + 2] << 8);
        if (target < 0x4000 || target >= 0x8000) break;
        targets.push(target);
        off += 3;
      }
      return targets;
    };

    // Detect MEMMAN 2.4 MST TSR file header: starts with "MST TSR" (or ASCII TSR banner) terminated by 0x1A (Ctrl-Z)
    let eofIdx = -1;
    const scanEofLimit = Math.min(payload.length, 128);
    for (let i = 0; i < scanEofLimit; i++) {
      if (payload[i] === 0x1a) {
        eofIdx = i;
        break;
      }
    }
    let isMstTsr = false;
    let headerPrefixText = '';
    if (eofIdx >= 7) {
      let printable = true;
      for (let i = 0; i < eofIdx; i++) {
        const b = payload[i];
        if (!((b >= 0x20 && b <= 0x7e) || b === 0x0d || b === 0x0a || b === 0x09)) {
          printable = false;
          break;
        }
        headerPrefixText += String.fromCharCode(b);
      }
      if (printable && /MST\s+TSR|MEMMAN\s+TSR/i.test(headerPrefixText)) {
        isMstTsr = true;
      }
    }

    if (isMstTsr) {
      const afterEof = eofIdx + 1;
      const metaDumpEnd = Math.min(payload.length, afterEof + 48);
      const mstMetaParts: string[] = [];
      for (let i = afterEof; i < metaDumpEnd; i++) {
        mstMetaParts.push(payload[i].toString(16).toUpperCase().padStart(2, '0'));
      }

      // Extract TSR name from text header line 2 (e.g. "FH GIOS 2.1 " -> first 8 chars "FH GIOS ")
      let detectedName: string | null = null;
      const lines = headerPrefixText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (lines.length >= 2) {
        const nameCand = lines[1].slice(0, 8).trim().toUpperCase();
        if (nameCand.length >= 2 && /^[A-Z0-9][A-Z0-9 _.-]*$/.test(nameCand)) {
          detectedName = nameCand;
        }
      }

      // 1) Parse MEMMAN 2.4 MST TSR structured 16-byte binary header + relocation table right after 0x1A:
      //    +0x00: u16 flags/version (e.g. 0x0003)
      //    +0x02: u16 origStart     (resident base address in Page 1, e.g. 0x4024)
      //    +0x04: u16 initAddr      (resident end / install init routine start, e.g. 0x4260)
      //    +0x06: u16 removeAddr    (TSR remove/kill routine address, e.g. 0x4024)
      //    +0x08: u16 entryAddr     (TSR call/service entry address, e.g. 0x4042)
      //    +0x0A: u16 residentLen   (bytes of resident code = initAddr - origStart)
      //    +0x0C: u16 initLen       (bytes of install/init code following resident code)
      //    +0x0E: u16 relocLen      (byte length of relocation block; in MST TSR this often includes the 2-byte length word itself, so code starts at +0x0E+relocLen rather than +0x10+relocLen)
      //    +0x10..codeOffset-1:     relocation table (LE16 Page 1 operand addresses)
      //    codeOffset..:            resident code (residentLen B) + init code (initLen B)
      if (afterEof + 16 <= payload.length) {
        const readU16 = (off: number): number => payload[off] | (payload[off + 1] << 8);
        const origStart = readU16(afterEof + 2);
        const initAddr = readU16(afterEof + 4);
        const removeAddr = readU16(afterEof + 6);
        const rawEntryAddr = readU16(afterEof + 8);
        const residentLen = readU16(afterEof + 10);
        const initLen = readU16(afterEof + 12);
        const relocLen = readU16(afterEof + 14);
        const totalCodeLen = residentLen + initLen;

        const scoreRelocCandidate = (candCodeOffset: number, relocBytes: number): number => {
          if (candCodeOffset < afterEof + 16 || candCodeOffset + totalCodeLen > payload.length) return -1;
          const count = relocBytes >> 1;
          if (count <= 0) return 0;
          let score = 0;
          for (let i = 0; i < count; i++) {
            const relocAddr = readU16(afterEof + 16 + i * 2);
            if (relocAddr < origStart || relocAddr + 2 > origStart + totalCodeLen) continue;
            const target = readU16(candCodeOffset + (relocAddr - origStart));
            if (target >= origStart && target <= origStart + totalCodeLen) {
              score += 3;
            } else if (target >= 0x4000 && target < 0x8000) {
              score += 1;
            }
          }
          return score;
        };

        let codeOffset = afterEof + 16 + relocLen;
        let relocCount = relocLen >> 1;
        if ((relocLen & 1) === 0 && relocLen >= 2) {
          const candInclusive = afterEof + 14 + relocLen; // relocLen includes its own 2-byte field
          const candExclusive = afterEof + 16 + relocLen; // relocLen counts only table bytes after +0x0E
          const scoreInc = scoreRelocCandidate(candInclusive, relocLen - 2);
          const scoreExc = scoreRelocCandidate(candExclusive, relocLen);
          if (scoreInc >= 0 && (scoreExc < 0 || scoreInc >= scoreExc)) {
            codeOffset = candInclusive;
            relocCount = (relocLen - 2) >> 1;
          }
        }

        const entryAddr =
          rawEntryAddr >= origStart && rawEntryAddr < origStart + residentLen
            ? rawEntryAddr
            : origStart;
        const validOrig = origStart >= 0x4000 && origStart < 0x8000;
        const validSizes =
          residentLen > 0 &&
          origStart + totalCodeLen <= 0x8000 &&
          (relocLen & 1) === 0 &&
          codeOffset + totalCodeLen <= payload.length;
        const validEntry =
          rawEntryAddr === 0 || (rawEntryAddr >= origStart && rawEntryAddr < origStart + residentLen);
        const validInit =
          initLen === 0 ||
          (initAddr >= origStart && initAddr < origStart + totalCodeLen);

        if (validOrig && validSizes && validEntry && validInit) {
          // Load at origStart directly so relocation delta is 0 (all absolute Page 1 addresses remain exact).
          const codeImage = payload.subarray(codeOffset, codeOffset + totalCodeLen);
          const entryOffInImage = entryAddr - origStart;
          return {
            isMstTsr: true,
            mstStructured: true,
            codeImage,
            loadOffsetInPage1: origStart - 0x4000,
            entryAddr,
            initAddr: initLen > 0 ? initAddr : 0,
            removeAddr: removeAddr >= origStart && removeAddr < origStart + residentLen ? removeAddr : 0,
            residentLen,
            initLen,
            relocCount,
            codeOffsetInFile: codeOffset,
            jpTargets: collectJpTargets(codeImage.subarray(entryOffInImage)),
            detectedName,
            headHex: headHexParts.join(' '),
            mstMetaHex: mstMetaParts.join(' '),
            entryBytesHex: formatHexSlice(codeImage, entryOffInImage, 16),
          };
        }
      }

      // 2) Check for embedded MSX BSAVE header (0xFE) within 16 bytes after 0x1A
      const bsaveLimit = Math.min(payload.length - 8, afterEof + 16);
      for (let p = afterEof; p <= bsaveLimit; p++) {
        if (payload[p] === 0xfe) {
          const start = payload[p + 1] | (payload[p + 2] << 8);
          const end = payload[p + 3] | (payload[p + 4] << 8);
          const exec = payload[p + 5] | (payload[p + 6] << 8);
          if (start >= 0x4000 && start < 0x8000 && end >= start && end < 0x8000) {
            const imgLen = Math.min(payload.length - (p + 7), end - start + 1);
            const codeImage = payload.subarray(p + 7, p + 7 + imgLen);
            const entryAddr = exec >= 0x4000 && exec < 0x8000 ? exec : start;
            return {
              isMstTsr: true,
              mstStructured: false,
              codeImage,
              loadOffsetInPage1: start - 0x4000,
              entryAddr,
              initAddr: 0,
              removeAddr: 0,
              residentLen: codeImage.length,
              initLen: 0,
              relocCount: 0,
              codeOffsetInFile: p + 7,
              jpTargets: collectJpTargets(codeImage),
              detectedName,
              headHex: headHexParts.join(' '),
              mstMetaHex: mstMetaParts.join(' '),
              entryBytesHex: formatHexSlice(codeImage, Math.max(0, entryAddr - start), 16),
            };
          }
        }
      }

      // 3) Scan up to 64 bytes after 0x1A for a Page 1 (&H4000) JP jump table (0xC3 lo hi)
      const jpScanLimit = Math.min(payload.length - 3, afterEof + 64);
      let bestOffset = -1;
      let bestJpCount = 0;
      for (let p = afterEof; p <= jpScanLimit; p++) {
        if (payload[p] !== 0xc3) continue;
        const remaining = payload.length - p;
        const maxAddr = Math.min(0x8000, 0x4000 + remaining);
        let count = 0;
        let q = p;
        while (q + 2 < payload.length && payload[q] === 0xc3 && count < 16) {
          const target = payload[q + 1] | (payload[q + 2] << 8);
          if (target <= 0x4000 || target >= maxAddr) break;
          count++;
          q += 3;
        }
        if (count >= 2 && count > bestJpCount) {
          bestJpCount = count;
          bestOffset = p;
          break;
        }
        if (count === 1 && bestOffset < 0) {
          bestOffset = p;
          bestJpCount = 1;
        }
      }

      // 4) Fallback: skip 2-byte MST TSR binary header (e.g. 03 00) if present, else start right after 0x1A
      let codeOffset = bestOffset;
      if (codeOffset < 0) {
        if (afterEof + 2 < payload.length && payload[afterEof] <= 0x0f && payload[afterEof + 1] === 0x00) {
          codeOffset = afterEof + 2;
        } else {
          codeOffset = afterEof;
        }
      }

      // If an explicit 8-byte ASCII TSR ID sits between afterEof and codeOffset, prefer it
      if (!detectedName && codeOffset - afterEof >= 8) {
        for (let p = afterEof; p + 8 <= codeOffset; p++) {
          const id = this.tryReadPrintableTsrId(payload, p);
          if (id) {
            detectedName = id;
            break;
          }
        }
      }

      const codeImage = payload.subarray(codeOffset);
      return {
        isMstTsr: true,
        mstStructured: false,
        codeImage,
        loadOffsetInPage1: 0,
        entryAddr: 0x4000,
        initAddr: 0,
        removeAddr: 0,
        residentLen: codeImage.length,
        initLen: 0,
        relocCount: 0,
        codeOffsetInFile: codeOffset,
        jpTargets: collectJpTargets(codeImage),
        detectedName,
        headHex: headHexParts.join(' '),
        mstMetaHex: mstMetaParts.join(' '),
        entryBytesHex: formatHexSlice(codeImage, 0, 16),
      };
    }

    const jpTargets = collectJpTargets(payload);
    const off = jpTargets.length * 3;
    const candidateOffsets: number[] = [];
    if (off > 0) candidateOffsets.push(off);
    for (const fixed of [0x0003, 0x0006, 0x0009, 0x000c, 0x0010, 0x0012, 0x0018]) {
      if (!candidateOffsets.includes(fixed)) candidateOffsets.push(fixed);
    }
    let detectedName: string | null = null;
    for (const cand of candidateOffsets) {
      const id = this.tryReadPrintableTsrId(payload, cand);
      if (id) {
        detectedName = id;
        break;
      }
    }
    return {
      isMstTsr: false,
      mstStructured: false,
      codeImage: payload,
      loadOffsetInPage1: 0,
      entryAddr: 0x4000,
      initAddr: 0,
      removeAddr: 0,
      residentLen: payload.length,
      initLen: 0,
      relocCount: 0,
      codeOffsetInFile: 0,
      jpTargets,
      detectedName,
      headHex: headHexParts.join(' '),
      mstMetaHex: '',
      entryBytesHex: formatHexSlice(payload, 0, 16),
    };
  }

  private registerMemmanTsrEntry(
    name: string,
    seg: number,
    slot: number,
    addr: number,
    sourceFile?: string
  ): { id: number; name: string; seg: number; slot: number; addr: number; sourceFile?: string } {
    const key = name.trim().toUpperCase() || `TSR_${this.memmanNextTsrId}`;
    const resolvedSeg = seg & BasicInterpreter.MAPPER_SEG_MASK;
    if (resolvedSeg >= 4 && resolvedSeg < BasicInterpreter.MAPPER_TOTAL_SEGMENTS) {
      this.mapperSegState[resolvedSeg] = 1;
      if (!this.mapperExtraBanks.has(resolvedSeg)) {
        this.mapperExtraBanks.set(resolvedSeg, new Uint8Array(0x4000));
      }
      this.syncMapperVarTable();
    }
    const existing = this.memmanTsrs.get(key);
    const id = resolvedSeg >= 4 ? resolvedSeg : existing ? existing.id : this.memmanNextTsrId++;
    const entry = {
      id,
      name: key,
      seg: resolvedSeg,
      slot: slot & 0xff,
      addr: addr & 0xffff,
      sourceFile: sourceFile ?? existing?.sourceFile,
    };
    this.memmanTsrs.set(key, entry);
    return entry;
  }

  private finalizePendingTsrInstall(tsr: {
    seg: number;
    slot: number;
    entryAddr: number;
    filename: string;
    headerName: string | null;
    registeredNames: string[];
  }): void {
    this.mapperRegs[1] = 2;
    if (tsr.registeredNames.length > 0) {
      for (const name of tsr.registeredNames) {
        const entry = this.memmanTsrs.get(name);
        if (entry) {
          entry.sourceFile = tsr.filename;
          if (entry.seg >= 4 && entry.seg < BasicInterpreter.MAPPER_TOTAL_SEGMENTS) {
            this.mapperSegState[entry.seg] = 1;
          }
        }
      }
      this.syncMapperVarTable();
      this.debugLog.info(
        'BIOS',
        `MEMMAN TSR "${tsr.filename}" 初期化完了 (登録済み: ${tsr.registeredNames.join(', ')}, Seg=${tsr.seg})`
      );
      return;
    }

    // TSR init returned without calling INSTSR directly — prefer header ID, then (HL) in TSR segment, then filename stem
    let autoName: string | null = tsr.headerName;
    if (!autoName) {
      const bank = this.mapperExtraBanks.get(tsr.seg);
      const hl = this.z80.hl & 0xffff;
      if (bank && hl >= 0x4000 && hl <= 0x7ff8) {
        autoName = this.tryReadPrintableTsrId(bank, hl - 0x4000);
      }
    }
    if (!autoName) {
      autoName = tsr.filename.replace(/\.[^.]+$/, '').slice(0, 8).trim() || `TSR_${tsr.seg}`;
    }
    const resolvedEntry = tsr.entryAddr >= 0x4000 && tsr.entryAddr < 0x8000 ? tsr.entryAddr : 0x4000;
    const entry = this.registerMemmanTsrEntry(autoName, tsr.seg, tsr.slot, resolvedEntry, tsr.filename);
    this.debugLog.info(
      'BIOS',
      `MEMMAN TSR "${tsr.filename}" を自動登録: "${entry.name}" (Seg=${entry.seg}, Slot=${hex8(entry.slot)}, Entry=${hex16(entry.addr)})`
    );
  }

  private execBsave(rest: string): void {
    // BSAVE "filename", start, end [, exec] [, S]
    const args = this.splitTopLevelArgs(rest);
    if (args.length < 3) {
      throw new BasicRuntimeError('Missing operand', 'BSAVE はファイル名・開始・終了アドレスが必要です');
    }
    const rawFilename = String(this.evalExpr(args[0]));
    const startAddr = Math.floor(this.evalNum(args[1])) & 0xffff;
    const endAddr = Math.floor(this.evalNum(args[2])) & 0xffff;
    let execAddr = startAddr;
    let fromVram = false;

    for (let i = 3; i < args.length; i++) {
      const part = args[i].trim();
      if (!part) continue;
      if (part.toUpperCase() === 'S') {
        fromVram = true;
      } else {
        execAddr = Math.floor(this.evalNum(part)) & 0xffff;
      }
    }

    const len = endAddr >= startAddr ? endAddr - startAddr + 1 : 0;
    const payload = new Uint8Array(len);
    const pageBase = fromVram ? this.display.getActiveVramPageBase() : 0;
    const vramMask = fromVram ? this.display.getVramAddressMask() : 0x3fff;
    for (let i = 0; i < len; i++) {
      payload[i] = fromVram
        ? this.display.vpeek((pageBase + startAddr + i) & vramMask)
        : this.ram[(startAddr + i) & 0xffff];
    }
    const binBytes = buildMsxBinBytes(startAddr, payload, execAddr);
    this.addBinFile(rawFilename, binBytes);
  }

  /**
   * Tracks MSX Mouse pin-8 strobe transitions on PSG Register 15 (bit 4 = Port 1, bit 5 = Port 2).
   * Real MSX mice latch (-dx, -dy) on a rising edge (0 -> 1) after idle/timeout and shift out
   * four 4-bit nibbles (X_hi, X_lo, Y_hi, Y_lo) on subsequent toggles within ~1.5ms.
   */
  private onPsgReg15Write(val: number): void {
    const step = this.z80.stepCount;
    // Real MSX mouse strobe timeout is ~1.5ms (~5370 T-states; allow 1000 steps including CALSLT/WRTPSG overhead)
    const timeoutSteps = 1000;
    for (let port = 0; port < 2; port++) {
      const pin8 = (val >> (4 + port)) & 1;
      const prev = this.psgMousePrevPin8[port];
      this.psgMousePrevPin8[port] = pin8;
      if (pin8 === prev) continue;

      const elapsed = step - this.psgMouseLastToggleStep[port];
      const timedOut = elapsed < 0 || elapsed > timeoutSteps;
      this.psgMouseLastToggleStep[port] = step;

      // After completing all 4 nibbles (phase 4), a subsequent rising edge after >150 instructions
      // begins a fresh 4-nibble mouse packet instead of desynchronizing into phase 5.
      const startNewPacket =
        this.psgMousePhase[port] === 0 ||
        timedOut ||
        (this.psgMousePhase[port] === 4 && pin8 === 1 && elapsed > 150);

      if (startNewPacket) {
        if (pin8 === 1) {
          // Rising edge starts 4-nibble mouse packet: latch (-dx, -dy)
          const rawX = port === 0 ? this.mouseAccumX1 : this.mouseAccumX2;
          const rawY = port === 0 ? this.mouseAccumY1 : this.mouseAccumY2;
          const dx = Math.max(-127, Math.min(127, Math.round(rawX)));
          const dy = Math.max(-127, Math.min(127, Math.round(rawY)));
          if (port === 0) {
            this.mouseAccumX1 -= dx;
            this.mouseAccumY1 -= dy;
          } else {
            this.mouseAccumX2 -= dx;
            this.mouseAccumY2 -= dy;
          }
          this.psgMouseLatchedNegX[port] = (-dx) & 0xff;
          this.psgMouseLatchedNegY[port] = (-dy) & 0xff;
          this.psgMousePhase[port] = 1;
          this.polledMouseThisStep = true;
        } else {
          this.psgMousePhase[port] = 0;
        }
      } else if (this.psgMousePhase[port] < 5) {
        this.psgMousePhase[port]++;
        this.polledMouseThisStep = true;
      } else {
        this.psgMousePhase[port] = 0;
      }
    }
  }

  /**
   * MSX AY-3-8910 PSG Register 14 (I/O Port A, active-low: 0=pressed, 1=released).
   * PSG Register 15 bit 6 selects joystick port 1 (0) or port 2 (1).
   * Bits: 0=Up, 1=Down, 2=Left, 3=Right, 4=Trigger A, 5=Trigger B, 6..7=1.
   * When PSG Register 15 pin-8 strobe is actively cycling (MSX Mouse protocol),
   * bits 0..3 return the latched mouse delta nibbles while bits 4..5 remain mouse buttons.
   */
  private readPsgJoypadPort(): number {
    const r15 = this.audio.getPsgRegister(15);
    const port2 = (r15 & 0x40) !== 0;
    const port = port2 ? 1 : 0;
    const trigA = port2
      ? this.pad2TrigA || this.mouseLeftPressed || this.pendingMouseLeftTap
      : this.pad1TrigA ||
        this.keyStrigPressed ||
        this.pendingStrigTap ||
        this.mouseLeftPressed ||
        this.pendingMouseLeftTap;
    const trigB = port2
      ? this.pad2TrigB || this.mouseRightPressed || this.pendingMouseRightTap
      : this.pad1TrigB ||
        this.keyStrigBPressed ||
        this.pendingStrigBTap ||
        this.mouseRightPressed ||
        this.pendingMouseRightTap;

    const phase = this.psgMousePhase[port];
    const elapsed = this.z80.stepCount - this.psgMouseLastToggleStep[port];
    if (phase >= 1 && phase <= 5 && elapsed >= 0 && elapsed <= 1000) {
      let nibble = 0x00;
      if (phase === 1) nibble = (this.psgMouseLatchedNegX[port] >> 4) & 0x0f;
      else if (phase === 2) nibble = this.psgMouseLatchedNegX[port] & 0x0f;
      else if (phase === 3) nibble = (this.psgMouseLatchedNegY[port] >> 4) & 0x0f;
      else if (phase === 4) nibble = this.psgMouseLatchedNegY[port] & 0x0f;
      let mask = 0xf0 | nibble;
      if (trigA) mask &= ~0x10;
      if (trigB) mask &= ~0x20;
      return mask;
    }

    const dir = port2
      ? this.getRawStickDirection(2)
      : this.getRawStickDirection(1) || this.getRawStickDirection(0);
    let mask = 0xff;
    if (dir === 1 || dir === 2 || dir === 8) mask &= ~0x01; // Up
    if (dir === 4 || dir === 5 || dir === 6) mask &= ~0x02; // Down
    if (dir === 6 || dir === 7 || dir === 8) mask &= ~0x04; // Left
    if (dir === 2 || dir === 3 || dir === 4) mask &= ~0x08; // Right
    if (trigA) mask &= ~0x10; // Trigger A
    if (trigB) mask &= ~0x20; // Trigger B
    return mask;
  }

  private readMusicRomByte(addr: number): number {
    const a16 = addr & 0xffff;
    if (a16 === 0x4000) return 0x41; // 'A' MSX ROM signature
    if (a16 === 0x4001) return 0x42; // 'B'
    if (a16 === 0x4002) return 0x10; // INIT vector low (&H4110)
    if (a16 === 0x4003) return 0x41; // INIT vector high
    // MSX-MUSIC (OPLL / YM2413) ROM identifier "APRLOPLL" at &H4018..&H401F ("OPLL" at &H401C)
    if (a16 >= 0x4018 && a16 <= 0x401f) {
      const sig = 'APRLOPLL';
      return sig.charCodeAt(a16 - 0x4018);
    }
    // OPLL BIOS jump table entries (&H4110..&H4122, 3-byte JP stubs)
    if (a16 >= 0x4110 && a16 <= 0x4124) {
      const off = (a16 - 0x4110) % 3;
      if (off === 0) return 0xc3; // JP opcode
      if (off === 1) return a16 & 0xff;
      return (a16 >> 8) & 0xff;
    }
    if (a16 === 0x7ff6) return this.opllControlReg & 0xff;
    return 0x00;
  }

  private readDiskRomByte(addr: number): number {
    const a16 = addr & 0xffff;
    if (a16 === 0x4000) return 0x41; // 'A' MSX ROM signature
    if (a16 === 0x4001) return 0x42; // 'B'
    return 0x00;
  }

  private readMapperSegment(seg: number, offset: number): number {
    const s = seg & BasicInterpreter.MAPPER_SEG_MASK;
    if (s === 0) return this.ram[0xc000 + offset];
    if (s === 1) return this.ram[0x8000 + offset];
    if (s === 2) return this.page1Ram[offset];
    if (s === 3) return this.page0Ram[offset];
    const bank = this.mapperExtraBanks.get(s);
    return bank ? bank[offset] : 0x00;
  }

  private writeMapperSegment(seg: number, offset: number, val: number): void {
    const s = seg & BasicInterpreter.MAPPER_SEG_MASK;
    if (s === 0) {
      const ramAddr = 0xc000 + offset;
      this.ram[ramAddr] = val;
      if (ramAddr >= 0xf39a && ramAddr <= 0xf3ad) {
        const idx = (ramAddr - 0xf39a) >> 1;
        this.defUsrAddrs[idx] =
          this.ram[0xf39a + idx * 2] | (this.ram[0xf39a + idx * 2 + 1] << 8);
      }
      return;
    }
    if (s === 1) {
      this.ram[0x8000 + offset] = val;
      return;
    }
    if (s === 2) {
      this.page1Ram[offset] = val;
      return;
    }
    if (s === 3) {
      this.page0Ram[offset] = val;
      return;
    }
    let bank = this.mapperExtraBanks.get(s);
    if (!bank) {
      bank = new Uint8Array(0x4000);
      this.mapperExtraBanks.set(s, bank);
    }
    bank[offset] = val;
  }

  private resetMapperAllocator(): void {
    this.mapperSegState.fill(0);
    // Segments 0..3 are system/TPA RAM (Pages 3, 2, 1, 0)
    this.mapperSegState[0] = 1;
    this.mapperSegState[1] = 1;
    this.mapperSegState[2] = 1;
    this.mapperSegState[3] = 1;
    this.memmanPage3PoolPtr = BasicInterpreter.MEMMAN_PAGE3_POOL_START;
    this.memmanPage3OverflowPtr = BasicInterpreter.MEMMAN_PAGE3_OVERFLOW_START;
    this.ensureMapperJumpTables();
  }

  private allocateMemmanPage3Ram(size: number): number | null {
    const req = Math.max(1, size & 0xffff);
    if (this.memmanPage3PoolPtr + req <= BasicInterpreter.MEMMAN_PAGE3_POOL_END) {
      const addr = this.memmanPage3PoolPtr;
      this.memmanPage3PoolPtr += req;
      this.ram.fill(0, addr, addr + req);
      return addr;
    }
    if (this.memmanPage3OverflowPtr + req <= BasicInterpreter.MEMMAN_PAGE3_OVERFLOW_END) {
      const addr = this.memmanPage3OverflowPtr;
      this.memmanPage3OverflowPtr += req;
      this.ram.fill(0, addr, addr + req);
      return addr;
    }
    return null;
  }

  private ensureMapperJumpTables(): void {
    // Populate 16-entry MSX-DOS2 / MEMMAN mapper jump table in Page 3 RAM (&HF2B0..&HF2DF)
    for (let i = 0; i < 16; i++) {
      const entryAddr = BasicInterpreter.MAPPER_JUMP_TABLE_ADDR + i * 3;
      this.ram[entryAddr] = 0xc3; // JP entryAddr (intercepted by handleSystemCall)
      this.ram[entryAddr + 1] = entryAddr & 0xff;
      this.ram[entryAddr + 2] = (entryAddr >> 8) & 0xff;
    }
    // Populate MEMMAN 2.4 fast-call / direct entry stubs in Page 3 RAM
    // (B=6 &HF2E0, B=8 &HF2E3, B=3 &HF2F4, B=1 &HF2F7, B=2 &HF2FA)
    for (const stubAddr of [
      BasicInterpreter.MEMMAN_FAST_CALL_ADDR,
      BasicInterpreter.MEMMAN_FAST_CALL_8_ADDR,
      BasicInterpreter.MEMMAN_FAST_CALL_3_ADDR,
      BasicInterpreter.MEMMAN_FAST_CALL_1_ADDR,
      BasicInterpreter.MEMMAN_FAST_CALL_2_ADDR,
    ]) {
      this.ram[stubAddr] = 0xc3; // JP stubAddr (intercepted by handleSystemCall)
      this.ram[stubAddr + 1] = stubAddr & 0xff;
      this.ram[stubAddr + 2] = (stubAddr >> 8) & 0xff;
    }
    this.syncMapperVarTable();
  }

  private getFreeMapperSegmentCount(): number {
    let free = 0;
    for (let i = 4; i < BasicInterpreter.MAPPER_TOTAL_SEGMENTS; i++) {
      if (this.mapperSegState[i] === 0) free++;
    }
    return free;
  }

  private syncMapperVarTable(): void {
    let free = 0;
    let sys = 0;
    let user = 0;
    for (let i = 0; i < BasicInterpreter.MAPPER_TOTAL_SEGMENTS; i++) {
      const st = this.mapperSegState[i];
      if (st === 0) free++;
      else if (st === 1) sys++;
      else user++;
    }
    const base = BasicInterpreter.MAPPER_VAR_TABLE_ADDR;
    this.ram[base + 0] = BasicInterpreter.MAPPER_PRIMARY_SLOT; // Primary mapper slot (Slot 3)
    this.ram[base + 1] = BasicInterpreter.MAPPER_TOTAL_SEGMENTS; // Total 16KB segments (32 = 512KB)
    this.ram[base + 2] = free; // Number of free segments
    this.ram[base + 3] = sys; // Number of system segments
    this.ram[base + 4] = user; // Number of user segments
    this.ram[base + 5] = 0x00;
    this.ram[base + 6] = 0x00;
    this.ram[base + 7] = 0x00;
    this.ram[base + 8] = 0x00; // End-of-table terminator
  }

  private allocateMapperSegment(isSystem: boolean): number | null {
    for (let i = 4; i < BasicInterpreter.MAPPER_TOTAL_SEGMENTS; i++) {
      if (this.mapperSegState[i] === 0) {
        this.mapperSegState[i] = isSystem ? 1 : 2;
        if (!this.mapperExtraBanks.has(i)) {
          this.mapperExtraBanks.set(i, new Uint8Array(0x4000));
        }
        this.syncMapperVarTable();
        return i;
      }
    }
    return null;
  }

  private freeMapperSegment(seg: number): boolean {
    const s = seg & 0xff;
    if (s < 4 || s >= BasicInterpreter.MAPPER_TOTAL_SEGMENTS || this.mapperSegState[s] === 0) {
      return false;
    }
    this.mapperSegState[s] = 0;
    this.syncMapperVarTable();
    return true;
  }

  private freeAllUserMapperSegments(): void {
    for (let i = 4; i < BasicInterpreter.MAPPER_TOTAL_SEGMENTS; i++) {
      if (this.mapperSegState[i] === 2) {
        this.mapperSegState[i] = 0;
      }
    }
    this.syncMapperVarTable();
  }

  private isCartRomAddr(addr: number): boolean {
    const a = addr & 0xffff;
    if (this.megaRom) {
      return a >= 0x4000 && a <= 0xbfff;
    }
    if (!this.cartRom) return false;
    return a >= this.cartRomStartAddr && a <= this.cartRomEndAddr;
  }

  private readCartRomByte(addr: number): number {
    const a = addr & 0xffff;
    if (this.megaRom) {
      return this.megaRom.read(a);
    }
    return this.cartRom ? this.cartRom[a] : 0xff;
  }

  /**
   * Z80 memory read supporting 4-page MSX slot banking via PPI &HA8,
   * MSX2 Memory Mapper (&HFC..&HFF) on Slot 3 RAM,
   * mounted MSX Cartridge ROM / MegaROM on Slot 2 (Pages 0..2),
   * and Secondary Slot Select Register at &HFFFF when the Page 3 primary slot is expanded.
   */
  private readZ80Memory(addr: number): number {
    const a = addr & 0xffff;
    if (a < 0x4000) {
      const p0Slot = this.primarySlotReg & 0x03;
      if (p0Slot === 0) return this.readBiosRomByte(a);
      if (p0Slot === 1) return this.readSubRomByte(a);
      if (p0Slot === 2 && this.isCartRomAddr(a)) return this.readCartRomByte(a);
      if (p0Slot === 3) return this.readMapperSegment(this.mapperRegs[0], a);
      return 0xff;
    }
    if (a < 0x8000) {
      const p1Slot = (this.primarySlotReg >> 2) & 0x03;
      if (p1Slot === 3) return this.readMapperSegment(this.mapperRegs[1], a - 0x4000);
      if (p1Slot === 0) return this.page1RamBloaded ? this.page1Ram[a - 0x4000] : this.ram[a];
      if (p1Slot === 1) return this.readMusicRomByte(a);
      if (p1Slot === 2) return this.isCartRomAddr(a) ? this.readCartRomByte(a) : this.readDiskRomByte(a);
      return 0xff;
    }
    if (a < 0xc000) {
      const p2Slot = (this.primarySlotReg >> 4) & 0x03;
      if (p2Slot === 3) return this.readMapperSegment(this.mapperRegs[2], a - 0x8000);
      if (p2Slot === 2 && this.isCartRomAddr(a)) return this.readCartRomByte(a);
      return 0xff;
    }
    if (a === 0xffff) {
      const p3Slot = (this.primarySlotReg >> 6) & 0x03;
      if ((this.ram[0xfcc1 + p3Slot] & 0x80) !== 0) {
        return (~this.secondarySlotRegs[p3Slot]) & 0xff;
      }
    }
    return this.readMapperSegment(this.mapperRegs[3], a - 0xc000);
  }

  private writeZ80Memory(addr: number, val: number): void {
    const a = addr & 0xffff;
    const v = val & 0xff;
    if (a < 0x4000) {
      const p0Slot = this.primarySlotReg & 0x03;
      if (p0Slot === 3) {
        this.writeMapperSegment(this.mapperRegs[0], a, v);
      }
      return;
    }
    if (a < 0x8000) {
      const p1Slot = (this.primarySlotReg >> 2) & 0x03;
      if (p1Slot === 3) {
        this.writeMapperSegment(this.mapperRegs[1], a - 0x4000, v);
        if (this.page1RamBloaded && (this.mapperRegs[1] & BasicInterpreter.MAPPER_SEG_MASK) === 2) {
          this.ram[a] = v;
        }
      } else if (p1Slot === 0 && this.page1RamBloaded) {
        this.page1Ram[a - 0x4000] = v;
        this.ram[a] = v;
      } else if (p1Slot === 1 && a === 0x7ff6) {
        this.opllControlReg = v;
      } else if (p1Slot === 2 && this.megaRom) {
        this.megaRom.write(a, v);
      }
      return;
    }
    if (a < 0xc000) {
      const p2Slot = (this.primarySlotReg >> 4) & 0x03;
      if (p2Slot === 3) {
        this.writeMapperSegment(this.mapperRegs[2], a - 0x8000, v);
      } else if (p2Slot === 2 && this.megaRom) {
        this.megaRom.write(a, v);
      }
      return;
    }
    if (a === 0xffff) {
      const p3Slot = (this.primarySlotReg >> 6) & 0x03;
      if ((this.ram[0xfcc1 + p3Slot] & 0x80) !== 0) {
        this.secondarySlotRegs[p3Slot] = v;
        return;
      }
    }
    this.writeMapperSegment(this.mapperRegs[3], a - 0xc000, v);
    if ((this.mapperRegs[3] & BasicInterpreter.MAPPER_SEG_MASK) !== 0) {
      return;
    }
    // Keep MSX system work area state in sync with Z80 RAM writes so syncSystemWorkAreaToRam()
    // never clobbers values written by loaders/runtimes (e.g. MSX-BACON storing its Page 1 slot ID in &HF3D3 MLTCOL).
    if (a === 0xfc9e) {
      this.timeTicks = (this.timeTicks & 0xff00) | v;
    } else if (a === 0xfc9f) {
      this.timeTicks = (this.timeTicks & 0x00ff) | (v << 8);
    } else if (a >= 0xf39a && a <= 0xf3ad) {
      const idx = (a - 0xf39a) >> 1;
      this.defUsrAddrs[idx] = this.ram[0xf39a + idx * 2] | (this.ram[0xf39a + idx * 2 + 1] << 8);
    } else if (a === 0xf3ae) {
      this.display.linl40 = v;
    } else if (a === 0xf3af) {
      this.display.linl32 = v;
    } else if (a === 0xf3b0) {
      this.display.textCols = v;
    } else if (a === 0xf3b1) {
      this.display.crtcnt = v;
    } else if (a >= 0xf3b3 && a <= 0xf3da) {
      const idx = (a - 0xf3b3) >> 1;
      const baseAddr = this.ram[0xf3b3 + idx * 2] | (this.ram[0xf3b3 + idx * 2 + 1] << 8);
      this.display.setBase(idx, baseAddr);
    } else if (a === 0xf3e9) {
      this.display.fgColor = v;
    } else if (a === 0xf3ea) {
      this.display.bgColor = v;
    } else if (a === 0xf3eb) {
      this.display.bdColor = v;
    } else if (a === 0xf922 || a === 0xf923) {
      const nambas = this.ram[0xf922] | (this.ram[0xf923] << 8);
      this.display.setPrintNameTableBase(nambas);
    } else if (a === 0xfaf5) {
      this.display.displayPage = v;
    } else if (a === 0xfaf6) {
      this.vramDiagAcpageMask |= 1 << (v & 0x07);
      if (this.display.screenMode >= 5) {
        this.display.setPage(undefined, v & 0x03, true);
      }
    } else if (a === 0xfb02) {
      this.display.setLogOpCode(v);
    } else if (a === 0xf3f8 || a === 0xf3f9 || a === 0xf3fa || a === 0xf3fb) {
      // Mirror Z80 KILBUF idioms (e.g. LD HL,(#F3F8) / LD (#F3FA),HL) into inkeyQueue
      const putPtr = this.ram[0xf3f8] | (this.ram[0xf3f9] << 8);
      const getPtr = this.ram[0xf3fa] | (this.ram[0xf3fb] << 8);
      if (getPtr === putPtr) {
        this.inkeyQueue = [];
      }
    }
  }

  private readIoPort(port: number): number {
    const p = port & 0xff;
    switch (p) {
      case 0x7c:
      case 0x7d:
        // MSX-MUSIC (YM2413 / OPLL) ports are write-only on real hardware
        return 0xff;
      case 0x98:
        return this.display.readVdpData();
      case 0x99:
        this.syncZ80RasterScanline();
        return this.display.readVdpStatus();
      case 0xa0:
      case 0xa1:
        // PSG address/data write-only ports return 0xFF on real MSX hardware
        return 0xff;
      case 0xa2:
        if (this.psgRegLatch === 14) {
          return this.readPsgJoypadPort();
        }
        return this.audio.getPsgRegister(this.psgRegLatch);
      case 0xa8:
        // 8255 PPI Port A: Primary Slot Select Register
        return this.primarySlotReg & 0xff;
      case 0xa9:
        // 8255 PPI Port B: Keyboard Matrix Column Input
        return this.readKeyMatrixRow(this.ppiPortC & 0x0f);
      case 0xaa:
        // 8255 PPI Port C: Keyboard Row (bits 0..3), Motor/CAS/CAPS/Click (bits 4..7)
        return this.ppiPortC & 0xff;
      case 0xab:
        // 8255 PPI Control Register (write-only on hardware)
        return 0xff;
      case 0xb0:
      case 0xc0:
      case 0xc1:
        // Unused / optional MSX-AUDIO (Y8950) ports return 0xFF when absent
        return 0xff;
      case 0xd8:
      case 0xda:
        // MSX Kanji ROM address-low ports are write-only on hardware
        return 0xff;
      case 0xd9: {
        // MSX Kanji ROM (JIS Level 1) data read with 5-bit byte counter wrap (real hardware)
        const addrBefore = this.kanji1Addr;
        const data = this.display.readKanjiRomByte(1, addrBefore);
        this.kanji1Addr = (this.kanji1Addr & 0x1ffe0) | ((this.kanji1Addr + 1) & 0x1f);
        this.debugLog.info(
          'IO',
          `漢字ROM JIS1 読込 (&HD9): addr=&H${addrBefore.toString(16).toUpperCase().padStart(5, '0')} -> ${hex8(data)}`,
          { dedupeKey: 'io-kanji1-read' }
        );
        return data;
      }
      case 0xdb: {
        // MSX Kanji ROM (JIS Level 2) data read with 5-bit byte counter wrap (real hardware)
        const addrBefore = this.kanji2Addr;
        const data = this.display.readKanjiRomByte(2, addrBefore);
        this.kanji2Addr = (this.kanji2Addr & 0x1ffe0) | ((this.kanji2Addr + 1) & 0x1f);
        this.debugLog.info(
          'IO',
          `漢字ROM JIS2 読込 (&HDB): addr=&H${addrBefore.toString(16).toUpperCase().padStart(5, '0')} -> ${hex8(data)}`,
          { dedupeKey: 'io-kanji2-read' }
        );
        return data;
      }
      case 0xfc:
      case 0xfd:
      case 0xfe:
      case 0xff:
        // MSX2 Memory Mapper (512KB = 32 segments; unused upper 3 bits read back as 1)
        return 0xe0 | (this.mapperRegs[p - 0xfc] & BasicInterpreter.MAPPER_SEG_MASK);
      default:
        this.debugLog.warn('IO', `未対応 I/O ポート読込: ${hex8(p)} (0xFFを返却)`, {
          pc: this.z80.pc,
          step: this.z80.stepCount,
          dedupeKey: `io-in|${p}`,
        });
        return 0xff;
    }
  }

  private writeIoPort(port: number, val: number): void {
    const p = port & 0xff;
    const v = val & 0xff;
    switch (p) {
      case 0x7c:
        this.opllRegLatch = v & 0x3f;
        if (!this.opllIoLogged) {
          this.opllIoLogged = true;
          this.debugLog.info('IO', 'MSX-MUSIC (YM2413/OPLL) I/Oポート接続 (&H7C/&H7D)', {
            pc: this.z80.pc,
            step: this.z80.stepCount,
            dedupeKey: 'io-opll-active',
          });
        }
        break;
      case 0x7d:
        if (!this.opllIoLogged) {
          this.opllIoLogged = true;
          this.debugLog.info('IO', 'MSX-MUSIC (YM2413/OPLL) I/Oポート接続 (&H7C/&H7D)', {
            pc: this.z80.pc,
            step: this.z80.stepCount,
            dedupeKey: 'io-opll-active',
          });
        }
        this.audio.setOpllRegister(this.opllRegLatch, v);
        break;
      case 0x98: {
        const curAddr = this.display.getVdpAddr();
        if (this.vramPortWriteCount === 0) {
          this.vramPortWriteStart = curAddr;
        }
        if (v === 0 && curAddr >= 0x10000 && curAddr < 0x18000) {
          this.display.setVramPage2ZeroContext(`P98_0(PC=${hex16(this.z80.pc)},AP=${this.ram[0xfaf6]})`);
        }
        this.vramPortWriteCount++;
        this.display.writeVdpData(v);
        break;
      }
      case 0x99: {
        this.syncZ80RasterScanline();
        const deferRender = this.activeZ80Task !== null || this.z80RasterSliceActive;
        const res = this.display.writeVdpControl(v, deferRender);
        if (res) {
          if (res.kind === 'reg') {
            this.flushVramWriteSummary();
            if (res.reg === 14) {
              this.vramDiagR14Mask |= 1 << (res.val & 0x07);
            } else if (res.reg === 46) {
              this.vramDiagCmdMask |= 1 << ((res.val >> 4) & 0x0f);
            }
            this.debugLog.info('VDP', `VDP R#${res.reg} = ${hex8(res.val)} (ポート&H99)`, {
              pc: this.z80.pc,
              dedupeKey: `vdp-reg|${res.reg}|${res.val}`,
            });
          } else if (res.kind === 'writeAddr' || res.kind === 'readAddr') {
            this.flushVramWriteSummary();
          }
        }
        break;
      }
      case 0x9a: {
        const deferRender = this.status === 'RUNNING' && !this.activeZ80Task;
        const palRes = this.display.writeVdpPalette(v, deferRender);
        if (palRes) {
          this.paletteChangedThisStep = true;
          this.debugLog.info(
            'VDP',
            `パレット[${palRes.idx}] = RGB(${palRes.r7},${palRes.g7},${palRes.b7}) (ポート&H9A)`,
            {
              dedupeKey: `vdp-pal|${palRes.idx}|${palRes.r7}|${palRes.g7}|${palRes.b7}`,
            }
          );
        }
        break;
      }
      case 0x9b: {
        this.syncZ80RasterScanline();
        const indirectReg = this.display.getVdp(17) & 0x3f;
        if (indirectReg === 14) {
          this.flushVramWriteSummary();
          this.vramDiagR14Mask |= 1 << (v & 0x07);
        } else if (indirectReg === 46) {
          const dx = this.display.getVdp(36) | ((this.display.getVdp(37) & 0x01) << 8);
          const dy = this.display.getVdp(38) | ((this.display.getVdp(39) & 0x03) << 8);
          const nx = this.display.getVdp(40) | ((this.display.getVdp(41) & 0x01) << 8);
          const ny = this.display.getVdp(42) | ((this.display.getVdp(43) & 0x03) << 8);
          const clr = this.display.getVdp(44);
          const arg = this.display.getVdp(45);
          this.display.setVramPage2ZeroContext(
            `CMD(${hex8(v)},PC=${hex16(this.z80.pc)},D=${dx},${dy},N=${nx}x${ny},C=${hex8(clr)},A=${hex8(arg)})`
          );
        }
        const cmdInfo = this.display.writeVdpIndirect(
          v,
          this.activeZ80Task !== null || this.z80RasterSliceActive
        );
        if (cmdInfo && cmdInfo.cmd !== 0) {
          this.vramDiagCmdMask |= 1 << (cmdInfo.cmd & 0x0f);
          const cmdNames: Record<number, string> = {
            4: 'POINT',
            5: 'PSET',
            6: 'SRCH',
            7: 'LINE',
            8: 'LMMV',
            9: 'LMMM',
            10: 'LMCM',
            11: 'LMMC',
            12: 'HMMV',
            13: 'HMMM',
            14: 'YMMM',
            15: 'HMMC',
          };
          const name = cmdNames[cmdInfo.cmd] ?? `CMD${cmdInfo.cmd}`;
          const sp = cmdInfo.sy >> 8;
          const dp = cmdInfo.dy >> 8;
          this.vramDiagCmdDstPageMask |= 1 << (dp & 0x03);
          this.debugLog.info(
            'VDP',
            `VDP ${name} (LO=${cmdInfo.lo} P${sp}->P${dp} S=${cmdInfo.sx},${cmdInfo.sy} D=${cmdInfo.dx},${cmdInfo.dy} N=${cmdInfo.nx}x${cmdInfo.ny} ARG=${hex8(cmdInfo.arg)})`,
            {
              pc: this.z80.pc,
              dedupeKey: `vdp-cmd|${cmdInfo.cmd}|${cmdInfo.lo}|${sp}|${dp}`,
            }
          );
          if ((cmdInfo.cmd === 9 || cmdInfo.cmd === 13) && sp >= 2) {
            const [p0Nz, p1Nz, p2Nz, p3Nz] = this.display.getVramPageNonZeroCounts();
            if ((sp === 2 && p2Nz === 0) || (sp === 3 && p3Nz === 0)) {
              const banks = this.megaRom ? this.megaRom.getBanks().join(',') : 'none';
              const p2Diag = this.display.getVramPage2Diagnostics();
              this.debugLog.warn(
                'VDP',
                `VDP ${name} 転送元 Page ${sp} が空です (VRAM非0バイト: P0=${p0Nz} P1=${p1Nz} P2=${p2Nz} P3=${p3Nz})`,
                {
                  pc: this.z80.pc,
                  detail: `SCR=${this.display.screenMode} R14=${hex8(this.display.getVdp(14))} ACPAGE=${this.ram[0xfaf6]} &HA8=${hex8(this.primarySlotReg)} BANKS=[${banks}] HIST(R14=${hex8(this.vramDiagR14Mask)} AP=${hex8(this.vramDiagAcpageMask)} CMD=${hex16(this.vramDiagCmdMask)} DP=${hex8(this.vramDiagCmdDstPageMask)} BIOS=${hex8(this.vramDiagBiosMask)} SUB=${hex8(this.vramDiagSubRomMask)} NST_AP=${hex8(this.vramDiagNstwrtApMask)} NST_A=${hex8(this.vramDiagNstwrtAMask)} NST_P=${hex8(this.vramDiagNstwrtPairs)} CLS=${this.vramDiagClsCount}@${hex16(this.vramDiagLastClsPc)} P2W=${p2Diag.nonZeroWrites} P2Z=${p2Diag.zeroOverwrites} P2SRC=${p2Diag.lastZeroSource})`,
                  dedupeKey: `vdp-empty-src-page|${sp}`,
                }
              );
            }
          }
        }
        break;
      }
      case 0xa0:
        this.psgRegLatch = v & 0x0f;
        break;
      case 0xa1: {
        const stepOff = this.z80RasterSliceActive
          ? Math.max(0, this.z80.stepCount - this.z80RasterSliceStartStep)
          : undefined;
        this.audio.setPsgRegister(this.psgRegLatch, v, stepOff);
        if (this.psgRegLatch === 15) {
          this.onPsgReg15Write(v);
        }
        break;
      }
      case 0xa8:
        // 8255 PPI Port A: Primary Slot Select Register
        this.primarySlotReg = v;
        break;
      case 0xa9:
        // 8255 PPI Port B is input-only on MSX; ignore writes
        break;
      case 0xaa: {
        // 8255 PPI Port C: bits 0..3 = keyboard row, bit 7 = 1-bit key-click/PCM speaker
        const prevBit7 = (this.ppiPortC >> 7) & 1;
        this.ppiPortC = v;
        const nextBit7 = (v >> 7) & 1;
        if (nextBit7 !== prevBit7) {
          const stepOff = this.z80RasterSliceActive
            ? Math.max(0, this.z80.stepCount - this.z80RasterSliceStartStep)
            : undefined;
          this.audio.recordPpiSpeakerBit(nextBit7, stepOff);
        }
        break;
      }
      case 0xab:
        // 8255 PPI Control Register: bit 7=0 performs single-bit set/reset on Port C (&HAA)
        if ((v & 0x80) === 0) {
          const bit = (v >> 1) & 0x07;
          const prevBit7 = (this.ppiPortC >> 7) & 1;
          if ((v & 0x01) !== 0) {
            this.ppiPortC = (this.ppiPortC | (1 << bit)) & 0xff;
          } else {
            this.ppiPortC = (this.ppiPortC & ~(1 << bit)) & 0xff;
          }
          if (bit === 7) {
            const nextBit7 = (this.ppiPortC >> 7) & 1;
            if (nextBit7 !== prevBit7) {
              const stepOff = this.z80RasterSliceActive
                ? Math.max(0, this.z80.stepCount - this.z80RasterSliceStartStep)
                : undefined;
              this.audio.recordPpiSpeakerBit(nextBit7, stepOff);
            }
          }
        } else {
          this.ppiControl = v;
        }
        break;
      case 0xb0:
      case 0xc0:
      case 0xc1:
        // Unused / optional MSX-AUDIO (Y8950) ports; ignore cleanly when absent
        break;
      case 0xd8:
        // MSX Kanji ROM (JIS Level 1) address low: bits 5..0 -> A10..A5, resets A4..A0 to 0
        this.kanji1Addr = (this.kanji1Addr & 0x1f800) | ((v & 0x3f) << 5);
        break;
      case 0xd9:
        // MSX Kanji ROM (JIS Level 1) address high: bits 5..0 -> A16..A11, resets A4..A0 to 0
        this.kanji1Addr = (this.kanji1Addr & 0x007e0) | ((v & 0x3f) << 11);
        break;
      case 0xda:
        // MSX Kanji ROM (JIS Level 2) address low: bits 5..0 -> A10..A5, resets A4..A0 to 0
        this.kanji2Addr = (this.kanji2Addr & 0x1f800) | ((v & 0x3f) << 5);
        break;
      case 0xdb:
        // MSX Kanji ROM (JIS Level 2) address high: bits 5..0 -> A16..A11, resets A4..A0 to 0
        this.kanji2Addr = (this.kanji2Addr & 0x007e0) | ((v & 0x3f) << 11);
        break;
      case 0xfc:
      case 0xfd:
      case 0xfe:
      case 0xff:
        // MSX2 Memory Mapper: select 16KB RAM segment (0..31) for Page 0..3
        this.mapperRegs[p - 0xfc] = v & BasicInterpreter.MAPPER_SEG_MASK;
        break;
      default:
        this.debugLog.warn('IO', `未対応 I/O ポート書込: ${hex8(p)} <- ${hex8(v)}`, {
          pc: this.z80.pc,
          step: this.z80.stepCount,
          dedupeKey: `io-out|${p}`,
        });
        break;
    }
  }

  private biosFontRom: Uint8Array | null = null;

  private readBiosRomByte(addr: number): number {
    const a16 = addr & 0xffff;
    if (a16 >= 0x1bbf && a16 < 0x23bf) {
      if (!this.biosFontRom) {
        this.biosFontRom = new Uint8Array(256 * 8);
        fillBuiltinFontRom(this.biosFontRom, 0);
      }
      return this.biosFontRom[a16 - 0x1bbf];
    }
    switch (a16) {
      case 0x0000: // Main ROM CHKRAM entry (DI)
        return 0xf3;
      case 0x0001: // JP opcode
        return 0xc3;
      case 0x0004: // CGTABL low (&H1BBF: 2KB MSX ROM 8x8 character font)
        return 0xbf;
      case 0x0005: // CGTABL high
        return 0x1b;
      case 0x0006: // VDP.DR: VDP read data port base
      case 0x0007: // VDP.DW: VDP write data port base
        return 0x98;
      case 0x002b: // MSX ROM version / 60Hz NTSC / Japanese charset
        return 0x00;
      case 0x002c: // Keyboard / BASIC version
        return 0x00;
      case 0x002d: // MSX version ID (0=MSX1, 1=MSX2, 2=MSX2+)
        return 0x02;
      case 0x39ca: // STMDSP[BLOAD (&HCF)] low -> &H6E92
        return 0x92;
      case 0x39cb: // STMDSP[BLOAD (&HCF)] high -> &H6E92
        return 0x6e;
      default:
        return this.ram[a16];
    }
  }

  private readSubRomByte(addr: number): number {
    const a16 = addr & 0xffff;
    switch (a16) {
      case 0x0000: // MSX2 Sub-ROM signature 'C'
        return 0x43;
      case 0x0001: // MSX2 Sub-ROM signature 'D'
        return 0x44;
      case 0x002b:
        return 0x00;
      case 0x002c:
        return 0x00;
      case 0x002d:
        return 0x02;
      case 0x0085: // DOGRPH (LINE)
      case 0x0089: // GRPPRT
      case 0x008d: // SCALXY
      case 0x0091: // MAPXYC
      case 0x0095: // READC
      case 0x0099: // SETC
      case 0x009d: // NSETCX
      case 0x00a1: // GTASPC
      case 0x00a5: // PNTINI
      case 0x00a9: // SCANR
      case 0x00ad: // SCANL
      case 0x00c9: // NVBXLN (box outline)
      case 0x00cd: // NVBXFL (filled box)
      case 0x00d1: // CHGMOD
      case 0x00d5: // INITXT
      case 0x00d9: // INIT32
      case 0x00dd: // INIGRP
      case 0x00e1: // INIMLT
      case 0x00e5: // SETTXT
      case 0x00e9: // SETT32
      case 0x00ed: // SETGRP
      case 0x00f1: // SETMLT
      case 0x00f5: // CLRSPR
      case 0x00f9: // CALPAT
      case 0x00fd: // CALATR
      case 0x0101: // GSPSIZ
      case 0x0105: // GETPAT
      case 0x0109: // NWRVRM
      case 0x010b: // KNJPRT
      case 0x010d: // NRDVRM
      case 0x0111: // CHGCLR (MSX2 Sub-ROM)
      case 0x0115: // CLSSUB (MSX2 Sub-ROM)
      case 0x0119: // DSPFNK
      case 0x011d: // WRTVDP (legacy alias)
      case 0x0121: // VDPSTA (legacy alias)
      case 0x012d: // WRTVDP (MSX2 Sub-ROM)
      case 0x0131: // VDPSTA (MSX2 Sub-ROM)
      case 0x013d: // SETPAG (MSX2 Sub-ROM)
      case 0x0141: // INIPLT
      case 0x0145: // RSTPLT
      case 0x0149: // GETPLT
      case 0x014d: // SETPLT
      case 0x017d: // BEEP
      case 0x0191: // BLTVV
      case 0x0195: // BLTVM
      case 0x0199: // BLTMV
      case 0x01ad: // NEWPAD
      case 0x01b5: // CHGMDP
      case 0x01f5: // REDCLK
      case 0x01f9: // WRTCLK
        return 0xc3; // JP opcode
      default:
        return 0x00;
    }
  }

  private readFcbPattern(cpu: Z80Cpu, fcbAddr: number): { name8: string; ext3: string; full: string } {
    let name8 = '';
    let ext3 = '';
    for (let i = 0; i < 8; i++) {
      const ch = cpu.read8((fcbAddr + 1 + i) & 0xffff) & 0x7f;
      name8 += String.fromCharCode(ch >= 0x20 ? ch : 0x20);
    }
    for (let i = 0; i < 3; i++) {
      const ch = cpu.read8((fcbAddr + 9 + i) & 0xffff) & 0x7f;
      ext3 += String.fromCharCode(ch >= 0x20 ? ch : 0x20);
    }
    const nTrim = name8.trimEnd();
    const eTrim = ext3.trimEnd();
    const full = eTrim ? `${nTrim}.${eTrim}` : nTrim;
    return { name8: name8.toUpperCase(), ext3: ext3.toUpperCase(), full: full.toUpperCase() };
  }

  private getVirtualDiskFileBytes(filename: string): Uint8Array | null {
    const bin = this.getBinFile(filename);
    if (bin) return bin.bytes;
    const norm = normalizeBinFilename(filename);
    if (!norm) return null;
    for (const [k, v] of this.virtualFiles) {
      if (k.toUpperCase() === norm.toUpperCase()) {
        const out = new Uint8Array(v.length);
        for (let i = 0; i < v.length; i++) out[i] = v.charCodeAt(i) & 0xff;
        return out;
      }
    }
    return null;
  }

  private matchFcbWildcard(pattern8: string, pattern3: string, filename: string): boolean {
    const upper = filename.toUpperCase();
    const dot = upper.lastIndexOf('.');
    const base = (dot >= 0 ? upper.slice(0, dot) : upper).slice(0, 8).padEnd(8, ' ');
    const ext = (dot >= 0 ? upper.slice(dot + 1) : '').slice(0, 3).padEnd(3, ' ');
    for (let i = 0; i < 8; i++) {
      if (pattern8[i] !== '?' && pattern8[i] !== base[i]) return false;
    }
    for (let i = 0; i < 3; i++) {
      if (pattern3[i] !== '?' && pattern3[i] !== ext[i]) return false;
    }
    return true;
  }

  private writeBdosDirEntry(cpu: Z80Cpu, dta: number, filename: string, size: number): void {
    const upper = filename.toUpperCase();
    const dot = upper.lastIndexOf('.');
    const base = (dot >= 0 ? upper.slice(0, dot) : upper).slice(0, 8).padEnd(8, ' ');
    const ext = (dot >= 0 ? upper.slice(dot + 1) : '').slice(0, 3).padEnd(3, ' ');
    for (let i = 0; i < 32; i++) cpu.write8((dta + i) & 0xffff, 0);
    cpu.write8(dta, 0x00); // drive A:
    for (let i = 0; i < 8; i++) cpu.write8((dta + 1 + i) & 0xffff, base.charCodeAt(i) & 0xff);
    for (let i = 0; i < 3; i++) cpu.write8((dta + 9 + i) & 0xffff, ext.charCodeAt(i) & 0xff);
    cpu.write8((dta + 12) & 0xffff, 0x20); // archive attribute
    cpu.write8((dta + 28) & 0xffff, size & 0xff);
    cpu.write8((dta + 29) & 0xffff, (size >> 8) & 0xff);
    cpu.write8((dta + 30) & 0xffff, (size >> 16) & 0xff);
    cpu.write8((dta + 31) & 0xffff, (size >> 24) & 0xff);
  }

  private parseBdosTokenTo83(token: string): { drive: number; name8: string; ext3: string } {
    let s = token.trim().toUpperCase();
    let drive = 0;
    if (/^[A-H]:/.test(s)) {
      drive = s.charCodeAt(0) - 0x40;
      s = s.slice(2);
    }
    const lastSep = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
    if (lastSep >= 0) s = s.slice(lastSep + 1);
    const dot = s.indexOf('.');
    const rawBase = dot >= 0 ? s.slice(0, dot) : s;
    const rawExt = dot >= 0 ? s.slice(dot + 1) : '';
    const expandWild = (part: string, len: number): string => {
      let out = '';
      for (let i = 0; i < part.length && out.length < len; i++) {
        if (part[i] === '*') {
          out = out.padEnd(len, '?');
          break;
        }
        out += part[i];
      }
      return out.padEnd(len, ' ');
    };
    return { drive, name8: expandWild(rawBase, 8), ext3: expandWild(rawExt, 3) };
  }

  private writeBdosFcbToPage0(fcbAddr: number, token: string): void {
    const { drive, name8, ext3 } = this.parseBdosTokenTo83(token);
    this.page0Ram[fcbAddr] = drive & 0xff;
    for (let i = 0; i < 8; i++) this.page0Ram[fcbAddr + 1 + i] = name8.charCodeAt(i) & 0xff;
    for (let i = 0; i < 3; i++) this.page0Ram[fcbAddr + 9 + i] = ext3.charCodeAt(i) & 0xff;
  }

  private recordBdosConsoleByte(code: number): void {
    const c = code & 0xff;
    if (c === 0x0a) {
      this.flushBdosConsoleLog();
      return;
    }
    if (c === 0x0d || c === 0x00 || c === 0x07) return;
    if (c === 0x08) {
      if (this.bdosConsoleLineBuf.length > 0) {
        this.bdosConsoleLineBuf = this.bdosConsoleLineBuf.slice(0, -1);
      }
      return;
    }
    if (c === 0x09) {
      this.bdosConsoleLineBuf += ' ';
    } else if (c >= 0x20 && c < 0x7f) {
      this.bdosConsoleLineBuf += String.fromCharCode(c);
    } else if (c >= 0xa1 && c <= 0xdf) {
      this.bdosConsoleLineBuf += String.fromCharCode(0xff61 + (c - 0xa1));
    } else if (c >= 0x80) {
      this.bdosConsoleLineBuf += `[${c.toString(16).toUpperCase().padStart(2, '0')}]`;
    }
    if (this.bdosConsoleLineBuf.length >= 120) {
      this.flushBdosConsoleLog();
    }
  }

  private flushBdosConsoleLog(): void {
    const text = this.bdosConsoleLineBuf.trimEnd();
    this.bdosConsoleLineBuf = '';
    if (text.length > 0) {
      this.debugLog.info('BIOS', `BDOS CONOUT: "${text}"`);
    }
  }

  private readBdosAsciiz(cpu: Z80Cpu, addr: number, maxLen = 128): string {
    let out = '';
    for (let i = 0; i < maxLen; i++) {
      const ch = cpu.read8((addr + i) & 0xffff);
      if (ch === 0x00) break;
      out += String.fromCharCode(ch);
    }
    return out;
  }

  private normalizeBdosPath(rawPath: string): string {
    let s = rawPath.trim();
    if (/^[A-Za-z]:/.test(s)) s = s.slice(2);
    const lastSep = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
    if (lastSep >= 0) s = s.slice(lastSep + 1);
    return s.toUpperCase();
  }

  private collectBdosWildcardMatches(
    name8: string,
    ext3: string
  ): Array<{ name: string; bytes: Uint8Array }> {
    const matches: Array<{ name: string; bytes: Uint8Array }> = [];
    const seen = new Set<string>();
    for (const f of this.binFiles.values()) {
      if (this.matchFcbWildcard(name8, ext3, f.name)) {
        matches.push({ name: f.name, bytes: f.bytes });
        seen.add(f.name.toUpperCase());
      }
    }
    for (const [k, v] of this.virtualFiles) {
      if (!seen.has(k.toUpperCase()) && this.matchFcbWildcard(name8, ext3, k)) {
        const out = new Uint8Array(v.length);
        for (let i = 0; i < v.length; i++) out[i] = v.charCodeAt(i) & 0xff;
        matches.push({ name: k, bytes: out });
        seen.add(k.toUpperCase());
      }
    }
    for (const f of this.romDiskFiles.values()) {
      if (!seen.has(f.name.toUpperCase()) && this.matchFcbWildcard(name8, ext3, f.name)) {
        matches.push({ name: f.name, bytes: f.bytes });
        seen.add(f.name.toUpperCase());
      }
    }
    if (this.romDiskVolume) {
      for (const e of this.romDiskVolume.entries) {
        if (!seen.has(e.name.toUpperCase()) && this.matchFcbWildcard(name8, ext3, e.name)) {
          matches.push({ name: e.name, bytes: new Uint8Array(e.fileSize) });
          seen.add(e.name.toUpperCase());
        }
      }
    }
    return matches;
  }

  private writeBdosFib(cpu: Z80Cpu, fibAddr: number, filename: string, size: number): void {
    for (let i = 0; i < 64; i++) cpu.write8((fibAddr + i) & 0xffff, 0);
    cpu.write8(fibAddr, 0xff); // FIB signature
    const upper = filename.toUpperCase().slice(0, 12);
    for (let i = 0; i < upper.length; i++) {
      cpu.write8((fibAddr + 1 + i) & 0xffff, upper.charCodeAt(i) & 0xff);
    }
    cpu.write8((fibAddr + 1 + upper.length) & 0xffff, 0x00); // NUL terminator
    cpu.write8((fibAddr + 14) & 0xffff, 0x20); // archive attribute
    cpu.write8((fibAddr + 21) & 0xffff, size & 0xff);
    cpu.write8((fibAddr + 22) & 0xffff, (size >> 8) & 0xff);
    cpu.write8((fibAddr + 23) & 0xffff, (size >> 16) & 0xff);
    cpu.write8((fibAddr + 24) & 0xffff, (size >> 24) & 0xff);
    cpu.write8((fibAddr + 25) & 0xffff, 0x00); // drive A:
  }

  private writeVirtualDiskBytes(filename: string, data: Uint8Array): void {
    const key = normalizeBinFilename(filename) || filename.toUpperCase();
    let s = '';
    for (let i = 0; i < data.length; i++) s += String.fromCharCode(data[i] & 0xff);
    this.virtualFiles.set(key, s);
  }

  private handleBdosCall(cpu: Z80Cpu): 'handled' | 'return_to_host' | 'wait' {
    const fn = cpu.c & 0xff;
    this.bdosCallStats.set(fn, (this.bdosCallStats.get(fn) ?? 0) + 1);
    switch (fn) {
      case 0x00: // TERM0: program terminate
        this.flushBdosConsoleLog();
        this.debugLog.info('BIOS', 'BDOS TERM0 (&H00) でプログラム終了', {
          pc: cpu.pc,
          step: cpu.stepCount,
        });
        this.comProgramRunning = false;
        return 'return_to_host';
      case 0x01: { // CONIN: wait for key, echo to console, return in A & L
        if (this.inkeyQueue.length === 0) {
          if (this.breakPressed || this.status === 'STOPPED') {
            this.waitingForBlockingKey = false;
            cpu.a = 0;
            cpu.l = 0;
            cpu.f = (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) | FLAG_Z;
            return 'handled';
          }
          this.waitingForBlockingKey = true;
          return 'wait';
        }
        this.waitingForBlockingKey = false;
        const ch = this.inkeyQueue.shift();
        this.syncKeyBufToRam();
        const code = ch ? toMsxCharCode(ch) & 0xff : 0;
        if (code === 0x07) this.audio.playBeep();
        else if (code >= 0x20 || code === 0x0d || code === 0x0a || code === 0x08) {
          this.display.putCharCode(code);
        }
        cpu.a = code;
        cpu.l = code;
        cpu.f = (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) | (code === 0 ? FLAG_Z : code & FLAG_S);
        return 'handled';
      }
      case 0x02: // CONOUT: E = char
        if (cpu.e === 0x07) this.audio.playBeep();
        else {
          this.display.putCharCode(cpu.e);
          this.recordBdosConsoleByte(cpu.e);
        }
        return 'handled';
      case 0x06: { // DIRIO: E = 0xFF -> non-blocking read, 0xFE -> status, 0xFD -> blocking read, else output E
        const eVal = cpu.e & 0xff;
        if (eVal === 0xff) {
          this.lastInkeyPollTick = this.hostFrameTicks;
          if (this.inkeyQueue.length > 0) {
            const ch = this.inkeyQueue.shift();
            this.syncKeyBufToRam();
            const code = ch ? toMsxCharCode(ch) & 0xff : 0;
            cpu.a = code;
            cpu.l = code;
            cpu.f = (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) | (code === 0 ? FLAG_Z : code & FLAG_S);
          } else {
            cpu.a = 0;
            cpu.l = 0;
            cpu.f = (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) | FLAG_Z;
          }
        } else if (eVal === 0xfe) {
          this.lastInkeyPollTick = this.hostFrameTicks;
          const ready = this.inkeyQueue.length > 0 ? 0xff : 0x00;
          cpu.a = ready;
          cpu.l = ready;
          cpu.f = (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) | (ready === 0 ? FLAG_Z : FLAG_S);
        } else if (eVal === 0xfd) {
          if (this.inkeyQueue.length === 0) {
            if (this.breakPressed || this.status === 'STOPPED') {
              this.waitingForBlockingKey = false;
              cpu.a = 0;
              cpu.l = 0;
              cpu.f = (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) | FLAG_Z;
              return 'handled';
            }
            this.waitingForBlockingKey = true;
            return 'wait';
          }
          this.waitingForBlockingKey = false;
          const ch = this.inkeyQueue.shift();
          this.syncKeyBufToRam();
          const code = ch ? toMsxCharCode(ch) & 0xff : 0;
          cpu.a = code;
          cpu.l = code;
          cpu.f = (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) | (code === 0 ? FLAG_Z : code & FLAG_S);
        } else {
          if (eVal === 0x07) this.audio.playBeep();
          else {
            this.display.putCharCode(eVal);
            this.recordBdosConsoleByte(eVal);
          }
        }
        return 'handled';
      }
      case 0x07: // DIRIN: direct console input without echo
      case 0x08: { // INNOE: console input without echo
        if (this.inkeyQueue.length === 0) {
          if (this.breakPressed || this.status === 'STOPPED') {
            this.waitingForBlockingKey = false;
            cpu.a = 0;
            cpu.l = 0;
            cpu.f = (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) | FLAG_Z;
            return 'handled';
          }
          this.waitingForBlockingKey = true;
          return 'wait';
        }
        this.waitingForBlockingKey = false;
        const ch = this.inkeyQueue.shift();
        this.syncKeyBufToRam();
        const code = ch ? toMsxCharCode(ch) & 0xff : 0;
        cpu.a = code;
        cpu.l = code;
        cpu.f = (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) | (code === 0 ? FLAG_Z : code & FLAG_S);
        return 'handled';
      }
      case 0x09: { // STROUT: DE = '$'-terminated string
        let p = cpu.de & 0xffff;
        for (let i = 0; i < 4096; i++) {
          const ch = cpu.read8(p);
          if (ch === 0x24 || ch === 0x00) break;
          this.display.putCharCode(ch);
          this.recordBdosConsoleByte(ch);
          p = (p + 1) & 0xffff;
        }
        this.flushBdosConsoleLog();
        return 'handled';
      }
      case 0x0a: { // BUFIN: buffered line input (DE = [maxLen, actualLen, chars...])
        const bufAddr = cpu.de & 0xffff;
        const maxLen = cpu.read8(bufAddr);
        if (this.inkeyQueue.length === 0) {
          if (this.breakPressed || this.status === 'STOPPED') {
            this.waitingForBlockingKey = false;
            cpu.write8((bufAddr + 1) & 0xffff, 0);
            return 'handled';
          }
          this.waitingForBlockingKey = true;
          return 'wait';
        }
        this.waitingForBlockingKey = false;
        let len = 0;
        while (this.inkeyQueue.length > 0 && len < maxLen) {
          const ch = this.inkeyQueue.shift()!;
          const code = toMsxCharCode(ch) & 0xff;
          if (code === 0x0d || code === 0x0a) break;
          cpu.write8((bufAddr + 2 + len) & 0xffff, code);
          this.display.putCharCode(code);
          len++;
        }
        this.syncKeyBufToRam();
        cpu.write8((bufAddr + 1) & 0xffff, len & 0xff);
        cpu.write8((bufAddr + 2 + len) & 0xffff, 0x0d);
        this.display.putCharCode(0x0d);
        this.display.putCharCode(0x0a);
        return 'handled';
      }
      case 0x0b: { // CONST: console status -> A = L = 0xFF if key ready else 0x00
        this.lastInkeyPollTick = this.hostFrameTicks;
        const ready = this.inkeyQueue.length > 0 ? 0xff : 0x00;
        cpu.a = ready;
        cpu.l = ready;
        cpu.f = (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) | (ready === 0 ? FLAG_Z : FLAG_S);
        return 'handled';
      }
      case 0x0c: // CPMVER: CP/M 2.2 compatible version
        cpu.hl = 0x0022;
        cpu.a = 0x22;
        cpu.b = 0x00;
        return 'handled';
      case 0x0d: // DSKRST: disk reset
        this.bdosDtaAddr = 0x0080;
        cpu.a = 0x00;
        return 'handled';
      case 0x0e: // SELDSK: E = drive -> A = number of drives
        cpu.a = 1;
        return 'handled';
      case 0x0f: { // FOPEN: DE = FCB -> A = 0 (ok) / 0xFF (not found)
        const fcb = cpu.de & 0xffff;
        const { full } = this.readFcbPattern(cpu, fcb);
        const bytes = this.getVirtualDiskFileBytes(full);
        if (!bytes) {
          this.bdosLastError = 0xd7;
          cpu.a = 0xff;
          this.debugLog.warn('DISK', `BDOS FOPEN "${full}" -> 見つかりません (&HFF)`, {
            dedupeKey: `bdos-fopen-miss|${full}`,
          });
          return 'handled';
        }
        const sz = bytes.length;
        if (cpu.read8(fcb) === 0) cpu.write8(fcb, 1); // drive A:
        cpu.write8((fcb + 12) & 0xffff, 0); // current block lo
        cpu.write8((fcb + 13) & 0xffff, 0); // current block hi
        cpu.write8((fcb + 14) & 0xffff, 128); // record size lo (default 128)
        cpu.write8((fcb + 15) & 0xffff, 0); // record size hi
        cpu.write8((fcb + 16) & 0xffff, sz & 0xff);
        cpu.write8((fcb + 17) & 0xffff, (sz >> 8) & 0xff);
        cpu.write8((fcb + 18) & 0xffff, (sz >> 16) & 0xff);
        cpu.write8((fcb + 19) & 0xffff, (sz >> 24) & 0xff);
        cpu.write8((fcb + 32) & 0xffff, 0); // current record
        this.bdosLastError = 0;
        cpu.a = 0x00;
        this.debugLog.info('DISK', `BDOS FOPEN "${full}" (${sz}B)`, {
          dedupeKey: `bdos-fopen|${full}`,
        });
        return 'handled';
      }
      case 0x10: // FCLOSE: DE = FCB -> A = 0
        cpu.a = 0x00;
        return 'handled';
      case 0x11: { // SFIRST: DE = FCB -> A = 0 / 0xFF
        const fcb = cpu.de & 0xffff;
        const { name8, ext3, full } = this.readFcbPattern(cpu, fcb);
        const matches = this.collectBdosWildcardMatches(name8, ext3);
        this.bdosSearchMatches = matches;
        this.bdosSearchIndex = 0;
        this.debugLog.info('DISK', `BDOS SFIRST "${full}" -> ${matches.length}件`, {
          dedupeKey: `bdos-sfirst|${full}`,
        });
        if (matches.length === 0) {
          this.bdosLastError = 0xd7;
          cpu.a = 0xff;
          return 'handled';
        }
        const first = matches[this.bdosSearchIndex++];
        this.writeBdosDirEntry(cpu, this.bdosDtaAddr, first.name, first.bytes.length);
        this.bdosLastError = 0;
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x12: { // SNEXT -> A = 0 / 0xFF
        if (this.bdosSearchIndex >= this.bdosSearchMatches.length) {
          cpu.a = 0xff;
          return 'handled';
        }
        const next = this.bdosSearchMatches[this.bdosSearchIndex++];
        this.writeBdosDirEntry(cpu, this.bdosDtaAddr, next.name, next.bytes.length);
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x13: { // FDEL: DE = FCB -> delete file from virtualFiles
        const fcb = cpu.de & 0xffff;
        const { full } = this.readFcbPattern(cpu, fcb);
        const key = normalizeBinFilename(full);
        if (key && this.virtualFiles.has(key)) {
          this.virtualFiles.delete(key);
          cpu.a = 0x00;
        } else {
          cpu.a = 0xff;
        }
        return 'handled';
      }
      case 0x14: { // RDSEQ: DE = FCB -> read 128B to DTA
        const fcb = cpu.de & 0xffff;
        const { full } = this.readFcbPattern(cpu, fcb);
        const bytes = this.getVirtualDiskFileBytes(full);
        if (!bytes) {
          cpu.a = 0x01;
          return 'handled';
        }
        const curBlock = cpu.read8((fcb + 12) & 0xffff) | (cpu.read8((fcb + 13) & 0xffff) << 8);
        const curRec = cpu.read8((fcb + 32) & 0xffff);
        const offset = (curBlock * 128 + curRec) * 128;
        if (offset >= bytes.length) {
          cpu.a = 0x01;
          return 'handled';
        }
        for (let i = 0; i < 128; i++) {
          const b = offset + i < bytes.length ? bytes[offset + i] : 0x1a;
          cpu.write8((this.bdosDtaAddr + i) & 0xffff, b);
        }
        const nextRec = curRec + 1;
        if (nextRec >= 128) {
          cpu.write8((fcb + 32) & 0xffff, 0);
          const nextBlock = (curBlock + 1) & 0xffff;
          cpu.write8((fcb + 12) & 0xffff, nextBlock & 0xff);
          cpu.write8((fcb + 13) & 0xffff, (nextBlock >> 8) & 0xff);
        } else {
          cpu.write8((fcb + 32) & 0xffff, nextRec);
        }
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x15: { // WRSEQ: DE = FCB -> write 128B from DTA
        const fcb = cpu.de & 0xffff;
        const { full } = this.readFcbPattern(cpu, fcb);
        const existing = this.getVirtualDiskFileBytes(full) ?? new Uint8Array(0);
        const curBlock = cpu.read8((fcb + 12) & 0xffff) | (cpu.read8((fcb + 13) & 0xffff) << 8);
        const curRec = cpu.read8((fcb + 32) & 0xffff);
        const offset = (curBlock * 128 + curRec) * 128;
        const nextBuf = new Uint8Array(Math.max(existing.length, offset + 128));
        nextBuf.set(existing);
        for (let i = 0; i < 128; i++) {
          nextBuf[offset + i] = cpu.read8((this.bdosDtaAddr + i) & 0xffff);
        }
        this.writeVirtualDiskBytes(full, nextBuf);
        const nextRec = curRec + 1;
        if (nextRec >= 128) {
          cpu.write8((fcb + 32) & 0xffff, 0);
          const nextBlock = (curBlock + 1) & 0xffff;
          cpu.write8((fcb + 12) & 0xffff, nextBlock & 0xff);
          cpu.write8((fcb + 13) & 0xffff, (nextBlock >> 8) & 0xff);
        } else {
          cpu.write8((fcb + 32) & 0xffff, nextRec);
        }
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x16: { // FMAKE: DE = FCB -> create new empty file
        const fcb = cpu.de & 0xffff;
        const { full } = this.readFcbPattern(cpu, fcb);
        this.writeVirtualDiskBytes(full, new Uint8Array(0));
        if (cpu.read8(fcb) === 0) cpu.write8(fcb, 1);
        cpu.write8((fcb + 12) & 0xffff, 0);
        cpu.write8((fcb + 13) & 0xffff, 0);
        cpu.write8((fcb + 14) & 0xffff, 128);
        cpu.write8((fcb + 15) & 0xffff, 0);
        for (let i = 16; i <= 19; i++) cpu.write8((fcb + i) & 0xffff, 0);
        cpu.write8((fcb + 32) & 0xffff, 0);
        this.debugLog.info('DISK', `BDOS FMAKE "${full}"`, { dedupeKey: `bdos-fmake|${full}` });
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x18: // LOGIN: return login vector (drive A: logged in)
        cpu.hl = 0x0001;
        return 'handled';
      case 0x19: // CURDRV -> A = 0 (drive A:)
        cpu.a = 0x00;
        return 'handled';
      case 0x1a: // SETDTA: DE = DTA address
        this.bdosDtaAddr = cpu.de & 0xffff;
        return 'handled';
      case 0x1b: // ALLOC: get allocation information for drive
        cpu.a = 2; // sectors per cluster
        cpu.bc = 512; // bytes per sector
        cpu.de = 713; // total clusters (720KB)
        cpu.hl = 500; // free clusters
        return 'handled';
      case 0x1c: // WRPROT (CP/M write-protect disk / MSX-DOS reserved no-op)
        cpu.a = 0x00;
        cpu.hl = 0x0000;
        return 'handled';
      case 0x1d: // GETRO (CP/M get read-only drive vector)
        cpu.a = 0x00;
        cpu.hl = 0x0000;
        return 'handled';
      case 0x20: // USER (CP/M get/set user number)
        cpu.a = 0x00;
        return 'handled';
      case 0x21: { // RDRND: DE = FCB -> read 128B random record to DTA
        const fcb = cpu.de & 0xffff;
        const { full } = this.readFcbPattern(cpu, fcb);
        const bytes = this.getVirtualDiskFileBytes(full);
        if (!bytes) {
          cpu.a = 0x01;
          return 'handled';
        }
        const randRec =
          cpu.read8((fcb + 33) & 0xffff) |
          (cpu.read8((fcb + 34) & 0xffff) << 8) |
          (cpu.read8((fcb + 35) & 0xffff) << 16);
        const offset = randRec * 128;
        if (offset >= bytes.length) {
          cpu.a = 0x01;
          return 'handled';
        }
        for (let i = 0; i < 128; i++) {
          const b = offset + i < bytes.length ? bytes[offset + i] : 0x1a;
          cpu.write8((this.bdosDtaAddr + i) & 0xffff, b);
        }
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x22: { // WRRND: DE = FCB -> write 128B random record from DTA
        const fcb = cpu.de & 0xffff;
        const { full } = this.readFcbPattern(cpu, fcb);
        const existing = this.getVirtualDiskFileBytes(full) ?? new Uint8Array(0);
        const randRec =
          cpu.read8((fcb + 33) & 0xffff) |
          (cpu.read8((fcb + 34) & 0xffff) << 8) |
          (cpu.read8((fcb + 35) & 0xffff) << 16);
        const offset = randRec * 128;
        const nextBuf = new Uint8Array(Math.max(existing.length, offset + 128));
        nextBuf.set(existing);
        for (let i = 0; i < 128; i++) {
          nextBuf[offset + i] = cpu.read8((this.bdosDtaAddr + i) & 0xffff);
        }
        this.writeVirtualDiskBytes(full, nextBuf);
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x23: { // FSIZE: DE = FCB -> set fcb+33..35 to file size in 128B records
        const fcb = cpu.de & 0xffff;
        const { full } = this.readFcbPattern(cpu, fcb);
        const bytes = this.getVirtualDiskFileBytes(full);
        if (!bytes) {
          cpu.a = 0xff;
          return 'handled';
        }
        const recs = Math.ceil(bytes.length / 128);
        cpu.write8((fcb + 33) & 0xffff, recs & 0xff);
        cpu.write8((fcb + 34) & 0xffff, (recs >> 8) & 0xff);
        cpu.write8((fcb + 35) & 0xffff, (recs >> 16) & 0xff);
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x24: { // SETRND: DE = FCB -> set random record from sequential position
        const fcb = cpu.de & 0xffff;
        const curBlock = cpu.read8((fcb + 12) & 0xffff) | (cpu.read8((fcb + 13) & 0xffff) << 8);
        const curRec = cpu.read8((fcb + 32) & 0xffff);
        const randRec = curBlock * 128 + curRec;
        cpu.write8((fcb + 33) & 0xffff, randRec & 0xff);
        cpu.write8((fcb + 34) & 0xffff, (randRec >> 8) & 0xff);
        cpu.write8((fcb + 35) & 0xffff, (randRec >> 16) & 0xff);
        return 'handled';
      }
      case 0x26: { // WRBLK: DE = FCB, HL = record count -> write records from DTA
        const fcb = cpu.de & 0xffff;
        const reqRecs = cpu.hl & 0xffff;
        const { full } = this.readFcbPattern(cpu, fcb);
        const existing = this.getVirtualDiskFileBytes(full) ?? new Uint8Array(0);
        const recSize = (cpu.read8((fcb + 14) & 0xffff) | (cpu.read8((fcb + 15) & 0xffff) << 8)) || 128;
        const randRec =
          cpu.read8((fcb + 33) & 0xffff) |
          (cpu.read8((fcb + 34) & 0xffff) << 8) |
          (cpu.read8((fcb + 35) & 0xffff) << 16) |
          (recSize < 64 ? cpu.read8((fcb + 36) & 0xffff) << 24 : 0);
        const startByte = (randRec >>> 0) * recSize;
        const writeBytes = reqRecs * recSize;
        const nextBuf = new Uint8Array(Math.max(existing.length, startByte + writeBytes));
        nextBuf.set(existing);
        for (let i = 0; i < writeBytes; i++) {
          nextBuf[startByte + i] = cpu.read8((this.bdosDtaAddr + i) & 0xffff);
        }
        this.writeVirtualDiskBytes(full, nextBuf);
        const nextRand = (randRec >>> 0) + reqRecs;
        cpu.write8((fcb + 33) & 0xffff, nextRand & 0xff);
        cpu.write8((fcb + 34) & 0xffff, (nextRand >> 8) & 0xff);
        cpu.write8((fcb + 35) & 0xffff, (nextRand >> 16) & 0xff);
        if (recSize < 64) cpu.write8((fcb + 36) & 0xffff, (nextRand >>> 24) & 0xff);
        cpu.write8((fcb + 16) & 0xffff, nextBuf.length & 0xff);
        cpu.write8((fcb + 17) & 0xffff, (nextBuf.length >> 8) & 0xff);
        cpu.write8((fcb + 18) & 0xffff, (nextBuf.length >> 16) & 0xff);
        cpu.write8((fcb + 19) & 0xffff, (nextBuf.length >> 24) & 0xff);
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x27: { // RDBLK: DE = FCB, HL = record count -> HL = records read, A = 0/1
        const fcb = cpu.de & 0xffff;
        const reqRecs = cpu.hl & 0xffff;
        const { full } = this.readFcbPattern(cpu, fcb);
        const bytes = this.getVirtualDiskFileBytes(full);
        if (!bytes) {
          cpu.hl = 0;
          cpu.a = 0x01;
          return 'handled';
        }
        const recSize = (cpu.read8((fcb + 14) & 0xffff) | (cpu.read8((fcb + 15) & 0xffff) << 8)) || 128;
        const randRec =
          cpu.read8((fcb + 33) & 0xffff) |
          (cpu.read8((fcb + 34) & 0xffff) << 8) |
          (cpu.read8((fcb + 35) & 0xffff) << 16) |
          (recSize < 64 ? cpu.read8((fcb + 36) & 0xffff) << 24 : 0);
        const startByte = (randRec >>> 0) * recSize;
        if (startByte >= bytes.length) {
          cpu.hl = 0;
          cpu.a = 0x01;
          return 'handled';
        }
        const availBytes = bytes.length - startByte;
        const totalReqBytes = reqRecs * recSize;
        const copyBytes = Math.min(availBytes, totalReqBytes);
        for (let i = 0; i < copyBytes; i++) {
          cpu.write8((this.bdosDtaAddr + i) & 0xffff, bytes[startByte + i]);
        }
        const recsRead = Math.ceil(copyBytes / recSize);
        const padEnd = recsRead * recSize;
        for (let i = copyBytes; i < padEnd; i++) {
          cpu.write8((this.bdosDtaAddr + i) & 0xffff, 0);
        }
        const nextRand = (randRec >>> 0) + recsRead;
        cpu.write8((fcb + 33) & 0xffff, nextRand & 0xff);
        cpu.write8((fcb + 34) & 0xffff, (nextRand >> 8) & 0xff);
        cpu.write8((fcb + 35) & 0xffff, (nextRand >> 16) & 0xff);
        if (recSize < 64) cpu.write8((fcb + 36) & 0xffff, (nextRand >>> 24) & 0xff);
        cpu.hl = recsRead & 0xffff;
        cpu.a = copyBytes < totalReqBytes ? 0x01 : 0x00;
        return 'handled';
      }
      case 0x2a: { // GDATE: get date -> HL = year, D = month, E = day, A = weekday
        const now = new Date();
        cpu.hl = now.getFullYear() & 0xffff;
        cpu.d = (now.getMonth() + 1) & 0xff;
        cpu.e = now.getDate() & 0xff;
        cpu.a = now.getDay() & 0xff;
        return 'handled';
      }
      case 0x2c: { // GTIME: get time -> H = hour, L = min, D = sec, E = centisec
        const now = new Date();
        cpu.h = now.getHours() & 0xff;
        cpu.l = now.getMinutes() & 0xff;
        cpu.d = now.getSeconds() & 0xff;
        cpu.e = Math.floor(now.getMilliseconds() / 10) & 0xff;
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x2e: // VERIFY: set/reset verify flag
        cpu.a = 0x00;
        return 'handled';
      // --- MSX-DOS 2 File Handle & System Functions (40H..6FH) ---
      case 0x40: { // FFIRST: DE = path/wildcard ASCIIZ, B = attrs, IX = 64-byte FIB
        const rawPath = this.readBdosAsciiz(cpu, cpu.de & 0xffff);
        const { name8, ext3 } = this.parseBdosTokenTo83(rawPath || '*.*');
        const matches = this.collectBdosWildcardMatches(name8, ext3);
        this.bdosDos2SearchMatches = matches;
        this.bdosDos2SearchIndex = 0;
        this.debugLog.info('DISK', `BDOS2 FFIRST "${rawPath}" -> ${matches.length}件`, {
          dedupeKey: `bdos2-ffirst|${rawPath}`,
        });
        if (matches.length === 0) {
          this.bdosLastError = 0xd7;
          cpu.a = 0xd7; // .NOFIL
          return 'handled';
        }
        const first = matches[this.bdosDos2SearchIndex++];
        this.writeBdosFib(cpu, cpu.ix & 0xffff, first.name, first.bytes.length);
        this.bdosLastError = 0;
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x41: { // FNEXT: IX = 64-byte FIB
        if (this.bdosDos2SearchIndex >= this.bdosDos2SearchMatches.length) {
          this.bdosLastError = 0xd7;
          cpu.a = 0xd7; // .NOFIL
          return 'handled';
        }
        const next = this.bdosDos2SearchMatches[this.bdosDos2SearchIndex++];
        this.writeBdosFib(cpu, cpu.ix & 0xffff, next.name, next.bytes.length);
        this.bdosLastError = 0;
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x43: { // OPEN: DE = ASCIIZ path, A = mode -> A = 0, B = handle (or 0xD7 .NOFIL)
        const rawPath = this.readBdosAsciiz(cpu, cpu.de & 0xffff);
        const normName = this.normalizeBdosPath(rawPath);
        const bytes = this.getVirtualDiskFileBytes(normName);
        if (!bytes) {
          this.bdosLastError = 0xd7;
          cpu.a = 0xd7; // .NOFIL
          this.debugLog.warn('DISK', `BDOS2 OPEN "${rawPath}" -> 見つかりません (&HD7)`, {
            dedupeKey: `bdos2-open-miss|${normName}`,
          });
          return 'handled';
        }
        const handle = this.bdosNextHandle++;
        this.bdosHandles.set(handle, {
          name: normName,
          bytes: new Uint8Array(bytes),
          pos: 0,
          writable: (cpu.a & 0x01) === 0,
        });
        this.bdosLastError = 0;
        cpu.b = handle & 0xff;
        cpu.a = 0x00;
        this.debugLog.info('DISK', `BDOS2 OPEN "${normName}" (${bytes.length}B) -> handle=${handle}`, {
          dedupeKey: `bdos2-open|${normName}`,
        });
        return 'handled';
      }
      case 0x44: { // CREATE: DE = ASCIIZ path -> A = 0, B = handle
        const rawPath = this.readBdosAsciiz(cpu, cpu.de & 0xffff);
        const normName = this.normalizeBdosPath(rawPath);
        const handle = this.bdosNextHandle++;
        this.bdosHandles.set(handle, {
          name: normName,
          bytes: new Uint8Array(0),
          pos: 0,
          writable: true,
        });
        this.writeVirtualDiskBytes(normName, new Uint8Array(0));
        this.bdosLastError = 0;
        cpu.b = handle & 0xff;
        cpu.a = 0x00;
        this.debugLog.info('DISK', `BDOS2 CREATE "${normName}" -> handle=${handle}`, {
          dedupeKey: `bdos2-create|${normName}`,
        });
        return 'handled';
      }
      case 0x45: // CLOSE: B = handle -> A = 0
      case 0x46: { // ENSURE: B = handle -> A = 0
        const handle = cpu.b & 0xff;
        const entry = this.bdosHandles.get(handle);
        if (entry && entry.writable) {
          this.writeVirtualDiskBytes(entry.name, entry.bytes);
        }
        if (fn === 0x45 && handle >= 3) {
          this.bdosHandles.delete(handle);
        }
        this.bdosLastError = 0;
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x47: { // DUP: B = handle -> A = 0, B = new handle
        const src = this.bdosHandles.get(cpu.b & 0xff);
        if (!src) {
          this.bdosLastError = 0xde;
          cpu.a = 0xde; // .IHOOK / invalid handle
          return 'handled';
        }
        const nextHandle = this.bdosNextHandle++;
        this.bdosHandles.set(nextHandle, { ...src });
        this.bdosLastError = 0;
        cpu.b = nextHandle & 0xff;
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x48: { // READ: B = handle, DE = buffer, HL = byte count -> HL = read, A = 0 / 0xC7 (.EOF)
        const handle = cpu.b & 0xff;
        const dst = cpu.de & 0xffff;
        const count = cpu.hl & 0xffff;
        if (handle === 0) {
          // stdin (CON)
          if (this.inkeyQueue.length === 0) {
            if (this.breakPressed || this.status === 'STOPPED') {
              this.waitingForBlockingKey = false;
              cpu.hl = 0;
              cpu.a = 0xc7;
              return 'handled';
            }
            this.waitingForBlockingKey = true;
            return 'wait';
          }
          this.waitingForBlockingKey = false;
          let n = 0;
          while (n < count && this.inkeyQueue.length > 0) {
            const ch = this.inkeyQueue.shift()!;
            cpu.write8((dst + n) & 0xffff, toMsxCharCode(ch) & 0xff);
            n++;
          }
          cpu.hl = n & 0xffff;
          cpu.a = 0x00;
          return 'handled';
        }
        const entry = this.bdosHandles.get(handle);
        if (!entry) {
          this.bdosLastError = 0xde;
          cpu.hl = 0;
          cpu.a = 0xde;
          return 'handled';
        }
        if (entry.pos >= entry.bytes.length) {
          this.bdosLastError = 0xc7;
          cpu.hl = 0;
          cpu.a = 0xc7; // .EOF
          return 'handled';
        }
        const n = Math.min(count, entry.bytes.length - entry.pos);
        for (let i = 0; i < n; i++) {
          cpu.write8((dst + i) & 0xffff, entry.bytes[entry.pos + i]);
        }
        entry.pos += n;
        this.bdosLastError = 0;
        cpu.hl = n & 0xffff;
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x49: { // WRITE: B = handle, DE = buffer, HL = byte count -> HL = written, A = 0
        const handle = cpu.b & 0xff;
        const src = cpu.de & 0xffff;
        const count = cpu.hl & 0xffff;
        if (handle === 1 || handle === 2) {
          // stdout / stderr -> console output + debug log
          for (let i = 0; i < count; i++) {
            const ch = cpu.read8((src + i) & 0xffff);
            if (ch === 0x07) this.audio.playBeep();
            else {
              this.display.putCharCode(ch);
              this.recordBdosConsoleByte(ch);
            }
          }
          this.bdosLastError = 0;
          cpu.hl = count & 0xffff;
          cpu.a = 0x00;
          return 'handled';
        }
        const entry = this.bdosHandles.get(handle);
        if (!entry) {
          this.bdosLastError = 0xde;
          cpu.hl = 0;
          cpu.a = 0xde;
          return 'handled';
        }
        const endPos = entry.pos + count;
        if (endPos > entry.bytes.length) {
          const grown = new Uint8Array(endPos);
          grown.set(entry.bytes);
          entry.bytes = grown;
        }
        for (let i = 0; i < count; i++) {
          entry.bytes[entry.pos + i] = cpu.read8((src + i) & 0xffff);
        }
        entry.pos = endPos;
        this.bdosLastError = 0;
        cpu.hl = count & 0xffff;
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x4a: { // SEEK: B = handle, A = method (0=start,1=cur,2=end), DE:HL = signed 32-bit offset
        const handle = cpu.b & 0xff;
        const entry = this.bdosHandles.get(handle);
        if (!entry) {
          this.bdosLastError = 0xde;
          cpu.a = 0xde;
          return 'handled';
        }
        const rawOff = ((cpu.de & 0xffff) << 16) | (cpu.hl & 0xffff);
        const signedOff = rawOff | 0;
        const method = cpu.a & 0xff;
        let nextPos = entry.pos;
        if (method === 0) nextPos = signedOff;
        else if (method === 1) nextPos = entry.pos + signedOff;
        else if (method === 2) nextPos = entry.bytes.length + signedOff;
        entry.pos = Math.max(0, nextPos);
        cpu.de = (entry.pos >>> 16) & 0xffff;
        cpu.hl = entry.pos & 0xffff;
        this.bdosLastError = 0;
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x4b: { // IOCTL: B = handle, A = subfunction
        const handle = cpu.b & 0xff;
        const subfn = cpu.a & 0xff;
        const isCon = handle <= 2;
        if (subfn === 0) {
          // Get file handle status: bit 7=device, bit 1=stdout, bit 0=stdin
          cpu.de = isCon ? 0x0083 : 0x0000;
        } else if (subfn === 2 || subfn === 3) {
          cpu.e = 0xff;
        }
        this.bdosLastError = 0;
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x59: // GETCD: B = drive, DE = 64-byte buffer -> root directory ""
        cpu.write8(cpu.de & 0xffff, 0x00);
        cpu.a = 0x00;
        return 'handled';
      case 0x5a: // CHDIR: DE = path -> ok
        cpu.a = 0x00;
        return 'handled';
      case 0x5b: { // PARSE: DE = pathname ASCIIZ -> DE = end, HL = last item, B = flags
        const start = cpu.de & 0xffff;
        const raw = this.readBdosAsciiz(cpu, start);
        const endAddr = (start + raw.length) & 0xffff;
        const lastSep = Math.max(raw.lastIndexOf('\\'), raw.lastIndexOf('/'), raw.lastIndexOf(':'));
        cpu.hl = (start + (lastSep >= 0 ? lastSep + 1 : 0)) & 0xffff;
        cpu.de = endAddr;
        cpu.b = 0x00;
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x5c: { // PFILE: DE = filename, HL = 11-byte FCB name buffer
        const start = cpu.de & 0xffff;
        const raw = this.readBdosAsciiz(cpu, start);
        const { name8, ext3 } = this.parseBdosTokenTo83(raw);
        const dst = cpu.hl & 0xffff;
        for (let i = 0; i < 8; i++) cpu.write8((dst + i) & 0xffff, name8.charCodeAt(i) & 0xff);
        for (let i = 0; i < 3; i++) cpu.write8((dst + 8 + i) & 0xffff, ext3.charCodeAt(i) & 0xff);
        cpu.de = (start + raw.length) & 0xffff;
        cpu.b = 0x00;
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x5d: // CHKCHR: D = flags, E = char
        if ((cpu.d & 0x01) === 0 && cpu.e >= 0x61 && cpu.e <= 0x7a) {
          cpu.e -= 0x20;
        }
        cpu.a = 0x00;
        return 'handled';
      case 0x62: // TERM: terminate with error code in B
        this.flushBdosConsoleLog();
        this.debugLog.info('BIOS', `BDOS2 TERM (&H62) でプログラム終了 (code=${hex8(cpu.b)})`, {
          pc: cpu.pc,
          step: cpu.stepCount,
        });
        this.comProgramRunning = false;
        return 'return_to_host';
      case 0x63: // DEFAB: define abort exit routine
      case 0x64: // DEFER: define disk error handler routine
        cpu.a = 0x00;
        return 'handled';
      case 0x65: // ERROR: get previous error code -> B = error
        cpu.b = this.bdosLastError & 0xff;
        cpu.a = 0x00;
        return 'handled';
      case 0x66: { // EXPLAIN: B = error code, DE = 64-byte buffer
        const msg = cpu.b === 0xd7 ? 'File not found' : cpu.b === 0xc7 ? 'End of file' : `DOS error ${hex8(cpu.b)}`;
        const dst = cpu.de & 0xffff;
        for (let i = 0; i < msg.length; i++) cpu.write8((dst + i) & 0xffff, msg.charCodeAt(i) & 0xff);
        cpu.write8((dst + msg.length) & 0xffff, 0x00);
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x6b: { // GENV: HL = name ASCIIZ, DE = value buffer, B = buffer size
        const key = this.readBdosAsciiz(cpu, cpu.hl & 0xffff, 64).toUpperCase();
        const dst = cpu.de & 0xffff;
        const maxBytes = Math.max(1, cpu.b & 0xff);
        let val = this.bdosEnvVars.get(key) ?? '';
        if (!val) {
          if (key === 'PARAMETERS') val = this.comCommandArgs;
          else if (key === 'PROGRAM') val = `A:\\${this.comProgramName}`;
          else if (key === 'PATH') val = 'A:\\';
          else if (key === 'SHELL') val = 'A:\\COMMAND2.COM';
        }
        const n = Math.min(val.length, maxBytes - 1);
        for (let i = 0; i < n; i++) cpu.write8((dst + i) & 0xffff, val.charCodeAt(i) & 0xff);
        cpu.write8((dst + n) & 0xffff, 0x00);
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x6c: { // SENV: HL = name ASCIIZ, DE = value ASCIIZ (empty deletes)
        const key = this.readBdosAsciiz(cpu, cpu.hl & 0xffff, 64).toUpperCase();
        const val = this.readBdosAsciiz(cpu, cpu.de & 0xffff, 255);
        if (key.length > 0) {
          if (val.length === 0) this.bdosEnvVars.delete(key);
          else this.bdosEnvVars.set(key, val);
        }
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x6d: { // FENV: DE = 1-based item index, HL = name buffer, B = buffer size
        const idx = (cpu.de & 0xffff) - 1;
        const keys = ['PROGRAM', 'PARAMETERS', 'PATH', 'SHELL', ...this.bdosEnvVars.keys()];
        const dst = cpu.hl & 0xffff;
        const maxBytes = Math.max(1, cpu.b & 0xff);
        if (idx >= 0 && idx < keys.length) {
          const name = keys[idx];
          const n = Math.min(name.length, maxBytes - 1);
          for (let i = 0; i < n; i++) cpu.write8((dst + i) & 0xffff, name.charCodeAt(i) & 0xff);
          cpu.write8((dst + n) & 0xffff, 0x00);
        } else {
          cpu.write8(dst, 0x00);
        }
        cpu.a = 0x00;
        return 'handled';
      }
      case 0x6e: // DISKCHK: A=0 get disk check status -> B=0, A=1 set
        if ((cpu.a & 0xff) === 0) cpu.b = 0x00;
        cpu.a = 0x00;
        return 'handled';
      case 0x6f: // DOSVER -> A = 0, BC = MSX-DOS 2.20 kernel, DE = MSX-DOS2.SYS 2.20
        cpu.a = 0x00;
        cpu.bc = 0x0220;
        cpu.de = 0x0220;
        return 'handled';
      case 0x70: // REDIR: A=0 get redirection state -> B (bit0=CON IN, bit1=CON OUT), A=1 set from B
        if ((cpu.a & 0xff) === 1) {
          this.bdosRedirState = cpu.b & 0x03;
        } else {
          cpu.b = this.bdosRedirState & 0x03;
        }
        cpu.a = 0x00;
        return 'handled';
      default:
        this.bdosLastError = 0xdc;
        this.debugLog.warn('BIOS', `未実装 BDOS 呼出: C=${hex8(fn)}`, {
          pc: cpu.pc,
          step: cpu.stepCount,
          detail: `DE=${hex16(cpu.de)} HL=${hex16(cpu.hl)} BC=${hex16(cpu.bc)} A=${hex8(cpu.a)} IX=${hex16(cpu.ix)}`,
          dedupeKey: `bdos-unhandled|${fn}`,
        });
        cpu.a = 0xff;
        return 'handled';
    }
  }

  private handlePage1RomCall(
    addr: number,
    slot: number,
    cpu: Z80Cpu
  ): 'handled' | 'unhandled' | 'return_to_host' {
    const a16 = addr & 0xffff;
    if (slot === 1) {
      // Built-in Extended BIOS (EXTBIO) hook target (&HFFCA: RST 30h, slot 01h, addr &H4000)
      if (a16 === 0x4000) {
        return this.handleExtBioCall(cpu);
      }
      // MSX-MUSIC (OPLL / YM2413) ROM BIOS entry points
      switch (a16) {
        case 0x4110: // INIOPL: initialize OPLL
          this.audio.silenceOpll();
          return 'handled';
        case 0x4113: // MSTART: start music
        case 0x4119: // RDDATA: read OPLL data
        case 0x411c: // OPLDRV: interrupt music driver
          return 'handled';
        case 0x4116: // MSTOP: stop music
          this.audio.silenceOpll();
          return 'handled';
        case 0x411f: // TSTBGM: test BGM playing -> A = 0 (stopped)
          cpu.a = 0;
          return 'handled';
        case 0x4122: // WRTOPL: A = register, E = data
          this.audio.setOpllRegister(cpu.a & 0x3f, cpu.e & 0xff);
          return 'handled';
      }
    }
    if (slot === 2) {
      // Disk ROM (MASTERS = Slot 2) entry points
      switch (a16) {
        case 0x4010: // DSKIO
          cpu.f &= ~FLAG_C;
          cpu.a = 0;
          return 'handled';
        case 0x4013: // DSKCHG -> B = 1 (unchanged), CF = 0
          cpu.f &= ~FLAG_C;
          cpu.b = 0x01;
          return 'handled';
        case 0x4016: // GETDPB
        case 0x401f: // DSKFMT
          cpu.f &= ~FLAG_C;
          cpu.a = 0;
          return 'handled';
        case 0x4060: // Built-in Disk-BASIC H.BINL (&HFE76) BLOAD handler
          this.execZ80DiskBload(cpu, 'H.BINL');
          return 'handled';
      }
    }
    if (slot === 0) {
      // MSX BASIC ROM (Slot 0, &H4000..&H7FFF) common entry points
      switch (a16) {
        case 0x4055: // SYNERR (BASIC ROM syntax error)
          if (this.hCmdActive) {
            this.hCmdReturnedUnhandled = true;
          }
          return 'return_to_host';
        case 0x406f: // MAIN / ERROR / BASIC warm start
        case 0x409b: // READY / return to BASIC prompt
          return 'return_to_host';
        case 0x4601: { // NEWSTT: execute tokenized BASIC statement pointed to by HL
          // Switch Page 1 to Slot 0 (Main/BASIC ROM) as real MSX CALSLT->NEWSTT does
          this.primarySlotReg = this.primarySlotReg & ~0x0c;
          let ch = cpu.read8(cpu.hl);
          if (ch === 0x3a) {
            // Leading ':' statement separator -> advance via CHRGTR
            this.execChrgtr(cpu);
            ch = cpu.a;
          } else {
            let hl = cpu.hl & 0xffff;
            for (let i = 0; i < 64 && ch === 0x20; i++) {
              hl = (hl + 1) & 0xffff;
              ch = cpu.read8(hl);
            }
            cpu.hl = hl;
            cpu.a = ch;
            cpu.f &= ~(FLAG_Z | FLAG_C);
            if (ch === 0x00 || ch === 0x3a) cpu.f |= FLAG_Z;
            if (ch >= 0x30 && ch <= 0x39) cpu.f |= FLAG_C;
          }
          if (ch === 0x00) {
            return 'return_to_host';
          }
          // Record current statement pointer in OLDTXT (&HF6C0..&HF6C1)
          this.ram[0xf6c0] = cpu.hl & 0xff;
          this.ram[0xf6c1] = (cpu.hl >> 8) & 0xff;
          // Authentic MSX NEWSTT pushes NEWSTT (&H4601) as the statement return address before GONE (&H466C),
          // so H.GONE handlers that consume a statement via POP+RET resume cleanly at NEWSTT.
          cpu.push16(0x4601);
          // Invoke H.GONE (&HFF43) if installed by a Disk-ROM / MegaROM; RET continues at GONE (&H466C)
          const hGoneOp = this.ram[0xff43];
          if (hGoneOp !== 0xc9 && hGoneOp !== 0x00) {
            cpu.push16(0x466c);
            cpu.push16(0xff43);
            return 'handled';
          }
          return this.dispatchBasicRomGone(cpu);
        }
        case 0x466c: // GONE (post-H.GONE): dispatch tokenized BASIC statement in A at HL
          return this.dispatchBasicRomGone(cpu);
        case 0x4666: { // CHRGTR: advance HL skipping spaces -> A = byte, Z if 0/':', C if '0'..'9'
          this.execChrgtr(cpu);
          return 'handled';
        }
        case 0x475a: // GETADR: convert DAC to 16-bit unsigned integer in DE (preserves HL)
        case 0x517a: // FRCINT: force DAC to 16-bit integer in DAC+2 (&HF7F8) / DE
        case 0x5432: { // FRMQNT+3 / FRCINT: convert DAC to 16-bit integer in DE (preserves HL)
          const val = (this.ram[0xf7f8] | (this.ram[0xf7f9] << 8)) & 0xffff;
          cpu.de = val;
          this.ram[0xf663] = 2;
          return 'handled';
        }
        case 0x4c64: { // FRMEVL: evaluate expression at HL -> VALTYP (&HF663), DAC+2 (&HF7F8)
          this.execBasicRomFrmevl(cpu);
          return 'handled';
        }
        case 0x521c: { // GETBYT: evaluate 8-bit integer expression at HL -> A = E = byte
          const val = this.parseBasicRomNumberAt(cpu) & 0xff;
          this.ram[0xf663] = 2;
          this.ram[0xf7f8] = val;
          this.ram[0xf7f9] = 0;
          cpu.a = val;
          cpu.e = val;
          return 'handled';
        }
        case 0x521f: { // CONINT: convert DAC to 8-bit integer in A and E (preserves HL)
          const val = this.ram[0xf7f8] & 0xff;
          cpu.a = val;
          cpu.e = val;
          return 'handled';
        }
        case 0x542f: { // FRMQNT: evaluate 16-bit integer expression at HL -> DE = word
          const val = this.parseBasicRomNumberAt(cpu) & 0xffff;
          cpu.de = val;
          this.ram[0xf663] = 2;
          this.ram[0xf7f8] = val & 0xff;
          this.ram[0xf7f9] = (val >> 8) & 0xff;
          return 'handled';
        }
        case 0x558c: // SYNCHR (BASIC ROM): compare (HL) with A, then advance via CHRGTR
        case 0x5597: { // SYNCHR alternate entry
          const expected = cpu.a & 0xff;
          const cur = cpu.read8(cpu.hl);
          if (cur === expected) {
            this.execChrgtr(cpu);
          } else {
            cpu.f &= ~FLAG_Z;
          }
          return 'handled';
        }
        case 0x668e: { // STROUT: print null-terminated string at HL
          let hl = cpu.hl & 0xffff;
          for (let i = 0; i < 256; i++) {
            const b = cpu.read8(hl);
            hl = (hl + 1) & 0xffff;
            if (b === 0x00) break;
            this.display.putCharCode(b);
          }
          cpu.hl = hl;
          return 'handled';
        }
        case 0x67d0: { // FRESTR: return HL = 3-byte string descriptor address from DAC+2 (&HF7F8)
          cpu.hl = (this.ram[0xf7f8] | (this.ram[0xf7f9] << 8)) & 0xffff;
          return 'handled';
        }
        case 0x6e92: { // BLOAD (MSX1/MSX2 BASIC ROM): forward to custom H.BINL or execute Disk BLOAD
          const isBuiltinBinl =
            this.ram[0xfe76] === 0xf7 &&
            this.ram[0xfe77] === 0x02 &&
            this.ram[0xfe78] === 0x60 &&
            this.ram[0xfe79] === 0x40;
          if (!isBuiltinBinl && this.ram[0xfe76] !== 0xc9 && this.ram[0xfe76] !== 0x00) {
            cpu.push16(0xfe76);
            return 'handled';
          }
          this.execZ80DiskBload(cpu, 'BASIC BLOAD');
          return 'handled';
        }
        case 0x7328: { // CRDO: output CR+LF
          this.display.putCharCode(0x0d);
          this.display.putCharCode(0x0a);
          return 'handled';
        }
      }
    }
    this.debugLog.warn('BIOS', `未実装 Page1 ROM 呼出: ${hex16(a16)} (Slot ${slot})`, {
      pc: a16,
      step: cpu.stepCount,
      detail: `A=${hex8(cpu.a)} HL=${hex16(cpu.hl)} DE=${hex16(cpu.de)} BC=${hex16(cpu.bc)}`,
      dedupeKey: `page1-rom-unhandled|${slot}|${a16}`,
    });
    return 'unhandled';
  }

  private parseZ80BloadArgsAt(
    cpu: Z80Cpu,
    startAddr: number
  ): {
    filename: string;
    loadToVram: boolean;
    autoRun: boolean;
    hasOffset: boolean;
    offset: number;
    endAddr: number;
    explicitBload: boolean;
    rawPreview: string;
  } {
    let cur = startAddr & 0xffff;
    const rawBytes: number[] = [];
    for (let i = 0; i < 64; i++) {
      const b = cpu.read8((cur + i) & 0xffff);
      if (b === 0x00) break;
      rawBytes.push(b);
    }
    const rawPreview = rawBytes
      .map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : `\\x${b.toString(16).toUpperCase().padStart(2, '0')}`))
      .join('');

    const skipSpaces = () => {
      for (let i = 0; i < 64 && cpu.read8(cur) === 0x20; i++) {
        cur = (cur + 1) & 0xffff;
      }
    };

    let explicitBload = false;
    skipSpaces();
    // Skip optional leading ':' or BLOAD token (&HCF)
    for (let i = 0; i < 4; i++) {
      const b = cpu.read8(cur);
      if (b === 0x3a) {
        cur = (cur + 1) & 0xffff;
        skipSpaces();
      } else if (b === 0xcf) {
        explicitBload = true;
        cur = (cur + 1) & 0xffff;
        skipSpaces();
      } else {
        break;
      }
    }
    // Skip optional ASCII "BLOAD" keyword
    const word5 = Array.from({ length: 5 }, (_, i) => String.fromCharCode(cpu.read8((cur + i) & 0xffff))).join('');
    if (word5.toUpperCase() === 'BLOAD') {
      const after = cpu.read8((cur + 5) & 0xffff);
      if (after === 0x20 || after === 0x22) {
        explicitBload = true;
        cur = (cur + 5) & 0xffff;
        skipSpaces();
      }
    }
    // Handle optional Pascal-style 1-byte length prefix (1..31) followed by printable filename/quote
    const firstB = cpu.read8(cur);
    if (firstB >= 1 && firstB <= 31) {
      const nextB = cpu.read8((cur + 1) & 0xffff);
      if (nextB === 0x22 || (nextB >= 0x30 && nextB <= 0x5a) || (nextB >= 0x61 && nextB <= 0x7a)) {
        cur = (cur + 1) & 0xffff;
      }
    }

    let filename = '';
    if (cpu.read8(cur) === 0x22) {
      explicitBload = true;
      cur = (cur + 1) & 0xffff;
      for (let i = 0; i < 64; i++) {
        const b = cpu.read8(cur);
        if (b === 0x00) break;
        if (b === 0x22) {
          cur = (cur + 1) & 0xffff;
          break;
        }
        filename += String.fromCharCode(b);
        cur = (cur + 1) & 0xffff;
      }
    } else {
      for (let i = 0; i < 64; i++) {
        const b = cpu.read8(cur);
        if (b === 0x00 || b === 0x3a || b === 0x2c || b === 0x20) break;
        if (b < 0x20 || b > 0x7e) break;
        filename += String.fromCharCode(b);
        cur = (cur + 1) & 0xffff;
      }
    }

    let loadToVram = false;
    let autoRun = false;
    let hasOffset = false;
    let offset = 0;

    skipSpaces();
    for (let argIdx = 0; argIdx < 4 && cpu.read8(cur) === 0x2c; argIdx++) {
      cur = (cur + 1) & 0xffff;
      skipSpaces();
      const b = cpu.read8(cur);
      if (b === 0x53 || b === 0x73) {
        loadToVram = true;
        cur = (cur + 1) & 0xffff;
      } else if (b === 0x52 || b === 0x72) {
        autoRun = true;
        cur = (cur + 1) & 0xffff;
      } else if (b !== 0x00 && b !== 0x3a && b !== 0x2c) {
        const savedHl = cpu.hl;
        cpu.hl = cur;
        offset = this.parseBasicRomNumberAt(cpu);
        hasOffset = true;
        cur = cpu.hl & 0xffff;
        cpu.hl = savedHl;
      }
      skipSpaces();
    }

    return {
      filename: filename.trim(),
      loadToVram,
      autoRun,
      hasOffset,
      offset,
      endAddr: cur,
      explicitBload,
      rawPreview,
    };
  }

  private execZ80DiskBload(cpu: Z80Cpu, sourceLabel: string): boolean {
    const parsed = this.parseZ80BloadArgsAt(cpu, cpu.hl & 0xffff);
    cpu.hl = parsed.endAddr & 0xffff;
    const endByte = cpu.read8(cpu.hl);
    cpu.a = endByte;
    cpu.f &= ~(FLAG_Z | FLAG_C);
    if (endByte === 0x00 || endByte === 0x3a) cpu.f |= FLAG_Z;
    cpu.iff1 = true;
    cpu.iff2 = true;

    if (!parsed.filename) {
      this.debugLog.warn('BLOAD', `${sourceLabel}: BLOAD 引数解析失敗 (BUF="${parsed.rawPreview}")`, {
        pc: cpu.pc,
        step: cpu.stepCount,
      });
      return false;
    }

    const binFile = this.getBinFile(parsed.filename);
    if (!binFile) {
      this.debugLog.warn(
        'BLOAD',
        `${sourceLabel}: BLOAD "${parsed.filename}" ファイル未検出 (仮想ディスク未登録)`,
        {
          pc: cpu.pc,
          step: cpu.stepCount,
          detail: `BUF="${parsed.rawPreview}"`,
        }
      );
      return false;
    }

    const headerStart = binFile.hasMsxHeader ? binFile.startAddr : 0;
    const normOffset = parsed.offset < 0 ? parsed.offset & 0xffff : parsed.offset;

    if (parsed.loadToVram) {
      if (this.display.screenMode >= 5) {
        const ap = this.ram[0xfaf6] & 0x03;
        if (this.display.activePage !== ap) {
          this.display.setPage(undefined, ap, true);
        }
      }
      const pageBase = this.display.getActiveVramPageBase();
      const vramMask = this.display.getVramAddressMask();
      const is64kPageMode = this.display.screenMode >= 7;
      const baseVram = is64kPageMode
        ? (pageBase + ((headerStart + normOffset) & 0xffff)) & vramMask
        : (pageBase + headerStart + normOffset) & vramMask;
      for (let i = 0; i < binFile.payloadLength; i++) {
        const dstAddr = is64kPageMode
          ? (pageBase + ((headerStart + normOffset + i) & 0xffff)) & vramMask
          : (baseVram + i) & vramMask;
        this.display.vpoke(dstAddr, binFile.bytes[binFile.payloadOffset + i]);
      }
      this.visualChangedThisStep = true;
      const addrLabel =
        baseVram > 0xffff
          ? `&H${baseVram.toString(16).toUpperCase().padStart(5, '0')}`
          : hex16(baseVram);
      this.debugLog.info(
        'BLOAD',
        `${sourceLabel}: BLOAD "${binFile.name}",S -> VRAM ${addrLabel} (${binFile.payloadLength}B / AP=${this.display.activePage})`,
        {
          pc: cpu.pc,
          step: cpu.stepCount,
        }
      );
      return true;
    }

    // RAM load
    const baseAddr = (headerStart + normOffset) & 0xffff;
    const execAddr = parsed.hasOffset
      ? (binFile.execAddr + normOffset) & 0xffff
      : binFile.execAddr & 0xffff;
    for (let i = 0; i < binFile.payloadLength; i++) {
      cpu.write8((baseAddr + i) & 0xffff, binFile.bytes[binFile.payloadOffset + i]);
    }
    this.debugLog.info(
      'BLOAD',
      `${sourceLabel}: BLOAD "${binFile.name}"${parsed.autoRun ? ',R' : ''} -> RAM ${hex16(baseAddr)} (${binFile.payloadLength}B)`,
      {
        pc: cpu.pc,
        step: cpu.stepCount,
        detail: parsed.autoRun ? `実行=${hex16(execAddr)}` : undefined,
      }
    );
    if (parsed.autoRun) {
      cpu.push16(execAddr);
    }
    return true;
  }

  private execChrgtr(cpu: Z80Cpu): void {
    let hl = cpu.hl & 0xffff;
    let ch = 0x20;
    for (let i = 0; i < 64; i++) {
      hl = (hl + 1) & 0xffff;
      ch = cpu.read8(hl);
      if (ch !== 0x20) break;
    }
    cpu.hl = hl;
    cpu.a = ch;
    cpu.f &= ~(FLAG_Z | FLAG_C);
    if (ch === 0x00 || ch === 0x3a) cpu.f |= FLAG_Z;
    if (ch >= 0x30 && ch <= 0x39) cpu.f |= FLAG_C;
  }

  private dispatchBasicRomGone(cpu: Z80Cpu): 'handled' | 'return_to_host' {
    const tok = cpu.a & 0xff;
    if (tok === 0x00) {
      return 'return_to_host';
    }
    if (tok === 0x3a) {
      return 'handled';
    }
    // CLEAR (0x92): execute in-place and return to NEWSTT (&H4601) so subsequent statements
    // (such as `:RUN`) still pass through H.GONE (&HFF43) without overwriting TXTTAB RAM.
    if (tok === 0x92) {
      this.execChrgtr(cpu);
      let stringSpace = 200;
      let highMem: number | null = null;
      const firstCh = cpu.a & 0xff;
      if (firstCh !== 0x00 && firstCh !== 0x3a && firstCh !== 0x2c) {
        stringSpace = this.parseBasicRomNumberAt(cpu);
      }
      if ((cpu.a & 0xff) === 0x2c) {
        this.execChrgtr(cpu);
        const afterComma = cpu.a & 0xff;
        if (afterComma !== 0x00 && afterComma !== 0x3a) {
          highMem = this.parseBasicRomNumberAt(cpu) & 0xffff;
        }
      }
      this.applyBasicClear(stringSpace, highMem);
      this.debugLog.info(
        'BASIC',
        `NEWSTT (&H4601) CLEAR ${stringSpace}${highMem !== null ? `,${hex16(highMem)}` : ''} を実行`,
        {
          pc: 0x466c,
          step: cpu.stepCount,
          detail: `next HL=${hex16(cpu.hl)} A=${hex8(cpu.a)}`,
        }
      );
      if (this.ram[0xfed0] !== 0xc9 && this.ram[0xfed0] !== 0x00) {
        cpu.push16(0xfed0);
      }
      return 'handled';
    }
    // RUN (0x8A): bare RUN or RUN <lineNum> starts the tokenized BASIC program at TXTTAB (&HF676)
    if (tok === 0x8a) {
      const runTokHl = cpu.hl & 0xffff;
      this.execChrgtr(cpu);
      const nextCh = cpu.a & 0xff;
      const isBareRun = nextCh === 0x00 || nextCh === 0x3a;
      const isLineNumRun =
        (nextCh >= 0x0b && nextCh <= 0x1a) ||
        nextCh === 0x1c ||
        (nextCh >= 0x30 && nextCh <= 0x39);
      if (isBareRun || isLineNumRun) {
        const startLine = isBareRun ? null : this.parseBasicRomNumberAt(cpu);
        this.pendingNewsttRunRam = { startLine };
        this.debugLog.info(
          'BASIC',
          `NEWSTT (&H4601) RUN を検出${startLine !== null ? ` (開始行 ${startLine})` : ''}`,
          {
            pc: 0x466c,
            step: cpu.stepCount,
            detail: `TXTTAB=${hex16(this.ram[0xf676] | (this.ram[0xf677] << 8))}`,
          }
        );
        if (this.ram[0xfecb] !== 0xc9 && this.ram[0xfecb] !== 0x00) {
          cpu.push16(0x409b);
          cpu.push16(0xfecb);
          return 'handled';
        }
        return 'return_to_host';
      }
      // RUN "filename"[,R] -> restore HL and fall through to host detokenizer
      cpu.hl = runTokHl;
    }
    // BLOAD (0xCF) -> H.BINL (&HFE76)
    if (tok === 0xcf && this.ram[0xfe76] !== 0xc9 && this.ram[0xfe76] !== 0x00) {
      this.execChrgtr(cpu);
      cpu.push16(0xfe76);
      return 'handled';
    }
    // BSAVE (0xD0) -> H.BINS (&HFE71)
    if (tok === 0xd0 && this.ram[0xfe71] !== 0xc9 && this.ram[0xfe71] !== 0x00) {
      this.execChrgtr(cpu);
      cpu.push16(0xfe71);
      return 'handled';
    }
    // FILES (0xB7) -> H.FILE (&HFE7B)
    if (tok === 0xb7 && this.ram[0xfe7b] !== 0xc9 && this.ram[0xfe7b] !== 0x00) {
      this.execChrgtr(cpu);
      cpu.push16(0xfe7b);
      return 'handled';
    }
    // CALL (0xCA) -> cartridge ROM STMT (&H4004)
    if (tok === 0xca && this.cartRomStmtAddr >= 0x4010 && this.cartRomStmtAddr < 0xc000) {
      this.execChrgtr(cpu);
      this.ram.fill(0, 0xfd89, 0xfd99);
      let hl = cpu.hl & 0xffff;
      let len = 0;
      while (len < 15) {
        const b = cpu.read8(hl);
        const isIdent =
          (b >= 0x41 && b <= 0x5a) ||
          (b >= 0x61 && b <= 0x7a) ||
          (b >= 0x30 && b <= 0x39) ||
          b === 0x5f ||
          b === 0x24 ||
          b === 0x25 ||
          b === 0x23 ||
          b === 0x21;
        if (!isIdent) break;
        this.ram[0xfd89 + len] = b >= 0x61 && b <= 0x7a ? b - 32 : b;
        len++;
        hl = (hl + 1) & 0xffff;
      }
      let ch = cpu.read8(hl);
      for (let i = 0; i < 64 && ch === 0x20; i++) {
        hl = (hl + 1) & 0xffff;
        ch = cpu.read8(hl);
      }
      cpu.hl = hl;
      cpu.a = ch;
      cpu.f &= ~(FLAG_Z | FLAG_C);
      if (ch === 0x00 || ch === 0x3a) cpu.f |= FLAG_Z;
      if (ch >= 0x30 && ch <= 0x39) cpu.f |= FLAG_C;
      this.dispatchInterSlotCall(this.cartRomStmtAddr, 0x02, cpu, 'CALSLT');
      return 'handled';
    }

    // Fallback: detokenize remaining tokenized BASIC line at HL and hand off to BASIC host
    const buf = new Uint8Array(256);
    const hl = cpu.hl & 0xffff;
    const copied = copyTokenizedBasicLineBody(
      (a) => cpu.read8(a & 0xffff),
      hl,
      hl + 255,
      buf,
      0,
      255
    );
    const len = copied.terminated ? Math.max(0, copied.bytesWritten - 1) : copied.bytesWritten;
    const stmtText = detokenizeMsxBasicLine(buf.subarray(0, len));
    if (stmtText) {
      this.pendingNewsttCommand = stmtText;
      this.debugLog.info('BASIC', `NEWSTT (&H4601) トークン文を検出: ${stmtText}`, {
        pc: 0x4601,
        step: cpu.stepCount,
        detail: `HL=${hex16(cpu.hl)} A=${hex8(tok)} len=${len}`,
      });
    }
    return 'return_to_host';
  }

  private evalBasicRomExprAt(cpu: Z80Cpu): {
    val: BasicVal;
    literalStrStart?: number;
    literalStrLen?: number;
  } {
    let hl = cpu.hl & 0xffff;
    let ch = cpu.read8(hl);
    for (let i = 0; i < 64 && ch === 0x20; i++) {
      hl = (hl + 1) & 0xffff;
      ch = cpu.read8(hl);
    }

    const advanceHlToNext = (endAddr: number) => {
      let cur = endAddr & 0xffff;
      let nextCh = cpu.read8(cur);
      for (let i = 0; i < 64 && nextCh === 0x20; i++) {
        cur = (cur + 1) & 0xffff;
        nextCh = cpu.read8(cur);
      }
      cpu.hl = cur;
      cpu.a = nextCh;
      cpu.f &= ~(FLAG_Z | FLAG_C);
      if (nextCh === 0x00 || nextCh === 0x3a) cpu.f |= FLAG_Z;
      if (nextCh >= 0x30 && nextCh <= 0x39) cpu.f |= FLAG_C;
    };

    // Fast path for standalone tokenized integer literals (from tokenized BASIC RAM lines)
    let fastVal: number | null = null;
    let fastEnd = hl;
    if (ch === 0x0b || ch === 0x0c || ch === 0x0d || ch === 0x0e || ch === 0x1c) {
      fastVal = cpu.read8((hl + 1) & 0xffff) | (cpu.read8((hl + 2) & 0xffff) << 8);
      fastEnd = (hl + 3) & 0xffff;
    } else if (ch === 0x0f) {
      fastVal = cpu.read8((hl + 1) & 0xffff);
      fastEnd = (hl + 2) & 0xffff;
    } else if (ch >= 0x11 && ch <= 0x1a) {
      fastVal = ch - 0x11;
      fastEnd = (hl + 1) & 0xffff;
    }
    if (fastVal !== null) {
      let peek = fastEnd;
      let peekCh = cpu.read8(peek);
      for (let i = 0; i < 64 && peekCh === 0x20; i++) {
        peek = (peek + 1) & 0xffff;
        peekCh = cpu.read8(peek);
      }
      // Only take the fast path when followed immediately by an argument/statement delimiter
      if (peekCh === 0x00 || peekCh === 0x2c || peekCh === 0x29 || peekCh === 0x3a) {
        advanceHlToNext(peek);
        return { val: fastVal };
      }
    }

    // General path: scan expression bytes up to top-level delimiter (',', ')', ':', or NUL),
    // respecting nested parentheses (for FN calls, arrays, VPEEK, arithmetic) and string quotes.
    const bytes: number[] = [];
    let scan = hl;
    let parenDepth = 0;
    let inQuote = false;
    let hasTokens = false;
    let quoteCount = 0;
    for (let i = 0; i < 240; i++) {
      const b = cpu.read8(scan);
      if (b === 0x00) break;
      if (inQuote) {
        if (b === 0x22) {
          inQuote = false;
          quoteCount++;
        }
        bytes.push(b);
        scan = (scan + 1) & 0xffff;
        continue;
      }
      if (b === 0x22) {
        inQuote = true;
        quoteCount++;
        bytes.push(b);
        scan = (scan + 1) & 0xffff;
        continue;
      }
      if (b === 0x28) {
        parenDepth++;
        bytes.push(b);
        scan = (scan + 1) & 0xffff;
        continue;
      }
      if (b === 0x29) {
        if (parenDepth === 0) break;
        parenDepth--;
        bytes.push(b);
        scan = (scan + 1) & 0xffff;
        continue;
      }
      if (parenDepth === 0 && (b === 0x2c || b === 0x3a)) {
        break;
      }
      if (b >= 0x80 || b < 0x20) {
        hasTokens = true;
      }
      bytes.push(b);
      scan = (scan + 1) & 0xffff;
    }

    advanceHlToNext(scan);

    if (bytes.length === 0) {
      return { val: 0 };
    }

    // Trim trailing spaces from captured expression slice
    let trimmedLen = bytes.length;
    while (trimmedLen > 0 && bytes[trimmedLen - 1] === 0x20) {
      trimmedLen--;
    }
    if (trimmedLen === 0) {
      return { val: 0 };
    }

    // Plain string literal "..." -> zero-copy descriptor pointing directly into RAM buffer
    if (
      !hasTokens &&
      quoteCount === 2 &&
      bytes[0] === 0x22 &&
      bytes[trimmedLen - 1] === 0x22
    ) {
      let str = '';
      for (let i = 1; i < trimmedLen - 1; i++) {
        str += String.fromCharCode(bytes[i]);
      }
      return {
        val: str,
        literalStrStart: (hl + 1) & 0xffff,
        literalStrLen: Math.min(255, trimmedLen - 2),
      };
    }

    let exprStr: string;
    if (hasTokens) {
      exprStr = detokenizeMsxBasicLine(new Uint8Array(bytes.slice(0, trimmedLen))).trim();
    } else {
      let s = '';
      for (let i = 0; i < trimmedLen; i++) {
        s += String.fromCharCode(bytes[i]);
      }
      exprStr = s.trim();
    }
    if (!exprStr) {
      return { val: 0 };
    }
    try {
      const evaluated = this.evalExpr(exprStr);
      return { val: evaluated };
    } catch {
      return { val: 0 };
    }
  }

  private execBasicRomFrmevl(cpu: Z80Cpu): void {
    const res = this.evalBasicRomExprAt(cpu);
    if (typeof res.val === 'string') {
      let strPtr: number;
      let len: number;
      if (res.literalStrStart !== undefined && res.literalStrLen !== undefined) {
        strPtr = res.literalStrStart;
        len = res.literalStrLen;
      } else {
        // Materialize evaluated string expression into dedicated Z80 string buffer (&HF200..&HF2FF)
        strPtr = 0xf200;
        len = Math.min(255, res.val.length);
        for (let i = 0; i < len; i++) {
          const code = res.val.charCodeAt(i);
          this.ram[strPtr + i] = code <= 0xff ? code : toMsxCharCode(res.val[i]);
        }
      }
      this.ram[0xf67a] = len & 0xff;
      this.ram[0xf67b] = strPtr & 0xff;
      this.ram[0xf67c] = (strPtr >> 8) & 0xff;
      this.ram[0xf663] = 3; // VALTYP = string
      this.ram[0xf7f8] = 0x7a;
      this.ram[0xf7f9] = 0xf6;
      cpu.de = 0xf67a;
      return;
    }
    const val = Number.isFinite(res.val) ? Math.trunc(res.val) & 0xffff : 0;
    this.ram[0xf663] = 2; // VALTYP = integer
    this.ram[0xf7f8] = val & 0xff;
    this.ram[0xf7f9] = (val >> 8) & 0xff;
    cpu.de = val;
  }

  private parseBasicRomNumberAt(cpu: Z80Cpu): number {
    const res = this.evalBasicRomExprAt(cpu);
    if (typeof res.val === 'number') {
      return Number.isFinite(res.val) ? Math.trunc(res.val) & 0xffff : 0;
    }
    const n = Number(res.val);
    return Number.isFinite(n) ? Math.trunc(n) & 0xffff : 0;
  }

  private handleSystemCall(
    addr: number,
    cpu: Z80Cpu
  ): 'handled' | 'unhandled' | 'return_to_host' | 'wait' | 'pass' {
    const a16 = addr & 0xffff;
    // MSX-DOS .COM warm boot at &H0000 terminates cleanly back to host
    if (this.comProgramRunning && a16 === 0x0000) {
      this.flushBdosConsoleLog();
      const sp = cpu.sp & 0xffff;
      const stk0 = cpu.read16(sp);
      const stk1 = cpu.read16((sp + 2) & 0xffff);
      const stk2 = cpu.read16((sp + 4) & 0xffff);
      this.debugLog.info('BIOS', 'MSX-DOS .COM ウォームブート (&H0000) でプログラム終了', {
        pc: 0x0000,
        step: cpu.stepCount,
        detail: `A=${hex8(cpu.a)} BC=${hex16(cpu.bc)} DE=${hex16(cpu.de)} HL=${hex16(cpu.hl)} SP=${hex16(sp)} STK=[${hex16(stk0)},${hex16(stk1)},${hex16(stk2)}]`,
      });
      this.comProgramRunning = false;
      return 'return_to_host';
    }
    // MSX-DOS Page 0 inter-slot BIOS vectors (&H000C..&H0038) remain callable even with Page 0 mapped to RAM.
    // For &H0038 (KEYINT), only intercept when the default JP &H0038 stub is still intact so custom .COM ISRs execute.
    if (
      this.comProgramRunning &&
      (a16 === 0x000c ||
        a16 === 0x0014 ||
        a16 === 0x001c ||
        a16 === 0x0024 ||
        a16 === 0x0030 ||
        (a16 === 0x0038 &&
          this.readMapperSegment(this.mapperRegs[0], 0x0038) === 0xc3 &&
          this.readMapperSegment(this.mapperRegs[0], 0x0039) === 0x38 &&
          this.readMapperSegment(this.mapperRegs[0], 0x003a) === 0x00))
    ) {
      const biosRes = this.handleBiosCall(a16, cpu);
      if (biosRes === 'wait') return 'wait';
      return biosRes ? 'handled' : 'unhandled';
    }
    // H.CMD (&HFE0D) unhandled return sentinel: handler executed plain RET without popping SYNERR return addr
    if (a16 === 0xfffa && this.hCmdActive) {
      this.hCmdReturnedUnhandled = true;
      return 'return_to_host';
    }
    // Return trampoline for CALSLT/CALLF/CAL_SEG/CALTSR into Page 0/1/2 RAM: restore previous slot & mapper configuration
    if (a16 === 0xfffc && this.interSlotReturnStack.length > 0) {
      const saved = this.interSlotReturnStack.pop()!;
      this.primarySlotReg = saved.prevPrimary;
      this.secondarySlotRegs[saved.primary] = saved.prevSec;
      if (saved.prevMapperPage !== undefined && saved.prevMapperSeg !== undefined) {
        this.mapperRegs[saved.prevMapperPage] = saved.prevMapperSeg;
      }
      if (saved.fastCaltsrLog) {
        const info = saved.fastCaltsrLog;
        const tag = info.tag ?? 'B=8';
        this.debugLog.info(
          'BIOS',
          `MEMMAN Fast-CALTSR [${tag}] 復帰 ${info.label}Seg=${info.seg} PC=${hex16(info.target)} -> DE=${hex16(cpu.de)} HL=${hex16(cpu.hl)} A=${hex8(cpu.a)}`,
          {
            pc: info.target,
            step: cpu.stepCount,
            detail: `IN(A=${hex8(info.inA)} HL=${hex16(info.inHl)}) OUT(A=${hex8(cpu.a)} BC=${hex16(cpu.bc)} DE=${hex16(cpu.de)} HL=${hex16(cpu.hl)} F=${hex8(cpu.f)})`,
            dedupeKey: `memman-fast-caltsr-ret|${tag}|${info.seg}|${info.target}|${info.inA}|${info.inHl}|${cpu.de & 0xffff}`,
          }
        );
      }
      return 'handled';
    }
    // MSX2/MSX2+ Extended BIOS hook (EXTBIO &HFFCA): intercept built-in hook (F7 01 00 40 C9)
    if (
      a16 === 0xffca &&
      this.ram[0xffca] === 0xf7 &&
      this.ram[0xffcb] === 0x01 &&
      this.ram[0xffcc] === 0x00 &&
      this.ram[0xffcd] === 0x40
    ) {
      return this.handleExtBioCall(cpu);
    }
    // MSX-DOS2 / MEMMAN Memory Mapper Jump Table (&HF2B0..&HF2DF, 16 entries x 3 bytes)
    if (
      a16 >= BasicInterpreter.MAPPER_JUMP_TABLE_ADDR &&
      a16 < BasicInterpreter.MAPPER_JUMP_TABLE_ADDR + 48 &&
      (a16 - BasicInterpreter.MAPPER_JUMP_TABLE_ADDR) % 3 === 0
    ) {
      return this.handleMapperJumpCall(
        (a16 - BasicInterpreter.MAPPER_JUMP_TABLE_ADDR) / 3,
        cpu
      );
    }
    // MEMMAN 2.4 Fast-Call / Direct Entry (B=6 &HF2E0, B=8 &HF2E3, B=3 &HF2F4, B=1 &HF2F7, B=2 &HF2FA)
    if (
      a16 === BasicInterpreter.MEMMAN_FAST_CALL_ADDR ||
      a16 === BasicInterpreter.MEMMAN_FAST_CALL_8_ADDR ||
      a16 === BasicInterpreter.MEMMAN_FAST_CALL_3_ADDR ||
      a16 === BasicInterpreter.MEMMAN_FAST_CALL_1_ADDR ||
      a16 === BasicInterpreter.MEMMAN_FAST_CALL_2_ADDR
    ) {
      return this.handleMemmanFastCall(cpu, a16);
    }
    // Disk-BASIC BDOS vector (&HF37D) or MSX-DOS BDOS (&H0005 / &HF100)
    if (
      (a16 === 0xf37d && this.ram[0xf37d] === 0xc3 && this.ram[0xf37e] === 0x05 && this.ram[0xf37f] === 0x00) ||
      (a16 === 0x0005 && (this.comProgramRunning || (this.primarySlotReg & 0x03) === 0 || this.page0Ram[0x0005] === 0x00)) ||
      (a16 === 0xf100 && this.comProgramRunning)
    ) {
      return this.handleBdosCall(cpu);
    }
    // Page 0 Sub-ROM (&H0000..&H3FFF) when Slot 1 (EXBRSA) is mapped directly via ENASLT / OUT (&HA8)
    if (a16 < 0x4000 && (this.primarySlotReg & 0x03) === 1) {
      const subSlot = this.ram[0xfaf8] || 0x01;
      const res = this.dispatchInterSlotCall(a16, subSlot, cpu, 'CALSLT');
      if (res === 'wait') return 'wait';
      return res ? 'handled' : 'unhandled';
    }
    // Page 1 ROM (&H4000..&H7FFF): intercept unpopulated BASIC ROM (Slot 0) / Slot 1 / Disk ROM (Slot 2)
    // instead of NOP-sliding 16KB into BASIC RAM (&H8000) and re-entering the loaded binary!
    if (a16 >= 0x4000 && a16 < 0x8000) {
      const p1Slot = (this.primarySlotReg >> 2) & 0x03;
      if (p1Slot === 2 && this.isCartRomAddr(a16)) {
        return 'pass';
      }
      if (p1Slot === 1 || p1Slot === 2 || (p1Slot === 0 && !this.page1RamBloaded && this.ram[a16] === 0x00)) {
        return this.handlePage1RomCall(a16, p1Slot, cpu);
      }
    }
    return 'pass';
  }

  private handleMapperJumpCall(fnIdx: number, cpu: Z80Cpu): 'handled' {
    switch (fnIdx) {
      case 0: { // ALL_SEG: A=type (0=user, 1=sys), B=slot -> A=seg, B=slot, NC (C=error)
        const seg = this.allocateMapperSegment((cpu.a & 0x01) !== 0);
        if (seg !== null) {
          cpu.a = seg;
          cpu.b = BasicInterpreter.MAPPER_PRIMARY_SLOT;
          cpu.f &= ~FLAG_C;
        } else {
          cpu.a = 0x00;
          cpu.f |= FLAG_C;
        }
        return 'handled';
      }
      case 1: { // FRE_SEG: A=seg, B=slot -> NC (C=error)
        if (this.freeMapperSegment(cpu.a & 0xff)) {
          cpu.f &= ~FLAG_C;
        } else {
          cpu.f |= FLAG_C;
        }
        return 'handled';
      }
      case 2: // RD_SEG: A=seg, HL=addr -> A=byte
        cpu.a = this.readMapperSegment(cpu.a & BasicInterpreter.MAPPER_SEG_MASK, cpu.hl & 0x3fff);
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 3: // WR_SEG: A=seg, HL=addr, E=value
        this.writeMapperSegment(cpu.a & BasicInterpreter.MAPPER_SEG_MASK, cpu.hl & 0x3fff, cpu.e & 0xff);
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 4: { // CAL_SEG: IYh=slot, IYl=seg (fallback A=seg), IX=addr
        const slot = ((cpu.iy >> 8) & 0xff) || BasicInterpreter.MAPPER_PRIMARY_SLOT;
        const seg = (cpu.iy & 0xff) || (cpu.a & 0xff);
        const target = cpu.ix & 0xffff;
        return this.callMapperSegmentRoutine(cpu, seg, slot, target);
      }
      case 5: // CALLS
        this.debugLog.warn('BIOS', `未実装 Mapper Jump Table 呼出: fn=${fnIdx}`, {
          pc: cpu.pc,
          step: cpu.stepCount,
          detail: `A=${hex8(cpu.a)} HL=${hex16(cpu.hl)} IX=${hex16(cpu.ix)} IY=${hex16(cpu.iy)}`,
          dedupeKey: `mapper-jump-unhandled|${fnIdx}`,
        });
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 6: // PUT_PH: A=seg, H=high addr
        this.mapperRegs[(cpu.h >> 6) & 0x03] = cpu.a & BasicInterpreter.MAPPER_SEG_MASK;
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 7: // GET_PH: H=high addr -> A=seg
        cpu.a = this.mapperRegs[(cpu.h >> 6) & 0x03];
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 8: // PUT_P0
        this.mapperRegs[0] = cpu.a & BasicInterpreter.MAPPER_SEG_MASK;
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 9: // GET_P0
        cpu.a = this.mapperRegs[0];
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 10: // PUT_P1
        this.mapperRegs[1] = cpu.a & BasicInterpreter.MAPPER_SEG_MASK;
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 11: // GET_P1
        cpu.a = this.mapperRegs[1];
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 12: // PUT_P2
        this.mapperRegs[2] = cpu.a & BasicInterpreter.MAPPER_SEG_MASK;
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 13: // GET_P2
        cpu.a = this.mapperRegs[2];
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 14: // PUT_P3
        this.mapperRegs[3] = cpu.a & BasicInterpreter.MAPPER_SEG_MASK;
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 15: // GET_P3
        cpu.a = this.mapperRegs[3];
        cpu.f &= ~FLAG_C;
        return 'handled';
      default:
        return 'handled';
    }
  }

  private handleMemmanExtBio(fnId: number, cpu: Z80Cpu): 'handled' {
    switch (fnId) {
      case 0x00: // Legacy presence/version check
      case 0x1e: { // MEMMAN 2.4 GETVER / INIMEM presence check (D='M' &H4D, E=&H1E, A='e' &H65)
        this.syncMapperVarTable();
        const freeSegs = this.getFreeMapperSegmentCount();
        cpu.a = 0xff; // &HFF — confirms MEMMAN 2.4+ is installed (e.g. ADD A,1 / LD A,0 / ADC A,A -> 1)
        cpu.de = 0x0240; // MEMMAN v2.40 in DE (D=02h major, E=40h minor BCD; differs from input &H4D1E)
        cpu.hl = BasicInterpreter.MAPPER_JUMP_TABLE_ADDR; // Page 3 MEMMAN/Mapper jump table (&HF2B0, JP entries)
        cpu.b = BasicInterpreter.MAPPER_TOTAL_SEGMENTS;
        cpu.c = freeSegs;
        cpu.f &= ~(FLAG_C | FLAG_Z);
        return 'handled';
      }
      case 0x01: // ALL_SEG / GETSEG
      case 0x20: // MEMMAN 2.4 GET_P (query Page B=0..3 slot/seg -> H=slot, L=seg; fallback allocate if B>3)
      case 0x21: { // Alias for GETSEG
        if (fnId === 0x20 && (cpu.b & 0xff) <= 3) {
          const page = cpu.b & 0x03;
          const curSlot = (this.primarySlotReg >> (page * 2)) & 0x03;
          const curSeg = this.mapperRegs[page] & BasicInterpreter.MAPPER_SEG_MASK;
          cpu.hl = ((curSlot & 0xff) << 8) | (curSeg & 0xff);
          cpu.a = curSeg;
          cpu.f &= ~FLAG_C;
          return 'handled';
        }
        const seg = this.allocateMapperSegment((cpu.b & 0x40) !== 0 || (cpu.a & 0x01) !== 0);
        if (seg !== null) {
          cpu.a = seg;
          cpu.b = BasicInterpreter.MAPPER_PRIMARY_SLOT;
          cpu.hl = (BasicInterpreter.MAPPER_PRIMARY_SLOT << 8) | (seg & 0xff);
          cpu.f &= ~FLAG_C;
        } else {
          cpu.a = 0x00;
          cpu.hl = 0x0000;
          cpu.f |= FLAG_C;
        }
        return 'handled';
      }
      case 0x02: // FRE_SEG / FRESEG
      case 0x22: { // MEMMAN 2.4 FRESEG (free 16KB segment)
        if (this.freeMapperSegment(cpu.a & 0xff)) {
          cpu.f &= ~FLAG_C;
        } else {
          cpu.f |= FLAG_C;
        }
        return 'handled';
      }
      case 0x03: // RD_SEG: A=seg, HL=addr -> A=byte
        cpu.a = this.readMapperSegment(cpu.a & BasicInterpreter.MAPPER_SEG_MASK, cpu.hl & 0x3fff);
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x04: // WR_SEG: A=seg, HL=addr, C=value
        this.writeMapperSegment(cpu.a & BasicInterpreter.MAPPER_SEG_MASK, cpu.hl & 0x3fff, cpu.c & 0xff);
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x06: // PUT_PH
        this.mapperRegs[(cpu.h >> 6) & 0x03] = cpu.a & BasicInterpreter.MAPPER_SEG_MASK;
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x07: // GET_PH
        cpu.a = this.mapperRegs[(cpu.h >> 6) & 0x03];
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x08: // PUT_P0
        this.mapperRegs[0] = cpu.a & BasicInterpreter.MAPPER_SEG_MASK;
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x09: // GET_P0
        cpu.a = this.mapperRegs[0];
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x0a: { // MEMMAN 2.4 GETSEG: allocate 16KB segment (B=type/flags -> H=slot, L=seg; HL=0 & C=1 on fail)
        const isResident = (cpu.b & 0x40) !== 0 || (cpu.a & 0x01) !== 0;
        const seg = this.allocateMapperSegment(isResident);
        if (seg !== null) {
          cpu.hl = (BasicInterpreter.MAPPER_PRIMARY_SLOT << 8) | (seg & 0xff);
          cpu.a = seg & 0xff;
          cpu.f &= ~FLAG_C;
        } else {
          cpu.hl = 0x0000;
          cpu.a = 0x00;
          cpu.f |= FLAG_C;
        }
        this.debugLog.info(
          'BIOS',
          `MEMMAN GETSEG (&H0A): ${seg !== null ? `Seg=${seg} Slot=${hex8(BasicInterpreter.MAPPER_PRIMARY_SLOT)} (HL=${hex16(cpu.hl)})` : '確保失敗 (HL=&H0000)'}`,
          {
            pc: 0xffca,
            step: cpu.stepCount,
            detail: `B=${hex8(cpu.b)} RES=${isResident ? 1 : 0} HL=${hex16(cpu.hl)}`,
            dedupeKey: `memman-getseg-0a|${seg ?? -1}|${cpu.b & 0xff}`,
          }
        );
        return 'handled';
      }
      case 0x0b: { // MEMMAN 2.4 RESSEG / CHGSEG: mark segment HL (H=slot, L=seg) as resident/system
        const seg = cpu.l & BasicInterpreter.MAPPER_SEG_MASK;
        if (seg >= 4 && seg < BasicInterpreter.MAPPER_TOTAL_SEGMENTS) {
          this.mapperSegState[seg] = 1;
          if (!this.mapperExtraBanks.has(seg)) {
            this.mapperExtraBanks.set(seg, new Uint8Array(0x4000));
          }
          this.syncMapperVarTable();
        }
        cpu.f &= ~FLAG_C;
        this.debugLog.info(
          'BIOS',
          `MEMMAN RESSEG (&H0B): Seg=${seg} Slot=${hex8(cpu.h)} (HL=${hex16(cpu.hl)})`,
          {
            pc: 0xffca,
            step: cpu.stepCount,
            detail: `B=${hex8(cpu.b)} HL=${hex16(cpu.hl)}`,
            dedupeKey: `memman-resseg-0b|${cpu.hl & 0xffff}`,
          }
        );
        return 'handled';
      }
      case 0x0c: { // MEMMAN 2.4 FRESEG: free segment HL (H=slot, L=seg)
        if (this.freeMapperSegment(cpu.l & 0xff)) {
          cpu.f &= ~FLAG_C;
        } else {
          cpu.f |= FLAG_C;
        }
        return 'handled';
      }
      case 0x0d: // GET_P2
        cpu.a = this.mapperRegs[2];
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x0e: // PUT_P3
        this.mapperRegs[3] = cpu.a & BasicInterpreter.MAPPER_SEG_MASK;
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x0f: // GET_P3
        cpu.a = this.mapperRegs[3];
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x10: { // GET_INF: mapper variable table & segment counts
        this.syncMapperVarTable();
        cpu.a = BasicInterpreter.MAPPER_PRIMARY_SLOT;
        cpu.b = BasicInterpreter.MAPPER_TOTAL_SEGMENTS;
        cpu.c = this.getFreeMapperSegmentCount();
        cpu.hl = BasicInterpreter.MAPPER_VAR_TABLE_ADDR;
        cpu.f &= ~FLAG_C;
        return 'handled';
      }
      case 0x1f: { // Get MEMMAN / Mapper jump table address
        this.syncMapperVarTable();
        cpu.a = BasicInterpreter.MAPPER_PRIMARY_SLOT;
        cpu.b = BasicInterpreter.MAPPER_TOTAL_SEGMENTS;
        cpu.c = this.getFreeMapperSegmentCount();
        cpu.hl = BasicInterpreter.MAPPER_JUMP_TABLE_ADDR;
        cpu.f &= ~FLAG_C;
        return 'handled';
      }
      case 0x23: { // SWPSEG: map segment A into page B (default Page 1), return previous segment in A
        const page = cpu.b <= 3 ? cpu.b & 0x03 : 1;
        const prev = this.mapperRegs[page];
        this.mapperRegs[page] = cpu.a & BasicInterpreter.MAPPER_SEG_MASK;
        cpu.a = prev;
        cpu.f &= ~FLAG_C;
        return 'handled';
      }
      case 0x24: // FREALL: free all user-allocated segments
        this.freeAllUserMapperSegments();
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x26: // MEMMAN 2.4 RDSEG: A=seg, HL=addr -> A=byte
        cpu.a = this.readMapperSegment(cpu.a & BasicInterpreter.MAPPER_SEG_MASK, cpu.hl & 0x3fff);
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x28: // MEMMAN 2.4 WRSEG: A=seg, HL=addr, C=value
        this.writeMapperSegment(cpu.a & BasicInterpreter.MAPPER_SEG_MASK, cpu.hl & 0x3fff, cpu.c & 0xff);
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x2a: { // MEMMAN 2.4 CALSEG: A=seg, B=slot (optional), IX/HL=target addr
        const seg = cpu.a & BasicInterpreter.MAPPER_SEG_MASK;
        const slot = (cpu.b & 0xff) !== 0 ? cpu.b & 0xff : BasicInterpreter.MAPPER_PRIMARY_SLOT;
        const target =
          cpu.ix >= 0x4000 && cpu.ix < 0xc000
            ? cpu.ix & 0xffff
            : cpu.hl >= 0x4000 && cpu.hl < 0xc000
              ? cpu.hl & 0xffff
              : 0x4000;
        return this.callMapperSegmentRoutine(cpu, seg, slot, target);
      }
      case 0x2e: // MEMMAN 2.4 GETSLT: get primary mapper slot
        cpu.a = BasicInterpreter.MAPPER_PRIMARY_SLOT;
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x30: // MEMMAN 2.4 SETSLT: no-op
        cpu.f &= ~FLAG_C;
        return 'handled';
      case 0x32: { // MEMMAN 2.4 GETINF (D='M' &H4D, E=&H32, B=subfunction)
        const sub = cpu.b & 0xff;
        const totalSegs = BasicInterpreter.MAPPER_TOTAL_SEGMENTS;
        const freeSegs = this.getFreeMapperSegmentCount();
        switch (sub) {
          case 0x00: // Total 16KB segments
            cpu.hl = totalSegs;
            break;
          case 0x01: // MEMMAN 2.4 SPE_P1: fast switch Page 1 (HL: H=slot, L=seg)
            cpu.hl = BasicInterpreter.MEMMAN_FAST_CALL_1_ADDR;
            break;
          case 0x02: // MEMMAN 2.4 SPE_P2: fast switch Page 2 (HL: H=slot, L=seg)
            cpu.hl = BasicInterpreter.MEMMAN_FAST_CALL_2_ADDR;
            break;
          case 0x03: // MEMMAN 2.4 Fast CALTSR (BC: B=slot, C=seg)
            cpu.hl = BasicInterpreter.MEMMAN_FAST_CALL_3_ADDR;
            break;
          case 0x04: // Free RAM mapper segments
            cpu.hl = freeSegs;
            break;
          case 0x05: // Total MegaRAM segments
            cpu.hl = 0x0000;
            break;
          case 0x06: // MEMMAN direct call entry address in Page 3 RAM (called with E=fnId)
            cpu.hl = BasicInterpreter.MEMMAN_FAST_CALL_ADDR;
            break;
          case 0x07: // MEMMAN version number in HL (H=major 2, L=minor 4 -> &H0204 = v2.4)
            cpu.hl = 0x0204;
            break;
          case 0x08: // MEMMAN 2.4 extended fast CALTSR (IXh=slot, IXl=seg, IY=offset/addr)
            cpu.hl = BasicInterpreter.MEMMAN_FAST_CALL_8_ADDR;
            break;
          default:
            this.debugLog.warn('BIOS', `未実装 MEMMAN GETINF (&H32) サブ機能: B=${hex8(sub)}`, {
              pc: 0xffca,
              step: cpu.stepCount,
              detail: `A=${hex8(cpu.a)} BC=${hex16(cpu.bc)} HL=${hex16(cpu.hl)}`,
              dedupeKey: `memman-getinf|${sub}`,
            });
            cpu.hl = 0x0000;
            break;
        }
        cpu.f &= ~FLAG_C;
        return 'handled';
      }
      case 0x36:
      case 0x38: { // MEMMAN 2.4 INSTSR: register TSR name at (HL)
        const { name, rawHex } = this.readMemmanTsrName(cpu, cpu.hl & 0xffff);
        const key = name || `TSR_${this.memmanNextTsrId}`;
        const rawA = cpu.a & 0xff;
        const seg =
          rawA >= 4 && rawA < BasicInterpreter.MAPPER_TOTAL_SEGMENTS
            ? rawA
            : this.pendingTsrInstall
              ? this.pendingTsrInstall.seg
              : this.mapperRegs[1] >= 4 && this.mapperRegs[1] < BasicInterpreter.MAPPER_TOTAL_SEGMENTS
                ? this.mapperRegs[1]
                : (this.allocateMapperSegment(true) ?? 4);
        const slot = (cpu.b & 0xff) !== 0 ? cpu.b & 0xff : BasicInterpreter.MAPPER_PRIMARY_SLOT;
        const defaultAddr =
          this.pendingTsrInstall &&
          this.pendingTsrInstall.entryAddr >= 0x4000 &&
          this.pendingTsrInstall.entryAddr < 0x8000
            ? this.pendingTsrInstall.entryAddr
            : 0x4000;
        const addr = cpu.ix >= 0x4000 && cpu.ix < 0x8000 ? cpu.ix & 0xffff : defaultAddr;
        const entry = this.registerMemmanTsrEntry(key, seg, slot, addr, this.pendingTsrInstall?.filename);
        if (this.pendingTsrInstall && !this.pendingTsrInstall.registeredNames.includes(entry.name)) {
          this.pendingTsrInstall.registeredNames.push(entry.name);
        }
        this.debugLog.info(
          'BIOS',
          `MEMMAN INSTSR (${hex8(fnId)}): "${entry.name}" を登録 (ID=${entry.id}, Seg=${entry.seg}, Slot=${hex8(entry.slot)})`,
          {
            pc: 0xffca,
            step: cpu.stepCount,
            detail: `A=${hex8(cpu.a)} BC=${hex16(cpu.bc)} DE=${hex16(cpu.de)} HL=${hex16(cpu.hl)} IX=${hex16(cpu.ix)} IY=${hex16(cpu.iy)} RAW=[${rawHex}]`,
          }
        );
        cpu.a = entry.id & 0xff;
        cpu.b = entry.slot & 0xff;
        cpu.f &= ~FLAG_C;
        return 'handled';
      }
      case 0x3a: { // MEMMAN 2.4 REMTSR: remove TSR name at (HL)
        const { name } = this.readMemmanTsrName(cpu, cpu.hl & 0xffff);
        const existing = name ? this.memmanTsrs.get(name) : undefined;
        if (existing) {
          this.memmanTsrs.delete(name);
          if (existing.seg >= 4 && existing.seg < BasicInterpreter.MAPPER_TOTAL_SEGMENTS) {
            this.freeMapperSegment(existing.seg);
          }
          this.debugLog.info('BIOS', `MEMMAN REMTSR (&H3A): "${name}" を解除 (Seg=${existing.seg})`);
          cpu.f &= ~FLAG_C;
        } else {
          cpu.f |= FLAG_C;
        }
        return 'handled';
      }
      case 0x3c: { // MEMMAN 2.4 CALTSR: call registered TSR (A=ID/Seg, IX=optional entry addr)
        const reqId = cpu.a & 0xff;
        let entry:
          | { id: number; name: string; seg: number; slot: number; addr: number; sourceFile?: string }
          | undefined;
        for (const tsr of this.memmanTsrs.values()) {
          if (tsr.id === reqId || tsr.seg === reqId) {
            entry = tsr;
            break;
          }
        }
        if (!entry && reqId === 0 && this.memmanTsrs.size === 1) {
          entry = this.memmanTsrs.values().next().value;
        }
        if (!entry) {
          this.debugLog.warn('BIOS', `MEMMAN CALTSR (&H3C): 未登録 TSR (A=${hex8(reqId)})`, {
            pc: 0xffca,
            step: cpu.stepCount,
            detail: `A=${hex8(cpu.a)} BC=${hex16(cpu.bc)} HL=${hex16(cpu.hl)} IX=${hex16(cpu.ix)}`,
            dedupeKey: `memman-caltsr-miss|${reqId}`,
          });
          cpu.f |= FLAG_C;
          return 'handled';
        }
        const target = cpu.ix >= 0x4000 && cpu.ix < 0x8000 ? cpu.ix & 0xffff : entry.addr;
        this.debugLog.info(
          'BIOS',
          `MEMMAN CALTSR (&H3C): "${entry.name}" (Seg=${entry.seg}, PC=${hex16(target)}) 呼出`,
          {
            pc: target,
            step: cpu.stepCount,
            detail: `A=${hex8(cpu.a)} BC=${hex16(cpu.bc)} DE=${hex16(cpu.de)} HL=${hex16(cpu.hl)} IX=${hex16(cpu.ix)}`,
            dedupeKey: `memman-caltsr|${entry.name}|${target}`,
          }
        );
        return this.callMapperSegmentRoutine(cpu, entry.seg, entry.slot, target);
      }
      case 0x3e: { // MEMMAN 2.4 CHKTSR: check if TSR named at (HL) is installed (NC=installed, C=not found)
        const { name, rawHex } = this.readMemmanTsrName(cpu, cpu.hl & 0xffff);
        const entry = name ? this.memmanTsrs.get(name) : undefined;
        this.debugLog.info(
          'BIOS',
          `MEMMAN CHKTSR (&H3E): "${name}" -> ${entry ? `登録済み (ID=${entry.id}, Seg=${entry.seg}, Slot=${hex8(entry.slot)})` : '未登録 (C=1)'}`,
          {
            pc: 0xffca,
            step: cpu.stepCount,
            detail: `HL=${hex16(cpu.hl)} RAW=[${rawHex}]`,
            dedupeKey: `memman-chktsr|${name}|${entry ? 1 : 0}`,
          }
        );
        if (entry) {
          cpu.a = entry.seg & 0xff;
          cpu.b = entry.slot & 0xff;
          cpu.c = entry.seg & 0xff;
          cpu.f &= ~FLAG_C;
        } else {
          cpu.a = 0x00;
          cpu.f |= FLAG_C;
        }
        return 'handled';
      }
      case 0x46: { // MEMMAN 2.4 RESMEM / GETMEM: allocate HL bytes in resident Page 3 RAM -> HL=addr (0 if fail)
        const reqSize = cpu.hl & 0xffff;
        const allocAddr = this.allocateMemmanPage3Ram(reqSize);
        if (allocAddr !== null) {
          cpu.hl = allocAddr;
          cpu.f &= ~FLAG_C;
        } else {
          cpu.hl = 0x0000;
          cpu.f |= FLAG_C;
        }
        this.debugLog.info(
          'BIOS',
          `MEMMAN RESMEM (&H46): ${reqSize}B -> ${allocAddr !== null ? hex16(allocAddr) : '確保失敗 (HL=&H0000)'}`,
          {
            pc: 0xffca,
            step: cpu.stepCount,
            detail: `REQ=${hex16(reqSize)} ADDR=${hex16(cpu.hl)}`,
            dedupeKey: `memman-resmem|${reqSize}|${allocAddr ?? 0}`,
          }
        );
        return 'handled';
      }
      case 0x48: { // MEMMAN 2.4 FREMEM: release resident Page 3 RAM (no-op)
        cpu.f &= ~FLAG_C;
        return 'handled';
      }
      default:
        this.debugLog.warn('BIOS', `未実装 MEMMAN EXTBIO 呼出: E=${hex8(fnId)}`, {
          pc: 0xffca,
          step: cpu.stepCount,
          detail: `A=${hex8(cpu.a)} BC=${hex16(cpu.bc)} HL=${hex16(cpu.hl)}`,
          dedupeKey: `memman-unhandled|${fnId}`,
        });
        cpu.f &= ~FLAG_C;
        return 'handled';
    }
  }

  private callMapperSegmentRoutine(
    cpu: Z80Cpu,
    seg: number,
    slot: number,
    targetAddr: number,
    preserveFlags = false,
    fastCaltsrLog?: {
      tag?: string;
      label: string;
      seg: number;
      slot: number;
      target: number;
      inA: number;
      inHl: number;
    }
  ): 'handled' {
    const target = targetAddr & 0xffff;
    const page = (target >> 14) & 0x03;
    const primary = (slot & 0x03) || BasicInterpreter.MAPPER_PRIMARY_SLOT;
    const resolvedSeg = seg & BasicInterpreter.MAPPER_SEG_MASK;
    if (page < 3 && this.interSlotReturnStack.length < 16) {
      this.interSlotReturnStack.push({
        prevPrimary: this.primarySlotReg,
        primary,
        prevSec: this.secondarySlotRegs[primary],
        prevMapperPage: page,
        prevMapperSeg: this.mapperRegs[page],
        fastCaltsrLog,
      });
      const shift = page * 2;
      this.primarySlotReg = (this.primarySlotReg & ~(0x03 << shift)) | (primary << shift);
      if ((slot & 0x80) !== 0) {
        const sub = (slot >> 2) & 0x03;
        this.secondarySlotRegs[primary] =
          (this.secondarySlotRegs[primary] & ~(0x03 << shift)) | (sub << shift);
      }
      this.mapperRegs[page] = resolvedSeg;
      cpu.push16(0xfffc);
    }
    if (!preserveFlags) {
      cpu.f &= ~FLAG_C;
    }
    cpu.push16(target);
    return 'handled';
  }

  private readMemmanTsrName(cpu: Z80Cpu, addr: number): { name: string; rawHex: string } {
    const raw: string[] = [];
    let chars = '';
    let ended = false;
    for (let i = 0; i < 8; i++) {
      const b = cpu.read8((addr + i) & 0xffff);
      raw.push(b.toString(16).toUpperCase().padStart(2, '0'));
      if (!ended) {
        if (b === 0x00) {
          ended = true;
        } else if (b >= 0x20 && b <= 0x7e) {
          chars += String.fromCharCode(b);
        } else {
          ended = true;
        }
      }
    }
    return { name: chars.trim().toUpperCase(), rawHex: raw.join(' ') };
  }

  private handleMemmanFastCall(cpu: Z80Cpu, entryAddr: number): 'handled' {
    const retAddr = cpu.read16(cpu.sp);
    const postBytes: string[] = [];
    for (let i = 0; i < 16; i++) {
      postBytes.push(cpu.read8((retAddr + i) & 0xffff).toString(16).toUpperCase().padStart(2, '0'));
    }

    // MEMMAN 2.4 GETINF B=1 (&HF2F7) / B=2 (&HF2FA): Fast SPE_P1 / SPE_P2 (switch Page 1 or Page 2)
    // Input: H = Slot, L = Segment.
    if (
      entryAddr === BasicInterpreter.MEMMAN_FAST_CALL_1_ADDR ||
      entryAddr === BasicInterpreter.MEMMAN_FAST_CALL_2_ADDR
    ) {
      const page = entryAddr === BasicInterpreter.MEMMAN_FAST_CALL_1_ADDR ? 1 : 2;
      const slot = cpu.h & 0xff;
      const seg = cpu.l & BasicInterpreter.MAPPER_SEG_MASK;
      const primary = slot & 0x03;
      const shift = page * 2;
      this.primarySlotReg = (this.primarySlotReg & ~(0x03 << shift)) | (primary << shift);
      if ((slot & 0x80) !== 0) {
        const sub = (slot >> 2) & 0x03;
        this.secondarySlotRegs[primary] =
          (this.secondarySlotRegs[primary] & ~(0x03 << shift)) | (sub << shift);
      }
      if (primary === BasicInterpreter.MAPPER_PRIMARY_SLOT) {
        this.mapperRegs[page] = seg;
      }
      this.debugLog.info(
        'BIOS',
        `MEMMAN Fast-SPE_P${page} [B=${page}] (${hex16(entryAddr)}): Slot=${hex8(slot)} Seg=${seg} (HL=${hex16(cpu.hl)})`,
        {
          pc: entryAddr,
          step: cpu.stepCount,
          detail: `RET=${hex16(retAddr)} A=${hex8(cpu.a)} BC=${hex16(cpu.bc)} DE=${hex16(cpu.de)} POST=[${postBytes.join(' ')}]`,
          dedupeKey: `memman-fast-spe|${page}|${slot}|${seg}|${retAddr}`,
        }
      );
      return 'handled';
    }

    // MEMMAN 2.4 GETINF B=3 (&HF2F4) & B=8 (&HF2E3): Fast TSR / Inter-Segment Call (CALTSR)
    // - B=3: Input B = Slot, C = Segment (fallback IX if BC=0), calls TSR entry point in Page 1.
    // - B=8: Input IXh = Slot, IXl = Segment (fallback BC if IX=0), IY = target addr or offset from TSR entry.
    // All other registers (AF, BC, DE, HL) are passed through untouched to the TSR routine.
    if (
      entryAddr === BasicInterpreter.MEMMAN_FAST_CALL_8_ADDR ||
      entryAddr === BasicInterpreter.MEMMAN_FAST_CALL_3_ADDR
    ) {
      const isB3 = entryAddr === BasicInterpreter.MEMMAN_FAST_CALL_3_ADDR;
      const tag = isB3 ? 'B=3' : 'B=8';
      let slot: number;
      let seg: number;
      if (isB3) {
        const useIxFallback = (cpu.bc & 0xffff) === 0 && (cpu.ix & 0xffff) !== 0;
        slot = useIxFallback ? ((cpu.ix >> 8) & 0xff) : (cpu.b & 0xff);
        seg = useIxFallback ? (cpu.ix & 0xff) : (cpu.c & 0xff);
      } else {
        const useBcFallback = (cpu.ix & 0xffff) === 0 && (cpu.bc & 0xffff) !== 0;
        slot = useBcFallback ? (cpu.b & 0xff) : ((cpu.ix >> 8) & 0xff);
        seg = useBcFallback ? (cpu.c & 0xff) : (cpu.ix & 0xff);
      }
      let tsrEntry:
        | { id: number; name: string; seg: number; slot: number; addr: number; sourceFile?: string }
        | undefined;
      for (const tsr of this.memmanTsrs.values()) {
        if (tsr.seg === seg) {
          tsrEntry = tsr;
          if (tsr.slot === slot) break;
        }
      }
      const baseAddr = tsrEntry && tsrEntry.addr >= 0x4000 && tsrEntry.addr < 0x8000 ? tsrEntry.addr : 0x4000;
      let target = baseAddr;
      if (!isB3) {
        const iy = cpu.iy & 0xffff;
        if (iy >= 0x4000 && iy < 0x8000) {
          target = iy;
        } else if (iy < 0x4000 && baseAddr + iy < 0x8000) {
          target = (baseAddr + iy) & 0xffff;
        }
      }
      const tsrLabel = tsrEntry ? `"${tsrEntry.name}" ` : '';
      this.debugLog.info(
        'BIOS',
        `MEMMAN Fast-CALTSR [${tag}] (${hex16(entryAddr)}) -> ${tsrLabel}Seg=${seg} Slot=${hex8(slot)} PC=${hex16(target)}`,
        {
          pc: entryAddr,
          step: cpu.stepCount,
          detail: `A=${hex8(cpu.a)} BC=${hex16(cpu.bc)} DE=${hex16(cpu.de)} HL=${hex16(cpu.hl)} IX=${hex16(cpu.ix)} IY=${hex16(cpu.iy)} F=${hex8(cpu.f)} RET=${hex16(retAddr)} POST=[${postBytes.join(' ')}]`,
          dedupeKey: `memman-fast-caltsr|${tag}|${seg}|${slot}|${target}|${cpu.a & 0xff}|${cpu.hl & 0xffff}|${retAddr}`,
        }
      );
      return this.callMapperSegmentRoutine(cpu, seg, slot, target, true, {
        tag,
        label: tsrLabel,
        seg,
        slot,
        target,
        inA: cpu.a & 0xff,
        inHl: cpu.hl & 0xffff,
      });
    }

    this.debugLog.info(
      'BIOS',
      `MEMMAN Fast-Call [B=6] (${hex16(entryAddr)}): A=${hex8(cpu.a)} BC=${hex16(cpu.bc)} DE=${hex16(cpu.de)} HL=${hex16(cpu.hl)}`,
      {
        pc: entryAddr,
        step: cpu.stepCount,
        detail: `RET=${hex16(retAddr)} IX=${hex16(cpu.ix)} IY=${hex16(cpu.iy)} F=${hex8(cpu.f)} POST=[${postBytes.join(' ')}]`,
        dedupeKey: `memman-fastcall|${entryAddr}|${cpu.e & 0xff}|${cpu.b & 0xff}|${retAddr}`,
      }
    );
    return this.handleMemmanExtBio(cpu.e & 0xff, cpu);
  }

  private handleExtBioCall(cpu: Z80Cpu): 'handled' {
    const devId = cpu.d & 0xff;
    const fnId = cpu.e & 0xff;
    const retAddr = cpu.read16(cpu.sp);
    const postBytes: string[] = [];
    for (let i = 0; i < 16; i++) {
      postBytes.push(cpu.read8((retAddr + i) & 0xffff).toString(16).toUpperCase().padStart(2, '0'));
    }
    this.debugLog.info(
      'BIOS',
      `EXTBIO (&HFFCA): D=${hex8(devId)} E=${hex8(fnId)} A=${hex8(cpu.a)} HL=${hex16(cpu.hl)}`,
      {
        pc: 0xffca,
        step: cpu.stepCount,
        detail: `RET=${hex16(retAddr)} BC=${hex16(cpu.bc)} F=${hex8(cpu.f)} POST=[${postBytes.join(' ')}]`,
        dedupeKey: `extbio|${devId}|${fnId}|${cpu.a & 0xff}|${retAddr}`,
      }
    );
    if (devId === 0x00 && fnId === 0x00) {
      // Broadcast: append installed Extended BIOS device IDs at (HL) and advance HL
      const hl = cpu.hl & 0xffff;
      cpu.write8(hl, 0x04); // 0x04 = MSX-DOS2 Memory Mapper
      cpu.write8((hl + 1) & 0xffff, 0x11); // 0x11 = MSX2/MSX2+ Kanji Driver (KNJDRV)
      cpu.write8((hl + 2) & 0xffff, 0x4d); // 0x4D = MEMMAN ('M')
      cpu.hl = (hl + 3) & 0xffff;
      return 'handled';
    }
    if (devId === 0x04) {
      // MSX-DOS2 Memory Mapper Support Routines
      if (fnId === 0x01) {
        // Get mapper variable table -> A = primary slot, HL = table addr
        this.syncMapperVarTable();
        cpu.a = BasicInterpreter.MAPPER_PRIMARY_SLOT;
        cpu.hl = BasicInterpreter.MAPPER_VAR_TABLE_ADDR;
      } else if (fnId === 0x02) {
        // Get mapper jump table -> A = total segments, B = primary slot, C = free segments, HL = jump table addr
        this.syncMapperVarTable();
        cpu.a = BasicInterpreter.MAPPER_TOTAL_SEGMENTS;
        cpu.b = BasicInterpreter.MAPPER_PRIMARY_SLOT;
        cpu.c = this.getFreeMapperSegmentCount();
        cpu.hl = BasicInterpreter.MAPPER_JUMP_TABLE_ADDR;
      }
      return 'handled';
    }
    if (devId === 0x4d) {
      // MEMMAN (MSX-Club Gouda Extended Memory Manager, Device ID 'M' = &H4D)
      return this.handleMemmanExtBio(fnId, cpu);
    }
    if (devId === 0x11) {
      // MSX2/MSX2+ Kanji Driver (KNJDRV)
      if (fnId === 0x00) {
        // Get Kanji driver status / mode:
        // - Callers using MSX-DOS2 convention pass A=&HFF and check A != &HFF (0=ANK, 1..4=KANJI0..3).
        // - Callers using XOR A (A=0) presence check test OR A / JR Z, no_kanji: return 1 (non-zero)
        //   when in ANK mode so Kanji driver presence is reliably detected in both conventions.
        const inA = cpu.a & 0xff;
        const modeVal =
          this.kanjiMode === null
            ? inA === 0x00
              ? 1
              : 0
            : (this.kanjiMode + 1) & 0xff;
        cpu.a = modeVal;
        cpu.f =
          (cpu.f & 0x28) |
          (modeVal & FLAG_S) |
          (modeVal === 0 ? FLAG_Z : 0);
      } else if (fnId === 0x01) {
        // Set Kanji mode (0=ANK, 1..4=KANJI0..3)
        const mode = cpu.a & 0xff;
        this.setKanjiMode(mode === 0 ? null : Math.max(0, Math.min(3, mode - 1)));
        cpu.f &= ~FLAG_C;
      }
      return 'handled';
    }
    // Unhandled device ID: preserve registers cleanly (equivalent to reaching RET at end of hook chain)
    return 'handled';
  }

  private logOpFromCode(logCode: number, fallback: LogicalOp = 'PSET'): LogicalOp {
    switch (logCode & 0x0f) {
      case 0: return 'PSET';
      case 1: return 'AND';
      case 2: return 'OR';
      case 3: return 'XOR';
      case 4: return 'PRESET';
      case 8: return 'TPSET';
      case 9: return 'TAND';
      case 10: return 'TOR';
      case 11: return 'TXOR';
      case 12: return 'TPRESET';
      default: return fallback;
    }
  }

  private execBiosGrpPrt(cpu: Z80Cpu): void {
    const ch = cpu.a & 0xff;
    const isGraphicPrefix = this.ram[0xfca6] !== 0; // GRPHED (&HFCA6)
    if (isGraphicPrefix) {
      this.ram[0xfca6] = 0;
    } else if (ch === 0x01) {
      this.ram[0xfca6] = 1;
      return;
    }
    if (this.display.screenMode < 2) return;
    if (this.display.screenMode >= 5) {
      this.display.setPage(undefined, this.ram[0xfaf6] & 0x03, true);
    }
    const gxRaw = this.ram[0xfcb7] | (this.ram[0xfcb8] << 8);
    const gyRaw = this.ram[0xfcb9] | (this.ram[0xfcba] << 8);
    const x = gxRaw >= 0x8000 ? gxRaw - 0x10000 : gxRaw;
    const y = gyRaw >= 0x8000 ? gyRaw - 0x10000 : gyRaw;
    const color = this.ram[0xf3f2] & 0xff; // ATRBYT (&HF3F2)
    const op = this.logOpFromCode(this.ram[0xfb02] & 0x0f, 'PSET'); // LOGOPR (&HFB02)
    const charCode = isGraphicPrefix ? (ch - 0x40) & 0x1f : ch;
    const next = this.display.putGraphicCharCode(x, y, charCode, color, op, isGraphicPrefix);
    this.ram[0xfcb7] = next.x & 0xff;
    this.ram[0xfcb8] = (next.x >> 8) & 0xff;
    this.ram[0xfcb9] = next.y & 0xff;
    this.ram[0xfcba] = (next.y >> 8) & 0xff;
    this.visualChangedThisStep = true;
  }

  private execSubRomGraphLineOrBox(cpu: Z80Cpu, boxMode?: 'B' | 'BF'): void {
    if (this.display.screenMode < 2) return;
    if (this.display.screenMode >= 5) {
      this.display.setPage(undefined, this.ram[0xfaf6] & 0x03, true);
    }
    const toS16 = (v: number): number => (v >= 0x8000 ? v - 0x10000 : v);
    const x1 = toS16(cpu.bc & 0xffff);
    const y1 = toS16(cpu.de & 0xffff);
    const x2 = toS16(this.ram[0xfcb3] | (this.ram[0xfcb4] << 8)); // GXPOS (&HFCB3)
    const y2 = toS16(this.ram[0xfcb5] | (this.ram[0xfcb6] << 8)); // GYPOS (&HFCB5)
    const color = this.ram[0xf3f2] & 0xff; // ATRBYT (&HF3F2)
    const op = this.logOpFromCode(this.ram[0xfb02] & 0x0f, 'PSET'); // LOGOPR (&HFB02)
    this.display.drawLine(x1, y1, x2, y2, color, boxMode, op);
    this.visualChangedThisStep = true;
    cpu.iff1 = true;
    cpu.iff2 = true;
  }

  private execBiosScalXy(cpu: Z80Cpu): void {
    const maxX = Math.max(0, this.display.gfxWidth - 1);
    const maxY = Math.max(0, (this.display.screenMode >= 5 ? 256 : this.display.gfxHeight) - 1);
    let sx = cpu.bc >= 0x8000 ? cpu.bc - 0x10000 : cpu.bc;
    let sy = cpu.de >= 0x8000 ? cpu.de - 0x10000 : cpu.de;
    let clipped = false;
    if (sx < 0) { sx = 0; clipped = true; }
    else if (sx > maxX) { sx = maxX; clipped = true; }
    if (sy < 0) { sy = 0; clipped = true; }
    else if (sy > maxY) { sy = maxY; clipped = true; }
    cpu.bc = sx & 0xffff;
    cpu.de = sy & 0xffff;
    if (clipped) cpu.f |= FLAG_C;
    else cpu.f &= ~FLAG_C;
    cpu.iff1 = true;
    cpu.iff2 = true;
  }

  private computeGraphicCursorPos(x: number, y: number): { cloc: number; cmask: number } {
    const mode = this.display.screenMode;
    const acpage = this.ram[0xfaf6] & 0x03;
    if (mode === 5) {
      // SCREEN 5 (256x212, 4bpp, 128 bytes/line, 2 pixels/byte)
      return {
        cloc: (((acpage & 0x01) << 15) | ((y & 0xff) << 7) | ((x & 0xff) >> 1)) & 0xffff,
        cmask: (x & 1) === 0 ? 0xf0 : 0x0f,
      };
    }
    if (mode === 6) {
      // SCREEN 6 (512x212, 2bpp, 128 bytes/line, 4 pixels/byte)
      return {
        cloc: (((acpage & 0x01) << 15) | ((y & 0xff) << 7) | ((x & 0x1ff) >> 2)) & 0xffff,
        cmask: 0xc0 >> ((x & 3) * 2),
      };
    }
    if (mode === 7) {
      // SCREEN 7 (512x212, 4bpp, 256 bytes/line, 2 pixels/byte)
      return {
        cloc: (((y & 0xff) << 8) | ((x & 0x1ff) >> 1)) & 0xffff,
        cmask: (x & 1) === 0 ? 0xf0 : 0x0f,
      };
    }
    if (mode >= 8) {
      // SCREEN 8/10/11/12 (256x212, 8bpp, 256 bytes/line, 1 pixel/byte)
      return {
        cloc: (((y & 0xff) << 8) | (x & 0xff)) & 0xffff,
        cmask: 0xff,
      };
    }
    if (mode === 3) {
      // SCREEN 3 (64x48 multicolor, 4x4 blocks)
      const mltCgp = this.ram[0xf3c1] | (this.ram[0xf3c2] << 8);
      const bx = (x >> 2) & 0x3f;
      const by = (y >> 2) & 0x3f;
      return {
        cloc: (mltCgp + ((by & 0x38) << 5) + ((bx & 0x3e) << 2) + (by & 7)) & 0xffff,
        cmask: (bx & 1) === 0 ? 0xf0 : 0x0f,
      };
    }
    // SCREEN 2 / 4 (256x192, 1bpp, 8 pixels/byte)
    const grpCgp = this.ram[0xf3cb] | (this.ram[0xf3cc] << 8);
    return {
      cloc: (grpCgp + ((y & 0xf8) << 5) + (x & 0xf8) + (y & 7)) & 0xffff,
      cmask: 0x80 >> (x & 7),
    };
  }

  private decodeGraphicCursorPos(cloc: number, cmask: number): { x: number; y: number } {
    const mode = this.display.screenMode;
    if (mode === 5) {
      const off = cloc & 0x7fff;
      const y = off >> 7;
      const x = ((off & 0x7f) << 1) | ((cmask & 0xf0) !== 0 ? 0 : 1);
      return { x, y };
    }
    if (mode === 6) {
      const off = cloc & 0x7fff;
      const y = off >> 7;
      const sub = (cmask & 0xc0) !== 0 ? 0 : (cmask & 0x30) !== 0 ? 1 : (cmask & 0x0c) !== 0 ? 2 : 3;
      const x = ((off & 0x7f) << 2) | sub;
      return { x, y };
    }
    if (mode === 7) {
      const y = (cloc >> 8) & 0xff;
      const x = ((cloc & 0xff) << 1) | ((cmask & 0xf0) !== 0 ? 0 : 1);
      return { x, y };
    }
    if (mode >= 8) {
      return { x: cloc & 0xff, y: (cloc >> 8) & 0xff };
    }
    if (mode === 3) {
      const mltCgp = this.ram[0xf3c1] | (this.ram[0xf3c2] << 8);
      const off = (cloc - mltCgp) & 0x07ff;
      const by = ((off >> 8) << 3) | (off & 7);
      const bx = (((off & 0xf8) >> 2) | ((cmask & 0xf0) !== 0 ? 0 : 1)) & 0x3f;
      return { x: bx << 2, y: by << 2 };
    }
    const grpCgp = this.ram[0xf3cb] | (this.ram[0xf3cc] << 8);
    const off = (cloc - grpCgp) & 0x1fff;
    const y = ((off >> 8) << 3) | (off & 7);
    let bit = 0;
    for (let i = 0; i < 8; i++) {
      if ((cmask & (0x80 >> i)) !== 0) {
        bit = i;
        break;
      }
    }
    const x = (off & 0xf8) | bit;
    return { x, y };
  }

  private execBiosMapXyc(cpu: Z80Cpu): void {
    const { cloc, cmask } = this.computeGraphicCursorPos(cpu.bc & 0xffff, cpu.de & 0xffff);
    this.ram[0xf92a] = cloc & 0xff; // CLOC low
    this.ram[0xf92b] = (cloc >> 8) & 0xff; // CLOC high
    this.ram[0xf92c] = cmask & 0xff; // CMASK
    cpu.hl = cloc;
    cpu.a = cmask & 0xff;
    cpu.iff1 = true;
    cpu.iff2 = true;
  }

  private execBiosFetchC(cpu: Z80Cpu): void {
    cpu.hl = (this.ram[0xf92a] | (this.ram[0xf92b] << 8)) & 0xffff;
    cpu.a = this.ram[0xf92c] & 0xff;
    cpu.iff1 = true;
    cpu.iff2 = true;
  }

  private execBiosStoreC(cpu: Z80Cpu): void {
    this.ram[0xf92a] = cpu.hl & 0xff;
    this.ram[0xf92b] = (cpu.hl >> 8) & 0xff;
    this.ram[0xf92c] = cpu.a & 0xff;
    cpu.iff1 = true;
    cpu.iff2 = true;
  }

  private execBiosReadC(cpu: Z80Cpu): void {
    const cloc = (this.ram[0xf92a] | (this.ram[0xf92b] << 8)) & 0xffff;
    const cmask = this.ram[0xf92c] & 0xff;
    const mode = this.display.screenMode;
    let color = 0;
    if (mode === 5 || mode === 7) {
      const addr = this.getActiveVramBankBit(cloc) | cloc;
      this.display.setVdpReadAddr(addr, true);
      const v = this.display.readVdpData();
      color = (cmask & 0xf0) !== 0 ? (v >> 4) & 0x0f : v & 0x0f;
    } else if (mode === 6) {
      const addr = this.getActiveVramBankBit(cloc) | cloc;
      this.display.setVdpReadAddr(addr, true);
      const v = this.display.readVdpData();
      if ((cmask & 0xc0) !== 0) color = (v >> 6) & 0x03;
      else if ((cmask & 0x30) !== 0) color = (v >> 4) & 0x03;
      else if ((cmask & 0x0c) !== 0) color = (v >> 2) & 0x03;
      else color = v & 0x03;
    } else if (mode >= 8) {
      const addr = this.getActiveVramBankBit(cloc) | cloc;
      this.display.setVdpReadAddr(addr, true);
      color = this.display.readVdpData() & 0xff;
    } else if (mode === 3) {
      const v = this.display.vpeek(cloc);
      color = (cmask & 0xf0) !== 0 ? (v >> 4) & 0x0f : v & 0x0f;
    } else {
      const pat = this.display.vpeek(cloc);
      const grpCgp = this.ram[0xf3cb] | (this.ram[0xf3cc] << 8);
      const grpCol = this.ram[0xf3c9] | (this.ram[0xf3ca] << 8);
      const colAddr = (grpCol + ((cloc - grpCgp) & 0x1fff)) & 0x3fff;
      const col = this.display.vpeek(colAddr);
      color = (pat & cmask) !== 0 ? (col >> 4) & 0x0f : col & 0x0f;
    }
    const res = color & 0xff;
    cpu.a = res;
    cpu.f =
      (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C | 0x02)) |
      (res === 0 ? FLAG_Z : 0) |
      ((res & 0x80) !== 0 ? FLAG_S : 0);
    cpu.iff1 = true;
    cpu.iff2 = true;
  }

  private execBiosSetC(cpu: Z80Cpu): void {
    if (this.display.screenMode >= 5) {
      this.display.setPage(undefined, this.ram[0xfaf6] & 0x03, true);
    }
    const cloc = (this.ram[0xf92a] | (this.ram[0xf92b] << 8)) & 0xffff;
    const cmask = this.ram[0xf92c] & 0xff;
    const { x, y } = this.decodeGraphicCursorPos(cloc, cmask);
    const color = this.ram[0xf3f2] & 0xff; // ATRBYT
    const op = this.display.screenMode >= 5 ? this.logOpFromCode(this.ram[0xfb02] & 0x0f, 'PSET') : 'PSET';
    this.display.pset(x, y, color, op);
    this.visualChangedThisStep = true;
    cpu.iff1 = true;
    cpu.iff2 = true;
  }

  private execBiosNSetCx(cpu: Z80Cpu): void {
    const count = cpu.hl & 0xffff;
    if (count > 0) {
      if (this.display.screenMode >= 5) {
        this.display.setPage(undefined, this.ram[0xfaf6] & 0x03, true);
      }
      const cloc = (this.ram[0xf92a] | (this.ram[0xf92b] << 8)) & 0xffff;
      const cmask = this.ram[0xf92c] & 0xff;
      const start = this.decodeGraphicCursorPos(cloc, cmask);
      const color = this.ram[0xf3f2] & 0xff;
      const op = this.display.screenMode >= 5 ? this.logOpFromCode(this.ram[0xfb02] & 0x0f, 'PSET') : 'PSET';
      const maxW = this.display.gfxWidth;
      const step = this.display.screenMode === 3 ? 4 : 1;
      const n = Math.min(count, maxW);
      let endX = start.x;
      for (let i = 0; i < n; i++) {
        const px = start.x + i * step;
        if (px >= maxW) break;
        this.display.pset(px, start.y, color, op);
        endX = px;
      }
      const nextPos = this.computeGraphicCursorPos(Math.min(maxW - 1, endX + step), start.y);
      this.ram[0xf92a] = nextPos.cloc & 0xff;
      this.ram[0xf92b] = (nextPos.cloc >> 8) & 0xff;
      this.ram[0xf92c] = nextPos.cmask & 0xff;
      this.visualChangedThisStep = true;
    }
    cpu.iff1 = true;
    cpu.iff2 = true;
  }

  private execBiosGtAspc(cpu: Z80Cpu): void {
    const asp1 = this.ram[0xf40b] | (this.ram[0xf40c] << 8);
    const asp2 = this.ram[0xf40d] | (this.ram[0xf40e] << 8);
    const defaultX = this.display.screenMode === 6 || this.display.screenMode === 7 ? 512 : 256;
    cpu.de = (asp1 || defaultX) & 0xffff;
    cpu.hl = (asp2 || 256) & 0xffff;
    cpu.iff1 = true;
    cpu.iff2 = true;
  }

  private execBiosPntIni(cpu: Z80Cpu): void {
    this.ram[0xf3f1] = cpu.a & 0xff; // BDRATR
    cpu.f &= ~FLAG_C;
    cpu.iff1 = true;
    cpu.iff2 = true;
  }

  private execBiosScan(cpu: Z80Cpu, dir: 1 | -1): void {
    const cloc = (this.ram[0xf92a] | (this.ram[0xf92b] << 8)) & 0xffff;
    const cmask = this.ram[0xf92c] & 0xff;
    const start = this.decodeGraphicCursorPos(cloc, cmask);
    const bdr = this.ram[0xf3f1] & 0xff; // BDRATR
    const scanBorder = (cpu.a & 0xff) !== 0; // A=0: scan non-border pixels; A!=0: scan border pixels
    const maxW = this.display.gfxWidth;
    const page = this.display.screenMode >= 5 ? (this.ram[0xfaf6] & 0x03) : 0;
    const step = this.display.screenMode === 3 ? 4 : 1;
    let x = start.x;
    let count = 0;
    let foundStop = false;
    while (x >= 0 && x < maxW) {
      const px = this.display.point(x, start.y, page);
      const isBorder = px === bdr;
      if (scanBorder ? !isBorder : isBorder) {
        foundStop = true;
        break;
      }
      count++;
      x += dir * step;
    }
    const finalX = Math.max(0, Math.min(maxW - 1, foundStop ? x : x - dir * step));
    const nextPos = this.computeGraphicCursorPos(finalX, start.y);
    this.ram[0xf92a] = nextPos.cloc & 0xff;
    this.ram[0xf92b] = (nextPos.cloc >> 8) & 0xff;
    this.ram[0xf92c] = nextPos.cmask & 0xff;
    cpu.hl = count & 0xffff;
    cpu.f =
      (cpu.f & ~(FLAG_C | FLAG_Z)) |
      (foundStop ? FLAG_C : 0) |
      (count === 0 ? FLAG_Z : 0);
    cpu.iff1 = true;
    cpu.iff2 = true;
  }

  private dispatchInterSlotCall(
    targetAddr: number,
    slot: number,
    cpu: Z80Cpu,
    caller: 'CALSLT' | 'CALLF' | 'EXTROM'
  ): boolean | 'wait' {
    const target = targetAddr & 0xffff;
    const primary = slot & 0x03;
    if (target < 0x4000 && primary !== 3 && !(primary === 2 && this.isCartRomAddr(target))) {
      if (this.interSlotCallDepth >= 4) {
        this.debugLog.warn('BIOS', `${caller} 再帰呼出上限: ${hex16(target)} (slot=${hex8(slot)})`, {
          pc: target,
          step: cpu.stepCount,
          dedupeKey: `bios-interslot-depth|${target}`,
        });
        return true;
      }
      this.interSlotCallDepth++;
      let handled: boolean | 'wait' = false;
      const isSubRom = primary === 1 || (slot !== 0 && slot === this.ram[0xfaf8]);
      try {
        if (isSubRom && target === 0x0085) {
          // MSX2 Sub-ROM DOGRPH: draw line from (BC, DE) to (GXPOS, GYPOS) using ATRBYT & LOGOPR
          this.execSubRomGraphLineOrBox(cpu, undefined);
          cpu.extraBiosSteps += 80;
          handled = true;
        } else if (isSubRom && target === 0x0089) {
          // MSX2 Sub-ROM GRPPRT: print character in A at (GRPACX, GRPACY) using ATRBYT & LOGOPR
          this.execBiosGrpPrt(cpu);
          cpu.iff1 = true;
          cpu.iff2 = true;
          cpu.extraBiosSteps += 80;
          handled = true;
        } else if (isSubRom && target === 0x008d) {
          // MSX2 Sub-ROM SCALXY: clip graphic coordinates (BC = X, DE = Y) to current screen bounds
          this.execBiosScalXy(cpu);
          cpu.extraBiosSteps += 25;
          handled = true;
        } else if (isSubRom && target === 0x0091) {
          // MSX2 Sub-ROM MAPXYC: convert graphic coordinates (BC = X, DE = Y) to CLOC (&HF92A) & CMASK (&HF92C)
          this.execBiosMapXyc(cpu);
          cpu.extraBiosSteps += 45;
          handled = true;
        } else if (isSubRom && target === 0x0095) {
          // MSX2 Sub-ROM READC: read pixel attribute at CLOC/CMASK into A
          this.execBiosReadC(cpu);
          cpu.extraBiosSteps += 35;
          handled = true;
        } else if (isSubRom && target === 0x0099) {
          // MSX2 Sub-ROM SETC: write ATRBYT (&HF3F2) to pixel at CLOC/CMASK
          this.execBiosSetC(cpu);
          cpu.extraBiosSteps += 40;
          handled = true;
        } else if (isSubRom && target === 0x009d) {
          // MSX2 Sub-ROM NSETCX: write ATRBYT to HL horizontal pixels starting at CLOC/CMASK
          const nCount = cpu.hl & 0xffff;
          this.execBiosNSetCx(cpu);
          cpu.extraBiosSteps += 40 + Math.min(400, nCount * 4);
          handled = true;
        } else if (isSubRom && target === 0x00a1) {
          // MSX2 Sub-ROM GTASPC: get aspect ratio (DE = X ratio, HL = Y ratio)
          this.execBiosGtAspc(cpu);
          cpu.extraBiosSteps += 12;
          handled = true;
        } else if (isSubRom && target === 0x00a5) {
          // MSX2 Sub-ROM PNTINI: initialize paint border attribute BDRATR (&HF3F1) from A
          this.execBiosPntIni(cpu);
          cpu.extraBiosSteps += 16;
          handled = true;
        } else if (isSubRom && target === 0x00a9) {
          // MSX2 Sub-ROM SCANR: scan pixels right until BDRATR match/mismatch
          this.execBiosScan(cpu, 1);
          cpu.extraBiosSteps += 60;
          handled = true;
        } else if (isSubRom && target === 0x00ad) {
          // MSX2 Sub-ROM SCANL: scan pixels left until BDRATR match/mismatch
          this.execBiosScan(cpu, -1);
          cpu.extraBiosSteps += 60;
          handled = true;
        } else if (isSubRom && target === 0x00c9) {
          // MSX2 Sub-ROM NVBXLN: draw box outline between (BC, DE) and (GXPOS, GYPOS)
          this.execSubRomGraphLineOrBox(cpu, 'B');
          cpu.extraBiosSteps += 100;
          handled = true;
        } else if (isSubRom && target === 0x00cd) {
          // MSX2 Sub-ROM NVBXFL: draw filled box between (BC, DE) and (GXPOS, GYPOS)
          this.execSubRomGraphLineOrBox(cpu, 'BF');
          cpu.extraBiosSteps += 100;
          handled = true;
        } else if (isSubRom && target === 0x0111) {
          // MSX2 Sub-ROM CHGCLR (&H0111)
          handled = this.handleBiosCall(0x0062, cpu);
        } else if (isSubRom && target === 0x00d1) {
          // MSX2 Sub-ROM CHGMOD (A = screen mode)
          this.vramDiagSubRomMask |= 0x20;
          handled = this.handleBiosCall(0x005f, cpu);
        } else if (isSubRom && target === 0x00d5) {
          // MSX2 Sub-ROM INITXT (SCREEN 0)
          handled = this.handleBiosCall(0x006c, cpu);
        } else if (isSubRom && target === 0x00d9) {
          // MSX2 Sub-ROM INIT32 (SCREEN 1)
          handled = this.handleBiosCall(0x006f, cpu);
        } else if (isSubRom && target === 0x00dd) {
          // MSX2 Sub-ROM INIGRP (SCREEN 2)
          handled = this.handleBiosCall(0x0072, cpu);
        } else if (isSubRom && target === 0x00e1) {
          // MSX2 Sub-ROM INIMLT (SCREEN 3)
          handled = this.handleBiosCall(0x0075, cpu);
        } else if (isSubRom && target === 0x00e5) {
          // MSX2 Sub-ROM SETTXT (SCREEN 0 without clearing VRAM)
          handled = this.handleBiosCall(0x0078, cpu);
        } else if (isSubRom && target === 0x00e9) {
          // MSX2 Sub-ROM SETT32 (SCREEN 1 without clearing VRAM)
          handled = this.handleBiosCall(0x007b, cpu);
        } else if (isSubRom && target === 0x00ed) {
          // MSX2 Sub-ROM SETGRP (SCREEN 2 without clearing VRAM)
          handled = this.handleBiosCall(0x007e, cpu);
        } else if (isSubRom && target === 0x00f1) {
          // MSX2 Sub-ROM SETMLT (SCREEN 3 without clearing VRAM)
          handled = this.handleBiosCall(0x0081, cpu);
        } else if (isSubRom && target === 0x00f5) {
          // MSX2 Sub-ROM CLRSPR
          handled = this.handleBiosCall(0x0069, cpu);
        } else if (isSubRom && target === 0x00f9) {
          // MSX2 Sub-ROM CALPAT
          handled = this.handleBiosCall(0x0084, cpu);
        } else if (isSubRom && target === 0x00fd) {
          // MSX2 Sub-ROM CALATR
          handled = this.handleBiosCall(0x0087, cpu);
        } else if (isSubRom && target === 0x0101) {
          // MSX2 Sub-ROM GSPSIZ
          handled = this.handleBiosCall(0x008a, cpu);
        } else if (isSubRom && target === 0x0105) {
          // MSX2 Sub-ROM GETPAT: copy 8x8 pattern for char code A into PATWRK (&HFC40..&HFC47)
          const fontOff = (cpu.a & 0xff) * 8;
          for (let i = 0; i < 8; i++) {
            this.ram[0xfc40 + i] = this.readBiosRomByte(0x1bbf + fontOff + i);
          }
          cpu.iff1 = true;
          cpu.iff2 = true;
          handled = true;
        } else if (isSubRom && target === 0x0109) {
          // MSX2 Sub-ROM NWRVRM (128KB VRAM write using ACPAGE)
          handled = this.handleBiosCall(0x0177, cpu);
        } else if (isSubRom && target === 0x010d) {
          // MSX2 Sub-ROM NRDVRM (128KB VRAM read using ACPAGE)
          handled = this.handleBiosCall(0x0174, cpu);
        } else if (isSubRom && target === 0x010b) {
          // MSX2 Sub-ROM KNJPRT: draw 16x16 Kanji (BC = JIS code, A = mode 0..2) at (GRPACX, GRPACY)
          const gx = this.ram[0xfcb7] | (this.ram[0xfcb8] << 8);
          const gy = this.ram[0xfcb9] | (this.ram[0xfcba] << 8);
          const x = gx >= 0x8000 ? gx - 0x10000 : gx;
          const y = gy >= 0x8000 ? gy - 0x10000 : gy;
          const mode = cpu.a & 0x03;
          const color = this.ram[0xf3f2] & 0xff; // ATRBYT
          const op: LogicalOp = this.logOpFromCode(this.ram[0xfb02] & 0x0f, 'TPSET');
          this.display.putKanji(x, y, cpu.bc & 0xffff, color, op, mode);
          const nextX = (x + (mode === 0 ? 16 : 8)) & 0xffff;
          this.ram[0xfcb7] = nextX & 0xff;
          this.ram[0xfcb8] = (nextX >> 8) & 0xff;
          cpu.iff1 = true;
          cpu.iff2 = true;
          handled = true;
        } else if (isSubRom && target === 0x0115) {
          // MSX2 Sub-ROM CLSSUB: clear active screen using ACPAGE (&HFAF6)
          this.vramDiagSubRomMask |= 0x02;
          if (this.display.screenMode >= 5) {
            this.display.setPage(undefined, this.ram[0xfaf6] & 0x03, true);
          }
          this.display.cls();
          cpu.iff1 = true;
          cpu.iff2 = true;
          handled = true;
        } else if (isSubRom && target === 0x0119) {
          // MSX2 Sub-ROM DSPFNK
          handled = this.handleBiosCall(0x00cf, cpu);
        } else if (isSubRom && (target === 0x011d || target === 0x012d)) {
          // MSX2 Sub-ROM WRTVDP (&H012D standard, &H011D legacy alias)
          handled = this.handleBiosCall(0x0047, cpu);
        } else if (isSubRom && (target === 0x0121 || target === 0x0131)) {
          // MSX2 Sub-ROM VDPSTA (&H0131 standard, &H0121 legacy alias): read VDP status register specified by A
          this.syncZ80RasterScanline();
          const prevR15 = this.display.getVdp(15) & 0x0f;
          this.display.setVdp(15, cpu.a & 0x0f);
          cpu.a = this.display.readVdpStatus() & 0xff;
          this.display.setVdp(15, prevR15);
          cpu.iff1 = true;
          cpu.iff2 = true;
          handled = true;
        } else if (isSubRom && target === 0x013d) {
          // MSX2 Sub-ROM SETPAG (&H013D): switch display/active page from DPPAGE(&HFAF5)/ACPAGE(&HFAF6)
          this.vramDiagSubRomMask |= 0x01;
          const dp = this.ram[0xfaf5];
          const ap = this.ram[0xfaf6];
          const deferRender = this.activeZ80Task !== null || this.z80RasterSliceActive;
          this.display.setPage(dp, ap, deferRender);
          this.syncSingleVdpRegToRam(2);
          this.debugLog.info('BIOS', `Sub-ROM SETPAG (DP=${dp} AP=${ap})`, {
            pc: target,
            step: cpu.stepCount,
            dedupeKey: `subrom-setpag|${dp}|${ap}`,
          });
          cpu.iff1 = true;
          cpu.iff2 = true;
          handled = true;
        } else if (isSubRom && target === 0x0141) {
          // MSX2 Sub-ROM INIPLT: initialize palette to default colors
          this.display.resetPalette();
          this.paletteChangedThisStep = true;
          cpu.iff1 = true;
          cpu.iff2 = true;
          handled = true;
        } else if (isSubRom && target === 0x0145) {
          // MSX2 Sub-ROM RSTPLT: restore palette from VRAM palette table
          this.display.restorePaletteFromVram();
          this.paletteChangedThisStep = true;
          cpu.iff1 = true;
          cpu.iff2 = true;
          handled = true;
        } else if (isSubRom && target === 0x0149) {
          // MSX2 Sub-ROM GETPLT (A = color code -> B = R*16+B, C = G)
          const pal = this.display.getPaletteEntry(cpu.a & 0x0f);
          cpu.b = ((pal.r7 & 0x07) << 4) | (pal.b7 & 0x07);
          cpu.c = pal.g7 & 0x07;
          cpu.iff1 = true;
          cpu.iff2 = true;
          cpu.extraBiosSteps += 20;
          handled = true;
        } else if (isSubRom && target === 0x014d) {
          // MSX2 Sub-ROM SETPLT (D = color code, A = R*16+B, E = G)
          this.display.setVdpPaletteOnly(cpu.d & 0x0f, (cpu.a >> 4) & 0x07, cpu.e & 0x07, cpu.a & 0x07);
          this.paletteChangedThisStep = true;
          cpu.iff1 = true;
          cpu.iff2 = true;
          cpu.extraBiosSteps += 20;
          handled = true;
        } else if (isSubRom && target === 0x017d) {
          // MSX2 Sub-ROM BEEP
          handled = this.handleBiosCall(0x00c0, cpu);
        } else if (isSubRom && target === 0x0191) {
          // MSX2 Sub-ROM BLTVV: Block transfer VRAM to VRAM using 15-byte parameter block pointed to by HL (typically &HF562..&HF570)
          // Layout (15 bytes): SX(2), SY(2), DX(2), DY(2), NX(2), NY(2), CDUMMY(1), ARG(1), L_OP(1)
          this.vramDiagSubRomMask |= 0x04;
          const paramBase = (cpu.hl & 0xffff) || 0xf562;
          const params = new Uint8Array(14);
          for (let i = 0; i < 14; i++) {
            params[i] = cpu.read8((paramBase + i) & 0xffff) & 0xff;
          }
          const lop = cpu.read8((paramBase + 14) & 0xffff) & 0xff;
          // L_OP is 0..15 (logical op code -> LMMM 0x90 | lop); honor a full command byte if upper nibble is non-zero
          const cmdByte = (lop & 0xf0) !== 0 ? lop : (0x90 | (lop & 0x0f));
          this.display.executeVdpCommandBlock(params, cmdByte, true);
          this.visualChangedThisStep = true;
          cpu.f &= ~FLAG_C;
          cpu.iff1 = true;
          cpu.iff2 = true;
          cpu.extraBiosSteps += 64;
          handled = true;
        } else if (isSubRom && target === 0x0195) {
          // MSX2 Sub-ROM BLTVM: Block transfer VRAM to Memory (HL -> 15-byte parameter block)
          // SX(2), SY(2), DX(2)=RAM dst, DY(2), NX(2), NY(2), CDUMMY(1), ARG(1), L_OP(1)
          this.vramDiagSubRomMask |= 0x08;
          const paramBase = (cpu.hl & 0xffff) || 0xf562;
          const sx = cpu.read8(paramBase) | ((cpu.read8((paramBase + 1) & 0xffff) & 0x01) << 8);
          const sy = cpu.read8((paramBase + 2) & 0xffff) | ((cpu.read8((paramBase + 3) & 0xffff) & 0x03) << 8);
          const dstRam = cpu.read8((paramBase + 4) & 0xffff) | (cpu.read8((paramBase + 5) & 0xffff) << 8);
          const nx = cpu.read8((paramBase + 8) & 0xffff) | ((cpu.read8((paramBase + 9) & 0xffff) & 0x01) << 8);
          const ny = cpu.read8((paramBase + 10) & 0xffff) | ((cpu.read8((paramBase + 11) & 0xffff) & 0x03) << 8);
          const arg = cpu.read8((paramBase + 13) & 0xffff) & 0xff;
          const packed = this.display.bltVramToMemory(sx, sy, nx, ny, arg);
          cpu.write8(dstRam, nx & 0xff);
          cpu.write8((dstRam + 1) & 0xffff, (nx >> 8) & 0xff);
          cpu.write8((dstRam + 2) & 0xffff, ny & 0xff);
          cpu.write8((dstRam + 3) & 0xffff, (ny >> 8) & 0xff);
          for (let i = 0; i < packed.length; i++) {
            cpu.write8((dstRam + 4 + i) & 0xffff, packed[i]);
          }
          cpu.f &= ~FLAG_C;
          cpu.iff1 = true;
          cpu.iff2 = true;
          cpu.extraBiosSteps += 64;
          handled = true;
        } else if (isSubRom && target === 0x0199) {
          // MSX2 Sub-ROM BLTMV: Block transfer Memory to VRAM (HL -> 15-byte parameter block)
          // SX(2)=RAM src ([nx(2), ny(2), packed pixels...]), SY(2), DX(2), DY(2), NX(2), NY(2), CDUMMY(1), ARG(1), L_OP(1)
          this.vramDiagSubRomMask |= 0x10;
          const paramBase = (cpu.hl & 0xffff) || 0xf562;
          const srcRam = cpu.read8(paramBase) | (cpu.read8((paramBase + 1) & 0xffff) << 8);
          const dx = cpu.read8((paramBase + 4) & 0xffff) | ((cpu.read8((paramBase + 5) & 0xffff) & 0x01) << 8);
          const dy = cpu.read8((paramBase + 6) & 0xffff) | ((cpu.read8((paramBase + 7) & 0xffff) & 0x03) << 8);
          const headerNx = cpu.read8(srcRam) | (cpu.read8((srcRam + 1) & 0xffff) << 8);
          const headerNy = cpu.read8((srcRam + 2) & 0xffff) | (cpu.read8((srcRam + 3) & 0xffff) << 8);
          const paramNx = cpu.read8((paramBase + 8) & 0xffff) | ((cpu.read8((paramBase + 9) & 0xffff) & 0x01) << 8);
          const paramNy = cpu.read8((paramBase + 10) & 0xffff) | ((cpu.read8((paramBase + 11) & 0xffff) & 0x03) << 8);
          const nx = headerNx > 0 && headerNx <= 512 ? headerNx : paramNx;
          const ny = headerNy > 0 && headerNy <= 512 ? headerNy : paramNy;
          const arg = cpu.read8((paramBase + 13) & 0xffff) & 0xff;
          const lop = cpu.read8((paramBase + 14) & 0xffff) & 0x0f;
          const ppb = this.display.screenMode === 5 || this.display.screenMode === 7 ? 2 : this.display.screenMode === 6 ? 4 : 1;
          const byteCount = Math.min(0x10000, Math.ceil(nx / ppb) * ny);
          const packed = new Uint8Array(byteCount);
          for (let i = 0; i < byteCount; i++) {
            packed[i] = cpu.read8((srcRam + 4 + i) & 0xffff) & 0xff;
          }
          this.display.bltMemoryToVram(dx, dy, nx, ny, arg, lop, packed, true);
          this.visualChangedThisStep = true;
          cpu.f &= ~FLAG_C;
          cpu.iff1 = true;
          cpu.iff2 = true;
          cpu.extraBiosSteps += 64;
          handled = true;
        } else if (isSubRom && target === 0x01ad) {
          // MSX2 Sub-ROM NEWPAD (&H01AD): read lightpen (8..11), mouse (12..19), or touchpad (0..7)
          const padId = cpu.a & 0xff;
          const val = this.readPad(padId) & 0xff;
          cpu.a = val;
          cpu.f =
            (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) |
            (val === 0 ? FLAG_Z : 0) |
            ((val & 0x80) !== 0 ? FLAG_S : 0);
          cpu.iff1 = true;
          cpu.iff2 = true;
          // Mouse strobe (12/16) performs 4 PSG pin-8 timing waits (~100us + 3x30us) on real MSX2
          cpu.extraBiosSteps += padId === 12 || padId === 16 ? 80 : 30;
          handled = true;
        } else if (isSubRom && target === 0x01b5) {
          // MSX2 Sub-ROM CHGMDP (A = screen mode + initialize palette)
          this.vramDiagSubRomMask |= 0x20;
          this.display.resetPalette();
          handled = this.handleBiosCall(0x005f, cpu);
        } else if (isSubRom && target === 0x01f5) {
          // MSX2 Sub-ROM REDCLK: Read Clock-IC (RP5C01) 4-bit register (C = 00BBAAAA -> A = 4-bit value)
          cpu.a = this.readRtcRegister(cpu.c);
          cpu.iff1 = true;
          cpu.iff2 = true;
          handled = true;
        } else if (isSubRom && target === 0x01f9) {
          // MSX2 Sub-ROM WRTCLK: Write Clock-IC (RP5C01) 4-bit register (C = 00BBAAAA, A = 4-bit value)
          this.writeRtcRegister(cpu.c, cpu.a);
          cpu.iff1 = true;
          cpu.iff2 = true;
          handled = true;
        } else if (
          target === 0x0000 &&
          primary === 0 &&
          (cpu.hl & 0xffff) >= 0xf55e &&
          (cpu.hl & 0xffff) < 0xf65e
        ) {
          // Compiled MSX-BASIC binaries (e.g. MSX-BACON) may read an unpopulated ROM/hook vector
          // before calling CALSLT with HL pointing to a BLOAD argument string in BUF (&HF55E).
          const parsed = this.parseZ80BloadArgsAt(cpu, cpu.hl & 0xffff);
          if (
            parsed.filename &&
            (parsed.explicitBload ||
              parsed.loadToVram ||
              parsed.autoRun ||
              this.getBinFile(parsed.filename) !== undefined)
          ) {
            this.execZ80DiskBload(cpu, `${caller}(&H0000) BUF`);
            handled = true;
          } else {
            handled = this.handleBiosCall(target, cpu);
          }
        } else {
          handled = this.handleBiosCall(target, cpu);
        }
      } finally {
        this.interSlotCallDepth--;
      }
      if (handled === 'wait') {
        return 'wait';
      }
      if (handled === true) {
        // Authentic MSX2 CALSLT/EXTROM primary+secondary slot-switch and restore overhead (~240-280 T-states)
        cpu.extraBiosSteps += caller === 'EXTROM' ? 28 : 24;
      }
      if (!handled) {
        const name = MSX_BIOS_NAMES[target];
        const label = name ? `${hex16(target)} (${name})` : hex16(target);
        const hlAddr = cpu.hl & 0xffff;
        let bufHint = '';
        if (hlAddr >= 0xf55e && hlAddr < 0xf65e) {
          const preview = this.parseZ80BloadArgsAt(cpu, hlAddr).rawPreview;
          if (preview) bufHint = ` BUF="${preview}"`;
        }
        this.debugLog.warn('BIOS', `${caller} 未実装 BIOS 呼出: ${label} (slot=${hex8(slot)})`, {
          pc: target,
          step: cpu.stepCount,
          detail: `A=${hex8(cpu.a)} HL=${hex16(cpu.hl)} DE=${hex16(cpu.de)} BC=${hex16(cpu.bc)}${bufHint}`,
          dedupeKey: `bios-interslot-unhandled|${target}|${slot}`,
        });
      }
      return true;
    }
    if (target >= 0x4000 && target < 0x8000 && primary !== 3 && !(primary === 2 && this.isCartRomAddr(target))) {
      const res = this.handlePage1RomCall(target, primary, cpu);
      if (res === 'return_to_host') {
        cpu.push16(0xfffe);
      }
      return true;
    }
    // Target is in RAM (Page 0/1/2 Slot 3, or Page 3) or mounted Cartridge ROM (Slot 2):
    // switch target page slot and push a return trampoline (0xFFFC) so RET restores the caller's slot mapping.
    const page = (target >> 14) & 0x03;
    if (page < 3 && this.interSlotReturnStack.length < 16) {
      this.interSlotReturnStack.push({
        prevPrimary: this.primarySlotReg,
        primary,
        prevSec: this.secondarySlotRegs[primary],
      });
      const shift = page * 2;
      this.primarySlotReg = (this.primarySlotReg & ~(0x03 << shift)) | (primary << shift);
      if ((slot & 0x80) !== 0) {
        const sub = (slot >> 2) & 0x03;
        this.secondarySlotRegs[primary] =
          (this.secondarySlotRegs[primary] & ~(0x03 << shift)) | (sub << shift);
      }
      cpu.push16(0xfffc);
    }
    cpu.push16(target);
    return true;
  }

  private getMsx1BiosExtraSteps(a16: number): number {
    switch (a16) {
      case 0x004a: // RDVRM (base +12 -> total ~20)
      case 0x004d: // WRTVRM
      case 0x07cd: // WRTVRM (MSX1 ROM internal)
      case 0x0174: // NRDVRM
      case 0x0177: // NWRVRM
        return 8;
      case 0x0047: // WRTVDP
      case 0x0050: // SETRD
      case 0x0053: // SETWRT
      case 0x016e: // NSETRD
      case 0x0171: // NSTWRT
        return 12;
      case 0x0093: // WRTPSG
      case 0x0096: // RDPSG
        return 8;
      case 0x0018: // OUTDO
      case 0x008d: // GRPPRT
      case 0x00a2: // CHPUT
        return 80;
      case 0x00c3: // CLS
        return 300;
      case 0x00d5: // GTSTCK (base +60 -> total ~80)
        return 20;
      case 0x00d8: // GTTRIG (base +40 -> total ~50)
      case 0x0141: // SNSMAT
        return 10;
      case 0x00db: // GTPAD
        return 40;
      case 0x268c: // DECSUB
      case 0x269a: // DECADD
      case 0x27e6: // DECMUL
      case 0x289f: // DECDIV
        return 90;
      case 0x2993: // COS
      case 0x29ac: // SIN
      case 0x29fb: // TAN
      case 0x2a14: // ATN
      case 0x2a72: // LOG
      case 0x2ab1: // SQR
      case 0x2b4a: // EXP
        return 260;
      case 0x2bdf: // RND
        return 120;
      case 0x2c4d: // MAF
      case 0x2f4d: // ICOMP
      case 0x2f5c: // XDCOMP
        return 15;
      case 0x2f8a: // FRCINT
      case 0x2fb2: // FRCSNG
      case 0x303a: // FRCDBL
      case 0x30be: // FIX
      case 0x30cf: // INT
        return 35;
      case 0x3193: // IMULT
      case 0x31e6: // IDIV
        return 40;
      case 0x3299: // FIN
      case 0x3425: // FOUT
      case 0x3426: // PUFOUT
        return 80;
      default:
        return 6;
    }
  }

  private handleBiosCall(addr: number, cpu: Z80Cpu): boolean | 'wait' {
    const a16 = addr & 0xffff;
    const handled = this.execBiosCall(a16, cpu);
    if (handled === true && this.msx1SpeedMode) {
      cpu.extraBiosSteps += this.getMsx1BiosExtraSteps(a16);
    }
    if (handled && MSX_BIOS_ENABLES_INT.has(a16)) {
      cpu.iff1 = true;
      cpu.iff2 = true;
    }
    return handled;
  }

  private execBiosCall(a16: number, cpu: Z80Cpu): boolean | 'wait' {
    switch (a16) {
      case 0x0008: { // SYNCHR (RST 08H): compare (HL) with inline byte at (SP), advance via CHRGTR
        const retAddr = cpu.pop16();
        const expected = cpu.read8(retAddr);
        cpu.push16((retAddr + 1) & 0xffff);
        const cur = cpu.read8(cpu.hl);
        if (cur === expected) {
          this.execChrgtr(cpu);
        } else {
          cpu.a = cur;
          cpu.f &= ~FLAG_Z;
        }
        return true;
      }
      case 0x0010: // CHRGTR (RST 10H): advance HL skipping spaces
        this.execChrgtr(cpu);
        return true;
      case 0x000c: { // RDSLT: A = slot, HL = addr -> A = byte
        const target = cpu.hl & 0xffff;
        const primary = cpu.a & 0x03;
        const isExpandedReq = (cpu.a & 0x80) !== 0;
        const sub = (cpu.a >> 2) & 0x03;
        if (isExpandedReq && (this.ram[0xfcc1 + primary] & 0x80) === 0 && sub !== 0) {
          cpu.a = 0xff;
          return true;
        }
        if (target < 0x4000) {
          if (primary === 3) {
            cpu.a = this.readMapperSegment(this.mapperRegs[0], target);
          } else if (primary === 0) {
            cpu.a = this.readBiosRomByte(target);
          } else if (primary === 1 || cpu.a === this.ram[0xfaf8]) {
            cpu.a = this.readSubRomByte(target);
          } else if (primary === 2 && this.isCartRomAddr(target)) {
            cpu.a = this.readCartRomByte(target);
          } else {
            cpu.a = 0xff;
          }
        } else if (target < 0x8000) {
          if (primary === 3) {
            cpu.a = this.readMapperSegment(this.mapperRegs[1], target - 0x4000);
          } else if (primary === 0) {
            cpu.a = this.page1RamBloaded ? this.page1Ram[target - 0x4000] : this.ram[target];
          } else if (primary === 1) {
            cpu.a = this.readMusicRomByte(target);
          } else if (primary === 2) {
            cpu.a = this.isCartRomAddr(target) ? this.readCartRomByte(target) : this.readDiskRomByte(target);
          } else {
            cpu.a = 0xff;
          }
        } else if (target < 0xc000) {
          cpu.a =
            primary === 3
              ? this.readMapperSegment(this.mapperRegs[2], target - 0x8000)
              : primary === 2 && this.isCartRomAddr(target)
                ? this.readCartRomByte(target)
                : 0xff;
        } else {
          cpu.a =
            primary === 3
              ? this.readMapperSegment(this.mapperRegs[3], target - 0xc000)
              : primary === 2 && this.isCartRomAddr(target)
                ? this.readCartRomByte(target)
                : 0xff;
        }
        return true;
      }
      case 0x0014: { // WRSLT: A = slot, HL = addr, E = data
        const target = cpu.hl & 0xffff;
        const primary = cpu.a & 0x03;
        const isExpandedReq = (cpu.a & 0x80) !== 0;
        const sub = (cpu.a >> 2) & 0x03;
        if (isExpandedReq && (this.ram[0xfcc1 + primary] & 0x80) === 0 && sub !== 0) {
          return true;
        }
        if (target < 0x4000) {
          if (primary === 3) {
            this.writeMapperSegment(this.mapperRegs[0], target, cpu.e & 0xff);
          }
        } else if (target < 0x8000) {
          if (primary === 3) {
            this.writeMapperSegment(this.mapperRegs[1], target - 0x4000, cpu.e & 0xff);
          } else if (primary === 1 && target === 0x7ff6) {
            this.opllControlReg = cpu.e & 0xff;
          } else if (primary === 2 && this.megaRom) {
            this.megaRom.write(target, cpu.e & 0xff);
          }
        } else if (target < 0xc000) {
          if (primary === 3) {
            this.writeMapperSegment(this.mapperRegs[2], target - 0x8000, cpu.e & 0xff);
          } else if (primary === 2 && this.megaRom) {
            this.megaRom.write(target, cpu.e & 0xff);
          }
        } else if (primary === 3) {
          this.writeMapperSegment(this.mapperRegs[3], target - 0xc000, cpu.e & 0xff);
        }
        return true;
      }
      case 0x0018: // OUTDO (RST $18): output character in A to current output device (screen)
        if (cpu.a === 0x07) {
          this.audio.playBeep();
        } else if (this.display.screenMode < 2 || this.display.isKanjiBitmapTextActive()) {
          this.display.putCharCode(cpu.a);
        }
        return true;
      case 0x001c: { // CALSLT: IX = target addr, IYh = slot
        const slot = (cpu.iy >> 8) & 0xff;
        return this.dispatchInterSlotCall(cpu.ix & 0xffff, slot, cpu, 'CALSLT');
      }
      case 0x0020: { // DCOMPR: compare HL and DE -> Z if HL==DE, C if HL<DE
        const hl = cpu.hl & 0xffff;
        const de = cpu.de & 0xffff;
        cpu.f &= ~(FLAG_Z | FLAG_C);
        if (hl === de) cpu.f |= FLAG_Z;
        if (hl < de) cpu.f |= FLAG_C;
        return true;
      }
      case 0x0024: { // ENASLT: A = slot ID, H bits 7-6 = page (0..3)
        const page = (cpu.h >> 6) & 0x03;
        const shift = page * 2;
        const primary = cpu.a & 0x03;
        this.primarySlotReg = (this.primarySlotReg & ~(0x03 << shift)) | (primary << shift);
        if ((cpu.a & 0x80) !== 0) {
          const sub = (cpu.a >> 2) & 0x03;
          const sltAddr = 0xfcc5 + primary;
          const nextSub = (this.ram[sltAddr] & ~(0x03 << shift)) | (sub << shift);
          this.ram[sltAddr] = nextSub;
          this.secondarySlotRegs[primary] = nextSub;
        }
        // Authentic MSX BIOS ENASLT leaves interrupts disabled (DI)
        cpu.iff1 = false;
        cpu.iff2 = false;
        if (this.recentEnasltLog.length < 8) {
          this.recentEnasltLog.push(
            `A=${hex8(cpu.a)},H=${hex8(cpu.h)}->&HA8=${hex8(this.primarySlotReg)}`
          );
        }
        return true;
      }
      case 0x0028: { // GETYPR (RST 28H): inspect VALTYP (&HF663) and set MSX BASIC type flags
        const valtyp = this.ram[0xf663] & 0xff;
        cpu.a = valtyp;
        cpu.f &= ~(FLAG_C | FLAG_Z | FLAG_S | FLAG_PV);
        if (valtyp === 2) {
          // Integer: C=1, Z=0, S=1, P/V=1 (PE)
          cpu.f |= FLAG_C | FLAG_S | FLAG_PV;
        } else if (valtyp === 3) {
          // String: C=0, Z=1, S=0, P/V=1 (PE)
          cpu.f |= FLAG_Z | FLAG_PV;
        } else if (valtyp === 8) {
          // Double: C=0, Z=0, S=0, P/V=1 (PE)
          cpu.f |= FLAG_PV;
        }
        // Single (4): C=0, Z=0, S=0, P/V=0 (PO)
        return true;
      }
      case 0x0030: { // CALLF (RST 30H): inline 1-byte slot + 2-byte addr at (SP)
        const inlineAddr = cpu.pop16();
        const slot = cpu.read8(inlineAddr);
        const targetAddr = cpu.read16((inlineAddr + 1) & 0xffff);
        const retAddr = (inlineAddr + 3) & 0xffff;
        cpu.push16(retAddr);
        const res = this.dispatchInterSlotCall(targetAddr, slot, cpu, 'CALLF');
        if (res === 'wait') {
          cpu.pop16();
          cpu.push16(inlineAddr);
          return 'wait';
        }
        return true;
      }
      case 0x0038: // KEYINT: VBlank interrupt handler (handled by host 60Hz loop)
        return true;
      case 0x003b: // INITIO: initialize I/O devices
      case 0x003e: // INIFNK: initialize function keys
        return true;
      case 0x0132: // CHGCAP: A = 0 (CAPS LED off) / non-zero (on)
        this.ppiPortC = cpu.a === 0 ? this.ppiPortC & ~0x40 : this.ppiPortC | 0x40;
        return true;
      case 0x0135: { // CHGSND: A = 0 (key click off) / non-zero (on)
        const nextBit7 = cpu.a === 0 ? 0 : 1;
        this.ppiPortC = nextBit7 === 0 ? this.ppiPortC & ~0x80 : this.ppiPortC | 0x80;
        const stepOff = this.z80RasterSliceActive
          ? Math.max(0, this.z80.stepCount - this.z80RasterSliceStartStep)
          : undefined;
        this.audio.recordPpiSpeakerBit(nextBit7, stepOff);
        return true;
      }
      case 0x0138: // RSLREG: read primary slot register (&HA8)
        cpu.a = this.primarySlotReg & 0xff;
        return true;
      case 0x013b: // WSLREG: write primary slot register (&HA8)
        this.primarySlotReg = cpu.a & 0xff;
        return true;
      case 0x013d: // SETPAG (MSX2 Sub-ROM &H013D called directly; on MSX Main ROM this is WSLREG's trailing RET &HC9)
        if (this.display.screenMode >= 5) {
          const deferRender = this.activeZ80Task !== null || this.z80RasterSliceActive;
          this.display.setPage(this.ram[0xfaf5], this.ram[0xfaf6], deferRender);
          this.syncSingleVdpRegToRam(2);
        }
        return true;
      case 0x0041: { // DISSCR: clear bit 6 (BL) of RG1SAV and write to VDP R#1
        const curR1 = this.ram[0xf3e0] || this.display.getVdp(1);
        const r1 = (curR1 & ~0x40) & 0xff;
        this.display.setVdp(1, r1);
        this.ram[0xf3e0] = r1;
        this.debugLog.info('BIOS', `DISSCR (VDP R#1 = ${hex8(r1)})`, {
          pc: a16,
          step: cpu.stepCount,
          dedupeKey: `bios-disscr|${r1}`,
        });
        return true;
      }
      case 0x0044: { // ENASCR: set bit 6 (BL) of RG1SAV and write to VDP R#1
        const curR1 = this.ram[0xf3e0] || this.display.getVdp(1);
        const r1 = (curR1 | 0x40) & 0xff;
        this.display.setVdp(1, r1);
        this.ram[0xf3e0] = r1;
        this.debugLog.info('BIOS', `ENASCR (VDP R#1 = ${hex8(r1)})`, {
          pc: a16,
          step: cpu.stepCount,
          dedupeKey: `bios-enascr|${r1}`,
        });
        return true;
      }
      case 0x0047: { // WRTVDP: B = data, C = register (mask bit 7/6 as real BIOS ORs 0x80 for port 0x99)
        const vdpReg = cpu.c & 0x3f;
        this.flushVramWriteSummary();
        this.display.resetVdpLatch();
        this.display.setVdp(vdpReg, cpu.b);
        this.syncSingleVdpRegToRam(vdpReg);
        if (vdpReg === 14) {
          this.vramDiagR14Mask |= 1 << (cpu.b & 0x07);
        } else if (vdpReg === 46) {
          this.vramDiagCmdMask |= 1 << ((cpu.b >> 4) & 0x0f);
        }
        cpu.iff1 = true;
        cpu.iff2 = true;
        this.debugLog.info('VDP', `WRTVDP R#${vdpReg} = ${hex8(cpu.b)}`, {
          pc: a16,
          step: cpu.stepCount,
          dedupeKey: `bios-wrtvdp|${vdpReg}|${cpu.b}`,
        });
        return true;
      }
      case 0x004a: { // RDVRM: HL = 16-bit VRAM addr (MSX2 sets R#14 from H bits 7..6 in all screen modes) -> A = data
        const addr = cpu.hl & 0xffff;
        this.display.setVdpReadAddr(addr, true);
        cpu.a = this.display.readVdpData();
        cpu.iff1 = true;
        cpu.iff2 = true;
        cpu.extraBiosSteps += 12;
        return true;
      }
      case 0x004d: // WRTVRM: HL = 16-bit VRAM addr, A = data
      case 0x07cd: { // MSX Main ROM internal entry for WRTVRM (&H004D -> JP &H07CD)
        this.vramDiagBiosMask |= 0x01;
        const addr = cpu.hl & 0xffff;
        if (this.biosWrtvrmCount === 0) {
          this.biosWrtvrmStart = addr;
        }
        this.biosWrtvrmCount++;
        this.display.setVdpWriteAddr(addr, true);
        this.display.writeVdpData(cpu.a);
        cpu.iff1 = true;
        cpu.iff2 = true;
        cpu.extraBiosSteps += 12;
        return true;
      }
      case 0x0050: { // SETRD: HL = 16-bit VRAM addr (sets R#14 = H >> 6)
        this.flushVramWriteSummary();
        const addr = cpu.hl & 0xffff;
        this.display.setVdpReadAddr(addr, true);
        cpu.iff1 = true;
        cpu.iff2 = true;
        return true;
      }
      case 0x0053: { // SETWRT: HL = 16-bit VRAM addr (sets R#14 = H >> 6)
        this.flushVramWriteSummary();
        this.vramDiagBiosMask |= 0x01;
        const addr = cpu.hl & 0xffff;
        this.display.setVdpWriteAddr(addr, true);
        cpu.iff1 = true;
        cpu.iff2 = true;
        return true;
      }
      case 0x0056: // FILVRM: HL = 16-bit VRAM start (A16=0, authentic MSX1/MSX2 Main ROM), BC = len, A = value
      case 0x016b: { // BIGFIL: HL = VRAM start (with ACPAGE bank bit), BC = len, A = value
        this.flushVramWriteSummary();
        this.vramDiagBiosMask |= 0x02;
        const isBigFil = a16 === 0x016b;
        const hl16 = cpu.hl & 0xffff;
        const fillAddr = isBigFil
          ? this.getActiveVramBankBit(hl16) | hl16
          : hl16;
        const fillLen = (cpu.bc & 0xffff) || 0x10000;
        this.display.fillVram(fillAddr, fillLen, cpu.a, false);
        cpu.bc = 0;
        cpu.iff1 = true;
        cpu.iff2 = true;
        cpu.extraBiosSteps += Math.min(2000, fillLen * 3);
        this.debugLog.info(
          'VRAM',
          `${isBigFil ? 'BIGFIL' : 'FILVRM'} VRAM ${hexVram(fillAddr)}, 値=${hex8(cpu.a)} (${fillLen}B)`,
          {
            pc: a16,
            step: cpu.stepCount,
            dedupeKey: `bios-filvrm|${a16}|${fillAddr}|${cpu.a}|${fillLen}`,
          }
        );
        return true;
      }
      case 0x016e: { // NSETRD: HL = A0..A15, ACPAGE(&HFAF6) bank bit
        this.flushVramWriteSummary();
        this.vramDiagBiosMask |= 0x04;
        const hl16 = cpu.hl & 0xffff;
        const addr = this.getActiveVramBankBit(hl16) | hl16;
        this.display.setVdpReadAddr(addr, true);
        if (addr >= 0x10000) {
          this.debugLog.info('VRAM', `NSETRD VRAM ${hexVram(addr)} (ACPAGE=${this.ram[0xfaf6]})`, {
            pc: a16,
            step: cpu.stepCount,
            dedupeKey: `bios-nsetrd|${addr & 0x1c000}`,
          });
        }
        cpu.iff1 = true;
        cpu.iff2 = true;
        return true;
      }
      case 0x0171: { // NSTWRT: HL = A0..A15, ACPAGE(&HFAF6) bank bit
        this.flushVramWriteSummary();
        this.vramDiagBiosMask |= 0x08;
        this.vramDiagNstwrtApMask |= 1 << (this.ram[0xfaf6] & 0x07);
        this.vramDiagNstwrtAMask |= 1 << (cpu.a & 0x03);
        const nstPairBit = ((this.ram[0xfaf6] & 0x03) << 1) | ((cpu.hl >> 15) & 0x01);
        this.vramDiagNstwrtPairs |= 1 << nstPairBit;
        const hl16 = cpu.hl & 0xffff;
        const addr = this.getActiveVramBankBit(hl16) | hl16;
        this.display.setVdpWriteAddr(addr, true);
        if (addr >= 0x10000) {
          this.debugLog.info('VRAM', `NSTWRT VRAM ${hexVram(addr)} (ACPAGE=${this.ram[0xfaf6]})`, {
            pc: a16,
            step: cpu.stepCount,
            dedupeKey: `bios-nstwrt|${addr & 0x1c000}`,
          });
        }
        cpu.iff1 = true;
        cpu.iff2 = true;
        return true;
      }
      case 0x0174: { // NRDVRM: HL = A0..A15, ACPAGE(&HFAF6) bank bit -> A = data (updates R#14 & vdpAddr)
        this.vramDiagBiosMask |= 0x10;
        const hl16 = cpu.hl & 0xffff;
        const addr = this.getActiveVramBankBit(hl16) | hl16;
        this.display.setVdpReadAddr(addr, true);
        cpu.a = this.display.readVdpData();
        cpu.iff1 = true;
        cpu.iff2 = true;
        cpu.extraBiosSteps += 12;
        return true;
      }
      case 0x0177: { // NWRVRM: HL = A0..A15, ACPAGE(&HFAF6) bank bit, A = data (updates R#14 & vdpAddr)
        this.vramDiagBiosMask |= 0x20;
        const hl16 = cpu.hl & 0xffff;
        const addr = this.getActiveVramBankBit(hl16) | hl16;
        if (this.biosWrtvrmCount === 0) {
          this.biosWrtvrmStart = addr;
        }
        this.biosWrtvrmCount++;
        this.display.setVdpWriteAddr(addr, true);
        this.display.writeVdpData(cpu.a);
        cpu.iff1 = true;
        cpu.iff2 = true;
        cpu.extraBiosSteps += 12;
        return true;
      }
      case 0x0059: { // LDIRMV: HL = 16-bit VRAM src (A16=0, authentic MSX1/MSX2 Main ROM), DE = RAM dst, BC = len
        this.flushVramWriteSummary();
        this.vramDiagBiosMask |= 0x40;
        const len = (cpu.bc & 0xffff) || 0x10000;
        const srcVram = cpu.hl & 0xffff;
        const dstRam = cpu.de & 0xffff;
        const p2IsRam = ((this.primarySlotReg >> 4) & 0x03) === 3;
        const defaultHighRam = p2IsRam && this.mapperRegs[2] === 1 && this.mapperRegs[3] === 0;
        if (!defaultHighRam || dstRam < 0x8000 || ((dstRam + len) & 0xffff) < dstRam) {
          const tmp = new Uint8Array(len);
          this.display.readVramBlock(srcVram, tmp, 0, len, false);
          for (let i = 0; i < len; i++) {
            cpu.write8((dstRam + i) & 0xffff, tmp[i]);
          }
        } else {
          this.display.readVramBlock(srcVram, this.ram, dstRam, len, false);
        }
        // Authentic MSX BIOS LDIRMV preserves HL (VRAM start) and advances DE (RAM dest) by len
        cpu.de = (dstRam + len) & 0xffff;
        cpu.bc = 0;
        cpu.iff1 = true;
        cpu.iff2 = true;
        cpu.extraBiosSteps += Math.min(2000, len * 3);
        this.debugLog.info(
          'VRAM',
          `LDIRMV VRAM ${hexVram(srcVram)} -> RAM ${hex16(dstRam)} (${len}B)`,
          {
            pc: a16,
            step: cpu.stepCount,
            dedupeKey: `bios-ldirmv|${srcVram}|${dstRam}|${len}`,
          }
        );
        return true;
      }
      case 0x005c: { // LDIRVM: HL = RAM src, DE = 16-bit VRAM dst (A16=0, authentic MSX1/MSX2 Main ROM), BC = len
        this.flushVramWriteSummary();
        this.vramDiagBiosMask |= 0x80;
        const len = (cpu.bc & 0xffff) || 0x10000;
        const srcRam = cpu.hl & 0xffff;
        const dstVram = cpu.de & 0xffff;
        const p2IsRam = ((this.primarySlotReg >> 4) & 0x03) === 3;
        const defaultHighRam = p2IsRam && this.mapperRegs[2] === 1 && this.mapperRegs[3] === 0;
        if (!defaultHighRam || srcRam < 0x8000 || ((srcRam + len) & 0xffff) < srcRam) {
          const tmp = new Uint8Array(len);
          for (let i = 0; i < len; i++) {
            tmp[i] = cpu.read8((srcRam + i) & 0xffff);
          }
          this.display.writeVramBlock(dstVram, tmp, 0, len, false);
        } else {
          this.display.writeVramBlock(dstVram, this.ram, srcRam, len, false);
        }
        // Authentic MSX BIOS LDIRVM advances HL (RAM src) by len and preserves DE (VRAM dest)
        cpu.hl = (srcRam + len) & 0xffff;
        cpu.bc = 0;
        cpu.iff1 = true;
        cpu.iff2 = true;
        cpu.extraBiosSteps += Math.min(2000, len * 3);
        this.debugLog.info(
          'VRAM',
          `LDIRVM RAM ${hex16(srcRam)} -> VRAM ${hexVram(dstVram)} (${len}B)`,
          {
            pc: a16,
            step: cpu.stepCount,
            dedupeKey: `bios-ldirvm|${srcRam}|${dstVram}|${len}`,
          }
        );
        return true;
      }
      case 0x005f: // CHGMOD: A = screen mode
        this.display.setColor(this.ram[0xf3e9], this.ram[0xf3ea], this.ram[0xf3eb]);
        this.ram[0xf3f2] = this.ram[0xf3e9] & 0xff; // ATRBYT
        this.display.setScreen(cpu.a, this.ram[0xf3e0] & 0x03);
        this.ram[0xfcaf] = this.display.screenMode & 0xff;
        this.ram[0xfaf5] = 0x00; // DPPAGE
        this.ram[0xfaf6] = 0x00; // ACPAGE
        this.syncVdpRegsToRam();
        this.debugLog.info('BIOS', `CHGMOD SCREEN ${cpu.a}`, {
          pc: a16,
          step: cpu.stepCount,
          dedupeKey: `bios-chgmod|${cpu.a}`,
        });
        return true;
      case 0x0062: // CHGCLR: FORCLR/BAKCLR/BDRCLR from work area
        this.display.setColor(this.ram[0xf3e9], this.ram[0xf3ea], this.ram[0xf3eb]);
        this.ram[0xf3f2] = this.ram[0xf3e9] & 0xff; // ATRBYT
        this.syncSingleVdpRegToRam(7);
        this.debugLog.info(
          'BIOS',
          `CHGCLR (${this.ram[0xf3e9]}, ${this.ram[0xf3ea]}, ${this.ram[0xf3eb]})`,
          { pc: a16, step: cpu.stepCount }
        );
        return true;
      case 0x0069: // CLRSPR: clear all sprites
        this.display.clearSprites();
        return true;
      case 0x006c: // INITXT: initialize SCREEN 0 and clear VRAM
        this.display.setColor(this.ram[0xf3e9], this.ram[0xf3ea], this.ram[0xf3eb]);
        this.display.setScreen(0, this.ram[0xf3e0] & 0x03);
        this.ram[0xfcaf] = 0;
        this.syncVdpRegsToRam();
        this.debugLog.info('BIOS', 'INITXT (SCREEN 0)', { pc: a16, step: cpu.stepCount });
        return true;
      case 0x0078: // SETTXT: switch VDP to SCREEN 0 without clearing VRAM
        this.display.setScreenVdpMode(0, this.ram[0xf3e0] & 0x03);
        this.ram[0xfcaf] = 0;
        this.syncVdpRegsToRam();
        this.debugLog.info('BIOS', 'SETTXT (SCREEN 0)', { pc: a16, step: cpu.stepCount });
        return true;
      case 0x006f: // INIT32: initialize SCREEN 1 and clear VRAM
        this.display.setColor(this.ram[0xf3e9], this.ram[0xf3ea], this.ram[0xf3eb]);
        this.display.setScreen(1, this.ram[0xf3e0] & 0x03);
        this.ram[0xfcaf] = 1;
        this.syncVdpRegsToRam();
        this.debugLog.info('BIOS', 'INIT32 (SCREEN 1)', { pc: a16, step: cpu.stepCount });
        return true;
      case 0x007b: // SETT32: switch VDP to SCREEN 1 without clearing VRAM
        this.display.setScreenVdpMode(1, this.ram[0xf3e0] & 0x03);
        this.ram[0xfcaf] = 1;
        this.syncVdpRegsToRam();
        this.debugLog.info('BIOS', 'SETT32 (SCREEN 1)', { pc: a16, step: cpu.stepCount });
        return true;
      case 0x0072: // INIGRP: initialize SCREEN 2 and clear VRAM
        this.display.setColor(this.ram[0xf3e9], this.ram[0xf3ea], this.ram[0xf3eb]);
        this.display.setScreen(2, this.ram[0xf3e0] & 0x03);
        this.ram[0xfcaf] = 2;
        this.syncVdpRegsToRam();
        this.debugLog.info('BIOS', 'INIGRP (SCREEN 2)', { pc: a16, step: cpu.stepCount });
        return true;
      case 0x007e: // SETGRP: switch VDP to SCREEN 2 without clearing VRAM
        this.display.setScreenVdpMode(2, this.ram[0xf3e0] & 0x03);
        this.ram[0xfcaf] = this.display.screenMode;
        this.syncVdpRegsToRam();
        this.debugLog.info('BIOS', 'SETGRP (SCREEN 2)', { pc: a16, step: cpu.stepCount });
        return true;
      case 0x0075: // INIMLT: initialize SCREEN 3 and clear VRAM
        this.display.setColor(this.ram[0xf3e9], this.ram[0xf3ea], this.ram[0xf3eb]);
        this.display.setScreen(3, this.ram[0xf3e0] & 0x03);
        this.ram[0xfcaf] = 3;
        this.syncVdpRegsToRam();
        this.debugLog.info('BIOS', 'INIMLT (SCREEN 3)', { pc: a16, step: cpu.stepCount });
        return true;
      case 0x0081: // SETMLT: switch VDP to SCREEN 3 without clearing VRAM
        this.display.setScreenVdpMode(3, this.ram[0xf3e0] & 0x03);
        this.ram[0xfcaf] = 3;
        this.syncVdpRegsToRam();
        this.debugLog.info('BIOS', 'SETMLT (SCREEN 3)', { pc: a16, step: cpu.stepCount });
        return true;
      case 0x0084: { // CALPAT: A = sprite pattern -> HL = VRAM address of pattern
        const is16 = this.display.spriteSize >= 2;
        const patBase = this.display.getSpritePatternBase() & 0xffff;
        cpu.hl = (patBase + (is16 ? (cpu.a & 63) * 32 : (cpu.a & 0xff) * 8)) & 0xffff;
        return true;
      }
      case 0x0087: { // CALATR: A = sprite plane (0..31) -> HL = VRAM address of attribute
        const atrBase = this.display.getSpriteAttrBase() & 0xffff;
        cpu.hl = (atrBase + (cpu.a & 31) * 4) & 0xffff;
        return true;
      }
      case 0x008a: { // GSPSIZ: A = sprite pattern size (8 or 32), C=1 if 16x16
        const is16 = this.display.spriteSize >= 2;
        cpu.a = is16 ? 32 : 8;
        if (is16) cpu.f |= FLAG_C;
        else cpu.f &= ~FLAG_C;
        return true;
      }
      case 0x008d: // GRPPRT: print character in A on graphic screen at (GRPACX, GRPACY)
        this.execBiosGrpPrt(cpu);
        return true;
      case 0x0090: // GICINI: initialize PSG and PLAY music queues/work area
        this.initPsgWorkArea();
        this.audio.silencePsg();
        return true;
      case 0x0093: { // WRTPSG: A = reg, E = data
        const stepOff = this.z80RasterSliceActive
          ? Math.max(0, this.z80.stepCount - this.z80RasterSliceStartStep)
          : undefined;
        this.audio.setPsgRegister(cpu.a, cpu.e, stepOff);
        if ((cpu.a & 0x0f) === 15) {
          this.onPsgReg15Write(cpu.e);
        }
        return true;
      }
      case 0x0096: // RDPSG: A = reg -> A = data
        cpu.a =
          (cpu.a & 0x0f) === 14
            ? this.readPsgJoypadPort()
            : this.audio.getPsgRegister(cpu.a);
        return true;
      case 0x0099: // STRTMS: start background music playback from VOICAQ/B/C
        this.startBiosMusic();
        return true;
      case 0x009c: // CHSNS: check keyboard buffer
        this.lastInkeyPollTick = this.hostFrameTicks;
        if (this.inkeyQueue.length > 0) {
          cpu.a = 0xff;
          cpu.f &= ~FLAG_Z;
        } else {
          cpu.a = 0x00;
          cpu.f |= FLAG_Z;
        }
        return true;
      case 0x009f: { // CHGET: get char from keyboard buffer (blocking across 60Hz frames)
        if (this.inkeyQueue.length === 0) {
          if (this.breakPressed || this.status === 'STOPPED') {
            this.waitingForBlockingKey = false;
            cpu.a = 0;
            return true;
          }
          this.waitingForBlockingKey = true;
          return 'wait';
        }
        this.waitingForBlockingKey = false;
        const ch = this.inkeyQueue.shift();
        this.syncKeyBufToRam();
        cpu.a = ch ? toMsxCharCode(ch) : 0;
        return true;
      }
      case 0x00a2: // CHPUT: print character in A
        if (cpu.a === 0x07) {
          this.audio.playBeep();
        } else if (this.display.screenMode < 2 || this.display.isKanjiBitmapTextActive()) {
          this.display.putCharCode(cpu.a);
        }
        return true;
      case 0x00b7: // BREAKX: test status of CTRL-STOP -> C=1 if pressed, C=0 otherwise (AF only)
      case 0x00ba: // ISCNTC
      case 0x00bd: // CKCNTC
        if (this.breakPressed || this.status === 'STOPPED') {
          cpu.f |= FLAG_C;
        } else {
          cpu.f &= ~FLAG_C;
        }
        return true;
      case 0x00c0: // BEEP
        this.audio.playBeep();
        return true;
      case 0x00c3: // CLS: real MSX BIOS starts with RET NZ (clears only when Z flag is set)
        if ((cpu.f & FLAG_Z) === 0) {
          return true;
        }
        this.vramDiagClsCount++;
        this.vramDiagLastClsPc = cpu.read16(cpu.sp);
        if (this.display.screenMode >= 5) {
          const ap = this.ram[0xfaf6] & 0x03;
          this.display.setPage(undefined, ap, true);
          this.debugLog.info('BIOS', `CLS (SCREEN ${this.display.screenMode}, ACPAGE=${ap})`, {
            pc: this.vramDiagLastClsPc,
            step: cpu.stepCount,
            dedupeKey: `bios-cls|${this.display.screenMode}|${ap}`,
          });
        }
        this.display.cls();
        return true;
      case 0x00c6: // POSIT: H = X (1-based), L = Y (1-based)
        this.display.locate(Math.max(0, cpu.h - 1), Math.max(0, cpu.l - 1));
        return true;
      case 0x00c9: // FNKSB: display function keys if active
        return true;
      case 0x00cc: // ERAFNK: erase function keys
        this.ram[0xf3de] = 0x00; // CNSDFG = 0 (function keys hidden)
        return true;
      case 0x00cf: // DSPFNK: display function keys
        this.ram[0xf3de] = 0xff; // CNSDFG = 0xFF (function keys shown)
        return true;
      case 0x00d2: // TOTEXT: return screen to text mode (SCREEN 0)
        this.display.setColor(this.ram[0xf3e9], this.ram[0xf3ea], this.ram[0xf3eb]);
        this.display.setScreen(0, this.ram[0xf3e0] & 0x03);
        this.ram[0xfcaf] = 0;
        this.syncVdpRegsToRam();
        this.debugLog.info('BIOS', 'TOTEXT (SCREEN 0)', { pc: a16, step: cpu.stepCount });
        return true;
      case 0x00d5: { // GTSTCK: A = stick id -> A = direction (0..8)
        if (!this.polledStickThisStep) {
          this.polledStickThisStep = true;
          this.firstStickPollExecuted = this.currentStepExecuted;
        }
        const dir = this.getRawStickDirection(cpu.a) & 0xff;
        cpu.a = dir;
        cpu.f = (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) | (dir === 0 ? FLAG_Z : 0);
        cpu.extraBiosSteps += 60;
        return true;
      }
      case 0x00d8: { // GTTRIG: A = trigger id -> A = 0xFF if pressed else 0x00
        this.polledThisStep = true;
        const pressed = this.getStrigState(cpu.a, true);
        cpu.a = pressed ? 0xff : 0x00;
        cpu.f = (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) | (pressed ? FLAG_S : FLAG_Z);
        cpu.extraBiosSteps += 40;
        return true;
      }
      case 0x00db: { // GTPAD: A = pad/mouse function id -> A = signed/unsigned 8-bit result
        const padId = cpu.a & 0xff;
        const val = this.readPad(padId) & 0xff;
        cpu.a = val;
        cpu.f =
          (cpu.f & ~(FLAG_Z | FLAG_S | FLAG_C)) |
          (val === 0 ? FLAG_Z : 0) |
          ((val & 0x80) !== 0 ? FLAG_S : 0);
        cpu.extraBiosSteps += padId === 12 || padId === 16 ? 80 : 30;
        return true;
      }
      case 0x00de: // GTPDL
        cpu.a = 128;
        return true;
      case 0x00f3: // STMOTR: cassette motor control (no-op)
        return true;
      case 0x00f6: { // LFTQ: A = queue no -> HL = free bytes, Z if 0
        const free = this.getQueueFreeBytes(cpu.a);
        cpu.hl = free & 0xffff;
        if (free === 0) cpu.f |= FLAG_Z;
        else cpu.f &= ~FLAG_Z;
        return true;
      }
      case 0x00f9: // PUTQ: A = queue no, E = byte
        this.writeQueueByte(cpu.a, cpu.e);
        return true;
      case 0x010e: // SCALXY: clip graphic coordinates (BC = X, DE = Y)
        this.execBiosScalXy(cpu);
        cpu.extraBiosSteps += 25;
        return true;
      case 0x0111: // MAPXYC: convert (BC, DE) to CLOC (&HF92A) & CMASK (&HF92C)
        this.execBiosMapXyc(cpu);
        cpu.extraBiosSteps += 45;
        return true;
      case 0x0114: // FETCHC: read CLOC into HL and CMASK into A
        this.execBiosFetchC(cpu);
        return true;
      case 0x0117: // STOREC: store HL into CLOC and A into CMASK
        this.execBiosStoreC(cpu);
        return true;
      case 0x011a: // SETATR: set ATRBYT (&HF3F2) from A
        this.ram[0xf3f2] = cpu.a & 0xff;
        cpu.f &= ~FLAG_C;
        cpu.iff1 = true;
        cpu.iff2 = true;
        return true;
      case 0x011d: // READC: read pixel attribute at CLOC/CMASK into A
        this.execBiosReadC(cpu);
        cpu.extraBiosSteps += 35;
        return true;
      case 0x0120: // SETC: write ATRBYT to pixel at CLOC/CMASK
        this.execBiosSetC(cpu);
        cpu.extraBiosSteps += 40;
        return true;
      case 0x0123: { // NSETCX: write ATRBYT to HL horizontal pixels at CLOC/CMASK
        const nCount = cpu.hl & 0xffff;
        this.execBiosNSetCx(cpu);
        cpu.extraBiosSteps += 40 + Math.min(400, nCount * 4);
        return true;
      }
      case 0x0126: // GTASPC: get aspect ratio (DE = X ratio, HL = Y ratio)
        this.execBiosGtAspc(cpu);
        return true;
      case 0x0129: // PNTINI: initialize paint border attribute BDRATR (&HF3F1) from A
        this.execBiosPntIni(cpu);
        return true;
      case 0x012c: // SCANR: scan pixels right until BDRATR match/mismatch
        this.execBiosScan(cpu, 1);
        cpu.extraBiosSteps += 60;
        return true;
      case 0x012f: // SCANL: scan pixels left until BDRATR match/mismatch
        this.execBiosScan(cpu, -1);
        cpu.extraBiosSteps += 60;
        return true;
      case 0x013e: // RDVDP: read VDP status register
        this.syncZ80RasterScanline();
        cpu.a = this.display.readVdpStatus() & 0xff;
        return true;
      case 0x0141: // SNSMAT: A = key matrix row (0..10) -> A = active-low 8-bit key state
        cpu.a = this.readKeyMatrixRow(cpu.a);
        cpu.extraBiosSteps += 40;
        return true;
      case 0x0144: { // PHYDIO: jump to H.PHYD (&HFFA7) when installed, else not ready (CF=1)
        const op = this.ram[0xffa7];
        if (op !== 0xc9 && op !== 0x00) {
          cpu.push16(0xffa7);
          return true;
        }
        cpu.f |= FLAG_C;
        cpu.a = 0x02; // Not ready
        return true;
      }
      case 0x0147: { // FORMAT: jump to H.FORM (&HFFAC) when installed, else not ready (CF=1)
        const op = this.ram[0xffac];
        if (op !== 0xc9 && op !== 0x00) {
          cpu.push16(0xffac);
          return true;
        }
        cpu.f |= FLAG_C;
        cpu.a = 0x02; // Not ready
        return true;
      }
      case 0x014a: { // ISFLIO: test if device I/O is active -> A = 0, Z = 1 (not active)
        const op = this.ram[0xfedf];
        if (op !== 0xc9 && op !== 0x00) {
          cpu.push16(0xfedf);
          return true;
        }
        cpu.a = 0;
        cpu.f = (cpu.f & ~(FLAG_C | FLAG_S)) | FLAG_Z;
        return true;
      }
      case 0x014d: // OUTDLP: printer output (no-op)
        return true;
      case 0x0156: // KILBUF: clear keyboard buffer
        this.inkeyQueue = [];
        this.syncKeyBufToRam();
        return true;
      case 0x0159: // CALBAS: call BASIC ROM routine at IX
        return this.dispatchInterSlotCall(cpu.ix & 0xffff, 0x00, cpu, 'CALSLT');
      case 0x015c: { // SUBROM: call Sub-ROM routine at IX, then POP IX (caller pushes IX before CALL &H015C)
        const res = this.dispatchInterSlotCall(cpu.ix & 0xffff, this.ram[0xfaf8] || 0x01, cpu, 'EXTROM');
        if (res === 'wait') return 'wait';
        const retAddr = cpu.pop16();
        cpu.ix = cpu.pop16();
        cpu.push16(retAddr);
        return true;
      }
      case 0x015f: // EXTROM: call Sub-ROM routine at IX (preserves stack)
        return this.dispatchInterSlotCall(cpu.ix & 0xffff, this.ram[0xfaf8] || 0x01, cpu, 'EXTROM');
      case 0x0165: // CHKNEW: Carry=1 if current screen mode is MSX2 bitmap mode (SCREEN 5..12), else Carry=0
        if (this.display.screenMode >= 5) {
          cpu.f |= FLAG_C;
        } else {
          cpu.f &= ~FLAG_C;
        }
        return true;
      case 0x0180: // CHGCPU: MSX turboR CPU mode (0=Z80, 1=R800 ROM, 2=R800 DRAM)
        this.cpuMode = Math.min(2, cpu.a & 0x03);
        return true;
      case 0x0183: // GETCPU: return current CPU mode in A
        cpu.a = this.cpuMode & 0x03;
        return true;
      case 0x11b8:
        // Undocumented Page-0 ROM call (not in official MSX BIOS &H0000..&H01B5; also used by PC-6001 ROMs):
        // return cleanly to caller preserving registers and stack.
        return true;
      case 0x268c: // DECSUB: DAC = DAC - ARG (MSX1 Main ROM MATH-PACK)
      case 0x269a: // DECADD: DAC = DAC + ARG
      case 0x27e6: // DECMUL: DAC = DAC * ARG
      case 0x289f: { // DECDIV: DAC = DAC / ARG
        const vt = this.ram[0xf663] & 0xff;
        const byteLen: 4 | 8 = vt === 4 ? 4 : 8;
        const argVal = this.readMsxFloat(0xf847, byteLen);
        const dacVal = this.readMsxFloat(0xf7f6, byteLen);
        let result = 0;
        if (a16 === 0x268c) result = dacVal - argVal;
        else if (a16 === 0x269a) result = dacVal + argVal;
        else if (a16 === 0x27e6) result = dacVal * argVal;
        else result = argVal === 0 ? 0 : dacVal / argVal;
        this.writeMsxFloat(0xf7f6, result, byteLen);
        this.ram[0xf663] = byteLen;
        return true;
      }
      case 0x2993: // COS: DAC = cos(DAC) (double precision)
      case 0x29ac: // SIN: DAC = sin(DAC)
      case 0x29fb: // TAN: DAC = tan(DAC)
      case 0x2a14: // ATN: DAC = atan(DAC)
      case 0x2a72: // LOG: DAC = ln(DAC)
      case 0x2ab1: // SQR: DAC = sqrt(DAC)
      case 0x2b4a: { // EXP: DAC = exp(DAC)
        const val = this.readDacNumber();
        let res = 0;
        if (a16 === 0x2993) res = Math.cos(val);
        else if (a16 === 0x29ac) res = Math.sin(val);
        else if (a16 === 0x29fb) res = Math.tan(val);
        else if (a16 === 0x2a14) res = Math.atan(val);
        else if (a16 === 0x2a72) res = val > 0 ? Math.log(val) : 0;
        else if (a16 === 0x2ab1) res = val >= 0 ? Math.sqrt(val) : 0;
        else res = Math.exp(val);
        this.writeMsxFloat(0xf7f6, res, 8);
        this.ram[0xf663] = 8;
        return true;
      }
      case 0x2bdf: { // RND: MSX1 Main ROM MATH-PACK RND(DAC) -> double-precision [0, 1) in DAC & RNDX (&HF857)
        const arg = this.readDacNumber();
        const r = this.nextMsxRnd(arg);
        this.writeMsxFloat(0xf7f6, r, 8);
        this.writeMsxFloat(0xf857, r, 8);
        this.ram[0xf663] = 8;
        cpu.hl = 0xf7f6;
        return true;
      }
      case 0x2c4d: { // MAF: Move DAC (&HF7F6..&HF7FD) to ARG (&HF847..&HF84E)
        for (let i = 0; i < 8; i++) {
          this.ram[0xf847 + i] = this.ram[0xf7f6 + i];
        }
        return true;
      }
      case 0x2f4d: { // ICOMP: Signed 16-bit integer compare HL vs DE -> A=-1/0/+1, flags C/Z/S
        const sHL = (cpu.hl << 16) >> 16;
        const sDE = (cpu.de << 16) >> 16;
        cpu.f &= ~(FLAG_C | FLAG_Z | FLAG_S | FLAG_PV);
        if (sHL < sDE) {
          cpu.a = 0xff;
          cpu.f |= FLAG_C | FLAG_S;
        } else if (sHL === sDE) {
          cpu.a = 0x00;
          cpu.f |= FLAG_Z;
        } else {
          cpu.a = 0x01;
        }
        return true;
      }
      case 0x2f5c: { // XDCOMP: Compare DAC (&HF7F6) vs ARG (&HF847) -> A=-1/0/+1, flags C/Z/S
        const vt = this.ram[0xf663] & 0xff;
        const byteLen: 4 | 8 = vt === 4 ? 4 : 8;
        const dacVal = this.readMsxFloat(0xf7f6, byteLen);
        const argVal = this.readMsxFloat(0xf847, byteLen);
        cpu.f &= ~(FLAG_C | FLAG_Z | FLAG_S | FLAG_PV);
        if (dacVal < argVal) {
          cpu.a = 0xff;
          cpu.f |= FLAG_C | FLAG_S;
        } else if (dacVal === argVal) {
          cpu.a = 0x00;
          cpu.f |= FLAG_Z;
        } else {
          cpu.a = 0x01;
        }
        return true;
      }
      case 0x2f8a: { // FRCINT: Force DAC to 16-bit signed integer in DAC+2 (&HF7F8..&HF7F9), VALTYP=2
        const vt = this.ram[0xf663] & 0xff;
        if (vt === 2) {
          cpu.hl = (this.ram[0xf7f8] & 0xff) | ((this.ram[0xf7f9] & 0xff) << 8);
          cpu.f |= FLAG_C;
          return true;
        }
        if (vt === 4 || vt === 8) {
          const val = this.readMsxFloat(0xf7f6, vt === 4 ? 4 : 8);
          const intVal = Math.max(-32768, Math.min(32767, Math.floor(val)));
          const u16 = intVal & 0xffff;
          this.ram[0xf7f8] = u16 & 0xff;
          this.ram[0xf7f9] = (u16 >> 8) & 0xff;
          this.ram[0xf663] = 2;
          cpu.hl = u16;
        }
        cpu.f |= FLAG_C;
        return true;
      }
      case 0x2fb2: { // FRCSNG: Force DAC to Single precision BCD (VALTYP=4)
        const vt = this.ram[0xf663] & 0xff;
        if (vt !== 4) {
          const val = this.readDacNumber();
          this.writeMsxFloat(0xf7f6, val, 4);
          this.ram[0xf663] = 4;
        }
        return true;
      }
      case 0x303a: { // FRCDBL: Force DAC to Double precision BCD (VALTYP=8)
        const vt = this.ram[0xf663] & 0xff;
        if (vt !== 8) {
          const val = this.readDacNumber();
          this.writeMsxFloat(0xf7f6, val, 8);
          this.ram[0xf663] = 8;
        }
        return true;
      }
      case 0x30be: // FIX: Truncate DAC toward zero (preserving VALTYP)
      case 0x30cf: { // INT: Floor DAC toward -infinity (preserving VALTYP)
        const vt = this.ram[0xf663] & 0xff;
        if (vt === 4 || vt === 8) {
          const byteLen: 4 | 8 = vt === 4 ? 4 : 8;
          const val = this.readMsxFloat(0xf7f6, byteLen);
          const res = a16 === 0x30be ? Math.trunc(val) : Math.floor(val);
          this.writeMsxFloat(0xf7f6, res, byteLen);
          this.ram[0xf663] = byteLen;
        }
        return true;
      }
      case 0x3193: { // IMULT: Signed 16-bit integer multiply DE * HL -> HL (and DAC)
        const sDE = (cpu.de << 16) >> 16;
        const sHL = (cpu.hl << 16) >> 16;
        const prod = sDE * sHL;
        cpu.hl = prod & 0xffff;
        if (prod >= -32768 && prod <= 32767) {
          this.ram[0xf7f8] = cpu.hl & 0xff;
          this.ram[0xf7f9] = (cpu.hl >> 8) & 0xff;
          this.ram[0xf663] = 2;
        } else {
          this.writeMsxFloat(0xf7f6, prod, 4);
          this.ram[0xf663] = 4;
        }
        return true;
      }
      case 0x31e6: { // IDIV: Signed 16-bit integer divide DE \ HL -> HL=quotient, DE=remainder (and DAC)
        const sDE = (cpu.de << 16) >> 16;
        const sHL = (cpu.hl << 16) >> 16;
        const quot = sHL === 0 ? 0 : Math.trunc(sDE / sHL);
        const rem = sHL === 0 ? sDE : sDE - quot * sHL;
        cpu.hl = quot & 0xffff;
        cpu.de = rem & 0xffff;
        this.ram[0xf7f8] = cpu.hl & 0xff;
        this.ram[0xf7f9] = (cpu.hl >> 8) & 0xff;
        this.ram[0xf663] = 2;
        return true;
      }
      case 0x3299: { // FIN: Parse ASCII number at HL into DAC, set VALTYP, advance HL
        this.execMsxFin(cpu);
        return true;
      }
      case 0x3425: { // FOUT: Format DAC to NUL-terminated ASCII string at FBUFFR (&HF560) -> HL=&HF560
        this.execMsxPufout(cpu, 0, 0, 0);
        return true;
      }
      case 0x3426: { // PUFOUT: Format DAC with PRINT USING flags (A, B=intDigits, C=fracDigits) -> HL=&HF560
        this.execMsxPufout(cpu, cpu.a & 0xff, cpu.b & 0xff, cpu.c & 0xff);
        return true;
      }
      default:
        return false;
    }
  }

  private readMsxFloat(baseAddr: number, byteLen: 4 | 8): number {
    const b0 = this.ram[baseAddr & 0xffff] & 0xff;
    if (b0 === 0) return 0;
    const neg = (b0 & 0x80) !== 0;
    const exp = (b0 & 0x7f) - 64;
    let digits = '';
    for (let i = 1; i < byteLen; i++) {
      const b = this.ram[(baseAddr + i) & 0xffff] & 0xff;
      const hi = (b >> 4) & 0x0f;
      const lo = b & 0x0f;
      digits += String(hi < 10 ? hi : 0) + String(lo < 10 ? lo : 0);
    }
    const mantissa = Number(`0.${digits}`);
    const val = mantissa * Math.pow(10, exp);
    return neg ? -val : val;
  }

  private writeMsxFloat(baseAddr: number, value: number, byteLen: 4 | 8): void {
    const totalDigits = (byteLen - 1) * 2;
    if (!Number.isFinite(value) || value === 0) {
      for (let i = 0; i < byteLen; i++) {
        this.ram[(baseAddr + i) & 0xffff] = 0;
      }
      return;
    }
    const neg = value < 0;
    const absVal = Math.abs(value);
    const sci = absVal.toExponential(totalDigits - 1);
    const [mantStr, expStr] = sci.split('e');
    const digitsStr = mantStr.replace('.', '').slice(0, totalDigits).padEnd(totalDigits, '0');
    let exp10 = parseInt(expStr, 10) + 1;
    if (exp10 < -63) {
      for (let i = 0; i < byteLen; i++) {
        this.ram[(baseAddr + i) & 0xffff] = 0;
      }
      return;
    }
    if (exp10 > 63) exp10 = 63;
    this.ram[baseAddr & 0xffff] = ((neg ? 0x80 : 0x00) | ((exp10 + 64) & 0x7f)) & 0xff;
    for (let i = 1; i < byteLen; i++) {
      const dHi = digitsStr.charCodeAt((i - 1) * 2) - 48;
      const dLo = digitsStr.charCodeAt((i - 1) * 2 + 1) - 48;
      this.ram[(baseAddr + i) & 0xffff] = (((dHi & 0x0f) << 4) | (dLo & 0x0f)) & 0xff;
    }
  }

  private readDacNumber(): number {
    const vt = this.ram[0xf663] & 0xff;
    if (vt === 2) {
      const u16 = (this.ram[0xf7f8] & 0xff) | ((this.ram[0xf7f9] & 0xff) << 8);
      return (u16 << 16) >> 16;
    }
    if (vt === 4) return this.readMsxFloat(0xf7f6, 4);
    if (vt === 8) return this.readMsxFloat(0xf7f6, 8);
    return 0;
  }

  private nextMsxRnd(arg: number): number {
    if (arg === 0) {
      return this.lastRnd;
    }
    if (arg < 0) {
      // Reseed PRNG deterministically from negative seed (e.g. RND(-TIME))
      const seedBits = Math.floor(Math.abs(arg) * 2654435761) ^ 0x9e3779b9;
      this.rngState = (seedBits >>> 0) || 1;
    }
    // Mulberry32 step -> uniform [0, 1)
    this.rngState = (this.rngState + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.rngState ^ (this.rngState >>> 15), 1 | this.rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    this.lastRnd = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return this.lastRnd;
  }

  private execMsxFin(cpu: Z80Cpu): void {
    let ptr = cpu.hl & 0xffff;
    const readChar = (p: number) => cpu.read8(p & 0xffff) & 0xff;
    // Skip leading spaces
    while (readChar(ptr) === 0x20) ptr = (ptr + 1) & 0xffff;

    // Optional radix prefix &H, &O, &B
    if (readChar(ptr) === 0x26) {
      const prefix = String.fromCharCode(readChar(ptr + 1)).toUpperCase();
      let radix = 0;
      if (prefix === 'H') radix = 16;
      else if (prefix === 'O') radix = 8;
      else if (prefix === 'B') radix = 2;
      if (radix > 0) {
        ptr = (ptr + 2) & 0xffff;
        let digits = '';
        while (digits.length < 32) {
          const ch = String.fromCharCode(readChar(ptr)).toUpperCase();
          const ok =
            (radix === 16 && /^[0-9A-F]$/.test(ch)) ||
            (radix === 8 && /^[0-7]$/.test(ch)) ||
            (radix === 2 && /^[01]$/.test(ch));
          if (!ok) break;
          digits += ch;
          ptr = (ptr + 1) & 0xffff;
        }
        const parsed = digits ? parseInt(digits, radix) : 0;
        const u16 = parsed & 0xffff;
        this.ram[0xf7f8] = u16 & 0xff;
        this.ram[0xf7f9] = (u16 >> 8) & 0xff;
        this.ram[0xf663] = 2;
        cpu.hl = ptr;
        cpu.a = readChar(ptr);
        return;
      }
    }

    let numStr = '';
    const first = readChar(ptr);
    if (first === 0x2b || first === 0x2d) {
      numStr += String.fromCharCode(first);
      ptr = (ptr + 1) & 0xffff;
    }
    let hasDot = false;
    let hasExp = false;
    let forceDouble = false;
    let digitCount = 0;
    while (numStr.length < 40) {
      const c = readChar(ptr);
      if (c >= 0x30 && c <= 0x39) {
        numStr += String.fromCharCode(c);
        digitCount++;
        ptr = (ptr + 1) & 0xffff;
      } else if (c === 0x2e && !hasDot && !hasExp) {
        hasDot = true;
        numStr += '.';
        ptr = (ptr + 1) & 0xffff;
      } else if ((c === 0x45 || c === 0x65 || c === 0x44 || c === 0x64) && !hasExp && digitCount > 0) {
        hasExp = true;
        if (c === 0x44 || c === 0x64) forceDouble = true;
        numStr += 'e';
        ptr = (ptr + 1) & 0xffff;
        const next = readChar(ptr);
        if (next === 0x2b || next === 0x2d) {
          numStr += String.fromCharCode(next);
          ptr = (ptr + 1) & 0xffff;
        }
      } else {
        break;
      }
    }

    // Optional type suffix (%, !, #)
    let forcedType = 0;
    const suffix = readChar(ptr);
    if (suffix === 0x25) {
      forcedType = 2;
      ptr = (ptr + 1) & 0xffff;
    } else if (suffix === 0x21) {
      forcedType = 4;
      ptr = (ptr + 1) & 0xffff;
    } else if (suffix === 0x23) {
      forcedType = 8;
      ptr = (ptr + 1) & 0xffff;
    }

    const val = digitCount > 0 ? Number(numStr) : 0;
    const safeVal = Number.isFinite(val) ? val : 0;

    if (
      forcedType === 2 ||
      (forcedType === 0 && !hasDot && !hasExp && Number.isInteger(safeVal) && safeVal >= -32768 && safeVal <= 32767)
    ) {
      const u16 = Math.trunc(safeVal) & 0xffff;
      this.ram[0xf7f8] = u16 & 0xff;
      this.ram[0xf7f9] = (u16 >> 8) & 0xff;
      this.ram[0xf663] = 2;
    } else if (forcedType === 8 || (forcedType === 0 && (forceDouble || digitCount > 6))) {
      this.writeMsxFloat(0xf7f6, safeVal, 8);
      this.ram[0xf663] = 8;
    } else {
      this.writeMsxFloat(0xf7f6, safeVal, 4);
      this.ram[0xf663] = 4;
    }

    cpu.hl = ptr;
    cpu.a = readChar(ptr);
  }

  private execMsxPufout(cpu: Z80Cpu, flags: number, intDigits: number, fracDigits: number): void {
    const val = this.readDacNumber();
    const vt = this.ram[0xf663] & 0xff;
    let text: string;

    if ((flags & 0x80) === 0) {
      // Standard FOUT formatting
      const neg = val < 0;
      const absVal = Math.abs(val);
      let body: string;
      if (vt === 2 || Number.isInteger(absVal)) {
        body = String(Math.round(absVal));
      } else {
        const sig = vt === 8 ? 14 : 6;
        body = Number(absVal.toPrecision(sig)).toString().toUpperCase();
      }
      text = (neg ? '-' : ' ') + body;
    } else {
      // PRINT USING formatting (PUFOUT)
      const neg = val < 0;
      const absVal = Math.abs(val);
      const hasComma = (flags & 0x40) !== 0;
      const leadPlus = (flags & 0x20) !== 0;
      const hasDollar = (flags & 0x10) !== 0;
      const starFill = (flags & 0x08) !== 0;
      const trailMinus = (flags & 0x04) !== 0;
      const hasDot = (flags & 0x01) !== 0 || fracDigits > 0;

      const fixed = absVal.toFixed(Math.min(14, fracDigits));
      let [intPart, fracPart = ''] = fixed.split('.');
      if (hasComma && intPart.length > 3) {
        intPart = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      }
      let prefix = '';
      if (!trailMinus) {
        if (neg) prefix += '-';
        else if (leadPlus) prefix += '+';
      }
      if (hasDollar) prefix += '$';
      const coreInt = prefix + intPart;
      const padChar = starFill ? '*' : ' ';
      let formattedInt: string;
      if (intDigits > 0 && coreInt.length < intDigits) {
        formattedInt = padChar.repeat(intDigits - coreInt.length) + coreInt;
      } else if (intDigits > 0 && coreInt.length > intDigits) {
        formattedInt = '%' + coreInt;
      } else {
        formattedInt = coreInt;
      }
      const suffix = trailMinus ? (neg ? '-' : ' ') : '';
      text = formattedInt + (hasDot ? `.${fracPart}` : '') + suffix;
    }

    const bufAddr = 0xf560; // FBUFFR
    const maxLen = Math.min(text.length, 38);
    for (let i = 0; i < maxLen; i++) {
      this.ram[(bufAddr + i) & 0xffff] = text.charCodeAt(i) & 0xff;
    }
    this.ram[(bufAddr + maxLen) & 0xffff] = 0x00;
    cpu.hl = bufAddr;
  }

  private execSet(rest: string): void {
    const trimmed = rest.trim();
    const upper = trimmed.toUpperCase();

    if (upper.startsWith('PAGE')) {
      const args = this.splitTopLevelArgs(trimmed.slice(4).trim());
      const disp = args[0]?.trim() ? this.evalNum(args[0]) : undefined;
      const active = args[1]?.trim() ? this.evalNum(args[1]) : undefined;
      this.display.setPage(disp, active);
      this.ram[0xfaf5] = this.display.displayPage & 0xff;
      this.ram[0xfaf6] = this.display.activePage & 0xff;
      this.syncSingleVdpRegToRam(2);
      return;
    }
    if (upper.startsWith('ADJUST')) {
      const g = this.extractParenGroup(trimmed.slice(6).trim());
      if (g) {
        const coords = this.splitTopLevelArgs(g.inside);
        const x = coords[0]?.trim() ? this.evalNum(coords[0]) : 0;
        const y = coords[1]?.trim() ? this.evalNum(coords[1]) : 0;
        this.display.setAdjust(x, y);
      }
      return;
    }
    if (upper.startsWith('CPU')) {
      const arg = trimmed.slice(3).trim();
      const mode = arg ? Math.floor(this.evalNum(arg)) : 0;
      this.cpuMode = Math.max(0, Math.min(2, mode));
      return;
    }
    if (upper.startsWith('SCROLL')) {
      // MSX2+ SET SCROLL [x][, [y][, [mask][, [pageMode]]]]
      const args = this.splitTopLevelArgs(trimmed.slice(6).trim());
      if (args[0]?.trim()) {
        const sx = Math.floor(this.evalNum(args[0])) & 0x1ff;
        const r26 = ((sx + 7) >> 3) & 0x3f;
        const r27 = (-sx) & 0x07;
        this.display.setVdp(26, r26);
        this.display.setVdp(27, r27);
        this.syncSingleVdpRegToRam(26);
        this.syncSingleVdpRegToRam(27);
      }
      if (args[1]?.trim()) {
        const sy = Math.floor(this.evalNum(args[1])) & 0xff;
        this.display.setVdp(23, sy);
        this.syncSingleVdpRegToRam(23);
      }
      if (args[2]?.trim() || args[3]?.trim()) {
        let r25 = this.display.getVdp(25);
        if (args[2]?.trim()) {
          r25 = this.evalNum(args[2]) !== 0 ? r25 | 0x02 : r25 & ~0x02;
        }
        if (args[3]?.trim()) {
          r25 = this.evalNum(args[3]) !== 0 ? r25 | 0x01 : r25 & ~0x01;
        }
        this.display.setVdp(25, r25);
        this.syncSingleVdpRegToRam(25);
      }
      return;
    }
    if (upper.startsWith('VIDEO')) {
      // SET VIDEO [color], [interlace], [lines], ...
      return;
    }
    // SET BEEP, SET TITLE, SET PROMPT, SET PASSWORD, SET SCREEN, SET TIME, SET DATE
  }

  private execGetTime(rest: string): void {
    const target = rest.trim();
    if (!target) {
      throw new BasicRuntimeError(
        'Syntax error',
        'GET TIME 変数$ の形式で文字列変数を指定してください',
        2
      );
    }
    const baseName = target.match(/^([A-Za-z][A-Za-z0-9$%!#]*)/)?.[1]?.toUpperCase() ?? '';
    if (baseName && !this.isStringVarName(baseName)) {
      throw new BasicRuntimeError(
        'Type mismatch',
        'GET TIME には文字列変数（例: T$）を指定してください',
        13
      );
    }
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    this.assignTarget(target, `${hh}:${mm}:${ss}`);
  }

  private execGetDate(rest: string): void {
    const target = rest.trim();
    if (!target) {
      throw new BasicRuntimeError(
        'Syntax error',
        'GET DATE 変数$ の形式で文字列変数を指定してください',
        2
      );
    }
    const baseName = target.match(/^([A-Za-z][A-Za-z0-9$%!#]*)/)?.[1]?.toUpperCase() ?? '';
    if (baseName && !this.isStringVarName(baseName)) {
      throw new BasicRuntimeError(
        'Type mismatch',
        'GET DATE には文字列変数（例: D$）を指定してください',
        13
      );
    }
    const now = new Date();
    const yy = String(now.getFullYear() % 100).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    this.assignTarget(target, `${yy}/${mm}/${dd}`);
  }

  private getColorChangesPerFrameQuota(): number {
    let forQuota = 1;
    if (this.forStack.length > 0) {
      let totalIters = 1;
      for (const frame of this.forStack) {
        const iters = frame.totalIters && frame.totalIters > 0 ? frame.totalIters : 1;
        totalIters = Math.min(100_000, totalIters * iters);
      }
      if (totalIters > 25) {
        // Use an odd quota (3, 5, ..., 85) so 2-color flash loops (e.g. COLOR ,0 : COLOR ,4
        // or COLOR=(0,0,0,0) : COLOR=(0,0,0,7)) visibly alternate every 60Hz frame while even
        // large or nested FOR loops finish at authentic MSX2 speed instead of stalling.
        forQuota = Math.min(85, Math.ceil((totalIters * 2) / 45) | 1);
      }
    }
    let streakQuota = 1;
    if (this.consecutiveColorOnlyFrames >= 45) {
      const tier = Math.min(4, Math.floor((this.consecutiveColorOnlyFrames - 45) / 15));
      streakQuota = (4 << tier) - 1; // 3, 7, 15, 31, 63 (all odd)
    }
    return Math.max(forQuota, streakQuota);
  }

  private execColor(rest: string): void {
    const trimmed = rest.trim();
    const upper = trimmed.toUpperCase();

    // MSX2: COLOR=NEW | COLOR=RESTORE | COLOR=(palette, r, g, b)
    if (trimmed.startsWith('=')) {
      const rhs = trimmed.slice(1).trim();
      const rhsUpper = rhs.toUpperCase();
      if (rhsUpper === 'NEW') {
        this.display.resetPalette();
        this.display.render();
        return;
      }
      if (rhsUpper === 'RESTORE') {
        this.display.restorePaletteFromVram();
        return;
      }
      const g = this.extractParenGroup(rhs);
      if (g) {
        const parts = this.splitTopLevelArgs(g.inside);
        if (parts.length >= 4) {
          const idx = ((Math.floor(this.evalNum(parts[0])) % 16) + 16) % 16;
          const writes = this.paletteWritesThisStep.get(idx) ?? 0;
          if (writes >= this.getColorChangesPerFrameQuota()) {
            this.yieldBeforeCurrentStmt = true;
            this.yieldCooldownFrames = 0;
            return;
          }
          this.display.setPalette(
            idx,
            this.evalNum(parts[1]),
            this.evalNum(parts[2]),
            this.evalNum(parts[3])
          );
          this.paletteWritesThisStep.set(idx, writes + 1);
          this.paletteChangedThisStep = true;
        }
      }
      return;
    }

    // MSX2: COLOR SPRITE(plane) = c | COLOR SPRITE$(plane) = s$
    if (upper.startsWith('SPRITE')) {
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx > 0) {
        const lhs = trimmed.slice(6, eqIdx).trim();
        const rhs = trimmed.slice(eqIdx + 1).trim();
        const g = this.extractParenGroup(lhs.startsWith('$') ? lhs.slice(1) : lhs);
        if (g) {
          const plane = Math.floor(this.evalNum(g.inside));
          if (lhs.startsWith('$')) {
            const s = String(this.evalExpr(rhs));
            if (s.length > 0) {
              const colorBytes: number[] = [];
              for (let i = 0; i < s.length; i++) {
                colorBytes.push(s.charCodeAt(i) & 0xff);
              }
              this.display.setSpriteColorLineData(plane, colorBytes);
            }
          } else {
            this.display.putSprite(plane, undefined, undefined, this.evalNum(rhs));
          }
        }
      }
      return;
    }

    const args = this.splitTopLevelArgs(trimmed);
    const hasBgOrBdArg = Boolean(args[1]?.trim() || args[2]?.trim());
    if (hasBgOrBdArg && this.bgColorChangesThisStep >= this.getColorChangesPerFrameQuota()) {
      this.yieldBeforeCurrentStmt = true;
      this.yieldCooldownFrames = 0;
      return;
    }

    const fg = args[0]?.trim() ? this.evalNum(args[0]) : undefined;
    const bg = args[1]?.trim() ? this.evalNum(args[1]) : undefined;
    const bd = args[2]?.trim() ? this.evalNum(args[2]) : undefined;
    this.display.setColor(fg, bg, bd);
    this.ram[0xf3e9] = this.display.fgColor & 0xff; // FORCLR
    this.ram[0xf3ea] = this.display.bgColor & 0xff; // BAKCLR
    this.ram[0xf3eb] = this.display.bdColor & 0xff; // BDRCLR
    this.syncSingleVdpRegToRam(7);
    if (bg !== undefined || bd !== undefined) {
      this.bgColorChangesThisStep++;
      this.visualChangedThisStep = true;
    }
  }

  private execPalette(rest: string): void {
    const trimmed = rest.trim();
    if (!trimmed) {
      this.display.resetPalette();
      this.display.render();
      return;
    }
    const g = this.extractParenGroup(trimmed);
    const parts = this.splitTopLevelArgs(g ? g.inside : trimmed);
    if (parts.length >= 4) {
      const idx = ((Math.floor(this.evalNum(parts[0])) % 16) + 16) % 16;
      const writes = this.paletteWritesThisStep.get(idx) ?? 0;
      if (writes >= this.getColorChangesPerFrameQuota()) {
        this.yieldBeforeCurrentStmt = true;
        this.yieldCooldownFrames = 0;
        return;
      }
      this.display.setPalette(
        idx,
        this.evalNum(parts[1]),
        this.evalNum(parts[2]),
        this.evalNum(parts[3])
      );
      this.paletteWritesThisStep.set(idx, writes + 1);
      this.paletteChangedThisStep = true;
    }
  }

  private execVdpAssign(rest: string): void {
    const eqIdx = rest.indexOf('=');
    if (eqIdx < 0) return;
    const g = this.extractParenGroup(rest.slice(0, eqIdx));
    if (!g) return;
    const reg = Math.floor(this.evalNum(g.inside));
    const val = this.evalNum(rest.slice(eqIdx + 1));
    this.display.setBasicVdp(reg, val);
    if (reg >= 0 && reg <= 7) {
      this.syncSingleVdpRegToRam(reg);
    } else if (reg >= 9) {
      this.syncSingleVdpRegToRam(reg - 1);
    }
    this.debugLog.info('VDP', `VDP(${reg}) = ${hex8(Math.floor(val))}`, {
      dedupeKey: `basic-vdp|${reg}|${Math.floor(val) & 0xff}`,
    });
  }

  private execBaseAssign(rest: string): void {
    const eqIdx = rest.indexOf('=');
    if (eqIdx < 0) return;
    const g = this.extractParenGroup(rest.slice(0, eqIdx));
    if (!g) return;
    const idx = Math.floor(this.evalNum(g.inside));
    const val = Math.floor(this.evalNum(rest.slice(eqIdx + 1)));
    this.display.setBase(idx, val);
    if (idx >= 0 && idx < 20) {
      const a16 = val & 0xffff;
      this.ram[0xf3b3 + idx * 2] = a16 & 0xff;
      this.ram[0xf3b3 + idx * 2 + 1] = (a16 >> 8) & 0xff;
    }
    this.debugLog.info('VDP', `BASE(${idx}) = ${hex16(val & 0xffff)}`, {
      dedupeKey: `basic-base|${idx}|${val & 0xffff}`,
    });
  }

  private execMidAssign(rest: string): void {
    const eqIdx = this.findTopLevelChar(rest, '=');
    if (eqIdx < 0) return;
    const g = this.extractParenGroup(rest.slice(0, eqIdx));
    if (!g) return;
    const args = this.splitTopLevelArgs(g.inside);
    if (args.length < 2) return;
    const varName = this.canonicalVarName(args[0]);
    const start = Math.max(1, Math.floor(this.evalNum(args[1]))) - 1;
    const repl = String(this.evalExpr(rest.slice(eqIdx + 1)));
    const cur = String(this.vars.get(varName) ?? '');
    const maxLen = args[2]?.trim() ? Math.max(0, Math.floor(this.evalNum(args[2]))) : repl.length;
    const seg = repl.slice(0, maxLen);
    if (start >= cur.length) return;
    const actualLen = Math.min(seg.length, cur.length - start);
    const updated = cur.slice(0, start) + seg.slice(0, actualLen) + cur.slice(start + actualLen);
    this.vars.set(varName, updated);
  }

  private execStrigToggle(rest: string): void {
    const g = this.extractParenGroup(rest);
    if (!g) return;
    const n = Math.floor(this.evalNum(g.inside));
    const mode = g.rest.trim().toUpperCase();
    if (mode === 'ON') {
      this.strigInterruptEnabled.add(n);
      this.inStrigHandler = false;
    } else if (mode === 'OFF' || mode === 'STOP') {
      this.strigInterruptEnabled.delete(n);
      if (mode === 'OFF') this.inStrigHandler = false;
    }
  }

  private execKeyStmt(rest: string): void {
    const trimmed = rest.trim();
    const g = this.extractParenGroup(trimmed);
    if (g) {
      const n = Math.floor(this.evalNum(g.inside));
      const mode = g.rest.trim().toUpperCase();
      if (mode === 'ON') {
        this.keyInterruptEnabled.add(n);
        this.inKeyHandler = false;
      } else if (mode === 'OFF' || mode === 'STOP') {
        this.keyInterruptEnabled.delete(n);
        if (mode === 'OFF') this.inKeyHandler = false;
      }
    }
    // KEY ON / KEY OFF / KEY n, "str" handled gracefully
  }

  private resolveLValue(
    lhs: string
  ): { kind: 'array'; name: string; indices: number[] } | { kind: 'var'; name: string } {
    const trimmed = lhs.trim();
    const arrMatch = trimmed.match(/^([A-Za-z][A-Za-z0-9$%!#]*)\s*[\[(](.+)[\])]$/);
    if (arrMatch) {
      const name = this.canonicalVarName(arrMatch[1]);
      const indices = this.splitTopLevelArgs(arrMatch[2]).map((s) => Math.floor(this.evalNum(s)));
      return { kind: 'array', name, indices };
    }
    const rawVarName = trimmed.toUpperCase();
    if (!/^[A-Z][A-Z0-9$%!#]*$/.test(rawVarName)) {
      throw new BasicRuntimeError('Syntax error', `変数名「${lhs}」が正しくありません`);
    }
    return { kind: 'var', name: this.canonicalVarName(rawVarName) };
  }

  private readLValue(
    loc: { kind: 'array'; name: string; indices: number[] } | { kind: 'var'; name: string }
  ): BasicVal {
    if (loc.kind === 'array') {
      return this.getArrayElement(loc.name, loc.indices);
    }
    const defVal: BasicVal = this.isStringVarName(loc.name) ? '' : 0;
    return this.vars.get(loc.name) ?? defVal;
  }

  private writeLValue(
    loc: { kind: 'array'; name: string; indices: number[] } | { kind: 'var'; name: string },
    rawValue: BasicVal
  ): void {
    const value = this.coerceForVar(loc.name, rawValue);
    if (loc.kind === 'array') {
      this.setArrayElement(loc.name, loc.indices, value);
    } else {
      this.setVarValue(loc.name, value);
    }
  }

  private execSwap(rest: string): void {
    const args = this.splitTopLevelArgs(rest);
    if (args.length < 2) return;
    const locA = this.resolveLValue(args[0]);
    const locB = this.resolveLValue(args[1]);
    const valA = this.readLValue(locA);
    const valB = this.readLValue(locB);
    this.writeLValue(locA, valB);
    this.writeLValue(locB, valA);
  }

  private execErase(rest: string): void {
    const names = this.splitTopLevelArgs(rest);
    for (const raw of names) {
      const name = this.canonicalVarName(raw);
      if (name) this.arrays.delete(name);
    }
  }

  private execOpen(rest: string): void {
    // Syntax 1: OPEN "filename" [FOR INPUT|OUTPUT|APPEND] AS [#]n [LEN=r]
    // Syntax 2: OPEN "I"|"O"|"A"|"R", [#]n, "filename" [, reclen]
    let mode: 'INPUT' | 'OUTPUT' | 'APPEND' | 'RANDOM' = 'RANDOM';
    let fileNum = 1;
    let rawName = '';
    let recordLen = 128;

    const asIdx = this.findTopLevelKeyword(rest, 'AS');
    if (asIdx >= 0) {
      const beforeAs = rest.slice(0, asIdx).trim();
      const afterAs = rest.slice(asIdx + 2).trim();
      const lenIdx = this.findTopLevelKeyword(afterAs, 'LEN');
      const numPart = (lenIdx >= 0 ? afterAs.slice(0, lenIdx) : afterAs).trim();
      const fileNumStr = numPart.startsWith('#') ? numPart.slice(1).trim() : numPart;
      fileNum = Math.floor(this.evalNum(fileNumStr.split(',')[0]));

      if (lenIdx >= 0) {
        const lenPart = afterAs.slice(lenIdx + 3).trim();
        const eqIdx = lenPart.indexOf('=');
        const lenExpr = eqIdx >= 0 ? lenPart.slice(eqIdx + 1).trim() : lenPart;
        if (lenExpr) {
          const parsedLen = Math.floor(this.evalNum(lenExpr));
          if (Number.isFinite(parsedLen) && parsedLen > 0) {
            recordLen = parsedLen;
          }
        }
      }

      let fileExpr = beforeAs;
      const forIdx = this.findTopLevelKeyword(beforeAs, 'FOR');
      if (forIdx >= 0) {
        fileExpr = beforeAs.slice(0, forIdx).trim();
        const modeStr = beforeAs.slice(forIdx + 3).trim().toUpperCase();
        if (modeStr.startsWith('INPUT')) mode = 'INPUT';
        else if (modeStr.startsWith('OUTPUT')) mode = 'OUTPUT';
        else if (modeStr.startsWith('APPEND')) mode = 'APPEND';
      }
      rawName = String(this.evalExpr(fileExpr)).trim();
    } else {
      // Syntax 2: OPEN mode$, [#]n, filename$ [, reclen]
      const args = this.splitTopLevelArgs(rest);
      if (args.length < 3) return;
      const modeChar = String(this.evalExpr(args[0])).trim().toUpperCase()[0] ?? 'R';
      if (modeChar === 'I') mode = 'INPUT';
      else if (modeChar === 'O') mode = 'OUTPUT';
      else if (modeChar === 'A') mode = 'APPEND';
      else mode = 'RANDOM';
      const numRaw = args[1].trim();
      fileNum = Math.floor(this.evalNum(numRaw.startsWith('#') ? numRaw.slice(1).trim() : numRaw));
      rawName = String(this.evalExpr(args[2])).trim();
      if (args.length >= 4 && args[3].trim()) {
        const parsedLen = Math.floor(this.evalNum(args[3]));
        if (Number.isFinite(parsedLen) && parsedLen > 0) {
          recordLen = parsedLen;
        }
      }
    }

    const upperRaw = rawName.toUpperCase();
    if (upperRaw === 'GRP:' || upperRaw === 'GRP') {
      this.openFiles.set(fileNum, { filename: 'GRP:', mode, device: 'GRP', lines: [], readIdx: 0 });
      return;
    }
    if (upperRaw === 'CRT:' || upperRaw === 'CRT') {
      this.openFiles.set(fileNum, { filename: 'CRT:', mode, device: 'CRT', lines: [], readIdx: 0 });
      return;
    }

    let resolvedRawName = rawName;
    if (/^CAS:$/i.test(upperRaw)) {
      const casCandidate =
        this.listBinFiles().find((f) => f.fileKind === 'data' || f.fileKind === 'text') ??
        this.listBinFiles().find((f) => f.fileKind === 'bas');
      if (casCandidate) {
        resolvedRawName = casCandidate.name;
      }
    }
    const filename = normalizeBinFilename(resolvedRawName) || upperRaw;
    const resolved = this.resolveVirtualTextFile(resolvedRawName, ['.DAT', '.TXT', '.BAS']);
    const effectiveName = resolved?.resolvedName ?? filename;
    const existing = resolved?.content ?? '';

    if (mode === 'OUTPUT') {
      this.virtualFiles.set(effectiveName, '');
      this.openFiles.set(fileNum, { filename: effectiveName, mode, lines: [], readIdx: 0 });
      this.debugLog.info('DISK', `OPEN #${fileNum} "${effectiveName}" (OUTPUT)`);
    } else if (mode === 'APPEND') {
      const lines = existing ? existing.split('\n') : [];
      if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
      this.openFiles.set(fileNum, { filename: effectiveName, mode, lines, readIdx: lines.length, colIdx: 0 });
      this.debugLog.info('DISK', `OPEN #${fileNum} "${effectiveName}" (APPEND, ${lines.length}行)`);
    } else if (mode === 'RANDOM') {
      const diskFile = this.getDiskFile(resolvedRawName, ['.DAT', '.TXT', '.BAS']);
      let rawBytes: Uint8Array;
      if (diskFile) {
        rawBytes = new Uint8Array(diskFile.bytes);
      } else if (existing.length > 0) {
        rawBytes = new Uint8Array(existing.length);
        for (let i = 0; i < existing.length; i++) {
          rawBytes[i] = existing.charCodeAt(i) & 0xff;
        }
      } else {
        rawBytes = new Uint8Array(0);
      }
      const lines = existing ? existing.split('\n') : [];
      if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
      const recordBuffer = new Uint8Array(recordLen);
      recordBuffer.fill(0x20);
      this.openFiles.set(fileNum, {
        filename: diskFile?.name ?? effectiveName,
        mode,
        lines,
        readIdx: 0,
        colIdx: 0,
        recordLen,
        rawBytes,
        recordBuffer,
        fields: [],
        currentRecord: 0,
        dirty: false,
      });
      this.debugLog.info(
        'DISK',
        `OPEN #${fileNum} "${diskFile?.name ?? effectiveName}" (RANDOM, LEN=${recordLen}, ${rawBytes.length}B)`,
        rawName.toUpperCase() !== (diskFile?.name ?? effectiveName)
          ? { detail: `指定="${rawName}"` }
          : undefined
      );
    } else {
      const lines = existing ? existing.split('\n') : [];
      if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
      this.openFiles.set(fileNum, { filename: effectiveName, mode, lines, readIdx: 0, colIdx: 0 });
      if (!resolved && mode === 'INPUT') {
        this.debugLog.warn(
          'DISK',
          `OPEN #${fileNum} "${filename}" (INPUT): 仮想ディスクにファイルが見つかりません`,
          { detail: `指定="${rawName}"` }
        );
      } else {
        this.debugLog.info(
          'DISK',
          `OPEN #${fileNum} "${effectiveName}" (${mode}, ${lines.length}行)`,
          rawName.toUpperCase() !== effectiveName ? { detail: `指定="${rawName}"` } : undefined
        );
      }
    }
  }

  private parseFieldSpec(spec: string): { widthExpr: string; varName: string } | null {
    const trimmed = spec.trim();
    if (!trimmed) return null;

    // 1. Standard spaced form: "<widthExpr> AS <varName>"
    const spaced = trimmed.match(/^([\s\S]+?)\s+AS\s+([A-Z][A-Z0-9]*\$?)$/i);
    if (spaced) {
      return { widthExpr: spaced[1].trim(), varName: spaced[2].toUpperCase() };
    }

    // 2. Space-omitted MSX BASIC form: e.g. "165ASRQ$", "(N+2)ASRF$", "2AS RQ$", "2 ASRQ$"
    let depth = 0;
    let inStr = false;
    const upper = trimmed.toUpperCase();
    for (let i = 1; i <= upper.length - 3; i++) {
      const ch = upper[i];
      if (ch === '"') {
        inStr = !inStr;
        continue;
      }
      if (inStr) continue;
      if (ch === '(' || ch === '[') {
        depth++;
        continue;
      }
      if (ch === ')' || ch === ']') {
        depth = Math.max(0, depth - 1);
        continue;
      }
      if (depth === 0 && upper[i] === 'A' && upper[i + 1] === 'S') {
        const before = upper[i - 1];
        const rhs = trimmed.slice(i + 2).trim();
        const validBefore = /[\d)\]\s]/.test(before);
        const validRhs = /^[A-Z][A-Z0-9]*\$?$/i.test(rhs);
        if (validBefore && validRhs) {
          const lhs = trimmed.slice(0, i).trim();
          if (lhs) {
            return { widthExpr: lhs, varName: rhs.toUpperCase() };
          }
        }
      }
    }

    // 3. Fallback: variable width followed immediately by AS and a $ variable (e.g. "NASRQ$")
    const fallback = trimmed.match(/^([A-Z0-9_()+*/\-\s]+?)AS\s*([A-Z][A-Z0-9]*\$)$/i);
    if (fallback && fallback[1].trim()) {
      return { widthExpr: fallback[1].trim(), varName: fallback[2].toUpperCase() };
    }
    return null;
  }

  private syncFieldVarsFromBuffer(h: VirtualFileHandle): void {
    if (!h.fields || h.fields.length === 0 || !h.recordBuffer) return;
    const buf = h.recordBuffer;
    for (const f of h.fields) {
      let s = '';
      for (let i = 0; i < f.length; i++) {
        const idx = f.offset + i;
        const b = idx < buf.length ? buf[idx] : 0x20;
        s += String.fromCharCode(b & 0xff);
      }
      this.setVarValue(f.varName, s);
    }
  }

  private execField(rest: string): void {
    const args = this.splitTopLevelArgs(rest);
    if (args.length < 2) {
      throw new BasicRuntimeError('Syntax error', 'FIELD の引数が不足しています');
    }
    const numRaw = args[0].trim();
    const fileNum = Math.floor(
      this.evalNum(numRaw.startsWith('#') ? numRaw.slice(1).trim() : numRaw)
    );
    const h = this.openFiles.get(fileNum);
    if (!h) {
      throw new BasicRuntimeError('Bad file number', `ファイル番号 #${fileNum} は開かれていません`, 52);
    }

    const recLen = h.recordLen ?? 128;
    if (!h.recordBuffer || h.recordBuffer.length !== recLen) {
      h.recordBuffer = new Uint8Array(recLen);
      h.recordBuffer.fill(0x20);
    }
    if (!h.fields) {
      h.fields = [];
    }

    let offset = 0;
    for (let i = 1; i < args.length; i++) {
      const parsed = this.parseFieldSpec(args[i]);
      if (!parsed) {
        throw new BasicRuntimeError('Syntax error', `FIELD 構文エラー: ${args[i].trim()}`);
      }
      const width = Math.max(0, Math.floor(this.evalNum(parsed.widthExpr)));
      const varName = this.canonicalVarName(parsed.varName);
      // Replace any prior FIELD binding for the same variable, while keeping other aliased fields
      const existingIdx = h.fields.findIndex((f) => f.varName === varName);
      const def: FieldDef = { varName, offset, length: width };
      if (existingIdx >= 0) {
        h.fields[existingIdx] = def;
      } else {
        h.fields.push(def);
      }
      offset += width;
    }

    this.syncFieldVarsFromBuffer(h);
  }

  private execGetFile(rest: string): void {
    const args = this.splitTopLevelArgs(rest);
    if (args.length < 1 || !args[0].trim()) {
      throw new BasicRuntimeError('Syntax error', 'GET にはファイル番号が必要です');
    }
    const numRaw = args[0].trim();
    const fileNum = Math.floor(
      this.evalNum(numRaw.startsWith('#') ? numRaw.slice(1).trim() : numRaw)
    );
    const h = this.openFiles.get(fileNum);
    if (!h) {
      throw new BasicRuntimeError('Bad file number', `ファイル番号 #${fileNum} は開かれていません`, 52);
    }

    const recLen = h.recordLen ?? 128;
    if (!h.recordBuffer || h.recordBuffer.length !== recLen) {
      h.recordBuffer = new Uint8Array(recLen);
    }
    if (!h.rawBytes) {
      h.rawBytes = new Uint8Array(0);
    }

    let recordNum = (h.currentRecord ?? 0) + 1;
    if (args.length >= 2 && args[1].trim()) {
      recordNum = Math.max(1, Math.floor(this.evalNum(args[1])));
    }

    const byteOffset = (recordNum - 1) * recLen;
    h.recordBuffer.fill(0x00);
    if (byteOffset < h.rawBytes.length) {
      const avail = Math.min(recLen, h.rawBytes.length - byteOffset);
      h.recordBuffer.set(h.rawBytes.subarray(byteOffset, byteOffset + avail), 0);
    }

    h.currentRecord = recordNum;
    h.readIdx = recordNum;
    this.syncFieldVarsFromBuffer(h);
  }

  private execPutFile(rest: string): void {
    const args = this.splitTopLevelArgs(rest);
    if (args.length < 1 || !args[0].trim()) {
      throw new BasicRuntimeError('Syntax error', 'PUT にはファイル番号が必要です');
    }
    const numRaw = args[0].trim();
    const fileNum = Math.floor(
      this.evalNum(numRaw.startsWith('#') ? numRaw.slice(1).trim() : numRaw)
    );
    const h = this.openFiles.get(fileNum);
    if (!h) {
      throw new BasicRuntimeError('Bad file number', `ファイル番号 #${fileNum} は開かれていません`, 52);
    }

    const recLen = h.recordLen ?? 128;
    if (!h.recordBuffer || h.recordBuffer.length !== recLen) {
      h.recordBuffer = new Uint8Array(recLen);
      h.recordBuffer.fill(0x20);
    }
    if (!h.rawBytes) {
      h.rawBytes = new Uint8Array(0);
    }

    let recordNum = (h.currentRecord ?? 0) + 1;
    if (args.length >= 2 && args[1].trim()) {
      recordNum = Math.max(1, Math.floor(this.evalNum(args[1])));
    }

    const byteOffset = (recordNum - 1) * recLen;
    const needed = byteOffset + recLen;
    if (needed > h.rawBytes.length) {
      const grown = new Uint8Array(needed);
      grown.set(h.rawBytes, 0);
      h.rawBytes = grown;
    }
    h.rawBytes.set(h.recordBuffer, byteOffset);
    h.dirty = true;
    h.currentRecord = recordNum;
    h.readIdx = recordNum;
  }

  private execFieldSet(rest: string, rightJustify: boolean): void {
    const eqIdx = this.findTopLevelChar(rest, '=');
    if (eqIdx < 0) {
      throw new BasicRuntimeError('Syntax error', `${rightJustify ? 'RSET' : 'LSET'} 構文エラー`);
    }
    const rawLhs = rest.slice(0, eqIdx).trim();
    const rhsExpr = rest.slice(eqIdx + 1).trim();
    const varName = this.canonicalVarName(rawLhs);
    const srcStr = String(this.evalExpr(rhsExpr));

    let matchedField = false;
    for (const h of this.openFiles.values()) {
      if (!h.fields || !h.recordBuffer) continue;
      const def = h.fields.find((f) => f.varName === varName);
      if (!def) continue;
      matchedField = true;
      const len = def.length;
      const padded =
        srcStr.length >= len
          ? srcStr.slice(0, len)
          : rightJustify
            ? ' '.repeat(len - srcStr.length) + srcStr
            : srcStr + ' '.repeat(len - srcStr.length);
      for (let i = 0; i < len && def.offset + i < h.recordBuffer.length; i++) {
        h.recordBuffer[def.offset + i] = padded.charCodeAt(i) & 0xff;
      }
      this.syncFieldVarsFromBuffer(h);
    }

    if (!matchedField) {
      const existing = String(this.vars.get(varName) ?? '');
      const len = existing.length;
      if (len === 0) {
        this.setVarValue(varName, '');
      } else {
        const padded =
          srcStr.length >= len
            ? srcStr.slice(0, len)
            : rightJustify
              ? ' '.repeat(len - srcStr.length) + srcStr
              : srcStr + ' '.repeat(len - srcStr.length);
        this.setVarValue(varName, padded);
      }
    }
  }

  /**
   * Fallback dispatcher for MegaROMs / Disk-ROMs that intercept RUN/LOAD via H.GONE (&HFF43)
   * without exposing a standard FAT12 filesystem. Writes the tokenized statement into KBUF
   * (&HF55E) and invokes H.GONE, then starts TXTTAB if the hook loaded a new BASIC program.
   */
  private tryDispatchBasicFileViaHGone(
    token: number,
    rawFilename: string,
    hasRunFlag: boolean,
    startLine: number | null,
    cmdLabel: string
  ): boolean {
    if (this.inHookFileDispatch || this.z80InStepSlice) return false;
    const hGoneOp = this.ram[0xff43];
    if (hGoneOp === 0xc9 || hGoneOp === 0x00) return false;

    const bufAddr = 0xf55e;
    const bytes: number[] = [token & 0xff, 0x22];
    for (let i = 0; i < rawFilename.length && bytes.length < 240; i++) {
      bytes.push(rawFilename.charCodeAt(i) & 0xff);
    }
    bytes.push(0x22);
    if (hasRunFlag) {
      bytes.push(0x2c, 0x52); // ,R
    }
    bytes.push(0x00);

    for (let i = 0; i < bytes.length; i++) {
      this.ram[bufAddr + i] = bytes[i];
    }

    const txttab = (this.ram[0xf676] | (this.ram[0xf677] << 8)) & 0xffff;
    const beforeTxttab = new Uint8Array(16);
    for (let i = 0; i < 16; i++) {
      beforeTxttab[i] = this.ram[(txttab + i) & 0xffff];
    }

    const savedSlotReg = this.primarySlotReg;
    this.primarySlotReg = 0xf0;
    this.inHookFileDispatch = true;
    this.debugLog.info('DISK', `H.GONE (&HFF43) へ ${cmdLabel} "${rawFilename}" を転送`, {
      pc: 0xff43,
      detail: `HL=${hex16(bufAddr)} TOK=${hex8(token)}`,
    });

    try {
      this.runZ80Routine(0xff43, 0, `H.GONE (${cmdLabel})`, 'stmt', undefined, 2, 0, undefined, undefined, {
        hl: bufAddr,
        a: token & 0xff,
        f: 0,
      });
    } finally {
      this.inHookFileDispatch = false;
      this.primarySlotReg = savedSlotReg;
    }

    if (this.pendingNewsttRunRam && this.runPendingNewsttRunRam()) {
      return true;
    }
    if (this.pendingNewsttCommand) {
      const cmd = this.pendingNewsttCommand;
      // Avoid infinite recursion if H.GONE returned unhandled to GONE for the same command
      const upperCmd = cmd.trim().toUpperCase();
      if (!upperCmd.startsWith(`${cmdLabel.split(' ')[0]} "`)) {
        if (this.runPendingNewsttCommand()) {
          return true;
        }
      } else {
        this.pendingNewsttCommand = null;
      }
    }

    const newTxttab = (this.ram[0xf676] | (this.ram[0xf677] << 8)) & 0xffff;
    let txttabChanged = newTxttab !== txttab;
    if (!txttabChanged) {
      for (let i = 0; i < 16; i++) {
        if (this.ram[(newTxttab + i) & 0xffff] !== beforeTxttab[i]) {
          txttabChanged = true;
          break;
        }
      }
    }
    if (txttabChanged && this.runBasicProgramFromTxttab(startLine, `H.GONE ${cmdLabel}`)) {
      return true;
    }
    return false;
  }

  private loadChainedBasicProgram(
    rawFilename: string,
    autoRun: boolean,
    opts?: {
      cmdLabel?: string;
      preserveVars?: boolean;
      preserveOpenFiles?: boolean;
      startLine?: number | null;
    }
  ): boolean {
    const cmdLabel = opts?.cmdLabel ?? (autoRun ? 'RUN' : 'LOAD');
    let targetRaw = rawFilename;
    const trimmedRaw = rawFilename.trim();
    if (!trimmedRaw || /^CAS:$/i.test(trimmedRaw)) {
      const firstBas = this.listBinFiles().find((f) => f.fileKind === 'bas');
      if (firstBas) {
        targetRaw = firstBas.name;
      }
    }
    const normalizedName = normalizeBinFilename(targetRaw) || targetRaw.trim().toUpperCase();
    const resolved = this.resolveVirtualTextFile(targetRaw, ['.BAS', '.LDR', '.TXT']);
    if (!resolved) {
      const tok = cmdLabel.startsWith('LOAD') ? 0xb5 : 0x8a;
      const hasR = Boolean(opts?.preserveOpenFiles || (cmdLabel === 'LOAD ,R'));
      if (this.tryDispatchBasicFileViaHGone(tok, rawFilename, hasR, opts?.startLine ?? null, cmdLabel)) {
        return true;
      }
      this.debugLog.error(
        'DISK',
        `${cmdLabel} "${rawFilename}" 失敗: 仮想ディスクに "${normalizedName}" が見つかりません`
      );
      this.display.printLine(`File not found: ${normalizedName}`);
      this.display.printLine('「仮想ディスク」にファイルを追加してください');
      this.display.render();
      this.callbacks.onBinFileMissing?.(normalizedName);
      if (this.onErrorLine > 0 && !this.inErrorHandler) {
        throw new BasicRuntimeError(
          `File not found (${normalizedName})`,
          `仮想ディスクに「${normalizedName}」が見つかりません`,
          53
        );
      }
      return false;
    }

    const { resolvedName, content: source } = resolved;
    const fixResult = autoFixBasicProgram(source);
    const effectiveSource = fixResult.code;
    this.lastFixedCode = effectiveSource;

    const parsed = this.parseProgram(effectiveSource);
    this.display.setInternationalCharset(this.detectInternationalCharset(source));
    this.program = parsed.lines;
    this.dataPool = parsed.dataPool;
    this.lineIndexMap.clear();
    this.program.forEach((l, idx) => this.lineIndexMap.set(l.lineNum, idx));
    this.syncProgramTextToRam();

    this.debugLog.info(
      'DISK',
      `${cmdLabel} "${rawFilename}" -> "${resolvedName}" (${this.program.length}行)`,
      {
        detail: `${autoRun ? '実行開始' : 'ロードのみ'}${opts?.preserveVars ? ' / 変数保持' : ''}`,
      }
    );

    this.callbacks.onProgramLoadedFromDisk?.(resolvedName, source);

    if (!autoRun || this.program.length === 0) {
      if (this.program.length === 0) {
        this.debugLog.warn('DISK', `"${resolvedName}" に実行可能な行がありませんでした`);
      }
      this.finishProgram();
      return true;
    }

    if (!opts?.preserveVars) {
      this.audio.resetMmlState();
      this.resetRuntimeState(true, Boolean(opts?.preserveOpenFiles));
    } else {
      this.audio.stopAllProgramAudio();
      this.forStack = [];
      this.gosubStack = [];
      this.dataPtr = 0;
    }

    if (opts?.startLine !== undefined && opts.startLine !== null) {
      const targetIdx = this.lineIndexMap.get(opts.startLine);
      if (targetIdx !== undefined) {
        this.pcLine = targetIdx;
        this.pcStmt = 0;
      } else {
        const nearest = this.findNearestExistingLine(opts.startLine);
        this.pcLine = nearest !== null ? (this.lineIndexMap.get(nearest) ?? 0) : 0;
        this.pcStmt = 0;
      }
    } else {
      this.pcLine = 0;
      this.pcStmt = 0;
    }
    this.status = 'RUNNING';
    this.callbacks.onStatusChange('RUNNING', this.program[this.pcLine].lineNum);
    return true;
  }

  private execRunStmt(rest: string): boolean {
    const trimmed = rest.trim();
    this.flushOneShotInputTaps();
    this.inkeyQueue = [];
    if (!trimmed) {
      if (this.isDirectNewsttProgram) {
        if (this.runBasicProgramFromTxttab(null, 'RUN')) {
          return true;
        }
        this.isDirectNewsttProgram = false;
        this.finishProgram();
        return true;
      }
      this.audio.resetMmlState();
      this.resetRuntimeState(true);
      this.pcLine = 0;
      this.pcStmt = 0;
      return true;
    }

    const args = this.splitTopLevelArgs(trimmed);
    const firstArg = args[0]?.trim() ?? '';
    if (firstArg) {
      const val = this.evalExpr(firstArg);
      if (typeof val === 'string') {
        const preserveOpenFiles = args.slice(1).some((a) => a.trim().toUpperCase() === 'R');
        return this.loadChainedBasicProgram(val, true, {
          cmdLabel: preserveOpenFiles ? 'RUN ,R' : 'RUN',
          preserveOpenFiles,
        });
      }
      if (this.isDirectNewsttProgram) {
        if (this.runBasicProgramFromTxttab(Math.floor(val), 'RUN')) {
          return true;
        }
        this.isDirectNewsttProgram = false;
        this.finishProgram();
        return true;
      }
      this.audio.resetMmlState();
      this.resetRuntimeState(true);
      this.jumpToLine(Math.floor(val));
      return true;
    }

    if (this.isDirectNewsttProgram) {
      if (this.runBasicProgramFromTxttab(null, 'RUN')) {
        return true;
      }
      this.isDirectNewsttProgram = false;
      this.finishProgram();
      return true;
    }
    this.audio.resetMmlState();
    this.resetRuntimeState(true);
    this.pcLine = 0;
    this.pcStmt = 0;
    return true;
  }

  private execLoad(rest: string): boolean {
    const args = this.splitTopLevelArgs(rest);
    if (args.length < 1 || !args[0].trim()) {
      throw new BasicRuntimeError('Missing operand', 'LOAD にはファイル名が必要です');
    }
    const rawFilename = String(this.evalExpr(args[0]));
    const autoRun = args.slice(1).some((a) => a.trim().toUpperCase() === 'R');
    return this.loadChainedBasicProgram(rawFilename, autoRun, {
      cmdLabel: autoRun ? 'LOAD ,R' : 'LOAD',
    });
  }

  private execCload(rest: string): boolean {
    const trimmed = rest.trim();
    // CLOAD? verifies cassette against memory; treat as no-op
    if (trimmed.startsWith('?')) {
      return false;
    }
    let rawFilename = 'CAS:';
    if (trimmed) {
      const args = this.splitTopLevelArgs(trimmed);
      if (args[0]?.trim()) {
        rawFilename = String(this.evalExpr(args[0]));
      }
    }
    return this.loadChainedBasicProgram(rawFilename, false, {
      cmdLabel: 'CLOAD',
    });
  }

  private parseDeleteRange(spec: string): { start: number; end: number } | null {
    const body = spec.replace(/^DELETE\s*/i, '').trim();
    if (!body) return null;
    const rangeMatch = body.match(/^(\d*)\s*-\s*(\d*)$/);
    if (rangeMatch) {
      const start = rangeMatch[1] ? parseInt(rangeMatch[1], 10) : 0;
      const end = rangeMatch[2] ? parseInt(rangeMatch[2], 10) : 65535;
      if (Number.isFinite(start) && Number.isFinite(end)) {
        return { start, end };
      }
      return null;
    }
    const singleMatch = body.match(/^(\d+)$/);
    if (singleMatch) {
      const n = parseInt(singleMatch[1], 10);
      if (Number.isFinite(n)) {
        return { start: n, end: n };
      }
    }
    return null;
  }

  private execChain(rest: string): boolean {
    // CHAIN [MERGE] "filename" [, [lineNum] [, [ALL] [, DELETE start-end]]]
    let work = rest.trim();
    let isMerge = false;
    if (/^MERGE(?:\s+|(?=["(A-Za-z]))/i.test(work)) {
      isMerge = true;
      work = work.slice(5).trim();
    }
    const args = this.splitTopLevelArgs(work);
    if (args.length < 1 || !args[0].trim()) {
      throw new BasicRuntimeError('Missing operand', 'CHAIN にはファイル名が必要です');
    }
    const rawFilename = String(this.evalExpr(args[0]));
    let startLine: number | null = null;
    let deleteRange: { start: number; end: number } | null = null;

    for (let i = 1; i < args.length; i++) {
      const part = args[i].trim();
      if (!part) continue;
      if (/^DELETE/i.test(part)) {
        deleteRange = this.parseDeleteRange(part);
      } else if (/^ALL$/i.test(part)) {
        // Variables are preserved by default for CHAIN
      } else if (i === 1) {
        const n = Math.floor(this.evalNum(part));
        if (Number.isFinite(n) && n >= 0) {
          startLine = n;
        }
      }
    }

    if (isMerge) {
      const merged = this.mergeProgramFile(args[0], deleteRange);
      if (!merged) {
        return false;
      }
      this.forStack = [];
      this.gosubStack = [];
      this.dataPtr = 0;
      if (this.program.length === 0) {
        this.finishProgram();
        return true;
      }
      if (startLine !== null) {
        const idx = this.lineIndexMap.get(startLine);
        if (idx !== undefined) {
          this.pcLine = idx;
          this.pcStmt = 0;
        } else {
          const nearest = this.findNearestExistingLine(startLine);
          this.pcLine = nearest !== null ? (this.lineIndexMap.get(nearest) ?? 0) : 0;
          this.pcStmt = 0;
        }
      } else {
        // MSX BASIC: CHAIN MERGE without a line number starts from the first line of the merged program
        this.pcLine = 0;
        this.pcStmt = 0;
      }
      this.callbacks.onStatusChange('RUNNING', this.program[this.pcLine]?.lineNum ?? null);
      return true;
    }

    return this.loadChainedBasicProgram(rawFilename, true, {
      cmdLabel: 'CHAIN',
      preserveVars: true,
      startLine,
    });
  }

  private mergeProgramFile(
    filenameExpr: string,
    deleteRange: { start: number; end: number } | null = null
  ): boolean {
    const rawFilename = String(this.evalExpr(filenameExpr));
    const normalizedName = normalizeBinFilename(rawFilename) || rawFilename.trim().toUpperCase();
    const resolved = this.resolveVirtualTextFile(rawFilename, ['.BAS', '.LDR', '.TXT']);
    if (!resolved) {
      this.debugLog.error(
        'DISK',
        `MERGE "${rawFilename}" 失敗: 仮想ディスクに "${normalizedName}" が見つかりません`
      );
      this.display.printLine(`File not found: ${normalizedName}`);
      this.display.render();
      this.callbacks.onBinFileMissing?.(normalizedName);
      if (this.onErrorLine > 0 && !this.inErrorHandler) {
        throw new BasicRuntimeError(
          `File not found (${normalizedName})`,
          `仮想ディスクに「${normalizedName}」が見つかりません`,
          53
        );
      }
      return false;
    }

    const { resolvedName, content: source } = resolved;
    const formatLine = (l: ProgramLine): string =>
      /^\s*\d+/.test(l.rawText) ? l.rawText : `${l.lineNum} ${l.rawText}`;

    const mergedMap = new Map<number, string>();
    for (const l of this.program) {
      if (deleteRange && l.lineNum >= deleteRange.start && l.lineNum <= deleteRange.end) {
        continue;
      }
      mergedMap.set(l.lineNum, formatLine(l));
    }
    const incomingFix = autoFixBasicProgram(source, { skipUndefinedJumpFix: true });
    const incomingParsed = this.parseProgram(incomingFix.code);
    for (const l of incomingParsed.lines) {
      mergedMap.set(l.lineNum, formatLine(l));
    }

    const sortedCombined = Array.from(mergedMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, text]) => text)
      .join('\n');

    const gosubReturnLines = this.gosubStack.map(
      (f) => this.program[f.returnLineIdx]?.lineNum ?? null
    );
    const forReturnLines = this.forStack.map(
      (f) => this.program[f.returnLineIdx]?.lineNum ?? null
    );
    const prevErrorLineNum = this.program[this.errorPcLine]?.lineNum ?? null;

    const rebuilt = this.parseProgram(sortedCombined);
    this.program = rebuilt.lines;
    this.dataPool = rebuilt.dataPool;
    this.dataPtr = 0;
    this.lineIndexMap.clear();
    this.program.forEach((l, idx) => this.lineIndexMap.set(l.lineNum, idx));
    this.syncProgramTextToRam();

    for (let i = 0; i < this.gosubStack.length; i++) {
      const ln = gosubReturnLines[i];
      if (ln !== null) {
        const mapped = this.lineIndexMap.get(ln);
        if (mapped !== undefined) {
          this.gosubStack[i].returnLineIdx = mapped;
        }
      }
    }
    for (let i = 0; i < this.forStack.length; i++) {
      const ln = forReturnLines[i];
      if (ln !== null) {
        const mapped = this.lineIndexMap.get(ln);
        if (mapped !== undefined) {
          this.forStack[i].returnLineIdx = mapped;
        }
      }
    }
    if (prevErrorLineNum !== null) {
      const mappedErr = this.lineIndexMap.get(prevErrorLineNum);
      if (mappedErr !== undefined) {
        this.errorPcLine = mappedErr;
      }
    }

    const delNote = deleteRange ? ` / DELETE ${deleteRange.start}-${deleteRange.end}` : '';
    this.debugLog.info(
      'DISK',
      `MERGE "${rawFilename}" -> "${resolvedName}" (+${incomingParsed.lines.length}行 / 計${this.program.length}行${delNote})`
    );
    return true;
  }

  private execMerge(rest: string): boolean {
    const args = this.splitTopLevelArgs(rest);
    if (args.length < 1 || !args[0].trim()) {
      throw new BasicRuntimeError('Missing operand', 'MERGE にはファイル名が必要です');
    }
    const currentLineNum = this.program[this.pcLine]?.lineNum ?? null;
    const merged = this.mergeProgramFile(args[0], null);
    if (!merged) return false;
    if (currentLineNum !== null) {
      const nextIdx = this.lineIndexMap.get(currentLineNum);
      if (nextIdx !== undefined) {
        this.pcLine = nextIdx;
      }
    }
    return false;
  }

  private execFiles(rest: string): void {
    let pattern = '';
    const trimmed = rest.trim();
    if (trimmed) {
      const rawPat = String(this.evalExpr(trimmed));
      pattern = normalizeBinFilename(rawPat);
    }
    const romNames = this.listRomDiskFilenames();
    let names = Array.from(
      new Set([...this.virtualFiles.keys(), ...this.binFiles.keys(), ...romNames])
    ).sort();

    if (pattern && pattern !== '*' && pattern !== '*.*') {
      const escaped = pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.');
      const re = new RegExp(`^${escaped}$`, 'i');
      names = names.filter((n) => re.test(n));
    }

    if (names.length === 0 && romNames.length === 0 && this.ram[0xfe7b] !== 0xc9 && this.ram[0xfe7b] !== 0x00) {
      const bufAddr = 0xf55e;
      const argStr = pattern ? `"${pattern}"` : '';
      for (let i = 0; i < argStr.length && i < 240; i++) {
        this.ram[bufAddr + i] = argStr.charCodeAt(i) & 0xff;
      }
      this.ram[bufAddr + Math.min(argStr.length, 240)] = 0x00;
      const savedSlotReg = this.primarySlotReg;
      this.primarySlotReg = 0xf0;
      this.debugLog.info('DISK', `H.FILE (&HFE7B) へ FILES ${argStr} を転送`, {
        pc: 0xfe7b,
        detail: `HL=${hex16(bufAddr)}`,
      });
      try {
        this.runZ80Routine(0xfe7b, 0, 'H.FILE (FILES)', 'stmt', undefined, 2, 0, undefined, undefined, {
          hl: bufAddr,
          a: this.ram[bufAddr],
          f: this.ram[bufAddr] === 0 ? FLAG_Z : 0,
        });
      } finally {
        this.primarySlotReg = savedSlotReg;
      }
      return;
    }

    this.debugLog.info(
      'DISK',
      `FILES${pattern ? ` "${pattern}"` : ''} -> ${names.length}件`
    );
    this.display.printLine(names.length > 0 ? names.join('  ') : 'File not found');
  }

  private execSave(rest: string): void {
    const args = this.splitTopLevelArgs(rest);
    if (args.length < 1 || !args[0].trim()) return;
    const rawFilename = String(this.evalExpr(args[0]));
    const key = normalizeBinFilename(rawFilename) || 'PROGRAM.BAS';
    const text = this.program
      .map((l) => (/^\s*\d+/.test(l.rawText) ? l.rawText : `${l.lineNum} ${l.rawText}`))
      .join('\n');
    const bytes = new TextEncoder().encode(text);
    this.addBinFile(key, bytes);
  }

  private execKill(rest: string): void {
    const trimmed = rest.trim();
    if (!trimmed) return;
    const rawFilename = String(this.evalExpr(trimmed));
    this.removeBinFile(rawFilename);
  }

  private execName(rest: string): void {
    const asIdx = this.findTopLevelKeyword(rest, 'AS');
    if (asIdx < 0) return;
    const oldRaw = String(this.evalExpr(rest.slice(0, asIdx).trim()));
    const newRaw = String(this.evalExpr(rest.slice(asIdx + 2).trim()));
    const oldKey = normalizeBinFilename(oldRaw);
    const newKey = normalizeBinFilename(newRaw);
    if (!oldKey || !newKey) return;

    const binEntry = this.binFiles.get(oldKey);
    if (binEntry) {
      this.binFiles.delete(oldKey);
      this.addBinFile(newKey, binEntry.bytes);
    }
    if (this.virtualFiles.has(oldKey)) {
      const content = this.virtualFiles.get(oldKey)!;
      this.virtualFiles.delete(oldKey);
      this.virtualFiles.set(newKey, content);
      this.callbacks.onBinFilesChanged?.();
    }
  }

  private execClose(rest: string): void {
    const syncClosedOutput = (h: VirtualFileHandle): void => {
      if (h.device) return;
      if (h.mode === 'OUTPUT' || h.mode === 'APPEND') {
        const content = h.lines.join('\n');
        this.virtualFiles.set(h.filename, content);
        const bytes = new TextEncoder().encode(content.replace(/\n/g, '\r\n'));
        const parsed = parseBinFile(h.filename, bytes);
        this.binFiles.set(parsed.name, parsed);
        this.callbacks.onBinFilesChanged?.();
      } else if (h.mode === 'RANDOM' && h.dirty && h.rawBytes) {
        const parsed = parseBinFile(h.filename, h.rawBytes);
        this.binFiles.set(parsed.name, parsed);
        let text = '';
        for (let i = 0; i < h.rawBytes.length; i++) {
          text += String.fromCharCode(h.rawBytes[i] & 0xff);
        }
        this.virtualFiles.set(h.filename, text);
        this.callbacks.onBinFilesChanged?.();
      }
    };

    const trimmed = rest.trim();
    if (!trimmed) {
      for (const h of this.openFiles.values()) {
        syncClosedOutput(h);
      }
      this.openFiles.clear();
      return;
    }
    const args = this.splitTopLevelArgs(trimmed);
    for (const a of args) {
      const s = a.trim();
      const numStr = s.startsWith('#') ? s.slice(1).trim() : s;
      const fn = Math.floor(this.evalNum(numStr));
      const h = this.openFiles.get(fn);
      if (h) {
        syncClosedOutput(h);
        this.openFiles.delete(fn);
      }
    }
  }

  private execResume(rest: string): boolean {
    if (!this.inErrorHandler) {
      throw new BasicRuntimeError('RESUME without error', 'エラー処理外のRESUMEです', 20);
    }
    this.inErrorHandler = false;
    const arg = rest.trim().toUpperCase();
    if (!arg || arg === '0') {
      this.pcLine = this.errorPcLine;
      this.pcStmt = this.errorPcStmt;
      return true;
    }
    if (arg === 'NEXT') {
      this.pcLine = this.errorPcLine;
      this.pcStmt = this.errorPcStmt;
      this.advancePc();
      return true;
    }
    this.jumpToLine(Math.floor(this.evalNum(rest)));
    return true;
  }

  private execDefFn(rest: string): void {
    const eqIdx = rest.indexOf('=');
    if (eqIdx < 0) {
      throw new BasicRuntimeError('Syntax error', 'DEF FN には「=」が必要です');
    }
    const lhs = rest.slice(0, eqIdx).trim();
    const expr = rest.slice(eqIdx + 1).trim();
    const m = lhs.match(/^([A-Za-z][A-Za-z0-9$%!#]*)\s*(?:\(([^)]*)\))?$/);
    if (!m) {
      throw new BasicRuntimeError('Syntax error', 'DEF FN の名前が正しくありません');
    }
    const rawName = m[1].toUpperCase();
    const fnName = rawName.startsWith('FN') ? rawName : `FN${rawName}`;
    const params = m[2]
      ? m[2]
          .split(',')
          .map((p) => p.trim().toUpperCase())
          .filter(Boolean)
      : [];
    this.userFns.set(fnName, { params, expr });
  }

  private execSpriteDef(rest: string): void {
    const eqIdx = rest.indexOf('=');
    if (eqIdx < 0) {
      throw new BasicRuntimeError('Syntax error', 'SPRITE$(番号)=文字列 の形式で書いてください');
    }
    const lhs = rest.slice(0, eqIdx).trim();
    const rhs = rest.slice(eqIdx + 1).trim();
    const m = lhs.match(/^[\[(](.+)[\])]$/);
    if (!m) {
      throw new BasicRuntimeError('Syntax error', 'SPRITE$(番号) の指定が正しくありません');
    }
    const idx = Math.floor(this.evalNum(m[1]));
    const data = String(this.evalExpr(rhs));
    this.display.setSpritePattern(idx, data);
  }

  private execPutSprite(rest: string): void {
    const commaIdx = this.findTopLevelChar(rest, ',');
    if (commaIdx < 0) {
      throw new BasicRuntimeError('Syntax error', 'PUT SPRITE 番号,(X,Y),色,パターン の形式で書いてください');
    }
    const plane = Math.floor(this.evalNum(rest.slice(0, commaIdx)));
    if (this.visibleSpritePlanesThisStep.has(plane)) {
      this.yieldBeforeCurrentStmt = true;
      return;
    }

    const afterPlane = rest.slice(commaIdx + 1).trim();
    let x: number | undefined;
    let y: number | undefined;
    let restAfterCoord = afterPlane;

    if (afterPlane.startsWith(',') || afterPlane.length === 0) {
      // Omitted (X,Y) coordinate: keep sprite's current X,Y position
      restAfterCoord = afterPlane;
    } else {
      let coordSrc = afterPlane;
      let isStep = false;
      if (/^STEP(?![A-Z0-9$])/i.test(coordSrc)) {
        isStep = true;
        coordSrc = coordSrc.slice(4).trim();
      }
      const coordGroup = this.extractParenGroup(coordSrc);
      if (!coordGroup) {
        throw new BasicRuntimeError('Syntax error', 'PUT SPRITE の座標は (X,Y) で指定してください');
      }
      const coords = this.splitTopLevelArgs(coordGroup.inside);
      if (coords.length < 2) {
        throw new BasicRuntimeError('Syntax error', 'PUT SPRITE の座標が足りません');
      }
      x = this.evalNum(coords[0]);
      y = this.evalNum(coords[1]);
      if (isStep) {
        const cur = this.display.getSpritePosition(plane);
        x += cur.x;
        y += cur.y;
      }
      restAfterCoord = coordGroup.rest;
    }

    let color: number | undefined;
    let pattern: number | undefined;
    if (restAfterCoord.startsWith(',')) {
      const extras = this.splitTopLevelArgs(restAfterCoord.slice(1));
      if (extras[0]?.trim()) color = this.evalNum(extras[0]);
      if (extras[1]?.trim()) pattern = this.evalNum(extras[1]);
    }

    this.display.putSprite(plane, x, y, color, pattern);
    this.putSpriteThisStep = true;
    if (this.display.isSpriteVisible(plane)) {
      this.visibleSpritePlanesThisStep.add(plane);
    } else {
      this.visibleSpritePlanesThisStep.delete(plane);
    }
  }

  /**
   * MSX2 BASIC PUT KANJI [STEP](X, Y), code_expr[, color[, op_or_mode[, mode]]]
   */
  private execPutKanji(rest: string): void {
    const trimmed = rest.trim();
    if (!trimmed) {
      throw new BasicRuntimeError('Syntax error', 'PUT KANJI (X,Y),コード の形式で書いてください');
    }

    let x = this.display.lastGfxX;
    let y = this.display.lastGfxY;
    let afterCoord = trimmed;

    if (!trimmed.startsWith(',')) {
      let coordSrc = trimmed;
      let isStep = false;
      if (/^STEP(?![A-Z0-9$])/i.test(coordSrc)) {
        isStep = true;
        coordSrc = coordSrc.slice(4).trim();
      }
      if (coordSrc.startsWith('(')) {
        const coordGroup = this.extractParenGroup(coordSrc);
        if (!coordGroup) {
          throw new BasicRuntimeError('Syntax error', 'PUT KANJI の座標は (X,Y) で指定してください');
        }
        const coords = this.splitTopLevelArgs(coordGroup.inside);
        if (coords.length < 2) {
          throw new BasicRuntimeError('Syntax error', 'PUT KANJI の座標が足りません');
        }
        x = this.evalNum(coords[0]);
        y = this.evalNum(coords[1]);
        if (isStep) {
          x += this.display.lastGfxX;
          y += this.display.lastGfxY;
        }
        afterCoord = coordGroup.rest.trim();
      }
    }

    if (afterCoord.startsWith(',')) {
      afterCoord = afterCoord.slice(1).trim();
    }

    const extras = this.splitTopLevelArgs(afterCoord);
    if (extras.length < 1 || !extras[0].trim()) {
      throw new BasicRuntimeError('Missing operand', 'PUT KANJI は漢字コードが必要です');
    }

    const codeVal = this.evalExpr(extras[0]);
    const color = extras[1]?.trim() ? this.evalNum(extras[1]) : undefined;

    const validOps = new Set<string>([
      'PSET', 'PRESET', 'AND', 'OR', 'XOR',
      'TPSET', 'TPRESET', 'TAND', 'TOR', 'TXOR',
    ]);
    let op: LogicalOp = 'TPSET';
    let mode = 0;

    for (let idx = 2; idx < Math.min(4, extras.length); idx++) {
      const tok = extras[idx]?.trim();
      if (!tok) continue;
      const up = tok.toUpperCase();
      if (validOps.has(up)) {
        op = up as LogicalOp;
      } else {
        mode = Math.floor(this.evalNum(tok));
      }
    }

    this.display.putKanji(x, y, codeVal, color, op, mode);
    this.visualChangedThisStep = true;
  }

  private execRestore(rest: string): void {
    if (!rest) {
      this.dataPtr = 0;
      return;
    }
    const targetLine = Math.floor(this.evalNum(rest));
    const idx = this.dataPool.findIndex((d) => d.lineNum >= targetLine);
    this.dataPtr = idx >= 0 ? idx : this.dataPool.length;
  }

  private execRead(rest: string): void {
    const targets = this.splitTopLevelArgs(rest);
    for (const rawTarget of targets) {
      const target = rawTarget.trim();
      if (!target) continue;
      let rawVal: string;
      if (this.dataPtr >= this.dataPool.length) {
        if (this.onErrorLine > 0) {
          throw new BasicRuntimeError('Out of DATA', 'DATA が足りません (Out of DATA)', 4);
        }
        // Auto-recover: yield empty string "" (or 0 for numeric) instead of wrapping dataPtr to 0,
        // so sentinel loops like `READ F$(I): IF F$(I)<>"" THEN ...` terminate cleanly.
        this.recordRuntimeFix(
          this.program[this.pcLine]?.lineNum ?? null,
          'DATA不足を検出したため空値(""/0)を返して続行'
        );
        rawVal = '';
      } else {
        rawVal = this.dataPool[this.dataPtr++].value;
      }
      const arrMatch = target.match(/^([A-Za-z][A-Za-z0-9$%!#]*)\s*[\[(](.+)[\])]$/);
      if (arrMatch) {
        const name = this.canonicalVarName(arrMatch[1]);
        const indices = this.splitTopLevelArgs(arrMatch[2]).map((s) => Math.floor(this.evalNum(s)));
        const val: BasicVal = this.isStringVarName(name)
          ? rawVal
          : this.coerceForVar(name, this.parseBasicNumber(rawVal));
        this.setArrayElement(name, indices, val);
      } else {
        const varName = this.canonicalVarName(target);
        const val: BasicVal = this.isStringVarName(varName)
          ? rawVal
          : this.coerceForVar(varName, this.parseBasicNumber(rawVal));
        this.setVarValue(varName, val);
      }
    }
  }

  private computeFlatIndex(dims: number[], indices: number[]): number {
    let flat = 0;
    let stride = 1;
    for (let i = dims.length - 1; i >= 0; i--) {
      const idx = Math.max(0, (indices[i] ?? 0) - this.optionBase);
      flat += idx * stride;
      stride *= dims[i];
    }
    return flat;
  }

  private getArrayElement(name: string, indices: number[]): BasicVal {
    const key = this.canonicalVarName(name);
    const entry = this.arrays.get(key);
    const defVal = this.isStringVarName(key) ? '' : 0;
    if (!entry) return defVal;
    const flat = this.computeFlatIndex(entry.dims, indices);
    return flat >= 0 && flat < entry.data.length ? entry.data[flat] : defVal;
  }

  private setArrayElement(name: string, indices: number[], value: BasicVal): void {
    const key = this.canonicalVarName(name);
    const defVal = this.isStringVarName(key) ? '' : 0;
    let entry = this.arrays.get(key);
    if (!entry) {
      const dims = indices.map((idx) => Math.max(11, Math.max(0, idx - this.optionBase) + 1));
      const total = dims.reduce((a, b) => a * b, 1);
      entry = { dims, data: new Array(total).fill(defVal) };
      this.arrays.set(key, entry);
    } else if (entry.dims.length === 1 && indices.length === 1) {
      const safeIdx = Math.max(0, indices[0] - this.optionBase);
      if (safeIdx >= entry.data.length) {
        const oldLen = entry.data.length;
        entry.dims[0] = safeIdx + 1;
        entry.data.length = safeIdx + 1;
        entry.data.fill(defVal, oldLen);
      }
    }
    const flat = this.computeFlatIndex(entry.dims, indices);
    if (flat >= 0 && flat < entry.data.length) {
      entry.data[flat] = value;
      const elemKey = `${key}[${flat}]`;
      if (this.varPtrMap.has(elemKey)) {
        this.syncVarKeyToRam(elemKey, value);
      }
    }
  }

  private formatPrintNumber(n: number): string {
    return (n >= 0 ? ' ' : '') + String(n) + ' ';
  }

  private execPrint(rest: string): void {
    // Check for PRINT #n, ... (virtual file output)
    let targetFileNum: number | null = null;
    let body = rest;
    if (body.startsWith('#')) {
      const commaIdx = this.findTopLevelChar(body, ',');
      if (commaIdx >= 0) {
        targetFileNum = Math.floor(this.evalNum(body.slice(1, commaIdx)));
        body = body.slice(commaIdx + 1).trim();
      } else {
        targetFileNum = Math.floor(this.evalNum(body.slice(1)));
        body = '';
      }
    }

    const targetHandle = targetFileNum !== null ? this.openFiles.get(targetFileNum) : undefined;
    const isScreenTarget = targetFileNum === null || targetHandle?.device === 'CRT';

    if (isScreenTarget && this.scrolledThisStep) {
      this.yieldBeforeCurrentStmt = true;
      this.yieldCooldownFrames = this.cpuMode > 0 ? 0 : 1;
      return;
    }

    const scrollBefore = isScreenTarget ? this.display.scrollCount : 0;
    const markScrollIfNeeded = (): void => {
      if (isScreenTarget && this.display.scrollCount > scrollBefore) {
        this.scrolledThisStep = true;
        this.visualChangedThisStep = true;
      }
    };

    if (!body) {
      this.emitPrintOutput('', true, targetFileNum);
      markScrollIfNeeded();
      return;
    }

    // Handle MSX BASIC PRINT [#n,] USING <format>; <expr1>[;|,<expr2>...][;|,]
    if (
      /^USING/i.test(body) &&
      (!/[A-Za-z0-9$]/.test(body[5] ?? '') || this.findTopLevelChar(body.slice(5), ';') >= 0)
    ) {
      this.execPrintUsing(body.slice(5).trim(), targetFileNum);
      markScrollIfNeeded();
      return;
    }

    let i = 0;
    let output = '';
    let trailingSep = false;
    let buf = '';
    let inStr = false;
    let depth = 0;

    const flushBuf = (): void => {
      const expr = buf.trim();
      buf = '';
      if (!expr) return;
      this.evalExpr(expr, (val) => {
        const str = typeof val === 'number' ? this.formatPrintNumber(val) : val;
        if (isScreenTarget) {
          this.display.print(str, false);
          if (targetFileNum !== null) {
            this.visualChangedThisStep = true;
          }
        } else {
          output += str;
        }
      });
    };

    const nextNonSpace = (from: number): string => {
      let k = from;
      while (k < body.length && (body[k] === ' ' || body[k] === '\t')) k++;
      return body[k] ?? '';
    };

    while (i < body.length) {
      const ch = body[i];
      if (ch === '"') {
        if (!inStr) {
          const trimmedBuf = buf.trimEnd();
          if (depth === 0 && trimmedBuf.length > 0) {
            const lastCh = trimmedBuf[trimmedBuf.length - 1];
            const endsWithVal =
              lastCh === '"' ||
              lastCh === ')' ||
              lastCh === ']' ||
              /[A-Za-z0-9$]/.test(lastCh);
            const endsWithOpWord = /(?:^|[^A-Za-z0-9$])(AND|OR|XOR|MOD|NOT)$/i.test(trimmedBuf);
            if (endsWithVal && !endsWithOpWord) {
              flushBuf();
            }
          }
          inStr = true;
          buf += ch;
          i++;
          continue;
        } else {
          inStr = false;
          buf += ch;
          i++;
          if (depth === 0) {
            const nxt = nextNonSpace(i);
            if (nxt && !';,+-*/\\¥^=<>&'.includes(nxt) && nxt !== ')' && nxt !== ']') {
              const ahead = body.slice(i).trimStart().toUpperCase();
              if (!/^(AND|OR|MOD|XOR)(?![A-Z0-9$])/.test(ahead)) {
                flushBuf();
              }
            }
          }
          continue;
        }
      }
      if (!inStr) {
        if (ch === '(' || ch === '[') depth++;
        else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
        else if (depth === 0 && (ch === ';' || ch === ',')) {
          flushBuf();
          if (ch === ',') {
            if (isScreenTarget) {
              this.display.tabNextZone();
            } else {
              const spaces = 14 - (output.length % 14);
              output += ' '.repeat(spaces);
            }
          }
          trailingSep = body.slice(i + 1).trim().length === 0;
          i++;
          continue;
        }
      }
      buf += ch;
      i++;
    }

    if (buf.trim().length > 0) {
      flushBuf();
      trailingSep = false;
    }

    if (isScreenTarget) {
      if (!trailingSep) {
        this.display.endPrintLine();
      }
      if (targetFileNum !== null) {
        this.visualChangedThisStep = true;
      }
      markScrollIfNeeded();
    } else {
      this.emitPrintOutput(output, !trailingSep, targetFileNum);
    }
  }

  private emitPrintOutput(output: string, newline: boolean, targetFileNum: number | null): void {
    if (targetFileNum !== null) {
      const h = this.openFiles.get(targetFileNum);
      if (!h) return;
      if (h.device === 'GRP') {
        this.display.printGraphic(output, newline);
        this.visualChangedThisStep = true;
        return;
      }
      if (h.device === 'CRT') {
        this.display.print(output, newline);
        this.visualChangedThisStep = true;
        return;
      }
      h.lines.push(output);
      this.virtualFiles.set(h.filename, h.lines.join('\n'));
      return;
    }

    this.display.print(output, newline);
  }

  private execPrintUsing(rest: string, targetFileNum: number | null): void {
    // Split top-level items by ';' or ',' (respecting strings and parens/brackets)
    const items: string[] = [];
    let cur = '';
    let inStr = false;
    let depth = 0;
    let trailingSep = false;

    for (let i = 0; i < rest.length; i++) {
      const ch = rest[i];
      if (ch === '"') {
        inStr = !inStr;
        cur += ch;
        continue;
      }
      if (!inStr) {
        if (ch === '(' || ch === '[') {
          depth++;
          cur += ch;
          continue;
        }
        if (ch === ')' || ch === ']') {
          depth = Math.max(0, depth - 1);
          cur += ch;
          continue;
        }
        if (depth === 0 && (ch === ';' || ch === ',')) {
          items.push(cur.trim());
          cur = '';
          trailingSep = rest.slice(i + 1).trim().length === 0;
          continue;
        }
      }
      cur += ch;
    }

    if (cur.trim().length > 0) {
      items.push(cur.trim());
      trailingSep = false;
    }

    if (items.length === 0 || !items[0]) {
      throw new BasicRuntimeError(
        'Syntax error',
        'PRINT USING には書式文字列が必要です (例: PRINT USING "###"; A)'
      );
    }

    const formatStr = String(this.evalExpr(items[0]));
    const values: BasicVal[] = [];
    for (let idx = 1; idx < items.length; idx++) {
      if (items[idx].length > 0) {
        values.push(this.evalExpr(items[idx]));
      }
    }

    const output = this.formatPrintUsing(formatStr, values);
    this.emitPrintOutput(output, !trailingSep, targetFileNum);
  }

  private formatPrintUsing(formatStr: string, values: BasicVal[]): string {
    if (!formatStr) return '';

    let out = '';
    let valIdx = 0;
    const totalVals = values.length;

    const tryParseNumericField = (
      src: string,
      start: number
    ): {
      end: number;
      intTotalWidth: number;
      hasDot: boolean;
      decCount: number;
      useCommas: boolean;
      fillChar: ' ' | '*';
      floatingDollar: boolean;
      leadingPlus: boolean;
      trailingSign: '+' | '-' | null;
      hasExp: boolean;
    } | null => {
      let p = start;
      let leadingPlus = false;
      let fillChar: ' ' | '*' = ' ';
      let floatingDollar = false;
      let intTotalWidth = 0;
      let hasDigitsOrPrefix = false;

      if (src[p] === '+') {
        leadingPlus = true;
        intTotalWidth += 1;
        p++;
      }

      if (src.startsWith('**$', p)) {
        fillChar = '*';
        floatingDollar = true;
        intTotalWidth += 3;
        hasDigitsOrPrefix = true;
        p += 3;
      } else if (src.startsWith('**', p)) {
        fillChar = '*';
        intTotalWidth += 2;
        hasDigitsOrPrefix = true;
        p += 2;
      } else if (src.startsWith('$$', p)) {
        floatingDollar = true;
        intTotalWidth += 2;
        hasDigitsOrPrefix = true;
        p += 2;
      }

      let useCommas = false;
      let hashCount = 0;
      while (p < src.length && (src[p] === '#' || src[p] === ',')) {
        if (src[p] === ',') {
          // A comma is only part of a numeric field if preceded by '#' or prefix (**, $$, **$)
          if (hashCount === 0 && !hasDigitsOrPrefix) break;
          useCommas = true;
        } else {
          hashCount++;
        }
        intTotalWidth += 1;
        hasDigitsOrPrefix = true;
        p++;
      }

      let hasDot = false;
      let decCount = 0;
      if (p < src.length && src[p] === '.') {
        let q = p + 1;
        while (q < src.length && src[q] === '#') {
          q++;
        }
        const trailingHashes = q - (p + 1);
        if (hasDigitsOrPrefix || trailingHashes > 0) {
          hasDot = true;
          decCount = trailingHashes;
          p = q;
        }
      }

      if (!hasDigitsOrPrefix && !(hasDot && decCount > 0)) {
        return null;
      }

      let hasExp = false;
      if (src.startsWith('^^^^', p)) {
        hasExp = true;
        p += 4;
      }

      let trailingSign: '+' | '-' | null = null;
      if (!leadingPlus && p < src.length && (src[p] === '+' || src[p] === '-')) {
        trailingSign = src[p] as '+' | '-';
        p++;
      }

      return {
        end: p,
        intTotalWidth,
        hasDot,
        decCount,
        useCommas,
        fillChar,
        floatingDollar,
        leadingPlus,
        trailingSign,
        hasExp,
      };
    };

    let passes = 0;
    const maxPasses = Math.max(1, totalVals + 1);

    do {
      const startValIdx = valIdx;
      let i = 0;

      while (i < formatStr.length) {
        const ch = formatStr[i];

        // 1. String specifier: '!' (first char only)
        if (ch === '!') {
          if (valIdx >= totalVals) return out;
          const s = String(values[valIdx++]);
          out += s.length > 0 ? s[0] : ' ';
          i++;
          continue;
        }

        // 2. String specifier: '@' (MSX BASIC full string)
        if (ch === '@') {
          if (valIdx >= totalVals) return out;
          out += String(values[valIdx++]);
          i++;
          continue;
        }

        // 3. String specifier: '&   &' (MSX BASIC fixed-width = 2 + space count)
        if (ch === '&') {
          let j = i + 1;
          while (j < formatStr.length && formatStr[j] === ' ') j++;
          if (j < formatStr.length && formatStr[j] === '&') {
            if (valIdx >= totalVals) return out;
            const width = j - i + 1;
            const s = String(values[valIdx++]);
            out += s.length >= width ? s.slice(0, width) : s.padEnd(width, ' ');
            i = j + 1;
            continue;
          }
        }

        // 5. String specifier: \   \ or ¥   ¥ (GW-BASIC fixed width = 2 + space count)
        if (ch === '\\' || ch === '¥') {
          let j = i + 1;
          while (j < formatStr.length && formatStr[j] === ' ') j++;
          if (j < formatStr.length && (formatStr[j] === '\\' || formatStr[j] === '¥')) {
            if (valIdx >= totalVals) return out;
            const width = j - i + 1;
            const s = String(values[valIdx++]);
            out += s.length >= width ? s.slice(0, width) : s.padEnd(width, ' ');
            i = j + 1;
            continue;
          }
        }

        // 5. Numeric specifier: #, +, **, $$, **$, .##
        if (ch === '#' || ch === '+' || ch === '*' || ch === '$' || ch === '.') {
          const field = tryParseNumericField(formatStr, i);
          if (field) {
            if (valIdx >= totalVals) return out;
            const rawVal = values[valIdx++];
            const num =
              typeof rawVal === 'number' ? rawVal : this.parseBasicNumber(String(rawVal));
            out += this.formatUsingNumber(num, field);
            i = field.end;
            continue;
          }
        }

        // Literal character
        out += ch;
        i++;
      }

      passes++;
      // If a full pass consumed no values (format string had no fields), stop to avoid looping
      if (valIdx === startValIdx || passes >= maxPasses) {
        break;
      }
    } while (valIdx < totalVals);

    return out;
  }

  private formatUsingNumber(
    rawNum: number,
    spec: {
      intTotalWidth: number;
      hasDot: boolean;
      decCount: number;
      useCommas: boolean;
      fillChar: ' ' | '*';
      floatingDollar: boolean;
      leadingPlus: boolean;
      trailingSign: '+' | '-' | null;
      hasExp: boolean;
    }
  ): string {
    const num = Number.isFinite(rawNum) ? (Object.is(rawNum, -0) ? 0 : rawNum) : 0;

    // Scientific notation (^^^^)
    if (spec.hasExp) {
      const signReserve = spec.trailingSign ? 0 : 1;
      const dollarReserve = spec.floatingDollar ? 1 : 0;
      const intDigits = Math.max(0, spec.intTotalWidth - signReserve - dollarReserve);
      const isNeg = num < 0;
      const absVal = Math.abs(num);

      let mantissa = 0;
      let exp = 0;
      if (absVal !== 0) {
        const log10 = Math.floor(Math.log10(absVal));
        const targetIntDigits = Math.max(1, intDigits);
        exp = log10 - (targetIntDigits - 1);
        mantissa = absVal / Math.pow(10, exp);
        // Handle rounding overflow (e.g. 9.999 -> 10.00)
        const roundedCheck = Number(mantissa.toFixed(spec.decCount));
        if (roundedCheck >= Math.pow(10, targetIntDigits)) {
          mantissa /= 10;
          exp += 1;
        }
      }

      const fixed = mantissa.toFixed(spec.decCount);
      const [intPartRaw, decPart = ''] = fixed.split('.');
      let signStr = '';
      if (spec.leadingPlus) {
        signStr = isNeg ? '-' : '+';
      } else if (!spec.trailingSign) {
        signStr = isNeg ? '-' : '';
      }
      const dollarStr = spec.floatingDollar ? '$' : '';
      const prefix = signStr + dollarStr + intPartRaw;
      const paddedInt =
        prefix.length < spec.intTotalWidth
          ? spec.fillChar.repeat(spec.intTotalWidth - prefix.length) + prefix
          : prefix;
      const decStr = spec.hasDot ? '.' + decPart : '';
      const expSign = exp >= 0 ? '+' : '-';
      const expStr = `E${expSign}${String(Math.abs(exp)).padStart(2, '0')}`;
      let trailStr = '';
      if (spec.trailingSign === '+') trailStr = isNeg ? '-' : '+';
      else if (spec.trailingSign === '-') trailStr = isNeg ? '-' : ' ';
      return paddedInt + decStr + expStr + trailStr;
    }

    // Standard fixed-point numeric formatting
    const absFixed = Math.abs(num).toFixed(spec.decCount);
    const isNeg = num < 0 && parseFloat(absFixed) !== 0;
    const dotIdx = absFixed.indexOf('.');
    let intDigits = dotIdx >= 0 ? absFixed.slice(0, dotIdx) : absFixed;
    const decDigits = dotIdx >= 0 ? absFixed.slice(dotIdx + 1) : '';

    // For ".##" (intTotalWidth === 0), suppress leading "0" when |num| < 1
    if (spec.intTotalWidth === 0 && intDigits === '0' && spec.hasDot) {
      intDigits = '';
    }

    if (spec.useCommas && intDigits.length > 3) {
      intDigits = intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    }

    let signPrefix = '';
    if (spec.leadingPlus) {
      signPrefix = isNeg ? '-' : '+';
    } else if (!spec.trailingSign && isNeg) {
      signPrefix = '-';
    }

    const dollarPrefix = spec.floatingDollar ? '$' : '';
    const combinedInt = signPrefix + dollarPrefix + intDigits;

    let formattedInt: string;
    let overflow = false;
    if (combinedInt.length > spec.intTotalWidth) {
      overflow = true;
      formattedInt = '%' + combinedInt;
    } else {
      formattedInt =
        spec.fillChar.repeat(spec.intTotalWidth - combinedInt.length) + combinedInt;
    }

    const decStr = spec.hasDot ? '.' + decDigits : '';
    let trailStr = '';
    if (spec.trailingSign === '+') {
      trailStr = isNeg ? '-' : '+';
    } else if (spec.trailingSign === '-') {
      trailStr = isNeg ? '-' : ' ';
    }

    // If overflow happened and there's a trailing sign, still append it
    return overflow ? formattedInt + decStr + trailStr : formattedInt + decStr + trailStr;
  }

  private assignTarget(lhs: string, rawValue: BasicVal): void {
    const arrMatch = lhs.match(/^([A-Za-z][A-Za-z0-9$%!#]*)\s*[\[(](.+)[\])]$/);
    if (arrMatch) {
      const name = this.canonicalVarName(arrMatch[1]);
      const indices = this.splitTopLevelArgs(arrMatch[2]).map((s) => Math.floor(this.evalNum(s)));
      const value = this.coerceForVar(name, rawValue);
      this.setArrayElement(name, indices, value);
      return;
    }

    const rawVarName = lhs.toUpperCase();
    if (!/^[A-Z][A-Z0-9$%!#]*$/.test(rawVarName)) {
      throw new BasicRuntimeError('Syntax error', `変数名「${lhs}」が正しくありません`);
    }
    const varName = this.canonicalVarName(rawVarName);
    this.setVarValue(varName, this.coerceForVar(varName, rawValue));
  }

  private isAssignmentExpr(str: string): boolean {
    const m = str.match(/^([A-Za-z][A-Za-z0-9$%!#]*)\s*(.*)$/);
    if (!m) return false;
    const afterName = m[2];
    if (afterName.startsWith('=')) return true;
    if (afterName.startsWith('(') || afterName.startsWith('[')) {
      const openCh = afterName[0];
      const closeCh = openCh === '(' ? ')' : ']';
      let depth = 0;
      let inStr = false;
      for (let i = 0; i < afterName.length; i++) {
        const ch = afterName[i];
        if (ch === '"') inStr = !inStr;
        else if (!inStr) {
          if (ch === openCh) depth++;
          else if (ch === closeCh) {
            depth--;
            if (depth === 0) {
              return afterName.slice(i + 1).trimStart().startsWith('=');
            }
          }
        }
      }
    }
    return false;
  }

  private execAssign(expr: string): void {
    const eqIdx = this.findTopLevelChar(expr, '=');
    if (eqIdx < 0) {
      throw new BasicRuntimeError('Syntax error', '代入には「=」が必要です');
    }
    const lhs = expr.slice(0, eqIdx).trim();
    const rhs = expr.slice(eqIdx + 1).trim();
    const rawValue = this.evalExpr(rhs);
    this.assignTarget(lhs, rawValue);
  }

  private execDim(rest: string): void {
    const items = this.splitTopLevelArgs(rest);
    for (const item of items) {
      const m = item.trim().match(/^([A-Za-z][A-Za-z0-9$%!#]*)\s*[\[(](.+)[\])]$/);
      if (!m) continue;
      const name = this.canonicalVarName(m[1]);
      const dimExprs = this.splitTopLevelArgs(m[2]);
      const dims = dimExprs.map((e) => Math.max(1, Math.floor(this.evalNum(e)) + 1 - this.optionBase));
      const total = Math.min(200000, dims.reduce((a, b) => a * b, 1));
      const defVal = this.isStringVarName(name) ? '' : 0;
      this.arrays.set(name, { dims, data: new Array(total).fill(defVal) });
    }
  }

  private readSequentialInputField(h: VirtualFileHandle, isString: boolean): string {
    let col = h.colIdx ?? 0;

    if (isString) {
      while (h.readIdx < h.lines.length) {
        const line = h.lines[h.readIdx];
        while (col < line.length && (line[col] === ' ' || line[col] === '\t')) {
          col++;
        }
        if (col >= line.length) {
          // Empty line or trailing whitespace after previous delimiter
          h.readIdx++;
          col = 0;
          h.colIdx = 0;
          return '';
        }
        if (line[col] === '"') {
          col++;
          let out = '';
          while (col < line.length) {
            if (line[col] === '"') {
              if (col + 1 < line.length && line[col + 1] === '"') {
                out += '"';
                col += 2;
              } else {
                col++;
                break;
              }
            } else {
              out += line[col++];
            }
          }
          while (col < line.length && (line[col] === ' ' || line[col] === '\t')) {
            col++;
          }
          if (col < line.length && line[col] === ',') {
            col++;
          }
          while (col < line.length && (line[col] === ' ' || line[col] === '\t')) {
            col++;
          }
          if (col >= line.length) {
            h.readIdx++;
            h.colIdx = 0;
          } else {
            h.colIdx = col;
          }
          return out;
        }
        // Unquoted string: read until comma or EOL, trim trailing spaces
        let end = col;
        while (end < line.length && line[end] !== ',') {
          end++;
        }
        const out = line.slice(col, end).trimEnd();
        col = end;
        if (col < line.length && line[col] === ',') {
          col++;
          while (col < line.length && (line[col] === ' ' || line[col] === '\t')) {
            col++;
          }
          if (col >= line.length) {
            h.readIdx++;
            h.colIdx = 0;
          } else {
            h.colIdx = col;
          }
        } else {
          h.readIdx++;
          h.colIdx = 0;
        }
        return out;
      }
      return '';
    }

    // Numeric field: skip leading spaces, tabs, and blank lines per MSX-BASIC INPUT #n
    while (h.readIdx < h.lines.length) {
      const line = h.lines[h.readIdx];
      while (col < line.length && (line[col] === ' ' || line[col] === '\t')) {
        col++;
      }
      if (col >= line.length) {
        h.readIdx++;
        col = 0;
        continue;
      }
      if (line[col] === ',') {
        col++;
        while (col < line.length && (line[col] === ' ' || line[col] === '\t')) {
          col++;
        }
        if (col >= line.length) {
          h.readIdx++;
          h.colIdx = 0;
        } else {
          h.colIdx = col;
        }
        return '';
      }
      let end = col;
      while (
        end < line.length &&
        line[end] !== ',' &&
        line[end] !== ' ' &&
        line[end] !== '\t'
      ) {
        end++;
      }
      const out = line.slice(col, end);
      col = end;
      while (col < line.length && (line[col] === ' ' || line[col] === '\t')) {
        col++;
      }
      if (col < line.length && line[col] === ',') {
        col++;
        while (col < line.length && (line[col] === ' ' || line[col] === '\t')) {
          col++;
        }
      }
      if (col >= line.length) {
        h.readIdx++;
        h.colIdx = 0;
      } else {
        h.colIdx = col;
      }
      return out;
    }
    h.colIdx = 0;
    return '';
  }

  private execLineInput(rest: string): boolean {
    const trimmed = rest.trim();
    // LINE INPUT #n, var$
    if (trimmed.startsWith('#')) {
      const commaIdx = this.findTopLevelChar(trimmed, ',');
      if (commaIdx >= 0) {
        const fn = Math.floor(this.evalNum(trimmed.slice(1, commaIdx)));
        const varName = trimmed.slice(commaIdx + 1).trim().toUpperCase();
        const h = this.openFiles.get(fn);
        let line = '';
        if (h && h.readIdx < h.lines.length) {
          const col = h.colIdx ?? 0;
          line = col > 0 ? h.lines[h.readIdx++].slice(col) : h.lines[h.readIdx++];
          h.colIdx = 0;
        }
        this.assignTarget(varName, line);
      }
      return false;
    }
    return this.execInput(trimmed, true);
  }

  private execInput(rest: string, isLineInput = false): boolean {
    const trimmed = rest.trim();

    // INPUT #n, var1 [, var2 ...] (virtual file input)
    if (trimmed.startsWith('#')) {
      const commaIdx = this.findTopLevelChar(trimmed, ',');
      if (commaIdx >= 0) {
        const fn = Math.floor(this.evalNum(trimmed.slice(1, commaIdx)));
        const varList = this.splitTopLevelArgs(trimmed.slice(commaIdx + 1));
        const h = this.openFiles.get(fn);
        for (let i = 0; i < varList.length; i++) {
          const target = varList[i].trim();
          if (!target) continue;
          const targetBase =
            target.match(/^([A-Za-z][A-Za-z0-9$%!#]*)/)?.[1]?.toUpperCase() ??
            target.toUpperCase();
          const isStr = this.isStringVarName(targetBase);
          const v = h ? this.readSequentialInputField(h, isStr) : '';
          this.assignTarget(target, isStr ? v : this.parseBasicNumber(v));
        }
      }
      return false;
    }

    let prompt = isLineInput ? '' : '? ';
    let varPart = trimmed;

    if (varPart.startsWith('"')) {
      const endQuote = varPart.indexOf('"', 1);
      if (endQuote > 0) {
        const rawPrompt = varPart.slice(1, endQuote);
        varPart = varPart.slice(endQuote + 1).trim();
        let suppressQuestion = isLineInput;
        if (varPart.startsWith(',')) {
          suppressQuestion = true;
          varPart = varPart.slice(1).trim();
        } else if (varPart.startsWith(';')) {
          varPart = varPart.slice(1).trim();
        }
        prompt = rawPrompt + (suppressQuestion ? '' : '? ');
      }
    }

    const targets = isLineInput
      ? [varPart.trim()].filter(Boolean)
      : this.splitTopLevelArgs(varPart)
          .map((t) => t.trim())
          .filter(Boolean);
    const isValidInputTarget = (t: string): boolean =>
      /^[A-Za-z][A-Za-z0-9$%!#]*$/.test(t) ||
      /^[A-Za-z][A-Za-z0-9$%!#]*\s*[\[(].+[\])]$/.test(t);
    if (targets.length === 0 || !targets.every(isValidInputTarget)) {
      throw new BasicRuntimeError('Syntax error', 'INPUT の変数名が正しくありません');
    }
    const varName = targets.join(', ').toUpperCase();

    this.display.print(prompt, false);
    this.display.render();
    this.pendingInput = { varName, targets, prompt: prompt || 'INPUT >', isLineInput };
    this.status = 'INPUT';
    const curLineNum = this.program[this.pcLine]?.lineNum ?? null;
    this.debugLog.info(
      'BASIC',
      `${isLineInput ? 'LINE INPUT' : 'INPUT'} 入力待ち (行 ${curLineNum ?? '?'}): ${varName}`,
      { detail: (this.program[this.pcLine]?.rawText ?? '').slice(0, 96) }
    );
    this.callbacks.onStatusChange('INPUT', curLineNum);
    this.callbacks.onInputRequest(prompt || 'INPUT >');
    return true;
  }

  private execFor(rest: string): void {
    const eqIdx = this.findTopLevelChar(rest, '=');
    if (eqIdx < 0) {
      throw new BasicRuntimeError('Syntax error', 'FOR 変数 = 初期値 の形式で書いてください');
    }

    const varName = this.canonicalVarName(rest.slice(0, eqIdx));
    const afterEq = rest.slice(eqIdx + 1);
    const toIdx = this.findTopLevelKeyword(afterEq, 'TO');
    if (toIdx < 0) {
      throw new BasicRuntimeError('Syntax error', 'FOR には TO が必要です');
    }
    const startPart = afterEq.slice(0, toIdx).trim();
    const afterTo = afterEq.slice(toIdx + 2).trim();
    const stepIdx = this.findTopLevelKeyword(afterTo, 'STEP');

    const endPart = stepIdx >= 0 ? afterTo.slice(0, stepIdx).trim() : afterTo;
    const stepPart = stepIdx >= 0 ? afterTo.slice(stepIdx + 4).trim() : '1';

    // In MSX BASIC, the loop variable is assigned the initial value BEFORE TO and STEP
    // are evaluated (e.g. `FOR I = VAL("&H"+Q)*8+BASE(7) TO I+7`).
    const startVal = this.evalNum(startPart);
    const coercedStart = this.coerceForVar(varName, startVal);
    this.setVarValue(varName, coercedStart);

    const endVal = this.evalNum(endPart);
    const stepVal = this.evalNum(stepPart);

    const next = this.getNextPc();

    const startNum = Number(coercedStart);
    const totalIters =
      stepVal !== 0 && ((stepVal > 0 && endVal >= startNum) || (stepVal < 0 && endVal <= startNum))
        ? Math.floor(Math.abs((endVal - startNum) / stepVal)) + 1
        : 1;

    this.forStack = this.forStack.filter((f) => f.varName !== varName);
    this.forStack.push({
      varName,
      endVal,
      stepVal,
      returnLineIdx: next.lineIdx,
      returnStmtIdx: next.stmtIdx,
      totalIters,
    });
  }

  private execNext(rest: string): boolean {
    const varList = rest.trim()
      ? rest.split(',').map((v) => {
          const t = v.trim();
          return t ? this.canonicalVarName(t) : '';
        })
      : [''];

    for (const targetVar of varList) {
      if (this.forStack.length === 0) {
        throw new BasicRuntimeError('NEXT without FOR', 'FOR のない NEXT です', 1);
      }
      let idx = this.forStack.length - 1;
      if (targetVar) {
        while (idx >= 0 && this.forStack[idx].varName !== targetVar) {
          idx--;
        }
        if (idx < 0) {
          throw new BasicRuntimeError(
            'NEXT without FOR',
            `変数 ${targetVar} の FOR が見つかりません`,
            1
          );
        }
        this.forStack.length = idx + 1;
      }

      const frame = this.forStack[this.forStack.length - 1];
      const current = Number(this.vars.get(frame.varName) ?? 0);
      const nextVal = current + frame.stepVal;
      this.setVarValue(frame.varName, this.coerceForVar(frame.varName, nextVal));

      const done = frame.stepVal >= 0 ? nextVal > frame.endVal : nextVal < frame.endVal;
      if (!done) {
        this.pcLine = frame.returnLineIdx;
        this.pcStmt = frame.returnStmtIdx;
        return true;
      }

      this.forStack.pop();
    }

    return false;
  }

  private execWhile(cond: string): boolean {
    const condVal = this.evalExpr(cond);
    const isTrue = typeof condVal === 'number' ? condVal !== 0 : condVal.length > 0;
    const top = this.whileStack[this.whileStack.length - 1];
    const isSameTop =
      top !== undefined && top.lineIdx === this.pcLine && top.stmtIdx === this.pcStmt;

    if (isTrue) {
      if (!isSameTop) {
        this.whileStack.push({ lineIdx: this.pcLine, stmtIdx: this.pcStmt });
      }
      return false;
    }

    if (isSameTop) {
      this.whileStack.pop();
    }

    // Condition is false: jump past the matching WEND (respecting nested WHILE/WEND)
    let depth = 0;
    for (let li = this.pcLine; li < this.program.length; li++) {
      const stmts = this.program[li].stmts;
      const startSi = li === this.pcLine ? this.pcStmt + 1 : 0;
      for (let si = startSi; si < stmts.length; si++) {
        const st = stmts[si];
        if (st.kind !== 'stmt') continue;
        const m = this.matchStatementKeyword(st.text.trim());
        if (!m) continue;
        if (m.kw === 'WHILE') {
          depth++;
        } else if (m.kw === 'WEND') {
          if (depth === 0) {
            this.pcLine = li;
            this.pcStmt = si;
            this.advancePc();
            return true;
          }
          depth--;
        }
      }
    }
    return false;
  }

  private execWend(): boolean {
    if (this.whileStack.length === 0) {
      return false;
    }
    const frame = this.whileStack[this.whileStack.length - 1];
    this.pcLine = frame.lineIdx;
    this.pcStmt = frame.stmtIdx;
    return true;
  }

  private execOn(rest: string): boolean {
    // ON ERROR GOTO line (including space-omitted ONERRORGOTO...)
    if (/^ERROR\s*GOTO(?=(?:[^A-Z$]|$))/i.test(rest)) {
      const afterErr = rest.slice(5).trim();
      const gotoIdx = this.findTopLevelKeyword(afterErr, 'GOTO');
      if (gotoIdx >= 0) {
        const target = Math.floor(this.evalNum(afterErr.slice(gotoIdx + 4).trim()));
        this.onErrorLine = target > 0 ? target : 0;
        if (target === 0) this.inErrorHandler = false;
      }
      return false;
    }

    // ON INTERVAL=n GOSUB line
    if (/^INTERVAL\s*=/i.test(rest)) {
      const afterInterval = rest.slice(8).trim();
      const gosubIdx = this.findTopLevelKeyword(afterInterval, 'GOSUB');
      if (gosubIdx < 0) {
        throw new BasicRuntimeError('Syntax error', 'ON INTERVAL には GOSUB が必要です');
      }
      const eqPart = afterInterval.slice(0, gosubIdx).trim();
      const periodStr = eqPart.startsWith('=') ? eqPart.slice(1).trim() : eqPart;
      const targetStr = afterInterval.slice(gosubIdx + 5).trim();
      this.intervalPeriod = Math.max(1, Math.floor(this.evalNum(periodStr)));
      const target = Math.floor(this.evalNum(targetStr));
      this.intervalTargetLine = target > 0 ? target : null;
      this.intervalAccumulator = 0;
      return false;
    }

    // ON SPRITE GOSUB line (including space-omitted ONSPRITEGOSUB1020)
    if (/^SPRITE\s*GOSUB(?=(?:[^A-Z$]|$))/i.test(rest)) {
      const afterSprite = rest.slice(6).trim();
      const gosubIdx = this.findTopLevelKeyword(afterSprite, 'GOSUB');
      if (gosubIdx >= 0) {
        const target = Math.floor(this.evalNum(afterSprite.slice(gosubIdx + 5).trim()));
        this.spriteInterruptLine = target > 0 ? target : null;
        if (target <= 0) {
          this.spriteInterruptPending = false;
        }
      }
      return false;
    }

    // ON STRIG GOSUB line0, line1, ... (including space-omitted ONSTRIGGOSUB..., but NOT ON STRIG(n)+... GOTO/GOSUB)
    if (/^STRIG\s*GOSUB(?=(?:[^A-Z$]|$))/i.test(rest)) {
      const afterStrig = rest.slice(5).trim();
      const gosubIdx = this.findTopLevelKeyword(afterStrig, 'GOSUB');
      if (gosubIdx >= 0) {
        const list = afterStrig.slice(gosubIdx + 5).split(',');
        list.forEach((item, idx) => {
          const trimmedItem = item.trim();
          const n = parseInt(trimmedItem, 10);
          if (Number.isFinite(n) && n > 0) {
            this.strigInterruptLines.set(idx, n);
          } else if (trimmedItem === '0') {
            this.strigInterruptLines.delete(idx);
          }
        });
      }
      return false;
    }

    // ON KEY GOSUB line1, line2, ... (including space-omitted ONKEYGOSUB...)
    if (/^KEY\s*GOSUB(?=(?:[^A-Z$]|$))/i.test(rest)) {
      const afterKey = rest.slice(3).trim();
      const gosubIdx = this.findTopLevelKeyword(afterKey, 'GOSUB');
      if (gosubIdx >= 0) {
        const list = afterKey.slice(gosubIdx + 5).split(',');
        list.forEach((item, idx) => {
          const trimmedItem = item.trim();
          const n = parseInt(trimmedItem, 10);
          if (Number.isFinite(n) && n > 0) {
            this.keyInterruptLines.set(idx + 1, n);
          } else if (trimmedItem === '0') {
            this.keyInterruptLines.delete(idx + 1);
          }
        });
      }
      return false;
    }

    // ON STOP GOSUB line (including space-omitted ONSTOPGOSUB...)
    if (/^STOP\s*GOSUB(?=(?:[^A-Z$]|$))/i.test(rest)) {
      const afterStop = rest.slice(4).trim();
      const gosubIdx = this.findTopLevelKeyword(afterStop, 'GOSUB');
      if (gosubIdx >= 0) {
        const target = Math.floor(this.evalNum(afterStop.slice(gosubIdx + 5).trim()));
        this.stopInterruptLine = target > 0 ? target : null;
        if (target <= 0) {
          this.stopInterruptPending = false;
        }
      }
      return false;
    }

    // ON COM GOSUB (RS-232C interrupt, not active in web sandbox)
    if (/^COM\s*GOSUB(?=(?:[^A-Z$]|$))/i.test(rest)) {
      return false;
    }

    const gotoIdx = this.findTopLevelKeyword(rest, 'GOTO');
    const gosubIdx = this.findTopLevelKeyword(rest, 'GOSUB');
    const isGosub = gosubIdx >= 0 && (gotoIdx < 0 || gosubIdx < gotoIdx);
    const kwIdx = isGosub ? gosubIdx : gotoIdx;
    if (kwIdx < 0) {
      throw new BasicRuntimeError('Syntax error', 'ON には GOTO または GOSUB が必要です');
    }
    const exprStr = rest.slice(0, kwIdx).trim();
    const listStr = rest.slice(kwIdx + (isGosub ? 5 : 4)).trim();
    const rawIdx = this.evalNum(exprStr);
    const index = Math.trunc(rawIdx + (rawIdx >= 0 ? 0.5 : -0.5));
    const targets = listStr.split(',').map((s) => parseInt(s.trim(), 10));
    if (index >= 1 && index <= targets.length && Number.isFinite(targets[index - 1])) {
      const targetLine = targets[index - 1];
      // Treat 0 as a no-op placeholder when line 0 does not exist in the program
      if (targetLine === 0 && !this.lineIndexMap.has(0)) {
        return false;
      }
      if (isGosub) {
        if (!this.lineIndexMap.has(targetLine)) {
          this.jumpToLine(targetLine);
        }
        const next = this.getNextPc();
        this.gosubStack.push({ returnLineIdx: next.lineIdx, returnStmtIdx: next.stmtIdx });
      }
      this.jumpToLine(targetLine);
      return true;
    }
    return false;
  }

  private extractParenGroup(str: string): { inside: string; rest: string } | null {
    const trimmed = str.trim();
    if (!trimmed.startsWith('(')) return null;
    let depth = 0;
    let inStr = false;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (ch === '"') {
        inStr = !inStr;
      } else if (!inStr) {
        if (ch === '(') depth++;
        else if (ch === ')') {
          depth--;
          if (depth === 0) {
            return {
              inside: trimmed.slice(1, i),
              rest: trimmed.slice(i + 1).trim(),
            };
          }
        }
      }
    }
    return null;
  }

  private parseStepCoord(
    str: string,
    baseX = this.display.lastGfxX,
    baseY = this.display.lastGfxY
  ): { x: number; y: number; rest: string } | null {
    let s = str.trim();
    let isStep = false;
    if (/^STEP(?![A-Z0-9$])/i.test(s)) {
      isStep = true;
      s = s.slice(4).trim();
    }
    const g = this.extractParenGroup(s);
    if (!g) return null;
    const coords = this.splitTopLevelArgs(g.inside);
    if (coords.length < 2) return null;
    let x = this.evalNum(coords[0]);
    let y = this.evalNum(coords[1]);
    if (isStep) {
      x += baseX;
      y += baseY;
    }
    return { x, y, rest: g.rest };
  }

  private parseLogicalOp(raw?: string): LogicalOp {
    const up = (raw ?? '').trim().toUpperCase();
    if (up === 'IMP') return 'PSET';
    if (up === 'TIMP') return 'TPSET';
    if (up === 'NOT') return 'PRESET';
    if (up === 'TNOT') return 'TPRESET';
    const valid: LogicalOp[] = [
      'PSET', 'PRESET', 'AND', 'OR', 'XOR',
      'TPSET', 'TPRESET', 'TAND', 'TOR', 'TXOR',
    ];
    return valid.includes(up as LogicalOp) ? (up as LogicalOp) : 'PSET';
  }

  private execPset(rest: string, isPreset: boolean): void {
    const pt = this.parseStepCoord(rest);
    if (!pt) {
      throw new BasicRuntimeError('Syntax error', 'PSET (X, Y), 色 の形式で書いてください');
    }
    const extras = pt.rest.startsWith(',') ? this.splitTopLevelArgs(pt.rest.slice(1)) : [];
    const c = extras[0]?.trim() ? this.evalNum(extras[0]) : undefined;
    const op = this.parseLogicalOp(extras[1]);
    if (isPreset) {
      this.display.preset(pt.x, pt.y, c, op);
    } else {
      this.display.pset(pt.x, pt.y, c, op);
    }
  }

  private execLineGfx(rest: string): void {
    const trimmed = rest.trim();
    let x1 = this.display.lastGfxX;
    let y1 = this.display.lastGfxY;
    let afterDash: string;

    if (trimmed.startsWith('-')) {
      afterDash = trimmed.slice(1).trim();
    } else {
      const p1 = this.parseStepCoord(trimmed);
      if (!p1 || !p1.rest.startsWith('-')) {
        throw new BasicRuntimeError(
          'Syntax error',
          'LINE (X1,Y1)-(X2,Y2), 色 [, B|BF [, 論理演算]] の形式で書いてください'
        );
      }
      x1 = p1.x;
      y1 = p1.y;
      afterDash = p1.rest.slice(1).trim();
    }

    const p2 = this.parseStepCoord(afterDash, x1, y1);
    if (!p2) {
      throw new BasicRuntimeError(
        'Syntax error',
        'LINE (X1,Y1)-(X2,Y2), 色 [, B|BF] の形式で書いてください'
      );
    }

    let color: number | undefined;
    let boxMode: 'B' | 'BF' | undefined;
    let logOp: LogicalOp = 'PSET';

    if (p2.rest.startsWith(',')) {
      const extras = this.splitTopLevelArgs(p2.rest.slice(1));
      if (extras[0]?.trim()) color = this.evalNum(extras[0]);
      if (extras[1]?.trim()) {
        const flag = extras[1].trim().toUpperCase();
        if (flag === 'B' || flag === 'BF') {
          boxMode = flag;
        } else {
          logOp = this.parseLogicalOp(flag);
        }
      }
      if (extras[2]?.trim()) {
        logOp = this.parseLogicalOp(extras[2]);
      }
    }

    this.display.drawLine(x1, y1, p2.x, p2.y, color, boxMode, logOp);
  }

  private execCircle(rest: string): void {
    const pt = this.parseStepCoord(rest);
    if (!pt || !pt.rest.startsWith(',')) {
      throw new BasicRuntimeError('Syntax error', 'CIRCLE (X, Y), 半径, 色 の形式で書いてください');
    }
    const extras = this.splitTopLevelArgs(pt.rest.slice(1));
    if (extras.length < 1) {
      throw new BasicRuntimeError('Syntax error', 'CIRCLE の引数が足りません');
    }
    const r = this.evalNum(extras[0]);
    const c = extras[1]?.trim() ? this.evalNum(extras[1]) : undefined;
    const startAngle = extras[2]?.trim() ? this.evalNum(extras[2]) : undefined;
    const endAngle = extras[3]?.trim() ? this.evalNum(extras[3]) : undefined;
    const aspect = extras[4]?.trim() ? this.evalNum(extras[4]) : undefined;
    this.display.drawCircle(pt.x, pt.y, r, c, startAngle, endAngle, aspect);
  }

  private execPaint(rest: string): void {
    const pt = this.parseStepCoord(rest);
    if (!pt) {
      throw new BasicRuntimeError('Syntax error', 'PAINT (X, Y), 塗り色, 境界色 の形式で書いてください');
    }
    const extras = pt.rest.startsWith(',') ? this.splitTopLevelArgs(pt.rest.slice(1)) : [];
    const fill = extras[0]?.trim() ? this.evalNum(extras[0]) : undefined;
    const border = extras[1]?.trim() ? this.evalNum(extras[1]) : undefined;
    this.display.paint(pt.x, pt.y, fill, border);
  }

  private resolveCopyArrayKey(expr: string): string | null {
    const trimmed = expr.trim();
    if (!trimmed || trimmed.startsWith('"')) return null;
    const arrMatch = trimmed.match(/^([A-Za-z][A-Za-z0-9$%!#]*)(?:\s*[\[(](.+)[\])])?$/);
    if (!arrMatch) return null;
    const name = this.canonicalVarName(arrMatch[1]);
    if (this.isStringVarName(name)) return null;
    if (!arrMatch[2] && !this.arrays.has(name) && this.vars.has(name)) return null;
    let flat = 0;
    if (arrMatch[2]) {
      const indices = this.splitTopLevelArgs(arrMatch[2]).map((s) => Math.floor(this.evalNum(s)));
      const entry = this.arrays.get(name);
      flat = entry ? this.computeFlatIndex(entry.dims, indices) : (indices[0] ?? 0);
    }
    return `${name}@${flat}`;
  }

  private execCopy(rest: string): void {
    // MSX2:
    //   COPY (x1, y1)-(x2, y2)[, srcPage] TO (dx, dy)[, dstPage][, logicalOp]
    //   COPY "filename" TO (dx, dy)[, dstPage][, logicalOp]
    //   COPY (x1, y1)-(x2, y2)[, srcPage] TO "filename"
    //   COPY array[(idx)] TO (dx, dy)[, dstPage][, logicalOp]
    //   COPY (x1, y1)-(x2, y2)[, srcPage] TO array[(idx)]
    const toIdx = this.findTopLevelKeyword(rest, 'TO');
    if (toIdx < 0) return;
    const srcPart = rest.slice(0, toIdx).trim();
    const dstPart = rest.slice(toIdx + 2).trim();

    const isCoordExpr = (s: string): boolean => s.startsWith('(') || /^STEP\b/i.test(s);

    // 1. COPY "filename" | array TO (dx, dy)[, dstPage][, logicalOp]
    if (!isCoordExpr(srcPart)) {
      const dstPt = this.parseStepCoord(dstPart);
      if (!dstPt) return;

      let dstPage = this.display.activePage;
      let logOp: LogicalOp = 'PSET';
      if (dstPt.rest.startsWith(',')) {
        const extras = this.splitTopLevelArgs(dstPt.rest.slice(1));
        if (extras[0]?.trim()) dstPage = Math.floor(this.evalNum(extras[0]));
        if (extras[1]?.trim()) logOp = this.parseLogicalOp(extras[1]);
      }

      const arrKey = this.resolveCopyArrayKey(srcPart);
      if (arrKey) {
        const buf = this.copyArrayBuffers.get(arrKey);
        if (buf) {
          this.display.copyFromFileBytes(buf, dstPt.x, dstPt.y, dstPage, logOp);
        }
        return;
      }

      const rawFilename = String(this.evalExpr(srcPart));
      const diskFile = this.getDiskFile(rawFilename, ['.DAT', '.SC5', '.SC7', '.SC8', '.GRP', '.BIN']);
      if (!diskFile) {
        const displayName = normalizeBinFilename(rawFilename) || rawFilename;
        this.debugLog.error('DISK', `COPY "${displayName}" 失敗: 仮想ディスクにファイルが見つかりません`);
        if (this.onErrorLine > 0 && !this.inErrorHandler) {
          throw new BasicRuntimeError(
            `File not found (${displayName})`,
            `仮想ディスクに「${displayName}」が見つかりません`,
            53
          );
        }
        return;
      }

      const dims = this.display.copyFromFileBytes(diskFile.bytes, dstPt.x, dstPt.y, dstPage, logOp);
      if (dims) {
        this.debugLog.info(
          'DISK',
          `COPY "${diskFile.name}" -> (${dstPt.x},${dstPt.y}) P${dstPage} (${dims.width}x${dims.height}, ${diskFile.bytes.length}B)`
        );
      } else {
        this.debugLog.warn(
          'DISK',
          `COPY "${diskFile.name}" 形式不正 (${diskFile.bytes.length}B)`
        );
      }
      return;
    }

    const p1 = this.parseStepCoord(srcPart);
    if (!p1 || !p1.rest.startsWith('-')) return;
    const p2 = this.parseStepCoord(p1.rest.slice(1), p1.x, p1.y);
    if (!p2) return;

    let srcPage = this.display.activePage;
    if (p2.rest.startsWith(',')) {
      const spStr = p2.rest.slice(1).trim();
      if (spStr) srcPage = Math.floor(this.evalNum(spStr));
    }

    // 2. COPY (x1, y1)-(x2, y2)[, srcPage] TO "filename" | array
    if (!isCoordExpr(dstPart)) {
      const payload = this.display.exportCopyFileBytes(p1.x, p1.y, p2.x, p2.y, srcPage);
      const arrKey = this.resolveCopyArrayKey(dstPart);
      if (arrKey) {
        if (payload) {
          this.copyArrayBuffers.set(arrKey, payload);
        }
        return;
      }
      const rawFilename = String(this.evalExpr(dstPart));
      if (payload && rawFilename) {
        const saved = this.addBinFile(rawFilename, payload);
        this.debugLog.info(
          'DISK',
          `COPY (${p1.x},${p1.y})-(${p2.x},${p2.y}) P${srcPage} -> "${saved.name}" (${payload.length}B)`
        );
      }
      return;
    }

    // 3. COPY (x1, y1)-(x2, y2)[, srcPage] TO (dx, dy)[, dstPage][, logicalOp]
    const dstPt = this.parseStepCoord(dstPart);
    if (!dstPt) return;

    let dstPage = this.display.activePage;
    let logOp: LogicalOp = 'PSET';
    if (dstPt.rest.startsWith(',')) {
      const extras = this.splitTopLevelArgs(dstPt.rest.slice(1));
      if (extras[0]?.trim()) dstPage = Math.floor(this.evalNum(extras[0]));
      if (extras[1]?.trim()) logOp = this.parseLogicalOp(extras[1]);
    }

    this.display.copyBlock(p1.x, p1.y, p2.x, p2.y, srcPage, dstPt.x, dstPt.y, dstPage, logOp);
  }

  // ---------- Expression Tokenizer & Recursive-Descent Evaluator ----------

  private parseBasicNumber(raw: string): number {
    const s = raw.trim().replace(/[!#%]$/, '');
    const hexMatch = s.match(/^&H([0-9A-Fa-f]+)/i);
    if (hexMatch) {
      return parseInt(hexMatch[1], 16);
    }
    const octMatch = s.match(/^&O([0-7]+)/i);
    if (octMatch) {
      return parseInt(octMatch[1], 8);
    }
    const binMatch = s.match(/^&B([01]+)/i);
    if (binMatch) {
      return parseInt(binMatch[1], 2);
    }
    const normalized = s.replace(/([0-9.])D([+-]?\d+)/i, '$1E$2');
    const n = parseFloat(normalized);
    return Number.isFinite(n) ? n : 0;
  }

  private evalNum(expr: string): number {
    const v = this.evalExpr(expr);
    if (typeof v === 'number') return v;
    return this.parseBasicNumber(v);
  }

  private evalExpr(expr: string, onPrintVal?: (val: BasicVal) => void): BasicVal {
    const tokens = this.tokenize(expr);
    let pos = 0;

    const peek = (): Token | undefined => tokens[pos];
    const consume = (): Token => tokens[pos++];

    const parseImp = (): BasicVal => {
      let left = parseEqv();
      while (peek()?.type === 'ident' && peek()!.val.toUpperCase() === 'IMP') {
        consume();
        const right = parseEqv();
        left = (~this.msxCint(Number(left))) | this.msxCint(Number(right));
      }
      return left;
    };

    const parseEqv = (): BasicVal => {
      let left = parseXor();
      while (peek()?.type === 'ident' && peek()!.val.toUpperCase() === 'EQV') {
        consume();
        const right = parseXor();
        left = ~(this.msxCint(Number(left)) ^ this.msxCint(Number(right)));
      }
      return left;
    };

    const parseXor = (): BasicVal => {
      let left = parseOr();
      while (peek()?.type === 'ident' && peek()!.val.toUpperCase() === 'XOR') {
        consume();
        const right = parseOr();
        left = this.msxCint(Number(left)) ^ this.msxCint(Number(right));
      }
      return left;
    };

    const parseOr = (): BasicVal => {
      let left = parseAnd();
      while (peek()?.type === 'ident' && peek()!.val.toUpperCase() === 'OR') {
        consume();
        const right = parseAnd();
        // MSX BASIC bitwise OR (works identically for -1/0 booleans and bitmasks)
        left = this.msxCint(Number(left)) | this.msxCint(Number(right));
      }
      return left;
    };

    const parseAnd = (): BasicVal => {
      let left = parseNot();
      while (peek()?.type === 'ident' && peek()!.val.toUpperCase() === 'AND') {
        consume();
        const right = parseNot();
        // MSX BASIC bitwise AND
        left = this.msxCint(Number(left)) & this.msxCint(Number(right));
      }
      return left;
    };

    const parseNot = (): BasicVal => {
      if (peek()?.type === 'ident' && peek()!.val.toUpperCase() === 'NOT') {
        consume();
        const val = parseNot();
        return ~this.msxCint(Number(val));
      }
      return parseCompare();
    };

    const parseCompare = (): BasicVal => {
      let left = parseAddSub();
      while (
        peek()?.type === 'op' &&
        ['=', '<>', '<', '>', '<=', '>='].includes(peek()!.val)
      ) {
        const op = consume().val;
        const right = parseAddSub();
        let res = false;
        if (typeof left === 'string' && typeof right === 'string') {
          if (op === '=') res = left === right;
          else if (op === '<>') res = left !== right;
          else if (op === '<') res = left < right;
          else if (op === '>') res = left > right;
          else if (op === '<=') res = left <= right;
          else if (op === '>=') res = left >= right;
        } else {
          const l = Number(left);
          const r = Number(right);
          if (op === '=') res = l === r;
          else if (op === '<>') res = l !== r;
          else if (op === '<') res = l < r;
          else if (op === '>') res = l > r;
          else if (op === '<=') res = l <= r;
          else if (op === '>=') res = l >= r;
        }
        left = res ? -1 : 0;
      }
      return left;
    };

    const parseAddSub = (): BasicVal => {
      let left = parseMod();
      while (peek()?.type === 'op' && (peek()!.val === '+' || peek()!.val === '-')) {
        const op = consume().val;
        const right = parseMod();
        if (op === '+') {
          if (typeof left === 'string' || typeof right === 'string') {
            left = String(left) + String(right);
          } else {
            left = left + right;
          }
        } else {
          left = Number(left) - Number(right);
        }
      }
      return left;
    };

    const parseMod = (): BasicVal => {
      let left = parseIntDiv();
      while (peek()?.type === 'ident' && peek()!.val.toUpperCase() === 'MOD') {
        consume();
        const right = parseIntDiv();
        const r = this.msxCint(Number(right));
        if (r === 0) {
          if (this.onErrorLine > 0) {
            throw new BasicRuntimeError('Division by zero', '0で割ることはできません', 11);
          }
          this.recordRuntimeFix(
            this.program[this.pcLine]?.lineNum ?? null,
            '0除算(MOD 0)を検出したため結果を 0 として続行'
          );
          left = 0;
        } else {
          left = this.msxCint(Number(left)) % r;
        }
      }
      return left;
    };

    const parseIntDiv = (): BasicVal => {
      let left = parseMulDiv();
      while (peek()?.type === 'op' && peek()!.val === '\\') {
        consume();
        const right = parseMulDiv();
        const r = this.msxCint(Number(right));
        if (r === 0) {
          if (this.onErrorLine > 0) {
            throw new BasicRuntimeError('Division by zero', '0で割ることはできません', 11);
          }
          this.recordRuntimeFix(
            this.program[this.pcLine]?.lineNum ?? null,
            '0除算(\\ 0)を検出したため結果を 0 として続行'
          );
          left = 0;
        } else {
          left = Math.trunc(this.msxCint(Number(left)) / r);
        }
      }
      return left;
    };

    const parseMulDiv = (): BasicVal => {
      let left = parsePow();
      while (peek()?.type === 'op' && (peek()!.val === '*' || peek()!.val === '/')) {
        const op = consume().val;
        const right = parsePow();
        if (op === '*') {
          left = Number(left) * Number(right);
        } else {
          const r = Number(right);
          if (r === 0) {
            if (this.onErrorLine > 0) {
              throw new BasicRuntimeError('Division by zero', '0で割ることはできません', 11);
            }
            this.recordRuntimeFix(
              this.program[this.pcLine]?.lineNum ?? null,
              '0除算(/ 0)を検出したため結果を 0 として続行'
            );
            left = 0;
          } else {
            left = Number(left) / r;
          }
        }
      }
      return left;
    };

    const parsePow = (): BasicVal => {
      let left = parseUnary();
      while (peek()?.type === 'op' && peek()!.val === '^') {
        consume();
        const right = parseUnary();
        left = Math.pow(Number(left), Number(right));
      }
      return left;
    };

    const parseUnary = (): BasicVal => {
      if (peek()?.type === 'op' && peek()!.val === '-') {
        consume();
        return -Number(parseUnary());
      }
      if (peek()?.type === 'op' && peek()!.val === '+') {
        consume();
        return Number(parseUnary());
      }
      return parsePrimary();
    };

    const parsePrimary = (): BasicVal => {
      const tok = peek();
      if (!tok) {
        throw new BasicRuntimeError('Missing operand', '式が途中で終わっています');
      }

      if (tok.type === 'num') {
        consume();
        return parseFloat(tok.val);
      }

      if (tok.type === 'str') {
        consume();
        return tok.val;
      }

      if (tok.type === 'punct' && tok.val === '(') {
        consume();
        const val = parseImp();
        if (peek()?.type === 'punct' && peek()!.val === ')') consume();
        return val;
      }

      if (tok.type === 'ident') {
        consume();
        let name = tok.val.toUpperCase();
        // Support space-separated DEF FN calls (e.g. FN A, FN F(X))
        if (name === 'FN' && peek()?.type === 'ident') {
          const candidate = `FN${peek()!.val.toUpperCase()}`;
          if (this.userFns.has(candidate)) {
            consume();
            name = candidate;
          }
        }
        if (name === 'VARPTR' && peek()?.type === 'punct' && peek()!.val === '(') {
          consume(); // '('
          // Handle VARPTR(#fileNum)
          if (peek()?.type === 'punct' && peek()!.val === '#') {
            consume();
            const fnum = Math.floor(Number(parseImp()) || 0);
            if (peek()?.type === 'punct' && peek()!.val === ')') consume();
            return this.toSigned16(0x9f00 + ((fnum & 0x0f) << 4));
          }
          const targetTok = peek();
          if (targetTok?.type === 'ident') {
            consume();
            const targetName = targetTok.val.toUpperCase();
            if (peek()?.type === 'punct' && (peek()!.val === '(' || peek()!.val === '[')) {
              const innerClose = consume().val === '(' ? ')' : ']';
              const indices: number[] = [];
              if (!(peek()?.type === 'punct' && peek()!.val === innerClose)) {
                while (true) {
                  indices.push(Math.floor(Number(parseImp()) || 0));
                  if (peek()?.type === 'punct' && peek()!.val === ',') {
                    consume();
                  } else {
                    break;
                  }
                }
              }
              if (peek()?.type === 'punct' && peek()!.val === innerClose) consume();
              if (peek()?.type === 'punct' && peek()!.val === ')') consume();
              return this.getArrayVarPtr(targetName, indices);
            }
            if (peek()?.type === 'punct' && peek()!.val === ')') consume();
            return this.getVarPtr(targetName);
          }
          if (peek()?.type === 'punct' && peek()!.val === ')') consume();
          return 0;
        }
        if (/^USR[0-9]?$/.test(name) && peek()?.type === 'punct' && peek()!.val === '(') {
          consume(); // '('
          const usrIdx = name.length === 4 ? parseInt(name[3], 10) : 0;
          let argVal: BasicVal = 0;
          let strArgLoc: UsrStringArgLoc | undefined;
          const savedPos = pos;
          const argTok = peek();
          const argUpper = argTok?.type === 'ident' ? argTok.val.toUpperCase() : '';
          const isBuiltinOrFn =
            argUpper === 'STRING$' ||
            argUpper === 'CHR$' ||
            argUpper === 'LEFT$' ||
            argUpper === 'RIGHT$' ||
            argUpper === 'MID$' ||
            argUpper === 'STR$' ||
            argUpper === 'HEX$' ||
            argUpper === 'BIN$' ||
            argUpper === 'OCT$' ||
            argUpper === 'SPACE$' ||
            argUpper === 'INPUT$' ||
            argUpper === 'INKEY$' ||
            argUpper === 'SPRITE$' ||
            this.userFns.has(argUpper);
          if (argTok?.type === 'ident' && !isBuiltinOrFn) {
            const canon = this.canonicalVarName(argTok.val);
            if (this.isStringVarName(canon)) {
              consume();
              if (peek()?.type === 'punct' && peek()!.val === ')') {
                strArgLoc = { kind: 'var', name: canon };
                argVal = this.readLValue(strArgLoc);
              } else if (peek()?.type === 'punct' && (peek()!.val === '(' || peek()!.val === '[')) {
                const innerClose = consume().val === '(' ? ')' : ']';
                const indices: number[] = [];
                if (!(peek()?.type === 'punct' && peek()!.val === innerClose)) {
                  while (true) {
                    indices.push(Math.floor(Number(parseImp()) || 0));
                    if (peek()?.type === 'punct' && peek()!.val === ',') {
                      consume();
                    } else {
                      break;
                    }
                  }
                }
                if (peek()?.type === 'punct' && peek()!.val === innerClose) consume();
                if (peek()?.type === 'punct' && peek()!.val === ')') {
                  strArgLoc = { kind: 'array', name: canon, indices };
                  argVal = this.readLValue(strArgLoc);
                } else {
                  pos = savedPos;
                }
              } else {
                pos = savedPos;
              }
            }
          }
          if (!strArgLoc) {
            if (!(peek()?.type === 'punct' && peek()!.val === ')')) {
              argVal = parseImp();
            }
          }
          if (peek()?.type === 'punct' && peek()!.val === ')') consume();
          return this.execUsr(usrIdx, argVal, strArgLoc);
        }
        if (peek()?.type === 'punct' && (peek()!.val === '(' || peek()!.val === '[')) {
          const closeChar = consume().val === '(' ? ')' : ']';
          const args: BasicVal[] = [];
          if (!(peek()?.type === 'punct' && peek()!.val === closeChar)) {
            while (true) {
              if (name === 'INPUT$' && peek()?.type === 'punct' && peek()!.val === '#') {
                consume();
              }
              args.push(parseImp());
              if (peek()?.type === 'punct' && peek()!.val === ',') {
                consume();
              } else {
                break;
              }
            }
          }
          if (peek()?.type === 'punct' && peek()!.val === closeChar) consume();
          return this.evalFunctionOrArray(name, args);
        }

        if (name === 'INKEY$') {
          this.polledThisStep = true;
          this.lastInkeyPollTick = this.hostFrameTicks;
          this.stallWaitFlags.add('INKEY$');
          return this.inkeyQueue.shift() ?? '';
        }
        if (name === 'CSRLIN') return this.display.cursorY;
        if (name === 'ERR') return this.errCode;
        if (name === 'ERL') return this.errLine;
        if (name === 'TIME') {
          this.stallWaitFlags.add('TIME');
          return this.timeTicks;
        }
        // Zero-argument user-defined DEF FN function (e.g. DEFFNA=... called as FNA)
        if (this.userFns.has(name)) {
          return this.evalFunctionOrArray(name, []);
        }
        const varKey = this.canonicalVarName(name);
        if (this.vars.has(varKey)) return this.vars.get(varKey)!;
        return this.isStringVarName(varKey) ? '' : 0;
      }

      throw new BasicRuntimeError('Syntax error', '式の書き方が正しくありません');
    };

    if (onPrintVal) {
      let last: BasicVal = '';
      while (pos < tokens.length) {
        const startPos = pos;
        last = parseImp();
        onPrintVal(last);
        if (pos === startPos) pos++;
      }
      return last;
    }

    return parseImp();
  }

  private evalFunctionOrArray(name: string, args: BasicVal[]): BasicVal {
    const num0 = Number(args[0] ?? 0);
    const str0 = String(args[0] ?? '');

    // User-defined DEF FN function
    if (this.userFns.has(name)) {
      const fn = this.userFns.get(name)!;
      const saved: Array<{ k: string; had: boolean; val: BasicVal | undefined }> = [];
      for (let i = 0; i < fn.params.length; i++) {
        const p = this.canonicalVarName(fn.params[i]);
        saved.push({ k: p, had: this.vars.has(p), val: this.vars.get(p) });
        this.vars.set(p, args[i] ?? (this.isStringVarName(p) ? '' : 0));
      }
      try {
        return this.evalExpr(fn.expr);
      } finally {
        for (const s of saved) {
          if (s.had) this.vars.set(s.k, s.val!);
          else this.vars.delete(s.k);
        }
      }
    }

    switch (name) {
      case 'RND': {
        const arg = args.length > 0 ? num0 : 1;
        return this.nextMsxRnd(arg);
      }
      case 'INT':
        return Math.floor(num0);
      case 'CINT':
        return this.msxCint(num0);
      case 'CSNG':
      case 'CDBL':
        return num0;
      case 'FIX':
        return Math.trunc(num0);
      case 'ABS':
        return Math.abs(num0);
      case 'SGN':
        return num0 > 0 ? 1 : num0 < 0 ? -1 : 0;
      case 'SQR':
        return Math.sqrt(Math.max(0, num0));
      case 'SIN':
        return Math.sin(num0);
      case 'COS':
        return Math.cos(num0);
      case 'TAN':
        return Math.tan(num0);
      case 'ATN':
        return Math.atan(num0);
      case 'EXP':
        return Math.exp(num0);
      case 'LOG':
        return num0 > 0 ? Math.log(num0) : 0;
      case 'LEN':
        return this.useKanjiByteStrings ? this.msxByteLength(str0) : str0.length;
      case 'LEFT$': {
        const n = Math.max(0, Math.floor(Number(args[1] ?? 0)));
        return this.useKanjiByteStrings ? this.msxByteSlice(str0, 0, n) : str0.slice(0, n);
      }
      case 'RIGHT$': {
        const n = Math.max(0, Math.floor(Number(args[1] ?? 0)));
        if (n === 0) return '';
        if (this.useKanjiByteStrings) {
          const total = this.msxByteLength(str0);
          return this.msxByteSlice(str0, Math.max(0, total - n));
        }
        return str0.slice(-n);
      }
      case 'MID$': {
        const start = Math.max(1, Math.floor(Number(args[1] ?? 1))) - 1;
        if (this.useKanjiByteStrings) {
          const len =
            args[2] !== undefined ? Math.max(0, Math.floor(Number(args[2]))) : undefined;
          return this.msxByteSlice(str0, start, len);
        }
        const len =
          args[2] !== undefined ? Math.max(0, Math.floor(Number(args[2]))) : str0.length;
        return str0.slice(start, start + len);
      }
      case 'INSTR': {
        let start = 0;
        let hay = '';
        let needle = '';
        if (args.length >= 3) {
          start = Math.max(0, Math.floor(Number(args[0] ?? 1)) - 1);
          hay = String(args[1] ?? '');
          needle = String(args[2] ?? '');
        } else {
          hay = String(args[0] ?? '');
          needle = String(args[1] ?? '');
        }
        if (this.useKanjiByteStrings) {
          return this.msxByteIndexOf(hay, needle, start);
        }
        if (!needle) return start + 1;
        const idx = hay.indexOf(needle, start);
        return idx >= 0 ? idx + 1 : 0;
      }
      case 'CHR$':
        return String.fromCharCode(Math.floor(num0) & 0xff);
      case 'ASC':
        return str0.length > 0 ? toMsxCharCode(str0[0]) : 0;
      case 'STR$':
        return (num0 >= 0 ? ' ' : '') + String(num0);
      case 'HEX$':
        return (Math.trunc(num0) >>> 0).toString(16).toUpperCase();
      case 'BIN$':
        return (Math.trunc(num0) >>> 0).toString(2);
      case 'OCT$':
        return (Math.trunc(num0) >>> 0).toString(8);
      case 'VAL':
        return this.parseBasicNumber(str0);
      case 'SPACE$':
      case 'SPC':
        return ' '.repeat(Math.max(0, Math.floor(num0)));
      case 'TAB':
        return ' '.repeat(Math.max(0, Math.floor(num0) - this.display.cursorX));
      case 'STRING$': {
        const count = Math.max(0, Math.floor(num0));
        const second = args[1];
        const ch =
          typeof second === 'string'
            ? (second[0] ?? '')
            : String.fromCharCode(Math.floor(Number(second ?? 0)) & 0xff);
        return ch.repeat(count);
      }
      case 'INPUT$': {
        this.polledThisStep = true;
        const n = Math.max(0, Math.floor(num0));
        if (n === 0) return '';
        if (args.length >= 2) {
          const fn = Math.floor(Number(args[1] ?? 0));
          const h = this.openFiles.get(fn);
          if (!h || h.readIdx >= h.lines.length) return '';
          let out = '';
          while (out.length < n && h.readIdx < h.lines.length) {
            const col = h.colIdx ?? 0;
            const line = col > 0 ? h.lines[h.readIdx].slice(col) : h.lines[h.readIdx];
            const need = n - out.length;
            if (line.length > need) {
              out += line.slice(0, need);
              h.colIdx = col + need;
            } else {
              out += line;
              h.readIdx++;
              h.colIdx = 0;
              if (out.length < n && h.readIdx < h.lines.length) {
                out += '\r';
              }
            }
          }
          return out.slice(0, n);
        }
        if (this.inkeyQueue.length < n) {
          this.waitingForBlockingKey = true;
          throw INPUT_YIELD_SIGNAL;
        }
        this.waitingForBlockingKey = false;
        let out = '';
        for (let i = 0; i < n; i++) {
          out += this.inkeyQueue.shift() ?? '';
        }
        return out;
      }
      case 'POINT':
        return this.display.point(num0, Number(args[1] ?? 0));
      case 'VPEEK':
        return this.display.vpeek(this.resolveBasicVramAddr(num0));
      case 'VDP': {
        const reg = Math.floor(num0);
        if (reg < 0 || reg === 8) {
          this.polledThisStep = true;
          this.stallWaitFlags.add(`VDP(${reg})`);
        }
        return this.display.getBasicVdp(reg);
      }
      case 'BASE':
        return this.display.getBase(num0);
      case 'POS':
        return this.display.cursorX;
      case 'LPOS':
        return 0;
      case 'FRE':
        return 28815;
      case 'EOF': {
        const h = this.openFiles.get(Math.floor(num0));
        if (!h) return -1;
        if (h.mode === 'RANDOM' && h.rawBytes) {
          const recLen = h.recordLen ?? 128;
          return (h.currentRecord ?? 0) * recLen >= h.rawBytes.length ? -1 : 0;
        }
        return h.readIdx >= h.lines.length ? -1 : 0;
      }
      case 'LOC': {
        const h = this.openFiles.get(Math.floor(num0));
        if (!h) return 0;
        if (h.mode === 'RANDOM') return h.currentRecord ?? 0;
        return h.readIdx;
      }
      case 'LOF': {
        const h = this.openFiles.get(Math.floor(num0));
        if (!h) return 0;
        if (h.mode === 'RANDOM' && h.rawBytes) return h.rawBytes.length;
        return h.lines.join('\n').length;
      }
      case 'CVI': {
        const b0 = str0.length > 0 ? str0.charCodeAt(0) & 0xff : 0;
        const b1 = str0.length > 1 ? str0.charCodeAt(1) & 0xff : 0;
        const u = b0 | (b1 << 8);
        return u >= 0x8000 ? u - 0x10000 : u;
      }
      case 'CVS':
      case 'CVD': {
        const mantissaBytes = name === 'CVS' ? 3 : 7;
        const b0 = str0.length > 0 ? str0.charCodeAt(0) & 0xff : 0;
        if ((b0 & 0x7f) === 0) return 0;
        const neg = (b0 & 0x80) !== 0;
        const exp = (b0 & 0x7f) - 0x40;
        let digits = '';
        for (let i = 1; i <= mantissaBytes; i++) {
          const b = i < str0.length ? str0.charCodeAt(i) & 0xff : 0;
          const hi = (b >> 4) & 0x0f;
          const lo = b & 0x0f;
          digits += String(hi <= 9 ? hi : 0) + String(lo <= 9 ? lo : 0);
        }
        const val = Number(`0.${digits}`) * Math.pow(10, exp);
        return neg ? -val : val;
      }
      case 'MKI$': {
        const v = Math.round(num0) & 0xffff;
        return String.fromCharCode(v & 0xff, (v >> 8) & 0xff);
      }
      case 'MKS$':
      case 'MKD$': {
        const totalBytes = name === 'MKS$' ? 4 : 8;
        const digitCount = (totalBytes - 1) * 2;
        if (!Number.isFinite(num0) || num0 === 0) {
          return '\x00'.repeat(totalBytes);
        }
        const neg = num0 < 0;
        const absVal = Math.abs(num0);
        const sci = absVal.toExponential(digitCount - 1); // e.g. "1.25000e+1"
        const [mantStr, expStr] = sci.split('e');
        const exp = parseInt(expStr, 10) + 1; // MSX BCD uses 0.d1d2... * 10^exp
        const digits = mantStr.replace('.', '').padEnd(digitCount, '0').slice(0, digitCount);
        const expByte = Math.max(1, Math.min(0x7f, exp + 0x40)) | (neg ? 0x80 : 0);
        let out = String.fromCharCode(expByte);
        for (let i = 0; i < digitCount; i += 2) {
          const hi = (digits.charCodeAt(i) - 48) & 0x0f;
          const lo = (digits.charCodeAt(i + 1) - 48) & 0x0f;
          out += String.fromCharCode((hi << 4) | lo);
        }
        return out;
      }
      case 'PAD': {
        return this.readPad(num0);
      }
      case 'PDL':
        return 128;
      case 'INP': {
        const port = Math.floor(num0) & 0xff;
        if (port === 0xa9 || port === 0x99) {
          this.polledThisStep = true;
          this.stallWaitFlags.add(`INP(&H${port.toString(16).toUpperCase()})`);
        }
        return this.readIoPort(port);
      }
      case 'PLAY': {
        this.polledThisStep = true;
        this.stallWaitFlags.add('PLAY');
        const ch = Math.floor(num0);
        return this.audio.isMmlPlaying(ch >= 1 && ch <= 3 ? ch : undefined) ? -1 : 0;
      }
      case 'PEEK': {
        const addr = Math.floor(num0) & 0xffff;
        if (addr === 0xf3f8 || addr === 0xf3f9) {
          this.polledThisStep = true;
          this.lastInkeyPollTick = this.hostFrameTicks;
          this.stallWaitFlags.add('KEYBUF');
          const putPtr = 0xfbf0 + Math.min(39, this.inkeyQueue.length);
          return addr === 0xf3f8 ? putPtr & 0xff : (putPtr >> 8) & 0xff;
        }
        if (addr === 0xf3fa || addr === 0xf3fb) {
          this.polledThisStep = true;
          this.lastInkeyPollTick = this.hostFrameTicks;
          this.stallWaitFlags.add('KEYBUF');
          return addr === 0xf3fa ? 0xf0 : 0xfb;
        }
        if (addr >= 0xfbe5 && addr <= 0xfbef) {
          this.polledThisStep = true;
          this.stallWaitFlags.add(`KEYMAT(${addr - 0xfbe5})`);
          return this.readKeyMatrixRow(addr - 0xfbe5);
        }
        if (addr === 0xf922) return this.display.getPrintNameTableBase() & 0xff;
        if (addr === 0xf923) return (this.display.getPrintNameTableBase() >> 8) & 0xff;
        if (addr === 0xfb02) return this.display.getLogOpCode() & 0xff;
        if (addr === 0xfb40) {
          return this.audio.isMmlPlaying() ? 1 : this.ram[0xfb40];
        }
        if (addr === 0xfc9e) return this.timeTicks & 0xff;
        if (addr === 0xfc9f) return (this.timeTicks >> 8) & 0xff;
        if (addr === 0xfcaf) return this.display.screenMode & 0xff;
        if (addr === 0xf3b0) return this.display.textCols & 0xff;
        if (addr === 0xf3b1) return this.display.crtcnt & 0xff;
        if (addr >= 0xf3b3 && addr <= 0xf3da) {
          const idx = (addr - 0xf3b3) >> 1;
          const baseAddr = this.display.getBase(idx) & 0xffff;
          return (addr - 0xf3b3) & 1 ? (baseAddr >> 8) & 0xff : baseAddr & 0xff;
        }
        if (addr >= 0xf3df && addr <= 0xf3e6) return this.display.getVdp(addr - 0xf3df) & 0xff;
        if (addr >= 0xffe7 && addr <= 0xfff6) return this.display.getVdp(8 + (addr - 0xffe7)) & 0xff;
        if (addr >= 0xfffa && addr <= 0xfffc) return this.display.getVdp(25 + (addr - 0xfffa)) & 0xff;
        if (addr === 0xf3e9) return this.display.fgColor & 0xff;
        if (addr === 0xf3ea) return this.display.bgColor & 0xff;
        if (addr === 0xf3eb) return this.display.bdColor & 0xff;
        if (
          addr >= 0x8000 &&
          addr < 0xc000 &&
          ((this.primarySlotReg >> 4) & 0x03) === 2 &&
          this.isCartRomAddr(addr)
        ) {
          return this.readCartRomByte(addr);
        }
        return this.ram[addr];
      }
      case 'USR':
      case 'USR0':
        return this.execUsr(0, args[0] ?? 0);
      case 'USR1':
        return this.execUsr(1, args[0] ?? 0);
      case 'USR2':
        return this.execUsr(2, args[0] ?? 0);
      case 'USR3':
        return this.execUsr(3, args[0] ?? 0);
      case 'USR4':
        return this.execUsr(4, args[0] ?? 0);
      case 'USR5':
        return this.execUsr(5, args[0] ?? 0);
      case 'USR6':
        return this.execUsr(6, args[0] ?? 0);
      case 'USR7':
        return this.execUsr(7, args[0] ?? 0);
      case 'USR8':
        return this.execUsr(8, args[0] ?? 0);
      case 'USR9':
        return this.execUsr(9, args[0] ?? 0);
      case 'STICK': {
        if (!this.polledStickThisStep) {
          this.polledStickThisStep = true;
          this.firstStickPollExecuted = this.currentStepExecuted;
        }
        return this.getStickDirection(num0);
      }
      case 'STRIG': {
        this.polledThisStep = true;
        this.stallWaitFlags.add(`STRIG(${Math.floor(num0)})`);
        return this.getStrigState(num0, true) ? -1 : 0;
      }
      case 'SPRITE$': {
        return this.display.getSpritePattern(num0);
      }
      default: {
        const indices = args.map((a) => Math.floor(Number(a ?? 0)));
        return this.getArrayElement(name, indices);
      }
    }
  }

  private tokenize(expr: string): Token[] {
    const tokens: Token[] = [];
    const OP_WORDS = new Set(['AND', 'OR', 'XOR', 'EQV', 'IMP', 'MOD', 'NOT']);
    const BUILTIN_NAMES = new Set([
      'RND', 'INT', 'CINT', 'CSNG', 'CDBL', 'FIX', 'ABS', 'SGN', 'SQR',
      'SIN', 'COS', 'TAN', 'ATN', 'EXP', 'LOG',
      'LEN', 'LEFT$', 'RIGHT$', 'MID$', 'INSTR', 'CHR$', 'ASC', 'STR$',
      'HEX$', 'BIN$', 'OCT$', 'VAL', 'SPACE$', 'SPC', 'TAB', 'STRING$', 'INPUT$',
      'POINT', 'VPEEK', 'PEEK', 'VARPTR', 'VDP', 'BASE', 'PAD', 'PDL', 'INP', 'PLAY',
      'CSRLIN', 'POS', 'LPOS', 'EOF', 'LOC', 'LOF', 'FRE', 'ERR', 'ERL', 'TIME',
      'CVI', 'CVS', 'CVD', 'MKI$', 'MKS$', 'MKD$',
      'USR', 'USR0', 'USR1', 'USR2', 'USR3', 'USR4', 'USR5', 'USR6', 'USR7', 'USR8', 'USR9',
      'STICK', 'STRIG', 'INKEY$', 'SPRITE$',
    ]);
    const COMMON_NON_OP_WORDS = new Set([
      'MODE', 'MODEL', 'MODEM', 'MODULE', 'MODIFY', 'GMODE', 'SMODE', 'VMODE', 'XMODE', 'CMODE',
      'WORD', 'PORT', 'SORT', 'FORM', 'FORK', 'CORN', 'CORD', 'LORD', 'BORN', 'HORN',
      'TORN', 'WORN', 'WORK', 'WORM', 'NORM', 'DORM', 'FORT', 'SHORT', 'SPORT', 'SCORE',
      'STORE', 'MORE', 'CORE', 'BORE', 'FORE', 'LORE', 'SORE', 'TORE', 'WORE', 'DOOR',
      'FLOOR', 'POOR', 'MOOR', 'COLOR', 'BORDER', 'ORDER', 'FORCE', 'HORSE', 'NORTH',
      'WORLD', 'WORTH', 'WORST', 'STORY', 'GLORY', 'ERROR', 'ACTOR', 'MOTOR', 'ROTOR',
      'VECTOR', 'FACTOR', 'SECTOR', 'CURSOR', 'SENSOR', 'MIRROR', 'HORROR', 'ARMOR',
      'HAND', 'LAND', 'BAND', 'SAND', 'RAND', 'WAND', 'STAND', 'GRAND', 'BRAND',
      'COMMAND', 'EXPAND', 'ISLAND', 'CANDY', 'HANDY', 'SANDY',
      'NOTE', 'NOTES', 'NOTED', 'NOTHING', 'NOTIFY', 'NOTICE', 'NOTCH',
    ]);

    const prevIsValue = (): boolean => {
      const prev = tokens[tokens.length - 1];
      if (!prev) return false;
      if (prev.type === 'num' || prev.type === 'str') return true;
      if (prev.type === 'punct' && (prev.val === ')' || prev.val === ']')) return true;
      if (prev.type === 'ident' && !OP_WORDS.has(prev.val.toUpperCase())) return true;
      return false;
    };

    const ZERO_ARG_LHS_BUILTINS = new Set(['TIME', 'CSRLIN']);
    const isKnownLhsAtom = (nameUpper: string): boolean => {
      if (!nameUpper) return false;
      if (this.userFns.has(nameUpper) || ZERO_ARG_LHS_BUILTINS.has(nameUpper)) return true;
      return this.vars.has(this.canonicalVarName(nameUpper));
    };

    const isKnownAtom = (nameUpper: string): boolean => {
      if (!nameUpper) return false;
      if (BUILTIN_NAMES.has(nameUpper) || this.userFns.has(nameUpper)) return true;
      const canon = this.canonicalVarName(nameUpper);
      return this.vars.has(canon) || this.arrays.has(canon);
    };

    const emitNumericOrIdent = (
      rest: string,
      followedByOpenParen: boolean,
      followedByCompare = false
    ): void => {
      if (!rest) return;
      const numPrefix = rest.match(/^(\d+)(.*)$/);
      if (numPrefix) {
        tokens.push({ type: 'num', val: numPrefix[1] });
        if (numPrefix[2]) pushIdentOrSplit(numPrefix[2], followedByOpenParen, followedByCompare);
      } else {
        pushIdentOrSplit(rest, followedByOpenParen, followedByCompare);
      }
    };

    const trySplitLogic = (
      rawId: string,
      upper: string,
      followedByOpenParen: boolean,
      followedByCompare: boolean,
      requireKnownLhs: boolean
    ): boolean => {
      if (COMMON_NON_OP_WORDS.has(upper) && !(requireKnownLhs && followedByOpenParen)) {
        return false;
      }
      for (let idx = 1; idx < upper.length; idx++) {
        for (const op of ['AND', 'OR'] as const) {
          if (!upper.startsWith(op, idx)) continue;
          const lhs = rawId.slice(0, idx);
          const lhsUpper = lhs.toUpperCase();
          const lhsIsKnown = isKnownLhsAtom(lhsUpper);
          // Don't steal X from XOR (e.g. PXOR1) unless lhs (e.g. XX in XXOR1 or FNX in FNXOR1) is known
          if (op === 'OR' && lhsUpper.endsWith('X') && !lhsIsKnown) {
            continue;
          }
          const lhsOk = requireKnownLhs
            ? lhsIsKnown
            : lhsIsKnown || /^[A-Z][A-Z0-9]?$/.test(lhsUpper);
          if (!lhsOk) continue;

          const rhs = rawId.slice(idx + op.length);
          const rhsUpper = rhs.toUpperCase();
          const rhsOk =
            (rhs === '' && followedByOpenParen) ||
            /^\d/.test(rhs) ||
            isKnownAtom(rhsUpper) ||
            /^NOT(?:\d|[A-Z])/.test(rhsUpper) ||
            /(?:AND|OR|XOR|MOD)/.test(rhsUpper) ||
            ((lhsIsKnown || followedByCompare) && /^[A-Z][A-Z0-9]?[$%!#]?$/.test(rhsUpper));
          if (!rhsOk) continue;

          pushIdentOrSplit(lhs, false, false);
          tokens.push({ type: 'ident', val: op });
          emitNumericOrIdent(rhs, followedByOpenParen, followedByCompare);
          return true;
        }
      }
      return false;
    };

    const pushIdentOrSplit = (
      rawId: string,
      followedByOpenParen: boolean,
      followedByCompare = false
    ): void => {
      if (!rawId) return;
      const upper = rawId.toUpperCase();

      // 1. After a value token (e.g. VPEEK(...)ORVPEEK(...), 0ANDS, 0ANDFNA, 32ORX, 46AND255, 2MOD2),
      //    a leading binary operator keyword MUST be split off!
      if (prevIsValue()) {
        for (const op of ['XOR', 'AND', 'EQV', 'IMP', 'MOD', 'OR']) {
          if (upper === op) {
            tokens.push({ type: 'ident', val: op });
            return;
          }
          if (upper.startsWith(op) && upper.length > op.length) {
            tokens.push({ type: 'ident', val: op });
            emitNumericOrIdent(rawId.slice(op.length), followedByOpenParen, followedByCompare);
            return;
          }
        }
      }

      // 2. Keep known operators, built-in functions, user-defined FNs, and existing variables/arrays intact
      const canonUpper = this.canonicalVarName(upper);
      if (
        OP_WORDS.has(upper) ||
        BUILTIN_NAMES.has(upper) ||
        this.userFns.has(upper) ||
        this.vars.has(canonUpper) ||
        this.arrays.has(canonUpper)
      ) {
        tokens.push({ type: 'ident', val: rawId });
        return;
      }

      // 3. Leading unary NOT directly followed by digits, variable, array, builtin, or known-LHS op chain
      //    (e.g. NOT0, NOTA, NOTEOF(1), NOTFNA, NOTFNAORFNB)
      if (upper.startsWith('NOT') && upper.length > 3 && !COMMON_NON_OP_WORDS.has(upper)) {
        const rest = rawId.slice(3);
        const restUpper = rest.toUpperCase();
        let restHasKnownOp = false;
        for (let idx = 1; idx < restUpper.length && !restHasKnownOp; idx++) {
          for (const op of ['AND', 'OR', 'XOR', 'MOD'] as const) {
            if (restUpper.startsWith(op, idx) && isKnownLhsAtom(restUpper.slice(0, idx))) {
              restHasKnownOp = true;
              break;
            }
          }
        }
        if (
          /^\d/.test(rest) ||
          isKnownAtom(restUpper) ||
          /^[A-Z][A-Z0-9]?[$%!#]?$/.test(restUpper) ||
          restUpper.startsWith('NOT') ||
          restHasKnownOp
        ) {
          tokens.push({ type: 'ident', val: 'NOT' });
          emitNumericOrIdent(rest, followedByOpenParen, followedByCompare);
          return;
        }
      }

      // 4. Embedded MOD in space-omitted expressions (e.g. NMOD10, NMODMM, AMODINT(B), NMOD(10))
      if (!COMMON_NON_OP_WORDS.has(upper) && !/MOD(?:E|EL|EM|ULE|IFY)$/i.test(upper)) {
        const modMatch = rawId.match(/^([A-Za-z][A-Za-z0-9]*?)(MOD)(.*)$/i);
        if (modMatch) {
          const rhs = modMatch[3];
          const rhsUpper = rhs.toUpperCase();
          const rhsValid =
            rhs === '' ||
            /^\d/.test(rhs) ||
            isKnownAtom(rhsUpper) ||
            /^[A-Z][A-Z0-9]?[$%!#]?$/.test(rhsUpper) ||
            /(?:MOD|AND|OR|XOR|NOT)/.test(rhsUpper);
          if (rhsValid) {
            pushIdentOrSplit(modMatch[1], false);
            tokens.push({ type: 'ident', val: 'MOD' });
            emitNumericOrIdent(rhs, followedByOpenParen, followedByCompare);
            return;
          }
        }
      }

      // 5. Embedded AND / OR when LHS is a known variable (checked before XOR so XXOR1 -> XX OR 1)
      if (trySplitLogic(rawId, upper, followedByOpenParen, followedByCompare, true)) {
        return;
      }

      // 6. Embedded XOR in space-omitted expressions (e.g. PXOR1, AXOR, XXXORYY)
      const xorMatch = rawId.match(/^([A-Za-z][A-Za-z0-9]*?)(XOR)(.*)$/i);
      if (xorMatch) {
        pushIdentOrSplit(xorMatch[1], false, false);
        tokens.push({ type: 'ident', val: 'XOR' });
        emitNumericOrIdent(xorMatch[3], followedByOpenParen, followedByCompare);
        return;
      }

      // 7. Embedded AND / OR with unassigned 1-2 char LHS when RHS is known/digit/paren (e.g. AORB(1), BOR(X=1))
      if (trySplitLogic(rawId, upper, followedByOpenParen, followedByCompare, false)) {
        return;
      }

      // 8. Space-omitted PRINT item concatenation: variable directly followed by a built-in function call
      //    (e.g. PRINT "/"ZCHR$(32+152*Y), PRINT ASPC(4), PRINT XTAB(10))
      if (followedByOpenParen) {
        const PRINT_BUILTIN_SUFFIXES = [
          'STRING$', 'SPACE$', 'RIGHT$', 'LEFT$', 'CHR$', 'STR$', 'MID$',
          'HEX$', 'BIN$', 'OCT$', 'SPC', 'TAB',
        ];
        for (const fnName of PRINT_BUILTIN_SUFFIXES) {
          if (upper.length > fnName.length && upper.endsWith(fnName)) {
            const prefix = rawId.slice(0, rawId.length - fnName.length);
            const prefixUpper = prefix.toUpperCase();
            if (
              this.vars.has(this.canonicalVarName(prefixUpper)) ||
              /^[A-Z][A-Z0-9]?[$%!#]?$/.test(prefixUpper)
            ) {
              pushIdentOrSplit(prefix, false, false);
              tokens.push({ type: 'ident', val: fnName });
              return;
            }
          }
        }
      }

      tokens.push({ type: 'ident', val: rawId });
    };

    let i = 0;
    while (i < expr.length) {
      const ch = expr[i];
      if (ch === ' ' || ch === '\t') {
        i++;
        continue;
      }
      if (ch === '"') {
        let s = '';
        i++;
        while (i < expr.length && expr[i] !== '"') {
          s += expr[i++];
        }
        if (i < expr.length) i++;
        tokens.push({ type: 'str', val: s });
        continue;
      }
      // Hex (&H...), Octal (&O...), Binary (&B...) literals
      if (ch === '&' && i + 1 < expr.length) {
        const baseCh = expr[i + 1].toUpperCase();
        if (baseCh === 'H') {
          i += 2;
          let hex = '';
          while (i < expr.length && /[0-9A-Fa-f]/.test(expr[i])) {
            // Stop before space-omitted operator keywords whose first letter is a hex digit (AND, EQV)
            if (hex.length > 0 && /^(?:AND|EQV)/i.test(expr.slice(i))) {
              break;
            }
            hex += expr[i++];
          }
          tokens.push({ type: 'num', val: String(hex ? parseInt(hex, 16) : 0) });
          continue;
        }
        if (baseCh === 'O') {
          i += 2;
          let oct = '';
          while (i < expr.length && /[0-7]/.test(expr[i])) {
            oct += expr[i++];
          }
          tokens.push({ type: 'num', val: String(oct ? parseInt(oct, 8) : 0) });
          continue;
        }
        if (baseCh === 'B') {
          i += 2;
          let bin = '';
          while (i < expr.length && /[01]/.test(expr[i])) {
            bin += expr[i++];
          }
          tokens.push({ type: 'num', val: String(bin ? parseInt(bin, 2) : 0) });
          continue;
        }
      }
      if (
        (ch >= '0' && ch <= '9') ||
        (ch === '.' && i + 1 < expr.length && expr[i + 1] >= '0' && expr[i + 1] <= '9')
      ) {
        let n = '';
        while (i < expr.length && ((expr[i] >= '0' && expr[i] <= '9') || expr[i] === '.')) {
          n += expr[i++];
        }
        // Optional MSX BASIC scientific notation exponent (e.g. 1E-2, 2.5D+4)
        if (i < expr.length && (expr[i] === 'E' || expr[i] === 'e' || expr[i] === 'D' || expr[i] === 'd')) {
          const expMatch = expr.slice(i + 1).match(/^([+-]?\d+)/);
          if (expMatch) {
            n += 'E' + expMatch[1];
            i += 1 + expMatch[1].length;
          }
        }
        // Optional BASIC numeric type suffix (! single, # double, % integer)
        if (i < expr.length && (expr[i] === '!' || expr[i] === '#' || expr[i] === '%')) {
          i++;
        }
        tokens.push({ type: 'num', val: n });
        continue;
      }
      if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')) {
        let id = '';
        while (
          i < expr.length &&
          ((expr[i] >= 'A' && expr[i] <= 'Z') ||
            (expr[i] >= 'a' && expr[i] <= 'z') ||
            (expr[i] >= '0' && expr[i] <= '9'))
        ) {
          id += expr[i++];
        }
        // Optional BASIC variable/array type suffix ($, %, !, #)
        if (
          i < expr.length &&
          (expr[i] === '$' || expr[i] === '%' || expr[i] === '!' || expr[i] === '#')
        ) {
          id += expr[i++];
        }
        let k = i;
        while (k < expr.length && (expr[k] === ' ' || expr[k] === '\t')) k++;
        const nextCh = k < expr.length ? expr[k] : '';
        const nextIsParen = nextCh === '(' || nextCh === '[';
        const nextIsCompare = nextCh === '=' || nextCh === '<' || nextCh === '>';
        pushIdentOrSplit(id, nextIsParen, nextIsCompare);
        continue;
      }
      const two = expr.slice(i, i + 2);
      if (two === '<>' || two === '<=' || two === '>=') {
        tokens.push({ type: 'op', val: two });
        i += 2;
        continue;
      }
      if (two === '=<' || two === '=>' || two === '><') {
        const normalized = two === '=<' ? '<=' : two === '=>' ? '>=' : '<>';
        tokens.push({ type: 'op', val: normalized });
        i += 2;
        continue;
      }
      // MSX Japanese Yen sign (¥ / ￥) is the integer division operator (\)
      if (ch === '¥' || ch === '￥') {
        tokens.push({ type: 'op', val: '\\' });
        i++;
        continue;
      }
      if ('+-*/\\^=<>'.includes(ch)) {
        tokens.push({ type: 'op', val: ch });
        i++;
        continue;
      }
      if ('()[],'.includes(ch)) {
        tokens.push({ type: 'punct', val: ch });
        i++;
        continue;
      }
      i++;
    }
    return tokens;
  }

  private findTopLevelChar(str: string, target: string): number {
    let inStr = false;
    let depth = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '"') inStr = !inStr;
      else if (!inStr) {
        if (ch === '(' || ch === '[') depth++;
        else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
        else if (depth === 0 && ch === target) return i;
      }
    }
    return -1;
  }

  private splitTopLevelArgs(str: string): string[] {
    const args: string[] = [];
    let cur = '';
    let inStr = false;
    let depth = 0;

    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '"') {
        inStr = !inStr;
        cur += ch;
      } else if (!inStr) {
        if (ch === '(' || ch === '[') depth++;
        else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
        else if (ch === ',' && depth === 0) {
          args.push(cur);
          cur = '';
          continue;
        }
        cur += ch;
      } else {
        cur += ch;
      }
    }
    if (cur.length > 0 || str.endsWith(',')) {
      args.push(cur);
    }
    return args;
  }

  private findTopLevelKeyword(str: string, keyword: string): number {
    const upper = str.toUpperCase();
    const kwLen = keyword.length;
    const stopAtColon =
      keyword === 'THEN' ||
      keyword === 'GOTO' ||
      keyword === 'GOSUB' ||
      keyword === 'TO' ||
      keyword === 'STEP';

    const scan = (mode: 'strict' | 'afterConcat' | 'anyConcat'): number => {
      let inStr = false;
      let depth = 0;
      for (let i = 0; i <= str.length - kwLen; i++) {
        const ch = str[i];
        if (ch === '"') {
          inStr = !inStr;
          continue;
        }
        if (inStr) continue;
        if (ch === "'") break;
        if (depth === 0 && stopAtColon && ch === ':') break;
        if (ch === '(' || ch === '[') {
          depth++;
          continue;
        }
        if (ch === ')' || ch === ']') {
          depth = Math.max(0, depth - 1);
          continue;
        }
        if (depth === 0 && upper.slice(i, i + kwLen) === keyword) {
          const before = i === 0 ? ' ' : upper[i - 1];
          const after = i + kwLen >= str.length ? ' ' : upper[i + kwLen];
          if (mode === 'strict') {
            // Allow digits on either side (e.g. 0TO255, 1THEN10) while requiring non-letter boundaries
            if (!/[A-Z]/.test(before) && !/[A-Z$]/.test(after)) {
              return i;
            }
          } else if (mode === 'afterConcat') {
            // Non-letter before, anything after (e.g. 1THENSCREEN1, 0TOB, 10GOSUB100)
            if (!/[A-Z]/.test(before)) {
              return i;
            }
          } else {
            // Both sides may be letters (e.g. IF A=BTHENGOTO10, FOR I=ATO10, FOR I=1TOBSTEP2)
            // Skip TO inside GOTO / STOP / RESTORE
            if (keyword === 'TO') {
              if (i >= 2 && upper.slice(i - 2, i + 2) === 'GOTO') continue;
              if (i >= 1 && upper.slice(i - 1, i + 3) === 'STOP') continue;
              if (i >= 3 && upper.slice(i - 3, i + 4) === 'RESTORE') continue;
            }
            return i;
          }
        }
      }
      return -1;
    };

    // THEN, GOTO, and GOSUB are reserved statement-transition keywords in MSX BASIC.
    // Always return their earliest top-level occurrence so nested space-omitted IFs
    // (e.g. IFFNA=0THENIFFNB=0THEN1110 ELSE ...) split at the outer THEN rather than
    // skipping past `0THENI` to match an inner `0THEN1` in strict mode.
    if (keyword === 'THEN' || keyword === 'GOTO' || keyword === 'GOSUB') {
      return scan('anyConcat');
    }

    let idx = scan('strict');
    if (idx >= 0) return idx;
    idx = scan('afterConcat');
    if (idx >= 0) return idx;
    return scan('anyConcat');
  }

  public exportStateSnapshot(): InterpreterStateSnapshot {
    return {
      ramB64: uint8ToBase64(this.ram),
      page0RamB64: uint8ToBase64(this.page0Ram),
      page1RamB64: uint8ToBase64(this.page1Ram),
      page1RamBloaded: this.page1RamBloaded,
      primarySlotReg: this.primarySlotReg,
      secondarySlotRegs: Array.from(this.secondarySlotRegs),
      mapperRegs: Array.from(this.mapperRegs),
      bdosDtaAddr: this.bdosDtaAddr,
      cartRomName: this.cartRomName,
      cartRomStartAddr: this.cartRomStartAddr,
      cartRomEndAddr: this.cartRomEndAddr,
      cartRomB64: this.megaRom
        ? uint8ToBase64(this.megaRom.romBytes)
        : this.cartRom
          ? uint8ToBase64(this.cartRom)
          : null,
      megaRomMapperType: this.megaRom ? this.megaRom.mapperType : null,
      megaRomBanks: this.megaRom ? this.megaRom.getBanks() : undefined,
      megaRomSccEnabled: this.megaRom ? this.megaRom.isSccEnabled() : undefined,
      comProgramRunning: this.comProgramRunning,
      cpu: this.z80.exportState(),
      activeZ80Label: this.activeZ80Task?.callerLabel ?? null,
      activeZ80Kind: this.activeZ80Task?.mode ?? null,
    };
  }

  public importStateSnapshot(snap: InterpreterStateSnapshot): void {
    this.stop();
    const ramBytes = base64ToUint8(snap.ramB64);
    this.ram.fill(0);
    this.ram.set(ramBytes.subarray(0, this.ram.length));

    const p0Bytes = base64ToUint8(snap.page0RamB64);
    this.page0Ram.fill(0);
    this.page0Ram.set(p0Bytes.subarray(0, this.page0Ram.length));

    const p1Bytes = base64ToUint8(snap.page1RamB64);
    this.page1Ram.fill(0);
    this.page1Ram.set(p1Bytes.subarray(0, this.page1Ram.length));

    this.page1RamBloaded = Boolean(snap.page1RamBloaded);
    this.primarySlotReg = snap.primarySlotReg & 0xff;
    if (Array.isArray(snap.secondarySlotRegs)) {
      for (let i = 0; i < Math.min(4, snap.secondarySlotRegs.length); i++) {
        this.secondarySlotRegs[i] = snap.secondarySlotRegs[i] & 0xff;
      }
    }
    if (Array.isArray(snap.mapperRegs)) {
      for (let i = 0; i < Math.min(4, snap.mapperRegs.length); i++) {
        this.mapperRegs[i] = snap.mapperRegs[i] & 0xff;
      }
    }
    this.bdosDtaAddr = (snap.bdosDtaAddr ?? 0x0080) & 0xffff;
    this.cartRomName = snap.cartRomName ?? null;
    this.cartRomStartAddr = (snap.cartRomStartAddr ?? 0x4000) & 0xffff;
    this.cartRomEndAddr = (snap.cartRomEndAddr ?? 0x7fff) & 0xffff;
    if (snap.megaRomMapperType && snap.cartRomB64) {
      const romBytes = base64ToUint8(snap.cartRomB64);
      this.megaRom = new MegaRomMapper(romBytes, snap.megaRomMapperType);
      if (Array.isArray(snap.megaRomBanks)) {
        this.megaRom.setBanks(snap.megaRomBanks, Boolean(snap.megaRomSccEnabled));
      }
      this.cartRom = null;
    } else {
      this.megaRom = null;
      this.cartRom = snap.cartRomB64 ? base64ToUint8(snap.cartRomB64) : null;
    }
    this.clearRomDiskMount();
    this.comProgramRunning = Boolean(snap.comProgramRunning);

    if (snap.cpu) {
      this.z80.importState(snap.cpu);
    }

    if (snap.activeZ80Label) {
      this.activeZ80Task = {
        addr: this.z80.pc,
        arg16: 0,
        callerLabel: snap.activeZ80Label,
        totalSteps: 0,
        frames: 0,
        loggedStall: false,
        mode: snap.activeZ80Kind ?? 'stmt',
      };
      this.status = 'RUNNING';
      this.callbacks.onStatusChange('RUNNING', null);
    } else {
      this.activeZ80Task = null;
      this.status = 'READY';
      this.callbacks.onStatusChange('READY', null);
    }
  }
}
