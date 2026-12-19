export interface ExtractedZipEntry {
  /** Original relative path inside the archive (forward-slash normalized). */
  path: string;
  /** Basename of the file (without directory prefix). */
  name: string;
  /** Uncompressed raw bytes of the file. */
  bytes: Uint8Array;
}

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL_DIR = 0x02014b50;
const SIG_LOCAL_HEADER = 0x04034b50;

function decodeZipFilename(nameBytes: Uint8Array, isUtf8Flag: boolean): string {
  if (isUtf8Flag) {
    return new TextDecoder('utf-8').decode(nameBytes);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(nameBytes);
  } catch {
    try {
      return new TextDecoder('shift_jis').decode(nameBytes);
    } catch {
      return new TextDecoder('utf-8').decode(nameBytes);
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

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('このブラウザは ZIP の Deflate 展開 (DecompressionStream) に対応していません');
  }
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const writePromise = writer.write(copy).then(() => writer.close());
  const chunks: Uint8Array[] = [];
  const reader = stream.readable.getReader();
  let totalLength = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      totalLength += value.byteLength;
    }
  }
  await writePromise;

  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function findEocdOffset(view: DataView, byteLength: number): number {
  const minOffset = Math.max(0, byteLength - 65557);
  for (let pos = byteLength - 22; pos >= minOffset; pos--) {
    if (view.getUint32(pos, true) === SIG_EOCD) {
      const commentLen = view.getUint16(pos + 20, true);
      if (pos + 22 + commentLen === byteLength) {
        return pos;
      }
    }
  }
  return -1;
}

/**
 * Checks whether a buffer starts with a ZIP signature (local file header or empty archive EOCD).
 */
export function isZipBuffer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  );
}

/**
 * Extracts all non-directory files from a standard ZIP archive (Stored & Deflate).
 * Handles both UTF-8 and Shift-JIS filenames commonly found in Japanese MSX archives.
 */
export async function extractZipArchive(buffer: ArrayBuffer | Uint8Array): Promise<ExtractedZipEntry[]> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 22) {
    throw new Error('ZIP ファイルが破損しているかサイズが小さすぎます');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(view, bytes.byteLength);
  if (eocdOffset < 0) {
    throw new Error('有効な ZIP アーカイブではありません（終端ヘッダが見つかりません）');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (cdOffset + cdSize > bytes.byteLength) {
    throw new Error('ZIP のセントラルディレクトリ情報が不正です');
  }

  const entries: ExtractedZipEntry[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries && cursor + 46 <= cdOffset + cdSize; i++) {
    if (view.getUint32(cursor, true) !== SIG_CENTRAL_DIR) {
      break;
    }

    const flags = view.getUint16(cursor + 8, true);
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const fileNameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameStart = cursor + 46;
    const nameBytes = bytes.subarray(nameStart, nameStart + fileNameLen);
    const rawPath = decodeZipFilename(nameBytes, (flags & 0x0800) !== 0);
    const normalizedPath = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');

    cursor += 46 + fileNameLen + extraLen + commentLen;

    if (shouldSkipArchiveEntry(normalizedPath)) {
      continue;
    }

    // Encrypted entry check (bit 0)
    if ((flags & 0x0001) !== 0) {
      throw new Error(`パスワード付き ZIP には対応していません（${normalizedPath}）`);
    }

    if (localHeaderOffset + 30 > bytes.byteLength) {
      continue;
    }
    if (view.getUint32(localHeaderOffset, true) !== SIG_LOCAL_HEADER) {
      continue;
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > bytes.byteLength) {
      continue;
    }

    const compressedSlice = bytes.subarray(dataStart, dataEnd);
    let fileBytes: Uint8Array;

    if (compressionMethod === 0) {
      fileBytes = new Uint8Array(compressedSlice);
    } else if (compressionMethod === 8) {
      fileBytes = await inflateRawBytes(compressedSlice);
    } else {
      throw new Error(`未対応の ZIP 圧縮方式 (${compressionMethod}) です（${normalizedPath}）`);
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
