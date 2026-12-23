/**
 * MSX-BASIC Tokenized Binary (.BAS starting with 0xFF) Detokenizer.
 * Converts real MSX-BASIC 1.0/2.0/2+/turbo R tokenized binary programs
 * into plain readable MSX-BASIC source text.
 */

const SINGLE_BYTE_TOKENS: Record<number, string> = {
  0x81: 'END',
  0x82: 'FOR',
  0x83: 'NEXT',
  0x84: 'DATA',
  0x85: 'INPUT',
  0x86: 'DIM',
  0x87: 'READ',
  0x88: 'LET',
  0x89: 'GOTO',
  0x8a: 'RUN',
  0x8b: 'IF',
  0x8c: 'RESTORE',
  0x8d: 'GOSUB',
  0x8e: 'RETURN',
  0x8f: 'REM',
  0x90: 'STOP',
  0x91: 'PRINT',
  0x92: 'CLEAR',
  0x93: 'LIST',
  0x94: 'NEW',
  0x95: 'ON',
  0x96: 'WAIT',
  0x97: 'DEF',
  0x98: 'POKE',
  0x99: 'CONT',
  0x9a: 'CSAVE',
  0x9b: 'CLOAD',
  0x9c: 'OUT',
  0x9d: 'LPRINT',
  0x9e: 'LLIST',
  0x9f: 'CLS',
  0xa0: 'WIDTH',
  0xa1: 'ELSE',
  0xa2: 'TRON',
  0xa3: 'TROFF',
  0xa4: 'SWAP',
  0xa5: 'ERASE',
  0xa6: 'ERROR',
  0xa7: 'RESUME',
  0xa8: 'DELETE',
  0xa9: 'AUTO',
  0xaa: 'RENUM',
  0xab: 'DEFSTR',
  0xac: 'DEFINT',
  0xad: 'DEFSNG',
  0xae: 'DEFDBL',
  0xaf: 'LINE',
  0xb0: 'OPEN',
  0xb1: 'FIELD',
  0xb2: 'GET',
  0xb3: 'PUT',
  0xb4: 'CLOSE',
  0xb5: 'LOAD',
  0xb6: 'MERGE',
  0xb7: 'FILES',
  0xb8: 'LSET',
  0xb9: 'RSET',
  0xba: 'SAVE',
  0xbb: 'LFILES',
  0xbc: 'CIRCLE',
  0xbd: 'COLOR',
  0xbe: 'DRAW',
  0xbf: 'PAINT',
  0xc0: 'BEEP',
  0xc1: 'PLAY',
  0xc2: 'PSET',
  0xc3: 'PRESET',
  0xc4: 'SOUND',
  0xc5: 'SCREEN',
  0xc6: 'VPOKE',
  0xc7: 'SPRITE',
  0xc8: 'VDP',
  0xc9: 'BASE',
  0xca: 'CALL',
  0xcb: 'TIME',
  0xcc: 'KEY',
  0xcd: 'MAX',
  0xce: 'MOTOR',
  0xcf: 'BLOAD',
  0xd0: 'BSAVE',
  0xd1: 'DSKO$',
  0xd2: 'SET',
  0xd3: 'NAME',
  0xd4: 'KILL',
  0xd5: 'IPL',
  0xd6: 'COPY',
  0xd7: 'CMD',
  0xd8: 'LOCATE',
  0xd9: 'TO',
  0xda: 'THEN',
  0xdb: 'TAB(',
  0xdc: 'STEP',
  0xdd: 'USR',
  0xde: 'FN',
  0xdf: 'SPC(',
  0xe0: 'NOT',
  0xe1: 'ERL',
  0xe2: 'ERR',
  0xe3: 'STRING$',
  0xe4: 'USING',
  0xe5: 'INSTR',
  0xe6: "'",
  0xe7: 'VARPTR',
  0xe8: 'CSRLIN',
  0xe9: 'ATTR$',
  0xea: 'DSKI$',
  0xeb: 'OFF',
  0xec: 'INKEY$',
  0xed: 'POINT',
  0xee: '>',
  0xef: '=',
  0xf0: '<',
  0xf1: '+',
  0xf2: '-',
  0xf3: '*',
  0xf4: '/',
  0xf5: '^',
  0xf6: 'AND',
  0xf7: 'OR',
  0xf8: 'XOR',
  0xf9: 'EQV',
  0xfa: 'IMP',
  0xfb: 'MOD',
  0xfc: '\\',
};

