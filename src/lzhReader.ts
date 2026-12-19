export interface ExtractedLzhEntry {
  /** Original relative path inside the archive (forward-slash normalized). */
  path: string;
  /** Basename of the file (without directory prefix). */
  name: string;
  /** Uncompressed raw bytes of the file. */
  bytes: Uint8Array;
}

const THRESHOLD = 3;
const UCHAR_MAX = 255;
const MAXMATCH = 256;
const NC = UCHAR_MAX + MAXMATCH + 2 - THRESHOLD; // 510
const CBIT = 9;
const CODE_BIT = 16;
const NT = CODE_BIT + 3; // 19
const TBIT = 5;

interface LhMethodParams {
  dicBit: number;
  pBit: number;
  np: number;
}

const LH_METHODS: Record<string, LhMethodParams> = {
  '-lh4-': { dicBit: 12, pBit: 4, np: 14 },
  '-lh5-': { dicBit: 13, pBit: 4, np: 14 },
  '-lh6-': { dicBit: 15, pBit: 5, np: 16 },
  '-lh7-': { dicBit: 16, pBit: 5, np: 17 },
};

const STORED_METHODS = new Set(['-lh0-', '-lz4-', '-pm0-']);

function isAsciiMethodId(bytes: Uint8Array, offset: number): boolean {
  if (offset + 5 > bytes.byteLength) return false;
  if (bytes[offset] !== 0x2d || bytes[offset + 4] !== 0x2d) return false;
  for (let i = 1; i <= 3; i++) {
    const ch = bytes[offset + i];
    const isAlphaNum =
      (ch >= 0x30 && ch <= 0x39) ||
      (ch >= 0x41 && ch <= 0x5a) ||
      (ch >= 0x61 && ch <= 0x7a);
    if (!isAlphaNum) return false;
  }
  return true;
}

function readAsciiMethod(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
    bytes[offset + 4]
  ).toLowerCase();
}

function computeHeaderChecksum(bytes: Uint8Array, start: number, length: number): number {
  let sum = 0;
  const end = Math.min(bytes.byteLength, start + length);
  for (let i = start; i < end; i++) {
    sum = (sum + bytes[i]) & 0xff;
  }
  return sum;
}

/**
 * Checks whether a buffer starts with a valid LZH (LHA) archive header (Level 0, 1, or 2).
 */
export function isLzhBuffer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 22) return false;
  if (!isAsciiMethodId(bytes, 2)) return false;

  const level = bytes[20];
  if (level === 0 || level === 1) {
    const headerSize = bytes[0];
    if (headerSize < 21 || 2 + headerSize > bytes.byteLength) return false;
    const expectedSum = bytes[1];
    const actualSum = computeHeaderChecksum(bytes, 2, headerSize);
    return actualSum === expectedSum;
  }
  if (level === 2) {
    const totalHeaderSize = bytes[0] | (bytes[1] << 8);
    return totalHeaderSize >= 26 && totalHeaderSize <= bytes.byteLength;
  }
  return false;
}

function decodeLzhBytes(rawBytes: Uint8Array): string {
  // Replace LHA directory separator (0xFF) with '/' (safe for Shift-JIS since 0xFF is never a valid SJIS byte)
  const sanitized = new Uint8Array(rawBytes.length);
  for (let i = 0; i < rawBytes.length; i++) {
    sanitized[i] = rawBytes[i] === 0xff ? 0x2f : rawBytes[i];
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(sanitized);
  } catch {
    try {
      return new TextDecoder('shift_jis').decode(sanitized);
    } catch {
      return new TextDecoder('utf-8').decode(sanitized);
    }
  }
}

function shouldSkipArchiveEntry(normalizedPath: string): boolean {
  if (!normalizedPath || normalizedPath.endsWith('/')) return true;
  const segments = normalizedPath.split('/');
  for (const seg of segments) {
    if (!seg) continue;
    const upper = seg.toUpperCase();
    if (upper === '__MACOSX' || upper === '.DS_STORE' || upper === 'THUMBS.DB') {
      return true;
    }
    if (seg.startsWith('._')) {
      return true;
    }
  }
  return false;
}

