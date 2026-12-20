export interface ExtractedDskEntry {
  /** Relative path inside the disk image (e.g. "AUTOEXEC.BAS" or "SUB/DATA.BIN"). */
  path: string;
  /** Basename of the file in 8.3 uppercase format (e.g. "AUTOEXEC.BAS"). */
  name: string;
  /** Raw bytes of the extracted file. */
  bytes: Uint8Array;
}

interface Fat12Geometry {
  bytesPerSector: number;
  sectorsPerCluster: number;
  reservedSectors: number;
  numFats: number;
  rootEntries: number;
  sectorsPerFat: number;
  totalSectors: number;
  mediaDescriptor: number;
}

const VALID_SECTOR_SIZES = new Set([128, 256, 512, 1024, 2048, 4096]);
const VALID_CLUSTER_SIZES = new Set([1, 2, 4, 8, 16, 32, 64]);

function readU16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

/**
 * Attempts to read a valid BIOS Parameter Block (BPB) from sector 0 of a FAT12 disk image.
 */
function parseBpb(bytes: Uint8Array): Fat12Geometry | null {
  if (bytes.byteLength < 512) return null;

  const bytesPerSector = readU16(bytes, 11);
  const sectorsPerCluster = bytes[13];
  const reservedSectors = readU16(bytes, 14);
  const numFats = bytes[16];
  const rootEntries = readU16(bytes, 17);
  const totalSectors16 = readU16(bytes, 19);
  const mediaDescriptor = bytes[21];
  const sectorsPerFat = readU16(bytes, 22);
  const totalSectors32 = bytes.byteLength >= 36 ? readU32(bytes, 32) : 0;

  if (!VALID_SECTOR_SIZES.has(bytesPerSector)) return null;
  if (!VALID_CLUSTER_SIZES.has(sectorsPerCluster)) return null;
  if (reservedSectors < 1 || reservedSectors > 64) return null;
  if (numFats < 1 || numFats > 2) return null;
  if (rootEntries < 16 || rootEntries > 1024 || rootEntries % 16 !== 0) return null;
  if (sectorsPerFat < 1 || sectorsPerFat > 16) return null;
  if (mediaDescriptor < 0xf0) return null;

  const imageSectors = Math.floor(bytes.byteLength / bytesPerSector);
  const totalSectors = totalSectors16 > 0 ? totalSectors16 : totalSectors32 > 0 ? totalSectors32 : imageSectors;
  const rootDirSectors = Math.ceil((rootEntries * 32) / bytesPerSector);
  const dataStartSector = reservedSectors + numFats * sectorsPerFat + rootDirSectors;

  if (dataStartSector >= imageSectors) return null;

  const fatOffset = reservedSectors * bytesPerSector;
  if (fatOffset + 3 > bytes.byteLength) return null;

  return {
    bytesPerSector,
    sectorsPerCluster,
    reservedSectors,
    numFats,
    rootEntries,
    sectorsPerFat,
    totalSectors: Math.min(totalSectors, imageSectors),
    mediaDescriptor,
  };
}

/**
 * Infers standard MSX-DOS FAT12 disk geometry from the FAT media byte (sector 1, byte 0)
 * and total image size when sector 0 lacks a valid DOS 2 BPB (common on MSX-DOS 1 disks).
 */
