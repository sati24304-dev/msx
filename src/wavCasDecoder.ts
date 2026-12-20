/**
 * MSX Cassette Tape Audio (.WAV) FSK Decoder.
 *
 * Decodes PCM WAV recordings of MSX cassette tapes (1200 baud or 2400 baud Kansas City / MSX FSK):
 *   - 1200 baud: bit '0' = 1 cycle of 1200 Hz, bit '1' = 2 cycles of 2400 Hz
 *   - 2400 baud: bit '0' = 1 cycle of 2400 Hz, bit '1' = 2 cycles of 4800 Hz
 *   - Framing  : 1 start bit (0), 8 data bits (LSB first), 2 stop bits (1, 1)
 *
 * Output is a standard MSX .CAS byte stream (blocks prefixed with 1F A6 DE BA CC 13 7D 74),
 * ready to be passed directly into extractCasArchive().
 */

import { CAS_HEADER } from './casReader';

export interface WavCasDecodeResult {
  casBytes: Uint8Array;
  baud: number;
  blockCount: number;
  sampleRate: number;
}

/**
 * Checks whether a buffer has a RIFF/WAVE header.
 */
export function isWavBuffer(data: Uint8Array): boolean {
  if (data.length < 12) return false;
  return (
    data[0] === 0x52 && // R
    data[1] === 0x49 && // I
    data[2] === 0x46 && // F
    data[3] === 0x46 && // F
    data[8] === 0x57 && // W
    data[9] === 0x41 && // A
    data[10] === 0x56 && // V
    data[11] === 0x45 // E
  );
}

interface ParsedWavPcm {
  sampleRate: number;
  samples: Float32Array;
}

function readU16LE(buf: Uint8Array, off: number): number {
  return buf[off] | (buf[off + 1] << 8);
}

function readU32LE(buf: Uint8Array, off: number): number {
  return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0;
}

function parseWavPcm(data: Uint8Array): ParsedWavPcm {
  if (!isWavBuffer(data)) {
    throw new Error('有効な RIFF/WAVE ファイルではありません');
  }

  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let pcmOffset = -1;
  let pcmSize = 0;

  let pos = 12;
  while (pos + 8 <= data.length) {
    const id = String.fromCharCode(data[pos], data[pos + 1], data[pos + 2], data[pos + 3]);
    const chunkSize = readU32LE(data, pos + 4);
    const bodyStart = pos + 8;

    if (id === 'fmt ' && bodyStart + 16 <= data.length) {
      audioFormat = readU16LE(data, bodyStart);
      numChannels = readU16LE(data, bodyStart + 2);
      sampleRate = readU32LE(data, bodyStart + 4);
      bitsPerSample = readU16LE(data, bodyStart + 14);
    } else if (id === 'data') {
      pcmOffset = bodyStart;
      pcmSize = Math.min(chunkSize, data.length - bodyStart);
      break;
    }

    pos = bodyStart + chunkSize + (chunkSize & 1);
  }

  if (pcmOffset < 0 || pcmSize <= 0 || sampleRate <= 0 || numChannels <= 0) {
    throw new Error('WAV のフォーマットまたは音声データが見つかりません');
  }
  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error(`未対応の WAV 圧縮形式です (format=${audioFormat}, PCM非圧縮のみ対応)`);
  }

  const bytesPerSample = bitsPerSample >> 3;
  if (bytesPerSample !== 1 && bytesPerSample !== 2 && bytesPerSample !== 4) {
    throw new Error(`未対応の量子化ビット数です (${bitsPerSample}bit)`);
  }

  const frameStride = bytesPerSample * numChannels;
  const frameCount = Math.floor(pcmSize / frameStride);
  const samples = new Float32Array(frameCount);
  const view = new DataView(data.buffer, data.byteOffset + pcmOffset, pcmSize);

  // Mix to mono and compute DC mean
  let mean = 0;
  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    const base = i * frameStride;
    for (let ch = 0; ch < numChannels; ch++) {
      const off = base + ch * bytesPerSample;
      let v = 0;
      if (audioFormat === 3 && bytesPerSample === 4) {
        v = view.getFloat32(off, true);
      } else if (bytesPerSample === 1) {
        v = (data[pcmOffset + off] - 128) / 128;
      } else if (bytesPerSample === 2) {
        v = view.getInt16(off, true) / 32768;
      } else if (bytesPerSample === 4) {
        v = view.getInt32(off, true) / 2147483648;
      }
      sum += v;
    }
    const mono = sum / numChannels;
    samples[i] = mono;
    mean += mono;
  }

  if (frameCount > 0) {
    mean /= frameCount;
    for (let i = 0; i < frameCount; i++) {
      samples[i] -= mean;
    }
  }

  return { sampleRate, samples };
}