/**
 * MSB-first bit reader for LHA compressed streams.
 */
class MsbBitReader {
  private src: Uint8Array;
  private pos = 0;
  private bitBuf = 0;
  private bitCount = 0;

  constructor(src: Uint8Array) {
    this.src = src;
  }

  private ensureBits(n: number): void {
    while (this.bitCount < n) {
      const nextByte = this.pos < this.src.length ? this.src[this.pos++] : 0;
      this.bitBuf = ((this.bitBuf << 8) | nextByte) >>> 0;
      this.bitCount += 8;
    }
  }

  peekBits(n: number): number {
    if (n === 0) return 0;
    this.ensureBits(n);
    return (this.bitBuf >>> (this.bitCount - n)) & ((1 << n) - 1);
  }

  skipBits(n: number): void {
    if (n === 0) return;
    this.ensureBits(n);
    this.bitCount -= n;
    if (this.bitCount === 0) {
      this.bitBuf = 0;
    } else if (this.bitCount < 32) {
      this.bitBuf = (this.bitBuf & ((1 << this.bitCount) - 1)) >>> 0;
    }
  }

  getBits(n: number): number {
    if (n === 0) return 0;
    const val = this.peekBits(n);
    this.skipBits(n);
    return val;
  }
}

/**
 * Builds a canonical Huffman lookup table and overflow binary tree
 * following the standard LHA (Okumura/Yoshizaki) specification.
 */
function makeHuffmanTable(
  nchar: number,
  bitlen: Uint8Array,
  tableBits: number,
  table: Uint16Array,
  left: Uint16Array,
  right: Uint16Array
): void {
  const count = new Uint16Array(17);
  const weight = new Uint16Array(17);
  const start = new Uint16Array(18);

  for (let i = 0; i < nchar; i++) {
    const len = bitlen[i];
    if (len > 16) {
      throw new Error('LZH ハフマン符号長が不正です');
    }
    count[len]++;
  }

  start[1] = 0;
  for (let i = 1; i <= 16; i++) {
    start[i + 1] = (start[i] + (count[i] << (16 - i))) & 0xffff;
  }

  const jutbits = 16 - tableBits;
  for (let i = 1; i <= tableBits; i++) {
    start[i] >>>= jutbits;
    weight[i] = 1 << (tableBits - i);
  }
  for (let i = tableBits + 1; i <= 16; i++) {
    weight[i] = 1 << (16 - i);
  }

  const tableSize = 1 << tableBits;
  const clearStart = start[tableBits + 1] >>> jutbits;
  if (clearStart !== 0 && clearStart < tableSize) {
    table.fill(0, clearStart, tableSize);
  }

  let avail = nchar;
  const mask = 1 << (15 - tableBits);

  for (let ch = 0; ch < nchar; ch++) {
    const len = bitlen[ch];
    if (len === 0) continue;

    const nextCode = start[len] + weight[len];
    if (len <= tableBits) {
      if (nextCode > tableSize) {
        throw new Error('LZH ハフマンテーブルが破損しています');
      }
      for (let i = start[len]; i < nextCode; i++) {
        table[i] = ch;
      }
    } else {
      let k = start[len];
      const topIdx = k >>> jutbits;
      let node = table[topIdx];
      if (node === 0) {
        if (avail >= left.length) {
          throw new Error('LZH ハフマンツリーが破損しています');
        }
        left[avail] = 0;
        right[avail] = 0;
        node = avail++;
        table[topIdx] = node;
      }

      let steps = len - tableBits;
      while (steps > 1) {
        const goRight = (k & mask) !== 0;
        let next = goRight ? right[node] : left[node];
        if (next === 0) {
          if (avail >= left.length) {
            throw new Error('LZH ハフマンツリーが破損しています');
          }
          left[avail] = 0;
          right[avail] = 0;
          next = avail++;
          if (goRight) right[node] = next;
          else left[node] = next;
        }
        node = next;
        k = (k << 1) & 0xffff;
        steps--;
      }

      if ((k & mask) !== 0) {
        right[node] = ch;
      } else {
        left[node] = ch;
      }
    }

    start[len] = nextCode & 0xffff;
  }
}