function inferMsxFallbackGeometry(bytes: Uint8Array): Fat12Geometry | null {
  const size = bytes.byteLength;
  if (size < 16384) return null;

  const bytesPerSector = 512;
  const imageSectors = Math.floor(size / bytesPerSector);
  if (imageSectors < 16) return null;

  // Check FAT1 start at sector 1: [mediaDescriptor, 0xFF, 0xFF]
  const fatMedia = bytes[512];
  const hasFatMagic = fatMedia >= 0xf0 && bytes[513] === 0xff && bytes[514] === 0xff;

  if (hasFatMagic) {
    switch (fatMedia) {
      case 0xf9: // 720KB (80 tracks, 2 sides, 9 sectors/track) - standard MSX 2DD
        return {
          bytesPerSector: 512,
          sectorsPerCluster: 2,
          reservedSectors: 1,
          numFats: 2,
          rootEntries: 112,
          sectorsPerFat: 3,
          totalSectors: Math.min(1440, imageSectors),
          mediaDescriptor: 0xf9,
        };
      case 0xf8: // 360KB (80 tracks, 1 side, 9 sectors/track) - MSX 1DD
      case 0xfd: // 360KB (40 tracks, 2 sides, 9 sectors/track) - MSX 2D
        return {
          bytesPerSector: 512,
          sectorsPerCluster: 2,
          reservedSectors: 1,
          numFats: 2,
          rootEntries: 112,
          sectorsPerFat: 2,
          totalSectors: Math.min(720, imageSectors),
          mediaDescriptor: fatMedia,
        };
      case 0xfc: // 180KB (40 tracks, 1 side, 9 sectors/track) - MSX 1D
        return {
          bytesPerSector: 512,
          sectorsPerCluster: 1,
          reservedSectors: 1,
          numFats: 2,
          rootEntries: 64,
          sectorsPerFat: 2,
          totalSectors: Math.min(360, imageSectors),
          mediaDescriptor: 0xfc,
        };
      case 0xff: // 320KB (40 tracks, 2 sides, 8 sectors/track)
        return {
          bytesPerSector: 512,
          sectorsPerCluster: 2,
          reservedSectors: 1,
          numFats: 2,
          rootEntries: 112,
          sectorsPerFat: 1,
          totalSectors: Math.min(640, imageSectors),
          mediaDescriptor: 0xff,
        };
      case 0xfe: // 160KB (40 tracks, 1 side, 8 sectors/track)
        return {
          bytesPerSector: 512,
          sectorsPerCluster: 1,
          reservedSectors: 1,
          numFats: 2,
          rootEntries: 64,
          sectorsPerFat: 1,
          totalSectors: Math.min(320, imageSectors),
          mediaDescriptor: 0xfe,
        };
      case 0xf0: // 1.44MB (80 tracks, 2 sides, 18 sectors/track)
        return {
          bytesPerSector: 512,
          sectorsPerCluster: 1,
          reservedSectors: 1,
          numFats: 2,
          rootEntries: 224,
          sectorsPerFat: 9,
          totalSectors: Math.min(2880, imageSectors),
          mediaDescriptor: 0xf0,
        };
      default:
        break;
    }
  }

  // Pure size-based fallback for standard MSX disk image sizes
  if (size === 737280) {
    return {
      bytesPerSector: 512,
      sectorsPerCluster: 2,
      reservedSectors: 1,
      numFats: 2,
      rootEntries: 112,
      sectorsPerFat: 3,
      totalSectors: 1440,
      mediaDescriptor: 0xf9,
    };
  }
  if (size === 368640) {
    return {
      bytesPerSector: 512,
      sectorsPerCluster: 2,
      reservedSectors: 1,
      numFats: 2,
      rootEntries: 112,
      sectorsPerFat: 2,
      totalSectors: 720,
      mediaDescriptor: 0xf8,
    };
  }
  if (size === 184320) {
    return {
      bytesPerSector: 512,
      sectorsPerCluster: 1,
      reservedSectors: 1,
      numFats: 2,
      rootEntries: 64,
      sectorsPerFat: 2,
      totalSectors: 360,
      mediaDescriptor: 0xfc,
    };
  }

  return null;
}

function resolveGeometry(bytes: Uint8Array): Fat12Geometry | null {
  const bpb = parseBpb(bytes);
  if (bpb) return bpb;
  return inferMsxFallbackGeometry(bytes);
}

/**
 * Checks whether a buffer looks like an MSX FAT12 .DSK floppy disk image.
 */