/**
 * Extracts zero-crossing half-wave pulse widths (in samples) with sub-sample linear interpolation.
 */
function extractHalfWavePulses(samples: Float32Array): Float32Array {
  // Estimate noise floor using peak amplitude so tiny DC ripple in silent gaps doesn't create fake pulses
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }
  const hysteresis = Math.max(0.015, peak * 0.04);

  const crossings: number[] = [];
  let state = 0; // -1 = below -hyst, +1 = above +hyst
  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const cur = samples[i];
    if (state <= 0 && cur > hysteresis) {
      const denom = cur - prev;
      const frac = denom !== 0 ? (0 - prev) / denom : 0;
      crossings.push(i - 1 + Math.max(0, Math.min(1, frac)));
      state = 1;
    } else if (state >= 0 && cur < -hysteresis) {
      const denom = cur - prev;
      const frac = denom !== 0 ? (0 - prev) / denom : 0;
      crossings.push(i - 1 + Math.max(0, Math.min(1, frac)));
      state = -1;
    }
  }

  const widths = new Float32Array(Math.max(0, crossings.length - 1));
  for (let i = 0; i < widths.length; i++) {
    widths[i] = crossings[i + 1] - crossings[i];
  }
  return widths;
}

/**
 * Decodes MSX FSK cassette audio (.WAV) into a .CAS byte stream.
 */