/**
 * Decompresses LHA static-block LZSS + canonical Huffman streams (-lh4-, -lh5-, -lh6-, -lh7-).
 */
function decompressLhStatic(
  compressed: Uint8Array,
  originalSize: number,
  params: LhMethodParams
): Uint8Array {
  const out = new Uint8Array(originalSize);
  if (originalSize === 0) return out;

  const reader = new MsbBitReader(compressed);
  const { pBit, np } = params;

  const ptLen = new Uint8Array(Math.max(NT, np));
  const ptTable = new Uint16Array(256); // 8-bit lookup
  const ptLeft = new Uint16Array(Math.max(NT, np) * 2 + 16);
  const ptRight = new Uint16Array(Math.max(NT, np) * 2 + 16);

  const cLen = new Uint8Array(NC);
  const cTable = new Uint16Array(4096); // 12-bit lookup
  const cLeft = new Uint16Array(NC * 2 + 16);
  const cRight = new Uint16Array(NC * 2 + 16);

  const readPtLen = (nn: number, nbit: number, iSpecial: number): void => {
    const n = reader.getBits(nbit);
    if (n === 0) {
      const c = reader.getBits(nbit);
      ptLen.fill(0, 0, nn);
      ptTable.fill(c);
      return;
    }

    let i = 0;
    const limit = Math.min(n, nn);
    while (i < limit) {
      let c = reader.getBits(3);
      if (c === 7) {
        while (reader.getBits(1) === 1) {
          c++;
          if (c > 16) throw new Error('LZH 符号長データが破損しています');
        }
      }
      ptLen[i++] = c;
      if (i === iSpecial) {
        let zeros = reader.getBits(2);
        while (zeros-- > 0 && i < nn) {
          ptLen[i++] = 0;
        }
      }
    }
    while (i < nn) {
      ptLen[i++] = 0;
    }
    makeHuffmanTable(nn, ptLen, 8, ptTable, ptLeft, ptRight);
  };

  const readCLen = (): void => {
    const n = reader.getBits(CBIT);
    if (n === 0) {
      const c = reader.getBits(CBIT);
      cLen.fill(0, 0, NC);
      cTable.fill(c);
      return;
    }

    let i = 0;
    const limit = Math.min(n, NC);
    while (i < limit) {
      let c = ptTable[reader.peekBits(8)];
      if (c < NT) {
        reader.skipBits(ptLen[c]);
      } else {
        reader.skipBits(8);
        while (c >= NT) {
          c = reader.getBits(1) ? ptRight[c] : ptLeft[c];
        }
      }

      if (c <= 2) {
        let count: number;
        if (c === 0) {
          count = 1;
        } else if (c === 1) {
          count = reader.getBits(4) + 3;
        } else {
          count = reader.getBits(CBIT) + 20;
        }
        while (count-- > 0 && i < NC) {
          cLen[i++] = 0;
        }
      } else {
        cLen[i++] = c - 2;
      }
    }
    while (i < NC) {
      cLen[i++] = 0;
    }
    makeHuffmanTable(NC, cLen, 12, cTable, cLeft, cRight);
  };

  let blockSize = 0;

  const decodeC = (): number => {
    if (blockSize === 0) {
      blockSize = reader.getBits(16);
      if (blockSize === 0) return -1;
      readPtLen(NT, TBIT, 3);
      readCLen();
      readPtLen(np, pBit, -1);
    }
    blockSize--;

    let j = cTable[reader.peekBits(12)];
    if (j < NC) {
      reader.skipBits(cLen[j]);
    } else {
      reader.skipBits(12);
      while (j >= NC) {
        j = reader.getBits(1) ? cRight[j] : cLeft[j];
      }
    }
    return j;
  };

  const decodeP = (): number => {
    let j = ptTable[reader.peekBits(8)];
    if (j < np) {
      reader.skipBits(ptLen[j]);
    } else {
      reader.skipBits(8);
      while (j >= np) {
        j = reader.getBits(1) ? ptRight[j] : ptLeft[j];
      }
    }
    if (j !== 0) {
      j = (1 << (j - 1)) + reader.getBits(j - 1);
    }
    return j;
  };

  let outPos = 0;
  while (outPos < originalSize) {
    const c = decodeC();
    if (c < 0) break;

    if (c <= UCHAR_MAX) {
      out[outPos++] = c;
    } else {
      const matchLen = c - (UCHAR_MAX + 1 - THRESHOLD);
      const offset = decodeP();
      let srcIdx = outPos - offset - 1;
      for (let k = 0; k < matchLen && outPos < originalSize; k++) {
        out[outPos++] = srcIdx >= 0 ? out[srcIdx] : 0x20;
        srcIdx++;
      }
    }
  }

  return out;
}

