/**
 * MSX MegaROM Mapper & Auto-Detection Engine.
 *
 * Supports bank-switched MSX cartridge ROMs (>64KB and 64KB mapper ROMs, including
 * non-power-of-two sizes such as 728KB) mapped into Z80 Slot 2 (4000h-BFFFh):
 *   - ASCII8     (8KB banks: 6000h / 6800h / 7000h / 7800h)
 *   - ASCII16    (16KB banks: 6000h / 7000h)
 *   - Konami     (8KB banks: bank 0 fixed, 6000h / 8000h / A000h)
 *   - Konami SCC (8KB banks: 5000h / 7000h / 9000h / B000h + SCC 9800h-9FFFh)
 */

export type MegaRomMapperType = 'ascii8' | 'ascii16' | 'konami' | 'konami_scc';

export interface MegaRomDetectionResult {
  mapper: MegaRomMapperType;
  label: string;
  bankSizeKb: 8 | 16;
  bankCount: number;
  scores: Record<MegaRomMapperType, number>;
  reason: string;
}

export function getMegaRomMapperLabel(mapper: MegaRomMapperType): string {
  switch (mapper) {
    case 'ascii8':
      return 'ASCII8';
    case 'ascii16':
      return 'ASCII16';
    case 'konami':
      return 'Konami';
    case 'konami_scc':
      return 'Konami SCC';
  }
}

/**
 * Auto-detects the MegaROM mapper type by scanning Z80 bank-switch instructions
 * (`LD (nn), A`, `LD HL, nn; LD (HL), A/n`, `LD (nn), HL`) targeting canonical
 * mapper control registers, following the openMSX / blueMSX heuristic.
 */