export function isDskBuffer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 16384) return false;
  const geom = parseBpb(bytes);
  if (geom) {
    const fatOffset = geom.reservedSectors * geom.bytesPerSector;
    if (
      fatOffset + 3 <= bytes.byteLength &&
      bytes[fatOffset] >= 0xf0 &&
      bytes[fatOffset + 1] === 0xff &&
      bytes[fatOffset + 2] === 0xff
    ) {
      return true;
    }
  }
  // Standard MSX floppy image sizes with FAT magic at sector 1
  if (
    (bytes.byteLength === 737280 ||
      bytes.byteLength === 368640 ||
      bytes.byteLength === 184320 ||
      bytes.byteLength === 327680 ||
      bytes.byteLength === 163840) &&
    bytes[512] >= 0xf0 &&
    bytes[513] === 0xff &&
    bytes[514] === 0xff
  ) {
    return true;
  }
  return false;
}

function readFat12Entry(bytes: Uint8Array, fatOffset: number, cluster: number): number {
  const idx = fatOffset + Math.floor((cluster * 3) / 2);
  if (idx + 1 >= bytes.byteLength) return 0x0fff;
  const word = bytes[idx] | (bytes[idx + 1] << 8);
  return (cluster & 1) === 0 ? word & 0x0fff : (word >>> 4) & 0x0fff;
}

function decodeFat83Part(raw: Uint8Array): string {
  // Trim trailing spaces (0x20) and NULs (0x00)
  let end = raw.length;
  while (end > 0 && (raw[end - 1] === 0x20 || raw[end - 1] === 0x00)) {
    end--;
  }
  if (end === 0) return '';

  const slice = new Uint8Array(end);
  for (let i = 0; i < end; i++) {
    slice[i] = raw[i];
  }
  // MSX-DOS stores Kanji lead byte 0xE5 as 0x05 in directory entry byte 0
  if (slice[0] === 0x05) {
    slice[0] = 0xe5;
  }

  let decoded: string;
  try {
    decoded = new TextDecoder('shift_jis').decode(slice);
  } catch {
    decoded = String.fromCharCode(...slice);
  }
  return decoded.replace(/[\x00-\x1f]/g, '').trim().toUpperCase();
}

function readClusterChain(
  bytes: Uint8Array,
  geom: Fat12Geometry,
  fatOffset: number,
  dataStartOffset: number,
  startCluster: number,
  maxBytes?: number
): Uint8Array {
  const clusterSize = geom.sectorsPerCluster * geom.bytesPerSector;
  const maxClusters = Math.max(
    1,
    Math.floor((bytes.byteLength - dataStartOffset) / clusterSize) + 2
  );

  if (startCluster < 2) {
    return new Uint8Array(0);
  }

  const chunks: Uint8Array[] = [];
  const visited = new Set<number>();
  let cluster = startCluster;
  let totalRead = 0;

  while (cluster >= 2 && cluster < 0x0ff7 && !visited.has(cluster) && visited.size < maxClusters) {
    visited.add(cluster);
    const offset = dataStartOffset + (cluster - 2) * clusterSize;
    if (offset >= bytes.byteLength) break;

    const available = Math.min(clusterSize, bytes.byteLength - offset);
    const take =
      maxBytes !== undefined ? Math.min(available, Math.max(0, maxBytes - totalRead)) : available;
    if (take > 0) {
      chunks.push(bytes.subarray(offset, offset + take));
      totalRead += take;
    }
    if (maxBytes !== undefined && totalRead >= maxBytes) {
      break;
    }

    cluster = readFat12Entry(bytes, fatOffset, cluster);
  }

  const out = new Uint8Array(totalRead);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return out;
}