interface ParsedExtendedHeaders {
  fileName?: string;
  dirName?: string;
  nextOffset: number;
  totalExtBytes: number;
}

function parseExtendedHeaders(
  bytes: Uint8Array,
  view: DataView,
  startOffset: number,
  initialExtSize: number
): ParsedExtendedHeaders {
  let cursor = startOffset;
  let extSize = initialExtSize;
  let totalExtBytes = 0;
  let fileName: string | undefined;
  let dirName: string | undefined;

  while (extSize > 0) {
    if (extSize < 3 || cursor + extSize > bytes.byteLength) {
      break;
    }
    const extType = bytes[cursor];
    const body = bytes.subarray(cursor + 1, cursor + extSize - 2);
    if (extType === 0x01) {
      fileName = decodeLzhBytes(body);
    } else if (extType === 0x02) {
      dirName = decodeLzhBytes(body);
    }
    const nextSize = view.getUint16(cursor + extSize - 2, true);
    cursor += extSize;
    totalExtBytes += extSize;
    extSize = nextSize;
  }

  return { fileName, dirName, nextOffset: cursor, totalExtBytes };
}

/**
 * Extracts all non-directory files from a standard LZH (LHA) archive.
 * Supports Level 0, Level 1, and Level 2 headers, Shift-JIS / UTF-8 filenames,
 * and -lh0- / -lz4- / -pm0- (stored) as well as -lh4- / -lh5- / -lh6- / -lh7- compression.
 */
