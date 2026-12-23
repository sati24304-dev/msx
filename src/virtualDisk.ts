import {
  decodeMsx8BitBytes,
  detokenizeMsxBasic,
  isLikelyShiftJisBytes,
  isTokenizedBasic,
} from './basicDetokenizer';
import { detectMegaRomMapper, MegaRomMapperType } from './megaRom';

export type VirtualFileKind = 'bin' | 'bas' | 'text' | 'data';

export type VirtualRomKind = 'rom8' | 'rom16' | 'rom32' | 'rom48' | 'rom64' | 'megarom';

export interface VirtualBinFile {
  name: string;
  relativePath?: string;
  fileKind: VirtualFileKind;
  bytes: Uint8Array;
  hasMsxHeader: boolean;
  /** True when recognized as an MSX cartridge ROM image (.ROM/.MX1/.MX2 with "AB" header or >64KB MegaROM) */
  isRom?: boolean;
  /** True when recognized as an MSX-DOS .COM executable loaded at &H0100 */
  isCom?: boolean;
  /** True when recognized as a MEMMAN 2.4 .TSR resident driver loaded into a Page 1 (&H4000) mapper segment */
  isTsr?: boolean;
  /** Detected ROM layout category when isRom is true */
  romKind?: VirtualRomKind;
  /** True when the ROM requires a MegaROM bank mapper (>64KB or 64KB mapper ROM) */
  isMegaRom?: boolean;
  /** Auto-detected MegaROM mapper type when isMegaRom is true */
  megaRomMapper?: MegaRomMapperType;
  /** Human-readable label for the detected MegaROM mapper (e.g. "ASCII8", "Konami SCC") */
  megaRomMapperLabel?: string;
  /** Diagnostic summary of how the MegaROM mapper was detected */
  megaRomDetectionReason?: string;
  /** File offset where the "AB" cartridge signature was found (0x0000 or 0x4000), or -1 */
  romHeaderOffset?: number;
  /** Explanation when a .ROM/.MX1/.MX2 file lacks a valid MSX "AB" cartridge header */
  unrecognizedRomReason?: string;
  startAddr: number;
  endAddr: number;
  execAddr: number;
  payloadOffset: number;
  payloadLength: number;
}

export const DEFAULT_RAW_LOAD_ADDR = 0xc000;

/**
 * Normalizes an MSX filename (strips optional drive prefix like "A:" or "CAS:",
 * directory prefixes, quotes, spaces around the dot such as "GAME    .BAS",
 * and converts to uppercase).
 */