export function detectMegaRomMapper(bytes: Uint8Array): MegaRomDetectionResult {
  const scores: Record<MegaRomMapperType, number> = {
    ascii8: 0,
    ascii16: 0,
    konami: 0,
    konami_scc: 0,
  };

  let uniqueAscii8 = 0;
  let uniqueAscii16 = 0;
  let uniqueKonami = 0;
  let uniqueKonamiScc = 0;

  const scoreAddress = (addr: number, pts: number): void => {
    switch (addr) {
      case 0x5000:
        scores.konami_scc += pts * 2;
        uniqueKonamiScc += pts;
        break;
      case 0x6000:
        scores.ascii8 += pts;
        scores.ascii16 += pts;
        scores.konami += pts;
        break;
      case 0x6800:
        scores.ascii8 += pts * 2;
        uniqueAscii8 += pts;
        break;
      case 0x7000:
        scores.ascii8 += pts;
        scores.ascii16 += pts;
        scores.konami_scc += pts;
        break;
      case 0x77ff:
        scores.ascii16 += pts * 2;
        uniqueAscii16 += pts;
        break;
      case 0x7800:
        scores.ascii8 += pts * 2;
        uniqueAscii8 += pts;
        break;
      case 0x8000:
        scores.konami += pts * 2;
        uniqueKonami += pts;
        break;
      case 0x9000:
        scores.konami_scc += pts * 2;
        uniqueKonamiScc += pts;
        break;
      case 0xa000:
        scores.konami += pts * 2;
        uniqueKonami += pts;
        break;
      case 0xb000:
        scores.konami_scc += pts * 2;
        uniqueKonamiScc += pts;
        break;
    }
  };

  const scanRange = (start: number, end: number, includeLooseLdHl: boolean): void => {
    const limit = Math.min(bytes.length, end);
    for (let i = start; i + 2 < limit; i++) {
      const op = bytes[i];
      const w = i < 0x4000 ? 2 : 1;
      if (op === 0x32) {
        // LD (nn), A
        const addr = bytes[i + 1] | (bytes[i + 2] << 8);
        scoreAddress(addr, 3 * w);
      } else if (op === 0x21) {
        // LD HL, nn
        const addr = bytes[i + 1] | (bytes[i + 2] << 8);
        if (i + 3 < limit && (bytes[i + 3] === 0x77 || bytes[i + 3] === 0x36)) {
          // Followed immediately by LD (HL), A or LD (HL), n
          scoreAddress(addr, 3 * w);
        } else if (includeLooseLdHl) {
          scoreAddress(addr, 1 * w);
        }
      } else if (op === 0x22) {
        // LD (nn), HL
        const addr = bytes[i + 1] | (bytes[i + 2] << 8);
        scoreAddress(addr, 1 * w);
      }
    }
  };

  // Pass 1: primary scan of the first 64KB (where boot code & bank trampolines live)
  scanRange(0, 0x10000, false);

  const hasAnyScore = (): boolean =>
    scores.ascii8 > 0 || scores.ascii16 > 0 || scores.konami > 0 || scores.konami_scc > 0;

  // Pass 2: if no hits in first 64KB, scan further (up to 512KB) and also allow loose LD HL, nn
  if (!hasAnyScore()) {
    scanRange(0x10000, 0x80000, false);
  }
  if (!hasAnyScore()) {
    scanRange(0, 0x10000, true);
  }

  // Non-16KB-aligned ROMs (e.g. 728KB = 91 * 8KB) are almost certainly 8KB-banked
  const is16kAligned = bytes.length % 0x4000 === 0;
  if (!is16kAligned && scores.ascii16 > 0) {
    scores.ascii16 = Math.floor(scores.ascii16 / 2);
  }

  // If only 6000h/7000h were observed (no 6800h/7800h unique ASCII8 hits) on a 16KB-aligned ROM,
  // break the tie in favor of ASCII16.
  if (
    is16kAligned &&
    scores.ascii16 > 0 &&
    scores.ascii8 > 0 &&
    uniqueAscii8 === 0 &&
    scores.ascii16 >= scores.ascii8
  ) {
    scores.ascii16 += 1;
  }

  let mapper: MegaRomMapperType = 'ascii8';
  let reason = 'バンク切替命令未検出のため既定の ASCII8 を適用';

  if (hasAnyScore()) {
    const order: MegaRomMapperType[] = ['ascii8', 'konami_scc', 'konami', 'ascii16'];
    let best: MegaRomMapperType = 'ascii8';
    let bestScore = -1;
    for (const candidate of order) {
      if (scores[candidate] > bestScore) {
        bestScore = scores[candidate];
        best = candidate;
      }
    }
    mapper = best;
    const parts = [
      `A8:${scores.ascii8}`,
      `A16:${scores.ascii16}`,
      `K4:${scores.konami}`,
      `SCC:${scores.konami_scc}`,
    ];
    if (!is16kAligned) {
      parts.push('8KB単位');
    }
    if (uniqueAscii8 > 0 || uniqueAscii16 > 0 || uniqueKonami > 0 || uniqueKonamiScc > 0) {
      reason = `自動判別 (${parts.join(' / ')})`;
    } else {
      reason = `ヒューリスティック判別 (${parts.join(' / ')})`;
    }
  }

  const bankSizeKb: 8 | 16 = mapper === 'ascii16' ? 16 : 8;
  const bankCount = Math.max(1, Math.ceil(bytes.length / (bankSizeKb * 1024)));

  return {
    mapper,
    label: getMegaRomMapperLabel(mapper),
    bankSizeKb,
    bankCount,
    scores,
    reason,
  };
}

export class MegaRomMapper {
  public readonly mapperType: MegaRomMapperType;
  public readonly label: string;
  public readonly bankSize: number;
  public readonly romBytes: Uint8Array;
  public readonly bankCount: number;
  public readonly bankMask: number;
  private readonly banks: Uint16Array;
  private sccEnabled = false;
  private readonly sccRegs = new Uint8Array(0x100);

  constructor(romBytes: Uint8Array, mapperType: MegaRomMapperType) {
    this.romBytes = romBytes;
    this.mapperType = mapperType;
    this.label = getMegaRomMapperLabel(mapperType);
    this.bankSize = mapperType === 'ascii16' ? 0x4000 : 0x2000;
    this.bankCount = Math.max(1, Math.ceil(romBytes.length / this.bankSize));
    let pow2 = 1;
    while (pow2 < this.bankCount) {
      pow2 <<= 1;
    }
    this.bankMask = Math.max(0, pow2 - 1);
    this.banks = new Uint16Array(mapperType === 'ascii16' ? 2 : 4);
    this.reset();
  }

