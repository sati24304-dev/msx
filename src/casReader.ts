/**
 * MSX Cassette Tape Image (.CAS) Reader.
 *
 * Parses standard MSX .CAS files (used by openMSX / blueMSX / fMSX) where each tape block
 * begins with the 8-byte header signature: 1F A6 DE BA CC 13 7D 74.
 *
 * Supported MSX tape file formats:
 *   - ASCII BASIC / Text : 10x 0xEA + 6-byte filename, followed by 256-byte chunks ending at 0x1A
 *   - Tokenized BASIC    : 10x 0xD3 + 6-byte filename, followed by tokenized BASIC body (prepended with 0xFF)
 *   - Binary (BSAVE)     : 10x 0xD0 + 6-byte filename, followed by start/end/exec (6B) + payload (prepended with 0xFE)
 *   - Custom / Raw blocks: preserved as CAS_01.BIN / CAS_01.DAT so custom tape loaders still have their data
 */

import { isTokenizedBasic } from './basicDetokenizer';
import { decodeTextBuffer, looksLikeBasicSource } from './virtualDisk';

export interface ExtractedCasFile {
  path: string;
  name: string;
  bytes: Uint8Array;
  casType: 'ascii' | 'basic' | 'binary' | 'raw';
}

export const CAS_HEADER = new Uint8Array([0x1f, 0xa6, 0xde, 0xba, 0xcc, 0x13, 0x7d, 0x74]);

function matchesCasHeaderAt(data: Uint8Array, offset: number): boolean {
  if (offset < 0 || offset + 8 > data.length) return false;
  for (let i = 0; i < 8; i++) {
    if (data[offset + i] !== CAS_HEADER[i]) return false;
  }
  return true;
}

/**
 * Checks whether a buffer starts with (or contains near the start) the MSX .CAS header signature.
 */
export function isCasBuffer(data: Uint8Array): boolean {
  if (data.length < 8) return false;
  if (matchesCasHeaderAt(data, 0)) return true;
  const limit = Math.min(data.length - 8, 64);
  for (let i = 1; i <= limit; i++) {
    if (matchesCasHeaderAt(data, i)) return true;
  }
  return false;
}

function findHeaderOffsets(data: Uint8Array): number[] {
  const offsets: number[] = [];
  let i = 0;
  const limit = data.length - 8;
  while (i <= limit) {
    if (matchesCasHeaderAt(data, i)) {
      offsets.push(i);
      i += 8;
    } else {
      i++;
    }
  }
  return offsets;
}

function isRepeatedByte(chunk: Uint8Array, byteVal: number, count: number): boolean {
  if (chunk.length < count) return false;
  for (let i = 0; i < count; i++) {
    if (chunk[i] !== byteVal) return false;
  }
  return true;
}

function decodeCasFilename(chunk: Uint8Array, fallbackStem: string): string {
  let raw = '';
  for (let i = 10; i < Math.min(16, chunk.length); i++) {
    const b = chunk[i];
    if (b === 0x00) break;
    if (b >= 0x20 && b <= 0x7e) {
      raw += String.fromCharCode(b);
    }
  }
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  return cleaned || fallbackStem;
}

function ensureUniqueName(baseName: string, usedNames: Set<string>): string {
  const upper = baseName.toUpperCase();
  if (!usedNames.has(upper)) {
    usedNames.add(upper);
    return upper;
  }
  const dot = upper.lastIndexOf('.');
  const stem = dot >= 0 ? upper.slice(0, dot) : upper;
  const ext = dot >= 0 ? upper.slice(dot) : '';
  for (let n = 2; n < 1000; n++) {
    const candidate = `${stem.slice(0, 6)}_${n}${ext}`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
  }
  return `${stem}_${Date.now()}${ext}`;
}

function trimTrailingZeroPadding(chunk: Uint8Array, minKeep = 0): Uint8Array {
  let end = chunk.length;
  // CAS chunks are commonly padded with trailing 0x00 bytes to an 8-byte boundary
  while (end > minKeep && end > chunk.length - 8 && chunk[end - 1] === 0x00) {
    end--;
  }
  return chunk.subarray(0, end);
}

/**
 * Extracts BASIC, binary, and raw files from an MSX .CAS tape image.
 */