export function normalizeBinFilename(rawName: string): string {
  let s = rawName.trim().replace(/^["']|["']$/g, '').trim();
  const colonIdx = s.indexOf(':');
  if (colonIdx >= 0 && colonIdx <= 4) {
    s = s.slice(colonIdx + 1);
  }
  const slashIdx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  if (slashIdx >= 0) {
    s = s.slice(slashIdx + 1);
  }
  s = s.trim().toUpperCase();
  const dotIdx = s.lastIndexOf('.');
  if (dotIdx >= 0) {
    const base = s.slice(0, dotIdx).trim();
    const ext = s.slice(dotIdx + 1).trim();
    return ext ? `${base}.${ext}` : base;
  }
  return s;
}

/**
 * Truncates a normalized filename to MSX-DOS FAT 8.3 length (e.g. "OPENING12.BAS" -> "OPENING1.BAS").
 */
export function toFat83Filename(normalizedName: string): string {
  const dotIdx = normalizedName.lastIndexOf('.');
  if (dotIdx >= 0) {
    const base = normalizedName.slice(0, dotIdx).trim().slice(0, 8).trim();
    const ext = normalizedName.slice(dotIdx + 1).trim().slice(0, 3).trim();
    return ext ? `${base}.${ext}` : base;
  }
  return normalizedName.trim().slice(0, 8).trim();
}

/**
 * Decodes an MSX BASIC / text buffer into a UTF-16 JS string.
 * Supports UTF-8 (with/without BOM) and Shift-JIS, truncates at the first
 * MSX-DOS / CP/M EOF marker (0x1A), strips NUL padding, and normalizes line endings.
 */
export function decodeTextBuffer(data: ArrayBuffer | Uint8Array): string {
  const rawBytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  // In MSX-DOS / CP/M ASCII files, the first 0x1A (Ctrl-Z) marks logical EOF;
  // bytes after 0x1A are often NUL or leftover sector garbage.
  const eofIdx = rawBytes.indexOf(0x1a);
  const bytes = eofIdx >= 0 ? rawBytes.subarray(0, eofIdx) : rawBytes;

  let text: string;

  const hasUtf8Bom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;

  if (hasUtf8Bom) {
    text = new TextDecoder('utf-8').decode(bytes);
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      if (isLikelyShiftJisBytes(bytes)) {
        try {
          text = new TextDecoder('shift_jis').decode(bytes);
        } catch {
          text = decodeMsx8BitBytes(bytes);
        }
      } else {
        text = decodeMsx8BitBytes(bytes);
      }
    }
  }

  return text
    .replace(/^\uFEFF/, '')
    .replace(/\x00+/g, '')
    .replace(/\r\n?/g, '\n');
}

/**
 * Decodes an MSX BASIC program buffer, automatically detokenizing binary
 * tokenized MSX-BASIC files (starting with 0xFF) into plain source text.
 */
export function decodeBasicBuffer(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (isTokenizedBasic(bytes)) {
    const detokenized = detokenizeMsxBasic(bytes);
    if (detokenized.trim().length > 0) {
      return detokenized;
    }
  }
  return decodeTextBuffer(bytes);
}

/**
 * File extensions for images, documents, media, web files, archives, and disk/tape
 * containers that are never standalone MSX BASIC or machine-code executables.
 */
export const NON_EXECUTABLE_ASSET_EXT_RE =
  /\.(JPG|JPEG|PNG|GIF|BMP|WEBP|SVG|ICO|TIF|TIFF|PDF|HTML?|CSS|JS|TS|JSON|XML|YML|YAML|CSV|MP3|OGG|WAV|FLAC|M4A|AAC|MP4|WEBM|AVI|MOV|MKV|ZIP|LZH|LHA|RAR|7Z|TAR|GZ|DSK|CAS|STA|INI|CFG|LOG|RTF|ODT|DOCX|XLS|XLSX|PPT|PPTX)$/i;

export function isNonExecutableAssetFilename(rawName: string): boolean {
  return NON_EXECUTABLE_ASSET_EXT_RE.test(normalizeBinFilename(rawName));
}

export function classifyVirtualFileKind(
  normalizedName: string,
  hasMsxHeader: boolean,
  bytes?: Uint8Array
): VirtualFileKind {
  if (/\.(BAS|LDR)$/i.test(normalizedName)) return 'bas';
  if (/\.(TXT|DOC|MD|NFO|ME)$/i.test(normalizedName)) return 'text';
  if (NON_EXECUTABLE_ASSET_EXT_RE.test(normalizedName)) return 'data';
  if (
    hasMsxHeader ||
    /\.(BIN|ROM|MX1|MX2|SC[0-8A-C]|SR[5-8A-C]|GE[5-8A-C]|GRP|PIC|SPR|CHR|MUS|BGM|MGS|OVL|COM|TSR|OBJ|ML)$/i.test(
      normalizedName
    )
  ) {
    return 'bin';
  }
  // Recognize tokenized MSX-BASIC programs saved without a .BAS extension (e.g. extensionless or .PRG)
  if (bytes && isTokenizedBasic(bytes)) {
    return 'bas';
  }
  return 'data';
}

export function detectMsxScreenModeFromFilename(rawName: string): number | null {
  const m = normalizeBinFilename(rawName).match(/\.(?:SC|SR|GE)([2-8A-C])$/i);
  if (!m) return null;
  const ch = m[1].toUpperCase();
  if (ch === 'A') return 10;
  if (ch === 'B') return 11;
  if (ch === 'C') return 12;
  return parseInt(ch, 10);
}

/**
 * Parses an uploaded or extracted file buffer into a VirtualBinFile entry.
 * Recognizes the standard MSX BSAVE/BLOAD 7-byte header:
 *   [0]    = 0xFE (magic)
 *   [1..2] = start address (little-endian uint16)
 *   [3..4] = end address   (little-endian uint16)
 *   [5..6] = exec address  (little-endian uint16)
 *   [7..]  = raw machine code / data bytes
 *
 * Raw binaries and BASIC/data/text files without a 0xFE header are also accepted
 * gracefully and stored on the virtual disk for BLOAD, LOAD, RUN, MERGE, and OPEN.
 */
export function parseBinFile(
  rawName: string,
  data: Uint8Array,
  relativePath?: string
): VirtualBinFile {
  const name = normalizeBinFilename(rawName) || 'PROGRAM.BIN';
  const bytes = new Uint8Array(data);
  const isTextExt = /\.(BAS|LDR|TXT|DOC|MD|NFO|ME)$/i.test(name);
  const isNonExecAsset = NON_EXECUTABLE_ASSET_EXT_RE.test(name);

  if (!isTextExt && !isNonExecAsset && bytes.length >= 7 && bytes[0] === 0xfe) {
    const startAddr = bytes[1] | (bytes[2] << 8);
    const endAddr = bytes[3] | (bytes[4] << 8);
    const execAddr = bytes[5] | (bytes[6] << 8);
    const available = bytes.length - 7;
    const isMsxScreenExt = /\.(SC[0-8A-C]|SR[5-8A-C]|GE[5-8A-C])$/i.test(name);
    const isExactRawVramSize =
      bytes.length === 0x4000 ||
      bytes.length === 0x8000 ||
      bytes.length === 54272 ||
      bytes.length === 0x10000;
    const isWrapped64k = startAddr === 0x0000 && endAddr === 0x0000 && available >= 0x1000;
    const expected = isWrapped64k
      ? available
      : endAddr >= startAddr
        ? endAddr - startAddr + 1
        : -1;
    // Standard MSX BSAVE VRAM dumps (e.g. BSAVE "msx5.SCA",&H0000,&HFA9F,S) start at 0x0000
    // with any execAddr (MSX BSAVE without 4th arg may leave non-zero execAddr), even when
    // padded to a 64KB (0x10000) or 54272B disk container.
    const isVramBsaveHeader =
      (startAddr === 0x0000 && (endAddr >= 0x1000 || isWrapped64k)) ||
      (isMsxScreenExt && expected >= 0x1000);
    const plausibleHeader =
      expected > 0 &&
      (!isExactRawVramSize ||
        isVramBsaveHeader ||
        (expected <= available && expected >= available - 256));

    if (plausibleHeader) {
      const payloadLength = Math.min(available, expected);
      return {
        name,
        relativePath,
        fileKind: classifyVirtualFileKind(name, true),
        bytes,
        hasMsxHeader: true,
        startAddr,
        endAddr,
        execAddr,
        payloadOffset: 7,
        payloadLength,
      };
    }
  }

  const isRomExt = /\.(ROM|MX1|MX2)$/i.test(name);
  if (!isTextExt && isRomExt) {
    const hasAbAt0 = bytes.length >= 16 && bytes[0] === 0x41 && bytes[1] === 0x42;
    const hasAbAt4000 =
      bytes.length >= 0x4010 && bytes[0x4000] === 0x41 && bytes[0x4001] === 0x42;

    if (bytes.length > 0x10000) {
      const romHeaderOffset = hasAbAt0 ? 0 : hasAbAt4000 ? 0x4000 : -1;
      const initAddr =
        romHeaderOffset >= 0
          ? bytes[romHeaderOffset + 2] | (bytes[romHeaderOffset + 3] << 8)
          : 0x4000;
      const detected = detectMegaRomMapper(bytes);
      return {
        name,
        relativePath,
        fileKind: 'bin',
        bytes,
        hasMsxHeader: false,
        isRom: true,
        romKind: 'megarom',
        isMegaRom: true,
        megaRomMapper: detected.mapper,
        megaRomMapperLabel: detected.label,
        megaRomDetectionReason: detected.reason,
        romHeaderOffset,
        startAddr: 0x4000,
        endAddr: 0xbfff,
        execAddr: initAddr || (romHeaderOffset === 0x4000 ? 0x8000 : 0x4000),
        payloadOffset: 0,
        payloadLength: bytes.length,
      };
    }

    if (bytes.length > 0x8000) {
      // >32KB..64KB ROM: either a plain 48KB/64KB ROM (AB header at file offset 0x4000 -> Page 1)
      // or a 40KB/48KB/56KB/64KB MegaROM (AB header at file offset 0x0000 -> Page 1 &H4000,
      // e.g. 56KB = 57344B = 7x8KB trimmed MegaROM with INIT >= &H4000).
      const initAt4000 = hasAbAt4000 ? bytes[0x4002] | (bytes[0x4003] << 8) : 0;
      const initAt0 = hasAbAt0 ? bytes[2] | (bytes[3] << 8) : 0;
      const stmtAt0 = hasAbAt0 ? bytes[4] | (bytes[5] << 8) : 0;
      const devAt0 = hasAbAt0 ? bytes[6] | (bytes[7] << 8) : 0;
      const textAt0 = hasAbAt0 ? bytes[8] | (bytes[9] << 8) : 0;
      const hasPage1Or2EntryAt0 =
        (initAt0 >= 0x4000 && initAt0 < 0xc000) ||
        (initAt0 === 0 &&
          ((stmtAt0 >= 0x4000 && stmtAt0 < 0xc000) ||
            (devAt0 >= 0x4000 && devAt0 < 0xc000) ||
            (textAt0 >= 0x4000 && textAt0 < 0xc000)));
      const hasValidPlainHeaderAt4000 =
        hasAbAt4000 && (!hasAbAt0 || (initAt4000 >= 0x4000 && initAt4000 < 0xc000));

      if (hasValidPlainHeaderAt4000) {
        return {
          name,
          relativePath,
          fileKind: 'bin',
          bytes,
          hasMsxHeader: false,
          isRom: true,
          romKind: bytes.length <= 0xc000 ? 'rom48' : 'rom64',
          isMegaRom: false,
          romHeaderOffset: 0x4000,
          startAddr: 0x0000,
          endAddr: Math.min(0xffff, bytes.length - 1),
          execAddr: initAt4000 || 0x4010,
          payloadOffset: 0,
          payloadLength: bytes.length,
        };
      }
      if (hasAbAt0) {
        if (hasPage1Or2EntryAt0) {
          // >32KB..64KB ROM with "AB" at offset 0 and Page 1/2 entry vector (&H4000..&HBFFF)
          // maps file offset 0 at &H4000 and exceeds 32KB (Page 1+2), so it is a MegaROM.
          const detected = detectMegaRomMapper(bytes);
          return {
            name,
            relativePath,
            fileKind: 'bin',
            bytes,
            hasMsxHeader: false,
            isRom: true,
            romKind: 'megarom',
            isMegaRom: true,
            megaRomMapper: detected.mapper,
            megaRomMapperLabel: detected.label,
            megaRomDetectionReason: detected.reason,
            romHeaderOffset: 0,
            startAddr: 0x4000,
            endAddr: 0xbfff,
            execAddr: initAt0 || 0x4000,
            payloadOffset: 0,
            payloadLength: bytes.length,
          };
        }
        return {
          name,
          relativePath,
          fileKind: 'bin',
          bytes,
          hasMsxHeader: false,
          isRom: true,
          romKind: bytes.length <= 0xc000 ? 'rom48' : 'rom64',
          isMegaRom: false,
          romHeaderOffset: 0,
          startAddr: 0x0000,
          endAddr: Math.min(0xffff, bytes.length - 1),
          execAddr: initAt0 || 0x0010,
          payloadOffset: 0,
          payloadLength: bytes.length,
        };
      }
    } else if (hasAbAt0) {
      // 8KB / 16KB / 32KB standard MSX cartridge ROM with "AB" at file offset 0x0000
      const initAddr = bytes[2] | (bytes[3] << 8);
      const stmtAddr = bytes[4] | (bytes[5] << 8);
      const devAddr = bytes[6] | (bytes[7] << 8);
      const textAddr = bytes[8] | (bytes[9] << 8);
      const primaryVec = initAddr || textAddr || stmtAddr || devAddr;
      let startAddr = 0x4000;
      if (bytes.length <= 0x4000) {
        if (primaryVec >= 0x8000 && primaryVec < 0xc000) {
          startAddr = 0x8000;
        } else if (primaryVec > 0x0000 && primaryVec < 0x4000) {
          startAddr = 0x0000;
        }
      } else if (primaryVec > 0x0000 && primaryVec < 0x4000) {
        startAddr = 0x0000;
      }
      const endAddr = Math.min(0xffff, startAddr + Math.max(0, bytes.length - 1));
      const romKind: VirtualRomKind =
        bytes.length <= 0x2000 ? 'rom8' : bytes.length <= 0x4000 ? 'rom16' : 'rom32';
      return {
        name,
        relativePath,
        fileKind: 'bin',
        bytes,
        hasMsxHeader: false,
        isRom: true,
        romKind,
        isMegaRom: false,
        romHeaderOffset: 0,
        startAddr,
        endAddr,
        execAddr: initAddr || startAddr,
        payloadOffset: 0,
        payloadLength: bytes.length,
      };
    } else if (hasAbAt4000) {
      // 32KB cartridge ROM with "AB" header at file offset 0x4000:
      // - Page 0+1 (0x0000..0x7FFF, "AB" at 0x4000) when vectors point into 0x4000..0x7FFF
      // - Page 1+2 (0x4000..0xBFFF, "AB" at 0x8000) otherwise
      const initAddr = bytes[0x4002] | (bytes[0x4003] << 8);
      const stmtAddr = bytes[0x4004] | (bytes[0x4005] << 8);
      const devAddr = bytes[0x4006] | (bytes[0x4007] << 8);
      const textAddr = bytes[0x4008] | (bytes[0x4009] << 8);
      const primaryVec = initAddr || textAddr || stmtAddr || devAddr;
      const isPage01 = primaryVec >= 0x4000 && primaryVec < 0x8000;
      const startAddr = isPage01 ? 0x0000 : 0x4000;
      const endAddr = Math.min(0xffff, startAddr + Math.max(0, bytes.length - 1));
      const fallbackExec = isPage01 ? 0x4000 : 0x8000;
      return {
        name,
        relativePath,
        fileKind: 'bin',
        bytes,
        hasMsxHeader: false,
        isRom: true,
        romKind: 'rom32',
        isMegaRom: false,
        romHeaderOffset: 0x4000,
        startAddr,
        endAddr,
        execAddr: initAddr || fallbackExec,
        payloadOffset: 0,
        payloadLength: bytes.length,
      };
    }

    // .ROM / .MX1 / .MX2 <= 64KB without an MSX "AB" header at 0x0000 or 0x4000:
    // likely a non-MSX platform ROM (e.g. Sega Master System, ColecoVision, system/firmware ROM)
    // or a non-standard headerless image that cannot boot as a standard MSX cartridge.
    let unrecognizedRomReason =
      'MSX カートリッジROM の "AB" ヘッダが &H0000 / &H4000 に見つかりません（他機種向けROMまたは特殊フォーマット）';
    if (bytes.length >= 0x7ff8) {
      const tmr = String.fromCharCode(
        bytes[0x7ff0],
        bytes[0x7ff1],
        bytes[0x7ff2],
        bytes[0x7ff3],
        bytes[0x7ff4],
        bytes[0x7ff5],
        bytes[0x7ff6],
        bytes[0x7ff7]
      );
      if (tmr === 'TMR SEGA') {
        unrecognizedRomReason =
          'Sega Master System / Game Gear 用 ROM ("TMR SEGA" ヘッダ検出) のため MSX では起動できません';
      }
    }
    if (bytes.length >= 2 && bytes[0] === 0x43 && bytes[1] === 0x44) {
      unrecognizedRomReason =
        'MSX SUB-ROM / 拡張ROM ("CD" ヘッダ) のため単独のカートリッジとしては起動できません';
    }
    const startAddr = DEFAULT_RAW_LOAD_ADDR;
    const endAddr = Math.min(0xffff, startAddr + Math.max(0, bytes.length - 1));
    return {
      name,
      relativePath,
      fileKind: 'bin',
      bytes,
      hasMsxHeader: false,
      unrecognizedRomReason,
      startAddr,
      endAddr,
      execAddr: startAddr,
      payloadOffset: 0,
      payloadLength: bytes.length,
    };
  }

  if (!isTextExt && /\.COM$/i.test(name)) {
    const startAddr = 0x0100;
    const endAddr = Math.min(0xf0ff, startAddr + Math.max(0, bytes.length - 1));
    return {
      name,
      relativePath,
      fileKind: 'bin',
      bytes,
      hasMsxHeader: false,
      isCom: true,
      startAddr,
      endAddr,
      execAddr: startAddr,
      payloadOffset: 0,
      payloadLength: bytes.length,
    };
  }

  if (!isTextExt && /\.TSR$/i.test(name)) {
    const startAddr = 0x4000;
    const endAddr = Math.min(0x7fff, startAddr + Math.max(0, bytes.length - 1));
    return {
      name,
      relativePath,
      fileKind: 'bin',
      bytes,
      hasMsxHeader: false,
      isTsr: true,
      startAddr,
      endAddr,
      execAddr: startAddr,
      payloadOffset: 0,
      payloadLength: bytes.length,
    };
  }

  const startAddr = DEFAULT_RAW_LOAD_ADDR;
  const endAddr = (startAddr + Math.max(0, bytes.length - 1)) & 0xffff;
  return {
    name,
    relativePath,
    fileKind: classifyVirtualFileKind(name, false, bytes),
    bytes,
    hasMsxHeader: false,
    startAddr,
    endAddr,
    execAddr: startAddr,
    payloadOffset: 0,
    payloadLength: bytes.length,
  };
}

/**
 * Checks whether decoded text looks like a numbered MSX BASIC source program.
 */
export function looksLikeBasicSource(text: string): boolean {
  const lines = text.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length === 0) return false;
  let numbered = 0;
  const sampleCount = Math.min(lines.length, 12);
  for (let i = 0; i < sampleCount; i++) {
    if (/^\s*\d{1,5}\s+\S/.test(lines[i])) {
      numbered++;
    }
  }
  return numbered >= Math.min(2, sampleCount);
}