function parseDirectoryBuffer(
  imageBytes: Uint8Array,
  dirBytes: Uint8Array,
  geom: Fat12Geometry,
  fatOffset: number,
  dataStartOffset: number,
  dirPrefix: string,
  depth: number,
  visitedDirs: Set<number>,
  out: ExtractedDskEntry[]
): void {
  const entryCount = Math.floor(dirBytes.byteLength / 32);

  for (let i = 0; i < entryCount; i++) {
    const off = i * 32;
    const firstByte = dirBytes[off];

    // 0x00 marks end of directory table
    if (firstByte === 0x00) break;
    // 0xE5 marks deleted entry
    if (firstByte === 0xe5) continue;

    const attr = dirBytes[off + 11];
    // Skip VFAT Long File Name entries (attr == 0x0F)
    if ((attr & 0x0f) === 0x0f) continue;
    // Skip Volume Label entries (bit 3)
    if ((attr & 0x08) !== 0) continue;

    const base = decodeFat83Part(dirBytes.subarray(off, off + 8));
    const ext = decodeFat83Part(dirBytes.subarray(off + 8, off + 11));
    if (!base) continue;

    const name = ext ? `${base}.${ext}` : base;
    if (name === '.' || name === '..') continue;

    const startCluster = readU16(dirBytes, off + 26);
    const fileSize = readU32(dirBytes, off + 28);
    const fullPath = dirPrefix ? `${dirPrefix}/${name}` : name;

    // Subdirectory (bit 4)
    if ((attr & 0x10) !== 0) {
      if (depth < 8 && startCluster >= 2 && !visitedDirs.has(startCluster)) {
        visitedDirs.add(startCluster);
        const subDirBytes = readClusterChain(
          imageBytes,
          geom,
          fatOffset,
          dataStartOffset,
          startCluster
        );
        parseDirectoryBuffer(
          imageBytes,
          subDirBytes,
          geom,
          fatOffset,
          dataStartOffset,
          fullPath,
          depth + 1,
          visitedDirs,
          out
        );
      }
      continue;
    }

    // Regular file
    const clampedSize = Math.min(fileSize, imageBytes.byteLength);
    const fileBytes =
      clampedSize === 0
        ? new Uint8Array(0)
        : readClusterChain(
            imageBytes,
            geom,
            fatOffset,
            dataStartOffset,
            startCluster,
            clampedSize
          );

    out.push({
      path: fullPath,
      name,
      bytes: fileBytes,
    });
  }
}

/**
 * Parses an MSX FAT12 .DSK disk image (720KB 2DD, 360KB 1DD/2D, 180KB 1D, etc.)
 * and extracts all valid files from the root directory (and subdirectories).
 */
export function extractDskImage(buffer: ArrayBuffer | Uint8Array): ExtractedDskEntry[] {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 512 * 4) {
    throw new Error('DSK ファイルが破損しているかサイズが小さすぎます');
  }

  const geom = resolveGeometry(bytes);
  if (!geom) {
    throw new Error('有効な MSX FAT12 ディスクイメージ (.DSK) として認識できませんでした');
  }

  const fatOffset = geom.reservedSectors * geom.bytesPerSector;
  const rootDirOffset =
    (geom.reservedSectors + geom.numFats * geom.sectorsPerFat) * geom.bytesPerSector;
  const rootDirBytesLen = geom.rootEntries * 32;
  const rootDirSectors = Math.ceil(rootDirBytesLen / geom.bytesPerSector);
  const dataStartOffset = rootDirOffset + rootDirSectors * geom.bytesPerSector;

  if (rootDirOffset + rootDirBytesLen > bytes.byteLength) {
    throw new Error('DSK のルートディレクトリ情報がディスクサイズを超えています');
  }

  const rootDirSlice = bytes.subarray(rootDirOffset, rootDirOffset + rootDirBytesLen);
  const entries: ExtractedDskEntry[] = [];
  const visitedDirs = new Set<number>();

  parseDirectoryBuffer(
    bytes,
    rootDirSlice,
    geom,
    fatOffset,
    dataStartOffset,
    '',
    0,
    visitedDirs,
    entries
  );

  return entries;
}

export interface SectorFat12Entry {
  /** Relative path inside the disk image (e.g. "GLD-TITL" or "SUB/DATA.BIN"). */
  path: string;
  /** Basename of the file in 8.3 uppercase format (e.g. "GLD-TITL"). */
  name: string;
  startCluster: number;
  fileSize: number;
}

