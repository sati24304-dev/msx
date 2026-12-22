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
  // Trim trailing NUL padding produced by some legacy MSX/DOS LHA encoders
  let len = rawBytes.length;
  while (len > 0 && rawBytes[len - 1] === 0) {
    len--;
  }
  // Replace LHA directory separator (0xFF) with '/' (safe for Shift-JIS since 0xFF is never a valid SJIS byte)
  const sanitized = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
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
  table.fill(0, 0, tableSize);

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

/**
 * Precomputed static Huffman tables for -lh1- upper 6-bit position decoding
 * (standard Yoshizaki / Okumura LHarc 1.13 d_code and d_len tables).
 */
const { LH1_D_CODE, LH1_D_LEN } = (() => {
  const dCode = new Uint8Array(256);
  const dLen = new Uint8Array(256);
  const groups: Array<[number, number, number, number]> = [
    [0x00, 1, 3, 32],
    [0x01, 3, 4, 16],
    [0x04, 8, 5, 8],
    [0x0c, 12, 6, 4],
    [0x18, 24, 7, 2],
    [0x30, 16, 8, 1],
  ];
  let idx = 0;
  for (const [startSym, count, len, repeat] of groups) {
    for (let s = 0; s < count; s++) {
      for (let r = 0; r < repeat; r++) {
        dCode[idx] = startSym + s;
        dLen[idx] = len;
        idx++;
      }
    }
  }
  return { LH1_D_CODE: dCode, LH1_D_LEN: dLen };
})();

/**
 * Decompresses LHA -lh1- streams (LHarc 1.13 dynamic Huffman + 4KB LZSS).
 */
function decompressLh1(compressed: Uint8Array, originalSize: number): Uint8Array {
  const out = new Uint8Array(originalSize);
  if (originalSize === 0) return out;

  const reader = new MsbBitReader(compressed);
  const MAXMATCH_LH1 = 60;
  const N_CHAR = 256 - THRESHOLD + MAXMATCH_LH1 + 1; // 314
  const T = N_CHAR * 2 - 1; // 627
  const R = T - 1; // 626
  const MAX_FREQ = 0x8000;

  const freq = new Uint16Array(T + 1);
  const prnt = new Uint16Array(T + N_CHAR);
  const son = new Uint16Array(T);

  // Initialize adaptive Huffman tree
  for (let i = 0; i < N_CHAR; i++) {
    freq[i] = 1;
    son[i] = i + T;
    prnt[i + T] = i;
  }
  for (let i = 0, j = N_CHAR; j <= R; i += 2, j++) {
    freq[j] = freq[i] + freq[i + 1];
    son[j] = i;
    prnt[i] = j;
    prnt[i + 1] = j;
  }
  freq[T] = 0xffff;
  prnt[R] = 0;

  const reconst = (): void => {
    let j = 0;
    for (let i = 0; i < T; i++) {
      if (son[i] >= T) {
        freq[j] = (freq[i] + 1) >>> 1;
        son[j] = son[i];
        j++;
      }
    }
    for (let i = 0, jj = N_CHAR; jj < T; i += 2, jj++) {
      const f = freq[i] + freq[i + 1];
      freq[jj] = f;
      let k = jj - 1;
      while (k >= 0 && f < freq[k]) {
        k--;
      }
      k++;
      for (let m = jj; m > k; m--) {
        freq[m] = freq[m - 1];
        son[m] = son[m - 1];
      }
      freq[k] = f;
      son[k] = i;
    }
    for (let i = 0; i < T; i++) {
      const k = son[i];
      if (k >= T) {
        prnt[k] = i;
      } else {
        prnt[k] = i;
        prnt[k + 1] = i;
      }
    }
  };

  const update = (sym: number): void => {
    if (freq[R] === MAX_FREQ) {
      reconst();
    }
    let node = prnt[sym + T];
    do {
      const k = ++freq[node];
      let l = node + 1;
      if (k > freq[l]) {
        while (k > freq[++l]) {
          // Sentinel freq[T] = 0xffff terminates loop
        }
        l--;
        freq[node] = freq[l];
        freq[l] = k;

        const i = son[node];
        prnt[i] = l;
        if (i < T) prnt[i + 1] = l;

        const j = son[l];
        son[l] = i;
        prnt[j] = node;
        if (j < T) prnt[j + 1] = node;

        son[node] = j;
        node = l;
      }
      node = prnt[node];
    } while (node !== 0);
  };

  const decodeChar = (): number => {
    let c = son[R];
    while (c < T) {
      c += reader.getBits(1);
      c = son[c];
    }
    c -= T;
    update(c);
    return c;
  };

  const decodePosition = (): number => {
    let i = reader.getBits(8);
    const upper = LH1_D_CODE[i] << 6;
    let extraBits = LH1_D_LEN[i] - 2;
    while (extraBits-- > 0) {
      i = (i << 1) | reader.getBits(1);
    }
    return upper | (i & 0x3f);
  };

  let outPos = 0;
  while (outPos < originalSize) {
    const c = decodeChar();
    if (c < 256) {
      out[outPos++] = c;
    } else {
      const matchLen = c - 256 + THRESHOLD;
      const offset = decodePosition();
      let srcIdx = outPos - offset - 1;
      for (let k = 0; k < matchLen && outPos < originalSize; k++) {
        out[outPos++] = srcIdx >= 0 ? out[srcIdx] : 0x20;
        srcIdx++;
      }
    }
  }

  return out;
}