const EXTENDED_FF_TOKENS: Record<number, string> = {
  0x81: 'LEFT$',
  0x82: 'RIGHT$',
  0x83: 'MID$',
  0x84: 'SGN',
  0x85: 'INT',
  0x86: 'ABS',
  0x87: 'SQR',
  0x88: 'RND',
  0x89: 'SIN',
  0x8a: 'LOG',
  0x8b: 'EXP',
  0x8c: 'COS',
  0x8d: 'TAN',
  0x8e: 'ATN',
  0x8f: 'FRE',
  0x90: 'INP',
  0x91: 'POS',
  0x92: 'LEN',
  0x93: 'STR$',
  0x94: 'VAL',
  0x95: 'ASC',
  0x96: 'CHR$',
  0x97: 'PEEK',
  0x98: 'VPEEK',
  0x99: 'SPACE$',
  0x9a: 'OCT$',
  0x9b: 'HEX$',
  0x9c: 'LPOS',
  0x9d: 'BIN$',
  0x9e: 'CINT',
  0x9f: 'CSNG',
  0xa0: 'CDBL',
  0xa1: 'FIX',
  0xa2: 'STICK',
  0xa3: 'STRIG',
  0xa4: 'PDL',
  0xa5: 'PAD',
  0xa6: 'DSKF',
  0xa7: 'FPOS',
  0xa8: 'CVI',
  0xa9: 'CVS',
  0xaa: 'CVD',
  0xab: 'EOF',
  0xac: 'LOC',
  0xad: 'LOF',
  0xae: 'MKI$',
  0xaf: 'MKS$',
  0xb0: 'MKD$',
};

/**
 * Decodes an MSX-BASIC BCD floating-point number (4-byte single or 8-byte double).
 */
function decodeMsxBcdFloat(bytes: Uint8Array, offset: number, size: 4 | 8): string {
  const b0 = bytes[offset];
  const expRaw = b0 & 0x7f;
  if (expRaw === 0) {
    return '0';
  }
  const negative = (b0 & 0x80) !== 0;
  const exp = expRaw - 0x40; // value = 0.d1d2... * 10^exp

  let digits = '';
  for (let i = 1; i < size; i++) {
    const b = bytes[offset + i];
    const hi = (b >>> 4) & 0x0f;
    const lo = b & 0x0f;
    digits += hi <= 9 ? String(hi) : '0';
    digits += lo <= 9 ? String(lo) : '0';
  }

  // Strip trailing zeros
  let trimmed = digits.replace(/0+$/, '');
  if (!trimmed) return '0';

  const maxPlainDigits = size === 4 ? 6 : 14;
  const signStr = negative ? '-' : '';

  if (exp > 0 && exp <= maxPlainDigits) {
    if (trimmed.length <= exp) {
      return `${signStr}${trimmed}${'0'.repeat(exp - trimmed.length)}`;
    }
    return `${signStr}${trimmed.slice(0, exp)}.${trimmed.slice(exp)}`;
  }

  if (exp <= 0 && exp >= -2) {
    return `${signStr}0.${'0'.repeat(-exp)}${trimmed}`;
  }

  // Scientific notation
  const sciExp = exp - 1;
  const expChar = size === 8 ? 'D' : 'E';
  const expSign = sciExp >= 0 ? '+' : '-';
  const expAbs = String(Math.abs(sciExp)).padStart(2, '0');
  const mantissa = trimmed.length > 1 ? `${trimmed[0]}.${trimmed.slice(1)}` : trimmed;
  return `${signStr}${mantissa}${expChar}${expSign}${expAbs}`;
}