export interface SectorFat12Volume {
  geom: Fat12Geometry;
  fatBytes: Uint8Array;
  dataStartSector: number;
  entries: SectorFat12Entry[];
  readFileBytes(entry: SectorFat12Entry): Uint8Array;
}

/**
 * Parses FAT12 geometry from sector 0 (BPB) and sector 1 (FAT1 header),
 * without requiring the entire disk image in a contiguous buffer.
 */
function parseSectorGeometry(sector0: Uint8Array, sector1?: Uint8Array): Fat12Geometry | null {
  if (sector0.byteLength >= 512) {
    const bytesPerSector = readU16(sector0, 11);
    const sectorsPerCluster = sector0[13];
    const reservedSectors = readU16(sector0, 14);
    const numFats = sector0[16];
    const rootEntries = readU16(sector0, 17);
    const totalSectors16 = readU16(sector0, 19);
    const mediaDescriptor = sector0[21];
    const sectorsPerFat = readU16(sector0, 22);
    const totalSectors32 = readU32(sector0, 32);

    if (
      bytesPerSector === 512 &&
      VALID_CLUSTER_SIZES.has(sectorsPerCluster) &&
      reservedSectors >= 1 &&
      reservedSectors <= 64 &&
      numFats >= 1 &&
      numFats <= 2 &&
      rootEntries >= 16 &&
      rootEntries <= 1024 &&
      rootEntries % 16 === 0 &&
      sectorsPerFat >= 1 &&
      sectorsPerFat <= 16 &&
      mediaDescriptor >= 0xf0
    ) {
      const totalSectors =
        totalSectors16 > 0 ? totalSectors16 : totalSectors32 > 0 ? totalSectors32 : 1440;
      const rootDirSectors = Math.ceil((rootEntries * 32) / bytesPerSector);
      const dataStartSector = reservedSectors + numFats * sectorsPerFat + rootDirSectors;
      if (dataStartSector < totalSectors) {
        return {
          bytesPerSector,
          sectorsPerCluster,
          reservedSectors,
          numFats,
          rootEntries,
          sectorsPerFat,
          totalSectors,
          mediaDescriptor,
        };
      }
    }
  }

  if (
    sector1 &&
    sector1.byteLength >= 3 &&
    sector1[0] >= 0xf0 &&
    sector1[1] === 0xff &&
    sector1[2] === 0xff
  ) {
    switch (sector1[0]) {
      case 0xf9:
        return {
          bytesPerSector: 512,
          sectorsPerCluster: 2,
          reservedSectors: 1,
          numFats: 2,
          rootEntries: 112,
          sectorsPerFat: 3,
          totalSectors: 1440,
          mediaDescriptor: 0xf9,
        };
      case 0xf8:
      case 0xfd:
        return {
          bytesPerSector: 512,
          sectorsPerCluster: 2,
          reservedSectors: 1,
          numFats: 2,
          rootEntries: 112,
          sectorsPerFat: 2,
          totalSectors: 720,
          mediaDescriptor: sector1[0],
        };
      case 0xfc:
        return {
          bytesPerSector: 512,
          sectorsPerCluster: 1,
          reservedSectors: 1,
          numFats: 2,
          rootEntries: 64,
          sectorsPerFat: 2,
          totalSectors: 360,
          mediaDescriptor: 0xfc,
        };
      case 0xff:
        return {
          bytesPerSector: 512,
          sectorsPerCluster: 2,
          reservedSectors: 1,
          numFats: 2,
          rootEntries: 112,
          sectorsPerFat: 1,
          totalSectors: 640,
          mediaDescriptor: 0xff,
        };
      case 0xfe:
        return {
          bytesPerSector: 512,
          sectorsPerCluster: 1,
          reservedSectors: 1,
          numFats: 2,
          rootEntries: 64,
          sectorsPerFat: 1,
          totalSectors: 320,
          mediaDescriptor: 0xfe,
        };
      case 0xf0:
        return {
          bytesPerSector: 512,
          sectorsPerCluster: 1,
          reservedSectors: 1,
          numFats: 2,
          rootEntries: 224,
          sectorsPerFat: 9,
          totalSectors: 2880,
          mediaDescriptor: 0xf0,
        };
      default:
        break;
    }
  }

  return null;
}