  public reset(): void {
    if (this.mapperType === 'ascii16') {
      this.banks[0] = 0;
      this.banks[1] = this.bankCount > 1 ? 1 : 0;
    } else {
      this.banks[0] = 0;
      this.banks[1] = this.bankCount > 1 ? 1 : 0;
      this.banks[2] = this.bankCount > 2 ? 2 : 0;
      this.banks[3] = this.bankCount > 3 ? 3 : 0;
    }
    this.sccEnabled = false;
    this.sccRegs.fill(0);
  }

  public read(addr: number): number {
    const a = addr & 0xffff;
    if (a < 0x4000 || a >= 0xc000) return 0xff;

    if (this.mapperType === 'ascii16') {
      const page = (a - 0x4000) >> 14;
      const offset = a & 0x3fff;
      const romOffset = this.banks[page] * 0x4000 + offset;
      return romOffset < this.romBytes.length ? this.romBytes[romOffset] : 0xff;
    }

    if (this.mapperType === 'konami_scc' && this.sccEnabled && a >= 0x9800 && a < 0xa000) {
      return this.sccRegs[a & 0xff];
    }

    const page = (a - 0x4000) >> 13;
    const offset = a & 0x1fff;
    const romOffset = this.banks[page] * 0x2000 + offset;
    return romOffset < this.romBytes.length ? this.romBytes[romOffset] : 0xff;
  }

  public write(addr: number, val: number): void {
    const a = addr & 0xffff;
    const v = val & 0xff;
    if (a < 0x4000 || a >= 0xc000) return;

    switch (this.mapperType) {
      case 'ascii8': {
        if (a >= 0x6000 && a < 0x6800) {
          this.banks[0] = v & this.bankMask;
        } else if (a >= 0x6800 && a < 0x7000) {
          this.banks[1] = v & this.bankMask;
        } else if (a >= 0x7000 && a < 0x7800) {
          this.banks[2] = v & this.bankMask;
        } else if (a >= 0x7800 && a < 0x8000) {
          this.banks[3] = v & this.bankMask;
        }
        break;
      }
      case 'ascii16': {
        if (a >= 0x6000 && a < 0x7000) {
          this.banks[0] = v & this.bankMask;
        } else if (a >= 0x7000 && a < 0x8000) {
          this.banks[1] = v & this.bankMask;
        }
        break;
      }
      case 'konami': {
        // Bank 0 (4000h-5FFFh) is fixed to bank 0 on Konami4
        if (a >= 0x6000 && a < 0x8000) {
          this.banks[1] = v & this.bankMask;
        } else if (a >= 0x8000 && a < 0xa000) {
          this.banks[2] = v & this.bankMask;
        } else if (a >= 0xa000 && a < 0xc000) {
          this.banks[3] = v & this.bankMask;
        }
        break;
      }
      case 'konami_scc': {
        if (a >= 0x5000 && a < 0x5800) {
          this.banks[0] = v & this.bankMask;
        } else if (a >= 0x7000 && a < 0x7800) {
          this.banks[1] = v & this.bankMask;
        } else if (a >= 0x9000 && a < 0x9800) {
          this.sccEnabled = (v & 0x3f) === 0x3f;
          this.banks[2] = v & this.bankMask;
        } else if (this.sccEnabled && a >= 0x9800 && a < 0xa000) {
          this.sccRegs[a & 0xff] = v;
        } else if (a >= 0xb000 && a < 0xb800) {
          this.banks[3] = v & this.bankMask;
        }
        break;
      }
    }
  }

  public getBanks(): number[] {
    return Array.from(this.banks);
  }

  public setBanks(banks: number[], sccEnabled = false): void {
    for (let i = 0; i < Math.min(this.banks.length, banks.length); i++) {
      this.banks[i] = banks[i] & this.bankMask;
    }
    if (this.mapperType === 'konami') {
      this.banks[0] = 0;
    }
    this.sccEnabled = Boolean(sccEnabled);
  }

  public isSccEnabled(): boolean {
    return this.sccEnabled;
  }
}