export function extractCasArchive(
  data: Uint8Array,
  sourceName?: string
): ExtractedCasFile[] {
  const headerOffsets = findHeaderOffsets(data);
  if (headerOffsets.length === 0) {
    throw new Error('有効な MSX .CAS ヘッダ (1F A6 DE BA CC 13 7D 74) が見つかりません');
  }

  const chunks: Uint8Array[] = [];
  for (let i = 0; i < headerOffsets.length; i++) {
    const start = headerOffsets[i] + 8;
    const end = i + 1 < headerOffsets.length ? headerOffsets[i + 1] : data.length;
    chunks.push(data.subarray(start, end));
  }

  const defaultStem = (sourceName ?? 'TAPE')
    .replace(/^.*[/\\]/, '')
    .replace(/\.[^.]+$/, '')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 8) || 'TAPE';

  const results: ExtractedCasFile[] = [];
  const usedNames = new Set<string>();
  let idx = 0;
  let seq = 1;

  while (idx < chunks.length) {
    const chunk = chunks[idx];
    const fallbackStem = `${defaultStem.slice(0, 5)}${String(seq).padStart(2, '0')}`;

    // 1. ASCII BASIC / Text file: 10x 0xEA + 6-byte name
    if (chunk.length >= 16 && isRepeatedByte(chunk, 0xea, 10)) {
      const stem = decodeCasFilename(chunk, fallbackStem);
      idx++;
      const parts: Uint8Array[] = [];
      let totalLen = 0;
      let hitEof = false;
      while (idx < chunks.length) {
        const next = chunks[idx];
        // Stop if the next chunk is another file header
        if (
          next.length >= 16 &&
          (isRepeatedByte(next, 0xea, 10) ||
            isRepeatedByte(next, 0xd3, 10) ||
            isRepeatedByte(next, 0xd0, 10))
        ) {
          break;
        }
        const eofPos = next.indexOf(0x1a);
        if (eofPos >= 0) {
          const slice = next.subarray(0, eofPos);
          parts.push(slice);
          totalLen += slice.length;
          idx++;
          hitEof = true;
          break;
        }
        // Standard MSX ASCII tape blocks are 256 bytes (or less on last block)
        const blockLen = next.length >= 256 ? 256 : next.length;
        const slice = next.subarray(0, blockLen);
        parts.push(slice);
        totalLen += slice.length;
        idx++;
      }

      const merged = new Uint8Array(totalLen);
      let pos = 0;
      for (const p of parts) {
        merged.set(p, pos);
        pos += p.length;
      }

      if (merged.length > 0 || hitEof) {
        const decodedText = decodeTextBuffer(merged);
        const ext = looksLikeBasicSource(decodedText) || seq === 1 ? '.BAS' : '.TXT';
        const name = ensureUniqueName(`${stem}${ext}`, usedNames);
        results.push({ path: name, name, bytes: merged, casType: 'ascii' });
        seq++;
      }
      continue;
    }

    // 2. Tokenized BASIC (CSAVE/CLOAD): 10x 0xD3 + 6-byte name
    if (chunk.length >= 16 && isRepeatedByte(chunk, 0xd3, 10)) {
      const stem = decodeCasFilename(chunk, fallbackStem);
      idx++;
      if (idx < chunks.length) {
        const body = chunks[idx];
        idx++;
        // Prepend 0xFF so basicDetokenizer recognizes it as standard MSX tokenized BASIC
        const out = new Uint8Array(1 + body.length);
        out[0] = 0xff;
        out.set(body, 1);
        const name = ensureUniqueName(`${stem}.BAS`, usedNames);
        results.push({ path: name, name, bytes: out, casType: 'basic' });
        seq++;
      }
      continue;
    }

    // 3. Binary (BSAVE/BLOAD): 10x 0xD0 + 6-byte name
    if (chunk.length >= 16 && isRepeatedByte(chunk, 0xd0, 10)) {
      const stem = decodeCasFilename(chunk, fallbackStem);
      idx++;
      if (idx < chunks.length) {
        const body = chunks[idx];
        idx++;
        if (body.length >= 6) {
          const startAddr = body[0] | (body[1] << 8);
          const endAddr = body[2] | (body[3] << 8);
          const execAddr = body[4] | (body[5] << 8);
          const avail = body.length - 6;
          const expected = endAddr >= startAddr ? endAddr - startAddr + 1 : avail;
          const payloadLen = Math.min(avail, Math.max(0, expected));
          const out = new Uint8Array(7 + payloadLen);
          out[0] = 0xfe;
          out[1] = startAddr & 0xff;
          out[2] = (startAddr >> 8) & 0xff;
          out[3] = endAddr & 0xff;
          out[4] = (endAddr >> 8) & 0xff;
          out[5] = execAddr & 0xff;
          out[6] = (execAddr >> 8) & 0xff;
          out.set(body.subarray(6, 6 + payloadLen), 7);
          const name = ensureUniqueName(`${stem}.BIN`, usedNames);
          results.push({ path: name, name, bytes: out, casType: 'binary' });
          seq++;
        }
      }
      continue;
    }

    // 4. Custom / headerless cassette block
    const trimmed = trimTrailingZeroPadding(chunk);
    idx++;
    if (trimmed.length === 0) continue;

    let ext = '.BIN';
    if (isTokenizedBasic(trimmed)) {
      ext = '.BAS';
    } else if (trimmed.length >= 7 && trimmed[0] === 0xfe) {
      ext = '.BIN';
    } else {
      const maybeText = decodeTextBuffer(trimmed);
      if (looksLikeBasicSource(maybeText)) {
        ext = '.BAS';
      } else {
        ext = '.DAT';
      }
    }
    const name = ensureUniqueName(`${fallbackStem}${ext}`, usedNames);
    results.push({
      path: name,
      name,
      bytes: new Uint8Array(trimmed),
      casType: 'raw',
    });
    seq++;
  }

  return results;
}