// Authentic MSX 8-bit Japanese character table for 0x80..0xFE
// (0x80..0x85: card/circle symbols, 0x86..0x9F: hiragana を..そ,
//  0xA1..0xDF: JIS-X-0201 halfwidth katakana ｡..ﾟ, 0xE0..0xFD: hiragana た..ん, 0xFE: ■)
const MSX_HIGH_BYTE_TABLE: Record<number, string> = {
  0x80: '♠', 0x81: '♥', 0x82: '♣', 0x83: '♦', 0x84: '○', 0x85: '●',
  0x86: 'を', 0x87: 'ぁ', 0x88: 'ぃ', 0x89: 'ぅ', 0x8a: 'ぇ', 0x8b: 'ぉ',
  0x8c: 'ゃ', 0x8d: 'ゅ', 0x8e: 'ょ', 0x8f: 'っ', 0x90: 'ｰ',
  0x91: 'あ', 0x92: 'い', 0x93: 'う', 0x94: 'え', 0x95: 'お',
  0x96: 'か', 0x97: 'き', 0x98: 'く', 0x99: 'け', 0x9a: 'こ',
  0x9b: 'さ', 0x9c: 'し', 0x9d: 'す', 0x9e: 'せ', 0x9f: 'そ',
  0xa0: ' ',
  0xe0: 'た', 0xe1: 'ち', 0xe2: 'つ', 0xe3: 'て', 0xe4: 'と',
  0xe5: 'な', 0xe6: 'に', 0xe7: 'ぬ', 0xe8: 'ね', 0xe9: 'の',
  0xea: 'は', 0xeb: 'ひ', 0xec: 'ふ', 0xed: 'へ', 0xee: 'ほ',
  0xef: 'ま', 0xf0: 'み', 0xf1: 'む', 0xf2: 'め', 0xf3: 'も',
  0xf4: 'や', 0xf5: 'ゆ', 0xf6: 'よ',
  0xf7: 'ら', 0xf8: 'り', 0xf9: 'る', 0xfa: 'れ', 0xfb: 'ろ',
  0xfc: 'わ', 0xfd: 'ん', 0xfe: '■', 0xff: ' ',
};

/**
 * Decodes an MSX 8-bit Japanese byte sequence into a JS string
 * with lossless round-trip mapping to MSX character codes (0x00..0xFF).
 */
export function decodeMsx8BitBytes(rawBytes: Uint8Array | number[]): string {
  if (rawBytes.length === 0) return '';
  let out = '';
  for (let i = 0; i < rawBytes.length; i++) {
    const b = rawBytes[i] & 0xff;
    if (b < 0x80) {
      out += String.fromCharCode(b);
    } else if (b >= 0xa1 && b <= 0xdf) {
      out += String.fromCharCode(0xff61 + (b - 0xa1));
    } else {
      out += MSX_HIGH_BYTE_TABLE[b] ?? String.fromCharCode(b);
    }
  }
  return out;
}

/**
 * Distinguishes genuine Shift-JIS text (e.g. PC-edited README/BAS or Kanji-BASIC)
 * from native MSX 8-bit Japanese encoding (0x86..0x9F & 0xE0..0xFD hiragana).
 */
export function isLikelyShiftJisBytes(bytes: Uint8Array): boolean {
  let hasHighByte = false;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] >= 0x80) {
      hasHighByte = true;
      break;
    }
  }
  if (!hasHighByte) return false;

  // Must be 100% valid Shift-JIS (MSX hiragana 0xEB..0xFD and trailing dakuten almost always fail)
  try {
    new TextDecoder('shift_jis', { fatal: true }).decode(bytes);
  } catch {
    return false;
  }

  let sjisPairs = 0;
  let sjisKanaOrPunct = 0;
  let sjisAsciiTrail = 0;
  let sjisRareL2 = 0;

  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if ((b >= 0x81 && b <= 0x9f) || (b >= 0xe0 && b <= 0xef)) {
      if (i + 1 >= bytes.length) return false;
      const b2 = bytes[i + 1];
      sjisPairs++;
      if (b >= 0x81 && b <= 0x84) {
        sjisKanaOrPunct++;
      }
      if (b2 >= 0x40 && b2 <= 0x7e) {
        sjisAsciiTrail++;
      } else if (b >= 0xe0 && b <= 0xea && b2 >= 0x80) {
        sjisRareL2++;
      }
      i++;
    }
  }

  // Pure halfwidth katakana (0xA1..0xDF) decodes identically in both encodings
  if (sjisPairs === 0) return false;

  // Genuine Shift-JIS Japanese text contains Shift-JIS kana/punctuation (0x81..0x84)
  // or ASCII-range trail bytes (0x40..0x7E) rather than almost exclusively JIS Level-2 kanji
  if (sjisKanaOrPunct > 0) return true;
  if (sjisAsciiTrail > 0 && sjisAsciiTrail >= sjisRareL2) return true;
  return false;
}