const MAIN_BAS_PRIORITY: string[] = [
  'AUTOEXEC.BAS',
  'MAIN.BAS',
  'START.BAS',
  'BOOT.BAS',
  'LOADER.BAS',
  'LOAD.BAS',
  'MENU.BAS',
  'TITLE.BAS',
  'OPENING.BAS',
  'GAME.BAS',
  'RUN.BAS',
  'INIT.BAS',
  'EXEC.BAS',
  'DEMO.BAS',
  'INDEX.BAS',
  'PLAY.BAS',
];

const MAIN_BIN_PRIORITY: string[] = [
  'AUTOEXEC.BIN',
  'MAIN.BIN',
  'START.BIN',
  'BOOT.BIN',
  'LOADER.BIN',
  'GAME.BIN',
  'RUN.BIN',
  'TITLE.BIN',
  'MENU.BIN',
];

const NON_CODE_DOC_RE =
  /^(README|READ_ME|MANUAL|INSTRUCTIONS?|GUIDE|HELP|NOTES?|CREDITS?|ABOUT|FAQ|LICENSE|LICENCE|HISTORY|CHANGELOG|DOC|DOCS|INFO|HOWTO)(\.|$)/i;

/**
 * Selects the most likely main MSX BASIC entry file from a batch of loaded/extracted files.
 * Priority:
 *  1. AUTOEXEC.BAS
 *  2. MAIN.BAS / START.BAS / BOOT.BAS / LOADER.BAS / MENU.BAS / TITLE.BAS / OPENING.BAS / GAME.BAS / RUN.BAS / INIT.BAS
 *  3. .BAS matching archiveBaseName (e.g. STAR.ZIP -> STAR.BAS)
 *  4. Root .BAS loader containing RUN/LOAD/CHAIN/MERGE "..." that is not itself chained by another .BAS
 *  5. Root .BAS loader containing BLOAD "..." that is not itself chained by another .BAS
 *  6. Any .BAS loader containing RUN/LOAD/CHAIN/MERGE/BLOAD "..."
 *  7. Largest non-empty .BAS file
 *  8. Any .TXT file that looks like numbered MSX BASIC code (excluding README/MANUAL/INSTRUCTIONS)
 */
