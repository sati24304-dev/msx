/**
 * MSX State Save (.STA) Serializer & Deserializer.
 *
 * Captures and restores the complete state of the Retro BASIC Dojo MSX environment:
 *   - Editor BASIC / ASM source code & active tab
 *   - Virtual disk files
 *   - VDP state (128KB VRAM, VDP registers R#0..R#46, 16-color palette, screen mode, colors, cursor)
 *   - Main RAM (64KB), Page 0/1 RAM, slot/mapper registers, mounted cartridge ROM, Z80 CPU registers
 */

export const STA_MAGIC = 'MSX_DOJO_STATE_V1';

export interface DisplayStateSnapshot {
  screenMode: number;
  fgColor: number;
  bgColor: number;
  bdColor: number;
  textCols: number;
  marginX: number;
  cursorX: number;
  cursorY: number;
  displayPage: number;
  activePage: number;
  spriteSize: number;
  vramCustomized: boolean;
  vramExtendedColor: boolean;
  vdpRegsB64: string;
  paletteRgb: Array<[number, number, number]>;
  vramB64: string;
}

export interface Z80CpuStateSnapshot {
  a: number;
  f: number;
  b: number;
  c: number;
  d: number;
  e: number;
  h: number;
  l: number;
  a_: number;
  f_: number;
  b_: number;
  c_: number;
  d_: number;
  e_: number;
  h_: number;
  l_: number;
  ix: number;
  iy: number;
  sp: number;
  pc: number;
  i: number;
  r: number;
  iff1: boolean;
  iff2: boolean;
  im: number;
  halted: boolean;
}

export interface InterpreterStateSnapshot {
  ramB64: string;
  page0RamB64: string;
  page1RamB64: string;
  page1RamBloaded: boolean;
  primarySlotReg: number;
  secondarySlotRegs: number[];
  mapperRegs: number[];
  bdosDtaAddr: number;
  cartRomName: string | null;
  cartRomStartAddr: number;
  cartRomEndAddr: number;
  cartRomB64: string | null;
  megaRomMapperType?: 'ascii8' | 'ascii16' | 'konami' | 'konami_scc' | null;
  megaRomBanks?: number[];
  megaRomSccEnabled?: boolean;
  comProgramRunning: boolean;
  cpu: Z80CpuStateSnapshot;
  activeZ80Label: string | null;
  activeZ80Kind: 'stmt' | 'usr' | 'asm' | null;
}

export interface VirtualDiskEntrySnapshot {
  name: string;
  relativePath?: string;
  bytesB64: string;
}

export interface MsxStateSavePayload {
  magic: typeof STA_MAGIC;
  version: 1;
  savedAt: string;
  editor: {
    basicCode: string;
    asmCode: string;
    activeTab: 'basic' | 'asm' | 'dat';
    loadedFileBaseName: string | null;
  };
  display: DisplayStateSnapshot;
  interpreter: InterpreterStateSnapshot;
  virtualDisk: VirtualDiskEntrySnapshot[];
}

export function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i) & 0xff;
  }
  return out;
}

export function isStaBuffer(data: Uint8Array): boolean {
  if (data.length < 32 || data[0] !== 0x7b /* '{' */) return false;
  const head = new TextDecoder('utf-8', { fatal: false }).decode(
    data.subarray(0, Math.min(data.length, 96))
  );
  return head.includes(STA_MAGIC);
}

export function serializeStateSave(payload: MsxStateSavePayload): Uint8Array {
  const json = JSON.stringify(payload);
  return new TextEncoder().encode(json);
}

export function deserializeStateSave(data: Uint8Array): MsxStateSavePayload {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    throw new Error('ステートセーブ (.sta) の文字コードが不正です');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('ステートセーブ (.sta) の形式が壊れています');
  }
  const obj = parsed as Partial<MsxStateSavePayload> | null;
  if (!obj || obj.magic !== STA_MAGIC || obj.version !== 1 || !obj.display || !obj.interpreter) {
    throw new Error('未対応のステートセーブ (.sta) 形式です（このアプリで保存した .sta ファイルに対応しています）');
  }
  return obj as MsxStateSavePayload;
}