function decodeLiteralBytes(rawBytes: number[], useShiftJis: boolean): string {
  if (rawBytes.length === 0) return '';
  if (useShiftJis) {
    try {
      return new TextDecoder('shift_jis', { fatal: true }).decode(new Uint8Array(rawBytes));
    } catch {
      // Fall through to MSX 8-bit decoding
    }
  }
  return decodeMsx8BitBytes(rawBytes);
}

/**
 * Returns true if the buffer starts with the MSX-BASIC tokenized binary header (0xFF)
 * and has a plausible tokenized line chain (rejecting non-BASIC binaries such as JPEG
 * files that also begin with 0xFF).
 */
export function isTokenizedBasic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 6 || bytes[0] !== 0xff) return false;
  // Reject JPEG SOI + marker (FF D8 FF) immediately
  if (bytes[1] === 0xd8 && bytes[2] === 0xff) return false;

  let pos = 1;
  let lineCount = 0;
  let prevLineNum = -1;
  let hitProgramEnd = false;

  while (pos + 2 <= bytes.byteLength) {
    const nextPtr = bytes[pos] | (bytes[pos + 1] << 8);
    pos += 2;
    if (nextPtr === 0x0000) {
      hitProgramEnd = true;
      break;
    }
    if (pos + 2 > bytes.byteLength) {
      return false;
    }
    const lineNum = bytes[pos] | (bytes[pos + 1] << 8);
    pos += 2;
    if (lineNum > 65529) {
      return false;
    }
    if (lineCount > 0 && lineNum <= prevLineNum) {
      return false;
    }

    // Scan the tokenized line body up to its true 0x00 terminator (max ~512 bytes)
    const bodyStart = pos;
    const scanLimit = Math.min(bytes.byteLength, bodyStart + 512);
    let inString = false;
    let inRem = false;
    let inData = false;
    let foundTerminator = false;

    while (pos < scanLimit) {
      const b = bytes[pos++];
      if (b === 0x00) {
        foundTerminator = true;
        break;
      }
      if (inRem) continue;
      if (inString) {
        if (b === 0x22) inString = false;
        continue;
      }
      if (inData) {
        if (b === 0x3a) inData = false;
        else if (b === 0x22) inString = true;
        continue;
      }
      if (b === 0x22) {
        inString = true;
        continue;
      }
      if (b === 0x3a && pos + 1 < scanLimit && bytes[pos] === 0x8f && bytes[pos + 1] === 0xe6) {
        pos += 2;
        inRem = true;
        continue;
      }
      if (b === 0x8f || b === 0xe6) {
        if (b === 0x8f && pos < scanLimit && bytes[pos] === 0xe6) pos += 1;
        inRem = true;
        continue;
      }
      if (b === 0x84) {
        inData = true;
        continue;
      }
      if (b === 0x0b || b === 0x0c || b === 0x0d || b === 0x0e || b === 0x1c) {
        pos += 2;
        continue;
      }
      if (b === 0x0f || b === 0xff) {
        pos += 1;
        continue;
      }
      if (b === 0x1d) {
        pos += 4;
        continue;
      }
      if (b === 0x1f) {
        pos += 8;
        continue;
      }
    }

    if (!foundTerminator) {
      // Allow a truncated final line only if we already parsed valid preceding lines and hit EOF
      if (lineCount > 0 && pos >= bytes.byteLength) {
        break;
      }
      return false;
    }

    lineCount++;
    prevLineNum = lineNum;
  }

  if (lineCount === 0) return false;

  // If the tokenized program ended early with 0x0000 inside a large non-padding binary
  // (e.g. an 800KB image that randomly had 0x00 0x00 near the start), reject it.
  if (hitProgramEnd && bytes.byteLength - pos > 4096) {
    let nonPadding = 0;
    const checkEnd = Math.min(bytes.byteLength, pos + 256);
    for (let i = pos; i < checkEnd; i++) {
      const b = bytes[i];
      if (b !== 0x00 && b !== 0x1a && b !== 0xff) {
        nonPadding++;
      }
    }
    if (nonPadding > 16) {
      return false;
    }
  }

  return true;
}