/**
 * Mounts a FAT12 volume via a sector-read callback (e.g., Z80 H.PHYD / PHYDIO).
 * Reads only the boot sector, FAT, and directory sectors upfront; individual files
 * are read lazily on demand via `volume.readFileBytes(entry)`.
 */
export function mountSectorFat12Volume(
  readSector: (sector: number, mediaDescriptor: number) => Uint8Array | null
): SectorFat12Volume | null {
  const sector0 = readSector(0, 0xf9) ?? readSector(0, 0xf8);
  if (!sector0 || sector0.byteLength < 512) return null;

  const mediaHint = sector0[21] >= 0xf0 ? sector0[21] : 0xf9;
  const sector1 = readSector(1, mediaHint) ?? (mediaHint !== 0xf8 ? readSector(1, 0xf8) : null);
  const geom = parseSectorGeometry(sector0, sector1 ?? undefined);
  if (!geom) return null;

  const fatBytes = new Uint8Array(geom.sectorsPerFat * geom.bytesPerSector);
  for (let i = 0; i < geom.sectorsPerFat; i++) {
    const secIdx = geom.reservedSectors + i;
    const sec = secIdx === 1 && sector1 ? sector1 : readSector(secIdx, geom.mediaDescriptor);
    if (!sec || sec.byteLength < geom.bytesPerSector) return null;
    fatBytes.set(sec.subarray(0, geom.bytesPerSector), i * geom.bytesPerSector);
  }

  // Require standard FAT12 signature [mediaByte>=0xF0, 0xFF, 0xFF]
  if (fatBytes[0] < 0xf0 || fatBytes[1] !== 0xff || fatBytes[2] !== 0xff) {
    return null;
  }

  const rootDirStartSector = geom.reservedSectors + geom.numFats * geom.sectorsPerFat;
  const rootDirSectors = Math.ceil((geom.rootEntries * 32) / geom.bytesPerSector);
  const dataStartSector = rootDirStartSector + rootDirSectors;

  const rootDirBytes = new Uint8Array(rootDirSectors * geom.bytesPerSector);
  for (let i = 0; i < rootDirSectors; i++) {
    const sec = readSector(rootDirStartSector + i, geom.mediaDescriptor);
    if (!sec || sec.byteLength < geom.bytesPerSector) return null;
    rootDirBytes.set(sec.subarray(0, geom.bytesPerSector), i * geom.bytesPerSector);
  }

  const readClusterChainSectors = (startCluster: number, maxBytes?: number): Uint8Array => {
    if (startCluster < 2) return new Uint8Array(0);
    const maxClusters = Math.max(
      1,
      Math.floor((geom.totalSectors - dataStartSector) / geom.sectorsPerCluster) + 2
    );
    const chunks: Uint8Array[] = [];
    const visited = new Set<number>();
    let cluster = startCluster;
    let totalRead = 0;

    while (cluster >= 2 && cluster < 0x0ff7 && !visited.has(cluster) && visited.size < maxClusters) {
      visited.add(cluster);
      const firstSector = dataStartSector + (cluster - 2) * geom.sectorsPerCluster;
      for (let s = 0; s < geom.sectorsPerCluster; s++) {
        const sec = readSector(firstSector + s, geom.mediaDescriptor);
        if (!sec || sec.byteLength < geom.bytesPerSector) {
          cluster = 0x0fff;
          break;
        }
        const take =
          maxBytes !== undefined
            ? Math.min(geom.bytesPerSector, Math.max(0, maxBytes - totalRead))
            : geom.bytesPerSector;
        if (take > 0) {
          chunks.push(sec.slice(0, take));
          totalRead += take;
        }
        if (maxBytes !== undefined && totalRead >= maxBytes) {
          cluster = 0x0fff;
          break;
        }
      }
      if (cluster >= 0x0ff7) break;
      cluster = readFat12Entry(fatBytes, 0, cluster);
    }

    const out = new Uint8Array(totalRead);
    let pos = 0;
    for (const chunk of chunks) {
      out.set(chunk, pos);
      pos += chunk.byteLength;
    }
    return out;
  };

  const entries: SectorFat12Entry[] = [];
  const visitedDirs = new Set<number>();

  const parseDir = (dirBytes: Uint8Array, dirPrefix: string, depth: number): void => {
    const entryCount = Math.floor(dirBytes.byteLength / 32);
    for (let i = 0; i < entryCount; i++) {
      const off = i * 32;
      const firstByte = dirBytes[off];
      if (firstByte === 0x00) break;
      if (firstByte === 0xe5) continue;

      const attr = dirBytes[off + 11];
      if ((attr & 0x0f) === 0x0f) continue;
      if ((attr & 0x08) !== 0) continue;

      const base = decodeFat83Part(dirBytes.subarray(off, off + 8));
      const ext = decodeFat83Part(dirBytes.subarray(off + 8, off + 11));
      if (!base) continue;

      const name = ext ? `${base}.${ext}` : base;
      if (name === '.' || name === '..') continue;

      const startCluster = readU16(dirBytes, off + 26);
      const fileSize = readU32(dirBytes, off + 28);
      const fullPath = dirPrefix ? `${dirPrefix}/${name}` : name;

      if ((attr & 0x10) !== 0) {
        if (depth < 8 && startCluster >= 2 && !visitedDirs.has(startCluster)) {
          visitedDirs.add(startCluster);
          const subDirBytes = readClusterChainSectors(startCluster);
          parseDir(subDirBytes, fullPath, depth + 1);
        }
        continue;
      }

      entries.push({
        path: fullPath,
        name,
        startCluster,
        fileSize: Math.min(fileSize, geom.totalSectors * geom.bytesPerSector),
      });
    }
  };

  parseDir(rootDirBytes, '', 0);

  return {
    geom,
    fatBytes,
    dataStartSector,
    entries,
    readFileBytes(entry: SectorFat12Entry): Uint8Array {
      if (entry.fileSize === 0) return new Uint8Array(0);
      return readClusterChainSectors(entry.startCluster, entry.fileSize);
    },
  };
}