export function extractLzhArchive(buffer: ArrayBuffer | Uint8Array): ExtractedLzhEntry[] {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 22) {
    throw new Error('LZH ファイルが破損しているかサイズが小さすぎます');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries: ExtractedLzhEntry[] = [];
  let pos = 0;

  while (pos < bytes.byteLength) {
    // End-of-archive marker (single 0x00 byte for level 0/1, or 0x0000 for level 2)
    if (bytes[pos] === 0) {
      if (pos + 1 >= bytes.byteLength || bytes[pos + 1] === 0) {
        break;
      }
      // Level 2 header with low byte 0 and high byte > 0: check method ID below
      if (!isAsciiMethodId(bytes, pos + 2)) {
        break;
      }
    }

    if (pos + 22 > bytes.byteLength || !isAsciiMethodId(bytes, pos + 2)) {
      if (entries.length > 0) break;
      throw new Error('有効な LZH アーカイブではありません（ヘッダが見つかりません）');
    }

    const method = readAsciiMethod(bytes, pos + 2);
    const field7Size = view.getUint32(pos + 7, true);
    const originalSize = view.getUint32(pos + 11, true);
    const headerLevel = bytes[pos + 20];

    let rawFileName = '';
    let rawDirName = '';
    let dataStart = 0;
    let compressedSize = 0;

    if (headerLevel === 0) {
      const headerSize = bytes[pos];
      if (headerSize < 21 || pos + 2 + headerSize > bytes.byteLength) {
        throw new Error('LZH レベル0ヘッダのサイズが不正です');
      }
      const nameLen = bytes[pos + 21];
      const nameEnd = Math.min(pos + 22 + nameLen, pos + 2 + headerSize);
      rawFileName = decodeLzhBytes(bytes.subarray(pos + 22, nameEnd));
      dataStart = pos + 2 + headerSize;
      compressedSize = field7Size;
    } else if (headerLevel === 1) {
      const headerSize = bytes[pos];
      if (headerSize < 25 || pos + 2 + headerSize > bytes.byteLength) {
        throw new Error('LZH レベル1ヘッダのサイズが不正です');
      }
      const nameLen = bytes[pos + 21];
      const nameEnd = Math.min(pos + 22 + nameLen, pos + 2 + headerSize);
      rawFileName = decodeLzhBytes(bytes.subarray(pos + 22, nameEnd));
      const baseEnd = pos + 2 + headerSize;
      const firstExtSize = view.getUint16(baseEnd - 2, true);
      const ext = parseExtendedHeaders(bytes, view, baseEnd, firstExtSize);
      if (ext.fileName) rawFileName = ext.fileName;
      if (ext.dirName) rawDirName = ext.dirName;
      dataStart = ext.nextOffset;
      compressedSize = Math.max(0, field7Size - ext.totalExtBytes);
    } else if (headerLevel === 2) {
      const totalHeaderSize = view.getUint16(pos, true);
      if (totalHeaderSize < 26 || pos + totalHeaderSize > bytes.byteLength) {
        throw new Error('LZH レベル2ヘッダのサイズが不正です');
      }
      const firstExtSize = view.getUint16(pos + 24, true);
      const ext = parseExtendedHeaders(bytes, view, pos + 26, firstExtSize);
      if (ext.fileName) rawFileName = ext.fileName;
      if (ext.dirName) rawDirName = ext.dirName;
      // Handle 1-byte padding quirk in some level-2 encoders by taking the larger offset
      dataStart = Math.max(pos + totalHeaderSize, ext.nextOffset);
      compressedSize = field7Size;
    } else {
      throw new Error(`未対応の LZH ヘッダレベル (${headerLevel}) です`);
    }

    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.byteLength) {
      throw new Error(`LZH データが途中で切れています（${rawFileName || method}）`);
    }

    pos = dataEnd;

    // Skip directory entries (-lhd-)
    if (method === '-lhd-') {
      continue;
    }

    const cleanDir = rawDirName
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '');
    const cleanFile = rawFileName.replace(/\\/g, '/').replace(/^\/+/, '');
    const normalizedPath = cleanDir ? `${cleanDir}/${cleanFile}` : cleanFile;

    if (shouldSkipArchiveEntry(normalizedPath)) {
      continue;
    }

    const compressedSlice = bytes.subarray(dataStart, dataEnd);
    let fileBytes: Uint8Array;

    if (STORED_METHODS.has(method)) {
      const len = Math.min(compressedSlice.byteLength, originalSize);
      fileBytes = new Uint8Array(compressedSlice.subarray(0, len));
    } else if (method in LH_METHODS) {
      fileBytes = decompressLhStatic(compressedSlice, originalSize, LH_METHODS[method]);
    } else {
      throw new Error(`未対応の LZH 圧縮方式 (${method}) です（${normalizedPath}）`);
    }

    const slashIdx = normalizedPath.lastIndexOf('/');
    const baseName = slashIdx >= 0 ? normalizedPath.slice(slashIdx + 1) : normalizedPath;
    if (!baseName) continue;

    entries.push({
      path: normalizedPath,
      name: baseName,
      bytes: fileBytes,
    });
  }

  return entries;
}