/**
 * Returns true if the buffer starts with 0xFE, which on a .BAS file indicates
 * MSX-BASIC's SAVE "FILE.BAS",P protected (encrypted) tokenized format.
 */
export function isProtectedBasic(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 6 && bytes[0] === 0xfe;
}

/**
 * Scans literal segments (strings, REM, DATA) in a tokenized MSX-BASIC buffer
 * to decide whether the file uses Shift-JIS (Kanji-BASIC) or native MSX 8-bit encoding.
 */
function detectTokenizedFileUsesShiftJis(bytes: Uint8Array): boolean {
  const sample: number[] = [];
  let pos = 1;
  while (pos + 2 <= bytes.byteLength) {
    const nextPtr = bytes[pos] | (bytes[pos + 1] << 8);
    pos += 2;
    if (nextPtr === 0x0000 || pos + 2 > bytes.byteLength) break;
    pos += 2; // line number

    let inString = false;
    let inRem = false;
    let inData = false;
    let chunk: number[] = [];

    const commitChunk = (): void => {
      if (chunk.length === 0) return;
      for (let i = 0; i < chunk.length; i++) sample.push(chunk[i]);
      sample.push(0x20);
      chunk = [];
    };

    while (pos < bytes.byteLength) {
      const b = bytes[pos++];
      if (b === 0x00) break;
      if (inRem) {
        chunk.push(b);
        continue;
      }
      if (inString) {
        if (b === 0x22) {
          commitChunk();
          inString = false;
        } else {
          chunk.push(b);
        }
        continue;
      }
      if (inData) {
        if (b === 0x3a) {
          commitChunk();
          inData = false;
        } else if (b === 0x22) {
          commitChunk();
          inString = true;
        } else {
          chunk.push(b);
        }
        continue;
      }
      if (b === 0x22) {
        inString = true;
        continue;
      }
      if (b === 0x3a && pos + 1 < bytes.byteLength && bytes[pos] === 0x8f && bytes[pos + 1] === 0xe6) {
        pos += 2;
        inRem = true;
        continue;
      }
      if (b === 0x0b || b === 0x0c || b === 0x0d || b === 0x0e || b === 0x1c) {
        pos += 2;
        continue;
      }
      if (b === 0x0f || b === 0xff) {
        pos += 1;
        continue;
      }
      if (b === 0x1d) {
        pos += 4;
        continue;
      }
      if (b === 0x1f) {
        pos += 8;
        continue;
      }
      if (b === 0x8f || b === 0xe6) {
        if (b === 0x8f && pos < bytes.byteLength && bytes[pos] === 0xe6) pos += 1;
        inRem = true;
        continue;
      }
      if (b === 0x84) {
        inData = true;
        continue;
      }
    }
    commitChunk();
  }
  return sample.length > 0 && isLikelyShiftJisBytes(new Uint8Array(sample));
}

export interface DetokenizeOptions {
  /**
   * Optional map from RAM/ROM line header address (nextPtr field) to BASIC line number,
   * used to resolve 0x0D runtime line-pointer tokens back into line numbers.
   */
  linePtrMap?: ReadonlyMap<number, number>;
}

/**
 * Copies a single tokenized MSX-BASIC line body (from the first token byte up to and
 * including its true 0x00 line terminator) into `dest` starting at `destOffset`.
 *
 * Unlike a naive `b === 0x00` scan, this skips embedded 0x00 payload bytes inside
 * multi-byte MSX-BASIC tokens (0x0B octal, 0x0C hex, 0x0D line pointer, 0x0E line
 * number, 0x0F 1-byte int, 0x1C 2-byte int, 0x1D 4-byte float, 0x1F 8-byte double,
 * and 0xFF 2-byte extended function tokens) outside strings, REM/', and DATA.
 */