/**
 * Scans a MegaROM binary on 8KB bank boundaries for an embedded uncompressed
 * MSX FAT12 disk image (common in dsk2rom / ROM-disk cartridges such as 8KB kernel + 720KB DSK).
 * Returns the byte offset of the embedded disk image, or -1 if none is found.
 */
export function findEmbeddedDskOffset(romBytes: Uint8Array): number {
  const minDiskSize = 16384;
  for (let offset = 0x2000; offset + minDiskSize <= romBytes.byteLength; offset += 0x2000) {
    const slice = romBytes.subarray(offset);
    if (isDskBuffer(slice)) {
      return offset;
    }
    // Also detect padded MSX-DOS 1 images (no BPB) by matching dual FAT1 + FAT2 headers
    const fat1Media = slice[512];
    if (fat1Media >= 0xf8 && slice[513] === 0xff && slice[514] === 0xff) {
      const spf = fat1Media === 0xf9 ? 3 : fat1Media === 0xf8 || fat1Media === 0xfd || fat1Media === 0xfc ? 2 : 1;
      const fat2Off = (1 + spf) * 512;
      if (
        fat2Off + 3 <= slice.byteLength &&
        slice[fat2Off] === fat1Media &&
        slice[fat2Off + 1] === 0xff &&
        slice[fat2Off + 2] === 0xff
      ) {
        return offset;
      }
    }
  }
  return -1;
}