export function selectMainBasicFile(
  files: VirtualBinFile[],
  archiveBaseName?: string
): VirtualBinFile | null {
  const allBasFiles = files.filter(
    (f) => f.fileKind === 'bas' && !NON_EXECUTABLE_ASSET_EXT_RE.test(f.name)
  );

  if (allBasFiles.length > 0) {
    const decodedMap = new Map<VirtualBinFile, string>();
    for (const f of allBasFiles) {
      decodedMap.set(f, decodeBasicBuffer(f.bytes));
    }
    const nonEmptyBas = allBasFiles.filter((f) => (decodedMap.get(f) ?? '').trim().length > 0);
    const basFiles = nonEmptyBas.length > 0 ? nonEmptyBas : allBasFiles;

    for (const priorityName of MAIN_BAS_PRIORITY) {
      const match = basFiles.find((f) => f.name === priorityName);
      if (match) return match;
    }

    if (basFiles.length === 1) {
      return basFiles[0];
    }

    if (archiveBaseName) {
      const targetStem = normalizeBinFilename(archiveBaseName).replace(/\.(ZIP|LZH|LHA|DSK|CAS|WAV)$/i, '');
      const stemMatch = basFiles.find(
        (f) => f.name.replace(/\.(BAS|LDR)$/i, '') === targetStem
      );
      if (stemMatch) return stemMatch;
    }

    // Analyze which .BAS files are referenced as targets by other .BAS files (via RUN/LOAD/CHAIN/MERGE)
    const referencedTargets = new Set<string>();
    const chainLoaders: VirtualBinFile[] = [];
    const bloadLoaders: VirtualBinFile[] = [];

    for (const f of basFiles) {
      const txt = decodedMap.get(f) ?? '';
      let chainsBas = false;
      const chainRe = /\b(?:RUN|LOAD|CHAIN(?:\s+MERGE)?|MERGE)\s*"([^"]+)"/gi;
      let m: RegExpExecArray | null;
      while ((m = chainRe.exec(txt)) !== null) {
        const target = normalizeBinFilename(m[1]);
        if (target && target !== f.name) {
          referencedTargets.add(target);
          if (!target.includes('.')) {
            referencedTargets.add(`${target}.BAS`);
            referencedTargets.add(`${target}.LDR`);
          }
          chainsBas = true;
        }
      }
      if (chainsBas) {
        chainLoaders.push(f);
      } else if (/\bBLOAD\s*"[^"]+"/i.test(txt)) {
        bloadLoaders.push(f);
      }
    }

    // Prefer a root chain-loader that isn't itself called by another .BAS file
    const rootChainLoader = chainLoaders.find((f) => !referencedTargets.has(f.name));
    if (rootChainLoader) return rootChainLoader;

    // Next prefer a root BLOAD loader that isn't called by another .BAS file
    const rootBloadLoader = bloadLoaders.find((f) => !referencedTargets.has(f.name));
    if (rootBloadLoader) return rootBloadLoader;

    if (chainLoaders.length > 0) return chainLoaders[0];
    if (bloadLoaders.length > 0) return bloadLoaders[0];

    // Fallback: largest .BAS file
    return [...basFiles].sort((a, b) => b.bytes.length - a.bytes.length)[0];
  }

  // Fallback: check .txt files that look like numbered MSX BASIC programs
  const txtCandidates = files.filter(
    (f) => f.fileKind === 'text' && /\.TXT$/i.test(f.name) && !NON_CODE_DOC_RE.test(f.name)
  );
  for (const f of txtCandidates) {
    const txt = decodeTextBuffer(f.bytes);
    if (looksLikeBasicSource(txt)) {
      return f;
    }
  }

  return null;
}