export function copyTokenizedBasicLineBody(
  readByte: (addr: number) => number,
  startAddr: number,
  maxAddr: number,
  dest: Uint8Array,
  destOffset: number,
  maxDestLen: number
): { bytesWritten: number; nextAddr: number; terminated: boolean } {
  let addr = startAddr;
  let outPos = destOffset;
  let inString = false;
  let inRem = false;
  let inData = false;
  let terminated = false;

  const copyPayload = (count: number): void => {
    for (let i = 0; i < count && addr < maxAddr && outPos < maxDestLen; i++) {
      dest[outPos++] = readByte(addr++) & 0xff;
    }
  };

  while (addr < maxAddr && outPos < maxDestLen) {
    const b = readByte(addr++) & 0xff;
    dest[outPos++] = b;
    if (b === 0x00) {
      terminated = true;
      break;
    }

    if (inRem) {
      continue;
    }
    if (inString) {
      if (b === 0x22) {
        inString = false;
      }
      continue;
    }
    if (inData) {
      if (b === 0x3a) {
        inData = false;
      } else if (b === 0x22) {
        inString = true;
      }
      continue;
    }

    if (b === 0x22) {
      inString = true;
      continue;
    }
    // MSX shorthand: ':' (0x3A) followed by REM (0x8F) + "'" (0xE6) => "'" comment
    if (
      b === 0x3a &&
      addr + 1 < maxAddr &&
      (readByte(addr) & 0xff) === 0x8f &&
      (readByte(addr + 1) & 0xff) === 0xe6
    ) {
      copyPayload(2);
      inRem = true;
      continue;
    }
    if (b === 0x8f || b === 0xe6) {
      if (b === 0x8f && addr < maxAddr && (readByte(addr) & 0xff) === 0xe6) {
        copyPayload(1);
      }
      inRem = true;
      continue;
    }
    if (b === 0x84) {
      inData = true;
      continue;
    }
    if (b === 0x0b || b === 0x0c || b === 0x0d || b === 0x0e || b === 0x1c) {
      copyPayload(2);
      continue;
    }
    if (b === 0x0f || b === 0xff) {
      copyPayload(1);
      continue;
    }
    if (b === 0x1d) {
      copyPayload(4);
      continue;
    }
    if (b === 0x1f) {
      copyPayload(8);
      continue;
    }
  }

  return {
    bytesWritten: outPos - destOffset,
    nextAddr: addr,
    terminated,
  };
}

/**
 * Detokenizes an MSX-BASIC tokenized binary buffer (starting with 0xFF)
 * into plain MSX-BASIC source text.
 */