/**
 * Decompresses LArc -lz5- streams (4KB LZSS with LSB-first flag bytes).
 */
function decompressLz5(compressed: Uint8Array, originalSize: number): Uint8Array {
  const out = new Uint8Array(originalSize);
  if (originalSize === 0) return out;

  const ring = new Uint8Array(4096);
  let idx = 0;
  for (let i = 0; i < 256; i++) {
    for (let j = 0; j < 13; j++) ring[idx++] = i;
  }
  for (let i = 0; i < 256; i++) ring[idx++] = i;
  for (let i = 255; i >= 0; i--) ring[idx++] = i;
  for (let i = 0; i < 128; i++) ring[idx++] = 0;
  for (let i = 0; i < 110; i++) ring[idx++] = 0x20;
  for (let i = 0; i < 18; i++) ring[idx++] = 0;

  let r = 4078;
  let flags = 0;
  let srcPos = 0;
  let outPos = 0;

  while (outPos < originalSize && srcPos < compressed.length) {
    flags >>>= 1;
    if ((flags & 0x100) === 0) {
      flags = compressed[srcPos++] | 0xff00;
      if (srcPos > compressed.length) break;
    }
    if ((flags & 1) !== 0) {
      if (srcPos >= compressed.length) break;
      const b = compressed[srcPos++];
      out[outPos++] = b;
      ring[r] = b;
      r = (r + 1) & 4095;
    } else {
      if (srcPos + 1 >= compressed.length) break;
      const b1 = compressed[srcPos++];
      const b2 = compressed[srcPos++];
      const matchPos = b1 | ((b2 & 0xf0) << 4);
      const matchLen = (b2 & 0x0f) + 3;
      for (let k = 0; k < matchLen && outPos < originalSize; k++) {
        const b = ring[(matchPos + k) & 4095];
        out[outPos++] = b;
        ring[r] = b;
        r = (r + 1) & 4095;
      }
    }
  }

  return out;
}

/**
 * Decompresses LArc -lzs- streams (2KB LZSS with MSB-first bit stream).
 */
function decompressLzs(compressed: Uint8Array, originalSize: number): Uint8Array {
  const out = new Uint8Array(originalSize);
  if (originalSize === 0) return out;

  const reader = new MsbBitReader(compressed);
  const ring = new Uint8Array(2048);
  ring.fill(0x20);
  let r = 2048 - 17;
  let outPos = 0;

  while (outPos < originalSize) {
    if (reader.getBits(1) === 1) {
      const b = reader.getBits(8);
      out[outPos++] = b;
      ring[r] = b;
      r = (r + 1) & 2047;
    } else {
      const matchPos = reader.getBits(11);
      const matchLen = reader.getBits(4) + 2;
      for (let k = 0; k < matchLen && outPos < originalSize; k++) {
        const b = ring[(matchPos + k) & 2047];
        out[outPos++] = b;
        ring[r] = b;
        r = (r + 1) & 2047;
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
 * and -lh0- / -lz4- / -pm0- (stored), -lh1- (LHarc dynamic Huffman),
 * -lz5- / -lzs- (LArc LZSS), and -lh4- / -lh5- / -lh6- / -lh7- compression.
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
    } else if (method === '-lh1-') {
      fileBytes = decompressLh1(compressedSlice, originalSize);
    } else if (method === '-lz5-') {
      fileBytes = decompressLz5(compressedSlice, originalSize);
    } else if (method === '-lzs-') {
      fileBytes = decompressLzs(compressedSlice, originalSize);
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