const MSX_DIR_RE = /(?:^|\/)msx[12tr+_a-z0-9-]*(?:\/|$)/i;
const NON_MSX_DIR_RE =
  /(?:^|\/)(?:pc-?6001|pc-?6601|p6(?:mk2|sr)?|pc-?8001|pc-?8801|pc-?98|mz-?\d+|x1|x68k|fm-?7|fm-?77|fm-?8|sg-?1000|sc-?3000|coleco|pasopia|pv-?1000|pv-?2000|fp-?1100|sord|m5|smc-?777|jr-?\d+|scv|gb|gbc|gba|nes|fc|sfc|md|pce|web|js|html)(?:\/|$)/i;

/**
 * Scores how likely a virtual disk entry belongs to MSX (rather than another
 * retro platform such as PC-6001/MZ-700/SG-1000 bundled in a multi-platform ZIP).
 * Higher scores indicate stronger MSX compatibility.
 */
export function scoreMsxFileCandidate(file: VirtualBinFile): number {
  let score = 0;

  if (file.relativePath) {
    const normPath = file.relativePath.replace(/\\/g, '/');
    const lastSlash = normPath.lastIndexOf('/');
    const dirPart = lastSlash >= 0 ? normPath.slice(0, lastSlash + 1) : '';
    if (dirPart) {
      if (MSX_DIR_RE.test(dirPart)) {
        score += 100;
      } else if (NON_MSX_DIR_RE.test(dirPart)) {
        score -= 100;
      }
    }
  }

  if (file.isRom) {
    // Standard MSX cartridge ROM sizes are exact multiples of 8KB (8KB, 16KB, 32KB, 48KB, 64KB, 128KB...)
    if (file.bytes.length >= 0x2000 && file.bytes.length % 0x2000 === 0) {
      score += 30;
    }
    const off = file.romHeaderOffset ?? -1;
    if (off >= 0 && file.bytes.length >= off + 16) {
      const headerAddr = (file.startAddr + off) & 0xffff;
      const initAddr = file.bytes[off + 2] | (file.bytes[off + 3] << 8);
      if (initAddr >= headerAddr + 4 && initAddr < headerAddr + 10) {
        // 4-byte "AB" + INIT header (e.g. NEC PC-6001 ROM with INIT=&H4004) overlaps MSX STMT/DEV/TEXT slots
        score -= 40;
      } else if (initAddr === 0 || initAddr >= headerAddr + 16) {
        score += 25;
      }
      // MSX 16-byte ROM header reserves bytes +10..+15 as 0x00
      let reservedAllZero = true;
      for (let i = 10; i < 16; i++) {
        if (file.bytes[off + i] !== 0) {
          reservedAllZero = false;
          break;
        }
      }
      if (reservedAllZero) {
        score += 20;
      }
    }
  }

  return score;
}