export function decodeWavToCas(data: Uint8Array): WavCasDecodeResult {
  const { sampleRate, samples } = parseWavPcm(data);
  const pulses = extractHalfWavePulses(samples);
  if (pulses.length < 200) {
    throw new Error('WAV からカセット信号（FSKパルス）を検出できませんでした');
  }

  // Expected half-wave durations in samples:
  //   1200 baud: short (2400Hz half-wave) = sampleRate / 4800, long (1200Hz half-wave) = sampleRate / 2400
  //   2400 baud: short (4800Hz half-wave) = sampleRate / 9600, long (2400Hz half-wave) = sampleRate / 4800
  const halfShort1200 = sampleRate / 4800;
  const halfShort2400 = sampleRate / 9600;

  const blocks: Uint8Array[] = [];
  let detectedBaud = 1200;

  let idx = 0;
  const n = pulses.length;

  const isClose = (w: number, target: number): boolean => w >= target * 0.62 && w <= target * 1.38;

  while (idx < n - 80) {
    // 1. Scan for a leader tone (at least 80 consecutive uniform short half-waves of 2400Hz or 4800Hz)
    let leaderBaud = 0;
    let leaderStart = -1;
    let leaderCount = 0;
    let leaderSum = 0;

    while (idx < n - 80) {
      const w = pulses[idx];
      let candBaud = 0;
      let target = 0;
      if (isClose(w, halfShort1200)) {
        candBaud = 1200;
        target = halfShort1200;
      } else if (isClose(w, halfShort2400)) {
        candBaud = 2400;
        target = halfShort2400;
      }

      if (candBaud !== 0) {
        let count = 0;
        let sum = 0;
        let j = idx;
        while (j < n && isClose(pulses[j], target)) {
          sum += pulses[j];
          count++;
          j++;
        }
        if (count >= 80) {
          leaderBaud = candBaud;
          leaderStart = idx;
          leaderCount = count;
          leaderSum = sum;
          idx = j;
          break;
        }
        idx = j > idx ? j : idx + 1;
      } else {
        idx++;
      }
    }

    if (leaderStart < 0 || leaderBaud === 0) break;

    detectedBaud = leaderBaud;
    const avgShort = leaderSum / leaderCount;
    const threshold = avgShort * 1.45;
    const maxValidLong = avgShort * 3.2;
    const minValidShort = avgShort * 0.45;

    // 2. Decode bytes following the leader tone
    const blockBytes: number[] = [];

    const readBit = (): 0 | 1 | -1 => {
      if (idx + 1 >= n) return -1;
      const w0 = pulses[idx];
      if (w0 < minValidShort || w0 > maxValidLong) return -1;

      if (w0 >= threshold) {
        // Bit '0': 2 long half-waves
        const w1 = pulses[idx + 1];
        if (w1 < minValidShort || w1 > maxValidLong) return -1;
        idx += 2;
        return 0;
      } else {
        // Bit '1': 4 short half-waves
        if (idx + 3 >= n) return -1;
        // Verify remaining short half-waves (allow slight jitter)
        for (let k = 1; k < 4; k++) {
          const wk = pulses[idx + k];
          if (wk < minValidShort || wk > threshold * 1.15) {
            return -1;
          }
        }
        idx += 4;
        return 1;
      }
    };

    while (idx < n - 20) {
      // Skip any remaining short pulses (stop bits / inter-byte pilot) until we see a long pulse (start bit '0')
      let shortSkipped = 0;
      while (idx < n && pulses[idx] >= minValidShort && pulses[idx] < threshold) {
        idx++;
        shortSkipped++;
        // If we hit a very long run of short pulses (>48 half-waves = >12 bit-times), a new leader has started
        if (shortSkipped > 48 && blockBytes.length > 0) {
          break;
        }
      }
      if (shortSkipped > 48 && blockBytes.length > 0) {
        // Rewind slightly so the outer loop detects the new leader cleanly
        idx = Math.max(0, idx - 48);
        break;
      }
      if (idx >= n - 18) break;
      if (pulses[idx] > maxValidLong || pulses[idx] < minValidShort) {
        // Silence or glitch ends this block
        idx++;
        break;
      }

      // Start bit must be '0'
      const startBit = readBit();
      if (startBit !== 0) break;

      let byteVal = 0;
      let ok = true;
      for (let b = 0; b < 8; b++) {
        const bit = readBit();
        if (bit < 0) {
          ok = false;
          break;
        }
        if (bit === 1) {
          byteVal |= 1 << b;
        }
      }
      if (!ok) break;

      // Consume 2 stop bits (1, 1) — tolerate 1 stop bit if slightly truncated
      const stop1 = readBit();
      if (stop1 !== 1) break;
      if (idx + 3 < n && pulses[idx] < threshold) {
        readBit();
      }

      blockBytes.push(byteVal);
    }

    if (blockBytes.length > 0) {
      blocks.push(new Uint8Array(blockBytes));
    }
  }

  if (blocks.length === 0) {
    throw new Error(
      'WAV から MSX カセットデータを復調できませんでした（1200bps / 2400bps の FSK 音声が必要です）'
    );
  }

  // Pack decoded blocks into 8-byte-aligned .CAS format
  let totalSize = 0;
  const paddedSizes: number[] = [];
  for (const blk of blocks) {
    const padded = Math.ceil(blk.length / 8) * 8;
    paddedSizes.push(padded);
    totalSize += CAS_HEADER.length + padded;
  }

  const casBytes = new Uint8Array(totalSize);
  let outPos = 0;
  for (let i = 0; i < blocks.length; i++) {
    casBytes.set(CAS_HEADER, outPos);
    outPos += CAS_HEADER.length;
    casBytes.set(blocks[i], outPos);
    outPos += paddedSizes[i];
  }

  return {
    casBytes,
    baud: detectedBaud,
    blockCount: blocks.length,
    sampleRate,
  };
}