export function detokenizeMsxBasic(bytes: Uint8Array, options?: DetokenizeOptions): string {
  if (bytes.byteLength < 5 || bytes[0] !== 0xff) {
    return '';
  }

  const useShiftJis = detectTokenizedFileUsesShiftJis(bytes);
  const lines: string[] = [];
  let pos = 1;

  while (pos + 2 <= bytes.byteLength) {
    const nextPtr = bytes[pos] | (bytes[pos + 1] << 8);
    pos += 2;
    if (nextPtr === 0x0000) {
      break;
    }
    if (pos + 2 > bytes.byteLength) {
      break;
    }

    const lineNum = bytes[pos] | (bytes[pos + 1] << 8);
    pos += 2;

    let out = `${lineNum} `;
    let inString = false;
    let inRem = false;
    let inData = false;
    let literalBuf: number[] = [];

    const flushLiteral = (): void => {
      if (literalBuf.length > 0) {
        out += decodeLiteralBytes(literalBuf, useShiftJis);
        literalBuf = [];
      }
    };

    const isNextByteWordStart = (idx: number): boolean => {
      if (idx >= bytes.byteLength) return false;
      const nb = bytes[idx];
      if ((nb >= 0x30 && nb <= 0x39) || (nb >= 0x41 && nb <= 0x5a) || (nb >= 0x61 && nb <= 0x7a)) {
        return true;
      }
      if (
        nb === 0x0b ||
        nb === 0x0c ||
        nb === 0x0d ||
        nb === 0x0e ||
        nb === 0x0f ||
        (nb >= 0x11 && nb <= 0x1a) ||
        nb === 0x1c ||
        nb === 0x1d ||
        nb === 0x1f
      ) {
        return true;
      }
      if (nb === 0xff && idx + 1 < bytes.byteLength) {
        const nkw = EXTENDED_FF_TOKENS[bytes[idx + 1]];
        return Boolean(nkw && /^[A-Z]/i.test(nkw));
      }
      if (nb >= 0x81 && nb <= 0xfc) {
        const nkw = SINGLE_BYTE_TOKENS[nb];
        return Boolean(nkw && /^[A-Z]/i.test(nkw));
      }
      return false;
    };

    const isNextByteDigit = (idx: number): boolean => {
      if (idx >= bytes.byteLength) return false;
      const nb = bytes[idx];
      return (nb >= 0x30 && nb <= 0x39) || (nb >= 0x11 && nb <= 0x1a);
    };

    while (pos < bytes.byteLength) {
      const b = bytes[pos++];
      if (b === 0x00) {
        break;
      }

      if (inRem) {
        literalBuf.push(b);
        continue;
      }

      if (inString) {
        literalBuf.push(b);
        if (b === 0x22) {
          flushLiteral();
          inString = false;
        }
        continue;
      }

      if (inData) {
        if (b === 0x3a) {
          flushLiteral();
          out += ':';
          inData = false;
        } else {
          literalBuf.push(b);
          if (b === 0x22) {
            flushLiteral();
            inString = true;
          }
        }
        continue;
      }

      // Opening quote
      if (b === 0x22) {
        flushLiteral();
        out += '"';
        inString = true;
        continue;
      }

      // MSX shorthand: ':' (0x3A) followed by REM (0x8F) + "'" (0xE6) => "'" comment
      if (
        b === 0x3a &&
        pos + 1 < bytes.byteLength &&
        bytes[pos] === 0x8f &&
        bytes[pos + 1] === 0xe6
      ) {
        flushLiteral();
        pos += 2;
        out += "'";
        inRem = true;
        continue;
      }

      // MSX inserts a hidden ':' (0x3A) before ELSE (0xA1)
      if (b === 0x3a && pos < bytes.byteLength && bytes[pos] === 0xa1) {
        flushLiteral();
        pos += 1;
        out += out.endsWith(' ') ? 'ELSE ' : ' ELSE ';
        continue;
      }

      // Multi-byte numeric / address literal tokens
      if (b === 0x0b && pos + 2 <= bytes.byteLength) {
        flushLiteral();
        const val = bytes[pos] | (bytes[pos + 1] << 8);
        pos += 2;
        out += `&O${val.toString(8)}`;
        continue;
      }
      if (b === 0x0c && pos + 2 <= bytes.byteLength) {
        flushLiteral();
        const val = bytes[pos] | (bytes[pos + 1] << 8);
        pos += 2;
        out += `&H${val.toString(16).toUpperCase()}`;
        continue;
      }
      if (b === 0x0d && pos + 2 <= bytes.byteLength) {
        flushLiteral();
        const ptr = bytes[pos] | (bytes[pos + 1] << 8);
        pos += 2;
        const resolved =
          options?.linePtrMap?.get(ptr) ?? options?.linePtrMap?.get((ptr + 1) & 0xffff);
        out += String(resolved !== undefined ? resolved : ptr);
        continue;
      }
      if (b === 0x0e && pos + 2 <= bytes.byteLength) {
        flushLiteral();
        const val = bytes[pos] | (bytes[pos + 1] << 8);
        pos += 2;
        out += String(val);
        continue;
      }
      if (b === 0x0f && pos + 1 <= bytes.byteLength) {
        flushLiteral();
        const val = bytes[pos++];
        out += String(val);
        continue;
      }
      if (b >= 0x11 && b <= 0x1a) {
        flushLiteral();
        out += String(b - 0x11);
        continue;
      }
      if (b === 0x1c && pos + 2 <= bytes.byteLength) {
        flushLiteral();
        const raw = bytes[pos] | (bytes[pos + 1] << 8);
        pos += 2;
        const signed = raw >= 0x8000 ? raw - 0x10000 : raw;
        out += String(signed);
        continue;
      }
      if (b === 0x1d && pos + 4 <= bytes.byteLength) {
        flushLiteral();
        out += decodeMsxBcdFloat(bytes, pos, 4);
        pos += 4;
        continue;
      }
      if (b === 0x1f && pos + 8 <= bytes.byteLength) {
        flushLiteral();
        out += decodeMsxBcdFloat(bytes, pos, 8);
        pos += 8;
        continue;
      }

      // MSX-BASIC tokenizes INTERVAL as INT (0xFF 0x85) + "ER" + VAL (0xFF 0x94)
      if (
        b === 0xff &&
        pos + 4 < bytes.byteLength &&
        bytes[pos] === 0x85 &&
        (bytes[pos + 1] === 0x45 || bytes[pos + 1] === 0x65) &&
        (bytes[pos + 2] === 0x52 || bytes[pos + 2] === 0x72) &&
        bytes[pos + 3] === 0xff &&
        bytes[pos + 4] === 0x94
      ) {
        flushLiteral();
        pos += 5;
        if (/[A-Za-z0-9_$%!#]$/.test(out)) {
          out += ' ';
        }
        out += 'INTERVAL';
        if (isNextByteWordStart(pos)) {
          out += ' ';
        }
        continue;
      }

      // Extended 2-byte function tokens (0xFF + sub-token)
      if (b === 0xff && pos < bytes.byteLength) {
        flushLiteral();
        const sub = bytes[pos++];
        const kw = EXTENDED_FF_TOKENS[sub];
        if (kw) {
          if (/^[A-Z]/i.test(kw) && /[A-Za-z0-9_$%!#]$/.test(out)) {
            out += ' ';
          }
          out += kw;
          if (/[A-Za-z]$/.test(kw) && isNextByteWordStart(pos)) {
            out += ' ';
          }
        }
        continue;
      }

      // MSX-BASIC tokenizes MAXFILES as MAX (0xCD) + FILES (0xB7)
      if (b === 0xcd && pos < bytes.byteLength && bytes[pos] === 0xb7) {
        flushLiteral();
        pos += 1;
        if (/[A-Za-z0-9_$%!#]$/.test(out)) {
          out += ' ';
        }
        out += 'MAXFILES';
        if (isNextByteWordStart(pos)) {
          out += ' ';
        }
        continue;
      }

      // Single-byte keyword tokens (0x81..0xFC)
      if (b >= 0x81 && b <= 0xfc) {
        flushLiteral();
        // MSX shorthand at start of line: REM (0x8F) + "'" (0xE6) => "'" comment
        if (b === 0x8f && pos < bytes.byteLength && bytes[pos] === 0xe6) {
          pos += 1;
          out += "'";
          inRem = true;
          continue;
        }
        const kw = SINGLE_BYTE_TOKENS[b];
        if (kw) {
          if (/^[A-Z]/i.test(kw) && /[A-Za-z0-9_$%!#]$/.test(out)) {
            out += ' ';
          }
          out += kw;
          if (b === 0x8f || b === 0xe6) {
            inRem = true;
          } else if (b === 0x84) {
            inData = true;
          } else if (
            /[A-Za-z]$/.test(kw) &&
            b !== 0xde &&
            !(b === 0xdd && isNextByteDigit(pos)) &&
            isNextByteWordStart(pos)
          ) {
            out += ' ';
          }
        }
        continue;
      }

      // Printable ASCII or raw literal byte
      if (b >= 0x20 && b <= 0x7e) {
        flushLiteral();
        out += String.fromCharCode(b);
      } else {
        literalBuf.push(b);
      }
    }

    flushLiteral();
    lines.push(out.trimEnd());
  }

  return lines.join('\n');
}

/**
 * Detokenizes a single null-terminated tokenized MSX-BASIC line (without the 0xFF
 * header, next-line pointer, or line number), such as a crunched command in KBUF (&HF41F).
 */
export function detokenizeMsxBasicLine(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const wrapped = new Uint8Array(5 + bytes.length + 3);
  wrapped[0] = 0xff;
  wrapped[1] = 0x01;
  wrapped[2] = 0x80;
  wrapped[3] = 0x0a;
  wrapped[4] = 0x00;
  const { bytesWritten, terminated } = copyTokenizedBasicLineBody(
    (idx) => bytes[idx],
    0,
    bytes.length,
    wrapped,
    5,
    5 + bytes.length
  );
  if (bytesWritten === 0 || (bytesWritten === 1 && terminated)) {
    return '';
  }
  const endPos = terminated ? 5 + bytesWritten : 5 + bytesWritten + 1;
  // Trailing 0x00 (end of line, if not already written) + 0x00 0x00 (end of program) already zeroed
  const detok = detokenizeMsxBasic(wrapped.subarray(0, endPos + 2));
  return detok.replace(/^10\s?/, '').trim();
}