/**
 * Selects the best binary entry file when an archive contains only .BIN files (no .BAS).
 * Prefers named entry binaries and genuine RAM-executable MSX 0xFE binaries over VRAM dumps.
 */
export function selectMainBinFile(
  files: VirtualBinFile[],
  archiveBaseName?: string
): VirtualBinFile | null {
  const bins = files.filter(
    (f) => f.fileKind === 'bin' && !NON_EXECUTABLE_ASSET_EXT_RE.test(f.name) && !f.unrecognizedRomReason
  );
  if (bins.length === 0) return null;

  for (const priorityName of MAIN_BIN_PRIORITY) {
    const match = bins.find((f) => f.name === priorityName);
    if (match) return match;
  }

  if (archiveBaseName) {
    const targetStem = normalizeBinFilename(archiveBaseName).replace(/\.(ZIP|LZH|LHA|DSK|CAS|WAV)$/i, '');
    const stemMatch = bins.find((f) => f.name.replace(/\.[^.]+$/, '') === targetStem);
    if (stemMatch) return stemMatch;
  }

  // Prefer MSX cartridge ROMs (.ROM/.MX1/.MX2, standard ROMs and MegaROMs),
  // ranking genuine MSX ROMs ahead of non-MSX .ROM files in multi-platform archives.
  const standardRoms = bins
    .filter((f) => f.isRom && !f.isMegaRom)
    .sort((a, b) => scoreMsxFileCandidate(b) - scoreMsxFileCandidate(a));
  if (standardRoms.length > 0) {
    return standardRoms[0];
  }
  const megaRoms = bins
    .filter((f) => f.isRom && f.isMegaRom)
    .sort((a, b) => scoreMsxFileCandidate(b) - scoreMsxFileCandidate(a));
  if (megaRoms.length > 0) {
    return megaRoms[0];
  }

  // Prefer MSX-DOS .COM executables
  const comFiles = bins.filter((f) => f.isCom);
  if (comFiles.length > 0) {
    return comFiles[0];
  }

  // Prefer genuine RAM-executable MSX 0xFE binaries (startAddr >= 0x4000, valid execAddr)
  const ramExecutables = bins.filter(
    (f) =>
      f.hasMsxHeader &&
      detectMsxScreenModeFromFilename(f.name) === null &&
      f.startAddr >= 0x4000 &&
      f.execAddr >= f.startAddr &&
      f.execAddr <= f.endAddr
  );
  if (ramExecutables.length > 0) {
    return ramExecutables[0];
  }

  const anyRoms = bins
    .filter((f) => f.isRom)
    .sort((a, b) => scoreMsxFileCandidate(b) - scoreMsxFileCandidate(a));
  if (anyRoms.length > 0) {
    return anyRoms[0];
  }

  const nonScreenWithHeader = bins.filter(
    (f) => f.hasMsxHeader && detectMsxScreenModeFromFilename(f.name) === null && f.startAddr > 0
  );
  if (nonScreenWithHeader.length > 0) {
    return nonScreenWithHeader[0];
  }

  const screenImages = bins.filter((f) => detectMsxScreenModeFromFilename(f.name) !== null);
  if (screenImages.length > 0) {
    return screenImages[0];
  }

  const withHeader = bins.filter((f) => f.hasMsxHeader);
  if (withHeader.length > 0) return withHeader[0];
  return [...bins].sort((a, b) => b.bytes.length - a.bytes.length)[0];
}

/**
 * Builds a standard MSX BSAVE/BLOAD binary with 0xFE header from RAM bytes.
 */
export function buildMsxBinBytes(
  startAddr: number,
  payload: Uint8Array,
  execAddr?: number
): Uint8Array {
  const start = startAddr & 0xffff;
  const end = (start + Math.max(0, payload.length - 1)) & 0xffff;
  const exec = (execAddr ?? start) & 0xffff;
  const out = new Uint8Array(7 + payload.length);
  out[0] = 0xfe;
  out[1] = start & 0xff;
  out[2] = (start >> 8) & 0xff;
  out[3] = end & 0xff;
  out[4] = (end >> 8) & 0xff;
  out[5] = exec & 0xff;
  out[6] = (exec >> 8) & 0xff;
  out.set(payload, 7);
  return out;
}

/**
 * Formats a 16-bit address in MSX BASIC hexadecimal notation (e.g. &HC000).
 */
export function formatHex16(addr: number): string {
  return `&H${(addr & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
}

/**
 * Generates a built-in demo MSX machine-code .BIN file ("DEMO.BIN") at &HC000:
 *   - Prints "Z80 OK!\r\n" via MSX BIOS CHPUT (&H00A2)
 *   - Doubles the integer argument passed in HL (ADD HL, HL) and returns it
 */
export function createDemoBinFile(): VirtualBinFile {
  const code = new Uint8Array([
    0xe5,             // C000: PUSH HL
    0x11, 0x11, 0xc0, // C001: LD DE, &HC011
    0x1a,             // C004: LD A, (DE)
    0xb7,             // C005: OR A
    0x28, 0x06,       // C006: JR Z, &HC00E
    0xcd, 0xa2, 0x00, // C008: CALL &H00A2 (CHPUT)
    0x13,             // C00B: INC DE
    0x18, 0xf6,       // C00C: JR &HC004
    0xe1,             // C00E: POP HL
    0x29,             // C00F: ADD HL, HL
    0xc9,             // C010: RET
    // C011: "Z80 OK!\r\n\0"
    0x5a, 0x38, 0x30, 0x20, 0x4f, 0x4b, 0x21, 0x0d, 0x0a, 0x00,
  ]);
  const full = buildMsxBinBytes(0xc000, code, 0xc000);
  return parseBinFile('DEMO.BIN', full);
}
