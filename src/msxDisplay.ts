import { MSX_COLORS } from './commands';
import { HqCurveScaler } from './hqScaler';
import {
  base64ToUint8,
  uint8ToBase64,
  type DisplayStateSnapshot,
} from './stateSave';

export const MSX_WIDTH = 256;
export const MSX_HEIGHT = 192;
const SCALE = 2;
const HQ_SCALE = 4;
const COLS = 32;
const ROWS = 24;
const MAX_CRTCNT = 25;
const CELL_W = 8 * SCALE;
const CELL_H = 8 * SCALE;

interface TextCell {
  ch: string;
  fg: number;
  wide: boolean;
  vramCode?: number;
}

interface SpritePlane {
  x: number;
  y: number;
  color: number;
  pattern: number;
  ec?: boolean;
  colorSet?: boolean;
}

interface RasterSplitState {
  y: number;
  screenMode: number;
  r0: number;
  r1: number;
  r2: number;
  r3: number;
  r4: number;
  r7: number;
  r8: number;
  r10: number;
  vramExtendedColor: boolean;
}

// Precomputed RGB palette matching MSX_COLORS (0..15)
const MSX_RGB: Array<[number, number, number]> = MSX_COLORS.map((c) => {
  const hex = c.hex.replace('#', '');
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
});

// Compact authentic 8x8 MSX-style ASCII bitmap font (ASCII 32..126)
// Stored as 8 bytes per glyph (MSB = leftmost pixel)
const BUILTIN_FONT_ROWS: Record<number, number[]> = {
  // MSX Japanese graphic characters (0x01..0x1F: 月火水木金土日年円時分秒百千万π┴┬┤├┼│─┌┐└┘×大中小)
  0x01: [0x3c, 0x24, 0x3c, 0x24, 0x3c, 0x24, 0x44, 0x00], // 月
  0x02: [0x10, 0x54, 0x54, 0x10, 0x28, 0x44, 0x82, 0x00], // 火
  0x03: [0x10, 0x12, 0x74, 0x18, 0x28, 0x44, 0x30, 0x00], // 水
  0x04: [0x10, 0x7c, 0x10, 0x38, 0x54, 0x92, 0x10, 0x00], // 木
  0x05: [0x10, 0x28, 0x7c, 0x10, 0x7c, 0x54, 0xfe, 0x00], // 金
  0x06: [0x10, 0x10, 0x7c, 0x10, 0x10, 0x10, 0xfe, 0x00], // 土
  0x07: [0x7c, 0x44, 0x44, 0x7c, 0x44, 0x44, 0x7c, 0x00], // 日
  0x08: [0x40, 0xfe, 0x50, 0x7c, 0x50, 0xfe, 0x10, 0x00], // 年
  0x09: [0x7e, 0x52, 0x52, 0x7e, 0x42, 0x42, 0x46, 0x00], // 円
  0x0a: [0xe8, 0xbc, 0xe8, 0xbe, 0xe4, 0xbe, 0x04, 0x00], // 時
  0x0b: [0x28, 0x44, 0xfe, 0x22, 0x22, 0x42, 0x8c, 0x00], // 分
  0x0c: [0xe4, 0x44, 0xf5, 0x44, 0xe2, 0x44, 0x58, 0x00], // 秒
  0x0d: [0xfe, 0x10, 0x7c, 0x44, 0x7c, 0x44, 0x7c, 0x00], // 百
  0x0e: [0x1c, 0x70, 0x10, 0xfe, 0x10, 0x10, 0x10, 0x00], // 千
  0x0f: [0xfe, 0x20, 0x3e, 0x22, 0x22, 0x42, 0x8c, 0x00], // 万
  0x10: [0x00, 0x7e, 0x24, 0x24, 0x24, 0x24, 0x42, 0x00], // π
  0x11: [0x18, 0x18, 0x18, 0xff, 0xff, 0x00, 0x00, 0x00], // ┴
  0x12: [0x00, 0x00, 0x00, 0xff, 0xff, 0x18, 0x18, 0x18], // ┬
  0x13: [0x18, 0x18, 0x18, 0xf8, 0xf8, 0x18, 0x18, 0x18], // ┤
  0x14: [0x18, 0x18, 0x18, 0x1f, 0x1f, 0x18, 0x18, 0x18], // ├
  0x15: [0x18, 0x18, 0x18, 0xff, 0xff, 0x18, 0x18, 0x18], // ┼
  0x16: [0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18], // │
  0x17: [0x00, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00, 0x00], // ─
  0x18: [0x00, 0x00, 0x00, 0x1f, 0x1f, 0x18, 0x18, 0x18], // ┌
  0x19: [0x00, 0x00, 0x00, 0xf8, 0xf8, 0x18, 0x18, 0x18], // ┐
  0x1a: [0x18, 0x18, 0x18, 0x1f, 0x1f, 0x00, 0x00, 0x00], // └
  0x1b: [0x18, 0x18, 0x18, 0xf8, 0xf8, 0x00, 0x00, 0x00], // ┘
  0x1c: [0x00, 0x42, 0x24, 0x18, 0x24, 0x42, 0x00, 0x00], // ×
  0x1d: [0x10, 0x10, 0xfe, 0x10, 0x28, 0x44, 0x82, 0x00], // 大
  0x1e: [0x10, 0xfe, 0x92, 0x92, 0xfe, 0x10, 0x10, 0x00], // 中
  0x1f: [0x10, 0x10, 0x54, 0x54, 0x92, 0x10, 0x30, 0x00], // 小
  32: [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00], // ' '
  33: [0x18, 0x18, 0x18, 0x18, 0x18, 0x00, 0x18, 0x00], // '!'
  34: [0x6c, 0x6c, 0x24, 0x00, 0x00, 0x00, 0x00, 0x00], // '"'
  35: [0x24, 0x7e, 0x24, 0x24, 0x7e, 0x24, 0x00, 0x00], // '#'
  36: [0x18, 0x3e, 0x58, 0x3c, 0x1a, 0x7c, 0x18, 0x00], // '$'
  37: [0x62, 0x64, 0x08, 0x10, 0x26, 0x46, 0x00, 0x00], // '%'
  38: [0x38, 0x44, 0x38, 0x54, 0x48, 0x34, 0x00, 0x00], // '&'
  39: [0x18, 0x18, 0x30, 0x00, 0x00, 0x00, 0x00, 0x00], // '''
  40: [0x0c, 0x18, 0x30, 0x30, 0x30, 0x18, 0x0c, 0x00], // '('
  41: [0x30, 0x18, 0x0c, 0x0c, 0x0c, 0x18, 0x30, 0x00], // ')'
  42: [0x00, 0x24, 0x18, 0x7e, 0x18, 0x24, 0x00, 0x00], // '*'
  43: [0x00, 0x18, 0x18, 0x7e, 0x18, 0x18, 0x00, 0x00], // '+'
  44: [0x00, 0x00, 0x00, 0x00, 0x00, 0x18, 0x18, 0x30], // ','
  45: [0x00, 0x00, 0x00, 0x7e, 0x00, 0x00, 0x00, 0x00], // '-'
  46: [0x00, 0x00, 0x00, 0x00, 0x00, 0x18, 0x18, 0x00], // '.'
  47: [0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x00, 0x00], // '/'
  48: [0x3c, 0x46, 0x4a, 0x52, 0x62, 0x42, 0x3c, 0x00], // '0'
  49: [0x18, 0x38, 0x18, 0x18, 0x18, 0x18, 0x7e, 0x00], // '1'
  50: [0x3c, 0x42, 0x02, 0x1c, 0x20, 0x40, 0x7e, 0x00], // '2'
  51: [0x3c, 0x42, 0x02, 0x1c, 0x02, 0x42, 0x3c, 0x00], // '3'
  52: [0x0c, 0x1c, 0x2c, 0x4c, 0x7e, 0x0c, 0x0c, 0x00], // '4'
  53: [0x7e, 0x40, 0x7c, 0x02, 0x02, 0x42, 0x3c, 0x00], // '5'
  54: [0x3c, 0x40, 0x7c, 0x42, 0x42, 0x42, 0x3c, 0x00], // '6'
  55: [0x7e, 0x02, 0x04, 0x08, 0x10, 0x10, 0x10, 0x00], // '7'
  56: [0x3c, 0x42, 0x42, 0x3c, 0x42, 0x42, 0x3c, 0x00], // '8'
  57: [0x3c, 0x42, 0x42, 0x3e, 0x02, 0x04, 0x38, 0x00], // '9'
  58: [0x00, 0x18, 0x18, 0x00, 0x18, 0x18, 0x00, 0x00], // ':'
  59: [0x00, 0x18, 0x18, 0x00, 0x18, 0x18, 0x30, 0x00], // ';'
  60: [0x06, 0x18, 0x60, 0x60, 0x18, 0x06, 0x00, 0x00], // '<'
  61: [0x00, 0x00, 0x7e, 0x00, 0x7e, 0x00, 0x00, 0x00], // '='
  62: [0x60, 0x18, 0x06, 0x06, 0x18, 0x60, 0x00, 0x00], // '>'
  63: [0x3c, 0x42, 0x04, 0x18, 0x18, 0x00, 0x18, 0x00], // '?'
  64: [0x3c, 0x42, 0x5e, 0x56, 0x5e, 0x40, 0x3c, 0x00], // '@'
  65: [0x38, 0x44, 0x44, 0x7c, 0x44, 0x44, 0x44, 0x00], // 'A'
  66: [0x78, 0x44, 0x44, 0x78, 0x44, 0x44, 0x78, 0x00], // 'B'
  67: [0x3c, 0x42, 0x40, 0x40, 0x40, 0x42, 0x3c, 0x00], // 'C'
  68: [0x78, 0x44, 0x42, 0x42, 0x42, 0x44, 0x78, 0x00], // 'D'
  69: [0x7e, 0x40, 0x40, 0x78, 0x40, 0x40, 0x7e, 0x00], // 'E'
  70: [0x7e, 0x40, 0x40, 0x78, 0x40, 0x40, 0x40, 0x00], // 'F'
  71: [0x3c, 0x42, 0x40, 0x4e, 0x42, 0x42, 0x3e, 0x00], // 'G'
  72: [0x44, 0x44, 0x44, 0x7c, 0x44, 0x44, 0x44, 0x00], // 'H'
  73: [0x3c, 0x18, 0x18, 0x18, 0x18, 0x18, 0x3c, 0x00], // 'I'
  74: [0x1e, 0x04, 0x04, 0x04, 0x44, 0x44, 0x38, 0x00], // 'J'
  75: [0x44, 0x48, 0x50, 0x60, 0x50, 0x48, 0x44, 0x00], // 'K'
  76: [0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x7e, 0x00], // 'L'
  77: [0x42, 0x66, 0x5a, 0x42, 0x42, 0x42, 0x42, 0x00], // 'M'
  78: [0x42, 0x62, 0x52, 0x4a, 0x46, 0x42, 0x42, 0x00], // 'N'
  79: [0x3c, 0x42, 0x42, 0x42, 0x42, 0x42, 0x3c, 0x00], // 'O'
  80: [0x78, 0x44, 0x44, 0x78, 0x40, 0x40, 0x40, 0x00], // 'P'
  81: [0x3c, 0x42, 0x42, 0x42, 0x4a, 0x44, 0x3a, 0x00], // 'Q'
  82: [0x78, 0x44, 0x44, 0x78, 0x48, 0x44, 0x42, 0x00], // 'R'
  83: [0x3c, 0x42, 0x40, 0x3c, 0x02, 0x42, 0x3c, 0x00], // 'S'
  84: [0x7e, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x00], // 'T'
  85: [0x42, 0x42, 0x42, 0x42, 0x42, 0x42, 0x3c, 0x00], // 'U'
  86: [0x42, 0x42, 0x42, 0x42, 0x24, 0x24, 0x18, 0x00], // 'V'
  87: [0x42, 0x42, 0x42, 0x42, 0x5a, 0x66, 0x42, 0x00], // 'W'
  88: [0x42, 0x24, 0x18, 0x18, 0x24, 0x42, 0x42, 0x00], // 'X'
  89: [0x42, 0x24, 0x18, 0x18, 0x18, 0x18, 0x18, 0x00], // 'Y'
  90: [0x7e, 0x04, 0x08, 0x10, 0x20, 0x40, 0x7e, 0x00], // 'Z'
  91: [0x3c, 0x30, 0x30, 0x30, 0x30, 0x30, 0x3c, 0x00], // '['
  92: [0x40, 0x20, 0x10, 0x08, 0x04, 0x02, 0x00, 0x00], // '\'
  93: [0x3c, 0x0c, 0x0c, 0x0c, 0x0c, 0x0c, 0x3c, 0x00], // ']'
  94: [0x18, 0x24, 0x42, 0x00, 0x00, 0x00, 0x00, 0x00], // '^'
  95: [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x7e, 0x00], // '_'
  96: [0x30, 0x18, 0x0c, 0x00, 0x00, 0x00, 0x00, 0x00], // '`'
  97: [0x00, 0x00, 0x38, 0x04, 0x3c, 0x44, 0x3c, 0x00], // 'a'
  98: [0x40, 0x40, 0x78, 0x44, 0x44, 0x44, 0x78, 0x00], // 'b'
  99: [0x00, 0x00, 0x3c, 0x40, 0x40, 0x40, 0x3c, 0x00], // 'c'
  100: [0x04, 0x04, 0x3c, 0x44, 0x44, 0x44, 0x3c, 0x00], // 'd'
  101: [0x00, 0x00, 0x38, 0x44, 0x7c, 0x40, 0x3c, 0x00], // 'e'
  102: [0x1c, 0x20, 0x78, 0x20, 0x20, 0x20, 0x20, 0x00], // 'f'
  103: [0x00, 0x00, 0x3c, 0x44, 0x44, 0x3c, 0x04, 0x38], // 'g'
  104: [0x40, 0x40, 0x78, 0x44, 0x44, 0x44, 0x44, 0x00], // 'h'
  105: [0x18, 0x00, 0x38, 0x18, 0x18, 0x18, 0x3c, 0x00], // 'i'
  106: [0x0c, 0x00, 0x1c, 0x0c, 0x0c, 0x4c, 0x38, 0x00], // 'j'
  107: [0x40, 0x40, 0x48, 0x50, 0x60, 0x50, 0x48, 0x00], // 'k'
  108: [0x38, 0x18, 0x18, 0x18, 0x18, 0x18, 0x3c, 0x00], // 'l'
  109: [0x00, 0x00, 0x6c, 0x52, 0x52, 0x52, 0x52, 0x00], // 'm'
  110: [0x00, 0x00, 0x78, 0x44, 0x44, 0x44, 0x44, 0x00], // 'n'
  111: [0x00, 0x00, 0x38, 0x44, 0x44, 0x44, 0x38, 0x00], // 'o'
  112: [0x00, 0x00, 0x78, 0x44, 0x44, 0x78, 0x40, 0x40], // 'p'
  113: [0x00, 0x00, 0x3c, 0x44, 0x44, 0x3c, 0x04, 0x04], // 'q'
  114: [0x00, 0x00, 0x58, 0x64, 0x40, 0x40, 0x40, 0x00], // 'r'
  115: [0x00, 0x00, 0x3c, 0x40, 0x38, 0x04, 0x78, 0x00], // 's'
  116: [0x20, 0x20, 0x78, 0x20, 0x20, 0x24, 0x18, 0x00], // 't'
  117: [0x00, 0x00, 0x44, 0x44, 0x44, 0x44, 0x3c, 0x00], // 'u'
  118: [0x00, 0x00, 0x44, 0x44, 0x44, 0x28, 0x10, 0x00], // 'v'
  119: [0x00, 0x00, 0x42, 0x42, 0x5a, 0x66, 0x42, 0x00], // 'w'
  120: [0x00, 0x00, 0x44, 0x28, 0x10, 0x28, 0x44, 0x00], // 'x'
  121: [0x00, 0x00, 0x44, 0x44, 0x44, 0x3c, 0x04, 0x38], // 'y'
  122: [0x00, 0x00, 0x7c, 0x08, 0x10, 0x20, 0x7c, 0x00], // 'z'
  123: [0x0c, 0x18, 0x18, 0x30, 0x18, 0x18, 0x0c, 0x00], // '{'
  124: [0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x00], // '|'
  125: [0x30, 0x18, 0x18, 0x0c, 0x18, 0x18, 0x30, 0x00], // '}'
  126: [0x00, 0x00, 0x32, 0x4c, 0x00, 0x00, 0x00, 0x00], // '~'
  // MSX Japanese graphic symbols (0x80..0x85)
  0x80: [0x10, 0x38, 0x7c, 0xfe, 0xfe, 0x54, 0x10, 0x38], // ♠
  0x81: [0x00, 0x6c, 0xfe, 0xfe, 0xfe, 0x7c, 0x38, 0x10], // ♥
  0x82: [0x10, 0x38, 0x10, 0x6c, 0xfe, 0x6c, 0x10, 0x38], // ♣
  0x83: [0x10, 0x38, 0x7c, 0xfe, 0x7c, 0x38, 0x10, 0x00], // ♦
  0x84: [0x00, 0x78, 0x84, 0x84, 0x84, 0x84, 0x78, 0x00], // ○
  0x85: [0x00, 0x78, 0xfc, 0xfc, 0xfc, 0xfc, 0x78, 0x00], // ●
  // MSX Japanese Hiragana (0x86..0x9F: をぁぃぅぇぉゃゅょっーあいうえおかきくけこさしすせそ)
  0x86: [0x20, 0x7c, 0x20, 0x38, 0x44, 0x24, 0x1c, 0x00], // を
  0x87: [0x00, 0x10, 0x7c, 0x10, 0x3c, 0x52, 0x2c, 0x00], // ぁ
  0x88: [0x00, 0x00, 0x44, 0x42, 0x42, 0x48, 0x30, 0x00], // ぃ
  0x89: [0x00, 0x18, 0x00, 0x3c, 0x04, 0x08, 0x30, 0x00], // ぅ
  0x8a: [0x00, 0x18, 0x00, 0x3c, 0x08, 0x18, 0x26, 0x00], // ぇ
  0x8b: [0x00, 0x20, 0x74, 0x20, 0x3c, 0x42, 0x3c, 0x00], // ぉ
  0x8c: [0x00, 0x00, 0x10, 0x7c, 0x22, 0x24, 0x10, 0x00], // ゃ
  0x8d: [0x00, 0x00, 0x48, 0x5e, 0x6a, 0x4a, 0x1c, 0x00], // ゅ
  0x8e: [0x00, 0x00, 0x10, 0x1c, 0x10, 0x3c, 0x24, 0x00], // ょ
  0x8f: [0x00, 0x00, 0x00, 0x3c, 0x42, 0x04, 0x18, 0x00], // っ
  0x90: [0x00, 0x00, 0x00, 0x7e, 0x00, 0x00, 0x00, 0x00], // ー
  0x91: [0x10, 0x7e, 0x10, 0x3e, 0x52, 0x52, 0x2c, 0x00], // あ
  0x92: [0x00, 0x44, 0x42, 0x42, 0x42, 0x48, 0x30, 0x00], // い
  0x93: [0x1c, 0x00, 0x3c, 0x02, 0x02, 0x04, 0x38, 0x00], // う
  0x94: [0x1c, 0x00, 0x7c, 0x08, 0x10, 0x2c, 0x46, 0x00], // え
  0x95: [0x20, 0x74, 0x22, 0x3c, 0x42, 0x42, 0x3c, 0x00], // お
  0x96: [0x20, 0x24, 0x7a, 0x22, 0x22, 0x42, 0x4c, 0x00], // か
  0x97: [0x10, 0x7e, 0x08, 0x7e, 0x04, 0x40, 0x3e, 0x00], // き
  0x98: [0x04, 0x08, 0x10, 0x20, 0x10, 0x08, 0x04, 0x00], // く
  0x99: [0x44, 0x44, 0x5e, 0x44, 0x44, 0x48, 0x30, 0x00], // け
  0x9a: [0x00, 0x3c, 0x02, 0x00, 0x40, 0x40, 0x3e, 0x00], // こ
  0x9b: [0x10, 0x7e, 0x08, 0x04, 0x40, 0x40, 0x3e, 0x00], // さ
  0x9c: [0x20, 0x20, 0x20, 0x20, 0x20, 0x22, 0x1c, 0x00], // し
  0x9d: [0x08, 0x7e, 0x08, 0x1c, 0x14, 0x08, 0x10, 0x00], // す
  0x9e: [0x08, 0x48, 0x7e, 0x48, 0x40, 0x40, 0x3e, 0x00], // せ
  0x9f: [0x3c, 0x08, 0x10, 0x7e, 0x20, 0x40, 0x3e, 0x00], // そ
  // MSX Halfwidth Katakana (0xA1..0xDF)
  0xa1: [0x00, 0x00, 0x00, 0x00, 0x00, 0x30, 0x48, 0x30], // ｡
  0xa2: [0x70, 0x40, 0x40, 0x40, 0x00, 0x00, 0x00, 0x00], // ｢
  0xa3: [0x00, 0x00, 0x00, 0x00, 0x08, 0x08, 0x08, 0x38], // ｣
  0xa4: [0x00, 0x00, 0x00, 0x00, 0x00, 0x30, 0x18, 0x08], // ､
  0xa5: [0x00, 0x00, 0x00, 0x18, 0x18, 0x00, 0x00, 0x00], // ･
  0xa6: [0x7e, 0x02, 0x02, 0x7e, 0x04, 0x08, 0x30, 0x00], // ｦ
  0xa7: [0x00, 0x00, 0x7e, 0x04, 0x18, 0x10, 0x20, 0x00], // ｧ
  0xa8: [0x00, 0x00, 0x06, 0x18, 0x68, 0x08, 0x08, 0x00], // ｨ
  0xa9: [0x00, 0x00, 0x10, 0x7e, 0x42, 0x04, 0x18, 0x00], // ｩ
  0xaa: [0x00, 0x00, 0x00, 0x3c, 0x10, 0x10, 0x7e, 0x00], // ｪ
  0xab: [0x00, 0x00, 0x08, 0x7e, 0x18, 0x28, 0x48, 0x00], // ｫ
  0xac: [0x00, 0x00, 0x20, 0x7e, 0x24, 0x10, 0x10, 0x00], // ｬ
  0xad: [0x00, 0x00, 0x00, 0x3c, 0x04, 0x04, 0x7e, 0x00], // ｭ
  0xae: [0x00, 0x00, 0x00, 0x3c, 0x04, 0x3c, 0x04, 0x3c], // ｮ
  0xaf: [0x00, 0x00, 0x00, 0x54, 0x54, 0x08, 0x30, 0x00], // ｯ
  0xb0: [0x00, 0x00, 0x00, 0x7e, 0x00, 0x00, 0x00, 0x00], // ｰ
  0xb1: [0x7e, 0x02, 0x04, 0x18, 0x10, 0x10, 0x20, 0x00], // ｱ
  0xb2: [0x04, 0x08, 0x18, 0x28, 0x48, 0x08, 0x08, 0x00], // ｲ
  0xb3: [0x10, 0x7e, 0x42, 0x42, 0x02, 0x04, 0x38, 0x00], // ｳ
  0xb4: [0x00, 0x7c, 0x10, 0x10, 0x10, 0x10, 0x7e, 0x00], // ｴ
  0xb5: [0x08, 0x7e, 0x08, 0x18, 0x28, 0x48, 0x18, 0x00], // ｵ
  0xb6: [0x10, 0x7e, 0x12, 0x12, 0x22, 0x42, 0x4c, 0x00], // ｶ
  0xb7: [0x10, 0x7c, 0x10, 0x7e, 0x08, 0x08, 0x08, 0x00], // ｷ
  0xb8: [0x10, 0x3e, 0x22, 0x42, 0x04, 0x08, 0x30, 0x00], // ｸ
  0xb9: [0x20, 0x7e, 0x48, 0x08, 0x08, 0x10, 0x20, 0x00], // ｹ
  0xba: [0x00, 0x7e, 0x02, 0x02, 0x02, 0x02, 0x7e, 0x00], // ｺ
  0xbb: [0x24, 0x7e, 0x24, 0x24, 0x04, 0x08, 0x30, 0x00], // ｻ
  0xbc: [0x40, 0x22, 0x42, 0x04, 0x08, 0x10, 0x60, 0x00], // ｼ
  0xbd: [0x7e, 0x02, 0x04, 0x08, 0x14, 0x22, 0x42, 0x00], // ｽ
  0xbe: [0x20, 0x7e, 0x22, 0x24, 0x20, 0x20, 0x3e, 0x00], // ｾ
  0xbf: [0x42, 0x22, 0x22, 0x04, 0x08, 0x10, 0x20, 0x00], // ｿ
  0xc0: [0x10, 0x3e, 0x22, 0x52, 0x0c, 0x10, 0x60, 0x00], // ﾀ
  0xc1: [0x0c, 0x30, 0x7e, 0x10, 0x10, 0x20, 0x40, 0x00], // ﾁ
  0xc2: [0x42, 0x52, 0x52, 0x04, 0x08, 0x10, 0x60, 0x00], // ﾂ
  0xc3: [0x3c, 0x00, 0x7e, 0x10, 0x10, 0x20, 0x40, 0x00], // ﾃ
  0xc4: [0x20, 0x20, 0x20, 0x3c, 0x22, 0x20, 0x20, 0x00], // ﾄ
  0xc5: [0x10, 0x7e, 0x10, 0x10, 0x10, 0x20, 0x40, 0x00], // ﾅ
  0xc6: [0x00, 0x3c, 0x00, 0x00, 0x00, 0x7e, 0x00, 0x00], // ﾆ
  0xc7: [0x7e, 0x02, 0x24, 0x18, 0x14, 0x22, 0x40, 0x00], // ﾇ
  0xc8: [0x10, 0x7e, 0x04, 0x18, 0x34, 0x52, 0x10, 0x00], // ﾈ
  0xc9: [0x02, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x00], // ﾉ
  0xca: [0x00, 0x24, 0x24, 0x22, 0x42, 0x42, 0x00, 0x00], // ﾊ
  0xcb: [0x40, 0x42, 0x7c, 0x40, 0x40, 0x40, 0x3e, 0x00], // ﾋ
  0xcc: [0x7e, 0x02, 0x02, 0x04, 0x08, 0x10, 0x60, 0x00], // ﾌ
  0xcd: [0x00, 0x00, 0x30, 0x48, 0x04, 0x02, 0x00, 0x00], // ﾍ
  0xce: [0x10, 0x7e, 0x10, 0x10, 0x54, 0x52, 0x30, 0x00], // ﾎ
  0xcf: [0x7e, 0x02, 0x04, 0x28, 0x10, 0x08, 0x04, 0x00], // ﾏ
  0xd0: [0x3c, 0x02, 0x3c, 0x02, 0x00, 0x7c, 0x02, 0x00], // ﾐ
  0xd1: [0x10, 0x10, 0x20, 0x24, 0x42, 0x7e, 0x02, 0x00], // ﾑ
  0xd2: [0x02, 0x22, 0x14, 0x08, 0x14, 0x22, 0x40, 0x00], // ﾒ
  0xd3: [0x3c, 0x10, 0x7e, 0x10, 0x10, 0x10, 0x1e, 0x00], // ﾓ
  0xd4: [0x20, 0x7e, 0x22, 0x24, 0x10, 0x10, 0x10, 0x00], // ﾔ
  0xd5: [0x00, 0x3c, 0x04, 0x04, 0x04, 0x04, 0x7e, 0x00], // ﾕ
  0xd6: [0x00, 0x7e, 0x02, 0x7e, 0x02, 0x02, 0x7e, 0x00], // ﾖ
  0xd7: [0x3c, 0x00, 0x7e, 0x02, 0x04, 0x08, 0x30, 0x00], // ﾗ
  0xd8: [0x44, 0x44, 0x44, 0x44, 0x04, 0x08, 0x30, 0x00], // ﾘ
  0xd9: [0x28, 0x28, 0x28, 0x28, 0x4a, 0x4c, 0x08, 0x00], // ﾙ
  0xda: [0x40, 0x40, 0x40, 0x42, 0x44, 0x48, 0x70, 0x00], // ﾚ
  0xdb: [0x00, 0x7e, 0x42, 0x42, 0x42, 0x42, 0x7e, 0x00], // ﾛ
  0xdc: [0x7e, 0x42, 0x42, 0x02, 0x04, 0x08, 0x30, 0x00], // ﾜ
  0xdd: [0x40, 0x22, 0x02, 0x04, 0x08, 0x10, 0x60, 0x00], // ﾝ
  0xde: [0x24, 0x24, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00], // ﾞ
  0xdf: [0x30, 0x48, 0x30, 0x00, 0x00, 0x00, 0x00, 0x00], // ﾟ
  // MSX Japanese Hiragana (0xE0..0xFD: たちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわん)
  0xe0: [0x20, 0x78, 0x20, 0x2e, 0x40, 0x40, 0x5e, 0x00], // た
  0xe1: [0x20, 0x7c, 0x20, 0x3c, 0x42, 0x02, 0x3c, 0x00], // ち
  0xe2: [0x00, 0x00, 0x3c, 0x42, 0x02, 0x04, 0x38, 0x00], // つ
  0xe3: [0x00, 0x7e, 0x08, 0x10, 0x20, 0x20, 0x1e, 0x00], // て
  0xe4: [0x20, 0x24, 0x18, 0x20, 0x40, 0x40, 0x3e, 0x00], // と
  0xe5: [0x20, 0x74, 0x22, 0x44, 0x4c, 0x14, 0x0a, 0x00], // な
  0xe6: [0x40, 0x4e, 0x40, 0x40, 0x40, 0x48, 0x2e, 0x00], // に
  0xe7: [0x24, 0x28, 0x7c, 0x52, 0x2a, 0x52, 0x0c, 0x00], // ぬ
  0xe8: [0x20, 0x7c, 0x22, 0x62, 0x22, 0x2c, 0x22, 0x00], // ね
  0xe9: [0x00, 0x3c, 0x52, 0x52, 0x52, 0x24, 0x18, 0x00], // の
  0xea: [0x44, 0x44, 0x5e, 0x44, 0x4c, 0x54, 0x2a, 0x00], // は
  0xeb: [0x00, 0x66, 0x12, 0x22, 0x42, 0x44, 0x38, 0x00], // ひ
  0xec: [0x18, 0x00, 0x18, 0x04, 0x52, 0x22, 0x1c, 0x00], // ふ
  0xed: [0x00, 0x00, 0x30, 0x48, 0x04, 0x02, 0x00, 0x00], // へ
  0xee: [0x4e, 0x44, 0x5e, 0x44, 0x4c, 0x54, 0x2a, 0x00], // ほ
  0xef: [0x08, 0x7e, 0x08, 0x7e, 0x08, 0x1c, 0x14, 0x00], // ま
  0xf0: [0x3c, 0x04, 0x08, 0x3e, 0x54, 0x28, 0x04, 0x00], // み
  0xf1: [0x20, 0x72, 0x20, 0x30, 0x28, 0x42, 0x3e, 0x00], // む
  0xf2: [0x24, 0x28, 0x7c, 0x52, 0x52, 0x22, 0x0c, 0x00], // め
  0xf3: [0x20, 0x7c, 0x20, 0x7c, 0x22, 0x22, 0x1c, 0x00], // も
  0xf4: [0x24, 0x28, 0x7c, 0x22, 0x24, 0x10, 0x10, 0x00], // や
  0xf5: [0x08, 0x48, 0x5c, 0x6a, 0x4a, 0x4a, 0x1c, 0x00], // ゆ
  0xf6: [0x10, 0x1e, 0x10, 0x10, 0x3c, 0x46, 0x38, 0x00], // よ
  0xf7: [0x18, 0x00, 0x20, 0x3c, 0x22, 0x02, 0x3c, 0x00], // ら
  0xf8: [0x44, 0x44, 0x44, 0x44, 0x04, 0x08, 0x30, 0x00], // り
  0xf9: [0x3e, 0x04, 0x18, 0x26, 0x02, 0x1c, 0x1e, 0x00], // る
  0xfa: [0x20, 0x78, 0x24, 0x62, 0x22, 0x22, 0x26, 0x00], // れ
  0xfb: [0x3e, 0x04, 0x18, 0x24, 0x02, 0x02, 0x3c, 0x00], // ろ
  0xfc: [0x20, 0x7c, 0x22, 0x62, 0x22, 0x24, 0x28, 0x00], // わ
  0xfd: [0x10, 0x10, 0x20, 0x38, 0x44, 0x44, 0x46, 0x00], // ん
  0xfe: [0xff, 0x81, 0xbd, 0xbd, 0xbd, 0xbd, 0x81, 0xff], // ■ wall/brick block
};

// International MSX1 graphic character overrides (0x01..0x10, 0x1D..0x1F, and 0xC3 graphic tile)
// Used when running Western/International MSX BASIC programs that rely on MSX1 International
// graphic tiles (e.g. CHR$(1)+"H" = 0x08 solid block ◘ for POINT()-based platform collision).
const BUILTIN_FONT_ROWS_INTL: Record<number, number[]> = {
  0x01: [0x3c, 0x42, 0xa5, 0x81, 0xa5, 0x99, 0x42, 0x3c], // ☺
  0x02: [0x3c, 0x7e, 0xdb, 0xff, 0xdb, 0xe7, 0x7e, 0x3c], // ☻
  0x03: [0x00, 0x6c, 0xfe, 0xfe, 0xfe, 0x7c, 0x38, 0x10], // ♥
  0x04: [0x10, 0x38, 0x7c, 0xfe, 0x7c, 0x38, 0x10, 0x00], // ♦
  0x05: [0x10, 0x38, 0x10, 0x6c, 0xfe, 0x6c, 0x10, 0x38], // ♣
  0x06: [0x10, 0x38, 0x7c, 0xfe, 0xfe, 0x54, 0x10, 0x38], // ♠
  0x07: [0x00, 0x00, 0x38, 0x7c, 0x7c, 0x38, 0x00, 0x00], // •
  0x08: [0xff, 0xff, 0xe7, 0xc3, 0xc3, 0xe7, 0xff, 0xff], // ◘ solid block with center cutout
  0x09: [0x00, 0x3c, 0x42, 0x42, 0x42, 0x42, 0x3c, 0x00], // ○
  0x0a: [0xff, 0xc3, 0x99, 0xbd, 0xbd, 0x99, 0xc3, 0xff], // ◙
  0x0b: [0x0e, 0x06, 0x0a, 0x3c, 0x42, 0x42, 0x3c, 0x00], // ♂
  0x0c: [0x3c, 0x42, 0x42, 0x3c, 0x18, 0x7e, 0x18, 0x00], // ♀
  0x0d: [0x0c, 0x0e, 0x0b, 0x08, 0x38, 0x78, 0x30, 0x00], // ♪
  0x0e: [0x3f, 0x21, 0x3f, 0x21, 0x63, 0xe7, 0x66, 0x00], // ♫
  0x0f: [0x10, 0x54, 0x38, 0xee, 0x38, 0x54, 0x10, 0x00], // ☼
  0x10: [0x00, 0x00, 0x18, 0x3c, 0x3c, 0x18, 0x00, 0x00], // ·
  0x1d: [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80], // ╱
  0x1e: [0x80, 0x40, 0x20, 0x10, 0x08, 0x04, 0x02, 0x01], // ╲
  0x1f: [0x81, 0x42, 0x24, 0x18, 0x18, 0x24, 0x42, 0x81], // ╳
  0xc3: [0xff, 0xff, 0x81, 0xff, 0xff, 0x81, 0xff, 0xff], // brick/step block tile
};

/**
 * Copies the built-in 256-character 8x8 MSX ROM font (2048 bytes) into a memory buffer
 * at baseOffset (typically &H1BBF, pointed to by MSX Main ROM CGTABL at &H0004..&H0005).
 */
export function fillBuiltinFontRom(target: Uint8Array, baseOffset: number): void {
  const end = Math.min(target.length, baseOffset + 2048);
  target.fill(0, baseOffset, end);
  for (const key of Object.keys(BUILTIN_FONT_ROWS)) {
    const code = Number(key);
    const rows = BUILTIN_FONT_ROWS[code];
    if (!rows || code < 0 || code > 255) continue;
    const dst = baseOffset + code * 8;
    if (dst + 8 > target.length) continue;
    for (let r = 0; r < 8; r++) {
      target[dst + r] = rows[r];
    }
  }
}

// Authentic Japanese MSX character code mapping (JIS-X-0201 halfwidth katakana + MSX hiragana + graphic symbols)
const MSX_HIRAGANA_MAP: Record<string, number> = {
  を: 0x86, ぁ: 0x87, ぃ: 0x88, ぅ: 0x89, ぇ: 0x8a,
  ぉ: 0x8b, ゃ: 0x8c, ゅ: 0x8d, ょ: 0x8e, っ: 0x8f,
  あ: 0x91, い: 0x92, う: 0x93, え: 0x94, お: 0x95,
  か: 0x96, き: 0x97, く: 0x98, け: 0x99, こ: 0x9a,
  さ: 0x9b, し: 0x9c, す: 0x9d, せ: 0x9e, そ: 0x9f,
  た: 0xe0, ち: 0xe1, つ: 0xe2, て: 0xe3, と: 0xe4,
  な: 0xe5, に: 0xe6, ぬ: 0xe7, ね: 0xe8, の: 0xe9,
  は: 0xea, ひ: 0xeb, ふ: 0xec, へ: 0xed, ほ: 0xee,
  ま: 0xef, み: 0xf0, む: 0xf1, め: 0xf2, も: 0xf3,
  や: 0xf4, ゆ: 0xf5, よ: 0xf6,
  ら: 0xf7, り: 0xf8, る: 0xf9, れ: 0xfa, ろ: 0xfb,
  わ: 0xfc, ん: 0xfd,
  '○': 0x84,
  '●': 0x85,
  '■': 0xfe,
};

// Japanese MSX graphic characters (0x01..0x1F) and card suit symbols (0x80..0x83)
// Commonly typed via GRAPH key or pasted as kanji/box-drawing characters in MSX BASIC listings
const MSX_GRAPHIC_CHAR_MAP: Record<string, number> = {
  月: 0x01, 火: 0x02, 水: 0x03, 木: 0x04, 金: 0x05, 土: 0x06, 日: 0x07,
  年: 0x08, 円: 0x09, 時: 0x0a, 分: 0x0b, 秒: 0x0c, 百: 0x0d, 千: 0x0e, 万: 0x0f,
  π: 0x10, '┴': 0x11, '┬': 0x12, '┤': 0x13, '├': 0x14, '┼': 0x15, '│': 0x16, '─': 0x17,
  '┌': 0x18, '┐': 0x19, '└': 0x1a, '┘': 0x1b, '×': 0x1c, 大: 0x1d, 中: 0x1e, 小: 0x1f,
  '♠': 0x80, '♥': 0x81, '♣': 0x82, '♦': 0x83,
};

const MSX_NARROW_SYMBOLS = new Set([
  '●', '○', '■', '♠', '♥', '♣', '♦',
  'π', '┴', '┬', '┤', '├', '┼', '│', '─', '┌', '┐', '└', '┘', '×',
]);

const MSX_CODE_TO_HIRAGANA: Record<number, string> = {};
for (const [ch, code] of Object.entries(MSX_HIRAGANA_MAP)) {
  MSX_CODE_TO_HIRAGANA[code] = ch;
}
for (const [ch, code] of Object.entries(MSX_GRAPHIC_CHAR_MAP)) {
  MSX_CODE_TO_HIRAGANA[code] = ch;
}
MSX_CODE_TO_HIRAGANA[0x90] = 'ー';

// Modern high-resolution monospace gothic font stack for HQ mode crisp text replacement
const HQ_MODERN_FONT_FAMILY =
  '"BIZ UDGothic", "Yu Gothic UI", "Meiryo", "MS Gothic", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "SpaceMono", monospace';

// Precomputed default MSX ROM font bytes for O(1) custom PCG detection in VRAM
const BUILTIN_FONT_BYTES = new Uint8Array(256 * 8);
const BUILTIN_FONT_BYTES_SCREEN0 = new Uint8Array(256 * 8);
for (const key of Object.keys(BUILTIN_FONT_ROWS)) {
  const code = Number(key);
  const rows = BUILTIN_FONT_ROWS[code];
  if (!rows || code < 0 || code > 255) continue;
  let orAll = 0;
  for (let r = 0; r < 8; r++) {
    BUILTIN_FONT_BYTES[code * 8 + r] = rows[r];
    orAll |= rows[r];
  }
  const isBoxDrawing = code >= 0x11 && code <= 0x1b;
  const shiftLeft = !isBoxDrawing && (orAll & 0x03) !== 0 && (orAll & 0x80) === 0 ? 1 : 0;
  for (let r = 0; r < 8; r++) {
    BUILTIN_FONT_BYTES_SCREEN0[code * 8 + r] = (rows[r] << shiftLeft) & 0xff;
  }
}

// Standard MSX 8-bit character codes eligible for crisp modern font replacement in HQ mode.
// Excludes space (0x20), box-drawing lines (0x11..0x1B), card suits/circles (0x80..0x85),
// and wall/block tiles (0xFE) so graphic/map tiles keep pixel-exact or curve-interpolated shapes.
const MSX_HQ_REPLACEABLE_CHAR: Record<number, string> = {};
// MSX kanji & math symbols (0x01..0x10, 0x1C..0x1F)
for (const [ch, code] of Object.entries(MSX_GRAPHIC_CHAR_MAP)) {
  if ((code >= 0x01 && code <= 0x10) || (code >= 0x1c && code <= 0x1f)) {
    MSX_HQ_REPLACEABLE_CHAR[code] = ch;
  }
}
// ASCII printable characters (0x21..0x7E) present in the built-in ROM font
for (let code = 0x21; code <= 0x7e; code++) {
  if (BUILTIN_FONT_ROWS[code]) {
    MSX_HQ_REPLACEABLE_CHAR[code] = String.fromCharCode(code);
  }
}
// MSX Hiragana (0x86..0x9F, 0xE0..0xFD) including 0x90 prolonged sound mark 'ー'
for (const [ch, code] of Object.entries(MSX_HIRAGANA_MAP)) {
  if ((code >= 0x86 && code <= 0x9f) || (code >= 0xe0 && code <= 0xfd)) {
    MSX_HQ_REPLACEABLE_CHAR[code] = ch;
  }
}
MSX_HQ_REPLACEABLE_CHAR[0x90] = 'ー';
// MSX Half-width Katakana (0xA1..0xDF) mapped to crisp full-width Katakana glyphs
// so they fill square MSX cells with balanced weight; dakuten/handakuten (0xDE/0xDF) stay compact
const MSX_KATA_HQ_CHARS =
  '。「」、・ヲァィゥェォャュョッー' +
  'アイウエオカキクケコサシスセソ' +
  'タチツテトナニヌネノハヒフヘホ' +
  'マミムメモヤユヨラリルレロワン゛゜';
for (let i = 0; i < MSX_KATA_HQ_CHARS.length; i++) {
  MSX_HQ_REPLACEABLE_CHAR[0xa1 + i] = MSX_KATA_HQ_CHARS[i];
}

interface HqVramTextCell {
  tileX: number;
  tileY: number;
  code: number;
  ch: string;
  fgHex: string;
  fgRowHexes: string[] | null;
}

interface GraphicTextOverlay {
  seq: number;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  ch: string;
  fg: number;
  bg: number | null;
  isDakuten: boolean;
  bgPixels: Int16Array | null;
}

interface VectorLineOverlay {
  seq: number;
  page: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: number;
  isBox: boolean;
  savedPixels: Int16Array;
}

// Map fullwidth Japanese punctuation/katakana/dakuten to MSX 8-bit character sequence for SCREEN 1 VRAM
const MSX_DAKUTEN_HIRA: Record<string, [string, string]> = {
  が: ['か', 'ﾞ'], ぎ: ['き', 'ﾞ'], ぐ: ['く', 'ﾞ'], げ: ['け', 'ﾞ'], ご: ['こ', 'ﾞ'],
  ざ: ['さ', 'ﾞ'], じ: ['し', 'ﾞ'], ず: ['す', 'ﾞ'], ぜ: ['せ', 'ﾞ'], ぞ: ['そ', 'ﾞ'],
  だ: ['た', 'ﾞ'], ぢ: ['ち', 'ﾞ'], づ: ['つ', 'ﾞ'], で: ['て', 'ﾞ'], ど: ['と', 'ﾞ'],
  ば: ['は', 'ﾞ'], び: ['ひ', 'ﾞ'], ぶ: ['ふ', 'ﾞ'], べ: ['へ', 'ﾞ'], ぼ: ['ほ', 'ﾞ'],
  ぱ: ['は', 'ﾟ'], ぴ: ['ひ', 'ﾟ'], ぷ: ['ふ', 'ﾟ'], ぺ: ['へ', 'ﾟ'], ぽ: ['ほ', 'ﾟ'],
  ゔ: ['う', 'ﾞ'],
};

const MSX_FULLWIDTH_KATA_TO_HALF: Record<string, string> = {
  '。': '｡', '「': '｢', '」': '｣', '、': '､', '・': '･', 'ー': 'ｰ', '　': ' ', '゛': 'ﾞ', '゜': 'ﾟ',
  ァ: 'ｧ', ィ: 'ｨ', ゥ: 'ｩ', ェ: 'ｪ', ォ: 'ｫ', ャ: 'ｬ', ュ: 'ｭ', ョ: 'ｮ', ッ: 'ｯ',
  ア: 'ｱ', イ: 'ｲ', ウ: 'ｳ', エ: 'ｴ', オ: 'ｵ',
  カ: 'ｶ', キ: 'ｷ', ク: 'ｸ', ケ: 'ｹ', コ: 'ｺ',
  サ: 'ｻ', シ: 'ｼ', ス: 'ｽ', セ: 'ｾ', ソ: 'ｿ',
  タ: 'ﾀ', チ: 'ﾁ', ツ: 'ﾂ', テ: 'ﾃ', ト: 'ﾄ',
  ナ: 'ﾅ', ニ: 'ﾆ', ヌ: 'ﾇ', ネ: 'ﾈ', ノ: 'ﾉ',
  ハ: 'ﾊ', ヒ: 'ﾋ', フ: 'ﾌ', ヘ: 'ﾍ', ホ: 'ﾎ',
  マ: 'ﾏ', ミ: 'ﾐ', ム: 'ﾑ', メ: 'ﾒ', モ: 'ﾓ',
  ヤ: 'ﾔ', ユ: 'ﾕ', ヨ: 'ﾖ',
  ラ: 'ﾗ', リ: 'ﾘ', ル: 'ﾙ', レ: 'ﾚ', ロ: 'ﾛ',
  ワ: 'ﾜ', ヲ: 'ｦ', ン: 'ﾝ',
  ガ: 'ｶﾞ', ギ: 'ｷﾞ', グ: 'ｸﾞ', ゲ: 'ｹﾞ', ゴ: 'ｺﾞ',
  ザ: 'ｻﾞ', ジ: 'ｼﾞ', ズ: 'ｽﾞ', ゼ: 'ｾﾞ', ゾ: 'ｿﾞ',
  ダ: 'ﾀﾞ', ヂ: 'ﾁﾞ', ヅ: 'ﾂﾞ', デ: 'ﾃﾞ', ド: 'ﾄﾞ',
  バ: 'ﾊﾞ', ビ: 'ﾋﾞ', ブ: 'ﾌﾞ', ベ: 'ﾍﾞ', ボ: 'ﾎﾞ',
  パ: 'ﾊﾟ', ピ: 'ﾋﾟ', プ: 'ﾌﾟ', ペ: 'ﾍﾟ', ポ: 'ﾎﾟ',
  ヴ: 'ｳﾞ',
};

function normalizeTextForMsxVram(text: string): string {
  let out = '';
  for (const ch of text) {
    const d = MSX_DAKUTEN_HIRA[ch];
    if (d) {
      out += d[0] + d[1];
      continue;
    }
    const k = MSX_FULLWIDTH_KATA_TO_HALF[ch];
    if (k !== undefined) {
      out += k;
      continue;
    }
    out += ch;
  }
  return out;
}

function isMsx8BitChar(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  if (code <= 0xff) return true;
  if (code >= 0xff61 && code <= 0xff9f) return true;
  if (ch in MSX_HIRAGANA_MAP || ch in MSX_GRAPHIC_CHAR_MAP) return true;
  const half = MSX_FULLWIDTH_KATA_TO_HALF[ch];
  return half !== undefined && half.length === 1;
}

/**
 * Converts a JS character to its 8-bit Japanese MSX character code (for ASC and VRAM Name Table).
 */
export function toMsxCharCode(ch: string): number {
  if (!ch) return 0;
  const code = ch.charCodeAt(0);
  if (code <= 0xff) return code;
  // Halfwidth Katakana U+FF61..U+FF9F -> MSX 0xA1..0xDF
  if (code >= 0xff61 && code <= 0xff9f) {
    return code - 0xff61 + 0xa1;
  }
  const graphic = MSX_GRAPHIC_CHAR_MAP[ch];
  if (graphic !== undefined) return graphic;
  const mapped = MSX_HIRAGANA_MAP[ch];
  if (mapped !== undefined) return mapped;
  const half = MSX_FULLWIDTH_KATA_TO_HALF[ch];
  if (half !== undefined && half.length === 1) {
    const hc = half.charCodeAt(0);
    if (hc >= 0xff61 && hc <= 0xff9f) {
      return hc - 0xff61 + 0xa1;
    }
    return hc & 0xff;
  }
  return code & 0xff;
}

export type LogicalOp =
  | 'PSET'
  | 'PRESET'
  | 'AND'
  | 'OR'
  | 'XOR'
  | 'TPSET'
  | 'TPRESET'
  | 'TAND'
  | 'TOR'
  | 'TXOR';

export class MsxDisplay {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  // Offscreen 2D framebuffer that holds the composed MSX screen and is blitted
  // onto the single visible #msx-canvas every requestAnimationFrame (standard 2D game loop)
  private frameCanvas: HTMLCanvasElement;
  private frameCtx: CanvasRenderingContext2D;
  private hasRenderedFrame = false;

  // Offscreen buffer for fast VRAM/bitmap + sprite blitting
  private vdpCanvas: HTMLCanvasElement;
  private vdpCtx: CanvasRenderingContext2D;
  private vdpImageData: ImageData;
  private spriteMode2Col = new Uint8Array(MSX_WIDTH * 212);
  private spriteMode2Lock = new Uint8Array(MSX_WIDTH * 212);

  // Offscreen framebuffer for MSX2+ YJK/YAE modes (SCREEN 10/11/12)
  private gfxCanvas: HTMLCanvasElement;
  private gfxCtx: CanvasRenderingContext2D;
  private gfxImageData: ImageData;
  private yjkQuad = new Uint8Array(4);

  // Graphics dimensions (256x192 for MSX1, 256x212 for SCREEN 5/8/10/11/12, 512x212 for SCREEN 6/7)
  public gfxWidth = MSX_WIDTH;
  public gfxHeight = MSX_HEIGHT;

  // 4 graphics pages (Int16Array: -1 = transparent/bg, 0..15 palette or 0..255 direct/YJK;
  // 256 lines per page in VDP coordinate space so Y=0..255 is Page 0, 256..511 is Page 1, etc.)
  private gfxPages: Int16Array[] = [
    new Int16Array(512 * 256),
    new Int16Array(512 * 256),
    new Int16Array(512 * 256),
    new Int16Array(512 * 256),
  ];
  public displayPage = 0;
  public activePage = 0;

  // Customizable 16-color MSX2 palette (COLOR=(p,r,g,b))
  private paletteRgb: Array<[number, number, number]> = MSX_RGB.map((c) => [c[0], c[1], c[2]]);

  // Last graphics cursor position for STEP, LINE -(x,y), and DRAW
  public lastGfxX = 128;
  public lastGfxY = 96;
  public logOp: LogicalOp = 'PSET';
  private drawScale = 4;
  private drawAngle = 0;
  private drawColor = 15;

  // VDP registers (R#0..R#46, including V9938/V9958 command registers R#32..R#46) & BASE table addresses
  private vdpRegs = new Uint8Array(47);
  private baseAddrs = new Uint32Array(65);
  // Active Name Table base address for BASIC PRINT/CLS (MSX NAMBAS &HF922-&HF923)
  private printNameTableBase = 0x1800;
  public adjustX = 0;
  public adjustY = 0;

  // Text grid (up to 80x24 for MSX2 SCREEN 0 WIDTH 80)
  private textGrid: Array<Array<TextCell | null>> = [];

  // 128KB MSX2/V9938/V9958 VRAM (first 16KB 0x0000..0x3FFF used by MSX1 SCREEN 0..3):
  //   SCREEN 1/2: 0x0000..0x17FF Pattern, 0x1800..0x1AFF Name, 0x1B00..0x1B7F Sprites,
  //               0x2000..0x37FF Color, 0x3800..0x3FFF Sprite Patterns
  //   SCREEN 5/6: 4 pages x 32KB (0x00000..0x1FFFF)
  //   SCREEN 7/8/10/11/12: 2 pages x 64KB (0x00000..0x1FFFF)
  private vram = new Uint8Array(0x20000);
  private vramCustomized = false;
  private vramExtendedColor = false;
  private vramBank12PatWritten = false;
  private vramBank12ColWritten = false;
  private vramPage2WriteCount = 0;
  private vramPage2ZeroCount = 0;
  private vramPage2LastZeroSource = 'none';
  private vramPage2ZeroContext = 'vpoke';

  // TMS9918A / V9938 VDP I/O port state (ports 0x98 data, 0x99 control/status, 0x9A palette, 0x9B indirect)
  private vdpAddr = 0;
  private vdpLatch = false;
  private vdpFirstByte = 0;
  private vdpReadAhead = 0;
  private vdpPaletteLatch = false;
  private vdpPaletteFirstByte = 0;
  private vdpCmdBorderDetect = false;
  private vdpCmdBorderX = 0;
  private vdpCmdTransfer: {
    kind: 'HMMC' | 'LMMC' | 'LMCM';
    lo: number;
    startX: number;
    curX: number;
    curY: number;
    ix: number;
    iy: number;
    nx: number;
    ny: number;
    stepX: number;
    stepY: number;
  } | null = null;

  // Hardware sprites (32 planes; pattern bytes live in VRAM 0x3800..0x3FFF)
  public spriteSize = 0; // 0: 8x8, 1: 8x8x2, 2: 16x16, 3: 16x16x2
  private spritePlanes: SpritePlane[] = [];
  private hasActiveSprites = false;
  // TMS9918A VDP Status Register S#0 bit 5 (C = sprite collision), latched on VSync or raster collision line and cleared on read
  private spriteCollisionLatched = false;
  // V9938 Sprite Collision coordinate registers (S#3/S#4 = X + 12, S#5/S#6 = Y + 8)
  private spriteCollisionX = 0;
  private spriteCollisionY = 0;
  // Mid-frame raster scanline tracking (0..261: 0..191 visible, 192..261 VBlank) for Z80 raster-split demos
  private rasterFrameActive = false;
  private rasterScanline = 0;
  private rasterCollisionY = -1;
  private rasterCollisionDirty = false;
  private rasterCollisionFired = false;
  private rasterVBlankFired = false;
  private rasterSplits: RasterSplitState[] = [];
  private rasterSplitsForRender: RasterSplitState[] = [];

  public screenMode = 1;
  public kanjiMode: number | null = null;
  public fgColor = 15; // White
  public bgColor = 4; // Classic MSX Dark Blue
  public bdColor = 4;
  public textCols = COLS;
  public marginX = 0;
  public linl32 = 29;
  public linl40 = 40;
  public crtcnt = ROWS;
  public scrollCount = 0;
  public cursorX = 0;
  public cursorY = 0;
  public showCursor = true;
  // MSX BIOS CHPUT VT52 escape sequence state:
  //   0 = normal
  //   1 = received ESC (0x1B), awaiting command byte
  //   2 = received ESC 'Y', awaiting row byte (32 + y)
  //   3 = received ESC 'Y' <row>, awaiting col byte (32 + x)
  //   4 = received ESC 'x', awaiting mode byte ('4'/'5')
  //   5 = received ESC 'y', awaiting mode byte ('4'/'5')
  private escState: 0 | 1 | 2 | 3 | 4 | 5 = 0;
  private escYRow = 0;
  private grphPending = false;
  private internationalCharset = false;
  private lastPrintWrapped = false;
  private cursorBlinkPhase = 0;
  private outputHistory: string[] = [];
  private lastNotifiedNativeW = MSX_WIDTH;
  private lastNotifiedNativeH = MSX_HEIGHT;
  public onDisplayConfigChange: (() => void) | null = null;
  public onFrameRendered: (() => void) | null = null;
  private renderedFrameCount = 0;
  private hqSmoothEnabled = false;
  private imgOutputEnabled = false;
  private imgEl: HTMLImageElement | null = null;
  private imgSyncTimer: number | null = null;
  private lastImgSyncTime = 0;
  private lastImgFrameHash = 0;
  private lastImgFrameW = 0;
  private lastImgFrameH = 0;
  private hasValidImgFrame = false;
  private bmpScratch: Uint8Array | null = null;
  private wideGlyphCache = new Map<string, Uint8Array | null>();
  private wideGlyphCanvas: HTMLCanvasElement | null = null;
  private wideGlyphCtx: CanvasRenderingContext2D | null = null;
  private hqScaler: HqCurveScaler | null = null;
  private hqViewportCssW = 0;
  private hqViewportCssH = 0;
  private graphicTextOverlays: GraphicTextOverlay[] = [];
  private vectorLineOverlays: VectorLineOverlay[] = [];
  private nextOverlaySeq = 1;
  private spriteTileMask = new Uint8Array(COLS * ROWS);
  private hasSpriteTileMask = false;

  // Frame-coalescing batching & dirty/cache tracking for 60fps rendering
  private batchDepth = 0;
  private renderPending = false;
  private paletteHex: string[] = new Array(16).fill('#000000');
  private paletteAbgr = new Uint32Array(16);
  private paletteVersion = 1;
  private textGridVersion = 1;
  private hqOverlayVersion = 1;
  private vdpData32!: Uint32Array;
  private gfxData32!: Uint32Array;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.width = MSX_WIDTH * SCALE;
    this.canvas.height = MSX_HEIGHT * SCALE;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('2D canvas context unavailable');
    }
    this.ctx = context;
    this.ctx.imageSmoothingEnabled = false;

    this.frameCanvas = document.createElement('canvas');
    this.frameCanvas.width = MSX_WIDTH * SCALE;
    this.frameCanvas.height = MSX_HEIGHT * SCALE;
    const frameCtx = this.frameCanvas.getContext('2d');
    if (!frameCtx) {
      throw new Error('Frame offscreen context unavailable');
    }
    this.frameCtx = frameCtx;
    this.frameCtx.imageSmoothingEnabled = false;

    this.vdpCanvas = document.createElement('canvas');
    this.vdpCanvas.width = MSX_WIDTH;
    this.vdpCanvas.height = MSX_HEIGHT;
    const vdpCtx = this.vdpCanvas.getContext('2d');
    if (!vdpCtx) {
      throw new Error('VDP offscreen context unavailable');
    }
    this.vdpCtx = vdpCtx;
    this.vdpImageData = vdpCtx.createImageData(MSX_WIDTH, MSX_HEIGHT);
    this.vdpData32 = new Uint32Array(this.vdpImageData.data.buffer);

    this.gfxCanvas = document.createElement('canvas');
    this.gfxCanvas.width = MSX_WIDTH;
    this.gfxCanvas.height = MSX_HEIGHT;
    const gfxCtx = this.gfxCanvas.getContext('2d');
    if (!gfxCtx) {
      throw new Error('Graphics offscreen context unavailable');
    }
    this.gfxCtx = gfxCtx;
    this.gfxImageData = gfxCtx.createImageData(MSX_WIDTH, MSX_HEIGHT);
    this.gfxData32 = new Uint32Array(this.gfxImageData.data.buffer);

    this.vdpRegs[0] = 0x00;
    this.vdpRegs[1] = 0xe0;
    this.vdpRegs[2] = 6;
    this.vdpRegs[3] = 0x80;
    this.vdpRegs[4] = 0x00;
    this.vdpRegs[5] = 0x36;
    this.vdpRegs[6] = 0x07;
    this.vdpRegs[7] = ((this.fgColor & 0x0f) << 4) | (this.bdColor & 0x0f);
    this.vdpRegs[8] = 0x08;
    this.syncPaletteCaches();
    this.initBaseAddrs();
    this.initVram();
    this.initSprites();
    this.initTextGrid();
    for (const page of this.gfxPages) page.fill(-1);
    this.syncBorderColor();
    this.showBootBanner();
  }

  private initBaseAddrs(): void {
    // Standard MSX / MSX2 / MSX2+ VRAM table base addresses (BASE(0)..BASE(64), SCREEN 0..12)
    const defaults = [
      0x0000, 0x0000, 0x0800, 0x0000, 0x0000, // SCREEN 0  (0..4)  [WIDTH 80: BASE(1)=&H0800, BASE(2)=&H1000]
      0x1800, 0x2000, 0x0000, 0x1b00, 0x3800, // SCREEN 1  (5..9)
      0x1800, 0x2000, 0x0000, 0x1b00, 0x3800, // SCREEN 2  (10..14)
      0x0800, 0x0000, 0x0000, 0x1b00, 0x3800, // SCREEN 3  (15..19)
      0x1800, 0x2000, 0x0000, 0x1e00, 0x3800, // SCREEN 4  (20..24)
      0x0000, 0x0000, 0x0000, 0x7600, 0x7800, // SCREEN 5  (25..29)
      0x0000, 0x0000, 0x0000, 0x7600, 0x7800, // SCREEN 6  (30..34)
      0x0000, 0x0000, 0x0000, 0xfa00, 0xf000, // SCREEN 7  (35..39)
      0x0000, 0x0000, 0x0000, 0xfa00, 0xf000, // SCREEN 8  (40..44)
      0x0000, 0x0000, 0x0000, 0x0000, 0x0000, // SCREEN 9  (45..49)
      0x0000, 0x0000, 0x0000, 0xfa00, 0xf000, // SCREEN 10 (50..54)
      0x0000, 0x0000, 0x0000, 0xfa00, 0xf000, // SCREEN 11 (55..59)
      0x0000, 0x0000, 0x0000, 0xfa00, 0xf000, // SCREEN 12 (60..64)
    ];
    for (let i = 0; i < defaults.length; i++) {
      this.baseAddrs[i] = defaults[i];
    }
  }

  public getSpriteAttrBase(): number {
    if (this.screenMode >= 4) {
      return ((((this.vdpRegs[11] & 0x03) << 15) | ((this.vdpRegs[5] & 0xfc) * 0x0080)) & 0x1ffff);
    }
    return ((((this.vdpRegs[11] & 0x03) << 15) | ((this.vdpRegs[5] & 0x7f) * 0x0080)) & 0x1ffff);
  }

  public getSpriteColorBase(): number {
    return (this.getSpriteAttrBase() & ~0x0200) & 0x1ffff;
  }

  private getSpriteEndSentinelY(): number {
    return this.screenMode >= 4 ? 216 : 208;
  }

  public getSpritePatternBase(): number {
    return ((this.vdpRegs[6] & 0x3f) * 0x0800) & 0x1ffff;
  }

  private initSprites(): void {
    const sptBase = this.getSpritePatternBase();
    const satBase = this.getSpriteAttrBase();
    const sentinelY = this.getSpriteEndSentinelY();
    const defaultColor = this.fgColor & 0x0f;
    const pgtBase =
      this.screenMode === 2 || this.screenMode === 4
        ? ((this.vdpRegs[4] & 0x3c) * 0x0800) & 0x1ffff
        : ((this.vdpRegs[4] & 0x3f) * 0x0800) & 0x1ffff;
    const pgtEnd = this.screenMode === 2 || this.screenMode === 4 ? pgtBase + 0x1800 : pgtBase + 0x0800;
    const sptOverlapsPgt =
      this.screenMode <= 4 && sptBase < pgtEnd && sptBase + 0x0800 > pgtBase;
    if (!sptOverlapsPgt) {
      this.vram.fill(0, sptBase, Math.min(this.vram.length, sptBase + 0x0800));
    }
    this.vram.fill(0, satBase, Math.min(this.vram.length, satBase + 0x80));
    if (this.screenMode >= 4) {
      const sctBase = this.getSpriteColorBase();
      this.vram.fill(defaultColor, sctBase, Math.min(this.vram.length, sctBase + 0x0200));
    }
    this.spritePlanes = [];
    for (let i = 0; i < 32; i++) {
      this.spritePlanes.push({
        x: 0,
        y: sentinelY,
        color: defaultColor,
        pattern: 0,
        ec: false,
        colorSet: false,
      });
      this.vram[satBase + i * 4] = sentinelY;
      this.vram[satBase + i * 4 + 3] = defaultColor;
    }
    this.hasActiveSprites = false;
    this.spriteCollisionLatched = false;
  }

  public setInternationalCharset(enabled: boolean): void {
    this.internationalCharset = enabled;
  }

  private getBuiltinFontRows(code: number): number[] | undefined {
    const c = code & 0xff;
    if (this.internationalCharset && BUILTIN_FONT_ROWS_INTL[c]) {
      return BUILTIN_FONT_ROWS_INTL[c];
    }
    return BUILTIN_FONT_ROWS[c];
  }

  private initVram(): void {
    // On MSX2 (V9938, 128KB VRAM), switching to SCREEN 0..4 only clears the 16KB MSX1 VRAM region
    // (0x0000..0x3FFF), preserving offscreen data stored in 0x4000..0x1FFFF (e.g. &HC400..&HCFFF).
    if (this.screenMode < 5) {
      this.vram.fill(0, 0, 0x4000);
    } else {
      const clearEnd = this.screenMode <= 6 ? 0x8000 : 0x10000;
      this.vram.fill(0, 0, clearEnd);
    }
    this.vdpAddr = 0;
    this.vdpLatch = false;
    this.vdpFirstByte = 0;
    this.vdpReadAhead = 0;
    this.vramBank12PatWritten = false;
    this.vramBank12ColWritten = false;
    if (this.screenMode === 2 || this.screenMode === 4) {
      // MSX SCREEN 2 / SCREEN 4 (Graphic 2 / Graphic 3):
      // - Pattern Generator (0x0000..0x17FF) cleared to 0
      // - Name Table (0x1800..0x1AFF) filled with 0..255 in each of the 3 screen thirds
      // - Color Table (0x2000..0x37FF) filled with (fgColor << 4) | bgColor
      for (let i = 0; i < 768; i++) {
        this.vram[0x1800 + i] = i & 0xff;
      }
      const defaultAttr = ((this.fgColor & 0x0f) << 4) | (this.bgColor & 0x0f);
      this.vram.fill(defaultAttr, 0x2000, 0x3800);
      this.vramCustomized = false;
      this.vramExtendedColor = true;
      return;
    }
    if (this.screenMode === 0) {
      // MSX SCREEN 0 (Text 1: 40x24 at 0x0000..0x03BF, Text 2: 80x24 at 0x0000..0x077F):
      // Name Table lives at 0x0000+, Pattern Generator lives at 0x0800 (40-col) / 0x1000 (80-col)
      this.vram.fill(0x20, 0x0000, 0x0780);
      for (const key of Object.keys(BUILTIN_FONT_ROWS)) {
        const code = Number(key);
        const rows = this.getBuiltinFontRows(code);
        if (!rows) continue;
        // SCREEN 0 displays 6-pixel wide cells (bits 7..2); left-align 7-bit glyphs into bits 7..2
        // Keep box-drawing characters (0x11..0x1B) unshifted so ┌/├/└ stems stay aligned with │.
        let orAll = 0;
        for (let r = 0; r < 8; r++) orAll |= rows[r];
        const isBoxDrawing = code >= 0x11 && code <= 0x1b;
        const shiftLeft = !isBoxDrawing && (orAll & 0x03) !== 0 && (orAll & 0x80) === 0 ? 1 : 0;
        for (let r = 0; r < 8; r++) {
          const b = (rows[r] << shiftLeft) & 0xff;
          this.vram[0x0800 + code * 8 + r] = b;
          this.vram[0x1000 + code * 8 + r] = b;
        }
      }
      const defaultAttr = ((this.fgColor & 0x0f) << 4) | 0x00;
      this.vram.fill(defaultAttr, 0x2000, 0x3800);
      this.vram.fill(0x20, 0x1800, 0x1b00);
      this.vramCustomized = false;
      this.vramExtendedColor = false;
      return;
    }
    if (this.screenMode === 3) {
      // MSX SCREEN 3 (Multicolor / INIMLT):
      // Name Table at 0x0800..0x0AFF maps each 4-row band (0..3, 4..7, ..., 20..23) to 32 patterns
      for (let tileY = 0; tileY < ROWS; tileY++) {
        const band = (tileY >> 2) * COLS;
        for (let tileX = 0; tileX < COLS; tileX++) {
          this.vram[0x0800 + tileY * COLS + tileX] = (band + tileX) & 0xff;
        }
      }
      this.vramCustomized = false;
      this.vramExtendedColor = false;
      return;
    }
    // Load built-in 8x8 font into all 3 pattern banks (0x0000, 0x0800, 0x1000)
    for (const key of Object.keys(BUILTIN_FONT_ROWS)) {
      const code = Number(key);
      const rows = this.getBuiltinFontRows(code);
      if (!rows) continue;
      for (let r = 0; r < 8; r++) {
        const b = rows[r];
        this.vram[code * 8 + r] = b;
        this.vram[0x0800 + code * 8 + r] = b;
        this.vram[0x1000 + code * 8 + r] = b;
      }
    }
    // Initialize color tables to (fgColor << 4) | bgColor (matching MSX BIOS INIT32)
    const defaultAttr = ((this.fgColor & 0x0f) << 4) | (this.bgColor & 0x0f);
    this.vram.fill(defaultAttr, 0x2000, 0x3800);
    // Initialize name table to spaces (0x20)
    this.vram.fill(0x20, 0x1800, 0x1b00);
    this.vramCustomized = false;
    this.vramExtendedColor = false;
  }

  private initTextGrid(): void {
    this.textGrid = [];
    for (let y = 0; y < MAX_CRTCNT; y++) {
      const row: Array<TextCell | null> = [];
      for (let x = 0; x < 80; x++) row.push(null);
      this.textGrid.push(row);
    }
    this.textGridVersion++;
  }

  public beginFrameBatch(): void {
    this.batchDepth++;
  }

  public endFrameBatch(): void {
    if (this.batchDepth > 0) {
      this.batchDepth--;
    }
    if (this.batchDepth === 0 && this.renderPending) {
      this.renderPending = false;
      this.renderNow();
    }
  }

  private syncPaletteCaches(): void {
    for (let i = 0; i < 16; i++) {
      const rgb = this.paletteRgb[i] ?? MSX_RGB[i] ?? [0, 0, 0];
      const r = rgb[0] & 0xff;
      const g = rgb[1] & 0xff;
      const b = rgb[2] & 0xff;
      this.paletteHex[i] =
        `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
      this.paletteAbgr[i] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
    }
    this.paletteVersion++;
  }

  private getVramPaletteBase(): number | null {
    if (this.screenMode === 5 || this.screenMode === 6) {
      return this.getActiveVramPageBase() + 0x7680;
    }
    if (
      this.screenMode === 7 ||
      this.screenMode === 10 ||
      this.screenMode === 11 ||
      (this.screenMode === 8 && (this.vdpRegs[25] & 0x10) !== 0)
    ) {
      return this.getActiveVramPageBase() + 0xfa80;
    }
    return null;
  }

  public getBorderColorHex(): string {
    const isYaeMode =
      this.screenMode === 10 ||
      this.screenMode === 11 ||
      (this.screenMode >= 8 && (this.vdpRegs[25] & 0x10) !== 0);
    if (isYaeMode) {
      return this.paletteHex[this.bdColor & 0x0f] ?? '#1b38b8';
    }
    return this.getColorHex(this.bdColor);
  }

  public getNativeResolution(): { width: number; height: number } {
    const h = this.screenMode >= 5 ? this.gfxHeight : MSX_HEIGHT;
    const w = this.screenMode === 6 || this.screenMode === 7 ? 512 : MSX_WIDTH;
    return { width: w, height: h };
  }

  private syncBorderColor(): void {
    const hex = this.getBorderColorHex();
    const screenStage = this.canvas.closest('#msx-screen-stage') as HTMLElement | null;
    if (screenStage) {
      screenStage.style.setProperty('--msx-border-color', hex);
    }
  }

  private ensureHqScaler(): HqCurveScaler {
    if (!this.hqScaler) {
      this.hqScaler = new HqCurveScaler();
      this.hqScaler.onContextStateChange = () => {
        this.forceRedraw();
      };
    }
    return this.hqScaler;
  }

  private ensureSingleCanvasDom(): void {
    // Kept as a lightweight hygiene check; #msx-canvas is always the single visible canvas.
    const parent = this.canvas.parentElement;
    if (parent) {
      const stray = parent.querySelectorAll('.msx-hq-gl-canvas');
      for (const el of Array.from(stray)) {
        el.remove();
      }
    }
  }

  public getActiveRendererMode(): '2d-standard' | '2d-hq-webgl' | '2d-hq-safe' {
    if (!this.hqSmoothEnabled) return '2d-standard';
    if (this.hqScaler?.isWebGlActive()) return '2d-hq-webgl';
    return '2d-hq-safe';
  }

  /**
   * Encodes an RGBA Uint8ClampedArray into a 24-bit uncompressed bottom-up BMP data URL
   * entirely on the CPU (zero Canvas2D, zero WebGL, zero canvas.toDataURL() readback).
   * Immune to GPU driver bugs, display:none canvas eviction, and canvas anti-fingerprinting.
   */
  private encodeRgbaToBmpDataUrl(rgba: Uint8ClampedArray, w: number, h: number): string {
    const rowStride = (w * 3 + 3) & ~3;
    const pixelDataSize = rowStride * h;
    const fileSize = 54 + pixelDataSize;
    if (!this.bmpScratch || this.bmpScratch.length !== fileSize) {
      this.bmpScratch = new Uint8Array(fileSize);
    }
    const buf = this.bmpScratch;

    // BITMAPFILEHEADER (14 bytes)
    buf[0] = 0x42; // 'B'
    buf[1] = 0x4d; // 'M'
    buf[2] = fileSize & 0xff;
    buf[3] = (fileSize >>> 8) & 0xff;
    buf[4] = (fileSize >>> 16) & 0xff;
    buf[5] = (fileSize >>> 24) & 0xff;
    buf[6] = 0;
    buf[7] = 0;
    buf[8] = 0;
    buf[9] = 0;
    buf[10] = 54;
    buf[11] = 0;
    buf[12] = 0;
    buf[13] = 0;

    // BITMAPINFOHEADER (40 bytes)
    buf[14] = 40;
    buf[15] = 0;
    buf[16] = 0;
    buf[17] = 0;
    buf[18] = w & 0xff;
    buf[19] = (w >>> 8) & 0xff;
    buf[20] = (w >>> 16) & 0xff;
    buf[21] = (w >>> 24) & 0xff;
    // Positive height = bottom-up rows (universally supported across all browsers)
    buf[22] = h & 0xff;
    buf[23] = (h >>> 8) & 0xff;
    buf[24] = (h >>> 16) & 0xff;
    buf[25] = (h >>> 24) & 0xff;
    buf[26] = 1; // planes
    buf[27] = 0;
    buf[28] = 24; // bpp
    buf[29] = 0;
    buf[30] = 0; // BI_RGB
    buf[31] = 0;
    buf[32] = 0;
    buf[33] = 0;
    buf[34] = pixelDataSize & 0xff;
    buf[35] = (pixelDataSize >>> 8) & 0xff;
    buf[36] = (pixelDataSize >>> 16) & 0xff;
    buf[37] = (pixelDataSize >>> 24) & 0xff;
    buf[38] = 0x13; // 2835 ppm (~72 DPI)
    buf[39] = 0x0b;
    buf[40] = 0;
    buf[41] = 0;
    buf[42] = 0x13;
    buf[43] = 0x0b;
    buf[44] = 0;
    buf[45] = 0;
    buf[46] = 0;
    buf[47] = 0;
    buf[48] = 0;
    buf[49] = 0;
    buf[50] = 0;
    buf[51] = 0;
    buf[52] = 0;
    buf[53] = 0;

    const padBytes = rowStride - w * 3;
    let dst = 54;
    for (let outY = 0; outY < h; outY++) {
      const srcY = h - 1 - outY;
      let src = srcY * w * 4;
      for (let x = 0; x < w; x++) {
        buf[dst] = rgba[src + 2]; // B
        buf[dst + 1] = rgba[src + 1]; // G
        buf[dst + 2] = rgba[src]; // R
        dst += 3;
        src += 4;
      }
      for (let p = 0; p < padBytes; p++) {
        buf[dst++] = 0;
      }
    }

    // Fast chunked binary-to-base64 conversion
    const CHUNK = 0x8000;
    const parts: string[] = [];
    for (let i = 0; i < fileSize; i += CHUNK) {
      const sub = buf.subarray(i, Math.min(i + CHUNK, fileSize));
      parts.push(String.fromCharCode.apply(null, sub as unknown as number[]));
    }
    return `data:image/bmp;base64,${window.btoa(parts.join(''))}`;
  }

  /**
   * Opportunistically caches a 16x8 (or 12x8) alpha mask for full-width kanji in textGrid.
   * Falls back to a clean box glyph if canvas readback is blocked by browser privacy shields.
   */
  private getWideGlyphMask(ch: string): Uint8Array | null {
    if (this.wideGlyphCache.has(ch)) {
      return this.wideGlyphCache.get(ch) ?? null;
    }
    let mask: Uint8Array | null = null;
    try {
      if (!this.wideGlyphCanvas) {
        this.wideGlyphCanvas = document.createElement('canvas');
        this.wideGlyphCanvas.width = 16;
        this.wideGlyphCanvas.height = 16;
        this.wideGlyphCtx = this.wideGlyphCanvas.getContext('2d', { willReadFrequently: true });
      }
      const gctx = this.wideGlyphCtx;
      if (gctx) {
        gctx.clearRect(0, 0, 16, 16);
        gctx.fillStyle = '#ffffff';
        gctx.textBaseline = 'top';
        gctx.textAlign = 'left';
        gctx.font = '700 14px "Hiragino Kaku Gothic ProN", "Yu Gothic", "Meiryo", sans-serif';
        gctx.fillText(ch, 1, 1);
        const img = gctx.getImageData(0, 0, 16, 16).data;
        const out = new Uint8Array(12 * 8);
        let lit = 0;
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 12; x++) {
            const sx = Math.min(15, Math.floor((x * 16) / 12));
            const sy = Math.min(15, y * 2);
            const a0 = img[(sy * 16 + sx) * 4 + 3];
            const a1 = img[((sy + 1) * 16 + sx) * 4 + 3];
            if (a0 >= 96 || a1 >= 96) {
              out[y * 12 + x] = 1;
              lit++;
            }
          }
        }
        if (lit > 0 && lit < 12 * 8) {
          mask = out;
        }
      }
    } catch {
      mask = null;
    }
    if (this.wideGlyphCache.size > 512) {
      this.wideGlyphCache.clear();
    }
    this.wideGlyphCache.set(ch, mask);
    return mask;
  }

  /**
   * Renders textGrid cells and blinking cursor directly into a pure-CPU ABGR Uint32Array buffer
   * (zero Canvas2D calls).
   */
  private overlayTextGridToCpuBuffer(data32: Uint32Array, w: number, h: number): void {
    const effectiveCols =
      this.screenMode === 0 ? (this.textCols > 40 ? 80 : 40) : COLS;
    const cellW = w / effectiveCols;
    const cellH = h / ROWS;
    const hasVramFontTable = this.screenMode === 0 || this.screenMode === 1;
    const textFontBase =
      this.screenMode === 0
        ? this.textCols > 40
          ? 0x1000
          : 0x0800
        : ((this.vdpRegs[4] & 0x07) * 0x0800) & 0x3fff;

    for (let row = 0; row < ROWS; row++) {
      const rowCells = this.textGrid[row];
      const basePy = Math.floor(row * cellH);
      for (let col = 0; col < effectiveCols; col++) {
        const cell = rowCells[col];
        if (!cell) continue;
        const basePx = Math.floor(col * cellW);
        const rgb = this.getColorRgb(cell.fg);
        const fgAbgr = (0xff000000 | (rgb[2] << 16) | (rgb[1] << 8) | rgb[0]) >>> 0;

        if (cell.wide) {
          const mask = this.getWideGlyphMask(cell.ch);
          const drawW = Math.max(8, Math.round(cellW * 2));
          const drawH = Math.max(8, Math.round(cellH));
          if (mask) {
            for (let dy = 0; dy < drawH; dy++) {
              const py = basePy + dy;
              if (py < 0 || py >= h) continue;
              const my = Math.min(7, Math.floor((dy * 8) / drawH));
              const dstRow = py * w;
              for (let dx = 0; dx < drawW; dx++) {
                const px = basePx + dx;
                if (px < 0 || px >= w) continue;
                const mx = Math.min(11, Math.floor((dx * 12) / drawW));
                if (mask[my * 12 + mx]) {
                  data32[dstRow + px] = fgAbgr;
                }
              }
            }
          } else {
            // Privacy-shield fallback: neat bordered box when canvas glyph readback is unavailable
            for (let dy = 1; dy < drawH - 1; dy++) {
              const py = basePy + dy;
              if (py < 0 || py >= h) continue;
              const dstRow = py * w;
              for (let dx = 1; dx < drawW - 1; dx++) {
                const px = basePx + dx;
                if (px < 0 || px >= w) continue;
                if (dy === 1 || dy === drawH - 2 || dx === 1 || dx === drawW - 2) {
                  data32[dstRow + px] = fgAbgr;
                }
              }
            }
          }
          continue;
        }

        const code = cell.vramCode ?? toMsxCharCode(cell.ch);
        const fallbackRows = !hasVramFontTable ? this.getBuiltinFontRows(code) : undefined;
        const glyphCols = this.screenMode === 0 ? 6 : 8;
        const drawW = Math.max(1, Math.round(cellW));
        const drawH = Math.max(1, Math.round(cellH));

        for (let r = 0; r < 8; r++) {
          const patByte = fallbackRows
            ? fallbackRows[r]
            : hasVramFontTable
              ? this.vram[(textFontBase + code * 8 + r) & 0x3fff]
              : 0;
          if (patByte === 0) continue;
          const y0 = basePy + Math.floor((r * drawH) / 8);
          const y1 = Math.max(y0 + 1, basePy + Math.floor(((r + 1) * drawH) / 8));
          for (let b = 0; b < glyphCols; b++) {
            if ((patByte & (0x80 >> b)) === 0) continue;
            const x0 = basePx + Math.floor((b * drawW) / glyphCols);
            const x1 = Math.max(x0 + 1, basePx + Math.floor(((b + 1) * drawW) / glyphCols));
            for (let py = y0; py < y1; py++) {
              if (py < 0 || py >= h) continue;
              const dstRow = py * w;
              for (let px = x0; px < x1; px++) {
                if (px < 0 || px >= w) continue;
                data32[dstRow + px] = fgAbgr;
              }
            }
          }
        }
      }
    }

    const cursorVisible =
      this.showCursor && this.screenMode < 2 && Math.floor(this.cursorBlinkPhase * 2) % 2 === 0;
    if (cursorVisible) {
      const rgb = this.getColorRgb(this.fgColor);
      const fgAbgr = (0xff000000 | (rgb[2] << 16) | (rgb[1] << 8) | rgb[0]) >>> 0;
      const x0 = Math.floor((this.marginX + this.cursorX) * cellW);
      const x1 = Math.min(w, Math.max(x0 + 2, Math.floor((this.marginX + this.cursorX + 1) * cellW)));
      const y1 = Math.min(h, Math.floor((this.cursorY + 1) * cellH));
      const y0 = Math.max(0, y1 - 2);
      for (let py = y0; py < y1; py++) {
        const dstRow = py * w;
        for (let px = x0; px < x1; px++) {
          if (px >= 0 && px < w) {
            data32[dstRow + px] = fgAbgr;
          }
        }
      }
    }
  }

  /**
   * Composes the active MSX screen into a pure-CPU RGBA buffer for direct <img> BMP output
   * without ever touching `#msx-canvas` or `canvas.toDataURL()`.
   */
  private composeCpuFramebuffer(): {
    rgba: Uint8ClampedArray;
    data32: Uint32Array;
    w: number;
    h: number;
  } {
    // VDP R#1 bit 6 (BL): 0 = display disabled/blanked (DISSCR), fill with border color
    if ((this.vdpRegs[1] & 0x40) === 0) {
      this.ensureVdpBuffer(MSX_HEIGHT);
      const rgb = this.getColorRgb(this.bdColor);
      const bdAbgr = (0xff000000 | (rgb[2] << 16) | (rgb[1] << 8) | rgb[0]) >>> 0;
      this.vdpData32.fill(bdAbgr);
      return {
        rgba: this.vdpImageData.data,
        data32: this.vdpData32,
        w: MSX_WIDTH,
        h: MSX_HEIGHT,
      };
    }

    if (this.screenMode === 3 && this.vramCustomized) {
      this.ensureVdpBuffer(MSX_HEIGHT);
      this.renderScreen3ToBuffer();
      return {
        rgba: this.vdpImageData.data,
        data32: this.vdpData32,
        w: MSX_WIDTH,
        h: MSX_HEIGHT,
      };
    }

    if ((this.screenMode === 1 || this.screenMode === 2 || this.screenMode === 4) && this.vramCustomized) {
      this.ensureVdpBuffer(MSX_HEIGHT);
      this.renderVramAndSpritesToBuffer(true);
      return {
        rgba: this.vdpImageData.data,
        data32: this.vdpData32,
        w: MSX_WIDTH,
        h: MSX_HEIGHT,
      };
    }

    const spritesActive = this.hasActiveSprites && (this.vdpRegs[8] & 0x02) === 0;

    if (this.isYjkEnabled() || this.screenMode >= 5) {
      if (this.isYjkEnabled()) {
        this.renderYjkFramebuffer(true);
      } else {
        this.renderBitmapFramebuffer(true);
      }
      if (spritesActive) {
        this.ensureVdpBuffer(this.gfxHeight);
        this.vdpData32.fill(0);
        this.renderVramAndSpritesToBuffer(false);
        this.compositeVdpSpritesOntoGfxBuffer();
      }
      this.overlayTextGridToCpuBuffer(
        this.gfxData32,
        this.gfxCanvas.width,
        this.gfxCanvas.height
      );
      return {
        rgba: this.gfxImageData.data,
        data32: this.gfxData32,
        w: this.gfxCanvas.width,
        h: this.gfxCanvas.height,
      };
    }

    if (this.screenMode === 2 || this.screenMode === 4) {
      this.ensureVdpBuffer(MSX_HEIGHT);
      this.renderVramAndSpritesToBuffer(true);
      this.overlayTextGridToCpuBuffer(this.vdpData32, MSX_WIDTH, MSX_HEIGHT);
      return {
        rgba: this.vdpImageData.data,
        data32: this.vdpData32,
        w: MSX_WIDTH,
        h: MSX_HEIGHT,
      };
    }

    // SCREEN 0 / SCREEN 1
    this.ensureVdpBuffer(MSX_HEIGHT);
    this.renderNativeGfxPageToVdpBuffer(this.gfxPages[this.displayPage]);
    if (spritesActive) {
      this.renderVramAndSpritesToBuffer(false);
    }
    this.overlayTextGridToCpuBuffer(this.vdpData32, MSX_WIDTH, MSX_HEIGHT);
    return {
      rgba: this.vdpImageData.data,
      data32: this.vdpData32,
      w: MSX_WIDTH,
      h: MSX_HEIGHT,
    };
  }

  private flushImageOutput(force = false): void {
    if (!this.imgOutputEnabled) return;
    if (!this.imgEl) {
      this.imgEl = document.getElementById('msx-img-screen') as HTMLImageElement | null;
    }
    if (!this.imgEl) return;
    const native = this.getNativeResolution();
    if (native.width !== this.lastNotifiedNativeW || native.height !== this.lastNotifiedNativeH) {
      this.lastNotifiedNativeW = native.width;
      this.lastNotifiedNativeH = native.height;
      this.onDisplayConfigChange?.();
    }
    try {
      const frame = this.composeCpuFramebuffer();
      const hash = this.hashPixels32(frame.data32);
      if (
        !force &&
        this.hasValidImgFrame &&
        hash === this.lastImgFrameHash &&
        frame.w === this.lastImgFrameW &&
        frame.h === this.lastImgFrameH &&
        this.imgEl.getAttribute('src')
      ) {
        this.lastImgSyncTime = performance.now();
        return;
      }
      const bmpUrl = this.encodeRgbaToBmpDataUrl(frame.rgba, frame.w, frame.h);
      this.imgEl.src = bmpUrl;
      this.hasValidImgFrame = true;
      this.lastImgFrameHash = hash;
      this.lastImgFrameW = frame.w;
      this.lastImgFrameH = frame.h;
      this.lastImgSyncTime = performance.now();
      this.renderedFrameCount++;
      this.onFrameRendered?.();
    } catch {
      // Ignore unexpected encoding errors
    }
  }

  private scheduleImageOutputSync(immediate = false): void {
    if (!this.imgOutputEnabled) return;
    if (immediate) {
      if (this.imgSyncTimer !== null) {
        window.clearTimeout(this.imgSyncTimer);
        this.imgSyncTimer = null;
      }
      this.flushImageOutput(true);
      return;
    }
    const now = performance.now();
    const elapsed = now - this.lastImgSyncTime;
    const minIntervalMs = 33; // ~30fps cap for BMP data URL updates
    if (elapsed >= minIntervalMs) {
      if (this.imgSyncTimer !== null) {
        window.clearTimeout(this.imgSyncTimer);
        this.imgSyncTimer = null;
      }
      this.flushImageOutput(false);
      return;
    }
    if (this.imgSyncTimer === null) {
      this.imgSyncTimer = window.setTimeout(() => {
        this.imgSyncTimer = null;
        this.flushImageOutput(false);
      }, Math.max(8, minIntervalMs - elapsed));
    }
  }

  public setImageOutputMode(_enabled: boolean): void {
    // Unified single-canvas output: always render to the single visible #msx-canvas.
    this.imgOutputEnabled = false;
    this.forceRedraw();
  }

  public isImageOutputMode(): boolean {
    return false;
  }

  public getRenderedFrameCount(): number {
    return this.renderedFrameCount;
  }

  /**
   * Standard HTML5 2D game loop present step:
   * called every requestAnimationFrame to blit the offscreen MSX framebuffer
   * onto the single visible #msx-canvas via standard 2D drawImage.
   */
  public present(): void {
    if (!this.hasRenderedFrame || this.renderPending) {
      this.renderPending = false;
      this.renderNow();
      return;
    }
    this.blitFrameToVisibleCanvas();
  }

  private blitFrameToVisibleCanvas(): void {
    const w = this.frameCanvas.width;
    const h = this.frameCanvas.height;
    if (w <= 0 || h <= 0) return;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx.imageSmoothingEnabled = this.hqSmoothEnabled;
    if (this.hqSmoothEnabled) {
      this.ctx.imageSmoothingQuality = 'high';
    }
    this.ctx.drawImage(this.frameCanvas, 0, 0, w, h);
  }

  /**
   * Draws an HQ framebuffer onto the offscreen 2D frame context.
   * Uses the offscreen WebGL curve shader when healthy, and falls back immediately
   * to pure Canvas 2D smooth upscaling on any WebGL unavailability or draw error.
   */
  private blitHqBuffer(
    pixels: Uint8Array | Uint8ClampedArray,
    srcCanvas: HTMLCanvasElement,
    srcW: number,
    srcH: number,
    dstCtx: CanvasRenderingContext2D,
    dstW: number,
    dstH: number,
    frameHash: number,
    putImageDataFn: () => void
  ): void {
    const scaler = this.ensureHqScaler();
    if (scaler.isWebGlActive()) {
      if (scaler.renderTo2D(pixels, srcW, srcH, dstCtx, dstW, dstH, frameHash)) {
        return;
      }
    }
    putImageDataFn();
    scaler.upscaleTo(srcCanvas, dstCtx, dstW, dstH);
  }

  public forceRedraw(): void {
    this.hqScaler?.invalidateCache();
    this.ensureSingleCanvasDom();
    this.renderPending = false;
    this.renderNow();
  }

  public setHqSmoothMode(enabled: boolean): void {
    const next = Boolean(enabled);
    if (this.hqSmoothEnabled === next) return;
    this.hqSmoothEnabled = next;
    if (next) {
      this.ensureHqScaler();
    }
    this.hqScaler?.invalidateCache();
    this.ensureSingleCanvasDom();
    this.render();
  }

  public isHqSmoothMode(): boolean {
    return this.hqSmoothEnabled;
  }

  public setHqViewportSize(_cssW: number, _cssH: number): void {
    // Fixed 4:3 internal buffer (512x384 / 1024x768) is scaled natively by CSS object-fit: contain.
  }

  private syncCanvasBufferSize(): void {
    const native = this.getNativeResolution();
    const targetW = this.hqSmoothEnabled ? MSX_WIDTH * HQ_SCALE : MSX_WIDTH * SCALE;
    const targetH = this.hqSmoothEnabled ? MSX_HEIGHT * HQ_SCALE : native.height * SCALE;

    if (this.frameCanvas.width !== targetW || this.frameCanvas.height !== targetH) {
      this.frameCanvas.width = targetW;
      this.frameCanvas.height = targetH;
      this.frameCtx.imageSmoothingEnabled = this.hqSmoothEnabled;
      if (this.hqSmoothEnabled) {
        this.frameCtx.imageSmoothingQuality = 'high';
      }
    }
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      this.ctx.imageSmoothingEnabled = this.hqSmoothEnabled;
      if (this.hqSmoothEnabled) {
        this.ctx.imageSmoothingQuality = 'high';
      }
    }
    if (native.width !== this.lastNotifiedNativeW || native.height !== this.lastNotifiedNativeH) {
      this.lastNotifiedNativeW = native.width;
      this.lastNotifiedNativeH = native.height;
      this.onDisplayConfigChange?.();
    }
  }

  private writePaletteEntryToVram(idx: number, r7: number, g7: number, b7: number): void {
    const palBase = this.getVramPaletteBase();
    if (palBase === null) return;
    const addr = palBase + (idx & 0x0f) * 2;
    if (addr + 1 < this.vram.length) {
      this.vram[addr] = ((r7 & 0x07) << 4) | (b7 & 0x07);
      this.vram[addr + 1] = g7 & 0x07;
    }
  }

  public resetPalette(): void {
    this.paletteRgb = MSX_RGB.map((c) => [c[0], c[1], c[2]]);
    this.syncPaletteCaches();
    const palBase = this.getVramPaletteBase();
    if (palBase !== null) {
      for (let i = 0; i < 16; i++) {
        const [r, g, b] = this.paletteRgb[i];
        this.writePaletteEntryToVram(
          i,
          Math.round((r * 7) / 255),
          Math.round((g * 7) / 255),
          Math.round((b * 7) / 255)
        );
      }
    }
    this.syncBorderColor();
  }

  /**
   * MSX2 COLOR=RESTORE: loads the 16-color palette from the active page's VRAM palette table
   * (&H7680 in SCREEN 5/6, &HFA80 in SCREEN 7/10/11). Each entry is 2 bytes:
   *   byte 0 = (R3 << 4) | B3, byte 1 = G3 (values 0..7).
   */
  public restorePaletteFromVram(): void {
    const palBase = this.getVramPaletteBase();
    if (palBase === null) {
      this.resetPalette();
      return;
    }
    for (let i = 0; i < 16; i++) {
      const b0 = this.vram[(palBase + i * 2) & 0x1ffff];
      const b1 = this.vram[(palBase + i * 2 + 1) & 0x1ffff];
      const r7 = (b0 >> 4) & 0x07;
      const b7 = b0 & 0x07;
      const g7 = b1 & 0x07;
      this.paletteRgb[i] = [
        Math.round((r7 * 255) / 7),
        Math.round((g7 * 255) / 7),
        Math.round((b7 * 255) / 7),
      ];
    }
    this.syncPaletteCaches();
    this.syncBorderColor();
    this.render();
  }

  public setPalette(index: number, r7: number, g7: number, b7: number): void {
    const idx = ((Math.floor(index) % 16) + 16) % 16;
    const cr = Math.max(0, Math.min(7, Math.floor(r7)));
    const cg = Math.max(0, Math.min(7, Math.floor(g7)));
    const cb = Math.max(0, Math.min(7, Math.floor(b7)));
    const r = Math.round((cr * 255) / 7);
    const g = Math.round((cg * 255) / 7);
    const b = Math.round((cb * 255) / 7);
    this.paletteRgb[idx] = [r, g, b];
    this.syncPaletteCaches();
    this.writePaletteEntryToVram(idx, cr, cg, cb);
    this.syncBorderColor();
    this.render();
  }

  /**
   * Updates only the VDP hardware palette register (without modifying VRAM &H7680 / &HFA80),
   * matching MSX2 Sub-ROM SETPLT (&H014D) and V9938 port &H9A semantics.
   */
  public setVdpPaletteOnly(index: number, r7: number, g7: number, b7: number): void {
    const idx = ((Math.floor(index) % 16) + 16) % 16;
    const cr = Math.max(0, Math.min(7, Math.floor(r7)));
    const cg = Math.max(0, Math.min(7, Math.floor(g7)));
    const cb = Math.max(0, Math.min(7, Math.floor(b7)));
    this.paletteRgb[idx] = [
      Math.round((cr * 255) / 7),
      Math.round((cg * 255) / 7),
      Math.round((cb * 255) / 7),
    ];
    this.syncPaletteCaches();
    this.syncBorderColor();
  }

  public getPaletteEntry(index: number): { r7: number; g7: number; b7: number } {
    const idx = ((Math.floor(index) % 16) + 16) % 16;
    const [r, g, b] = this.paletteRgb[idx] ?? MSX_RGB[idx] ?? [0, 0, 0];
    return {
      r7: Math.round((r * 7) / 255) & 0x07,
      g7: Math.round((g * 7) / 255) & 0x07,
      b7: Math.round((b * 7) / 255) & 0x07,
    };
  }

  public getColorRgb(code: number): [number, number, number] {
    const safe = Number.isFinite(code) ? Math.floor(code) : 0;
    if (this.screenMode === 8) {
      // MSX2 SCREEN 8: 8-bit direct color GGGRRRBB
      const v = safe & 0xff;
      const g3 = (v >> 5) & 0x07;
      const r3 = (v >> 2) & 0x07;
      const b2 = v & 0x03;
      return [
        Math.round((r3 * 255) / 7),
        Math.round((g3 * 255) / 7),
        Math.round((b2 * 255) / 3),
      ];
    }
    if (this.screenMode >= 10 && this.screenMode <= 12) {
      // MSX2+ V9958 YJK (SCREEN 12) / YAE+YJK (SCREEN 10/11)
      const u = safe & 0xff;
      if ((this.screenMode === 10 || this.screenMode === 11) && (u & 0x08) !== 0) {
        return this.paletteRgb[(u >> 4) & 0x0f] ?? MSX_RGB[15];
      }
      const y5 = this.screenMode === 12 ? (u >> 3) & 0x1f : (u >> 3) & 0x1e;
      const cRaw = (u & 7) | ((u & 7) << 3);
      const jk = cRaw >= 32 ? cRaw - 64 : cRaw;
      const r5 = Math.max(0, Math.min(31, y5 + jk));
      const g5 = Math.max(0, Math.min(31, y5 + jk));
      const b5 = Math.max(0, Math.min(31, (5 * y5 - 3 * jk) >> 2));
      return [(r5 << 3) | (r5 >> 2), (g5 << 3) | (g5 >> 2), (b5 << 3) | (b5 >> 2)];
    }
    const idx = ((safe % 16) + 16) % 16;
    return this.paletteRgb[idx] ?? MSX_RGB[15];
  }

  public getColorHex(code: number): string {
    if (this.screenMode !== 8 && (this.screenMode < 10 || this.screenMode > 12)) {
      const safe = Number.isFinite(code) ? Math.floor(code) : 0;
      const idx = ((safe % 16) + 16) % 16;
      return this.paletteHex[idx] ?? '#ffffff';
    }
    const [r, g, b] = this.getColorRgb(code);
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
  }

  private normalizeColorCode(code: number): number {
    const safe = Number.isFinite(code) ? Math.floor(code) : 0;
    if (this.screenMode === 8 || (this.screenMode >= 10 && this.screenMode <= 12)) {
      return safe & 0xff;
    }
    return ((safe % 16) + 16) % 16;
  }

  public getOutputLines(): string[] {
    return this.outputHistory.slice(-24);
  }

  public hasCustomVram(): boolean {
    return this.vramCustomized;
  }

  public isVramExtendedColor(): boolean {
    return this.vramExtendedColor;
  }

  public resetDefaultWidths(): void {
    this.linl32 = 29;
    this.linl40 = 40;
    this.crtcnt = ROWS;
  }

  public setCrtcnt(rows: number): void {
    if (!Number.isFinite(rows)) return;
    this.crtcnt = Math.max(1, Math.min(MAX_CRTCNT, Math.floor(rows)));
  }

  public showBootBanner(): void {
    this.screenMode = 1;
    this.gfxWidth = MSX_WIDTH;
    this.gfxHeight = MSX_HEIGHT;
    this.displayPage = 0;
    this.activePage = 0;
    this.spriteSize = 0;
    this.resetDefaultWidths();
    this.textCols = COLS;
    this.marginX = 0;
    this.escState = 0;
    this.escYRow = 0;
    this.grphPending = false;
    this.internationalCharset = false;
    this.kanjiMode = null;
    this.fgColor = 15;
    this.bgColor = 4;
    this.bdColor = 4;
    this.drawColor = this.fgColor;
    this.drawScale = 4;
    this.drawAngle = 0;
    this.adjustX = 0;
    this.adjustY = 0;
    this.vdpRegs.fill(0);
    this.vdpRegs[0] = 0x00;
    this.vdpRegs[1] = 0xe0;
    this.vdpRegs[2] = 6;
    this.vdpRegs[3] = 0x80;
    this.vdpRegs[4] = 0x00;
    this.vdpRegs[5] = 0x36;
    this.vdpRegs[6] = 0x07;
    this.vdpRegs[7] = ((this.fgColor & 0x0f) << 4) | (this.bdColor & 0x0f);
    this.vdpRegs[8] = 0x08; // VR=1 (64Kx4 DRAM), SPD=0 (sprites enabled)
    this.vdpRegs[9] = 0x00; // 192 lines
    this.vdpPaletteLatch = false;
    this.vdpPaletteFirstByte = 0;
    this.vdpCmdBorderDetect = false;
    this.vdpCmdBorderX = 0;
    this.vdpCmdTransfer = null;
    this.printNameTableBase = 0x1800;
    this.resetPalette();
    this.vram.fill(0);
    this.vramPage2WriteCount = 0;
    this.vramPage2ZeroCount = 0;
    this.vramPage2LastZeroSource = 'none';
    this.vramPage2ZeroContext = 'vpoke';
    this.initVram();
    this.initSprites();
    this.graphicTextOverlays = [];
    this.vectorLineOverlays = [];
    this.cls();
    this.printLine('MSX BASIC version 4.1 (1.0-4.1)');
    this.printLine('レトロBASIC道場 エミュレータ');
    this.printLine('28815 Bytes free');
    this.printLine('Ok');
    this.render();
  }

  /**
   * Enables or disables MSX2 Kanji-BASIC bitmap text mode (CALL KANJI / CALL KANJI0..3 / CALL ANK).
   * When active on SCREEN 5..12, PRINT/LOCATE render 16x16 Kanji and 8x16 ANK directly into
   * the active graphics VRAM page (32 cols in SCREEN 5/8, 64 cols in SCREEN 6/7; 13 rows of 16px).
   */
  public setKanjiMode(mode: number | null): void {
    if (mode === null) {
      this.kanjiMode = null;
      this.crtcnt = ROWS;
      if (this.screenMode === 1) {
        this.textCols = this.linl32;
        this.marginX = Math.floor((COLS - this.textCols) / 2);
      } else if (this.screenMode === 0) {
        this.textCols = this.linl40;
        const stride = this.textCols > 40 ? 80 : 40;
        this.marginX = Math.floor((stride - this.textCols) / 2);
      } else {
        this.textCols = COLS;
        this.marginX = 0;
      }
      this.cursorX = Math.max(0, Math.min(this.textCols - 1, this.cursorX));
      this.cursorY = Math.max(0, Math.min(this.crtcnt - 1, this.cursorY));
      return;
    }

    const clamped = Math.max(0, Math.min(3, Math.floor(mode)));
    this.kanjiMode = clamped;
    if (this.screenMode < 5) {
      this.setScreen(5);
    }
    this.textCols = Math.max(1, Math.floor(this.gfxWidth / 8));
    this.crtcnt = Math.max(1, Math.floor(this.gfxHeight / 16));
    this.marginX = 0;
    this.initTextGrid();
    this.cursorX = Math.max(0, Math.min(this.textCols - 1, this.cursorX));
    this.cursorY = Math.max(0, Math.min(this.crtcnt - 1, this.cursorY));
  }

  public isKanjiBitmapTextActive(): boolean {
    return this.kanjiMode !== null && this.screenMode >= 5;
  }

  public setScreen(mode: number, spriteSize?: number): void {
    const m = Math.max(0, Math.min(12, Math.floor(mode)));
    this.screenMode = m;
    if (m < 5) {
      this.kanjiMode = null;
    }
    this.crtcnt = ROWS;
    if (spriteSize !== undefined && Number.isFinite(spriteSize)) {
      this.spriteSize = Math.max(0, Math.min(3, Math.floor(spriteSize)));
    }
    if (m === 6 || m === 7) {
      this.gfxWidth = 512;
      this.gfxHeight = 212;
    } else if (m === 5 || m === 8 || m >= 10) {
      this.gfxWidth = 256;
      this.gfxHeight = 212;
    } else {
      this.gfxWidth = MSX_WIDTH;
      this.gfxHeight = MSX_HEIGHT;
    }
    this.displayPage = 0;
    this.activePage = 0;
    this.lastGfxX = Math.floor(this.gfxWidth / 2);
    this.lastGfxY = Math.floor(this.gfxHeight / 2);
    this.logOp = 'PSET';
    this.drawScale = 4;
    this.drawAngle = 0;
    this.drawColor = this.fgColor;
    if (m >= 5 && this.kanjiMode !== null) {
      this.textCols = Math.max(1, Math.floor(this.gfxWidth / 8));
      this.crtcnt = Math.max(1, Math.floor(this.gfxHeight / 16));
      this.marginX = 0;
    } else if (m === 1) {
      // Real MSX SCREEN 1 defaults to WIDTH 29 (LINL32 = 29), centered in 32 cols -> marginX = 1 (8px)
      this.textCols = this.linl32;
      this.marginX = Math.floor((COLS - this.textCols) / 2);
    } else if (m === 0) {
      this.textCols = this.linl40;
      const stride = this.textCols > 40 ? 80 : 40;
      this.marginX = Math.floor((stride - this.textCols) / 2);
    } else {
      this.textCols = COLS;
      this.marginX = 0;
    }
    this.escState = 0;
    this.escYRow = 0;
    this.grphPending = false;
    this.vdpRegs.fill(0);
    // Authentic V9938/V9958 mode bits: R#0 (M5=0x08, M4=0x04, M3=0x02), R#1 (M1=0x10, M2=0x08)
    this.vdpRegs[0] =
      m === 2 ? 0x02 : m === 4 ? 0x04 : m === 5 ? 0x06 : m === 6 ? 0x08 : m === 7 ? 0x0a : m >= 8 ? 0x0e : 0x00;
    this.vdpRegs[1] = (m === 0 ? 0xf0 : m === 3 ? 0xe8 : 0xe0) | (this.spriteSize & 0x03);
    const modeBase = m * 5;
    const pntAddr = this.baseAddrs[modeBase] ?? (m === 0 ? 0x0000 : m === 3 ? 0x0800 : 0x1800);
    const ctAddr = this.baseAddrs[modeBase + 1] ?? (m === 1 || m === 2 || m === 4 ? 0x2000 : 0x0000);
    const pgtAddr = this.baseAddrs[modeBase + 2] ?? (m === 0 ? 0x0800 : 0x0000);
    const satAddr =
      this.baseAddrs[modeBase + 3] ??
      (m === 4 ? 0x1e00 : m === 5 || m === 6 ? 0x7600 : m >= 7 ? 0xfa00 : 0x1b00);
    const sptAddr =
      this.baseAddrs[modeBase + 4] ??
      (m === 5 || m === 6 ? 0x7800 : m >= 7 ? 0xf000 : 0x3800);

    this.vdpRegs[2] = m >= 5 ? 0x1f : (pntAddr >> 10) & 0x7f;
    this.vdpRegs[3] =
      m === 2 || m === 4
        ? ((ctAddr >> 6) & 0x80) | 0x7f
        : m === 1
          ? (ctAddr >> 6) & 0xff
          : m === 0
            ? (ctAddr >> 6) & 0xff
            : 0x00;
    this.vdpRegs[4] =
      m >= 5
        ? 0x00
        : m === 2 || m === 4
          ? ((pgtAddr >> 11) & 0x3c) | 0x03
          : (pgtAddr >> 11) & 0x3f;
    this.vdpRegs[5] =
      m === 0
        ? 0x36
        : m >= 4
          ? ((satAddr >> 7) & 0xf8) | 0x07
          : (satAddr >> 7) & 0x7f;
    this.vdpRegs[6] = m === 0 ? 0x07 : (sptAddr >> 11) & 0x3f;
    this.vdpRegs[7] = ((this.fgColor & 0x0f) << 4) | (this.bdColor & 0x0f);
    this.vdpRegs[8] = 0x08; // VR=1, SPD=0
    this.vdpRegs[9] = m >= 5 ? 0x80 : 0x00; // LN=1 (212 lines) in MSX2 bitmap modes
    this.vdpRegs[10] = m === 1 || m === 2 || m === 4 ? (ctAddr >> 14) & 0x07 : 0x00;
    this.vdpRegs[11] = m === 0 ? 0x00 : (satAddr >> 15) & 0x03; // SAT A16..A15 (&HFA00 in SCREEN 7..12)
    this.vdpRegs[25] = m === 12 ? 0x08 : m === 10 || m === 11 ? 0x18 : 0x00; // V9958 YJK/YAE
    this.vdpPaletteLatch = false;
    this.vdpPaletteFirstByte = 0;
    this.vdpCmdBorderDetect = false;
    this.vdpCmdBorderX = 0;
    this.vdpCmdTransfer = null;
    this.printNameTableBase = m <= 4 ? pntAddr & 0x1ffff : 0x1800;
    if (m === 0) {
      this.baseAddrs[1] = 0x0000;
      this.baseAddrs[2] = 0x0800;
    }
    this.initVram();
    this.initSprites();
    this.graphicTextOverlays = [];
    this.vectorLineOverlays = [];
    this.rasterSplitsForRender = [];
    for (const page of this.gfxPages) page.fill(-1);
    if (m >= 5) {
      this.syncGfxPagesFromVram();
    }
    this.cls();
    if (m === 5 || m === 6 || m === 7 || m === 10 || m === 11) {
      // Mirror current 16-color palette into active page VRAM palette table (&H7680 / &HFA80)
      for (let i = 0; i < 16; i++) {
        const [r, g, b] = this.paletteRgb[i];
        this.writePaletteEntryToVram(
          i,
          Math.round((r * 7) / 255),
          Math.round((g * 7) / 255),
          Math.round((b * 7) / 255)
        );
      }
    }
    this.render();
  }

  /**
   * MSX BIOS SETTXT (&H0078), SETT32 (&H007B), SETGRP (&H007E), SETMLT (&H0081):
   * Switches VDP registers to SCREEN 0..3 WITHOUT clearing VRAM, sprites, or color registers.
   * Many MSX1 machine-code programs load tile patterns, color tables, and sprites into VRAM
   * before calling SETGRP (&H007E) to activate SCREEN 2.
   */
  public setScreenVdpMode(mode: number, spriteSize?: number): void {
    const m = Math.max(0, Math.min(3, Math.floor(mode)));
    // Preserve SCREEN 1.5 BASIC convention when BIOS SETGRP (&H007E) is called from SCREEN 1:
    // keep screenMode=1 so PRINT/LOCATE/CLS operate on the 32x24 Name Table (&H1800) without
    // wiping custom 3-bank font patterns (&H0000..&H17FF) or color tables (&H2000..&H37FF).
    const keepScreen15 = this.screenMode === 1 && m === 2;
    if (!keepScreen15) {
      this.screenMode = m;
    }
    if (spriteSize !== undefined && Number.isFinite(spriteSize)) {
      this.spriteSize = Math.max(0, Math.min(3, Math.floor(spriteSize)));
    }
    this.gfxWidth = MSX_WIDTH;
    this.gfxHeight = MSX_HEIGHT;
    this.displayPage = 0;
    this.activePage = 0;
    const modeBase = m * 5;
    const pntAddr = this.baseAddrs[modeBase] ?? (m === 0 ? 0x0000 : m === 3 ? 0x0800 : 0x1800);
    const ctAddr = this.baseAddrs[modeBase + 1] ?? (m === 1 || m === 2 ? 0x2000 : 0x0000);
    const pgtAddr = this.baseAddrs[modeBase + 2] ?? (m === 0 ? 0x0800 : 0x0000);
    const satAddr = this.baseAddrs[modeBase + 3] ?? 0x1b00;
    const sptAddr = this.baseAddrs[modeBase + 4] ?? 0x3800;
    this.vdpRegs[0] = m === 2 ? 0x02 : 0x00;
    this.vdpRegs[1] = (m === 0 ? 0xf0 : m === 3 ? 0xe8 : 0xe0) | (this.spriteSize & 0x03);
    this.vdpRegs[2] = (pntAddr >> 10) & 0x7f;
    if (m === 1) {
      this.vdpRegs[3] = (ctAddr >> 6) & 0xff;
    } else if (m === 2) {
      this.vdpRegs[3] = ((ctAddr >> 6) & 0x80) | 0x7f;
    }
    this.vdpRegs[4] =
      m === 0
        ? this.textCols > 40
          ? 0x02
          : (pgtAddr >> 11) & 0x3f
        : m === 2
          ? ((pgtAddr >> 11) & 0x3c) | 0x03
          : (pgtAddr >> 11) & 0x3f;
    this.vdpRegs[5] = m === 0 ? 0x36 : (satAddr >> 7) & 0x7f;
    this.vdpRegs[6] = m === 0 ? 0x07 : (sptAddr >> 11) & 0x3f;
    this.vdpRegs[10] = m === 1 || m === 2 ? (ctAddr >> 14) & 0x07 : 0x00;
    this.vdpRegs[11] = m === 0 ? 0x00 : (satAddr >> 15) & 0x03;
    this.vdpRegs[14] = 0x00;
    this.vdpLatch = false;
    this.vdpPaletteLatch = false;
    this.vdpPaletteFirstByte = 0;
    this.vramBank12PatWritten = false;
    this.vramBank12ColWritten = false;
    if (m === 2) {
      this.vramExtendedColor = true;
      this.vramCustomized = true;
    } else if (m === 3) {
      this.vramExtendedColor = false;
      this.vramCustomized = true;
    } else {
      this.vramExtendedColor = false;
    }
    this.syncSpritePlanesFromVram();
    this.render();
  }

  public getVramAddressMask(): number {
    // MSX2 (V9938/V9958) always provides 128KB VRAM (0x00000..0x1FFFF) across all screen modes
    return 0x1ffff;
  }

  public getActiveVramPageBase(): number {
    if (this.screenMode === 5 || this.screenMode === 6) {
      return (this.activePage & 0x03) * 0x8000;
    }
    if (this.screenMode >= 7) {
      return (this.activePage & 0x01) * 0x10000;
    }
    return 0;
  }

  private getNameTableStride(): number {
    if (this.screenMode === 0) {
      return this.textCols > 40 ? 80 : 40;
    }
    return COLS;
  }

  private getNameTableSize(): number {
    return this.getNameTableStride() * ROWS;
  }

  private getActivePrintNameTableBase(): number {
    if (this.screenMode === 0 || this.screenMode === 1) {
      return this.printNameTableBase;
    }
    return 0x1800;
  }

  public getDisplayNameTableBase(): number {
    if (this.screenMode === 0 && this.textCols > 40) {
      return ((this.vdpRegs[2] & 0x7c) * 0x400) & 0x1ffff;
    }
    return ((this.vdpRegs[2] & 0x7f) * 0x400) & 0x1ffff;
  }

  public getPrintNameTableBase(): number {
    return this.printNameTableBase;
  }

  public setPrintNameTableBase(addr: number): void {
    this.printNameTableBase = Math.floor(addr) & 0x3fff;
  }

  public setPage(disp?: number, active?: number, deferRender = false): void {
    if (disp !== undefined && Number.isFinite(disp)) {
      this.displayPage = Math.max(0, Math.min(3, Math.floor(disp)));
      if (this.screenMode >= 5) {
        this.vdpRegs[2] = ((this.displayPage & this.getVdpPageMask()) << 5) | 0x1f;
      }
    }
    if (active !== undefined && Number.isFinite(active)) {
      this.activePage = Math.max(0, Math.min(3, Math.floor(active)));
    }
    if (!deferRender) {
      this.render();
    }
  }

  public setAdjust(x: number, y: number): void {
    this.adjustX = Math.max(-7, Math.min(8, Math.floor(x)));
    this.adjustY = Math.max(-7, Math.min(8, Math.floor(y)));
    this.vdpRegs[18] = ((this.adjustY & 0x0f) << 4) | (this.adjustX & 0x0f);
  }

  /**
   * MSX2 BASIC VDP(n) function mapping:
   *   n < 0   -> Status registers S#0..S#9 (VDP(-1)..VDP(-10))
   *   0..7    -> VDP control registers R#0..R#7
   *   8       -> Status register S#0 (MSX1 compatibility)
   *   9..47   -> VDP control registers R#8..R#46 (i.e. VDP(9)=R#8, VDP(10)=R#9, VDP(24)=R#23)
   */
  public getBasicVdp(reg: number): number {
    const r = Math.floor(reg);
    if (r < 0) return this.getVdp(r);
    if (r === 8) return this.getVdp(-1);
    if (r >= 9) return this.getVdp(r - 1);
    return this.getVdp(r);
  }

  public setBasicVdp(reg: number, val: number): void {
    const r = Math.floor(reg);
    if (r === 8 || r < 0) return;
    if (r >= 9) {
      this.setVdp(r - 1, val);
    } else {
      this.setVdp(r, val);
    }
  }

  public getVdp(reg: number): number {
    const r = Math.floor(reg);
    if (r < 0) {
      // Status registers S#0..S#9 via VDP(-1)..VDP(-10)
      const sReg = -r - 1;
      if (sReg === 0) {
        const vb = this.vblankFlag ? 0x80 : 0x00;
        this.vblankFlag = false;
        const hit = this.spriteCollisionLatched || this.checkSpriteCollision();
        this.spriteCollisionLatched = false;
        return vb | (hit ? 0x20 : 0x00);
      }
      if (sReg === 1) {
        // S#1: V9958 ID (bits 5..1 = 00010 -> 0x04), Bit 0 = FH (horizontal interrupt, cleared on read)
        const fh = this.s1FhPending ? 0x01 : 0x00;
        this.s1FhPending = false;
        return 0x04 | fh;
      }
      if (sReg === 2) {
        const vr = this.s2VrPending ? 0x40 : 0x00;
        this.s2VrPending = false;
        this.s2HrReadCount++;
        if ((this.s2HrReadCount & 3) === 0) {
          this.s2HrToggle = !this.s2HrToggle;
        }
        const hr = this.s2HrToggle ? 0x20 : 0x00;
        const xferFlags = this.vdpCmdTransfer ? 0x81 : 0x00; // TR (bit 7) | CE (bit 0)
        return xferFlags | vr | hr | (this.vdpCmdBorderDetect ? 0x10 : 0x00);
      }
      if (sReg === 3) {
        return (this.spriteCollisionX + 12) & 0xff;
      }
      if (sReg === 4) {
        return (((this.spriteCollisionX + 12) >> 8) & 0x01) | 0xfe;
      }
      if (sReg === 5) {
        return (this.spriteCollisionY + 8) & 0xff;
      }
      if (sReg === 6) {
        return (((this.spriteCollisionY + 8) >> 8) & 0x03) | 0xfc;
      }
      if (sReg === 7) {
        const clr = this.vdpRegs[44] & 0xff;
        if (this.vdpCmdTransfer?.kind === 'LMCM') {
          this.stepVdpCmdLmcmRead();
        }
        return clr;
      }
      if (sReg === 8) {
        return this.vdpCmdBorderX & 0xff;
      }
      if (sReg === 9) {
        return ((this.vdpCmdBorderX >> 8) & 0x01) | 0xfe;
      }
      return 0;
    }
    if (r >= 0 && r < this.vdpRegs.length) {
      return this.vdpRegs[r];
    }
    return 0;
  }

  private vblankFlag = true;
  private s1FhPending = false;
  private rasterFhFired = false;
  private s2VrPending = true;
  private s2HrToggle = false;
  private s2HrReadCount = 0;

  public signalVBlank(setVBlankFlag = true): void {
    if (setVBlankFlag) {
      this.vblankFlag = true;
      this.s1FhPending = true;
    } else {
      this.s1FhPending = false;
    }
    this.s2VrPending = true;
    this.s2HrReadCount = 0;
  }

  public setVdpInterruptFlags(vblank: boolean, hblank: boolean): void {
    this.vblankFlag = vblank;
    this.s1FhPending = hblank;
  }

  public rearmS2Vr(): void {
    this.s2VrPending = true;
  }

  private captureRasterState(y: number): RasterSplitState {
    return {
      y,
      screenMode: this.screenMode,
      r0: this.vdpRegs[0],
      r1: this.vdpRegs[1],
      r2: this.vdpRegs[2],
      r3: this.vdpRegs[3],
      r4: this.vdpRegs[4],
      r7: this.vdpRegs[7],
      r8: this.vdpRegs[8],
      r10: this.vdpRegs[10],
      vramExtendedColor: this.vramExtendedColor,
    };
  }

  private recordRasterSplit(y: number): void {
    if (!this.rasterFrameActive || y >= MSX_HEIGHT) return;
    const clampedY = Math.max(0, Math.min(MSX_HEIGHT - 1, y));
    const snap = this.captureRasterState(clampedY);
    const len = this.rasterSplits.length;
    if (len > 0 && this.rasterSplits[len - 1].y === clampedY) {
      this.rasterSplits[len - 1] = snap;
    } else {
      this.rasterSplits.push(snap);
    }
  }

  public beginRasterFrame(): void {
    this.rasterFrameActive = true;
    this.rasterScanline = 0;
    this.rasterCollisionY = this.findFirstSpriteCollisionY();
    this.rasterCollisionDirty = false;
    this.rasterCollisionFired = false;
    this.rasterVBlankFired = false;
    this.rasterFhFired = false;
    this.spriteCollisionLatched = false;
    this.rasterSplits = [this.captureRasterState(0)];
  }

  public updateRasterScanline(scanline: number): void {
    if (!this.rasterFrameActive) return;
    const y = Math.max(this.rasterScanline, Math.min(261, Math.floor(scanline)));
    this.rasterScanline = y;
    if (!this.rasterCollisionFired) {
      if (this.rasterCollisionDirty) {
        this.rasterCollisionY = this.findFirstSpriteCollisionY();
        this.rasterCollisionDirty = false;
      }
      if (
        this.rasterCollisionY >= 0 &&
        y >= this.rasterCollisionY &&
        (this.vdpRegs[1] & 0x40) !== 0 &&
        (this.vdpRegs[8] & 0x02) === 0
      ) {
        this.spriteCollisionLatched = true;
        this.rasterCollisionFired = true;
      }
    }
    if (!this.rasterFhFired) {
      // V9938/V9958 S#1 bit 0 (FH) latches when raster reaches (R#19 - R#23) regardless of IE1 (R#0 bit 4)
      const targetLine = (this.vdpRegs[19] - this.vdpRegs[23]) & 0xff;
      if (y >= Math.min(255, targetLine)) {
        this.s1FhPending = true;
        this.rasterFhFired = true;
      }
    }
    if (!this.rasterVBlankFired && y >= MSX_HEIGHT) {
      this.vblankFlag = true;
      this.rasterVBlankFired = true;
    }
  }

  public endRasterFrame(): void {
    if (!this.rasterFrameActive) return;
    this.rasterFrameActive = false;
    if (this.rasterSplits.length > 1) {
      // Verify at least two bands actually differ in mode/table/color/blank state and all are tile/multicolor modes
      const first = this.rasterSplits[0];
      let hasDiff = false;
      let allSupported = true;
      let anyVisible = false;
      for (const b of this.rasterSplits) {
        if ((b.r1 & 0x40) !== 0) anyVisible = true;
        if (b.screenMode !== 1 && b.screenMode !== 2 && b.screenMode !== 3 && b.screenMode !== 4) {
          allSupported = false;
          break;
        }
        if (
          b.screenMode !== first.screenMode ||
          b.r0 !== first.r0 ||
          b.r1 !== first.r1 ||
          b.r2 !== first.r2 ||
          b.r3 !== first.r3 ||
          b.r4 !== first.r4 ||
          b.r7 !== first.r7 ||
          b.r8 !== first.r8 ||
          b.r10 !== first.r10 ||
          b.vramExtendedColor !== first.vramExtendedColor
        ) {
          hasDiff = true;
        }
      }
      this.rasterSplitsForRender = hasDiff && allSupported && anyVisible ? this.rasterSplits.slice() : [];
    } else {
      this.rasterSplitsForRender = [];
    }
  }

  public clearSprites(): void {
    const is16 = this.spriteSize >= 2;
    const satBase = this.getSpriteAttrBase();
    const offscreenY = this.getSpriteEndSentinelY() + 1;
    const defaultColor = this.fgColor & 0x0f;
    for (let i = 0; i < 32; i++) {
      const pat = is16 ? (i * 4) & 0xff : i;
      this.spritePlanes[i] = {
        x: 0,
        y: offscreenY,
        color: defaultColor,
        pattern: is16 ? i : i,
        ec: false,
        colorSet: false,
      };
      const base = satBase + i * 4;
      this.vram[base] = offscreenY;
      this.vram[base + 1] = 0;
      this.vram[base + 2] = pat;
      this.vram[base + 3] = defaultColor;
    }
    this.hasActiveSprites = false;
  }

  private syncSpritePlanesFromVram(): void {
    const satBase = this.getSpriteAttrBase();
    const is16 = this.spriteSize >= 2;
    const sentinelY = this.getSpriteEndSentinelY();
    let anyActive = false;
    for (let i = 0; i < 32; i++) {
      const base = (satBase + i * 4) & 0x1ffff;
      const y = this.vram[base];
      const x = this.vram[(base + 1) & 0x1ffff];
      const rawPat = this.vram[(base + 2) & 0x1ffff];
      const colByte = this.vram[(base + 3) & 0x1ffff];
      const sp = this.spritePlanes[i];
      if (sp) {
        sp.y = y;
        sp.x = x;
        sp.pattern = is16 ? rawPat >> 2 : rawPat;
        if (this.screenMode < 4) {
          sp.color = colByte & 0x0f;
          sp.ec = (colByte & 0x80) !== 0;
          sp.colorSet = true;
        }
      }
      if (y !== sentinelY && i === 0) {
        anyActive = true;
      } else if (y !== sentinelY && !anyActive) {
        // Keep checking until sentinel; plane 0 being sentinel hides all sprites
      }
    }
    if (this.spritePlanes[0]?.y !== sentinelY) {
      anyActive = true;
    }
    if (anyActive) {
      this.hasActiveSprites = true;
    }
  }

  private syncGfxPagesFromVram(): void {
    if (this.screenMode === 5) {
      for (let pageIdx = 0; pageIdx < 4; pageIdx++) {
        const page = this.gfxPages[pageIdx];
        const baseAddr = pageIdx * 0x8000;
        for (let off = 0; off < 0x8000; off++) {
          const v = this.vram[baseAddr + off];
          const y = off >> 7;
          const x0 = (off & 0x7f) << 1;
          const idx = y * this.gfxWidth + x0;
          page[idx] = (v >> 4) & 0x0f;
          page[idx + 1] = v & 0x0f;
        }
      }
    } else if (this.screenMode === 6) {
      for (let pageIdx = 0; pageIdx < 4; pageIdx++) {
        const page = this.gfxPages[pageIdx];
        const baseAddr = pageIdx * 0x8000;
        for (let off = 0; off < 0x8000; off++) {
          const v = this.vram[baseAddr + off];
          const y = off >> 7;
          const x0 = (off & 0x7f) << 2;
          const idx = y * this.gfxWidth + x0;
          page[idx] = (v >> 6) & 0x03;
          page[idx + 1] = (v >> 4) & 0x03;
          page[idx + 2] = (v >> 2) & 0x03;
          page[idx + 3] = v & 0x03;
        }
      }
    } else if (this.screenMode === 7) {
      for (let pageIdx = 0; pageIdx < 2; pageIdx++) {
        const page = this.gfxPages[pageIdx];
        const baseAddr = pageIdx * 0x10000;
        for (let off = 0; off < 0x10000; off++) {
          const v = this.vram[baseAddr + off];
          const y = off >> 8;
          const x0 = (off & 0xff) << 1;
          const idx = y * this.gfxWidth + x0;
          page[idx] = (v >> 4) & 0x0f;
          page[idx + 1] = v & 0x0f;
        }
      }
    } else if (this.screenMode >= 8) {
      for (let pageIdx = 0; pageIdx < 2; pageIdx++) {
        const page = this.gfxPages[pageIdx];
        const baseAddr = pageIdx * 0x10000;
        for (let off = 0; off < 0x10000; off++) {
          const y = off >> 8;
          const x = off & 0xff;
          page[y * this.gfxWidth + x] = this.vram[baseAddr + off];
        }
      }
    }
  }

  private applyVdpModeBits(deferRender = false): boolean {
    const m543 = this.vdpRegs[0] & 0x0e;
    const m12 = this.vdpRegs[1] & 0x18;
    let nextMode: number | null = null;
    if (m12 === 0x10 && (m543 === 0x00 || m543 === 0x04)) {
      nextMode = 0;
    } else if (m12 === 0x08 && m543 === 0x00) {
      nextMode = 3;
    } else if (m12 === 0x00) {
      if (m543 === 0x00) nextMode = 1;
      else if (m543 === 0x02) nextMode = 2;
      else if (m543 === 0x04) nextMode = 4;
      else if (m543 === 0x06) nextMode = 5;
      else if (m543 === 0x08) nextMode = 6;
      else if (m543 === 0x0a) nextMode = 7;
      else if (m543 === 0x0e) nextMode = this.screenMode >= 8 ? this.screenMode : 8;
    }
    if (nextMode === null) return false;

    // Preserve SCREEN 1.5 BASIC convention: SCREEN 1 + VDP(0)=VDP(0) OR 2 keeps screenMode=1
    // for PRINT while rendering with Graphic 2 extended 3-bank color/pattern tables.
    if (this.screenMode === 1 && nextMode === 2) {
      this.vramExtendedColor = true;
      this.vramCustomized = true;
      if (!deferRender) this.render();
      return true;
    }

    if (nextMode === this.screenMode) {
      if (
        this.screenMode === 1 &&
        this.vramExtendedColor &&
        !(this.vramBank12PatWritten && this.vramBank12ColWritten)
      ) {
        this.vramExtendedColor = false;
        if (!deferRender) this.render();
        return true;
      }
      return false;
    }

    const prevMode = this.screenMode;
    this.screenMode = nextMode;
    this.vramBank12PatWritten = false;
    this.vramBank12ColWritten = false;
    if (nextMode === 6 || nextMode === 7) {
      this.gfxWidth = 512;
      this.gfxHeight = (this.vdpRegs[9] & 0x80) !== 0 ? 212 : 192;
    } else if (nextMode >= 5) {
      this.gfxWidth = 256;
      this.gfxHeight = (this.vdpRegs[9] & 0x80) !== 0 ? 212 : 192;
    } else {
      this.gfxWidth = MSX_WIDTH;
      this.gfxHeight = MSX_HEIGHT;
    }

    if (nextMode === 1 || nextMode === 2 || nextMode === 3 || nextMode === 4) {
      this.vramExtendedColor = nextMode === 2 || nextMode === 4;
      this.vramCustomized = true;
      this.syncSpritePlanesFromVram();
    } else if (nextMode >= 5) {
      this.vramExtendedColor = false;
      this.displayPage = (this.vdpRegs[2] >> 5) & this.getVdpPageMask();
      if (prevMode < 5 || prevMode !== nextMode) {
        this.syncGfxPagesFromVram();
      }
      this.syncSpritePlanesFromVram();
    } else {
      this.vramExtendedColor = false;
    }

    if (!deferRender) this.render();
    return true;
  }

  public setVdp(reg: number, val: number, deferRender = false): void {
    const r = Math.floor(reg);
    const v = Math.floor(val) & 0xff;
    if (r >= 0 && r < this.vdpRegs.length) {
      const prevVal = this.vdpRegs[r];
      this.vdpRegs[r] = v;
      if (r === 0) {
        if ((prevVal & 0x06) !== 0 && (v & 0x06) === 0) {
          this.vramBank12PatWritten = false;
          this.vramBank12ColWritten = false;
        }
        if (!this.applyVdpModeBits(deferRender) && this.screenMode === 1) {
          this.vramExtendedColor =
            (v & 0x06) !== 0 || (this.vramBank12PatWritten && this.vramBank12ColWritten);
          if (this.vramExtendedColor) {
            this.vramCustomized = true;
          }
          if (!deferRender) this.render();
        }
        if (this.rasterFrameActive) this.recordRasterSplit(this.rasterScanline);
      } else if (r === 1) {
        this.spriteSize = v & 0x03;
        const modeChanged = this.applyVdpModeBits(deferRender);
        const is16 = this.spriteSize >= 2;
        const satBase = this.getSpriteAttrBase();
        for (let i = 0; i < 32; i++) {
          const rawPat = this.vram[(satBase + i * 4 + 2) & 0x1ffff];
          this.spritePlanes[i].pattern = is16 ? rawPat >> 2 : rawPat;
        }
        if (this.rasterFrameActive) {
          this.rasterCollisionDirty = true;
          this.recordRasterSplit(this.rasterScanline);
        }
        const blankChanged = ((prevVal ^ v) & 0x40) !== 0;
        if (!modeChanged && !deferRender && (this.hasActiveSprites || blankChanged)) {
          this.render();
        }
      } else if (r === 2) {
        if (this.screenMode >= 5) {
          // V9938/V9958 bitmap mode display page switch:
          // SCREEN 5/6: R#2 bits 6..5 select Page 0..3 (0x1F=Page0, 0x3F=Page1, 0x5F=Page2, 0x7F=Page3)
          // SCREEN 7/8/10-12: R#2 bit 5 selects Page 0..1 (0x1F=Page0, 0x3F=Page1)
          const nextPage = (v >> 5) & this.getVdpPageMask();
          this.displayPage = nextPage;
          if (!deferRender) this.render();
        } else if (this.screenMode === 1 || this.screenMode === 2 || this.screenMode === 3 || this.screenMode === 4) {
          this.vramCustomized = true;
          if (!deferRender) this.render();
        }
        if (this.rasterFrameActive) this.recordRasterSplit(this.rasterScanline);
      } else if (r === 3 || r === 4 || r === 10) {
        if (this.screenMode === 1 || this.screenMode === 2 || this.screenMode === 3 || this.screenMode === 4) {
          this.vramCustomized = true;
          if (!deferRender) this.render();
        }
        if (this.rasterFrameActive) this.recordRasterSplit(this.rasterScanline);
      } else if (r === 5 || r === 11) {
        this.syncSpritePlanesFromVram();
        if (this.rasterFrameActive) this.rasterCollisionDirty = true;
        if (!deferRender) this.render();
      } else if (r === 6) {
        if (this.rasterFrameActive) this.rasterCollisionDirty = true;
        if (!deferRender && this.hasActiveSprites) {
          this.render();
        }
      } else if (r === 7) {
        this.bdColor = v & 0x0f;
        this.bgColor = v & 0x0f;
        if (this.screenMode === 0) {
          this.fgColor = (v >> 4) & 0x0f;
        }
        this.syncBorderColor();
        if (this.rasterFrameActive) this.recordRasterSplit(this.rasterScanline);
        if (!deferRender) this.render();
      } else if (r === 8) {
        // R#8 (BASIC VDP(9)): Bit 5 = TP (color 0 opaque), Bit 1 = SPD (sprites disabled)
        if (this.rasterFrameActive) {
          this.rasterCollisionDirty = true;
          this.recordRasterSplit(this.rasterScanline);
        }
        if (!deferRender) this.render();
      } else if (r === 9) {
        // R#9 (BASIC VDP(10)): Bit 7 = LN (1=212 lines, 0=192 lines), Bit 3 = IL, Bit 2 = EO
        if (this.screenMode >= 5) {
          this.gfxHeight = (v & 0x80) !== 0 ? 212 : 192;
        }
        if (!deferRender) this.render();
      } else if (r === 14) {
        // R#14: High 3 bits (A16..A14) of 17-bit V9938/V9958 VRAM access address
        const highBits = (v & 0x07) << 14;
        this.vdpAddr = (highBits | (this.vdpAddr & 0x3fff)) & this.getVramAddressMask();
      } else if (r === 16) {
        this.vdpRegs[16] = v & 0x0f;
        this.vdpPaletteLatch = false;
      } else if (r === 19) {
        // R#19: Line interrupt scanline; writing a new target line re-arms S#1 FH for that line
        this.rasterFhFired = false;
      } else if (r === 23) {
        // R#23 (BASIC VDP(24)): Vertical display scroll offset
        if (!deferRender) this.render();
      } else if (r === 25 || r === 26 || r === 27) {
        // V9958 R#25 (BASIC VDP(26)): Bit 4 = YAE, Bit 3 = YJK, Bit 1 = MSK, Bit 0 = SP2
        // V9958 R#26/R#27 (BASIC VDP(27)/VDP(28)): Horizontal scroll registers
        if (!deferRender) this.render();
      } else if (r === 44) {
        if (this.vdpCmdTransfer && (this.vdpCmdTransfer.kind === 'HMMC' || this.vdpCmdTransfer.kind === 'LMMC')) {
          this.stepVdpCmdCpuWrite(v);
          if (!deferRender && !this.vdpCmdTransfer) this.render();
        }
      } else if (r === 46) {
        this.executeVdpCommand();
        if (!deferRender) this.render();
      }
    }
  }

  public getBase(n: number): number {
    const idx = Math.floor(n);
    if (idx >= 0 && idx < this.baseAddrs.length) {
      return this.baseAddrs[idx];
    }
    return 0;
  }

  public setBase(n: number, addr: number): void {
    const idx = Math.floor(n);
    if (idx >= 0 && idx < this.baseAddrs.length) {
      this.baseAddrs[idx] = Math.floor(addr) & 0x1ffff;
    }
  }

  public setWidth(width: number): void {
    const maxCols = this.screenMode === 0 ? 80 : COLS;
    const w = Math.max(1, Math.min(maxCols, Math.floor(width)));
    const nextWide80 = this.screenMode === 0 && w > 40;
    this.textCols = w;
    this.lastPrintWrapped = false;
    if (this.screenMode === 0) {
      this.linl40 = w;
      const stride = nextWide80 ? 80 : 40;
      this.marginX = Math.floor((stride - w) / 2);
      this.vdpRegs[4] = nextWide80 ? 0x02 : 0x01;
      this.baseAddrs[1] = nextWide80 ? 0x0800 : 0x0000;
      this.baseAddrs[2] = nextWide80 ? 0x1000 : 0x0800;
      this.cls();
    } else if (this.screenMode === 1) {
      this.linl32 = w;
      this.marginX = Math.floor((COLS - w) / 2);
      this.cls();
    } else {
      this.marginX = w <= COLS ? Math.floor((COLS - w) / 2) : 0;
      this.cursorX = Math.max(0, Math.min(this.textCols - 1, this.cursorX));
    }
  }

  public setColor(fg?: number, bg?: number, bd?: number): void {
    if (fg !== undefined && Number.isFinite(fg)) {
      this.fgColor = this.normalizeColorCode(fg);
      this.drawColor = this.fgColor;
    }
    if (bg !== undefined && Number.isFinite(bg)) {
      this.bgColor = this.normalizeColorCode(bg);
    }
    if (bd !== undefined && Number.isFinite(bd)) {
      this.bdColor = this.normalizeColorCode(bd);
    }
    const r7Low = this.screenMode === 0 ? this.bgColor & 0x0f : this.bdColor & 0x0f;
    this.vdpRegs[7] = ((this.fgColor & 0x0f) << 4) | r7Low;
    const isExtendedGfx =
      this.vramExtendedColor || ((this.vdpRegs[0] & 0x06) !== 0 && (this.vdpRegs[1] & 0x18) === 0);
    if (this.screenMode === 1 && !isExtendedGfx) {
      // On MSX SCREEN 1, COLOR / CHGCLR updates the 32-byte color table (default &H2000-&H201F)
      const attr = ((this.fgColor & 0x0f) << 4) | (this.bgColor & 0x0f);
      const ctBase = ((this.vdpRegs[3] & 0xff) * 0x40) & 0x3fff;
      this.vram.fill(attr, ctBase, Math.min(0x4000, ctBase + 0x20));
    } else if (this.screenMode === 0 && !this.vramCustomized) {
      const defaultAttr = ((this.fgColor & 0x0f) << 4) | 0x00;
      this.vram.fill(defaultAttr, 0x2000, 0x3800);
    }
    // On MSX SCREEN 2 / 4 (Graphic 2 / 3), COLOR / CHGCLR (&H0062) only updates FORCLR/BAKCLR/BDRCLR
    // and VDP R#7; it never overwrites the VRAM Color Table (&H2000-&H37FF).
    this.syncBorderColor();
    this.render();
  }

  public cls(): void {
    if (this.screenMode >= 5) {
      this.gfxPages[this.activePage].fill(-1, 0, this.gfxHeight * this.gfxWidth);
    } else {
      this.gfxPages[this.activePage].fill(-1);
    }
    this.initTextGrid();
    this.clearGraphicTextOverlaysForPage(this.activePage);
    this.clearVectorLinesForPage(this.activePage);
    if (this.screenMode === 2 || this.screenMode === 4) {
      // MSX SCREEN 2 / 4 (GRPCLS): keep 3x(0..255) Name Table, clear Pattern Generator,
      // and reset Color Table (0x2000..0x37FF) to (fgColor << 4) | bgColor.
      for (let i = 0; i < 768; i++) {
        this.vram[0x1800 + i] = i & 0xff;
      }
      this.vram.fill(0, 0x0000, 0x1800);
      const defaultAttr = ((this.fgColor & 0x0f) << 4) | (this.bgColor & 0x0f);
      this.vram.fill(defaultAttr, 0x2000, 0x3800);
    } else if (this.screenMode >= 5) {
      // Clear only the visible bitmap scanlines (0..gfxHeight-1) on the active page,
      // preserving offscreen VRAM (&H6A00..&H7FFF in SCREEN 5/6, &HD400..&HFFFF in SCREEN 7..12)
      // where sprite data (SDAT), Sprite Color Table (&H7400), Sprite Attribute Table (&H7600),
      // Palette Table (&H7680), and Sprite Pattern Table (&H7800) reside.
      const pageBase = this.getActiveVramPageBase();
      const bytesPerLine = this.screenMode <= 6 ? 128 : 256;
      const clearLen = this.gfxHeight * bytesPerLine;
      if (pageBase >= 0x10000 && pageBase < 0x18000) {
        let clearedNz = 0;
        const end = Math.min(0x18000, pageBase + clearLen);
        for (let i = pageBase; i < end; i++) {
          if (this.vram[i] !== 0) clearedNz++;
        }
        if (clearedNz > 0) {
          this.vramPage2ZeroCount += clearedNz;
          this.vramPage2LastZeroSource = `CLS(ap=${this.activePage},nz=${clearedNz})`;
        }
      }
      const bg = this.bgColor & 0xff;
      const fillByte =
        this.screenMode === 5 || this.screenMode === 7
          ? ((bg & 0x0f) << 4) | (bg & 0x0f)
          : this.screenMode === 6
            ? ((bg & 0x03) << 6) | ((bg & 0x03) << 4) | ((bg & 0x03) << 2) | (bg & 0x03)
            : bg;
      this.vram.fill(fillByte, pageBase, pageBase + clearLen);
    } else {
      // Fill active VRAM name table with space (0x20) without wiping custom tiles/fonts
      const ntBase = this.getActivePrintNameTableBase();
      const ntSize = this.getNameTableSize();
      this.vram.fill(0x20, ntBase, Math.min(0x4000, ntBase + ntSize));
    }
    this.cursorX = 0;
    this.cursorY = 0;
    this.escState = 0;
    this.escYRow = 0;
    this.grphPending = false;
    this.lastPrintWrapped = false;
    this.outputHistory = [];
    this.syncBorderColor();
    this.render();
  }

  public locate(x: number, y: number): void {
    this.cursorX = Math.max(0, Math.min(this.textCols - 1, Math.floor(x)));
    this.cursorY = Math.max(0, Math.min(this.crtcnt - 1, Math.floor(y)));
    this.lastPrintWrapped = false;
  }

  private normalizeVramAddr(addr: number): number {
    const mask = this.getVramAddressMask();
    const n = Math.floor(addr);
    return (n < 0 ? n & 0xffff : n) & mask;
  }

  public vpeek(addr: number): number {
    const a = this.normalizeVramAddr(addr);
    return this.vram[a];
  }

  /**
   * Direct 128KB VRAM read regardless of current screenMode (used by MSX2 BIOS NRDVRM &H0174).
   */
  public vpeek128(addr: number): number {
    const n = Math.floor(addr);
    return this.vram[(n < 0 ? n & 0xffff : n) & 0x1ffff];
  }

  /**
   * Direct 128KB VRAM write regardless of current screenMode (used by MSX2 BIOS NWRVRM &H0177).
   */
  public vpoke128(addr: number, val: number): void {
    const n = Math.floor(addr);
    const a = (n < 0 ? n & 0xffff : n) & 0x1ffff;
    if (this.screenMode >= 5) {
      this.vpoke(a, val);
      return;
    }
    const v128 = Math.floor(val) & 0xff;
    const prev128 = this.vram[a];
    this.vram[a] = v128;
    if (a >= 0x10000 && a < 0x18000) {
      if (v128 !== 0) {
        this.vramPage2WriteCount++;
      } else if (prev128 !== 0) {
        this.vramPage2ZeroCount++;
        this.vramPage2LastZeroSource = this.vramPage2ZeroContext;
      }
    }
    this.vramCustomized = true;
  }

  public vpoke(addr: number, val: number): void {
    const a = this.normalizeVramAddr(addr);
    const v = Math.floor(val) & 0xff;
    const prev = this.vram[a];
    this.vram[a] = v;
    if (a >= 0x10000 && a < 0x18000) {
      if (v !== 0) {
        this.vramPage2WriteCount++;
      } else if (prev !== 0) {
        this.vramPage2ZeroCount++;
        this.vramPage2LastZeroSource = this.vramPage2ZeroContext;
      }
    }

    // MSX2/2+ bitmap modes (SCREEN 5..12): decode VRAM byte directly into gfxPages framebuffer,
    // and sync writes to the Mode 2 Sprite Attribute Table (&H7600..&H767F or &HFA00..&HFA7F).
    if (this.screenMode >= 5) {
      if (this.screenMode === 5) {
        // 256x256/page, 4bpp (2 pixels/byte), 128 bytes/line, 32KB/page, 4 pages
        const pageIdx = (a >> 15) & 0x03;
        const off = a & 0x7fff;
        const y = off >> 7;
        const x0 = (off & 0x7f) << 1;
        const page = this.gfxPages[pageIdx];
        const base = y * this.gfxWidth + x0;
        page[base] = (v >> 4) & 0x0f;
        page[base + 1] = v & 0x0f;
        if (this.graphicTextOverlays.length > 0) {
          this.invalidateGraphicTextOverlays(pageIdx, x0, y, 2, 1);
        }
      } else if (this.screenMode === 6) {
        // 512x256/page, 2bpp (4 pixels/byte), 128 bytes/line, 32KB/page, 4 pages
        const pageIdx = (a >> 15) & 0x03;
        const off = a & 0x7fff;
        const y = off >> 7;
        const x0 = (off & 0x7f) << 2;
        const page = this.gfxPages[pageIdx];
        const base = y * this.gfxWidth + x0;
        page[base] = (v >> 6) & 0x03;
        page[base + 1] = (v >> 4) & 0x03;
        page[base + 2] = (v >> 2) & 0x03;
        page[base + 3] = v & 0x03;
        if (this.graphicTextOverlays.length > 0) {
          this.invalidateGraphicTextOverlays(pageIdx, x0, y, 4, 1);
        }
      } else if (this.screenMode === 7) {
        // 512x256/page, 4bpp (2 pixels/byte), 256 bytes/line, 64KB/page, 2 pages
        const pageIdx = (a >> 16) & 0x01;
        const off = a & 0xffff;
        const y = off >> 8;
        const x0 = (off & 0xff) << 1;
        const page = this.gfxPages[pageIdx];
        const base = y * this.gfxWidth + x0;
        page[base] = (v >> 4) & 0x0f;
        page[base + 1] = v & 0x0f;
        if (this.graphicTextOverlays.length > 0) {
          this.invalidateGraphicTextOverlays(pageIdx, x0, y, 2, 1);
        }
      } else {
        // SCREEN 8 / 10 / 11 / 12: 256x256/page, 8bpp (1 pixel/byte), 256 bytes/line, 64KB/page, 2 pages
        const pageIdx = (a >> 16) & 0x01;
        const off = a & 0xffff;
        const y = off >> 8;
        const x = off & 0xff;
        this.gfxPages[pageIdx][y * this.gfxWidth + x] = v;
        if (this.graphicTextOverlays.length > 0) {
          this.invalidateGraphicTextOverlays(pageIdx, x, y, 1, 1);
        }
      }
      const satBase = this.getSpriteAttrBase();
      if (a >= satBase && a < satBase + 0x80) {
        const plane = (a - satBase) >> 2;
        const field = (a - satBase) & 3;
        const sp = this.spritePlanes[plane];
        if (sp) {
          if (field === 0) sp.y = v;
          else if (field === 1) sp.x = v;
          else if (field === 2) sp.pattern = this.spriteSize >= 2 ? v >> 2 : v;
          this.hasActiveSprites = true;
          if (this.rasterFrameActive) this.rasterCollisionDirty = true;
        }
      } else if (this.rasterFrameActive) {
        const sctBase = this.getSpriteColorBase();
        const sptBase = this.getSpritePatternBase();
        if (
          (a >= sctBase && a < sctBase + 0x200) ||
          (a >= sptBase && a < sptBase + 0x800)
        ) {
          this.rasterCollisionDirty = true;
        }
      }
      return;
    }

    const dispNtBase = this.getDisplayNameTableBase();
    const printNtBase = this.printNameTableBase;
    const ntSize = this.getNameTableSize();
    const inDispNt = a >= dispNtBase && a < dispNtBase + ntSize;
    const inPrintNt = a >= printNtBase && a < printNtBase + ntSize;
    const satBase = this.getSpriteAttrBase();

    if (this.screenMode === 0 && (inDispNt || inPrintNt)) {
      // MSX SCREEN 0 Name Table (&H0000+): 40 bytes/row (WIDTH <= 40) or 80 bytes/row (WIDTH > 40)
      const base = inDispNt ? dispNtBase : printNtBase;
      const offset = a - base;
      const stride = this.getNameTableStride();
      const row = Math.floor(offset / stride);
      const col = offset % stride;
      if (row < ROWS && col < 80) {
        this.textGrid[row][col] =
          v === 0x20 || v === 0 ? null : { ch: this.msxCodeToChar(v), fg: this.fgColor, wide: false };
        this.textGridVersion++;
      }
    } else if (a >= satBase && a < satBase + 0x80) {
      // TMS9918A / V9938 Sprite Attribute Table (32 planes x 4 bytes: Y, X, Pattern, Color/EC)
      const plane = (a - satBase) >> 2;
      const field = (a - satBase) & 3;
      const sp = this.spritePlanes[plane];
      if (sp) {
        if (field === 0) sp.y = v;
        else if (field === 1) sp.x = v;
        else if (field === 2) sp.pattern = this.spriteSize >= 2 ? v >> 2 : v;
        else if (field === 3 && this.screenMode < 4) {
          sp.color = v & 0x0f;
          sp.ec = (v & 0x80) !== 0;
          sp.colorSet = true;
        }
        this.hasActiveSprites = true;
        if (this.rasterFrameActive) this.rasterCollisionDirty = true;
      }
    } else if (inDispNt || inPrintNt || (a >= 0x1800 && a < 0x1b00)) {
      // Name table write: render via VRAM tiles in SCREEN 1/2/3/4
      if (this.screenMode === 1 || this.screenMode === 2 || this.screenMode === 3 || this.screenMode === 4) {
        this.vramCustomized = true;
        if (this.screenMode === 2 || this.screenMode === 4) {
          this.vramExtendedColor = true;
        }
      }
    } else if (a < 0x1800 || (a >= 0x2000 && a < 0x3800)) {
      if (this.screenMode !== 0) {
        this.vramCustomized = true;
        if (this.screenMode === 2 || this.screenMode === 4) {
          this.vramExtendedColor = true;
          this.syncScreen2VramByteToGfx(a & 0x1fff);
        } else if (this.screenMode === 1 && v !== 0) {
          if (a >= 0x0800 && a < 0x1800) {
            this.vramBank12PatWritten = true;
          } else if (a >= 0x2800 && a < 0x3800) {
            this.vramBank12ColWritten = true;
          }
          if (
            !this.vramExtendedColor &&
            this.vramBank12PatWritten &&
            this.vramBank12ColWritten &&
            (this.vdpRegs[0] & 0x06) === 0 &&
            this.vdpRegs[2] === 0x06 &&
            this.vdpRegs[3] === 0x80 &&
            this.vdpRegs[4] === 0x00 &&
            this.vdpRegs[5] === 0x36 &&
            this.vdpRegs[6] === 0x07
          ) {
            this.vramExtendedColor = true;
          }
        }
      }
    } else if (this.rasterFrameActive) {
      const sptBase = this.getSpritePatternBase();
      if (a >= sptBase && a < sptBase + 0x800) {
        this.rasterCollisionDirty = true;
      }
    }
  }

  /**
   * Decodes one 8x1 SCREEN 2 strip (PGT at 0x0000+off, CT at 0x2000+off) into gfxPages[0]
   * so BASIC POINT/PAINT stay synchronized with VRAM writes from VPOKE or Z80 WRTVRM.
   */
  private syncScreen2VramByteToGfx(offset: number): void {
    const off = offset & 0x1fff;
    if (off >= 0x1800) return;
    const tileIdx = off >> 3;
    const subY = off & 7;
    const tileY = tileIdx >> 5;
    const tileX = tileIdx & 31;
    const y = (tileY << 3) | subY;
    const x0 = tileX << 3;
    if (y >= MSX_HEIGHT) return;
    const pat = this.vram[off];
    const col = this.vram[0x2000 + off];
    const fg = (col >> 4) & 0x0f;
    const bg = col & 0x0f;
    const page = this.gfxPages[0];
    const rowOff = y * this.gfxWidth + x0;
    for (let bit = 0; bit < 8; bit++) {
      page[rowOff + bit] = (pat & (0x80 >> bit)) !== 0 ? fg : bg;
    }
  }

  /**
   * Plots a single pixel into MSX1 SCREEN 2 VRAM (PGT 0x0000..0x17FF and CT 0x2000..0x37FF)
   * and keeps gfxPages[0] synchronized with the 8x1 strip's two-color TMS9918A representation.
   */
  private writeScreen2PixelToVram(x: number, y: number, c: number): void {
    if (x < 0 || x >= MSX_WIDTH || y < 0 || y >= MSX_HEIGHT) return;
    const color = c & 0x0f;
    const off = ((y & 0xf8) << 5) | (x & 0xf8) | (y & 7);
    const bitMask = 0x80 >> (x & 7);
    let pat = this.vram[off];
    const col = this.vram[0x2000 + off];
    let fg = (col >> 4) & 0x0f;
    let bg = col & 0x0f;

    if (color === bg) {
      pat &= ~bitMask;
    } else if (color === fg) {
      pat |= bitMask;
    } else if (pat === 0x00) {
      pat |= bitMask;
      fg = color;
    } else if (pat === 0xff) {
      pat &= ~bitMask;
      bg = color;
    } else {
      pat |= bitMask;
      fg = color;
    }

    this.vram[off] = pat;
    this.vram[0x2000 + off] = (fg << 4) | bg;

    const page = this.gfxPages[0];
    const rowOff = y * this.gfxWidth + (x & 0xf8);
    for (let bit = 0; bit < 8; bit++) {
      page[rowOff + bit] = (pat & (0x80 >> bit)) !== 0 ? fg : bg;
    }
  }

  public setVdpReadAddr(addr: number, fromBios = false): void {
    const mask = this.getVramAddressMask();
    const raw = Math.floor(addr);
    if (fromBios) {
      const full = (raw < 0 ? raw & 0xffff : raw) & mask;
      this.vdpRegs[14] = (full >> 14) & 0x07;
      this.vdpAddr = full;
    } else {
      const highBits = (this.vdpRegs[14] & 0x07) << 14;
      this.vdpAddr = (raw > 0x3fff ? raw : highBits | (raw & 0x3fff)) & mask;
    }
    this.vdpLatch = false;
    this.vdpReadAhead = this.vram[this.vdpAddr];
    this.vdpAddr = (this.vdpAddr + 1) & mask;
  }

  public setVdpWriteAddr(addr: number, fromBios = false): void {
    const mask = this.getVramAddressMask();
    const raw = Math.floor(addr);
    if (fromBios) {
      const full = (raw < 0 ? raw & 0xffff : raw) & mask;
      this.vdpRegs[14] = (full >> 14) & 0x07;
      this.vdpAddr = full;
    } else {
      const highBits = (this.vdpRegs[14] & 0x07) << 14;
      this.vdpAddr = (raw > 0x3fff ? raw : highBits | (raw & 0x3fff)) & mask;
    }
    this.vdpLatch = false;
  }

  public resetVdpLatch(): void {
    this.vdpLatch = false;
  }

  public readVdpData(): number {
    this.vdpLatch = false;
    const mask = this.getVramAddressMask();
    const out = this.vdpReadAhead;
    this.vdpReadAhead = this.vram[this.vdpAddr & mask];
    this.vdpAddr = (this.vdpAddr + 1) & mask;
    return out;
  }

  public writeVdpData(val: number): void {
    this.vdpLatch = false;
    const mask = this.getVramAddressMask();
    const v = Math.floor(val) & 0xff;
    this.vpoke(this.vdpAddr, v);
    this.vdpReadAhead = v;
    this.vdpAddr = (this.vdpAddr + 1) & mask;
  }

  public getVdpAddr(): number {
    return this.vdpAddr;
  }

  public writeVdpControl(
    val: number,
    deferRender = false
  ): { kind: 'reg'; reg: number; val: number } | { kind: 'readAddr' | 'writeAddr'; addr: number } | null {
    const v = Math.floor(val) & 0xff;
    if (!this.vdpLatch) {
      this.vdpFirstByte = v;
      this.vdpLatch = true;
      return null;
    }
    this.vdpLatch = false;
    if ((v & 0x80) !== 0) {
      // Write VDP register (bits 0..5)
      const reg = v & 0x3f;
      this.setVdp(reg, this.vdpFirstByte, deferRender);
      return { kind: 'reg', reg, val: this.vdpFirstByte };
    } else {
      // Set 14-bit VRAM address (combined with R#14 A16..A14 in MSX2 bitmap modes)
      const addr = ((v & 0x3f) << 8) | this.vdpFirstByte;
      if ((v & 0x40) === 0) {
        this.setVdpReadAddr(addr);
        return { kind: 'readAddr', addr };
      } else {
        this.setVdpWriteAddr(addr);
        return { kind: 'writeAddr', addr };
      }
    }
  }

  /**
   * V9938/V9958 Port &H9A: Palette register data write (2 bytes per color: 0RRR0BBB, 00000GGG).
   * Uses R#16 as palette index and auto-increments R#16 after each 2-byte pair.
   * Updates VDP internal palette RAM directly without modifying VRAM (&H7680).
   */
  public writeVdpPalette(
    val: number,
    deferRender = false
  ): { idx: number; r7: number; g7: number; b7: number } | null {
    const v = Math.floor(val) & 0xff;
    if (!this.vdpPaletteLatch) {
      this.vdpPaletteFirstByte = v;
      this.vdpPaletteLatch = true;
      return null;
    }
    this.vdpPaletteLatch = false;
    const idx = this.vdpRegs[16] & 0x0f;
    const r7 = (this.vdpPaletteFirstByte >> 4) & 0x07;
    const b7 = this.vdpPaletteFirstByte & 0x07;
    const g7 = v & 0x07;
    this.paletteRgb[idx] = [
      Math.round((r7 * 255) / 7),
      Math.round((g7 * 255) / 7),
      Math.round((b7 * 255) / 7),
    ];
    this.syncPaletteCaches();
    this.vdpRegs[16] = (idx + 1) & 0x0f;
    this.syncBorderColor();
    if (!deferRender) {
      this.render();
    }
    return { idx, r7, g7, b7 };
  }

  /**
   * V9938/V9958 Port &H9B: Indirect VDP register write controlled by R#17.
   * R#17 bit 7 = 0 enables auto-increment; bits 0..5 select register 0..46.
   * Writing to R#17 via port &H9B is ignored per V9938 hardware specification.
   */
  public writeVdpIndirect(
    val: number,
    deferRender = false
  ): { cmd: number; lo: number; sx: number; sy: number; dx: number; dy: number; nx: number; ny: number; clr: number; arg: number } | null {
    const v = Math.floor(val) & 0xff;
    const r17 = this.vdpRegs[17];
    const reg = r17 & 0x3f;
    const autoInc = (r17 & 0x80) === 0;
    let cmdInfo: {
      cmd: number;
      lo: number;
      sx: number;
      sy: number;
      dx: number;
      dy: number;
      nx: number;
      ny: number;
      clr: number;
      arg: number;
    } | null = null;
    if (reg === 46) {
      const r = this.vdpRegs;
      const w = this.gfxWidth;
      const xMask = w > 256 ? 0x1ff : 0xff;
      cmdInfo = {
        cmd: (v >> 4) & 0x0f,
        lo: v & 0x0f,
        sx: (r[32] | ((r[33] & 0x01) << 8)) & xMask,
        sy: r[34] | ((r[35] & 0x03) << 8),
        dx: (r[36] | ((r[37] & 0x01) << 8)) & xMask,
        dy: r[38] | ((r[39] & 0x03) << 8),
        nx: r[40] | ((r[41] & 0x01) << 8),
        ny: r[42] | ((r[43] & 0x03) << 8),
        clr: r[44] & 0xff,
        arg: r[45] & 0xff,
      };
    }
    if (reg !== 17 && reg < this.vdpRegs.length) {
      this.setVdp(reg, v, deferRender);
    }
    if (autoInc) {
      this.vdpRegs[17] = (r17 & 0x80) | ((reg + 1) & 0x3f);
    }
    return cmdInfo;
  }

  public readVdpStatus(): number {
    this.vdpLatch = false;
    const sReg = this.vdpRegs[15] & 0x0f;
    switch (sReg) {
      case 0: {
        // S#0: Bit 7 = VBlank flag (cleared on read), Bit 5 = sprite collision (cleared on read).
        // During an active Z80 raster frame, bit 5 is latched once at the scanline where colliding
        // sprite pixels actually overlap and stays cleared after read until the next frame.
        const vb = this.vblankFlag ? 0x80 : 0x00;
        this.vblankFlag = false;
        const hit = this.rasterFrameActive
          ? this.spriteCollisionLatched
          : this.spriteCollisionLatched || this.checkSpriteCollision();
        this.spriteCollisionLatched = false;
        return vb | (hit ? 0x20 : 0x00);
      }
      case 1: {
        // S#1: V9958 ID (bits 5..1 = 00010 -> 0x04), Bit 0 = FH (horizontal interrupt, cleared on read)
        const fh = this.s1FhPending ? 0x01 : 0x00;
        this.s1FhPending = false;
        return 0x04 | fh;
      }
      case 2: {
        // S#2: Bit 7 = TR (transfer ready), Bit 6 = VR (vertical retrace), Bit 5 = HR (horizontal retrace),
        //      Bit 4 = BD (SRCH border detect), Bit 0 = CE (command executing)
        // Allow VR to transition 1 -> 0 after being observed once per frame and toggle HR
        // so Z80 routines polling VR==0/1 or HR==0/1 never spin forever.
        const vr = this.s2VrPending ? 0x40 : 0x00;
        this.s2VrPending = false;
        this.s2HrReadCount++;
        if ((this.s2HrReadCount & 3) === 0) {
          this.s2HrToggle = !this.s2HrToggle;
        }
        const hr = this.s2HrToggle ? 0x20 : 0x00;
        const xferFlags = this.vdpCmdTransfer ? 0x81 : 0x00; // TR (bit 7) | CE (bit 0)
        return xferFlags | vr | hr | (this.vdpCmdBorderDetect ? 0x10 : 0x00);
      }
      case 3:
        // S#3: Sprite collision X low byte (X + 12)
        return (this.spriteCollisionX + 12) & 0xff;
      case 4:
        // S#4: Sprite collision X high bit
        return (((this.spriteCollisionX + 12) >> 8) & 0x01) | 0xfe;
      case 5:
        // S#5: Sprite collision Y low byte (Y + 8)
        return (this.spriteCollisionY + 8) & 0xff;
      case 6:
        // S#6: Sprite collision Y high bits
        return (((this.spriteCollisionY + 8) >> 8) & 0x03) | 0xfc;
      case 7: {
        // S#7: Color register (result of POINT / LMCM command)
        const clr = this.vdpRegs[44] & 0xff;
        if (this.vdpCmdTransfer?.kind === 'LMCM') {
          this.stepVdpCmdLmcmRead();
        }
        return clr;
      }
      case 8:
        // S#8: SRCH border X low byte
        return this.vdpCmdBorderX & 0xff;
      case 9:
        // S#9: SRCH border X high bit
        return ((this.vdpCmdBorderX >> 8) & 0x01) | 0xfe;
      default:
        return 0x00;
    }
  }

  private getVdpPageMask(): number {
    return this.screenMode === 5 || this.screenMode === 6 ? 0x03 : 0x01;
  }

  private getVdpColorMask(): number {
    if (this.screenMode === 6) return 0x03;
    if (this.screenMode === 8 || this.screenMode >= 10) return 0xff;
    return 0x0f;
  }

  private readVdpCmdPixel(x: number, y: number): number {
    const w = this.gfxWidth;
    if (x < 0 || x >= w) return 0;
    const pageIdx = (y >> 8) & this.getVdpPageMask();
    const localY = y & 0xff;
    const val = this.gfxPages[pageIdx][localY * w + x];
    const mask = this.getVdpColorMask();
    return (val >= 0 ? val : this.bgColor) & mask;
  }

  private syncSpriteAttrByte(addr: number, v: number): void {
    const satBase = this.getSpriteAttrBase();
    if (addr >= satBase && addr < satBase + 0x80) {
      const plane = (addr - satBase) >> 2;
      const field = (addr - satBase) & 3;
      const sp = this.spritePlanes[plane];
      if (sp) {
        if (field === 0) sp.y = v;
        else if (field === 1) sp.x = v;
        else if (field === 2) sp.pattern = this.spriteSize >= 2 ? v >> 2 : v;
        this.hasActiveSprites = true;
      }
    }
  }

  private syncBitmapPixelToVram(pageIdx: number, x: number, y: number, color: number): void {
    let addr = -1;
    let prevVal = 0;
    let nextVal = 0;
    if (this.screenMode === 5) {
      addr = ((pageIdx & 0x03) * 0x8000 + (y & 0xff) * 128 + (x >> 1)) & 0x1ffff;
      prevVal = this.vram[addr];
      const c = color & 0x0f;
      nextVal = (x & 1) === 0 ? (prevVal & 0x0f) | (c << 4) : (prevVal & 0xf0) | c;
      this.vram[addr] = nextVal;
    } else if (this.screenMode === 6) {
      addr = ((pageIdx & 0x03) * 0x8000 + (y & 0xff) * 128 + (x >> 2)) & 0x1ffff;
      const shift = (3 - (x & 3)) * 2;
      prevVal = this.vram[addr];
      nextVal = (prevVal & ~(0x03 << shift)) | ((color & 0x03) << shift);
      this.vram[addr] = nextVal;
    } else if (this.screenMode === 7) {
      addr = ((pageIdx & 0x01) * 0x10000 + (y & 0xff) * 256 + (x >> 1)) & 0x1ffff;
      prevVal = this.vram[addr];
      const c = color & 0x0f;
      nextVal = (x & 1) === 0 ? (prevVal & 0x0f) | (c << 4) : (prevVal & 0xf0) | c;
      this.vram[addr] = nextVal;
    } else if (this.screenMode >= 8) {
      addr = ((pageIdx & 0x01) * 0x10000 + (y & 0xff) * 256 + (x & 0xff)) & 0x1ffff;
      prevVal = this.vram[addr];
      nextVal = color & 0xff;
      this.vram[addr] = nextVal;
    }
    if (addr >= 0) {
      if (addr >= 0x10000 && addr < 0x18000) {
        if (nextVal !== 0) {
          this.vramPage2WriteCount++;
        } else if (prevVal !== 0) {
          this.vramPage2ZeroCount++;
          this.vramPage2LastZeroSource = this.vramPage2ZeroContext;
        }
      }
      this.syncSpriteAttrByte(addr, nextVal);
    }
  }

  private writeVdpCmdPixel(x: number, y: number, srcColor: number, lo: number): void {
    const w = this.gfxWidth;
    if (x < 0 || x >= w) return;
    const mask = this.getVdpColorMask();
    const c = srcColor & mask;
    // Transparent logical ops (LO bit 3 = 1: TIMP/TAND/TOR/TXOR/TNOT) skip color 0
    if ((lo & 0x08) !== 0 && c === 0) return;

    const pageIdx = (y >> 8) & this.getVdpPageMask();
    const localY = y & 0xff;
    const page = this.gfxPages[pageIdx];
    const idx = localY * w + x;

    let nextColor: number;
    const baseOp = lo & 0x07;
    if (baseOp === 0) {
      nextColor = c;
    } else if (baseOp === 4) {
      nextColor = ~c & mask;
    } else {
      const prev = (page[idx] >= 0 ? page[idx] : this.bgColor) & mask;
      if (baseOp === 1) {
        nextColor = (prev & c) & mask;
      } else if (baseOp === 2) {
        nextColor = (prev | c) & mask;
      } else if (baseOp === 3) {
        nextColor = (prev ^ c) & mask;
      } else {
        nextColor = c;
      }
    }
    page[idx] = nextColor;
    this.syncBitmapPixelToVram(pageIdx, x, localY, nextColor);
  }

  private stepVdpCmdCpuWrite(byteVal: number): void {
    const xfer = this.vdpCmdTransfer;
    if (!xfer || (xfer.kind !== 'HMMC' && xfer.kind !== 'LMMC')) return;
    const w = this.gfxWidth;
    const pageMask = this.getVdpPageMask();
    const v = byteVal & 0xff;

    if (xfer.kind === 'HMMC') {
      const is4bpp = this.screenMode === 5 || this.screenMode === 7;
      const is2bpp = this.screenMode === 6;
      const ppb = is4bpp ? 2 : is2bpp ? 4 : 1;
      const y = xfer.curY & 0x3ff;
      const pageIdx = (y >> 8) & pageMask;
      const localY = y & 0xff;
      const page = this.gfxPages[pageIdx];
      const rowOff = localY * w;
      const alignedBaseX = is4bpp ? (xfer.curX & ~1) : is2bpp ? (xfer.curX & ~3) : xfer.curX;

      for (let p = 0; p < ppb; p++) {
        const pxX = alignedBaseX + p;
        if (pxX >= 0 && pxX < w) {
          let px: number;
          if (is4bpp) {
            px = p === 0 ? (v >> 4) & 0x0f : v & 0x0f;
          } else if (is2bpp) {
            px = (v >> ((3 - p) * 2)) & 0x03;
          } else {
            px = v;
          }
          page[rowOff + pxX] = px;
          this.syncBitmapPixelToVram(pageIdx, pxX, localY, px);
        }
      }
      xfer.ix += ppb;
      xfer.curX += ppb * xfer.stepX;
    } else {
      // LMMC: 1 pixel per byte with logical op
      if (xfer.curX >= 0 && xfer.curX < w) {
        this.writeVdpCmdPixel(xfer.curX, xfer.curY, v, xfer.lo);
      }
      xfer.ix += 1;
      xfer.curX += xfer.stepX;
    }

    if (xfer.ix >= xfer.nx || xfer.curX < 0 || xfer.curX >= w) {
      const maxY = (pageMask + 1) * 256;
      xfer.ix = 0;
      xfer.curX = xfer.startX;
      xfer.iy += 1;
      const nextY = xfer.curY + xfer.stepY;
      xfer.curY = nextY & 0x3ff;
      this.vdpRegs[38] = xfer.curY & 0xff;
      this.vdpRegs[39] = (xfer.curY >> 8) & 0x03;
      const remNy = Math.max(0, xfer.ny - xfer.iy) & 0x3ff;
      this.vdpRegs[42] = remNy & 0xff;
      this.vdpRegs[43] = (remNy >> 8) & 0x03;
      if (xfer.iy >= xfer.ny || nextY < 0 || nextY >= maxY) {
        this.vdpCmdTransfer = null;
      }
    }
  }

  private stepVdpCmdLmcmRead(): void {
    const xfer = this.vdpCmdTransfer;
    if (!xfer || xfer.kind !== 'LMCM') return;
    const w = this.gfxWidth;
    const maxY = (this.getVdpPageMask() + 1) * 256;
    xfer.ix += 1;
    xfer.curX += xfer.stepX;
    if (xfer.ix >= xfer.nx || xfer.curX < 0 || xfer.curX >= w) {
      xfer.ix = 0;
      xfer.curX = xfer.startX;
      xfer.iy += 1;
      const nextY = xfer.curY + xfer.stepY;
      xfer.curY = nextY & 0x3ff;
      this.vdpRegs[34] = xfer.curY & 0xff;
      this.vdpRegs[35] = (xfer.curY >> 8) & 0x03;
      const remNy = Math.max(0, xfer.ny - xfer.iy) & 0x3ff;
      this.vdpRegs[42] = remNy & 0xff;
      this.vdpRegs[43] = (remNy >> 8) & 0x03;
      if (xfer.iy >= xfer.ny || nextY < 0 || nextY >= maxY) {
        this.vdpCmdTransfer = null;
        return;
      }
    }
    this.vdpRegs[44] = this.readVdpCmdPixel(xfer.curX, xfer.curY);
  }

  /**
   * Executes a V9938/V9958 VDP command from a 14-byte parameter block (R#32..R#45)
   * and command byte (R#46), used by MSX2 Sub-ROM BLTVV (&H0191).
   */
  public executeVdpCommandBlock(params: Uint8Array, cmdByte: number, deferRender = false): void {
    this.vdpCmdTransfer = null;
    for (let i = 0; i < 14 && i < params.length; i++) {
      this.vdpRegs[32 + i] = params[i] & 0xff;
    }
    this.vdpRegs[46] = cmdByte & 0xff;
    this.executeVdpCommand();
    if (!deferRender) {
      this.render();
    }
  }

  /**
   * Returns non-zero byte counts in each 32KB VRAM page (Pages 0..3 of 128KB VRAM).
   */
  public getVramPageNonZeroCounts(): [number, number, number, number] {
    const counts: [number, number, number, number] = [0, 0, 0, 0];
    for (let p = 0; p < 4; p++) {
      const base = p * 0x8000;
      let nz = 0;
      for (let i = 0; i < 0x8000; i++) {
        if (this.vram[base + i] !== 0) nz++;
      }
      counts[p] = nz;
    }
    return counts;
  }

  public getVramPage2WriteCount(): number {
    return this.vramPage2WriteCount;
  }

  public setVramPage2ZeroContext(ctx: string): void {
    this.vramPage2ZeroContext = ctx;
  }

  public getVramPage2Diagnostics(): {
    nonZeroWrites: number;
    zeroOverwrites: number;
    lastZeroSource: string;
  } {
    return {
      nonZeroWrites: this.vramPage2WriteCount,
      zeroOverwrites: this.vramPage2ZeroCount,
      lastZeroSource: this.vramPage2LastZeroSource,
    };
  }

  /**
   * MSX2 Sub-ROM BLTMV (&H0199): copies packed pixel data from CPU memory into VRAM
   * at (dx, dy) with dimensions (nx, ny), direction bits in arg, and logical op lo.
   */
  public bltMemoryToVram(
    dx: number,
    dy: number,
    nx: number,
    ny: number,
    arg: number,
    lo: number,
    packedData: Uint8Array,
    deferRender = false
  ): void {
    if (this.screenMode < 5 || nx <= 0 || ny <= 0) return;
    const w = this.gfxWidth;
    const stepX = (arg & 0x04) !== 0 ? -1 : 1;
    const stepY = (arg & 0x08) !== 0 ? -1 : 1;
    const is4bpp = this.screenMode === 5 || this.screenMode === 7;
    const is2bpp = this.screenMode === 6;
    const ppb = is4bpp ? 2 : is2bpp ? 4 : 1;
    let byteIdx = 0;
    let subIdx = 0;

    for (let iy = 0; iy < ny; iy++) {
      const curY = (dy + iy * stepY) & 0x3ff;
      for (let ix = 0; ix < nx; ix++) {
        const curX = dx + ix * stepX;
        const b = byteIdx < packedData.length ? packedData[byteIdx] : 0;
        let px: number;
        if (is4bpp) {
          px = subIdx === 0 ? (b >> 4) & 0x0f : b & 0x0f;
        } else if (is2bpp) {
          px = (b >> ((3 - subIdx) * 2)) & 0x03;
        } else {
          px = b;
        }
        subIdx++;
        if (subIdx >= ppb) {
          subIdx = 0;
          byteIdx++;
        }
        if (curX >= 0 && curX < w) {
          this.writeVdpCmdPixel(curX, curY, px, lo & 0x0f);
        }
      }
      if (subIdx !== 0) {
        subIdx = 0;
        byteIdx++;
      }
    }
    if (!deferRender) {
      this.render();
    }
  }

  /**
   * MSX2 Sub-ROM BLTVM (&H0195): reads a rectangle (sx, sy, nx, ny) from VRAM
   * into a packed byte array (matching MSX2 COPY array format).
   */
  public bltVramToMemory(sx: number, sy: number, nx: number, ny: number, arg: number): Uint8Array {
    if (this.screenMode < 5 || nx <= 0 || ny <= 0) return new Uint8Array(0);
    const w = this.gfxWidth;
    const stepX = (arg & 0x04) !== 0 ? -1 : 1;
    const stepY = (arg & 0x08) !== 0 ? -1 : 1;
    const is4bpp = this.screenMode === 5 || this.screenMode === 7;
    const is2bpp = this.screenMode === 6;
    const ppb = is4bpp ? 2 : is2bpp ? 4 : 1;
    const bytesPerRow = Math.ceil(nx / ppb);
    const out = new Uint8Array(bytesPerRow * ny);
    let outIdx = 0;

    for (let iy = 0; iy < ny; iy++) {
      const curY = (sy + iy * stepY) & 0x3ff;
      let acc = 0;
      let subIdx = 0;
      for (let ix = 0; ix < nx; ix++) {
        const curX = sx + ix * stepX;
        const px = curX >= 0 && curX < w ? this.readVdpCmdPixel(curX, curY) : 0;
        if (is4bpp) {
          acc = subIdx === 0 ? (px & 0x0f) << 4 : acc | (px & 0x0f);
        } else if (is2bpp) {
          acc |= (px & 0x03) << ((3 - subIdx) * 2);
        } else {
          acc = px & 0xff;
        }
        subIdx++;
        if (subIdx >= ppb) {
          out[outIdx++] = acc;
          acc = 0;
          subIdx = 0;
        }
      }
      if (subIdx !== 0) {
        out[outIdx++] = acc;
      }
    }
    return out;
  }

  /**
   * Executes a V9938/V9958 VDP graphics command triggered by writing to R#46.
   * Supports HMMC, LMMC, LMCM, HMMV, HMMM, YMMM, LINE, LMMV, LMMM, PSET, POINT, SRCH, and STOP in SCREEN 5..12.
   */
  private executeVdpCommand(): void {
    const cmdByte = this.vdpRegs[46];
    const cmd = (cmdByte >> 4) & 0x0f;
    const lo = cmdByte & 0x0f;

    this.vdpCmdTransfer = null;
    if (cmd === 0x00 || this.screenMode < 5) {
      // STOP or non-bitmap screen mode
      return;
    }

    const r = this.vdpRegs;
    const w = this.gfxWidth;
    const pageMask = this.getVdpPageMask();
    const colorMask = this.getVdpColorMask();

    const xMask = w > 256 ? 0x1ff : 0xff;
    const yHiMask = pageMask > 1 ? 0x03 : 0x01;
    const maxY = (pageMask + 1) * 256;
    const sx = (r[32] | ((r[33] & 0x01) << 8)) & xMask;
    const sy = r[34] | ((r[35] & yHiMask) << 8);
    const dx = (r[36] | ((r[37] & 0x01) << 8)) & xMask;
    const dy = r[38] | ((r[39] & yHiMask) << 8);
    const rawNx = r[40] | ((r[41] & 0x01) << 8);
    const rawNy = r[42] | ((r[43] & 0x03) << 8);
    const clr = r[44] & 0xff;
    const arg = r[45];

    const stepX = (arg & 0x04) !== 0 ? -1 : 1; // DIX: 0=right, 1=left
    const stepY = (arg & 0x08) !== 0 ? -1 : 1; // DIY: 0=down, 1=up
    const mxs = (arg & 0x10) !== 0; // MXS: 1 = Expansion VRAM source (absent on 128KB MSX2)
    const mxd = (arg & 0x20) !== 0; // MXD: 1 = Expansion VRAM dest (absent on 128KB MSX2)

    switch (cmd) {
      case 0x04: {
        // POINT: read pixel at (SX, SY) into CLR (S#7)
        this.vdpRegs[44] = mxs ? 0 : this.readVdpCmdPixel(sx, sy);
        break;
      }
      case 0x05: {
        // PSET: plot single pixel at (DX, DY)
        if (!mxd) {
          this.writeVdpCmdPixel(dx, dy, clr, lo);
        }
        break;
      }
      case 0x06: {
        // SRCH: search from (SX, SY) along DIX for color match/mismatch
        const target = clr & colorMask;
        const findNotEqual = (arg & 0x02) !== 0; // EQ bit
        this.vdpCmdBorderDetect = false;
        this.vdpCmdBorderX = sx;
        for (let x = sx; x >= 0 && x < w; x += stepX) {
          const px = this.readVdpCmdPixel(x, sy);
          const matched = findNotEqual ? px !== target : px === target;
          if (matched) {
            this.vdpCmdBorderDetect = true;
            this.vdpCmdBorderX = x;
            break;
          }
        }
        break;
      }
      case 0x07: {
        // LINE: Bresenham line from (DX, DY), NX=MAJ (long side), NY=MIN (short side)
        const maj = rawNx;
        const min = rawNy;
        const majAxisY = (arg & 0x01) !== 0;
        let x = dx;
        let y = dy;
        let err = maj >> 1;

        for (let i = 0; i <= maj; i++) {
          if (x < 0 || x >= w || y < 0 || y >= maxY) break;
          if (!mxd) {
            this.writeVdpCmdPixel(x, y, clr, lo);
          }
          if (i === maj) break;
          if (!majAxisY) {
            x += stepX;
          } else {
            y += stepY;
          }
          err += min;
          if (err >= maj) {
            err -= maj;
            if (!majAxisY) {
              y += stepY;
            } else {
              x += stepX;
            }
          }
        }
        break;
      }
      case 0x08: {
        // LMMV: Logical rectangle fill (pixel-level CLR & LO)
        const nx = rawNx === 0 ? w : rawNx;
        const ny = rawNy === 0 ? 1024 : rawNy;
        const effNy = Math.min(ny, stepY > 0 ? maxY - dy : dy + 1);
        if (this.graphicTextOverlays.length > 0 || this.vectorLineOverlays.length > 0) {
          const rx0 = stepX > 0 ? dx : Math.max(0, dx - nx + 1);
          const rw = stepX > 0 ? Math.max(0, Math.min(nx, w - dx)) : Math.max(0, dx - rx0 + 1);
          if (rw > 0) {
            const p0 = (dy >> 8) & pageMask;
            const endY = dy + (effNy - 1) * stepY;
            if (effNy <= 256 && ((endY >> 8) & pageMask) === p0) {
              const ry0 = Math.min(dy & 0xff, endY & 0xff);
              this.invalidateGraphicTextOverlays(p0, rx0, ry0, rw, effNy);
              this.invalidateVectorLinesInRect(p0, rx0, ry0, rw, effNy);
            } else {
              for (let p = 0; p <= pageMask; p++) {
                this.invalidateGraphicTextOverlays(p, rx0, 0, rw, 256);
                this.invalidateVectorLinesInRect(p, rx0, 0, rw, 256);
              }
            }
          }
        }
        if (!mxd) {
          for (let iy = 0; iy < effNy; iy++) {
            const y = dy + iy * stepY;
            for (let ix = 0; ix < nx; ix++) {
              const x = dx + ix * stepX;
              if (x < 0 || x >= w) break;
              this.writeVdpCmdPixel(x, y, clr, lo);
            }
          }
        }
        const endDy = (dy + effNy * stepY) & 0x3ff;
        const remNy = (ny - effNy) & 0x3ff;
        r[38] = endDy & 0xff;
        r[39] = (endDy >> 8) & 0x03;
        r[42] = remNy & 0xff;
        r[43] = (remNy >> 8) & 0x03;
        break;
      }
      case 0x09: {
        // LMMM: Logical VRAM-to-VRAM rectangle copy (pixel-level with LO)
        const nx = rawNx === 0 ? w : rawNx;
        const ny = rawNy === 0 ? 1024 : rawNy;
        const effNy = Math.min(
          ny,
          stepY > 0 ? maxY - sy : sy + 1,
          stepY > 0 ? maxY - dy : dy + 1
        );
        let copiedOverlays: GraphicTextOverlay[] = [];
        let copyDstPage = 0;
        let copyDeltaX = 0;
        let copyDeltaY = 0;
        let copyTransparent = false;
        if (!mxd && (this.graphicTextOverlays.length > 0 || this.vectorLineOverlays.length > 0)) {
          const sx0 = stepX > 0 ? sx : Math.max(0, sx - nx + 1);
          const dx0 = stepX > 0 ? dx : Math.max(0, dx - nx + 1);
          const rw = Math.min(
            stepX > 0 ? Math.max(0, Math.min(nx, w - sx)) : Math.max(0, sx - sx0 + 1),
            stepX > 0 ? Math.max(0, Math.min(nx, w - dx)) : Math.max(0, dx - dx0 + 1)
          );
          const sp0 = (sy >> 8) & pageMask;
          const dp0 = (dy >> 8) & pageMask;
          const endSy = sy + (effNy - 1) * stepY;
          const endDy = dy + (effNy - 1) * stepY;
          if (rw > 0 && effNy <= 256 && ((endSy >> 8) & pageMask) === sp0 && ((endDy >> 8) & pageMask) === dp0) {
            const sy0 = Math.min(sy & 0xff, endSy & 0xff);
            const dy0 = Math.min(dy & 0xff, endDy & 0xff);
            const canCopy = lo === 0 || lo === 2 || lo === 8 || lo === 10;
            copyTransparent = lo === 2 || lo === 8 || lo === 10;
            if (canCopy) {
              copiedOverlays = this.collectGraphicTextOverlaysInRect(sp0, sx0, sy0, rw, effNy);
              copyDstPage = dp0;
              copyDeltaX = dx0 - sx0;
              copyDeltaY = dy0 - sy0;
            }
            this.invalidateGraphicTextOverlays(dp0, dx0, dy0, rw, effNy);
            this.invalidateVectorLinesInRect(dp0, dx0, dy0, rw, effNy);
          } else if (rw > 0) {
            for (let p = 0; p <= pageMask; p++) {
              this.invalidateGraphicTextOverlays(p, dx0, 0, rw, 256);
              this.invalidateVectorLinesInRect(p, dx0, 0, rw, 256);
            }
          }
        }
        if (!mxd) {
          for (let iy = 0; iy < effNy; iy++) {
            const curSy = sy + iy * stepY;
            const curDy = dy + iy * stepY;
            for (let ix = 0; ix < nx; ix++) {
              const curSx = sx + ix * stepX;
              const curDx = dx + ix * stepX;
              if (curSx < 0 || curSx >= w || curDx < 0 || curDx >= w) break;
              const srcColor = mxs ? 0 : this.readVdpCmdPixel(curSx, curSy);
              this.writeVdpCmdPixel(curDx, curDy, srcColor, lo);
            }
          }
        }
        if (copiedOverlays.length > 0) {
          this.restoreCopiedGraphicTextOverlays(
            copiedOverlays,
            copyDstPage,
            copyDeltaX,
            copyDeltaY,
            copyTransparent
          );
        }
        const endSy = (sy + effNy * stepY) & 0x3ff;
        const endDy = (dy + effNy * stepY) & 0x3ff;
        const remNy = (ny - effNy) & 0x3ff;
        r[34] = endSy & 0xff;
        r[35] = (endSy >> 8) & 0x03;
        r[38] = endDy & 0xff;
        r[39] = (endDy >> 8) & 0x03;
        r[42] = remNy & 0xff;
        r[43] = (remNy >> 8) & 0x03;
        break;
      }
      case 0x0c: {
        // HMMV: High-speed rectangle fill (byte-packed CLR, no logical op)
        const nx = rawNx === 0 ? w : rawNx;
        const ny = rawNy === 0 ? 1024 : rawNy;
        const effNy = Math.min(ny, stepY > 0 ? maxY - dy : dy + 1);
        if (!mxd && (this.graphicTextOverlays.length > 0 || this.vectorLineOverlays.length > 0)) {
          const rx0 = stepX > 0 ? dx : Math.max(0, dx - nx + 1);
          const rw = stepX > 0 ? Math.max(0, Math.min(nx, w - dx)) : Math.max(0, dx - rx0 + 1);
          if (rw > 0) {
            const p0 = (dy >> 8) & pageMask;
            const endY = dy + (effNy - 1) * stepY;
            if (effNy <= 256 && ((endY >> 8) & pageMask) === p0) {
              const ry0 = Math.min(dy & 0xff, endY & 0xff);
              this.invalidateGraphicTextOverlays(p0, rx0, ry0, rw, effNy);
              this.invalidateVectorLinesInRect(p0, rx0, ry0, rw, effNy);
            } else {
              for (let p = 0; p <= pageMask; p++) {
                this.invalidateGraphicTextOverlays(p, rx0, 0, rw, 256);
                this.invalidateVectorLinesInRect(p, rx0, 0, rw, 256);
              }
            }
          }
        }
        const is4bpp = this.screenMode === 5 || this.screenMode === 7;
        const is2bpp = this.screenMode === 6;
        const ppb = is4bpp ? 2 : is2bpp ? 4 : 1;
        const alignMask = ~(ppb - 1);
        const alignedDx = dx & alignMask;
        const alignedNx = rawNx === 0 ? w : Math.max(ppb, rawNx & alignMask);
        const hiNibble = (clr >> 4) & 0x0f;
        const loNibble = clr & 0x0f;

        if (!mxd) {
          for (let iy = 0; iy < effNy; iy++) {
            const y = dy + iy * stepY;
            const pageIdx = (y >> 8) & pageMask;
            const localY = y & 0xff;
            const page = this.gfxPages[pageIdx];
            const rowOff = localY * w;
            for (let ix = 0; ix < alignedNx; ix += ppb) {
              const baseX = alignedDx + ix * stepX;
              if (baseX < 0 || baseX >= w) break;
              for (let p = 0; p < ppb; p++) {
                const x = baseX + p;
                let px: number;
                if (is4bpp) {
                  px = p === 0 ? hiNibble : loNibble;
                } else if (is2bpp) {
                  px = (clr >> ((3 - p) * 2)) & 0x03;
                } else {
                  px = clr;
                }
                page[rowOff + x] = px;
                this.syncBitmapPixelToVram(pageIdx, x, localY, px);
              }
            }
          }
        }
        const endDy = (dy + effNy * stepY) & 0x3ff;
        const remNy = (ny - effNy) & 0x3ff;
        r[38] = endDy & 0xff;
        r[39] = (endDy >> 8) & 0x03;
        r[42] = remNy & 0xff;
        r[43] = (remNy >> 8) & 0x03;
        break;
      }
      case 0x0d: {
        // HMMM: High-speed VRAM-to-VRAM rectangle copy (byte-level, no logical op)
        const ppb = this.screenMode === 5 || this.screenMode === 7 ? 2 : this.screenMode === 6 ? 4 : 1;
        const alignMask = ~(ppb - 1);
        const alignedSx = sx & alignMask;
        const alignedDx = dx & alignMask;
        const nx = rawNx === 0 ? w : Math.max(ppb, rawNx & alignMask);
        const ny = rawNy === 0 ? 1024 : rawNy;
        const effNy = Math.min(
          ny,
          stepY > 0 ? maxY - sy : sy + 1,
          stepY > 0 ? maxY - dy : dy + 1
        );
        let copiedOverlays: GraphicTextOverlay[] = [];
        let copyDstPage = 0;
        let copyDeltaX = 0;
        let copyDeltaY = 0;
        if (!mxd && (this.graphicTextOverlays.length > 0 || this.vectorLineOverlays.length > 0)) {
          const sx0 = stepX > 0 ? alignedSx : Math.max(0, alignedSx - nx + ppb);
          const dx0 = stepX > 0 ? alignedDx : Math.max(0, alignedDx - nx + ppb);
          const rw = Math.min(
            stepX > 0 ? Math.max(0, Math.min(nx, w - alignedSx)) : Math.max(0, alignedSx + ppb - sx0),
            stepX > 0 ? Math.max(0, Math.min(nx, w - alignedDx)) : Math.max(0, alignedDx + ppb - dx0)
          );
          const sp0 = (sy >> 8) & pageMask;
          const dp0 = (dy >> 8) & pageMask;
          const endSy = sy + (effNy - 1) * stepY;
          const endDy = dy + (effNy - 1) * stepY;
          if (rw > 0 && effNy <= 256 && ((endSy >> 8) & pageMask) === sp0 && ((endDy >> 8) & pageMask) === dp0) {
            const sy0 = Math.min(sy & 0xff, endSy & 0xff);
            const dy0 = Math.min(dy & 0xff, endDy & 0xff);
            copiedOverlays = this.collectGraphicTextOverlaysInRect(sp0, sx0, sy0, rw, effNy);
            copyDstPage = dp0;
            copyDeltaX = dx0 - sx0;
            copyDeltaY = dy0 - sy0;
            this.invalidateGraphicTextOverlays(dp0, dx0, dy0, rw, effNy);
            this.invalidateVectorLinesInRect(dp0, dx0, dy0, rw, effNy);
          } else if (rw > 0) {
            for (let p = 0; p <= pageMask; p++) {
              this.invalidateGraphicTextOverlays(p, dx0, 0, rw, 256);
              this.invalidateVectorLinesInRect(p, dx0, 0, rw, 256);
            }
          }
        }
        if (!mxd) {
          for (let iy = 0; iy < effNy; iy++) {
            const curSy = sy + iy * stepY;
            const curDy = dy + iy * stepY;
            const dstPageIdx = (curDy >> 8) & pageMask;
            const dstLocalY = curDy & 0xff;
            const srcPage = this.gfxPages[(curSy >> 8) & pageMask];
            const dstPage = this.gfxPages[dstPageIdx];
            const srcRow = (curSy & 0xff) * w;
            const dstRow = dstLocalY * w;
            for (let ix = 0; ix < nx; ix += ppb) {
              const curSx = alignedSx + ix * stepX;
              const curDx = alignedDx + ix * stepX;
              if (curSx < 0 || curSx >= w || curDx < 0 || curDx >= w) break;
              for (let p = 0; p < ppb; p++) {
                const val = mxs ? 0 : srcPage[srcRow + curSx + p];
                const px = val >= 0 ? val : (this.bgColor & colorMask);
                dstPage[dstRow + curDx + p] = px;
                this.syncBitmapPixelToVram(dstPageIdx, curDx + p, dstLocalY, px);
              }
            }
          }
        }
        if (copiedOverlays.length > 0) {
          this.restoreCopiedGraphicTextOverlays(copiedOverlays, copyDstPage, copyDeltaX, copyDeltaY, false);
        }
        const endSy = (sy + effNy * stepY) & 0x3ff;
        const endDy = (dy + effNy * stepY) & 0x3ff;
        const remNy = (ny - effNy) & 0x3ff;
        r[34] = endSy & 0xff;
        r[35] = (endSy >> 8) & 0x03;
        r[38] = endDy & 0xff;
        r[39] = (endDy >> 8) & 0x03;
        r[42] = remNy & 0xff;
        r[43] = (remNy >> 8) & 0x03;
        break;
      }
      case 0x0e: {
        // YMMM: High-speed VRAM-to-VRAM Y-direction copy from DX to screen edge
        const ppb = this.screenMode === 5 || this.screenMode === 7 ? 2 : this.screenMode === 6 ? 4 : 1;
        const alignMask = ~(ppb - 1);
        const alignedDx = dx & alignMask;
        const ny = rawNy === 0 ? 1024 : rawNy;
        const effNy = Math.min(
          ny,
          stepY > 0 ? maxY - sy : sy + 1,
          stepY > 0 ? maxY - dy : dy + 1
        );
        const xCount = stepX > 0 ? Math.max(0, w - alignedDx) : Math.max(0, alignedDx + ppb);
        let copiedOverlays: GraphicTextOverlay[] = [];
        let copyDstPage = 0;
        let copyDeltaY = 0;
        if (!mxd && (this.graphicTextOverlays.length > 0 || this.vectorLineOverlays.length > 0) && xCount > 0) {
          const rx0 = stepX > 0 ? alignedDx : 0;
          const sp0 = (sy >> 8) & pageMask;
          const dp0 = (dy >> 8) & pageMask;
          const endSy = sy + (effNy - 1) * stepY;
          const endDy = dy + (effNy - 1) * stepY;
          if (effNy <= 256 && ((endSy >> 8) & pageMask) === sp0 && ((endDy >> 8) & pageMask) === dp0) {
            const sy0 = Math.min(sy & 0xff, endSy & 0xff);
            const dy0 = Math.min(dy & 0xff, endDy & 0xff);
            copiedOverlays = this.collectGraphicTextOverlaysInRect(sp0, rx0, sy0, xCount, effNy);
            copyDstPage = dp0;
            copyDeltaY = dy0 - sy0;
            this.invalidateGraphicTextOverlays(dp0, rx0, dy0, xCount, effNy);
            this.invalidateVectorLinesInRect(dp0, rx0, dy0, xCount, effNy);
          } else {
            for (let p = 0; p <= pageMask; p++) {
              this.invalidateGraphicTextOverlays(p, rx0, 0, xCount, 256);
              this.invalidateVectorLinesInRect(p, rx0, 0, xCount, 256);
            }
          }
        }
        if (!mxd) {
          for (let iy = 0; iy < effNy; iy++) {
            const curSy = sy + iy * stepY;
            const curDy = dy + iy * stepY;
            const dstPageIdx = (curDy >> 8) & pageMask;
            const dstLocalY = curDy & 0xff;
            const srcPage = this.gfxPages[(curSy >> 8) & pageMask];
            const dstPage = this.gfxPages[dstPageIdx];
            const srcRow = (curSy & 0xff) * w;
            const dstRow = dstLocalY * w;
            for (let ix = 0; ix < xCount; ix += ppb) {
              const baseX = alignedDx + ix * stepX;
              if (baseX < 0 || baseX >= w) break;
              for (let p = 0; p < ppb; p++) {
                const x = baseX + p;
                const val = mxs ? 0 : srcPage[srcRow + x];
                const px = val >= 0 ? val : (this.bgColor & colorMask);
                dstPage[dstRow + x] = px;
                this.syncBitmapPixelToVram(dstPageIdx, x, dstLocalY, px);
              }
            }
          }
        }
        if (copiedOverlays.length > 0) {
          this.restoreCopiedGraphicTextOverlays(copiedOverlays, copyDstPage, 0, copyDeltaY, false);
        }
        const endSy = (sy + effNy * stepY) & 0x3ff;
        const endDy = (dy + effNy * stepY) & 0x3ff;
        const remNy = (ny - effNy) & 0x3ff;
        r[34] = endSy & 0xff;
        r[35] = (endSy >> 8) & 0x03;
        r[38] = endDy & 0xff;
        r[39] = (endDy >> 8) & 0x03;
        r[42] = remNy & 0xff;
        r[43] = (remNy >> 8) & 0x03;
        break;
      }
      case 0x0a: {
        // LMCM: Logical move VRAM to CPU (reads pixels via S#7)
        const nx = rawNx === 0 ? w : rawNx;
        const ny = rawNy === 0 ? 1024 : rawNy;
        this.vdpCmdTransfer = {
          kind: 'LMCM',
          lo,
          startX: sx,
          curX: sx,
          curY: sy,
          ix: 0,
          iy: 0,
          nx,
          ny,
          stepX,
          stepY,
        };
        this.vdpRegs[44] = this.readVdpCmdPixel(sx, sy);
        break;
      }
      case 0x0b: {
        // LMMC: Logical move CPU to VRAM (first pixel in R#44, subsequent pixels via R#44)
        const nx = rawNx === 0 ? w : rawNx;
        const ny = rawNy === 0 ? 1024 : rawNy;
        this.vdpCmdTransfer = {
          kind: 'LMMC',
          lo,
          startX: dx,
          curX: dx,
          curY: dy,
          ix: 0,
          iy: 0,
          nx,
          ny,
          stepX,
          stepY,
        };
        this.stepVdpCmdCpuWrite(clr);
        break;
      }
      case 0x0f: {
        // HMMC: High-speed move CPU to VRAM (first byte in R#44, subsequent bytes via R#44)
        const ppb = this.screenMode === 5 || this.screenMode === 7 ? 2 : this.screenMode === 6 ? 4 : 1;
        const alignMask = ~(ppb - 1);
        const alignedDx = dx & alignMask;
        const nx = rawNx === 0 ? w : Math.max(ppb, rawNx & alignMask);
        const ny = rawNy === 0 ? 1024 : rawNy;
        this.vdpCmdTransfer = {
          kind: 'HMMC',
          lo: 0,
          startX: alignedDx,
          curX: alignedDx,
          curY: dy,
          ix: 0,
          iy: 0,
          nx,
          ny,
          stepX,
          stepY,
        };
        this.stepVdpCmdCpuWrite(clr);
        break;
      }
      default:
        break;
    }
  }

  public fillVram(addr: number, count: number, val: number, use16KbMask = false): void {
    const mask = use16KbMask ? 0x3fff : this.getVramAddressMask();
    const len = Math.max(0, Math.min(0x20000, Math.floor(count)));
    const v = Math.floor(val) & 0xff;
    const raw = Math.floor(addr);
    let a = (raw < 0 ? raw & 0xffff : raw) & mask;
    this.vdpLatch = false;
    this.vdpRegs[14] = (a >> 14) & 0x07;
    for (let i = 0; i < len; i++) {
      this.vpoke(a, v);
      a = (a + 1) & mask;
    }
    this.vdpAddr = a;
  }

  public writeVramBlock(
    vramAddr: number,
    src: Uint8Array,
    srcAddr: number,
    count: number,
    use16KbMask = false
  ): void {
    const mask = use16KbMask ? 0x3fff : this.getVramAddressMask();
    const len = Math.max(0, Math.min(0x10000, Math.floor(count)));
    const raw = Math.floor(vramAddr);
    let va = (raw < 0 ? raw & 0xffff : raw) & mask;
    this.vdpLatch = false;
    this.vdpRegs[14] = (va >> 14) & 0x07;
    let sa = Math.floor(srcAddr) & 0xffff;
    for (let i = 0; i < len; i++) {
      this.vpoke(va, src[sa]);
      va = (va + 1) & mask;
      sa = (sa + 1) & 0xffff;
    }
    this.vdpAddr = va;
  }

  public readVramBlock(
    vramAddr: number,
    dst: Uint8Array,
    dstAddr: number,
    count: number,
    use16KbMask = false
  ): void {
    const mask = use16KbMask ? 0x3fff : this.getVramAddressMask();
    const len = Math.max(0, Math.min(0x10000, Math.floor(count)));
    const raw = Math.floor(vramAddr);
    let va = (raw < 0 ? raw & 0xffff : raw) & mask;
    this.vdpLatch = false;
    this.vdpRegs[14] = (va >> 14) & 0x07;
    let da = Math.floor(dstAddr) & 0xffff;
    for (let i = 0; i < len; i++) {
      dst[da] = this.vram[va];
      va = (va + 1) & mask;
      da = (da + 1) & 0xffff;
    }
    this.vdpReadAhead = this.vram[va];
    this.vdpAddr = va;
  }

  public copyVramBlock(srcAddr: number, dstAddr: number, count: number): void {
    const mask = this.getVramAddressMask();
    const len = Math.max(0, Math.min(0x20000, Math.floor(count)));
    if (len === 0) return;
    const rawSrc = Math.floor(srcAddr);
    const rawDst = Math.floor(dstAddr);
    let sa = (rawSrc < 0 ? rawSrc & 0xffff : rawSrc) & mask;
    let da = (rawDst < 0 ? rawDst & 0xffff : rawDst) & mask;
    const tmp = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      tmp[i] = this.vram[sa];
      sa = (sa + 1) & mask;
    }
    this.vdpLatch = false;
    this.vdpRegs[14] = (da >> 14) & 0x07;
    for (let i = 0; i < len; i++) {
      this.vpoke(da, tmp[i]);
      da = (da + 1) & mask;
    }
    this.vdpAddr = da;
  }

  private msxCodeToChar(code: number): string {
    const c = code & 0xff;
    if (c >= 0xa1 && c <= 0xdf) {
      return String.fromCharCode(0xff61 + (c - 0xa1));
    }
    const hira = MSX_CODE_TO_HIRAGANA[c];
    if (hira !== undefined) return hira;
    return String.fromCharCode(c);
  }

  /**
   * MSX BIOS CHPUT (&H00A2) / OUTDO (RST &H18): outputs a single MSX character code to the text screen.
   */
  public putCharCode(code: number): void {
    const c = code & 0xff;
    if (this.escState !== 0) {
      this.print(String.fromCharCode(c), false);
      return;
    }
    if (this.grphPending) {
      this.grphPending = false;
      if (c >= 0x40 && c <= 0x5f) {
        this.print(String.fromCharCode(1, c), false);
        return;
      }
    }
    if (c === 1) {
      this.grphPending = true;
      return;
    }
    if (c === 0 || c === 7) return;
    if (c === 10) {
      this.print('\n', false);
      return;
    }
    if (c === 13) {
      this.cursorX = 0;
      return;
    }
    if (c === 8) {
      if (this.cursorX > 0) this.cursorX--;
      return;
    }
    if (c === 9) {
      const nextTab = (Math.floor(this.cursorX / 8) + 1) * 8;
      if (nextTab >= this.textCols) {
        this.print('\n', false);
      } else {
        this.cursorX = nextTab;
      }
      return;
    }
    if (c === 11 || c === 12 || (c >= 27 && c <= 31)) {
      this.print(String.fromCharCode(c), false);
      return;
    }
    if (c < 32 || c === 127) return;
    this.print(this.msxCodeToChar(c), false);
  }

  public setSpritePattern(index: number, data: string): void {
    const is16 = this.spriteSize >= 2;
    const stride = is16 ? 32 : 8;
    const maxCount = is16 ? 64 : 256;
    const idx = ((Math.floor(index) % maxCount) + maxCount) % maxCount;
    const base = this.getSpritePatternBase() + idx * stride;
    this.vram.fill(0, base, base + stride);
    const len = Math.min(stride, data.length);
    for (let i = 0; i < len; i++) {
      this.vram[base + i] = toMsxCharCode(data[i]) & 0xff;
    }
  }

  public getSpritePattern(index: number): string {
    const is16 = this.spriteSize >= 2;
    const stride = is16 ? 32 : 8;
    const maxCount = is16 ? 64 : 256;
    const idx = ((Math.floor(index) % maxCount) + maxCount) % maxCount;
    const base = this.getSpritePatternBase() + idx * stride;
    let out = '';
    for (let i = 0; i < stride; i++) {
      out += String.fromCharCode(this.vram[(base + i) & 0x1ffff]);
    }
    return out;
  }

  public putSprite(
    plane: number,
    x?: number,
    y?: number,
    color?: number,
    pattern?: number
  ): void {
    const p = Math.floor(plane);
    if (p < 0 || p >= 32) return;
    const satBase = this.getSpriteAttrBase();
    const sentinelY = this.getSpriteEndSentinelY();
    const offscreenY = sentinelY + 1;
    // MSX BASIC PUT SPRITE clears the end-of-sprite-list sentinel (Y=208 in Mode 1, Y=216 in Mode 2)
    // on lower unused planes (0..p-1) by setting Y=sentinelY+1 (off-screen) so plane p renders.
    for (let i = 0; i < p; i++) {
      if (this.spritePlanes[i].y === sentinelY) {
        this.spritePlanes[i].y = offscreenY;
        this.vram[satBase + i * 4] = offscreenY;
      }
    }
    const sp = this.spritePlanes[p];
    if (x !== undefined && Number.isFinite(x)) {
      const ix = Math.floor(x);
      if (ix < 0 && ix >= -32) {
        sp.ec = true;
        sp.x = (ix + 32) & 0xff;
      } else {
        sp.ec = false;
        sp.x = ix & 0xff;
      }
    }
    if (y !== undefined && Number.isFinite(y)) {
      // TMS9918A / V9938 displays sprites at SAT_Y + 1, so MSX BASIC PUT SPRITE stores (y - 1) & 0xFF
      // (Y=0 -> 255 renders at scanline 0; Y=208 -> 207 hides only plane p without triggering Y=208 sentinel).
      sp.y = (Math.floor(y) - 1) & 0xff;
    }
    if (color !== undefined && Number.isFinite(color)) {
      sp.color = ((Math.floor(color) % 16) + 16) % 16;
      sp.colorSet = true;
    } else if (!sp.colorSet) {
      sp.color = this.fgColor & 0x0f;
    }
    if (pattern !== undefined && Number.isFinite(pattern)) {
      sp.pattern = ((Math.floor(pattern) % 256) + 256) % 256;
    }
    const entryBase = satBase + p * 4;
    this.vram[entryBase] = sp.y & 0xff;
    this.vram[entryBase + 1] = sp.x & 0xff;
    this.vram[entryBase + 2] = (this.spriteSize >= 2 ? (sp.pattern & 63) * 4 : sp.pattern) & 0xff;
    this.vram[entryBase + 3] = (sp.ec ? 0x80 : 0) | (sp.color & 0x0f);
    if (this.screenMode >= 4) {
      const sctBase = (this.getSpriteColorBase() + p * 16) & 0x1ffff;
      if (color !== undefined && Number.isFinite(color)) {
        const cByte = (sp.ec ? 0x80 : 0) | (sp.color & 0x0f);
        for (let row = 0; row < 16; row++) {
          this.vram[(sctBase + row) & 0x1ffff] = cByte;
        }
      } else if (x !== undefined && Number.isFinite(x)) {
        for (let row = 0; row < 16; row++) {
          const cur = this.vram[(sctBase + row) & 0x1ffff];
          this.vram[(sctBase + row) & 0x1ffff] = sp.ec ? cur | 0x80 : cur & 0x7f;
        }
      }
    }
    this.hasActiveSprites = true;
  }

  public setSpriteColorLineData(plane: number, colorBytes: number[]): void {
    const p = Math.floor(plane);
    if (p < 0 || p >= 32 || colorBytes.length === 0) return;
    if (this.screenMode >= 4) {
      const sctBase = (this.getSpriteColorBase() + p * 16) & 0x1ffff;
      for (let row = 0; row < 16; row++) {
        const b = colorBytes[row < colorBytes.length ? row : colorBytes.length - 1] & 0xff;
        this.vram[(sctBase + row) & 0x1ffff] = b;
      }
    }
    let firstCol = colorBytes[0] & 0x0f;
    if (firstCol === 0) {
      for (let i = 1; i < colorBytes.length; i++) {
        const c = colorBytes[i] & 0x0f;
        if (c !== 0) {
          firstCol = c;
          break;
        }
      }
    }
    const sp = this.spritePlanes[p];
    if (sp) {
      sp.color = firstCol;
      sp.colorSet = true;
    }
    this.hasActiveSprites = true;
  }

  public getSpritePosition(plane: number): { x: number; y: number } {
    const p = Math.floor(plane);
    if (p < 0 || p >= 32) return { x: 0, y: 0 };
    const sp = this.spritePlanes[p];
    return {
      x: sp.ec ? sp.x - 32 : sp.x,
      y: this.getEffectiveSpriteY(sp.y) + 1,
    };
  }

  private hasMode2SpriteColor(plane: number): boolean {
    const sctBase = (this.getSpriteColorBase() + (plane & 31) * 16) & 0x1ffff;
    const rowsPerSprite = this.spriteSize >= 2 ? 16 : 8;
    for (let row = 0; row < rowsPerSprite; row++) {
      const b = this.vram[(sctBase + row) & 0x1ffff];
      if ((b & 0x0f) !== 0 || (b & 0x40) !== 0) return true;
    }
    return false;
  }

  public isSpriteVisible(plane: number): boolean {
    const p = Math.floor(plane);
    if (p < 0 || p >= 32) return false;
    const sp = this.spritePlanes[p];
    const is16 = this.spriteSize >= 2;
    const mag = this.spriteSize === 1 || this.spriteSize === 3 ? 2 : 1;
    const size = (is16 ? 16 : 8) * mag;
    const vScroll = this.screenMode >= 5 ? (this.vdpRegs[23] & 0xff) : 0;
    const baseY = this.getEffectiveSpriteY((sp.y - vScroll) & 0xff) + 1;
    const sentinelY = this.getSpriteEndSentinelY();
    const visH = this.screenMode >= 5 ? this.gfxHeight : MSX_HEIGHT;
    const hasColor = this.screenMode >= 4 ? this.hasMode2SpriteColor(p) : sp.color !== 0;
    return hasColor && sp.y !== sentinelY && baseY < visH && baseY > -size;
  }

  private isWideChar(ch: string): boolean {
    if (MSX_NARROW_SYMBOLS.has(ch)) return false;
    if (!this.isKanjiBitmapTextActive() && (ch in MSX_HIRAGANA_MAP || ch in MSX_GRAPHIC_CHAR_MAP)) {
      return false;
    }
    const code = ch.charCodeAt(0);
    return code > 0xff && !(code >= 0xff61 && code <= 0xff9f);
  }

  private scrollUp(): void {
    this.scrollCount++;
    const startCol = this.marginX;
    const endCol = this.marginX + this.textCols;
    const ntBase = this.getActivePrintNameTableBase();
    const stride = this.getNameTableStride();
    const activeRows = Math.max(1, Math.min(MAX_CRTCNT, this.crtcnt));

    for (let r = 0; r < activeRows - 1; r++) {
      for (let c = startCol; c < endCol; c++) {
        const srcCell = this.textGrid[r + 1][c];
        this.textGrid[r][c] = srcCell;
        if (r < ROWS && c < stride) {
          if (r + 1 < ROWS) {
            this.vram[(ntBase + r * stride + c) & 0x3fff] =
              this.vram[(ntBase + (r + 1) * stride + c) & 0x3fff];
          } else {
            // Promoting offscreen row 24 (POKE &HF3B1,25) into bottom visible row 23
            this.vram[(ntBase + r * stride + c) & 0x3fff] =
              srcCell && !srcCell.wide ? (srcCell.vramCode ?? toMsxCharCode(srcCell.ch)) : 0x20;
          }
        }
      }
    }
    const bottomRow = activeRows - 1;
    for (let c = startCol; c < endCol; c++) {
      this.textGrid[bottomRow][c] = null;
      if (bottomRow < ROWS && c < stride) {
        this.vram[(ntBase + bottomRow * stride + c) & 0x3fff] = 0x20;
      }
    }

    this.cursorY = bottomRow;
    this.textGridVersion++;
  }

  /**
   * MSX ESC L: Insert blank line at cursorY, scrolling rows cursorY..ROWS-2 down by 1
   * within the active WIDTH window (preserving side margins/walls outside WIDTH).
   */
  private insertLineAt(row: number): void {
    const startRow = Math.max(0, Math.min(ROWS - 1, row));
    const startCol = this.marginX;
    const endCol = this.marginX + this.textCols;
    const ntBase = this.getActivePrintNameTableBase();
    const stride = this.getNameTableStride();

    for (let r = ROWS - 1; r > startRow; r--) {
      for (let c = startCol; c < endCol; c++) {
        this.textGrid[r][c] = this.textGrid[r - 1][c];
        if (c < stride) {
          this.vram[(ntBase + r * stride + c) & 0x3fff] =
            this.vram[(ntBase + (r - 1) * stride + c) & 0x3fff];
        }
      }
    }
    for (let c = startCol; c < endCol; c++) {
      this.textGrid[startRow][c] = null;
      if (c < stride) {
        this.vram[(ntBase + startRow * stride + c) & 0x3fff] = 0x20;
      }
    }
    this.cursorX = 0;
    this.textGridVersion++;
  }

  /**
   * MSX ESC M: Delete line at cursorY, scrolling rows cursorY+1..ROWS-1 up by 1
   * within the active WIDTH window (preserving side margins/walls outside WIDTH).
   */
  private deleteLineAt(row: number): void {
    const startRow = Math.max(0, Math.min(ROWS - 1, row));
    const startCol = this.marginX;
    const endCol = this.marginX + this.textCols;
    const ntBase = this.getActivePrintNameTableBase();
    const stride = this.getNameTableStride();

    for (let r = startRow; r < ROWS - 1; r++) {
      for (let c = startCol; c < endCol; c++) {
        this.textGrid[r][c] = this.textGrid[r + 1][c];
        if (c < stride) {
          this.vram[(ntBase + r * stride + c) & 0x3fff] =
            this.vram[(ntBase + (r + 1) * stride + c) & 0x3fff];
        }
      }
    }
    for (let c = startCol; c < endCol; c++) {
      this.textGrid[ROWS - 1][c] = null;
      if (c < stride) {
        this.vram[(ntBase + (ROWS - 1) * stride + c) & 0x3fff] = 0x20;
      }
    }
    this.cursorX = 0;
    this.textGridVersion++;
  }

  private scrollKanjiBitmapUp(rowPitch = 16): void {
    this.scrollCount++;
    const page = this.gfxPages[this.activePage];
    const w = this.gfxWidth;
    const h = this.gfxHeight;
    const bg = this.normalizeColorCode(this.bgColor);
    const shift = Math.max(1, Math.min(h, rowPitch));
    for (let y = 0; y < h - shift; y++) {
      const dstOff = y * w;
      const srcOff = (y + shift) * w;
      for (let x = 0; x < w; x++) {
        const px = page[srcOff + x];
        page[dstOff + x] = px;
        this.syncBitmapPixelToVram(this.activePage, x, y, px >= 0 ? px : bg);
      }
    }
    for (let y = h - shift; y < h; y++) {
      const dstOff = y * w;
      for (let x = 0; x < w; x++) {
        page[dstOff + x] = bg;
        this.syncBitmapPixelToVram(this.activePage, x, y, bg);
      }
    }
    this.scrollGraphicTextOverlaysUp(this.activePage, shift);
    this.scrollVectorLinesUp(this.activePage, shift);
  }

  /**
   * MSX2 Kanji-BASIC bitmap text renderer (CALL KANJI / KANJI 0..3 on SCREEN 5..12).
   * Draws 16x16 Kanji and 8x16 ANK glyphs directly into gfxPages[activePage] & 128KB VRAM
   * so LINE/COPY/CLS interact natively with printed text and coordinates match 16px rows.
   */
  private printKanjiBitmap(text: string, newline = true): void {
    const kanjiCols = Math.max(1, Math.floor(this.gfxWidth / 8));
    const kanjiRows = Math.max(1, Math.floor(this.gfxHeight / 16));
    const page = this.gfxPages[this.activePage];
    const pageH = this.getGfxPageHeight();
    const fg = this.normalizeColorCode(this.fgColor);
    const bg = this.normalizeColorCode(this.bgColor);
    const transparentBg = this.logOp.startsWith('T');
    let wrappedToNewLine = false;

    const putPixel = (px: number, py: number, color: number): void => {
      if (px < 0 || px >= this.gfxWidth || py < 0 || py >= pageH) return;
      page[py * this.gfxWidth + px] = color;
      this.syncBitmapPixelToVram(this.activePage, px, py, color);
    };

    for (const ch of text) {
      const code = ch.charCodeAt(0);

      if (this.escState !== 0) {
        wrappedToNewLine = false;
        if (this.escState === 1) {
          if (ch === 'Y') {
            this.escState = 2;
          } else if (ch === 'x') {
            this.escState = 4;
          } else if (ch === 'y') {
            this.escState = 5;
          } else if (code === 27) {
            this.escState = 1;
          } else {
            this.escState = 0;
            if (ch === 'E' || ch === 'j') {
              this.cls();
            } else if (ch === 'H') {
              this.cursorX = 0;
              this.cursorY = 0;
            } else if (ch === 'A') {
              this.cursorY = Math.max(0, this.cursorY - 1);
            } else if (ch === 'B') {
              this.cursorY = Math.min(kanjiRows - 1, this.cursorY + 1);
            } else if (ch === 'C') {
              if (this.cursorX < kanjiCols - 1) this.cursorX++;
            } else if (ch === 'D') {
              if (this.cursorX > 0) this.cursorX--;
            } else if (ch === 'K') {
              const py0 = this.cursorY * 16;
              const startX = this.cursorX * 8;
              this.invalidateGraphicTextOverlays(this.activePage, startX, py0, this.gfxWidth - startX, 16);
              this.invalidateVectorLinesInRect(this.activePage, startX, py0, this.gfxWidth - startX, 16);
              for (let y = py0; y < Math.min(pageH, py0 + 16); y++) {
                for (let x = startX; x < this.gfxWidth; x++) {
                  putPixel(x, y, bg);
                }
              }
            } else if (ch === 'l') {
              const py0 = this.cursorY * 16;
              this.invalidateGraphicTextOverlays(this.activePage, 0, py0, this.gfxWidth, 16);
              this.invalidateVectorLinesInRect(this.activePage, 0, py0, this.gfxWidth, 16);
              for (let y = py0; y < Math.min(pageH, py0 + 16); y++) {
                for (let x = 0; x < this.gfxWidth; x++) {
                  putPixel(x, y, bg);
                }
              }
              this.cursorX = 0;
            } else if (ch === 'J') {
              for (let r = this.cursorY; r < kanjiRows; r++) {
                const startX = r === this.cursorY ? this.cursorX * 8 : 0;
                const py0 = r * 16;
                this.invalidateGraphicTextOverlays(this.activePage, startX, py0, this.gfxWidth - startX, 16);
                this.invalidateVectorLinesInRect(this.activePage, startX, py0, this.gfxWidth - startX, 16);
                for (let y = py0; y < Math.min(pageH, py0 + 16); y++) {
                  for (let x = startX; x < this.gfxWidth; x++) {
                    putPixel(x, y, bg);
                  }
                }
              }
            }
          }
        } else if (this.escState === 2) {
          this.escYRow = Math.max(0, Math.min(kanjiRows - 1, toMsxCharCode(ch) - 32));
          this.cursorY = this.escYRow;
          this.escState = 3;
        } else if (this.escState === 3) {
          this.cursorY = this.escYRow;
          this.cursorX = Math.max(0, Math.min(kanjiCols - 1, toMsxCharCode(ch) - 32));
          this.escState = 0;
        } else if (this.escState === 4) {
          if (ch === '5') this.showCursor = false;
          this.escState = 0;
        } else if (this.escState === 5) {
          if (ch === '5') this.showCursor = true;
          this.escState = 0;
        }
        continue;
      }

      if (code === 27) {
        this.escState = 1;
        continue;
      }
      if (ch === '\n') {
        this.cursorX = 0;
        this.cursorY++;
        if (this.cursorY >= kanjiRows) {
          this.scrollKanjiBitmapUp(16);
          this.cursorY = kanjiRows - 1;
        }
        wrappedToNewLine = false;
        continue;
      }
      if (code === 13) {
        this.cursorX = 0;
        wrappedToNewLine = false;
        continue;
      }
      if (code === 11) {
        this.cursorX = 0;
        this.cursorY = 0;
        wrappedToNewLine = false;
        continue;
      }
      if (code === 12) {
        this.cls();
        wrappedToNewLine = false;
        continue;
      }
      if (code === 8) {
        this.cursorX = Math.max(0, this.cursorX - 1);
        wrappedToNewLine = false;
        continue;
      }
      if (code === 28) {
        this.cursorX++;
        if (this.cursorX >= kanjiCols) {
          this.cursorX = 0;
          this.cursorY = Math.min(kanjiRows - 1, this.cursorY + 1);
        }
        wrappedToNewLine = false;
        continue;
      }
      if (code === 29) {
        this.cursorX--;
        if (this.cursorX < 0) {
          this.cursorX = kanjiCols - 1;
          this.cursorY = Math.max(0, this.cursorY - 1);
        }
        wrappedToNewLine = false;
        continue;
      }
      if (code === 30) {
        this.cursorY = Math.max(0, this.cursorY - 1);
        wrappedToNewLine = false;
        continue;
      }
      if (code === 31) {
        this.cursorY = Math.min(kanjiRows - 1, this.cursorY + 1);
        wrappedToNewLine = false;
        continue;
      }

      const wide = this.isWideChar(ch);
      const span = wide ? 2 : 1;

      if (this.cursorY >= kanjiRows) {
        this.scrollKanjiBitmapUp(16);
        this.cursorY = kanjiRows - 1;
      }
      if (this.cursorX + span > kanjiCols) {
        this.cursorX = 0;
        this.cursorY++;
        if (this.cursorY >= kanjiRows) {
          this.scrollKanjiBitmapUp(16);
          this.cursorY = kanjiRows - 1;
        }
      }

      const px0 = this.cursorX * 8;
      const py0 = this.cursorY * 16;
      const cellW = wide ? 16 : 8;
      const prevOverlay = this.invalidateGraphicTextOverlays(this.activePage, px0, py0, cellW, 16);
      if (!transparentBg) {
        this.invalidateVectorLinesInRect(this.activePage, px0, py0, cellW, 16);
      }

      if (wide) {
        if (ch !== ' ' && ch !== '\u3000') {
          let bgPixels: Int16Array | null = null;
          if (transparentBg) {
            bgPixels =
              prevOverlay?.bgPixels && prevOverlay.w === 16 && prevOverlay.h === 16
                ? prevOverlay.bgPixels
                : this.captureGfxRectPixels(this.activePage, px0, py0, 16, 16);
          }
          this.pushGraphicTextOverlay({
            seq: this.nextOverlaySeq++,
            page: this.activePage,
            x: px0,
            y: py0,
            w: 16,
            h: 16,
            ch,
            fg,
            bg: transparentBg ? null : bg,
            isDakuten: false,
            bgPixels,
          });
        }
        const bitmap = this.getKanjiBitmap(ch);
        for (let row = 0; row < 16; row++) {
          const mask = bitmap[row];
          const py = py0 + row;
          if (py < 0 || py >= pageH) continue;
          for (let col = 0; col < 16; col++) {
            const bitSet = (mask & (0x8000 >> col)) !== 0;
            if (!bitSet && transparentBg) continue;
            putPixel(px0 + col, py, bitSet ? fg : bg);
          }
        }
      } else {
        const resolved = this.resolveHqOverlayChar(ch);
        if (resolved) {
          let bgPixels: Int16Array | null = null;
          if (transparentBg) {
            bgPixels =
              prevOverlay?.bgPixels && prevOverlay.w === 8 && prevOverlay.h === 16
                ? prevOverlay.bgPixels
                : this.captureGfxRectPixels(this.activePage, px0, py0, 8, 16);
          }
          this.pushGraphicTextOverlay({
            seq: this.nextOverlaySeq++,
            page: this.activePage,
            x: px0,
            y: py0,
            w: 8,
            h: 16,
            ch: resolved.hqChar,
            fg,
            bg: transparentBg ? null : bg,
            isDakuten: resolved.isDakuten,
            bgPixels,
          });
        }
        const glyph = this.getGlyphBitmap(ch);
        for (let row = 0; row < 8; row++) {
          const patByte = glyph[row];
          for (let col = 0; col < 8; col++) {
            const bitSet = (patByte & (0x80 >> col)) !== 0;
            if (!bitSet && transparentBg) continue;
            const c = bitSet ? fg : bg;
            putPixel(px0 + col, py0 + row * 2, c);
            putPixel(px0 + col, py0 + row * 2 + 1, c);
          }
        }
      }

      this.cursorX += span;
      if (this.cursorX >= kanjiCols) {
        this.cursorX = 0;
        this.cursorY++;
        wrappedToNewLine = true;
      } else {
        wrappedToNewLine = false;
      }
    }

    if (text.length > 0) {
      this.lastPrintWrapped = wrappedToNewLine;
    }

    if (newline) {
      if (!this.lastPrintWrapped) {
        this.cursorX = 0;
        this.cursorY++;
      }
      this.lastPrintWrapped = false;
      if (this.cursorY >= kanjiRows) {
        this.scrollKanjiBitmapUp(16);
        this.cursorY = kanjiRows - 1;
      }
    } else if (this.cursorY >= kanjiRows) {
      this.cursorY = kanjiRows - 1;
    }
  }

  public print(text: string, newline = true): void {
    if (newline) {
      this.outputHistory.push(text);
    } else if (this.outputHistory.length > 0) {
      this.outputHistory[this.outputHistory.length - 1] += text;
    } else {
      this.outputHistory.push(text);
    }

    if (this.isKanjiBitmapTextActive()) {
      this.printKanjiBitmap(text, newline);
      return;
    }

    const effectiveText = normalizeTextForMsxVram(text);
    const ntBase = this.getActivePrintNameTableBase();
    const stride = this.getNameTableStride();
    const activeRows = Math.max(1, Math.min(MAX_CRTCNT, this.crtcnt));
    let wrappedToNewLine = false;

    for (const ch of effectiveText) {
      const code = ch.charCodeAt(0);

      // Handle MSX VT52/BIOS ESC escape sequences (ESC Y <row> <col>, ESC L/M/E/j/H/J/K/l/A/B/C/D/x/y)
      if (this.escState !== 0) {
        wrappedToNewLine = false;
        if (this.escState === 1) {
          if (ch === 'Y') {
            this.escState = 2;
          } else if (ch === 'x') {
            this.escState = 4;
          } else if (ch === 'y') {
            this.escState = 5;
          } else if (code === 27) {
            this.escState = 1;
          } else {
            this.escState = 0;
            if (ch === 'L') {
              this.insertLineAt(this.cursorY);
            } else if (ch === 'M') {
              this.deleteLineAt(this.cursorY);
            } else if (ch === 'E' || ch === 'j') {
              this.cls();
            } else if (ch === 'H') {
              this.cursorX = 0;
              this.cursorY = 0;
            } else if (ch === 'A') {
              this.cursorY = Math.max(0, this.cursorY - 1);
            } else if (ch === 'B') {
              this.cursorY = Math.min(activeRows - 1, this.cursorY + 1);
            } else if (ch === 'C') {
              if (this.cursorX < this.textCols - 1) this.cursorX++;
            } else if (ch === 'D') {
              if (this.cursorX > 0) this.cursorX--;
            } else if (ch === 'K') {
              if (this.cursorY >= 0 && this.cursorY < activeRows) {
                const endCol = this.marginX + this.textCols;
                for (let c = this.marginX + this.cursorX; c < endCol; c++) {
                  this.textGrid[this.cursorY][c] = null;
                  if (this.cursorY < ROWS && c < stride) {
                    this.vram[(ntBase + this.cursorY * stride + c) & 0x3fff] = 0x20;
                  }
                }
                this.textGridVersion++;
              }
            } else if (ch === 'l') {
              if (this.cursorY >= 0 && this.cursorY < activeRows) {
                const endCol = this.marginX + this.textCols;
                for (let c = this.marginX; c < endCol; c++) {
                  this.textGrid[this.cursorY][c] = null;
                  if (this.cursorY < ROWS && c < stride) {
                    this.vram[(ntBase + this.cursorY * stride + c) & 0x3fff] = 0x20;
                  }
                }
                this.textGridVersion++;
              }
              this.cursorX = 0;
            } else if (ch === 'J') {
              const endCol = this.marginX + this.textCols;
              for (let r = Math.max(0, this.cursorY); r < activeRows; r++) {
                const startCol = r === this.cursorY ? this.marginX + this.cursorX : this.marginX;
                for (let c = startCol; c < endCol; c++) {
                  this.textGrid[r][c] = null;
                  if (r < ROWS && c < stride) {
                    this.vram[(ntBase + r * stride + c) & 0x3fff] = 0x20;
                  }
                }
              }
              this.textGridVersion++;
            }
          }
        } else if (this.escState === 2) {
          this.escYRow = Math.max(0, Math.min(activeRows - 1, toMsxCharCode(ch) - 32));
          this.cursorY = this.escYRow;
          this.escState = 3;
        } else if (this.escState === 3) {
          this.cursorY = this.escYRow;
          this.cursorX = Math.max(0, Math.min(this.textCols - 1, toMsxCharCode(ch) - 32));
          this.escState = 0;
        } else if (this.escState === 4) {
          if (ch === '5') this.showCursor = false;
          this.escState = 0;
        } else if (this.escState === 5) {
          if (ch === '5') this.showCursor = true;
          this.escState = 0;
        }
        continue;
      }

      // Handle MSX BIOS graphic character escape prefix (CHR$(1) + CHR$(&H40..&H5F) -> VRAM 0x00..0x1F)
      let forcedVramCode: number | null = null;
      if (this.grphPending) {
        this.grphPending = false;
        if (code >= 0x40 && code <= 0x5f) {
          forcedVramCode = code - 0x40;
        }
      } else if (code === 1) {
        this.grphPending = true;
        continue;
      }

      if (forcedVramCode === null) {
        if (code === 27) {
          this.escState = 1;
          continue;
        }

        if (ch === '\n') {
          this.cursorX = 0;
          this.cursorY++;
          if (this.cursorY >= activeRows) this.scrollUp();
          wrappedToNewLine = false;
          continue;
        }
        // MSX control characters
        if (code === 28) {
          // Cursor right (wraps to next row)
          this.cursorX++;
          if (this.cursorX >= this.textCols) {
            this.cursorX = 0;
            this.cursorY = Math.min(activeRows - 1, this.cursorY + 1);
          }
          wrappedToNewLine = false;
          continue;
        }
        if (code === 29) {
          // Cursor left
          this.cursorX--;
          if (this.cursorX < 0) {
            this.cursorX = this.textCols - 1;
            this.cursorY = Math.max(0, this.cursorY - 1);
          }
          wrappedToNewLine = false;
          continue;
        }
        if (code === 30) {
          // Cursor up
          this.cursorY = Math.max(0, this.cursorY - 1);
          wrappedToNewLine = false;
          continue;
        }
        if (code === 31) {
          // Cursor down
          this.cursorY = Math.min(activeRows - 1, this.cursorY + 1);
          wrappedToNewLine = false;
          continue;
        }
        if (code === 11) {
          this.cursorX = 0;
          this.cursorY = 0;
          wrappedToNewLine = false;
          continue;
        }
        if (code === 12) {
          this.cls();
          wrappedToNewLine = false;
          continue;
        }
        if (code === 13) {
          this.cursorX = 0;
          wrappedToNewLine = false;
          continue;
        }
      }

      const displayCh =
        forcedVramCode !== null ? this.msxCodeToChar(forcedVramCode) : ch;
      const wide = forcedVramCode !== null ? false : this.isWideChar(ch);
      const span = wide ? 2 : 1;

      if (this.cursorY >= activeRows) {
        this.scrollUp();
      }
      if (this.cursorX + span > this.textCols) {
        this.cursorX = 0;
        this.cursorY++;
        if (this.cursorY >= activeRows) this.scrollUp();
      }

      const vramCol = this.marginX + this.cursorX;
      const vramCode = !wide ? (forcedVramCode !== null ? forcedVramCode : toMsxCharCode(ch)) : undefined;
      this.textGrid[this.cursorY][vramCol] = {
        ch: displayCh,
        fg: this.fgColor,
        wide,
        vramCode,
      };
      if (wide && vramCol + 1 < stride) {
        this.textGrid[this.cursorY][vramCol + 1] = null;
      }
      this.textGridVersion++;

      // Sync to active VRAM Name Table (SCREEN 0: 40/80 cols at &H0000, SCREEN 1: 32 cols at &H1800)
      if (
        (this.screenMode === 0 || this.screenMode === 1) &&
        !wide &&
        vramCode !== undefined &&
        vramCol < stride &&
        this.cursorY < ROWS
      ) {
        this.vram[(ntBase + this.cursorY * stride + vramCol) & 0x3fff] = vramCode;
      }

      this.cursorX += span;
      if (this.cursorX >= this.textCols) {
        this.cursorX = 0;
        this.cursorY++;
        wrappedToNewLine = true;
      } else {
        wrappedToNewLine = false;
      }
    }

    if (effectiveText.length > 0) {
      this.lastPrintWrapped = wrappedToNewLine;
    }

    if (newline) {
      if (!this.lastPrintWrapped) {
        this.cursorX = 0;
        this.cursorY++;
      }
      this.lastPrintWrapped = false;
      if (this.cursorY >= activeRows) this.scrollUp();
    } else if (this.cursorY >= activeRows) {
      // Clamp without scrolling when semicolon suppresses newline at bottom-right
      this.cursorY = activeRows - 1;
    }
  }

  /**
   * MSX BASIC PRINT comma (,) tab zone advancement:
   * Advances to the next 14-column tab stop if another full 14-column zone fits
   * within WIDTH (nextStop + 14 <= textCols); otherwise moves to column 0 of the next line.
   */
  public tabNextZone(): void {
    const ZONE_W = 14;
    const activeRows = Math.max(1, Math.min(MAX_CRTCNT, this.crtcnt));
    const nextStop = (Math.floor(this.cursorX / ZONE_W) + 1) * ZONE_W;
    if (nextStop + ZONE_W <= this.textCols) {
      const spaces = nextStop - this.cursorX;
      if (spaces > 0) {
        this.print(' '.repeat(spaces), false);
      }
      this.lastPrintWrapped = false;
    } else {
      this.cursorX = 0;
      this.cursorY++;
      if (this.cursorY >= activeRows) {
        if (this.isKanjiBitmapTextActive()) {
          this.scrollKanjiBitmapUp(16);
          this.cursorY = activeRows - 1;
        } else {
          this.scrollUp();
        }
      }
      this.lastPrintWrapped = false;
      this.outputHistory.push('');
    }
  }

  /**
   * Ends a PRINT statement without trailing ';' or ',', suppressing an extra newline
   * if the previous printed character already wrapped to the next line.
   */
  public endPrintLine(): void {
    const activeRows = Math.max(1, Math.min(MAX_CRTCNT, this.crtcnt));
    if (!this.lastPrintWrapped) {
      this.cursorX = 0;
      this.cursorY++;
    }
    this.lastPrintWrapped = false;
    if (this.cursorY >= activeRows) {
      if (this.isKanjiBitmapTextActive()) {
        this.scrollKanjiBitmapUp(16);
        this.cursorY = activeRows - 1;
      } else {
        this.scrollUp();
      }
    }
    this.outputHistory.push('');
  }

  public printLine(text: string): void {
    this.print(text, true);
  }

  private glyphCanvas: HTMLCanvasElement | null = null;
  private glyphCtx: CanvasRenderingContext2D | null = null;

  private getGlyphBitmap(ch: string, forcedMsxCode: number | null = null): number[] {
    if (forcedMsxCode === null && ch === ' ') return [0, 0, 0, 0, 0, 0, 0, 0];
    if (forcedMsxCode !== null || isMsx8BitChar(ch)) {
      const code = forcedMsxCode !== null ? forcedMsxCode & 0xff : toMsxCharCode(ch);
      if (code >= 0 && code < 256) {
        // Only SCREEN 0 and SCREEN 1 store a character font table in VRAM.
        // In SCREEN 2/3/4, VRAM 0x0000..0x17FF holds bitmap graphics (PGT), so GRP: text
        // must read from the MSX ROM font (CGTABL / BUILTIN_FONT_ROWS) like real MSX BIOS GRPPRT.
        if (this.screenMode === 0 || this.screenMode === 1) {
          const rows = [0, 0, 0, 0, 0, 0, 0, 0];
          let hasPixels = false;
          const fontBase = this.screenMode === 0 ? (this.textCols > 40 ? 0x1000 : 0x0800) : 0x0000;
          for (let r = 0; r < 8; r++) {
            const b = this.vram[(fontBase + code * 8 + r) & 0x3fff];
            rows[r] = b;
            if (b !== 0) hasPixels = true;
          }
          if (hasPixels) return rows;
        }
        const builtin = this.getBuiltinFontRows(code);
        if (builtin) return builtin.slice();
      }
    }
    // Fallback rasterization for characters not in the built-in 8x8 VRAM font (e.g. kana/kanji)
    if (!this.glyphCanvas) {
      this.glyphCanvas = document.createElement('canvas');
      this.glyphCanvas.width = 8;
      this.glyphCanvas.height = 8;
      this.glyphCtx = this.glyphCanvas.getContext('2d', { willReadFrequently: true });
    }
    const gctx = this.glyphCtx;
    if (!gctx) return [0, 0, 0, 0, 0, 0, 0, 0];
    gctx.clearRect(0, 0, 8, 8);
    gctx.fillStyle = '#ffffff';
    gctx.textBaseline = 'top';
    gctx.font = '7px "Hiragino Kaku Gothic ProN", "Yu Gothic", "Meiryo", sans-serif';
    gctx.fillText(ch, 0, 0, 8);
    const img = gctx.getImageData(0, 0, 8, 8).data;
    const rows = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let r = 0; r < 8; r++) {
      let byte = 0;
      for (let c = 0; c < 8; c++) {
        if (img[(r * 8 + c) * 4 + 3] >= 96) {
          byte |= 0x80 >> c;
        }
      }
      rows[r] = byte;
    }
    return rows;
  }

  private getGfxPageHeight(): number {
    return this.screenMode >= 5 ? 256 : this.gfxHeight;
  }

  public getLogOpCode(): number {
    switch (this.logOp) {
      case 'PSET': return 0;
      case 'AND': return 1;
      case 'OR': return 2;
      case 'XOR': return 3;
      case 'PRESET': return 4;
      case 'TPSET': return 8;
      case 'TAND': return 9;
      case 'TOR': return 10;
      case 'TXOR': return 11;
      case 'TPRESET': return 12;
      default: return 0;
    }
  }

  public setLogOpCode(code: number): void {
    const c = Math.floor(code) & 0x0f;
    switch (c) {
      case 1: this.logOp = 'AND'; break;
      case 2: this.logOp = 'OR'; break;
      case 3: this.logOp = 'XOR'; break;
      case 4: this.logOp = 'PRESET'; break;
      case 8: this.logOp = 'TPSET'; break;
      case 9: this.logOp = 'TAND'; break;
      case 10: this.logOp = 'TOR'; break;
      case 11: this.logOp = 'TXOR'; break;
      case 12: this.logOp = 'TPRESET'; break;
      default: this.logOp = 'PSET'; break;
    }
  }

  /**
   * MSX BASIC GRP: device text output (OPEN "GRP:" AS #n / PRINT #n, ...).
   * Draws 8x8 font glyphs at the current graphics cursor (lastGfxX, lastGfxY)
   * using the current foreground color (FORCLR) and MSX2 logical operation (LOGOPR).
   * In SCREEN 3 (multicolor 64x48 blocks of 4x4 px), each font dot is 4x4 pixels (32x32 per char).
   */
  public printGraphic(text: string, newline = true): void {
    const useKanjiGrp = this.isKanjiBitmapTextActive();
    const normalized = useKanjiGrp ? text : normalizeTextForMsxVram(text);
    if (newline) {
      this.outputHistory.push(normalized);
    } else if (this.outputHistory.length > 0) {
      this.outputHistory[this.outputHistory.length - 1] += normalized;
    } else {
      this.outputHistory.push(normalized);
    }

    const pixelStep = this.screenMode === 3 ? 4 : 1;
    const charW = 8 * pixelStep;
    const charH = (useKanjiGrp ? 16 : 8) * pixelStep;
    const pageH = this.getGfxPageHeight();
    const color = this.normalizeColorCode(this.fgColor);
    const page = this.gfxPages[this.activePage];
    const op = this.logOp;

    let gx = Math.round(this.lastGfxX);
    let gy = Math.round(this.lastGfxY);

    for (const ch of normalized) {
      const code = ch.charCodeAt(0);
      // Handle MSX BIOS graphic character escape prefix (CHR$(1) + CHR$(&H40..&H5F) -> 0x00..0x1F)
      let forcedMsxCode: number | null = null;
      if (this.grphPending) {
        this.grphPending = false;
        if (code >= 0x40 && code <= 0x5f) {
          forcedMsxCode = code - 0x40;
        }
      } else if (code === 1) {
        this.grphPending = true;
        continue;
      }

      if (forcedMsxCode === null) {
        if (code === 13) {
          gx = 0;
          continue;
        }
        if (code === 10) {
          gx = 0;
          gy += charH;
          if (gy >= pageH) gy = 0;
          continue;
        }
        if (code === 11) {
          gx = 0;
          gy = 0;
          continue;
        }
        if (code === 8) {
          gx = Math.max(0, gx - charW);
          continue;
        }
      }

      const wide = forcedMsxCode === null && useKanjiGrp && this.isWideChar(ch);
      const stepW = wide ? 16 : charW;
      if (gx + stepW > this.gfxWidth && gx > 0) {
        gx = 0;
        gy += wide ? 16 : charH;
        if (gy >= pageH) gy = 0;
      }

      const skipZeroBits = op.startsWith('T') || op === 'OR' || op === 'XOR';
      const zeroBitColor = this.screenMode >= 5 ? 0 : this.bgColor;
      const stepH = wide ? 16 : 8 * pixelStep;
      const canOverlayOp = op === 'PSET' || op === 'TPSET' || op === 'OR' || op === 'TOR';
      const isTransparentOp = op === 'TPSET' || op === 'OR' || op === 'TOR';
      const prevOverlay = this.invalidateGraphicTextOverlays(
        this.activePage,
        gx,
        gy,
        stepW,
        stepH
      );
      if (!isTransparentOp) {
        this.invalidateVectorLinesInRect(this.activePage, gx, gy, stepW, stepH);
      }

      if (wide) {
        if (canOverlayOp && !(op.startsWith('T') && color === 0) && ch !== ' ' && ch !== '\u3000') {
          let bgPixels: Int16Array | null = null;
          if (isTransparentOp) {
            bgPixels =
              prevOverlay?.bgPixels && prevOverlay.w === 16 && prevOverlay.h === 16
                ? prevOverlay.bgPixels
                : this.captureGfxRectPixels(this.activePage, gx, gy, 16, 16);
          }
          this.pushGraphicTextOverlay({
            seq: this.nextOverlaySeq++,
            page: this.activePage,
            x: gx,
            y: gy,
            w: 16,
            h: 16,
            ch,
            fg: color,
            bg: isTransparentOp ? null : zeroBitColor,
            isDakuten: false,
            bgPixels,
          });
        }
        const bitmap = this.getKanjiBitmap(ch);
        for (let row = 0; row < 16; row++) {
          const mask = bitmap[row];
          if (mask === 0 && skipZeroBits) continue;
          const py = gy + row;
          if (py < 0 || py >= pageH) continue;
          const rowOff = py * this.gfxWidth;
          for (let col = 0; col < 16; col++) {
            const bitSet = (mask & (0x8000 >> col)) !== 0;
            if (!bitSet && skipZeroBits) continue;
            const px = gx + col;
            if (px < 0 || px >= this.gfxWidth) continue;
            const idx = rowOff + px;
            this.applyLogicalPixel(page, idx, bitSet ? color : zeroBitColor, op);
            this.syncBitmapPixelToVram(
              this.activePage,
              px,
              py,
              page[idx] >= 0 ? page[idx] : this.bgColor
            );
          }
        }
        gx += 16;
        continue;
      }

      if (canOverlayOp && !(op.startsWith('T') && color === 0) && (forcedMsxCode !== null || ch !== ' ')) {
        const resolved = this.resolveHqOverlayChar(ch, forcedMsxCode);
        if (resolved) {
          let bgPixels: Int16Array | null = null;
          if (isTransparentOp) {
            bgPixels =
              prevOverlay?.bgPixels && prevOverlay.w === charW && prevOverlay.h === stepH
                ? prevOverlay.bgPixels
                : this.captureGfxRectPixels(this.activePage, gx, gy, charW, stepH);
          }
          this.pushGraphicTextOverlay({
            seq: this.nextOverlaySeq++,
            page: this.activePage,
            x: gx,
            y: gy,
            w: charW,
            h: stepH,
            ch: resolved.hqChar,
            fg: color,
            bg: isTransparentOp ? null : zeroBitColor,
            isDakuten: resolved.isDakuten,
            bgPixels,
          });
        }
      }

      const glyph = this.getGlyphBitmap(ch, forcedMsxCode);
      for (let row = 0; row < 8; row++) {
        const patByte = glyph[row];
        if (patByte === 0 && skipZeroBits) continue;
        for (let col = 0; col < 8; col++) {
          const bitSet = (patByte & (0x80 >> col)) !== 0;
          if (!bitSet && skipZeroBits) continue;
          const srcColor = bitSet ? color : zeroBitColor;
          const px = gx + col * pixelStep;
          const py = gy + row * pixelStep;
          if (px < 0 || px >= this.gfxWidth || py < 0 || py >= pageH) continue;
          if (pixelStep === 4) {
            const bx = px & ~3;
            const by = py & ~3;
            const maxDy = Math.min(4, pageH - by);
            const maxDx = Math.min(4, this.gfxWidth - bx);
            for (let dy = 0; dy < maxDy; dy++) {
              const rowOff = (by + dy) * this.gfxWidth + bx;
              for (let dx = 0; dx < maxDx; dx++) {
                this.applyLogicalPixel(page, rowOff + dx, srcColor, op);
              }
            }
          } else {
            const idx = py * this.gfxWidth + px;
            this.applyLogicalPixel(page, idx, srcColor, op);
            if (this.screenMode >= 5) {
              this.syncBitmapPixelToVram(
                this.activePage,
                px,
                py,
                page[idx] >= 0 ? page[idx] : this.bgColor
              );
            }
          }
        }
      }

      gx += charW;
    }

    if (newline) {
      gx = 0;
      gy += charH;
      if (gy >= pageH) gy = 0;
    }

    this.lastGfxX = gx;
    this.lastGfxY = gy;
  }

  /**
   * MSX1/MSX2 BIOS GRPPRT (&H008D Main ROM / &H0089 Sub-ROM):
   * Plots a single 8x8 MSX ROM font character code at (x, y) onto the active graphics page
   * using the given color (ATRBYT) and MSX2 logical operation (LOGOPR).
   * Only 1-bits of the glyph are drawn so existing background graphics remain intact.
   * Returns the updated graphic cursor { x, y }.
   */
  public putGraphicCharCode(
    x: number,
    y: number,
    charCode: number,
    color: number,
    op: LogicalOp = 'PSET',
    rawGlyph = false
  ): { x: number; y: number } {
    const code = charCode & 0xff;
    const pixelStep = this.screenMode === 3 ? 4 : 1;
    const charW = 8 * pixelStep;
    const charH = 8 * pixelStep;
    const pageH = this.getGfxPageHeight();
    let gx = Math.round(x);
    let gy = Math.round(y);

    if (!rawGlyph) {
      if (code === 0x0d) {
        gx = 0;
        this.lastGfxX = gx;
        this.lastGfxY = gy;
        return { x: gx, y: gy };
      }
      if (code === 0x0a) {
        gy += charH;
        if (gy >= pageH) gy = 0;
        this.lastGfxX = gx;
        this.lastGfxY = gy;
        return { x: gx, y: gy };
      }
      if (code === 0x0b) {
        gx = 0;
        gy = 0;
        this.lastGfxX = gx;
        this.lastGfxY = gy;
        return { x: gx, y: gy };
      }
      if (code === 0x08) {
        gx = Math.max(0, gx - charW);
        this.lastGfxX = gx;
        this.lastGfxY = gy;
        return { x: gx, y: gy };
      }
      if (code === 0x09) {
        const tabStep = charW * 8;
        gx = (Math.floor(gx / tabStep) + 1) * tabStep;
        if (gx >= this.gfxWidth) {
          gx = 0;
          gy += charH;
          if (gy >= pageH) gy = 0;
        }
        this.lastGfxX = gx;
        this.lastGfxY = gy;
        return { x: gx, y: gy };
      }
      if (code < 0x20) {
        this.lastGfxX = gx;
        this.lastGfxY = gy;
        return { x: gx, y: gy };
      }
    }

    if (gx + charW > this.gfxWidth && gx > 0) {
      gx = 0;
      gy += charH;
      if (gy >= pageH) gy = 0;
    }

    const c = this.normalizeColorCode(color);
    const page = this.gfxPages[this.activePage];
    const glyph = this.getBuiltinFontRows(code);

    this.invalidateGraphicTextOverlays(this.activePage, gx, gy, charW, charH);

    if (glyph) {
      for (let row = 0; row < 8; row++) {
        const patByte = glyph[row];
        if (patByte === 0) continue;
        for (let col = 0; col < 8; col++) {
          if ((patByte & (0x80 >> col)) === 0) continue;
          const px = gx + col * pixelStep;
          const py = gy + row * pixelStep;
          if (px < 0 || px >= this.gfxWidth || py < 0 || py >= pageH) continue;
          if (pixelStep === 4) {
            const bx = px & ~3;
            const by = py & ~3;
            const maxDy = Math.min(4, pageH - by);
            const maxDx = Math.min(4, this.gfxWidth - bx);
            for (let dy = 0; dy < maxDy; dy++) {
              const rowOff = (by + dy) * this.gfxWidth + bx;
              for (let dx = 0; dx < maxDx; dx++) {
                this.applyLogicalPixel(page, rowOff + dx, c, op);
              }
            }
          } else {
            const idx = py * this.gfxWidth + px;
            this.applyLogicalPixel(page, idx, c, op);
            if (this.screenMode >= 5) {
              this.syncBitmapPixelToVram(
                this.activePage,
                px,
                py,
                page[idx] >= 0 ? page[idx] : this.bgColor
              );
            }
          }
        }
      }
    }

    gx += charW;
    if (gx >= this.gfxWidth) {
      gx = 0;
      gy += charH;
      if (gy >= pageH) gy = 0;
    }
    this.lastGfxX = gx;
    this.lastGfxY = gy;
    return { x: gx, y: gy };
  }

  private kanjiCanvas: HTMLCanvasElement | null = null;
  private kanjiCtx: CanvasRenderingContext2D | null = null;
  private kanjiBitmapCache = new Map<string, Uint16Array>();
  private eucJpDecoder: TextDecoder | null = null;
  private shiftJisDecoder: TextDecoder | null = null;

  /**
   * Decodes a 16-bit MSX Kanji ROM / JIS X 0208 / Shift-JIS code into a Unicode character.
   * Returns '' for unassigned or control/blank codes (such as &H2340 or &H230C).
   */
  public decodeKanjiCode(code: number): string {
    const c = Math.floor(code) & 0xffff;
    if (c === 0) return '';

    // Single-byte ASCII printable or MSX 8-bit kanji/kana fallback
    if (c < 0x100) {
      if (c >= 0x20 && c <= 0x7e) return String.fromCharCode(c);
      const msxCh = MSX_HQ_REPLACEABLE_CHAR[c];
      if (msxCh) return msxCh;
      return '';
    }

    const hi = (c >> 8) & 0xff;
    const lo = c & 0xff;

    // JIS X 0208 (0x2121..0x747E) -> decode via EUC-JP (hi | 0x80, lo | 0x80)
    if (hi >= 0x21 && hi <= 0x7e && lo >= 0x21 && lo <= 0x7e) {
      if (hi === 0x21 && lo === 0x21) return ''; // Full-width space
      // JIS row 0x23: strictly 0-9 (0x30..0x39), A-Z (0x41..0x5A), a-z (0x61..0x7A);
      // 0x2340 and other unassigned slots are blank in MSX Kanji ROM.
      if (hi === 0x23) {
        if (
          (lo >= 0x30 && lo <= 0x39) ||
          (lo >= 0x41 && lo <= 0x5a) ||
          (lo >= 0x61 && lo <= 0x7a)
        ) {
          return String.fromCharCode(lo - 0x20 + 0xff00);
        }
        return '';
      }
      if (typeof TextDecoder !== 'undefined') {
        try {
          if (!this.eucJpDecoder) {
            this.eucJpDecoder = new TextDecoder('euc-jp', { fatal: true });
          }
          const decoded = this.eucJpDecoder.decode(new Uint8Array([hi | 0x80, lo | 0x80]));
          if (decoded && decoded !== '\ufffd') return decoded;
        } catch {
          return '';
        }
      }
      return '';
    }

    // Shift-JIS (lead 0x81..0x9F or 0xE0..0xFC, trail 0x40..0x7E or 0x80..0xFC)
    if (
      ((hi >= 0x81 && hi <= 0x9f) || (hi >= 0xe0 && hi <= 0xfc)) &&
      ((lo >= 0x40 && lo <= 0x7e) || (lo >= 0x80 && lo <= 0xfc))
    ) {
      if (hi === 0x81 && lo === 0x40) return ''; // Full-width space
      if (typeof TextDecoder !== 'undefined') {
        try {
          if (!this.shiftJisDecoder) {
            this.shiftJisDecoder = new TextDecoder('shift_jis', { fatal: true });
          }
          const decoded = this.shiftJisDecoder.decode(new Uint8Array([hi, lo]));
          if (decoded && decoded !== '\ufffd') return decoded;
        } catch {
          return '';
        }
      }
    }

    return '';
  }

  /**
   * Rasterizes a single character into a crisp 16x16 1-bit bitmap (16 rows of 16-bit masks, MSB=left).
   */
  private getKanjiBitmap(ch: string): Uint16Array {
    const cached = this.kanjiBitmapCache.get(ch);
    if (cached) return cached;

    const rows = new Uint16Array(16);
    if (!ch || ch === ' ' || ch === '\u3000') {
      this.kanjiBitmapCache.set(ch, rows);
      return rows;
    }

    if (!this.kanjiCanvas) {
      this.kanjiCanvas = document.createElement('canvas');
      this.kanjiCanvas.width = 16;
      this.kanjiCanvas.height = 16;
      this.kanjiCtx = this.kanjiCanvas.getContext('2d', { willReadFrequently: true });
    }
    const kctx = this.kanjiCtx;
    if (!kctx) return rows;

    kctx.clearRect(0, 0, 16, 16);
    kctx.fillStyle = '#ffffff';
    kctx.textAlign = 'center';
    kctx.textBaseline = 'middle';
    kctx.font =
      '15px "MS Gothic", "Noto Sans JP", "IPAGothic", "Hiragino Kaku Gothic ProN", "Yu Gothic", "Meiryo", "Unifont-JP", monospace';
    kctx.fillText(ch, 8, 8.5, 16);

    const img = kctx.getImageData(0, 0, 16, 16).data;
    let hasInk = false;
    for (let r = 0; r < 16; r++) {
      let mask = 0;
      for (let c = 0; c < 16; c++) {
        if (img[(r * 16 + c) * 4 + 3] >= 64) {
          mask |= 0x8000 >> c;
        }
      }
      rows[r] = mask;
      if (mask !== 0) hasInk = true;
    }

    if (!hasInk) {
      // Fallback 16x16 hollow box if the host font lacks this glyph
      rows[0] = 0x7ffe;
      for (let r = 1; r < 15; r++) rows[r] = 0x4002;
      rows[15] = 0x7ffe;
    }

    this.kanjiBitmapCache.set(ch, rows);
    return rows;
  }

  /**
   * Reads a single byte from the 128KB MSX Kanji ROM (JIS Level 1 via &HD8/&HD9, JIS Level 2 via &HDA/&HDB).
   * Each 16x16 character occupies 32 bytes arranged in four 8x8 VDP quadrants (0=TL, 1=TR, 2=BL, 3=BR).
   *
   * Real MSX2 JIS1 Kanji ROM (4096 chars = &H000..&HFFF) layout:
   * - &H000..&H05F (&H00000..&H00BFF): 8x16 half-width ASCII (&H20..&H7F) in left 8px (Q0+Q2; Q1/Q3=0)
   * - &H060..&H0BF (&H00C00..&H017FF): JIS Row &H21 (Symbols 1)
   * - &H0C0..&H11F (&H01800..&H023FF): JIS Row &H22 (Symbols 2)
   * - &H120..&H17F (&H02400..&H02FFF): JIS Row &H24 (Hiragana)
   * - &H180..&H1DF (&H03000..&H03BFF): JIS Row &H25 (Katakana)
   * - &H1E0..&H23F (&H03C00..&H047FF): JIS Row &H26 (Greek)
   * - &H240..&H29F (&H04800..&H053FF): JIS Row &H27 (Cyrillic)
   * - &H2A0..&H2FF (&H05400..&H05FFF): JIS Row &H28 (Box drawing)
   * - &H300..&H35F (&H06000..&H06BFF): 8x16 half-width Katakana / MSX ANK (&HA0..&HFF) in left 8px (Q0+Q2)
   * - &H360..&H3FF (&H06C00..&H07FFF): Unassigned (&H00)
   * - &H400..&HFFF (&H08000..&H1FFFF): JIS Level 1 Kanji (Rows &H30..&H4F, 32 * 96)
   */
  public readKanjiRomByte(jisLevel: 1 | 2, addr17: number): number {
    const a = addr17 & 0x1ffff;
    const charIdx = (a >> 5) & 0x0fff;
    const byteIdx = a & 0x1f;
    const quadrant = byteIdx >> 3; // 0=TL, 1=TR, 2=BL, 3=BR

    let hi = 0;
    let lo = 0;
    if (jisLevel === 1) {
      if (charIdx < 0x060) {
        // 0x000..0x05F (0x00000..0x00BFF): 8x16 half-width ASCII (0x20..0x7F) in left half (Q0=top, Q2=bottom)
        if ((quadrant & 1) !== 0) return 0x00;
        const ascii = 0x20 + charIdx;
        if (ascii === 0x20 || ascii === 0x7f) return 0x00;
        const raw8 = BUILTIN_FONT_ROWS[ascii];
        if (!raw8) return 0x00;
        const row16 = (quadrant >= 2 ? 8 : 0) + (byteIdx & 7);
        return raw8[row16 >> 1] ?? 0x00;
      } else if (charIdx < 0x300) {
        // Non-Kanji JIS rows: row 1..7 -> JIS 0x21, 0x22, 0x24, 0x25, 0x26, 0x27, 0x28
        const rowIdx = Math.floor(charIdx / 96); // 1..7
        const jisRows = [0x20, 0x21, 0x22, 0x24, 0x25, 0x26, 0x27, 0x28];
        hi = jisRows[rowIdx] ?? 0;
        lo = 0x20 + (charIdx % 96);
      } else if (charIdx >= 0x400) {
        // JIS Level 1 Kanji (JIS rows 0x30..0x4F, 96 entries per row: 0x20..0x7F)
        const rel = charIdx - 0x400;
        hi = 0x30 + Math.floor(rel / 96);
        lo = 0x20 + (rel % 96);
      } else if (charIdx < 0x360) {
        // 0x300..0x35F (0x06000..0x06BFF): 8x16 half-width Katakana & MSX symbols (0xA0..0xFF) in left half
        if ((quadrant & 1) !== 0) return 0x00;
        const ankCode = 0xa0 + (charIdx - 0x300);
        const raw8 = BUILTIN_FONT_ROWS[ankCode];
        if (!raw8) return 0x00;
        const row16 = (quadrant >= 2 ? 8 : 0) + (byteIdx & 7);
        return raw8[row16 >> 1] ?? 0x00;
      } else {
        return 0x00;
      }
    } else {
      // JIS Level 2 Kanji (JIS rows 0x50..0x74, 37 rows * 96 entries)
      if (charIdx >= 37 * 96) {
        return 0x00;
      }
      hi = 0x50 + Math.floor(charIdx / 96);
      lo = 0x20 + (charIdx % 96);
    }

    // Unassigned column slots (0x20, 0x7F) and JIS 0x2121 (full-width space) are 0x00 on real MSX Kanji ROM
    if (hi === 0 || (hi === 0x21 && lo === 0x21) || lo < 0x21 || lo > 0x7e) {
      return 0x00;
    }

    const ch = this.decodeKanjiCode((hi << 8) | lo);
    if (!ch) {
      return 0x00;
    }

    const rows = this.getKanjiBitmap(ch);
    const row = (quadrant >= 2 ? 8 : 0) + (byteIdx & 7);
    const isRight = (quadrant & 1) !== 0;
    return isRight ? rows[row] & 0xff : (rows[row] >> 8) & 0xff;
  }

  /**
   * MSX2 BASIC PUT KANJI (X, Y), code[, color[, op[, mode]]]
   * Renders a 16x16 1-bit MSX Kanji ROM glyph onto the active graphics VRAM page.
   */
  public putKanji(
    x: number,
    y: number,
    codeOrText: number | string,
    color?: number,
    op: LogicalOp = 'TPSET',
    mode = 0
  ): void {
    const gx = Math.round(x);
    const gy = Math.round(y);
    this.lastGfxX = gx;
    this.lastGfxY = gy;

    const ch =
      typeof codeOrText === 'string'
        ? codeOrText.charAt(0)
        : this.decodeKanjiCode(codeOrText);
    if (!ch) return;

    const c = color !== undefined ? this.normalizeColorCode(color) : this.normalizeColorCode(this.fgColor);
    const page = this.gfxPages[this.activePage];
    const pageH = this.getGfxPageHeight();
    const bitmap = this.getKanjiBitmap(ch);
    const m = Math.floor(mode);

    const isNoopTransparent = op.startsWith('T') && c === 0;
    if (!isNoopTransparent) {
      const prevOverlay = this.invalidateGraphicTextOverlays(this.activePage, gx, gy, 16, 16);
      const canOverlayOp = op === 'PSET' || op === 'TPSET' || op === 'OR' || op === 'TOR';
      if (m === 0 && canOverlayOp && ch !== ' ' && ch !== '\u3000') {
        const bgPixels =
          prevOverlay?.bgPixels && prevOverlay.w === 16 && prevOverlay.h === 16
            ? prevOverlay.bgPixels
            : this.captureGfxRectPixels(this.activePage, gx, gy, 16, 16);
        this.pushGraphicTextOverlay({
          seq: this.nextOverlaySeq++,
          page: this.activePage,
          x: gx,
          y: gy,
          w: 16,
          h: 16,
          ch,
          fg: c,
          bg: null,
          isDakuten: false,
          bgPixels,
        });
      }
    }

    for (let row = 0; row < 16; row++) {
      if (m === 1 && (row & 1) !== 0) continue; // Even scanlines only
      if (m === 2 && (row & 1) === 0) continue; // Odd scanlines only
      const mask = bitmap[row];
      if (mask === 0) continue;
      const py = gy + row;
      if (py < 0 || py >= pageH) continue;
      const rowOff = py * this.gfxWidth;
      for (let col = 0; col < 16; col++) {
        if ((mask & (0x8000 >> col)) === 0) continue;
        const px = gx + col;
        if (px < 0 || px >= this.gfxWidth) continue;
        const idx = rowOff + px;
        this.applyLogicalPixel(page, idx, c, op);
        if (this.screenMode >= 5) {
          this.syncBitmapPixelToVram(
            this.activePage,
            px,
            py,
            page[idx] >= 0 ? page[idx] : this.bgColor
          );
        }
      }
    }

    this.lastGfxX = gx + 16;
    this.lastGfxY = gy;
  }

  private applyLogicalPixel(
    page: Int16Array,
    idx: number,
    srcColor: number,
    op: LogicalOp = 'PSET'
  ): void {
    const isTransparentOp = op.startsWith('T');
    if (isTransparentOp && srcColor === 0) return;

    const baseOp = isTransparentOp ? op.slice(1) : op;
    const prev = page[idx] >= 0 ? page[idx] : this.bgColor;
    const mask = this.screenMode === 8 || this.screenMode >= 10 ? 0xff : 0x0f;

    let next = srcColor;
    if (baseOp === 'PRESET') {
      next = ~srcColor & mask;
    } else if (baseOp === 'AND') {
      next = (prev & srcColor) & mask;
    } else if (baseOp === 'OR') {
      next = (prev | srcColor) & mask;
    } else if (baseOp === 'XOR') {
      next = (prev ^ srcColor) & mask;
    }
    if ((this.screenMode === 2 || this.screenMode === 4) && page === this.gfxPages[0]) {
      const y = Math.floor(idx / this.gfxWidth);
      const x = idx - y * this.gfxWidth;
      this.writeScreen2PixelToVram(x, y, next);
      return;
    }
    page[idx] = next;
  }

  public pset(x: number, y: number, color?: number, op: LogicalOp = 'PSET'): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const ix = Math.round(x);
    const iy = Math.round(y);
    this.lastGfxX = ix;
    this.lastGfxY = iy;
    this.logOp = op;
    const pageH = this.getGfxPageHeight();
    if (ix < 0 || ix >= this.gfxWidth || iy < 0 || iy >= pageH) return;
    const c = color !== undefined ? this.normalizeColorCode(color) : this.fgColor;
    const page = this.gfxPages[this.activePage];

    if (this.screenMode === 3) {
      // MSX SCREEN 3 (Multicolor): 64x48 blocks of 4x4 pixels on 256x192 coordinate space
      const bx = ix & ~3;
      const by = iy & ~3;
      const maxDy = Math.min(4, pageH - by);
      const maxDx = Math.min(4, this.gfxWidth - bx);
      for (let dy = 0; dy < maxDy; dy++) {
        const rowOffset = (by + dy) * this.gfxWidth + bx;
        for (let dx = 0; dx < maxDx; dx++) {
          this.applyLogicalPixel(page, rowOffset + dx, c, op);
        }
      }
      return;
    }

    const idx = iy * this.gfxWidth + ix;
    this.applyLogicalPixel(page, idx, c, op);
    if (this.screenMode >= 5) {
      this.syncBitmapPixelToVram(
        this.activePage,
        ix,
        iy,
        page[idx] >= 0 ? page[idx] : this.bgColor
      );
    }
  }

  public preset(x: number, y: number, color?: number, op: LogicalOp = 'PSET'): void {
    const c = color !== undefined ? color : this.bgColor;
    this.pset(x, y, c, op);
  }

  public point(x: number, y: number, pageIdx?: number): number {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
    const ix = Math.round(x);
    const iy = Math.round(y);
    const pageH = this.getGfxPageHeight();
    if (ix < 0 || ix >= this.gfxWidth || iy < 0 || iy >= pageH) {
      return -1;
    }
    const p =
      pageIdx !== undefined
        ? Math.max(0, Math.min(3, Math.floor(pageIdx)))
        : this.activePage;
    if ((this.screenMode === 2 || this.screenMode === 4) && p === 0) {
      const off = ((iy & 0xf8) << 5) | (ix & 0xf8) | (iy & 7);
      const bitMask = 0x80 >> (ix & 7);
      const pat = this.vram[off];
      const col = this.vram[0x2000 + off];
      return (pat & bitMask) !== 0 ? (col >> 4) & 0x0f : col & 0x0f;
    }
    const c = this.gfxPages[p][iy * this.gfxWidth + ix];
    return c >= 0 ? c : this.bgColor;
  }

  public drawLine(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color?: number,
    boxMode?: 'B' | 'BF',
    op: LogicalOp = 'PSET'
  ): void {
    this.logOp = op;
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
      return;
    }
    const c = color !== undefined ? this.normalizeColorCode(color) : this.fgColor;
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const ix2 = Math.round(x2);
    const iy2 = Math.round(y2);
    const page = this.gfxPages[this.activePage];
    const pageH = this.getGfxPageHeight();

    const canVectorOp =
      this.screenMode !== 3 &&
      (op === 'PSET' || op === 'TPSET' || op === 'OR') &&
      !(op.startsWith('T') && c === 0);

    if (boxMode === 'B' || boxMode === 'BF') {
      let minX = Math.max(0, Math.min(ix1, ix2));
      let maxX = Math.min(this.gfxWidth - 1, Math.max(ix1, ix2));
      let minY = Math.max(0, Math.min(iy1, iy2));
      let maxY = Math.min(pageH - 1, Math.max(iy1, iy2));

      if (minX <= maxX && minY <= maxY) {
        if (boxMode === 'BF') {
          if (this.screenMode === 3) {
            minX = minX & ~3;
            maxX = Math.min(this.gfxWidth - 1, (maxX & ~3) + 3);
            minY = minY & ~3;
            maxY = Math.min(pageH - 1, (maxY & ~3) + 3);
          }
          this.invalidateGraphicTextOverlays(
            this.activePage,
            minX,
            minY,
            maxX - minX + 1,
            maxY - minY + 1
          );
          this.invalidateVectorLinesInRect(
            this.activePage,
            minX,
            minY,
            maxX - minX + 1,
            maxY - minY + 1
          );
          for (let y = minY; y <= maxY; y++) {
            const rowOffset = y * this.gfxWidth;
            for (let x = minX; x <= maxX; x++) {
              const idx = rowOffset + x;
              this.applyLogicalPixel(page, idx, c, op);
              if (this.screenMode >= 5) {
                this.syncBitmapPixelToVram(
                  this.activePage,
                  x,
                  y,
                  page[idx] >= 0 ? page[idx] : this.bgColor
                );
              }
            }
          }
        } else {
          const recordBox = canVectorOp && (minX < maxX || minY < maxY);
          let savedBuf: number[] | null = null;
          if (recordBox) {
            savedBuf = [];
            for (let x = minX; x <= maxX; x++) {
              savedBuf.push(x, minY, this.readRawGfxPixel(this.activePage, x, minY));
              if (maxY !== minY) {
                savedBuf.push(x, maxY, this.readRawGfxPixel(this.activePage, x, maxY));
              }
            }
            for (let y = minY + 1; y < maxY; y++) {
              savedBuf.push(minX, y, this.readRawGfxPixel(this.activePage, minX, y));
              if (maxX !== minX) {
                savedBuf.push(maxX, y, this.readRawGfxPixel(this.activePage, maxX, y));
              }
            }
          } else if (!(op.startsWith('T') && c === 0)) {
            this.invalidateVectorLinesInRect(
              this.activePage,
              minX,
              minY,
              maxX - minX + 1,
              maxY - minY + 1
            );
          }
          for (let x = minX; x <= maxX; x++) {
            this.pset(x, minY, c, op);
            this.pset(x, maxY, c, op);
          }
          for (let y = minY; y <= maxY; y++) {
            this.pset(minX, y, c, op);
            this.pset(maxX, y, c, op);
          }
          if (savedBuf) {
            this.pushVectorLineOverlay(
              this.activePage,
              minX,
              minY,
              maxX,
              maxY,
              c,
              true,
              new Int16Array(savedBuf)
            );
          }
        }
      }
      this.lastGfxX = ix2;
      this.lastGfxY = iy2;
      return;
    }

    // Clip segment to active page bounds using Liang-Barsky so huge offscreen coordinates
    // (e.g., TAN curves or 3D projections) never stall Bresenham stepping.
    let cx1 = ix1;
    let cy1 = iy1;
    let cx2 = ix2;
    let cy2 = iy2;
    const dxFull = cx2 - cx1;
    const dyFull = cy2 - cy1;
    const maxW = this.gfxWidth - 1;
    const maxH = pageH - 1;
    let t0 = 0;
    let t1 = 1;
    const clipEdge = (p: number, q: number): boolean => {
      if (p === 0) return q >= 0;
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
      return true;
    };

    if (
      clipEdge(-dxFull, cx1) &&
      clipEdge(dxFull, maxW - cx1) &&
      clipEdge(-dyFull, cy1) &&
      clipEdge(dyFull, maxH - cy1)
    ) {
      const fx1 = ix1 + t0 * dxFull;
      const fy1 = iy1 + t0 * dyFull;
      const fx2 = ix1 + t1 * dxFull;
      const fy2 = iy1 + t1 * dyFull;
      cx1 = Math.round(fx1);
      cy1 = Math.round(fy1);
      cx2 = Math.round(fx2);
      cy2 = Math.round(fy2);

      const recordSegment = canVectorOp && (cx1 !== cx2 || cy1 !== cy2);
      const savedBuf: number[] | null = recordSegment ? [] : null;
      if (!recordSegment && !(op.startsWith('T') && c === 0) && (cx1 !== cx2 || cy1 !== cy2)) {
        const bMinX = Math.min(cx1, cx2);
        const bMinY = Math.min(cy1, cy2);
        this.invalidateVectorLinesInRect(
          this.activePage,
          bMinX,
          bMinY,
          Math.abs(cx2 - cx1) + 1,
          Math.abs(cy2 - cy1) + 1
        );
      }

      let x = cx1;
      let y = cy1;
      const dx = Math.abs(cx2 - cx1);
      const dy = Math.abs(cy2 - cy1);
      const sx = cx1 < cx2 ? 1 : -1;
      const sy = cy1 < cy2 ? 1 : -1;
      let err = dx - dy;
      const maxSteps = dx + dy + 2;

      for (let step = 0; step < maxSteps; step++) {
        if (savedBuf) {
          savedBuf.push(x, y, this.readRawGfxPixel(this.activePage, x, y));
        }
        this.pset(x, y, c, op);
        if (x === cx2 && y === cy2) break;
        const e2 = 2 * err;
        if (e2 > -dy) {
          err -= dy;
          x += sx;
        }
        if (e2 < dx) {
          err += dx;
          y += sy;
        }
      }

      if (savedBuf && savedBuf.length > 0) {
        this.pushVectorLineOverlay(
          this.activePage,
          fx1,
          fy1,
          fx2,
          fy2,
          c,
          false,
          new Int16Array(savedBuf)
        );
      }
    }
    this.lastGfxX = ix2;
    this.lastGfxY = iy2;
  }

  public drawCircle(
    cx: number,
    cy: number,
    radius: number,
    color?: number,
    startAngle?: number,
    endAngle?: number,
    aspect?: number
  ): void {
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(radius)) {
      return;
    }
    const c = color !== undefined ? this.normalizeColorCode(color) : this.fgColor;
    const r = Math.max(0, Math.round(radius));
    const ix = Math.round(cx);
    const iy = Math.round(cy);
    this.lastGfxX = ix;
    this.lastGfxY = iy;

    const validStart = startAngle !== undefined && Number.isFinite(startAngle) ? startAngle : undefined;
    const validEnd = endAngle !== undefined && Number.isFinite(endAngle) ? endAngle : undefined;
    const validAspect =
      aspect !== undefined && Number.isFinite(aspect) && aspect > 0
        ? Math.max(0.01, Math.min(100, aspect))
        : undefined;

    const hasArcOrAspect =
      validStart !== undefined || validEnd !== undefined || (validAspect !== undefined && validAspect !== 1);

    if (hasArcOrAspect || r > 2048) {
      const asp = validAspect ?? 1;
      const rx = asp < 1 ? r : r / asp;
      const ry = asp < 1 ? r * asp : r;
      const rawStart = validStart ?? 0;
      const rawEnd = validEnd ?? Math.PI * 2;
      const drawStartRay = rawStart < 0;
      const drawEndRay = rawEnd < 0;
      const sAng = Math.abs(rawStart);
      let eAng = Math.abs(rawEnd);
      if (eAng <= sAng) eAng += Math.PI * 2;

      const rawSteps = Math.ceil(Math.max(rx, ry) * (eAng - sAng) * 2);
      const steps = Math.max(32, Math.min(8192, Number.isFinite(rawSteps) ? rawSteps : 256));
      for (let i = 0; i <= steps; i++) {
        const t = sAng + ((eAng - sAng) * i) / steps;
        const px = Math.round(ix + Math.cos(t) * rx);
        const py = Math.round(iy - Math.sin(t) * ry);
        this.pset(px, py, c);
      }
      if (drawStartRay) {
        this.drawLine(ix, iy, ix + Math.cos(sAng) * rx, iy - Math.sin(sAng) * ry, c);
      }
      if (drawEndRay) {
        this.drawLine(ix, iy, ix + Math.cos(eAng) * rx, iy - Math.sin(eAng) * ry, c);
      }
      this.lastGfxX = ix;
      this.lastGfxY = iy;
      return;
    }

    let x = r;
    let y = 0;
    let err = 1 - x;

    while (x >= y) {
      this.pset(ix + x, iy + y, c);
      this.pset(ix + y, iy + x, c);
      this.pset(ix - y, iy + x, c);
      this.pset(ix - x, iy + y, c);
      this.pset(ix - x, iy - y, c);
      this.pset(ix - y, iy - x, c);
      this.pset(ix + y, iy - x, c);
      this.pset(ix + x, iy - y, c);
      y++;
      if (err < 0) {
        err += 2 * y + 1;
      } else {
        x--;
        err += 2 * (y - x + 1);
      }
    }
    this.lastGfxX = ix;
    this.lastGfxY = iy;
  }

  public paint(startX: number, startY: number, fillColor?: number, borderColor?: number): void {
    if (!Number.isFinite(startX) || !Number.isFinite(startY)) return;
    const sx = Math.round(startX);
    const sy = Math.round(startY);
    this.lastGfxX = sx;
    this.lastGfxY = sy;
    const w = this.gfxWidth;
    const h = this.getGfxPageHeight();
    if (sx < 0 || sx >= w || sy < 0 || sy >= h) return;

    const fill = fillColor !== undefined ? this.normalizeColorCode(fillColor) : this.fgColor;
    const border = borderColor !== undefined ? this.normalizeColorCode(borderColor) : fill;
    const bg = this.normalizeColorCode(this.bgColor);
    const page = this.gfxPages[this.activePage];

    const isFillable = (idx: number): boolean => {
      const raw = page[idx];
      const val = raw >= 0 ? raw : bg;
      return val !== fill && val !== border;
    };

    if (this.screenMode === 3) {
      const bw = w >> 2;
      const bh = h >> 2;
      const startBx = sx >> 2;
      const startBy = sy >> 2;
      const isBlockFillable = (bx: number, by: number): boolean =>
        isFillable((by << 2) * w + (bx << 2));
      const fillBlock = (bx: number, by: number): void => {
        const px0 = bx << 2;
        const py0 = by << 2;
        for (let dy = 0; dy < 4 && py0 + dy < h; dy++) {
          const rowOff = (py0 + dy) * w + px0;
          for (let dx = 0; dx < 4 && px0 + dx < w; dx++) {
            page[rowOff + dx] = fill;
          }
        }
      };

      if (!isBlockFillable(startBx, startBy)) return;

      const stack: number[] = [startBx, startBy];
      while (stack.length > 0) {
        const by = stack.pop()!;
        const bx = stack.pop()!;
        if (!isBlockFillable(bx, by)) continue;

        let lx = bx;
        while (lx > 0 && isBlockFillable(lx - 1, by)) lx--;
        let rx = bx;
        while (rx < bw - 1 && isBlockFillable(rx + 1, by)) rx++;

        for (let cx = lx; cx <= rx; cx++) {
          fillBlock(cx, by);
        }

        if (by > 0) {
          let inSpan = false;
          for (let cx = lx; cx <= rx; cx++) {
            if (isBlockFillable(cx, by - 1)) {
              if (!inSpan) {
                stack.push(cx, by - 1);
                inSpan = true;
              }
            } else {
              inSpan = false;
            }
          }
        }
        if (by + 1 < bh) {
          let inSpan = false;
          for (let cx = lx; cx <= rx; cx++) {
            if (isBlockFillable(cx, by + 1)) {
              if (!inSpan) {
                stack.push(cx, by + 1);
                inSpan = true;
              }
            } else {
              inSpan = false;
            }
          }
        }
      }
      return;
    }

    if (!isFillable(sy * w + sx)) return;

    // Scanline span flood fill: fills arbitrary regions up to full 512x256 cleanly and fast
    let fillMinX = w;
    let fillMinY = h;
    let fillMaxX = -1;
    let fillMaxY = -1;
    const stack: number[] = [sx, sy];
    while (stack.length > 0) {
      const y = stack.pop()!;
      const x = stack.pop()!;
      const rowOff = y * w;
      if (!isFillable(rowOff + x)) continue;

      let lx = x;
      while (lx > 0 && isFillable(rowOff + lx - 1)) lx--;
      let rx = x;
      while (rx < w - 1 && isFillable(rowOff + rx + 1)) rx++;

      if (lx < fillMinX) fillMinX = lx;
      if (rx > fillMaxX) fillMaxX = rx;
      if (y < fillMinY) fillMinY = y;
      if (y > fillMaxY) fillMaxY = y;

      if ((this.screenMode === 2 || this.screenMode === 4) && page === this.gfxPages[0]) {
        for (let px = lx; px <= rx; px++) {
          this.writeScreen2PixelToVram(px, y, fill);
        }
      } else {
        for (let px = lx; px <= rx; px++) {
          page[rowOff + px] = fill;
        }
      }

      if (y > 0) {
        const upOff = (y - 1) * w;
        let inSpan = false;
        for (let px = lx; px <= rx; px++) {
          if (isFillable(upOff + px)) {
            if (!inSpan) {
              stack.push(px, y - 1);
              inSpan = true;
            }
          } else {
            inSpan = false;
          }
        }
      }
      if (y + 1 < h) {
        const downOff = (y + 1) * w;
        let inSpan = false;
        for (let px = lx; px <= rx; px++) {
          if (isFillable(downOff + px)) {
            if (!inSpan) {
              stack.push(px, y + 1);
              inSpan = true;
            }
          } else {
            inSpan = false;
          }
        }
      }
    }
    if (fillMaxX >= fillMinX && fillMaxY >= fillMinY) {
      this.invalidateGraphicTextOverlays(
        this.activePage,
        fillMinX,
        fillMinY,
        fillMaxX - fillMinX + 1,
        fillMaxY - fillMinY + 1
      );
    }
  }

  /**
   * MSX2 COPY (x1, y1)-(x2, y2), srcPage TO (dx, dy), dstPage, logicalOp
   */
  public copyBlock(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    srcPageIdx: number,
    dx: number,
    dy: number,
    dstPageIdx: number,
    op: LogicalOp = 'PSET'
  ): void {
    this.logOp = op;
    const sp = Math.max(0, Math.min(3, Math.floor(srcPageIdx)));
    const dp = Math.max(0, Math.min(3, Math.floor(dstPageIdx)));
    const pageH = this.getGfxPageHeight();
    const minX = Math.max(0, Math.min(Math.round(x1), Math.round(x2)));
    const maxX = Math.min(this.gfxWidth - 1, Math.max(Math.round(x1), Math.round(x2)));
    const minY = Math.max(0, Math.min(Math.round(y1), Math.round(y2)));
    const maxY = Math.min(pageH - 1, Math.max(Math.round(y1), Math.round(y2)));
    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    if (w <= 0 || h <= 0) return;

    const srcPage = this.gfxPages[sp];
    const dstPage = this.gfxPages[dp];
    const temp = new Int16Array(w * h);

    for (let y = 0; y < h; y++) {
      const srcRow = (minY + y) * this.gfxWidth + minX;
      for (let x = 0; x < w; x++) {
        temp[y * w + x] = srcPage[srcRow + x];
      }
    }

    const ox = Math.round(dx);
    const oy = Math.round(dy);
    const canCopyOverlays = op === 'PSET' || op === 'TPSET' || op === 'OR' || op === 'TOR';
    const transparentTransfer = op === 'TPSET' || op === 'OR' || op === 'TOR';
    const srcOverlays = canCopyOverlays
      ? this.collectGraphicTextOverlaysInRect(sp, minX, minY, w, h)
      : [];
    const dstBgSnapshots: Array<Int16Array | null> | null =
      transparentTransfer && srcOverlays.length > 0
        ? srcOverlays.map((o) =>
            this.captureGfxRectPixels(dp, o.x - minX + ox, o.y - minY + oy, o.w, o.h)
          )
        : null;

    this.invalidateGraphicTextOverlays(dp, ox, oy, w, h);
    this.invalidateVectorLinesInRect(dp, ox, oy, w, h);
    for (let y = 0; y < h; y++) {
      const ty = oy + y;
      if (ty < 0 || ty >= pageH) continue;
      for (let x = 0; x < w; x++) {
        const tx = ox + x;
        if (tx < 0 || tx >= this.gfxWidth) continue;
        const val = temp[y * w + x];
        const color = val >= 0 ? val : this.bgColor;
        const dstIdx = ty * this.gfxWidth + tx;
        this.applyLogicalPixel(dstPage, dstIdx, color, op);
        if (this.screenMode >= 5) {
          this.syncBitmapPixelToVram(dp, tx, ty, dstPage[dstIdx] >= 0 ? dstPage[dstIdx] : this.bgColor);
        }
      }
    }
    if (srcOverlays.length > 0) {
      if (dstBgSnapshots) {
        const deltaX = ox - minX;
        const deltaY = oy - minY;
        for (let i = 0; i < srcOverlays.length; i++) {
          const o = srcOverlays[i];
          const nx = o.x + deltaX;
          const ny = o.y + deltaY;
          if (nx + o.w <= 0 || nx >= this.gfxWidth || ny + o.h <= 0 || ny >= pageH) continue;
          this.pushGraphicTextOverlay({
            seq: this.nextOverlaySeq++,
            page: dp,
            x: nx,
            y: ny,
            w: o.w,
            h: o.h,
            ch: o.ch,
            fg: o.fg,
            bg: null,
            isDakuten: o.isDakuten,
            bgPixels: dstBgSnapshots[i],
          });
        }
      } else {
        this.restoreCopiedGraphicTextOverlays(srcOverlays, dp, ox - minX, oy - minY, false);
      }
    }
  }

  /**
   * MSX2 COPY "filename" TO (dx, dy)[, dstPage][, logicalOp]
   * Standard MSX2 BASIC COPY file format:
   *   Bytes 0..1: width in pixels (uint16 LE)
   *   Bytes 2..3: height in pixels (uint16 LE)
   *   Bytes 4.. : continuous packed pixel stream across rows (no per-row byte padding;
   *               SCREEN 5/7: 4bpp 2px/byte, SCREEN 6: 2bpp 4px/byte, SCREEN 8/10-12: 8bpp 1px/byte)
   */
  public copyFromFileBytes(
    bytes: Uint8Array,
    dx: number,
    dy: number,
    dstPageIdx: number,
    op: LogicalOp = 'PSET'
  ): { width: number; height: number } | null {
    if (bytes.length < 4) return null;
    const width = bytes[0] | (bytes[1] << 8);
    const height = bytes[2] | (bytes[3] << 8);
    if (width <= 0 || width > 512 || height <= 0 || height > 256) {
      return null;
    }

    const dp = Math.max(0, Math.min(3, Math.floor(dstPageIdx)));
    const pageH = this.getGfxPageHeight();
    const dstPage = this.gfxPages[dp];
    const ox = Math.round(dx);
    const oy = Math.round(dy);

    const is2bpp = this.screenMode === 6;
    const is8bpp = this.screenMode === 8 || this.screenMode >= 10;
    const dataLen = bytes.length - 4;
    const availPixels = is8bpp ? dataLen : is2bpp ? dataLen * 4 : dataLen * 2;
    const totalPixels = Math.min(width * height, availPixels);
    if (totalPixels <= 0) return null;
    const maxRows = Math.min(height, Math.ceil(totalPixels / width));
    this.invalidateGraphicTextOverlays(dp, ox, oy, width, maxRows);
    this.invalidateVectorLinesInRect(dp, ox, oy, width, maxRows);

    for (let y = 0; y < maxRows; y++) {
      const ty = oy + y;
      const rowPixelBase = y * width;
      if (ty < 0 || ty >= pageH) continue;
      for (let x = 0; x < width; x++) {
        const pixelIdx = rowPixelBase + x;
        if (pixelIdx >= totalPixels) break;
        const tx = ox + x;
        if (tx < 0 || tx >= this.gfxWidth) continue;
        let color: number;
        if (is8bpp) {
          color = bytes[4 + pixelIdx];
        } else if (is2bpp) {
          const b = bytes[4 + (pixelIdx >> 2)];
          color = (b >> ((3 - (pixelIdx & 3)) * 2)) & 0x03;
        } else {
          const b = bytes[4 + (pixelIdx >> 1)];
          color = (pixelIdx & 1) === 0 ? (b >> 4) & 0x0f : b & 0x0f;
        }
        const dstIdx = ty * this.gfxWidth + tx;
        this.applyLogicalPixel(dstPage, dstIdx, color, op);
        if (this.screenMode >= 5) {
          this.syncBitmapPixelToVram(dp, tx, ty, dstPage[dstIdx] >= 0 ? dstPage[dstIdx] : this.bgColor);
        }
      }
    }

    if (dp === this.displayPage) {
      this.render();
    }
    return { width, height: maxRows };
  }

  /**
   * MSX2 COPY (x1, y1)-(x2, y2)[, srcPage] TO "filename"
   */
  public exportCopyFileBytes(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    srcPageIdx: number
  ): Uint8Array | null {
    const sp = Math.max(0, Math.min(3, Math.floor(srcPageIdx)));
    const pageH = this.getGfxPageHeight();
    const minX = Math.max(0, Math.min(Math.round(x1), Math.round(x2)));
    const maxX = Math.min(this.gfxWidth - 1, Math.max(Math.round(x1), Math.round(x2)));
    const minY = Math.max(0, Math.min(Math.round(y1), Math.round(y2)));
    const maxY = Math.min(pageH - 1, Math.max(Math.round(y1), Math.round(y2)));
    const width = maxX - minX + 1;
    const height = maxY - minY + 1;
    if (width <= 0 || height <= 0) return null;

    const srcPage = this.gfxPages[sp];
    const is2bpp = this.screenMode === 6;
    const is8bpp = this.screenMode === 8 || this.screenMode >= 10;
    const totalPixels = width * height;
    const dataBytes = is8bpp ? totalPixels : is2bpp ? (totalPixels + 3) >> 2 : (totalPixels + 1) >> 1;
    const out = new Uint8Array(4 + dataBytes);
    out[0] = width & 0xff;
    out[1] = (width >> 8) & 0xff;
    out[2] = height & 0xff;
    out[3] = (height >> 8) & 0xff;

    for (let y = 0; y < height; y++) {
      const srcRow = (minY + y) * this.gfxWidth + minX;
      const rowPixelBase = y * width;
      for (let x = 0; x < width; x++) {
        const raw = srcPage[srcRow + x];
        const c = raw >= 0 ? raw : this.bgColor;
        const pixelIdx = rowPixelBase + x;
        if (is8bpp) {
          out[4 + pixelIdx] = c & 0xff;
        } else if (is2bpp) {
          const shift = (3 - (pixelIdx & 3)) * 2;
          out[4 + (pixelIdx >> 2)] |= (c & 0x03) << shift;
        } else {
          if ((pixelIdx & 1) === 0) {
            out[4 + (pixelIdx >> 1)] |= (c & 0x0f) << 4;
          } else {
            out[4 + (pixelIdx >> 1)] |= c & 0x0f;
          }
        }
      }
    }
    return out;
  }

  /**
   * MSX BASIC DRAW graphics macro language (U/D/L/R/E/F/G/H/M/B/N/C/S/A/X).
   */
  public drawMacro(
    cmdStr: string,
    resolveVar?: (name: string) => string | number,
    depth = 0
  ): void {
    if (depth > 8) return;
    const s = cmdStr.toUpperCase();
    let i = 0;
    let blankMove = false;
    let noUpdate = false;

    const skipWs = (): void => {
      while (i < s.length && (s[i] === ' ' || s[i] === '\t' || s[i] === ';')) i++;
    };

    const readSignedNum = (defaultVal: number): number => {
      skipWs();
      let sign = 1;
      if (i < s.length && (s[i] === '+' || s[i] === '-')) {
        sign = s[i] === '-' ? -1 : 1;
        i++;
      }
      if (i < s.length && s[i] === '=') {
        i++;
        let varName = '';
        while (i < s.length && s[i] !== ';') varName += s[i++];
        if (i < s.length && s[i] === ';') i++;
        const v = resolveVar ? resolveVar(varName.trim()) : 0;
        return sign * (Number(v) || 0);
      }
      let numStr = '';
      while (i < s.length && s[i] >= '0' && s[i] <= '9') {
        numStr += s[i++];
      }
      return numStr.length > 0 ? sign * parseInt(numStr, 10) : defaultVal;
    };

    const rotateDelta = (dx: number, dy: number): [number, number] => {
      const a = ((this.drawAngle % 4) + 4) % 4;
      if (a === 1) return [dy, -dx];
      if (a === 2) return [-dx, -dy];
      if (a === 3) return [-dy, dx];
      return [dx, dy];
    };

    const moveTo = (tx: number, ty: number): void => {
      const ox = this.lastGfxX;
      const oy = this.lastGfxY;
      if (!blankMove) {
        this.drawLine(ox, oy, tx, ty, this.drawColor);
      }
      if (noUpdate) {
        this.lastGfxX = ox;
        this.lastGfxY = oy;
      } else {
        this.lastGfxX = Math.round(tx);
        this.lastGfxY = Math.round(ty);
      }
      blankMove = false;
      noUpdate = false;
    };

    while (i < s.length) {
      skipWs();
      if (i >= s.length) break;
      const ch = s[i++];

      if (ch === 'B') {
        blankMove = true;
        continue;
      }
      if (ch === 'N') {
        noUpdate = true;
        continue;
      }
      if (ch === 'C') {
        this.drawColor = this.normalizeColorCode(readSignedNum(this.fgColor));
        continue;
      }
      if (ch === 'S') {
        this.drawScale = Math.max(1, Math.min(255, readSignedNum(4)));
        continue;
      }
      if (ch === 'A') {
        this.drawAngle = readSignedNum(0) & 3;
        continue;
      }
      if (ch === 'X') {
        let varName = '';
        while (i < s.length && s[i] !== ';') varName += s[i++];
        if (i < s.length && s[i] === ';') i++;
        if (resolveVar) {
          const sub = String(resolveVar(varName.trim()) ?? '');
          if (sub) this.drawMacro(sub, resolveVar, depth + 1);
        }
        continue;
      }
      if (ch === 'M') {
        skipWs();
        const isRel = s[i] === '+' || s[i] === '-';
        const mx = readSignedNum(0);
        skipWs();
        if (s[i] === ',') i++;
        const my = readSignedNum(0);
        if (isRel) {
          const scale = this.drawScale / 4;
          const [rx, ry] = rotateDelta(mx * scale, my * scale);
          moveTo(this.lastGfxX + rx, this.lastGfxY + ry);
        } else {
          moveTo(mx, my);
        }
        continue;
      }

      const dirMap: Record<string, [number, number]> = {
        U: [0, -1],
        D: [0, 1],
        L: [-1, 0],
        R: [1, 0],
        E: [1, -1],
        F: [1, 1],
        G: [-1, 1],
        H: [-1, -1],
      };
      const vec = dirMap[ch];
      if (vec) {
        const dist = readSignedNum(1);
        const scale = this.drawScale / 4;
        const [rx, ry] = rotateDelta(vec[0] * dist * scale, vec[1] * dist * scale);
        moveTo(this.lastGfxX + rx, this.lastGfxY + ry);
      }
    }
  }

  private getSpritePixel(sp: SpritePlane, localX: number, localY: number, is16: boolean, mag: number): boolean {
    const px = mag === 2 ? localX >> 1 : localX;
    const py = mag === 2 ? localY >> 1 : localY;
    const sptBase = this.getSpritePatternBase();
    if (is16) {
      if (px < 0 || px >= 16 || py < 0 || py >= 16) return false;
      const q = (px >= 8 ? 2 : 0) + (py >= 8 ? 1 : 0);
      const col = px & 7;
      const row = py & 7;
      const patOffset = sptBase + (sp.pattern & 63) * 32 + q * 8;
      return (this.vram[patOffset + row] & (0x80 >> col)) !== 0;
    }
    if (px < 0 || px >= 8 || py < 0 || py >= 8) return false;
    const patOffset = sptBase + (sp.pattern & 255) * 8;
    return (this.vram[patOffset + py] & (0x80 >> px)) !== 0;
  }

  private getEffectiveSpriteY(rawY: number): number {
    // Mode 2 (SCREEN 4..12): Y=216 is end sentinel, Y=217..255 wraps as -39..-1.
    // Mode 1 (SCREEN 1..3): Y=208 is end sentinel, Y=224..255 wraps as -32..-1.
    const wrapStart = this.screenMode >= 4 ? 217 : 224;
    if (rawY >= wrapStart && rawY <= 255) {
      return rawY - 256;
    }
    return rawY;
  }

  public latchSpriteCollision(): boolean {
    if (this.checkSpriteCollision()) {
      this.spriteCollisionLatched = true;
    }
    return this.spriteCollisionLatched;
  }

  public consumeSpriteCollisionLatch(): boolean {
    const hit = this.spriteCollisionLatched;
    this.spriteCollisionLatched = false;
    return hit;
  }

  public hasSpriteCollisionLatched(): boolean {
    return this.spriteCollisionLatched;
  }

  public clearSpriteCollisionLatch(): void {
    this.spriteCollisionLatched = false;
  }

  public checkSpriteCollision(): boolean {
    if (!this.hasActiveSprites || (this.vdpRegs[8] & 0x02) !== 0) return false;
    const is16 = this.spriteSize >= 2;
    const mag = this.spriteSize === 1 || this.spriteSize === 3 ? 2 : 1;
    const size = (is16 ? 16 : 8) * mag;
    const mode2 = this.screenMode >= 4;
    const sctBase = mode2 ? this.getSpriteColorBase() : 0;
    const tpOpaque = (this.vdpRegs[8] & 0x20) !== 0;

    const sentinelY = this.getSpriteEndSentinelY();
    let maxPlane = 32;
    for (let i = 0; i < 32; i++) {
      if (this.spritePlanes[i].y === sentinelY) {
        maxPlane = i;
        break;
      }
    }

    const visH = this.screenMode >= 5 ? this.gfxHeight : MSX_HEIGHT;
    const vScroll = this.screenMode >= 5 ? (this.vdpRegs[23] & 0xff) : 0;
    const active: Array<{ plane: number; sp: SpritePlane; x: number; y: number }> = [];
    for (let i = 0; i < maxPlane; i++) {
      const sp = this.spritePlanes[i];
      const hasColor = mode2 ? (tpOpaque || this.hasMode2SpriteColor(i)) : sp.color !== 0;
      if (!hasColor) continue;
      const by = this.getEffectiveSpriteY((sp.y - vScroll) & 0xff) + 1;
      if (by >= visH || by <= -size) continue;
      active.push({ plane: i, sp, x: !mode2 && sp.ec ? sp.x - 32 : sp.x, y: by });
    }

    for (let a = 0; a < active.length; a++) {
      const sa = active[a];
      for (let b = a + 1; b < active.length; b++) {
        const sb = active[b];
        if (Math.abs(sa.y - sb.y) >= size) {
          continue;
        }
        if (!mode2 && Math.abs(sa.x - sb.x) >= size) {
          continue;
        }
        if (mode2 && Math.abs(sa.x - sb.x) >= size + 32) {
          continue;
        }
        // Pixel-exact TMS9918A / V9938 overlap check within visible screen bounds
        const oy0 = Math.max(0, Math.max(sa.y, sb.y));
        const oy1 = Math.min(visH, Math.min(sa.y + size, sb.y + size));
        for (let sy = oy0; sy < oy1; sy++) {
          const lay = sy - sa.y;
          const lby = sy - sb.y;
          let ax = sa.x;
          let bx = sb.x;
          if (mode2) {
            const rowA = Math.floor(lay / mag);
            const rowB = Math.floor(lby / mag);
            const cbA = this.vram[(sctBase + sa.plane * 16 + rowA) & 0x1ffff];
            const cbB = this.vram[(sctBase + sb.plane * 16 + rowB) & 0x1ffff];
            // V9938 Sprite Mode 2: CC (bit 6) or IC (bit 5) lines never generate collisions;
            // when TP=0 (R#8 bit 5 = 0), color-0 lines are transparent and do not collide.
            if ((cbA & 0x60) !== 0 || (cbB & 0x60) !== 0) continue;
            if (!tpOpaque && ((cbA & 0x0f) === 0 || (cbB & 0x0f) === 0)) continue;
            if ((cbA & 0x80) !== 0) ax -= 32;
            if ((cbB & 0x80) !== 0) bx -= 32;
          }
          const ox0 = Math.max(0, Math.max(ax, bx));
          const ox1 = Math.min(MSX_WIDTH, Math.min(ax + size, bx + size));
          for (let sx = ox0; sx < ox1; sx++) {
            if (
              this.getSpritePixel(sa.sp, sx - ax, lay, is16, mag) &&
              this.getSpritePixel(sb.sp, sx - bx, lby, is16, mag)
            ) {
              this.spriteCollisionX = sx;
              this.spriteCollisionY = sy;
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  /**
   * Returns the first visible scanline (0..visH-1) where two active sprites have overlapping
   * opaque pixels, or -1 if no sprites collide. Used to latch S#0 bit 5 (C) at the exact raster
   * line for mid-frame screen-split demos.
   */
  public findFirstSpriteCollisionY(): number {
    if (!this.hasActiveSprites || (this.vdpRegs[8] & 0x02) !== 0) return -1;
    const is16 = this.spriteSize >= 2;
    const mag = this.spriteSize === 1 || this.spriteSize === 3 ? 2 : 1;
    const size = (is16 ? 16 : 8) * mag;
    const mode2 = this.screenMode >= 4;
    const sctBase = mode2 ? this.getSpriteColorBase() : 0;
    const tpOpaque = (this.vdpRegs[8] & 0x20) !== 0;

    const sentinelY = this.getSpriteEndSentinelY();
    let maxPlane = 32;
    for (let i = 0; i < 32; i++) {
      if (this.spritePlanes[i].y === sentinelY) {
        maxPlane = i;
        break;
      }
    }

    const visH = this.screenMode >= 5 ? this.gfxHeight : MSX_HEIGHT;
    const vScroll = this.screenMode >= 5 ? (this.vdpRegs[23] & 0xff) : 0;
    const active: Array<{ plane: number; sp: SpritePlane; x: number; y: number }> = [];
    for (let i = 0; i < maxPlane; i++) {
      const sp = this.spritePlanes[i];
      const by = this.getEffectiveSpriteY((sp.y - vScroll) & 0xff) + 1;
      if (by >= visH || by <= -size) continue;
      if (mode2 && !tpOpaque && !this.hasMode2SpriteColor(i)) continue;
      active.push({ plane: i, sp, x: !mode2 && sp.ec ? sp.x - 32 : sp.x, y: by });
    }

    let firstY = -1;
    for (let a = 0; a < active.length; a++) {
      const sa = active[a];
      for (let b = a + 1; b < active.length; b++) {
        const sb = active[b];
        if (Math.abs(sa.y - sb.y) >= size) {
          continue;
        }
        if (!mode2 && Math.abs(sa.x - sb.x) >= size) {
          continue;
        }
        if (mode2 && Math.abs(sa.x - sb.x) >= size + 32) {
          continue;
        }
        const oy0 = Math.max(0, Math.max(sa.y, sb.y));
        const oy1 = Math.min(visH, Math.min(sa.y + size, sb.y + size));
        const limitY = firstY >= 0 ? Math.min(oy1, firstY) : oy1;
        for (let sy = oy0; sy < limitY; sy++) {
          const lay = sy - sa.y;
          const lby = sy - sb.y;
          let ax = sa.x;
          let bx = sb.x;
          if (mode2) {
            const rowA = Math.floor(lay / mag);
            const rowB = Math.floor(lby / mag);
            const cbA = this.vram[(sctBase + sa.plane * 16 + rowA) & 0x1ffff];
            const cbB = this.vram[(sctBase + sb.plane * 16 + rowB) & 0x1ffff];
            if ((cbA & 0x60) !== 0 || (cbB & 0x60) !== 0) continue;
            if (!tpOpaque && ((cbA & 0x0f) === 0 || (cbB & 0x0f) === 0)) continue;
            if ((cbA & 0x80) !== 0) ax -= 32;
            if ((cbB & 0x80) !== 0) bx -= 32;
          }
          const ox0 = Math.max(0, Math.max(ax, bx));
          const ox1 = Math.min(MSX_WIDTH, Math.min(ax + size, bx + size));
          for (let sx = ox0; sx < ox1; sx++) {
            if (
              this.getSpritePixel(sa.sp, sx - ax, lay, is16, mag) &&
              this.getSpritePixel(sb.sp, sx - bx, lby, is16, mag)
            ) {
              firstY = sy;
              this.spriteCollisionX = sx;
              this.spriteCollisionY = sy;
              break;
            }
          }
          if (firstY === sy) break;
        }
      }
    }
    return firstY;
  }

  /**
   * Renders a 256x192 frame with mid-frame VDP register changes (e.g. SCREEN 3 multicolor top
   * split into SCREEN 1 Graphic1 text bottom via sprite-collision polling).
   */
  private renderRasterSplitToBuffer(bands: RasterSplitState[]): void {
    const data = this.vdpImageData.data;
    let bandIdx = 0;
    const numBands = bands.length;

    for (let sy = 0; sy < MSX_HEIGHT; sy++) {
      while (bandIdx + 1 < numBands && bands[bandIdx + 1].y <= sy) {
        bandIdx++;
      }
      const band = bands[bandIdx];
      const bdRgb = this.paletteRgb[band.r7 & 0x0f] ?? MSX_RGB[0];

      if ((band.r1 & 0x40) === 0) {
        let dst = sy * MSX_WIDTH * 4;
        for (let sx = 0; sx < MSX_WIDTH; sx++) {
          data[dst] = bdRgb[0];
          data[dst + 1] = bdRgb[1];
          data[dst + 2] = bdRgb[2];
          data[dst + 3] = 255;
          dst += 4;
        }
        continue;
      }

      const tileY = sy >> 3;
      const py = sy & 7;

      if (band.screenMode === 3) {
        const color0Opaque = (band.r8 & 0x20) !== 0;
        const pntBase = (band.r2 & 0x7f) * 0x400;
        const pgtBase = (band.r4 & 0x3f) * 0x800;
        const subRow = (tileY & 3) * 2 + (py >= 4 ? 1 : 0);
        const pntRow = pntBase + tileY * COLS;
        let dst = sy * MSX_WIDTH * 4;

        for (let tileX = 0; tileX < COLS; tileX++) {
          const ch = this.vram[(pntRow + tileX) & 0x1ffff];
          const byte = this.vram[(pgtBase + ch * 8 + subRow) & 0x1ffff];
          const cLeft = (byte >> 4) & 0x0f;
          const cRight = byte & 0x0f;
          const rgbL = !color0Opaque && cLeft === 0 ? bdRgb : (this.paletteRgb[cLeft] ?? bdRgb);
          const rgbR = !color0Opaque && cRight === 0 ? bdRgb : (this.paletteRgb[cRight] ?? bdRgb);
          for (let px = 0; px < 4; px++) {
            data[dst] = rgbL[0];
            data[dst + 1] = rgbL[1];
            data[dst + 2] = rgbL[2];
            data[dst + 3] = 255;
            dst += 4;
          }
          for (let px = 0; px < 4; px++) {
            data[dst] = rgbR[0];
            data[dst + 1] = rgbR[1];
            data[dst + 2] = rgbR[2];
            data[dst + 3] = 255;
            dst += 4;
          }
        }
      } else {
        const useExtendedColor =
          band.screenMode === 2 ||
          band.screenMode === 4 ||
          band.vramExtendedColor ||
          ((band.r0 & 0x06) !== 0 && (band.r1 & 0x18) === 0);
        const nameTableBase = ((band.r2 & 0x7f) * 0x0400) & 0x1ffff;
        const patTableBase = useExtendedColor
          ? ((band.r4 & 0x3c) * 0x0800) & 0x1ffff
          : ((band.r4 & 0x3f) * 0x0800) & 0x1ffff;
        const colHigh = (band.r10 & 0x07) << 14;
        const colTableBase = useExtendedColor
          ? (colHigh | ((band.r3 & 0x80) !== 0 ? 0x2000 : 0x0000)) & 0x1ffff
          : (colHigh | ((band.r3 & 0xff) * 0x0040)) & 0x1ffff;
        const isGraphic3 = band.screenMode === 4 || ((band.r0 & 0x0e) === 0x04 && (band.r1 & 0x18) === 0);
        const implicitFull3Bank =
          useExtendedColor &&
          !isGraphic3 &&
          (band.r0 & 0x06) === 0 &&
          band.r3 === 0x80 &&
          band.r4 === 0x00;
        const third = tileY >> 3;
        const patBankMask = isGraphic3 || implicitFull3Bank ? 0x03 : band.r4 & 0x03;
        const colBankMask = isGraphic3 || implicitFull3Bank ? 0x03 : (band.r3 >> 5) & 0x03;
        const colChMask = isGraphic3 || implicitFull3Bank ? 0xff : ((band.r3 & 0x1f) << 3) | 0x07;
        const patBankOffset = useExtendedColor ? (third & patBankMask) * 0x0800 : 0;
        const colBankOffset = useExtendedColor ? (third & colBankMask) * 0x0800 : 0;
        const bgRgb = (band.r8 & 0x20) !== 0 ? this.getColorRgb(0) : bdRgb;

        const pntRow = nameTableBase + tileY * COLS;
        let dst = sy * MSX_WIDTH * 4;
        for (let tileX = 0; tileX < COLS; tileX++) {
          const ch = this.vram[(pntRow + tileX) & 0x1ffff];
          const maskedCh = useExtendedColor ? ch & colChMask : ch;
          const patByte = this.vram[(patTableBase + patBankOffset + maskedCh * 8 + py) & 0x1ffff];
          const colByte = useExtendedColor
            ? this.vram[(colTableBase + colBankOffset + maskedCh * 8 + py) & 0x1ffff]
            : this.vram[(colTableBase + (ch >> 3)) & 0x1ffff];
          const fgIdx = (colByte >> 4) & 0x0f;
          const bgIdx = colByte & 0x0f;
          const fgRgb = fgIdx === 0 ? bgRgb : (this.paletteRgb[fgIdx] ?? bgRgb);
          const cellBgRgb = bgIdx === 0 ? bgRgb : (this.paletteRgb[bgIdx] ?? bgRgb);
          for (let bit = 0; bit < 8; bit++) {
            const rgb = (patByte & (0x80 >> bit)) !== 0 ? fgRgb : cellBgRgb;
            data[dst] = rgb[0];
            data[dst + 1] = rgb[1];
            data[dst + 2] = rgb[2];
            data[dst + 3] = 255;
            dst += 4;
          }
        }
      }
    }

    if (this.hasActiveSprites && (this.vdpRegs[8] & 0x02) === 0) {
      this.renderVramAndSpritesToBuffer(false);
    }
  }

  public tickCursor(dtSec: number): void {
    const prev = Math.floor(this.cursorBlinkPhase * 2);
    this.cursorBlinkPhase += dtSec;
    const next = Math.floor(this.cursorBlinkPhase * 2);
    if (prev !== next && !this.vramCustomized) {
      this.render();
    }
  }

  /**
   * Renders TMS9918A / V9938 SCREEN 3 (Multicolor mode: 64x48 blocks of 4x4 pixels) directly
   * from 128KB VRAM using VDP(2) PNT base ((R#2 & 0x7F) * 0x400) and VDP(4) PGT base
   * ((R#4 & 0x3F) * 0x800). Respects VDP R#8 TP (color 0 opaque) and SPD (sprite disable).
   */
  private renderScreen3ToBuffer(): void {
    const data = this.vdpImageData.data;
    const color0Opaque = (this.vdpRegs[8] & 0x20) !== 0;
    const bdRgb = this.paletteRgb[this.bdColor & 0x0f] ?? MSX_RGB[0];
    const pntBase = (this.vdpRegs[2] & 0x7f) * 0x400;
    const pgtBase = (this.vdpRegs[4] & 0x3f) * 0x800;

    for (let tileY = 0; tileY < ROWS; tileY++) {
      const subRow = (tileY & 3) * 2;
      const pntRow = pntBase + tileY * COLS;
      const baseScreenY = tileY * 8;
      for (let tileX = 0; tileX < COLS; tileX++) {
        const ch = this.vram[(pntRow + tileX) & 0x1ffff];
        const patAddr = pgtBase + ch * 8 + subRow;
        const topByte = this.vram[patAddr & 0x1ffff];
        const botByte = this.vram[(patAddr + 1) & 0x1ffff];

        const c00 = (topByte >> 4) & 0x0f;
        const c01 = topByte & 0x0f;
        const c10 = (botByte >> 4) & 0x0f;
        const c11 = botByte & 0x0f;

        const rgb00 = !color0Opaque && c00 === 0 ? bdRgb : (this.paletteRgb[c00] ?? bdRgb);
        const rgb01 = !color0Opaque && c01 === 0 ? bdRgb : (this.paletteRgb[c01] ?? bdRgb);
        const rgb10 = !color0Opaque && c10 === 0 ? bdRgb : (this.paletteRgb[c10] ?? bdRgb);
        const rgb11 = !color0Opaque && c11 === 0 ? bdRgb : (this.paletteRgb[c11] ?? bdRgb);

        const baseX = tileX * 8;
        // Top 4 scanlines of 8x8 cell (left 4px = rgb00, right 4px = rgb01)
        for (let py = 0; py < 4; py++) {
          let dst = ((baseScreenY + py) * MSX_WIDTH + baseX) * 4;
          for (let px = 0; px < 4; px++) {
            data[dst] = rgb00[0];
            data[dst + 1] = rgb00[1];
            data[dst + 2] = rgb00[2];
            data[dst + 3] = 255;
            dst += 4;
          }
          for (let px = 0; px < 4; px++) {
            data[dst] = rgb01[0];
            data[dst + 1] = rgb01[1];
            data[dst + 2] = rgb01[2];
            data[dst + 3] = 255;
            dst += 4;
          }
        }
        // Bottom 4 scanlines of 8x8 cell (left 4px = rgb10, right 4px = rgb11)
        for (let py = 4; py < 8; py++) {
          let dst = ((baseScreenY + py) * MSX_WIDTH + baseX) * 4;
          for (let px = 0; px < 4; px++) {
            data[dst] = rgb10[0];
            data[dst + 1] = rgb10[1];
            data[dst + 2] = rgb10[2];
            data[dst + 3] = 255;
            dst += 4;
          }
          for (let px = 0; px < 4; px++) {
            data[dst] = rgb11[0];
            data[dst + 1] = rgb11[1];
            data[dst + 2] = rgb11[2];
            data[dst + 3] = 255;
            dst += 4;
          }
        }
      }
    }

    if (this.hasActiveSprites && (this.vdpRegs[8] & 0x02) === 0) {
      this.renderVramAndSpritesToBuffer(false);
    }
  }

  private renderVramAndSpritesToBuffer(
    drawVramTiles: boolean,
    hqTextCollector?: HqVramTextCell[]
  ): void {
    const data = this.vdpImageData.data;
    // On TMS9918A / V9938 (SCREEN 1, 2, 4), color code 0 in either nibble of the Color Table
    // is transparent and shows the VDP R#7 backdrop color (unless V9938 R#8 bit 5 TP is set).
    const bgRgb =
      (this.vdpRegs[8] & 0x20) !== 0
        ? this.getColorRgb(0)
        : this.getColorRgb(this.vdpRegs[7] & 0x0f);

    if (hqTextCollector) {
      this.hasSpriteTileMask = false;
      this.spriteTileMask.fill(0);
    }

    if (drawVramTiles) {
      // Render TMS9918A / V9938 32x24 Name Table at VDP(2) * 0x400:
      // - Standard SCREEN 1 (!useExtendedColor): single pattern bank (VDP(4) * 0x800) + 32-byte color table (VDP(3) * 0x40 + (ch >> 3))
      // - Extended SCREEN 1.5/2/4 (useExtendedColor): 3 pattern/color banks with per-row color attributes
      const useExtendedColor =
        this.screenMode === 2 ||
        this.screenMode === 4 ||
        this.vramExtendedColor ||
        ((this.vdpRegs[0] & 0x06) !== 0 && (this.vdpRegs[1] & 0x18) === 0);
      const nameTableBase =
        this.screenMode === 1 || this.screenMode === 2 || this.screenMode === 4
          ? this.getDisplayNameTableBase()
          : 0x1800;
      const patTableBase = useExtendedColor
        ? ((this.vdpRegs[4] & 0x3c) * 0x0800) & 0x1ffff
        : ((this.vdpRegs[4] & 0x3f) * 0x0800) & 0x1ffff;
      const colHigh = (this.vdpRegs[10] & 0x07) << 14;
      const colTableBase = useExtendedColor
        ? (colHigh | ((this.vdpRegs[3] & 0x80) !== 0 ? 0x2000 : 0x0000)) & 0x1ffff
        : (colHigh | ((this.vdpRegs[3] & 0xff) * 0x0040)) & 0x1ffff;
      const isGraphic3 =
        this.screenMode === 4 || ((this.vdpRegs[0] & 0x0e) === 0x04 && (this.vdpRegs[1] & 0x18) === 0);
      const implicitFull3Bank =
        useExtendedColor &&
        !isGraphic3 &&
        (this.vdpRegs[0] & 0x06) === 0 &&
        this.vdpRegs[3] === 0x80 &&
        this.vdpRegs[4] === 0x00;
      const patBankMask = isGraphic3 || implicitFull3Bank ? 0x03 : this.vdpRegs[4] & 0x03;
      const colBankMask = isGraphic3 || implicitFull3Bank ? 0x03 : (this.vdpRegs[3] >> 5) & 0x03;
      const colChMask = isGraphic3 || implicitFull3Bank ? 0xff : ((this.vdpRegs[3] & 0x1f) << 3) | 0x07;

      for (let tileY = 0; tileY < ROWS; tileY++) {
        const third = tileY >> 3;
        const patBankOffset = useExtendedColor ? (third & patBankMask) * 0x0800 : 0;
        const colBankOffset = useExtendedColor ? (third & colBankMask) * 0x0800 : 0;
        for (let tileX = 0; tileX < COLS; tileX++) {
          const ch = this.vram[(nameTableBase + tileY * COLS + tileX) & 0x1ffff];
          const maskedCh = useExtendedColor ? ch & colChMask : ch;
          const patBase = (patTableBase + patBankOffset + maskedCh * 8) & 0x1ffff;
          const colBase = useExtendedColor
            ? (colTableBase + colBankOffset + maskedCh * 8) & 0x1ffff
            : (colTableBase + (ch >> 3)) & 0x1ffff;

          if (hqTextCollector && this.isUnmodifiedRomChar(ch, patBase, false)) {
            let firstFgIdx = -1;
            let multiColor = false;
            let hasVisibleFg = false;
            let rowHexes: string[] | null = null;

            for (let py = 0; py < 8; py++) {
              const patByte = this.vram[(patBase + py) & 0x1ffff];
              const colByte = useExtendedColor
                ? this.vram[(colBase + py) & 0x1ffff]
                : this.vram[colBase];
              const fgIdx = (colByte >> 4) & 0x0f;
              const bgIdx = colByte & 0x0f;
              const cellBgRgb = bgIdx === 0 ? bgRgb : (this.paletteRgb[bgIdx] ?? bgRgb);

              if (patByte !== 0) {
                const effFgRgb = fgIdx === 0 ? bgRgb : (this.paletteRgb[fgIdx] ?? bgRgb);
                if (
                  effFgRgb[0] !== cellBgRgb[0] ||
                  effFgRgb[1] !== cellBgRgb[1] ||
                  effFgRgb[2] !== cellBgRgb[2]
                ) {
                  hasVisibleFg = true;
                }
                if (firstFgIdx < 0) {
                  firstFgIdx = fgIdx;
                } else if (fgIdx !== firstFgIdx) {
                  multiColor = true;
                }
              }

              const screenY = tileY * 8 + py;
              let dst = (screenY * MSX_WIDTH + tileX * 8) * 4;
              for (let bit = 0; bit < 8; bit++) {
                data[dst] = cellBgRgb[0];
                data[dst + 1] = cellBgRgb[1];
                data[dst + 2] = cellBgRgb[2];
                data[dst + 3] = 255;
                dst += 4;
              }
            }

            if (hasVisibleFg && firstFgIdx >= 0) {
              const fgRgb0 = firstFgIdx === 0 ? bgRgb : (this.paletteRgb[firstFgIdx] ?? bgRgb);
              const fgHex = this.rgbToHex(fgRgb0);
              if (multiColor && useExtendedColor) {
                rowHexes = [];
                for (let py = 0; py < 8; py++) {
                  const colByte = this.vram[(colBase + py) & 0x1ffff];
                  const fgIdx = (colByte >> 4) & 0x0f;
                  const rgb = fgIdx === 0 ? bgRgb : (this.paletteRgb[fgIdx] ?? bgRgb);
                  rowHexes.push(this.rgbToHex(rgb));
                }
              }
              hqTextCollector.push({
                tileX,
                tileY,
                code: ch,
                ch: MSX_HQ_REPLACEABLE_CHAR[ch],
                fgHex,
                fgRowHexes: rowHexes,
              });
            }
            continue;
          }

          for (let py = 0; py < 8; py++) {
            const patByte = this.vram[(patBase + py) & 0x1ffff];
            const colByte = useExtendedColor
              ? this.vram[(colBase + py) & 0x1ffff]
              : this.vram[colBase];
            const fgIdx = (colByte >> 4) & 0x0f;
            const bgIdx = colByte & 0x0f;
            const fgRgb = fgIdx === 0 ? bgRgb : (this.paletteRgb[fgIdx] ?? bgRgb);
            const cellBgRgb = bgIdx === 0 ? bgRgb : (this.paletteRgb[bgIdx] ?? bgRgb);

            const screenY = tileY * 8 + py;
            let dst = (screenY * MSX_WIDTH + tileX * 8) * 4;
            for (let bit = 7; bit >= 0; bit--) {
              const rgb = (patByte & (1 << bit)) !== 0 ? fgRgb : cellBgRgb;
              data[dst] = rgb[0];
              data[dst + 1] = rgb[1];
              data[dst + 2] = rgb[2];
              data[dst + 3] = 255;
              dst += 4;
            }
          }
        }
      }
    }

    // Draw TMS9918A / V9938 hardware sprites (patterns stored in VRAM 0x3800..0x3FFF or 0x7800/0xF000)
    if (this.hasActiveSprites && (this.vdpRegs[8] & 0x02) === 0) {
      const displayH = !drawVramTiles && this.screenMode >= 5 ? this.gfxHeight : MSX_HEIGHT;
      const sentinelY = this.getSpriteEndSentinelY();
      let maxPlane = 32;
      for (let i = 0; i < 32; i++) {
        if (this.spritePlanes[i].y === sentinelY) {
          maxPlane = i;
          break;
        }
      }

      const is16 = this.spriteSize >= 2;
      const mag = this.spriteSize === 1 || this.spriteSize === 3 ? 2 : 1;
      const size = (is16 ? 16 : 8) * mag;
      const sptBase = this.getSpritePatternBase();

      if (this.screenMode >= 4) {
        // V9938/V9958 Sprite Mode 2 (SCREEN 4..12): per-line color, EC (bit 7), and CC (bit 6 OR-combine)
        // stored in Sprite Color Table at SAT - 0x0200 (16 bytes per plane).
        const sctBase = this.getSpriteColorBase();
        const totalPixels = MSX_WIDTH * displayH;
        const colBuf = this.spriteMode2Col;
        const lockBuf = this.spriteMode2Lock;
        colBuf.fill(0, 0, totalPixels);
        lockBuf.fill(0, 0, totalPixels);

        const rowsPerSprite = is16 ? 16 : 8;
        const vScroll = this.screenMode >= 5 ? (this.vdpRegs[23] & 0xff) : 0;
        for (let p = 0; p < maxPlane; p++) {
          const sp = this.spritePlanes[p];
          const baseY = this.getEffectiveSpriteY((sp.y - vScroll) & 0xff) + 1;
          if (baseY >= displayH || baseY <= -size) continue;

          const patOffset = is16
            ? sptBase + (sp.pattern & 63) * 32
            : sptBase + (sp.pattern & 255) * 8;
          const planeSct = (sctBase + p * 16) & 0x1ffff;

          for (let row = 0; row < rowsPerSprite; row++) {
            const colByte = this.vram[(planeSct + row) & 0x1ffff];
            const c = colByte & 0x0f;
            const cc = (colByte & 0x40) !== 0;
            const ec = (colByte & 0x80) !== 0;
            if (c === 0 && !cc) continue;
            const lineBaseX = ec ? sp.x - 32 : sp.x;

            const leftByte = is16
              ? this.vram[(patOffset + (row < 8 ? row : 8 + (row - 8))) & 0x1ffff]
              : this.vram[(patOffset + row) & 0x1ffff];
            const rightByte = is16
              ? this.vram[(patOffset + (row < 8 ? 16 + row : 24 + (row - 8))) & 0x1ffff]
              : 0;
            if (leftByte === 0 && rightByte === 0) continue;

            for (let my = 0; my < mag; my++) {
              const sy = baseY + row * mag + my;
              if (sy < 0 || sy >= displayH) continue;
              const rowIdx = sy * MSX_WIDTH;

              if (leftByte !== 0) {
                for (let col = 0; col < 8; col++) {
                  if ((leftByte & (0x80 >> col)) === 0) continue;
                  for (let mx = 0; mx < mag; mx++) {
                    const sx = lineBaseX + col * mag + mx;
                    if (sx < 0 || sx >= MSX_WIDTH) continue;
                    const idx = rowIdx + sx;
                    if (!cc) {
                      if (colBuf[idx] === 0) {
                        colBuf[idx] = c;
                      } else {
                        lockBuf[idx] = 1;
                      }
                    } else if (lockBuf[idx] === 0) {
                      colBuf[idx] = (colBuf[idx] | c) & 0x0f;
                    }
                  }
                }
              }

              if (is16 && rightByte !== 0) {
                for (let col = 0; col < 8; col++) {
                  if ((rightByte & (0x80 >> col)) === 0) continue;
                  for (let mx = 0; mx < mag; mx++) {
                    const sx = lineBaseX + (8 + col) * mag + mx;
                    if (sx < 0 || sx >= MSX_WIDTH) continue;
                    const idx = rowIdx + sx;
                    if (!cc) {
                      if (colBuf[idx] === 0) {
                        colBuf[idx] = c;
                      } else {
                        lockBuf[idx] = 1;
                      }
                    } else if (lockBuf[idx] === 0) {
                      colBuf[idx] = (colBuf[idx] | c) & 0x0f;
                    }
                  }
                }
              }
            }
          }
        }

        const trackSpriteTiles = Boolean(hqTextCollector && hqTextCollector.length > 0);
        for (let idx = 0; idx < totalPixels; idx++) {
          const c = colBuf[idx];
          if (c === 0) continue;
          const rgb = this.paletteRgb[c] ?? MSX_RGB[15];
          const dst = idx * 4;
          data[dst] = rgb[0];
          data[dst + 1] = rgb[1];
          data[dst + 2] = rgb[2];
          data[dst + 3] = 255;
          if (trackSpriteTiles) {
            const sy = idx >> 8;
            if (sy < MSX_HEIGHT) {
              const sx = idx & 0xff;
              this.spriteTileMask[(sy >> 3) * COLS + (sx >> 3)] = 1;
              this.hasSpriteTileMask = true;
            }
          }
        }
      } else {
        const trackSpriteTiles = Boolean(hqTextCollector && hqTextCollector.length > 0);
        for (let p = maxPlane - 1; p >= 0; p--) {
          const sp = this.spritePlanes[p];
          if (sp.color === 0) continue;
          const baseY = this.getEffectiveSpriteY(sp.y) + 1;
          const baseX = sp.ec ? sp.x - 32 : sp.x;
          if (baseY >= displayH || baseY <= -size) continue;

          const rgb = this.paletteRgb[sp.color & 0x0f] ?? MSX_RGB[15];
          const patOffset = is16
            ? sptBase + (sp.pattern & 63) * 32
            : sptBase + (sp.pattern & 255) * 8;

          if (is16) {
            for (let q = 0; q < 4; q++) {
              const qx = q >= 2 ? 8 : 0;
              const qy = q % 2 === 1 ? 8 : 0;
              const byteBase = patOffset + q * 8;
              for (let row = 0; row < 8; row++) {
                const b = this.vram[byteBase + row];
                if (b === 0) continue;
                for (let col = 0; col < 8; col++) {
                  if ((b & (0x80 >> col)) === 0) continue;
                  for (let my = 0; my < mag; my++) {
                    const sy = baseY + (qy + row) * mag + my;
                    if (sy < 0 || sy >= displayH) continue;
                    for (let mx = 0; mx < mag; mx++) {
                      const sx = baseX + (qx + col) * mag + mx;
                      if (sx < 0 || sx >= MSX_WIDTH) continue;
                      const dst = (sy * MSX_WIDTH + sx) * 4;
                      data[dst] = rgb[0];
                      data[dst + 1] = rgb[1];
                      data[dst + 2] = rgb[2];
                      data[dst + 3] = 255;
                      if (trackSpriteTiles && sy < MSX_HEIGHT) {
                        this.spriteTileMask[(sy >> 3) * COLS + (sx >> 3)] = 1;
                        this.hasSpriteTileMask = true;
                      }
                    }
                  }
                }
              }
            }
          } else {
            for (let row = 0; row < 8; row++) {
              const b = this.vram[patOffset + row];
              if (b === 0) continue;
              for (let col = 0; col < 8; col++) {
                if ((b & (0x80 >> col)) === 0) continue;
                for (let my = 0; my < mag; my++) {
                  const sy = baseY + row * mag + my;
                  if (sy < 0 || sy >= displayH) continue;
                  for (let mx = 0; mx < mag; mx++) {
                    const sx = baseX + col * mag + mx;
                    if (sx < 0 || sx >= MSX_WIDTH) continue;
                    const dst = (sy * MSX_WIDTH + sx) * 4;
                    data[dst] = rgb[0];
                    data[dst + 1] = rgb[1];
                    data[dst + 2] = rgb[2];
                    data[dst + 3] = 255;
                    if (trackSpriteTiles && sy < MSX_HEIGHT) {
                      this.spriteTileMask[(sy >> 3) * COLS + (sx >> 3)] = 1;
                      this.hasSpriteTileMask = true;
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  private ensureVdpBuffer(targetHeight = MSX_HEIGHT): void {
    if (this.vdpCanvas.width !== MSX_WIDTH || this.vdpCanvas.height !== targetHeight) {
      this.vdpCanvas.width = MSX_WIDTH;
      this.vdpCanvas.height = targetHeight;
      this.vdpImageData = this.vdpCtx.createImageData(MSX_WIDTH, targetHeight);
      this.vdpData32 = new Uint32Array(this.vdpImageData.data.buffer);
    }
  }

  private ensureGfxBuffer(targetHeight = this.gfxHeight): void {
    if (this.gfxCanvas.width !== this.gfxWidth || this.gfxCanvas.height !== targetHeight) {
      this.gfxCanvas.width = this.gfxWidth;
      this.gfxCanvas.height = targetHeight;
      this.gfxImageData = this.gfxCtx.createImageData(this.gfxWidth, targetHeight);
      this.gfxData32 = new Uint32Array(this.gfxImageData.data.buffer);
    }
  }

  /**
   * Fast 32-bit rolling checksum over a framebuffer's Uint32Array (~0.04ms for 256x192)
   * used to skip redundant WebGL texture uploads and curve-shader passes on unchanged frames.
   */
  private hashPixels32(data32: Uint32Array): number {
    let h = 2166136261 | 0;
    const len = data32.length;
    for (let i = 0; i < len; i++) {
      h = Math.imul(h ^ data32[i], 16777619);
    }
    return h | 0;
  }

  /**
   * Composites non-transparent hardware sprite pixels from `vdpData32` (256 x gfxHeight)
   * directly onto `gfxData32` (gfxWidth x gfxHeight or 2*gfxHeight in interlace) without
   * intermediate Canvas2D putImageData / drawImage roundtrips.
   */
  private compositeVdpSpritesOntoGfxBuffer(): void {
    const srcW = MSX_WIDTH;
    const srcH = this.vdpCanvas.height;
    const dstW = this.gfxCanvas.width;
    const dstH = this.gfxCanvas.height;
    const src32 = this.vdpData32;
    const dst32 = this.gfxData32;
    const xScale = dstW === srcW * 2 ? 2 : 1;
    const yScale = dstH === srcH * 2 ? 2 : 1;

    if (xScale === 1 && yScale === 1 && srcW === dstW && srcH === dstH) {
      const len = src32.length;
      for (let i = 0; i < len; i++) {
        const px = src32[i];
        if (px !== 0) {
          dst32[i] = px;
        }
      }
      return;
    }

    for (let y = 0; y < srcH; y++) {
      const srcRow = y * srcW;
      const dstY0 = y * yScale;
      if (dstY0 >= dstH) break;
      for (let x = 0; x < srcW; x++) {
        const px = src32[srcRow + x];
        if (px === 0) continue;
        const dstX = x * xScale;
        for (let dy = 0; dy < yScale; dy++) {
          const rowBase = (dstY0 + dy) * dstW + dstX;
          dst32[rowBase] = px;
          if (xScale === 2) {
            dst32[rowBase + 1] = px;
          }
        }
      }
    }
  }

  private isInterlaceAlternating(): boolean {
    // V9938/V9958 R#9: Bit 3 (IL=0x08) and Bit 2 (EO=0x04) interlace alternating even/odd pages
    return this.screenMode >= 5 && (this.vdpRegs[9] & 0x0c) === 0x0c;
  }

  /**
   * Fast ImageData framebuffer renderer for MSX2 bitmap modes (SCREEN 5/6/7/8),
   * supporting R#23 vertical scroll, R#26/R#27/R#25 horizontal scroll, R#8 TP (color 0 opaque), and R#9 IL+EO interlace.
   */
  private renderBitmapFramebuffer(skipPutImageData = false): void {
    const interlace = this.isInterlaceAlternating();
    const w = this.gfxWidth;
    const h = this.gfxHeight;
    const outH = interlace ? h * 2 : h;
    this.ensureGfxBuffer(outH);
    const data = this.gfxImageData.data;
    const vScroll = this.vdpRegs[23] & 0xff;
    const sp2 = (this.vdpRegs[25] & 0x01) !== 0;
    const hScroll256 = ((this.vdpRegs[26] & 0x3f) * 8 - (this.vdpRegs[27] & 0x07)) & 0x1ff;
    const hScroll = w > 256 ? (hScroll256 << 1) & 0x3ff : hScroll256;
    const wMask = w - 1;
    const totalMask = (w << 1) - 1;
    const color0Opaque = (this.vdpRegs[8] & 0x20) !== 0;
    const maskLeft8 = (this.vdpRegs[25] & 0x02) !== 0;
    const maskLimit = w > 256 ? 16 : 8;
    const bgRgb = this.getColorRgb(this.bgColor);
    const bdRgb = this.getColorRgb(this.bdColor);
    const isDirect8 = this.screenMode === 8 || this.screenMode >= 10;

    const pageMask = this.getVdpPageMask();
    const primaryIdx = (interlace ? (this.displayPage & ~1) : this.displayPage) & pageMask;
    const secondaryIdx = (primaryIdx ^ 1) & pageMask;
    const evenPage = this.gfxPages[primaryIdx];
    const oddPage = interlace ? this.gfxPages[secondaryIdx] : evenPage;
    const rightPage = sp2 && !interlace ? this.gfxPages[secondaryIdx] : evenPage;

    const fillRow = (leftPage: Int16Array, secondPage: Int16Array, srcY: number, dstY: number): void => {
      const rowOffset = srcY * w;
      let dst = dstY * w * 4;
      for (let x = 0; x < w; x++) {
        let c: number;
        if (hScroll === 0) {
          c = leftPage[rowOffset + x];
        } else if (sp2 && !interlace) {
          const totalX = (x + hScroll) & totalMask;
          c = totalX < w ? leftPage[rowOffset + totalX] : secondPage[rowOffset + (totalX - w)];
        } else {
          c = leftPage[rowOffset + ((x + hScroll) & wMask)];
        }
        let r: number;
        let g: number;
        let b: number;
        if (maskLeft8 && x < maskLimit) {
          r = bdRgb[0];
          g = bdRgb[1];
          b = bdRgb[2];
        } else if (c < 0 || (!isDirect8 && !color0Opaque && c === 0)) {
          r = bgRgb[0];
          g = bgRgb[1];
          b = bgRgb[2];
        } else if (isDirect8) {
          const v = c & 0xff;
          const g3 = (v >> 5) & 0x07;
          const r3 = (v >> 2) & 0x07;
          const b2 = v & 0x03;
          r = (r3 * 255 + 3) / 7 | 0;
          g = (g3 * 255 + 3) / 7 | 0;
          b = b2 * 85;
        } else {
          const rgb = this.paletteRgb[c & 0x0f] ?? bgRgb;
          r = rgb[0];
          g = rgb[1];
          b = rgb[2];
        }
        data[dst] = r;
        data[dst + 1] = g;
        data[dst + 2] = b;
        data[dst + 3] = 255;
        dst += 4;
      }
    };

    for (let y = 0; y < h; y++) {
      const srcY = (y + vScroll) & 0xff;
      if (interlace) {
        fillRow(evenPage, evenPage, srcY, y * 2);
        fillRow(oddPage, oddPage, srcY, y * 2 + 1);
      } else {
        fillRow(evenPage, rightPage, srcY, y);
      }
    }
    if (!skipPutImageData) {
      this.gfxCtx.putImageData(this.gfxImageData, 0, 0);
    }
  }

  private isYjkEnabled(): boolean {
    return this.screenMode >= 8 && (this.vdpRegs[25] & 0x08) !== 0;
  }

  /**
   * V9958 MSX2+ YJK (SCREEN 12: 19,268 colors) and YJK+YAE (SCREEN 10/11) framebuffer decoder.
   * Each 4-pixel horizontal group (x & ~3 .. (x & ~3) + 3) shares 6-bit signed K (pixels 0,1)
   * and 6-bit signed J (pixels 2,3), while each pixel's upper 5 bits (or 4 bits in YAE) give Y.
   */
  private renderYjkFramebuffer(skipPutImageData = false): void {
    const interlace = this.isInterlaceAlternating();
    const w = this.gfxWidth;
    const h = this.gfxHeight;
    const outH = interlace ? h * 2 : h;
    this.ensureGfxBuffer(outH);
    const data = this.gfxImageData.data;
    const bgByte = this.bgColor & 0xff;
    const isYae = (this.vdpRegs[25] & 0x10) !== 0;
    const sp2 = (this.vdpRegs[25] & 0x01) !== 0;
    const hScroll = ((this.vdpRegs[26] & 0x3f) * 8 - (this.vdpRegs[27] & 0x07)) & 0x1ff;
    const color0Opaque = (this.vdpRegs[8] & 0x20) !== 0;
    const maskLeft8 = (this.vdpRegs[25] & 0x02) !== 0;
    const bdRgb = isYae
      ? (this.paletteRgb[this.bdColor & 0x0f] ?? MSX_RGB[4])
      : this.getColorRgb(this.bdColor);
    const quad = this.yjkQuad;
    const vScroll = this.vdpRegs[23] & 0xff;

    const pageMask = this.getVdpPageMask();
    const primaryIdx = (interlace ? (this.displayPage & ~1) : this.displayPage) & pageMask;
    const secondaryIdx = (primaryIdx ^ 1) & pageMask;
    const evenPage = this.gfxPages[primaryIdx];
    const oddPage = interlace ? this.gfxPages[secondaryIdx] : evenPage;
    const rightPage = sp2 && !interlace ? this.gfxPages[secondaryIdx] : evenPage;

    const writeYjkPixel = (dst: number, p: number, j: number, k: number): void => {
      if (isYae && (p & 0x08) !== 0) {
        const palIdx = (p >> 4) & 0x0f;
        const rgb =
          !color0Opaque && palIdx === 0
            ? bdRgb
            : (this.paletteRgb[palIdx] ?? MSX_RGB[15]);
        data[dst] = rgb[0];
        data[dst + 1] = rgb[1];
        data[dst + 2] = rgb[2];
        data[dst + 3] = 255;
      } else {
        const y5 = isYae ? (p >> 3) & 0x1e : (p >> 3) & 0x1f;
        let r5 = y5 + j;
        let g5 = y5 + k;
        let b5 = (5 * y5 - 2 * j - k) >> 2;
        if (r5 < 0) r5 = 0;
        else if (r5 > 31) r5 = 31;
        if (g5 < 0) g5 = 0;
        else if (g5 > 31) g5 = 31;
        if (b5 < 0) b5 = 0;
        else if (b5 > 31) b5 = 31;
        data[dst] = (r5 << 3) | (r5 >> 2);
        data[dst + 1] = (g5 << 3) | (g5 >> 2);
        data[dst + 2] = (b5 << 3) | (b5 >> 2);
        data[dst + 3] = 255;
      }
    };

    const decodeRow = (leftPage: Int16Array, secondPage: Int16Array, srcY: number, dstY: number): void => {
      const rowOffset = srcY * w;
      if (hScroll === 0) {
        for (let x = 0; x < w; x += 4) {
          const raw0 = leftPage[rowOffset + x];
          const raw1 = leftPage[rowOffset + x + 1];
          const raw2 = leftPage[rowOffset + x + 2];
          const raw3 = leftPage[rowOffset + x + 3];

          const p0 = (raw0 >= 0 ? raw0 : bgByte) & 0xff;
          const p1 = (raw1 >= 0 ? raw1 : bgByte) & 0xff;
          const p2 = (raw2 >= 0 ? raw2 : bgByte) & 0xff;
          const p3 = (raw3 >= 0 ? raw3 : bgByte) & 0xff;

          quad[0] = p0;
          quad[1] = p1;
          quad[2] = p2;
          quad[3] = p3;

          const kRaw = (p0 & 7) | ((p1 & 7) << 3);
          const jRaw = (p2 & 7) | ((p3 & 7) << 3);
          const k = kRaw >= 32 ? kRaw - 64 : kRaw;
          const j = jRaw >= 32 ? jRaw - 64 : jRaw;

          let dst = (dstY * w + x) * 4;
          for (let i = 0; i < 4; i++) {
            if (maskLeft8 && x + i < 8) {
              data[dst] = bdRgb[0];
              data[dst + 1] = bdRgb[1];
              data[dst + 2] = bdRgb[2];
              data[dst + 3] = 255;
            } else {
              writeYjkPixel(dst, quad[i], j, k);
            }
            dst += 4;
          }
        }
        return;
      }

      const xMask = sp2 && !interlace ? 0x1ff : 0xff;
      let cachedKey = -1;
      let j = 0;
      let k = 0;
      let dst = dstY * w * 4;
      for (let x = 0; x < w; x++) {
        if (maskLeft8 && x < 8) {
          data[dst] = bdRgb[0];
          data[dst + 1] = bdRgb[1];
          data[dst + 2] = bdRgb[2];
          data[dst + 3] = 255;
          dst += 4;
          continue;
        }
        const totalX = (x + hScroll) & xMask;
        const page = totalX < w ? leftPage : secondPage;
        const localX = totalX & 0xff;
        const qBase = localX & ~3;
        const key = (totalX >= w ? 0x100 : 0) | qBase;
        if (key !== cachedKey) {
          cachedKey = key;
          const raw0 = page[rowOffset + qBase];
          const raw1 = page[rowOffset + qBase + 1];
          const raw2 = page[rowOffset + qBase + 2];
          const raw3 = page[rowOffset + qBase + 3];
          quad[0] = (raw0 >= 0 ? raw0 : bgByte) & 0xff;
          quad[1] = (raw1 >= 0 ? raw1 : bgByte) & 0xff;
          quad[2] = (raw2 >= 0 ? raw2 : bgByte) & 0xff;
          quad[3] = (raw3 >= 0 ? raw3 : bgByte) & 0xff;
          const kRaw = (quad[0] & 7) | ((quad[1] & 7) << 3);
          const jRaw = (quad[2] & 7) | ((quad[3] & 7) << 3);
          k = kRaw >= 32 ? kRaw - 64 : kRaw;
          j = jRaw >= 32 ? jRaw - 64 : jRaw;
        }
        writeYjkPixel(dst, quad[localX & 3], j, k);
        dst += 4;
      }
    };

    for (let y = 0; y < h; y++) {
      const srcY = (y + vScroll) & 0xff;
      if (interlace) {
        decodeRow(evenPage, evenPage, srcY, y * 2);
        decodeRow(oddPage, oddPage, srcY, y * 2 + 1);
      } else {
        decodeRow(evenPage, rightPage, srcY, y);
      }
    }
    if (!skipPutImageData) {
      this.gfxCtx.putImageData(this.gfxImageData, 0, 0);
    }
  }

  private renderNativeGfxPageToVdpBuffer(page: Int16Array): void {
    const h = Math.min(MSX_HEIGHT, this.gfxHeight);
    const w = Math.min(MSX_WIDTH, this.gfxWidth);
    const data32 = this.vdpData32;
    const isIndexed16 = this.screenMode !== 8 && (this.screenMode < 10 || this.screenMode > 12);
    if (isIndexed16) {
      const bgAbgr = this.paletteAbgr[((this.bgColor % 16) + 16) % 16] ?? 0xffb8381b;
      const pal = this.paletteAbgr;
      for (let y = 0; y < h; y++) {
        const rowOffset = y * this.gfxWidth;
        const dstRow = y * MSX_WIDTH;
        for (let x = 0; x < w; x++) {
          const c = page[rowOffset + x];
          data32[dstRow + x] = c < 0 ? bgAbgr : pal[c & 0x0f];
        }
      }
      return;
    }

    const bgRgb = this.getColorRgb(this.bgColor);
    const bgAbgr = (0xff000000 | (bgRgb[2] << 16) | (bgRgb[1] << 8) | bgRgb[0]) >>> 0;
    for (let y = 0; y < h; y++) {
      const rowOffset = y * this.gfxWidth;
      const dstRow = y * MSX_WIDTH;
      for (let x = 0; x < w; x++) {
        const c = page[rowOffset + x];
        if (c < 0) {
          data32[dstRow + x] = bgAbgr;
        } else {
          const rgb = this.getColorRgb(c);
          data32[dstRow + x] = (0xff000000 | (rgb[2] << 16) | (rgb[1] << 8) | rgb[0]) >>> 0;
        }
      }
    }
  }

  private rgbToHex(rgb: [number, number, number]): string {
    return `#${rgb[0].toString(16).padStart(2, '0')}${rgb[1].toString(16).padStart(2, '0')}${rgb[2].toString(16).padStart(2, '0')}`;
  }

  /**
   * Returns true iff `code` is a standard replaceable MSX text character AND its 8-byte
   * pattern in VRAM at `patBase` is identical to the built-in default MSX ROM font
   * (i.e. NOT customized via VPOKE / LDIRVM into a PCG graphic tile or map chip).
   */
  private isUnmodifiedRomChar(code: number, patBase: number, isScreen0 = false): boolean {
    const c = code & 0xff;
    if (this.internationalCharset && (c < 0x20 || c >= 0x80)) return false;
    if (!(c in MSX_HQ_REPLACEABLE_CHAR)) return false;
    const expected = isScreen0 ? BUILTIN_FONT_BYTES_SCREEN0 : BUILTIN_FONT_BYTES;
    const expOff = c * 8;
    for (let r = 0; r < 8; r++) {
      if (this.vram[(patBase + r) & 0x1ffff] !== expected[expOff + r]) {
        return false;
      }
    }
    return true;
  }

  private resolveHqOverlayChar(
    ch: string,
    forcedMsxCode: number | null = null
  ): { hqChar: string; isDakuten: boolean } | null {
    if (forcedMsxCode === null && (!ch || ch === ' ' || ch === '\u3000')) return null;
    if (forcedMsxCode !== null || isMsx8BitChar(ch)) {
      const msxCode = forcedMsxCode !== null ? forcedMsxCode & 0xff : toMsxCharCode(ch);
      if (this.internationalCharset && (msxCode < 0x20 || msxCode >= 0x80)) {
        return null;
      }
      const mapped = MSX_HQ_REPLACEABLE_CHAR[msxCode];
      if (mapped === undefined) return null;
      if (this.screenMode === 0 || this.screenMode === 1) {
        const fontBase =
          this.screenMode === 0
            ? this.textCols > 40
              ? 0x1000
              : 0x0800
            : ((this.vdpRegs[4] & 0x07) * 0x0800) & 0x3fff;
        if (!this.isUnmodifiedRomChar(msxCode, fontBase + msxCode * 8, this.screenMode === 0)) {
          return null;
        }
      }
      return { hqChar: mapped, isDakuten: msxCode === 0xde || msxCode === 0xdf };
    }
    if (ch.charCodeAt(0) > 0x7e) {
      return { hqChar: ch, isDakuten: false };
    }
    return null;
  }

  private readRawGfxPixel(pageIdx: number, x: number, y: number): number {
    const pageH = this.getGfxPageHeight();
    if (x < 0 || x >= this.gfxWidth || y < 0 || y >= pageH) return -1;
    if ((this.screenMode === 2 || this.screenMode === 4) && pageIdx === 0) {
      const off = ((y & 0xf8) << 5) | (x & 0xf8) | (y & 7);
      const bitMask = 0x80 >> (x & 7);
      const pat = this.vram[off];
      const col = this.vram[0x2000 + off];
      return (pat & bitMask) !== 0 ? (col >> 4) & 0x0f : col & 0x0f;
    }
    return this.gfxPages[pageIdx][y * this.gfxWidth + x];
  }

  private clearGraphicTextOverlaysForPage(page: number): void {
    if (this.graphicTextOverlays.length === 0) return;
    const prevLen = this.graphicTextOverlays.length;
    this.graphicTextOverlays = this.graphicTextOverlays.filter((o) => o.page !== page);
    if (this.graphicTextOverlays.length !== prevLen) {
      this.hqOverlayVersion++;
    }
  }

  private scrollGraphicTextOverlaysUp(page: number, shift: number): void {
    if (this.graphicTextOverlays.length === 0 || shift <= 0) return;
    let writeIdx = 0;
    let changed = false;
    for (let i = 0; i < this.graphicTextOverlays.length; i++) {
      const o = this.graphicTextOverlays[i];
      if (o.page === page) {
        o.y -= shift;
        changed = true;
        if (o.y < 0) continue;
      }
      this.graphicTextOverlays[writeIdx++] = o;
    }
    this.graphicTextOverlays.length = writeIdx;
    if (changed) {
      this.hqOverlayVersion++;
    }
  }

  private invalidateGraphicTextOverlays(
    page: number,
    x: number,
    y: number,
    w: number,
    h: number
  ): GraphicTextOverlay | null {
    if (this.graphicTextOverlays.length === 0) return null;
    const x2 = x + w;
    const y2 = y + h;
    let exactMatch: GraphicTextOverlay | null = null;
    let writeIdx = 0;
    for (let i = 0; i < this.graphicTextOverlays.length; i++) {
      const o = this.graphicTextOverlays[i];
      if (
        o.page === page &&
        o.x < x2 &&
        o.x + o.w > x &&
        o.y < y2 &&
        o.y + o.h > y
      ) {
        if (o.x === x && o.y === y && o.w === w && o.h === h) {
          exactMatch = o;
        }
        continue;
      }
      this.graphicTextOverlays[writeIdx++] = o;
    }
    if (writeIdx !== this.graphicTextOverlays.length) {
      this.graphicTextOverlays.length = writeIdx;
      this.hqOverlayVersion++;
    }
    return exactMatch;
  }

  private pushGraphicTextOverlay(entry: GraphicTextOverlay): void {
    if (this.graphicTextOverlays.length >= 2048) {
      this.graphicTextOverlays.shift();
    }
    this.graphicTextOverlays.push(entry);
    this.hqOverlayVersion++;
  }

  private collectGraphicTextOverlaysInRect(
    srcPage: number,
    srcX: number,
    srcY: number,
    w: number,
    h: number
  ): GraphicTextOverlay[] {
    if (this.graphicTextOverlays.length === 0 || w <= 0 || h <= 0) return [];
    const srcX2 = srcX + w;
    const srcY2 = srcY + h;
    const copied: GraphicTextOverlay[] = [];
    for (let i = 0; i < this.graphicTextOverlays.length; i++) {
      const o = this.graphicTextOverlays[i];
      if (
        o.page === srcPage &&
        o.x >= srcX &&
        o.x + o.w <= srcX2 &&
        o.y >= srcY &&
        o.y + o.h <= srcY2
      ) {
        copied.push(o);
      }
    }
    return copied;
  }

  private restoreCopiedGraphicTextOverlays(
    collected: GraphicTextOverlay[],
    dstPage: number,
    deltaX: number,
    deltaY: number,
    transparentTransfer: boolean
  ): void {
    if (collected.length === 0) return;
    const pageH = this.getGfxPageHeight();
    for (let i = 0; i < collected.length; i++) {
      const o = collected[i];
      const nx = o.x + deltaX;
      const ny = o.y + deltaY;
      if (nx + o.w <= 0 || nx >= this.gfxWidth || ny + o.h <= 0 || ny >= pageH) {
        continue;
      }
      this.pushGraphicTextOverlay({
        seq: this.nextOverlaySeq++,
        page: dstPage,
        x: nx,
        y: ny,
        w: o.w,
        h: o.h,
        ch: o.ch,
        fg: o.fg,
        bg: transparentTransfer ? null : o.bg,
        isDakuten: o.isDakuten,
        bgPixels: o.bgPixels ? new Int16Array(o.bgPixels) : null,
      });
    }
  }

  private clearVectorLinesForPage(page: number): void {
    if (this.vectorLineOverlays.length === 0) return;
    const prevLen = this.vectorLineOverlays.length;
    this.vectorLineOverlays = this.vectorLineOverlays.filter((l) => l.page !== page);
    if (this.vectorLineOverlays.length !== prevLen) {
      this.hqOverlayVersion++;
    }
  }

  private scrollVectorLinesUp(page: number, shift: number): void {
    if (this.vectorLineOverlays.length === 0 || shift <= 0) return;
    let writeIdx = 0;
    let changed = false;
    for (let i = 0; i < this.vectorLineOverlays.length; i++) {
      const l = this.vectorLineOverlays[i];
      if (l.page === page) {
        l.y1 -= shift;
        l.y2 -= shift;
        changed = true;
        if (l.y1 < 0 || l.y2 < 0) continue;
        const sp = l.savedPixels;
        for (let k = 1; k < sp.length; k += 3) {
          sp[k] -= shift;
        }
      }
      this.vectorLineOverlays[writeIdx++] = l;
    }
    this.vectorLineOverlays.length = writeIdx;
    if (changed) {
      this.hqOverlayVersion++;
    }
  }

  private invalidateVectorLinesInRect(
    page: number,
    x: number,
    y: number,
    w: number,
    h: number
  ): void {
    if (this.vectorLineOverlays.length === 0 || w <= 0 || h <= 0) return;
    const x2 = x + w;
    const y2 = y + h;
    let writeIdx = 0;
    for (let i = 0; i < this.vectorLineOverlays.length; i++) {
      const l = this.vectorLineOverlays[i];
      if (l.page === page) {
        const lMinX = Math.min(l.x1, l.x2);
        const lMaxX = Math.max(l.x1, l.x2);
        const lMinY = Math.min(l.y1, l.y2);
        const lMaxY = Math.max(l.y1, l.y2);
        if (lMinX < x2 && lMaxX + 1 > x && lMinY < y2 && lMaxY + 1 > y) {
          continue;
        }
      }
      this.vectorLineOverlays[writeIdx++] = l;
    }
    if (writeIdx !== this.vectorLineOverlays.length) {
      this.vectorLineOverlays.length = writeIdx;
      this.hqOverlayVersion++;
    }
  }

  private pushVectorLineOverlay(
    page: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: number,
    isBox: boolean,
    savedPixels: Int16Array
  ): void {
    // If redrawing the exact same segment/box (e.g. erase-by-redraw animation),
    // replace the previous entry and preserve its underlying savedPixels to avoid AA ghosting.
    let carriedPixels = savedPixels;
    for (let i = this.vectorLineOverlays.length - 1; i >= 0; i--) {
      const prev = this.vectorLineOverlays[i];
      if (prev.page !== page || prev.isBox !== isBox) continue;
      const sameFwd =
        Math.abs(prev.x1 - x1) < 0.01 &&
        Math.abs(prev.y1 - y1) < 0.01 &&
        Math.abs(prev.x2 - x2) < 0.01 &&
        Math.abs(prev.y2 - y2) < 0.01;
      const sameRev =
        !isBox &&
        Math.abs(prev.x1 - x2) < 0.01 &&
        Math.abs(prev.y1 - y2) < 0.01 &&
        Math.abs(prev.x2 - x1) < 0.01 &&
        Math.abs(prev.y2 - y1) < 0.01;
      if (sameFwd || sameRev) {
        carriedPixels = prev.savedPixels;
        this.vectorLineOverlays.splice(i, 1);
        break;
      }
    }
    if (this.vectorLineOverlays.length >= 2048) {
      this.vectorLineOverlays.shift();
    }
    this.vectorLineOverlays.push({
      seq: this.nextOverlaySeq++,
      page,
      x1,
      y1,
      x2,
      y2,
      color,
      isBox,
      savedPixels: carriedPixels,
    });
    this.hqOverlayVersion++;
  }

  private captureGfxRectPixels(
    pageIdx: number,
    x: number,
    y: number,
    w: number,
    h: number
  ): Int16Array {
    const out = new Int16Array(w * h);
    const pageH = this.getGfxPageHeight();
    const isScreen24 = (this.screenMode === 2 || this.screenMode === 4) && pageIdx === 0;
    const page = this.gfxPages[pageIdx];
    for (let dy = 0; dy < h; dy++) {
      const py = y + dy;
      for (let dx = 0; dx < w; dx++) {
        const px = x + dx;
        if (px < 0 || px >= this.gfxWidth || py < 0 || py >= pageH) {
          out[dy * w + dx] = -1;
          continue;
        }
        if (isScreen24) {
          const off = ((py & 0xf8) << 5) | (px & 0xf8) | (py & 7);
          const bitMask = 0x80 >> (px & 7);
          const pat = this.vram[off];
          const col = this.vram[0x2000 + off];
          out[dy * w + dx] = (pat & bitMask) !== 0 ? (col >> 4) & 0x0f : col & 0x0f;
        } else {
          out[dy * w + dx] = page[py * this.gfxWidth + px];
        }
      }
    }
    return out;
  }

  private getDisplayGraphicTextOverlays(): GraphicTextOverlay[] {
    if (this.graphicTextOverlays.length === 0) return [];
    const targetPage = this.displayPage;
    const result: GraphicTextOverlay[] = [];
    for (let i = 0; i < this.graphicTextOverlays.length; i++) {
      const o = this.graphicTextOverlays[i];
      if (o.page === targetPage) {
        result.push(o);
      }
    }
    return result;
  }

  private getDisplayVectorLineOverlays(): VectorLineOverlay[] {
    if (this.vectorLineOverlays.length === 0) return [];
    const targetPage = this.displayPage;
    const result: VectorLineOverlay[] = [];
    for (let i = 0; i < this.vectorLineOverlays.length; i++) {
      const l = this.vectorLineOverlays[i];
      if (l.page === targetPage) {
        result.push(l);
      }
    }
    return result;
  }

  private canApplyHqGraphicOverlays(): boolean {
    if (this.screenMode >= 5) {
      if (this.isInterlaceAlternating()) return false;
      const vScroll = this.vdpRegs[23] & 0xff;
      const hScroll = ((this.vdpRegs[26] & 0x3f) * 8 - (this.vdpRegs[27] & 0x07)) & 0x1ff;
      if (vScroll !== 0 || hScroll !== 0) return false;
    }
    return true;
  }

  private scrubHqGraphicOverlaysFromImageData(
    imgData: ImageData,
    bufW: number,
    bufH: number,
    textOverlays: GraphicTextOverlay[],
    lineOverlays: VectorLineOverlay[]
  ): void {
    if (textOverlays.length === 0 && lineOverlays.length === 0) return;
    if (!this.canApplyHqGraphicOverlays()) return;

    const data = imgData.data;
    const defaultBgRgb = this.getColorRgb(this.bgColor);
    const color0Opaque = (this.vdpRegs[8] & 0x20) !== 0;
    const isDirect8 = this.screenMode === 8 || this.screenMode >= 10;

    const scrubText = (o: GraphicTextOverlay): void => {
      if (o.bg !== null) {
        const bgRgb =
          !isDirect8 && !color0Opaque && o.bg === 0 ? defaultBgRgb : this.getColorRgb(o.bg);
        for (let dy = 0; dy < o.h; dy++) {
          const py = o.y + dy;
          if (py < 0 || py >= bufH) continue;
          let dst = (py * bufW + Math.max(0, o.x)) * 4;
          const startDx = Math.max(0, -o.x);
          const endDx = Math.min(o.w, bufW - o.x);
          for (let dx = startDx; dx < endDx; dx++) {
            data[dst] = bgRgb[0];
            data[dst + 1] = bgRgb[1];
            data[dst + 2] = bgRgb[2];
            data[dst + 3] = 255;
            dst += 4;
          }
        }
      } else if (o.bgPixels) {
        for (let dy = 0; dy < o.h; dy++) {
          const py = o.y + dy;
          if (py < 0 || py >= bufH) continue;
          const rowOff = dy * o.w;
          for (let dx = 0; dx < o.w; dx++) {
            const px = o.x + dx;
            if (px < 0 || px >= bufW) continue;
            const c = o.bgPixels[rowOff + dx];
            const rgb =
              c < 0 || (!isDirect8 && !color0Opaque && c === 0)
                ? defaultBgRgb
                : this.getColorRgb(c);
            const dst = (py * bufW + px) * 4;
            data[dst] = rgb[0];
            data[dst + 1] = rgb[1];
            data[dst + 2] = rgb[2];
            data[dst + 3] = 255;
          }
        }
      }
    };

    const scrubLine = (l: VectorLineOverlay): void => {
      const sp = l.savedPixels;
      for (let k = 0; k < sp.length; k += 3) {
        const px = sp[k];
        const py = sp[k + 1];
        if (px < 0 || px >= bufW || py < 0 || py >= bufH) continue;
        const c = sp[k + 2];
        const rgb =
          c < 0 || (!isDirect8 && !color0Opaque && c === 0)
            ? defaultBgRgb
            : this.getColorRgb(c);
        const dst = (py * bufW + px) * 4;
        data[dst] = rgb[0];
        data[dst + 1] = rgb[1];
        data[dst + 2] = rgb[2];
        data[dst + 3] = 255;
      }
    };

    // Unwind overlays in strict reverse draw sequence order so overlapping text/lines restore cleanly
    let ti = textOverlays.length - 1;
    let li = lineOverlays.length - 1;
    while (ti >= 0 || li >= 0) {
      if (ti >= 0 && (li < 0 || textOverlays[ti].seq >= lineOverlays[li].seq)) {
        scrubText(textOverlays[ti--]);
      } else {
        scrubLine(lineOverlays[li--]);
      }
    }
  }

  private drawHqChar(
    ctx: CanvasRenderingContext2D,
    ch: string,
    x: number,
    y: number,
    cellW: number,
    cellH: number,
    fillStyle: string | CanvasGradient,
    isDakuten: boolean,
    fontCache?: { fontSize: number; align: CanvasTextAlign; baseline: CanvasTextBaseline }
  ): void {
    const fontSize = Math.max(10, Math.round(Math.min(cellH * 0.84, cellW * 1.45)));
    ctx.fillStyle = fillStyle;
    if (!fontCache || fontCache.fontSize !== fontSize) {
      ctx.font = `600 ${fontSize}px ${HQ_MODERN_FONT_FAMILY}`;
      if (fontCache) fontCache.fontSize = fontSize;
    }
    if (isDakuten) {
      if (!fontCache || fontCache.align !== 'left') {
        ctx.textAlign = 'left';
        if (fontCache) fontCache.align = 'left';
      }
      if (!fontCache || fontCache.baseline !== 'top') {
        ctx.textBaseline = 'top';
        if (fontCache) fontCache.baseline = 'top';
      }
      ctx.fillText(ch, x - cellW * 0.08, y + cellH * 0.06, cellW * 1.05);
    } else {
      if (!fontCache || fontCache.align !== 'center') {
        ctx.textAlign = 'center';
        if (fontCache) fontCache.align = 'center';
      }
      if (!fontCache || fontCache.baseline !== 'middle') {
        ctx.textBaseline = 'middle';
        if (fontCache) fontCache.baseline = 'middle';
      }
      ctx.fillText(ch, x + cellW * 0.5, y + cellH * 0.53, cellW * 0.94);
    }
  }

  private hashHqVramTextCells(cells: HqVramTextCell[]): { hash: number; hasSpriteOverlap: boolean } {
    let h = (2166136261 ^ cells.length) | 0;
    let hasSpriteOverlap = false;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const ov =
        this.hasSpriteTileMask && this.spriteTileMask[c.tileY * COLS + c.tileX] === 1 ? 1 : 0;
      if (ov) hasSpriteOverlap = true;
      h = Math.imul(h ^ ((c.tileY << 16) | (c.tileX << 8) | c.code), 16777619);
      h = Math.imul(h ^ (c.fgHex.charCodeAt(1) | (c.fgHex.charCodeAt(3) << 8) | (c.fgHex.charCodeAt(5) << 16) | (ov << 24)), 16777619);
      if (c.fgRowHexes) {
        h = Math.imul(h ^ c.fgRowHexes.length, 16777619);
      }
    }
    return { hash: h | 0, hasSpriteOverlap };
  }

  private drawHqVramTextCells(
    ctx: CanvasRenderingContext2D,
    cells: HqVramTextCell[],
    canvasW: number,
    canvasH: number
  ): void {
    if (cells.length === 0) return;
    const cellW = canvasW / COLS;
    const cellH = canvasH / ROWS;
    const overlappingCells: HqVramTextCell[] = [];
    const fontCache: { fontSize: number; align: CanvasTextAlign; baseline: CanvasTextBaseline } = {
      fontSize: -1,
      align: 'start',
      baseline: 'alphabetic',
    };

    ctx.save();
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      const px = cell.tileX * cellW;
      const py = cell.tileY * cellH;
      let fillStyle: string | CanvasGradient = cell.fgHex;
      if (cell.fgRowHexes && cell.fgRowHexes.length === 8) {
        const grad = ctx.createLinearGradient(px, py, px, py + cellH);
        for (let r = 0; r < 8; r++) {
          grad.addColorStop(r / 7, cell.fgRowHexes[r]);
        }
        fillStyle = grad;
      }
      this.drawHqChar(
        ctx,
        cell.ch,
        px,
        py,
        cellW,
        cellH,
        fillStyle,
        cell.code === 0xde || cell.code === 0xdf,
        fontCache
      );
      if (this.hasSpriteTileMask && this.spriteTileMask[cell.tileY * COLS + cell.tileX] === 1) {
        overlappingCells.push(cell);
      }
    }
    ctx.restore();

    // Keep hardware sprites in front of HQ text on any tile where a sprite overlaps text
    if (overlappingCells.length > 0 && this.hasActiveSprites && (this.vdpRegs[8] & 0x02) === 0) {
      this.ensureVdpBuffer(MSX_HEIGHT);
      this.vdpData32.fill(0);
      this.renderVramAndSpritesToBuffer(false);
      this.vdpCtx.putImageData(this.vdpImageData, 0, 0);
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < overlappingCells.length; i++) {
        const c = overlappingCells[i];
        ctx.rect(c.tileX * cellW, c.tileY * cellH, cellW, cellH);
      }
      ctx.clip();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.vdpCanvas, 0, 0, canvasW, canvasH);
      ctx.restore();
    }
  }

  private drawSingleHqVectorLine(
    ctx: CanvasRenderingContext2D,
    line: VectorLineOverlay,
    scaleX: number,
    scaleY: number
  ): void {
    const colorHex = this.getColorHex(line.color);
    const strokeW = Math.max(1.5, Math.min(scaleX, scaleY));
    ctx.strokeStyle = colorHex;
    ctx.fillStyle = colorHex;
    ctx.lineWidth = strokeW;
    if (line.isBox) {
      const x = (line.x1 + 0.5) * scaleX;
      const y = (line.y1 + 0.5) * scaleY;
      const w = (line.x2 - line.x1) * scaleX;
      const h = (line.y2 - line.y1) * scaleY;
      ctx.lineCap = 'square';
      ctx.lineJoin = 'miter';
      if (w === 0 && h === 0) {
        ctx.fillRect(line.x1 * scaleX, line.y1 * scaleY, scaleX, scaleY);
      } else if (w === 0 || h === 0) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + w, y + h);
        ctx.stroke();
      } else {
        ctx.strokeRect(x, y, w, h);
      }
    } else {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo((line.x1 + 0.5) * scaleX, (line.y1 + 0.5) * scaleY);
      ctx.lineTo((line.x2 + 0.5) * scaleX, (line.y2 + 0.5) * scaleY);
      ctx.stroke();
    }
  }

  private drawHqGraphicOverlays(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    textOverlays: GraphicTextOverlay[],
    lineOverlays: VectorLineOverlay[]
  ): void {
    if (textOverlays.length === 0 && lineOverlays.length === 0) return;
    if (!this.canApplyHqGraphicOverlays()) return;

    const scaleX = canvasW / this.gfxWidth;
    const scaleY = canvasH / this.gfxHeight;
    const strokeW = Math.max(1.5, Math.min(scaleX, scaleY));
    const fontCache: { fontSize: number; align: CanvasTextAlign; baseline: CanvasTextBaseline } = {
      fontSize: -1,
      align: 'start',
      baseline: 'alphabetic',
    };

    ctx.save();
    let ti = 0;
    let li = 0;
    while (ti < textOverlays.length || li < lineOverlays.length) {
      if (ti < textOverlays.length && (li >= lineOverlays.length || textOverlays[ti].seq <= lineOverlays[li].seq)) {
        const o = textOverlays[ti++];
        this.drawHqChar(
          ctx,
          o.ch,
          o.x * scaleX,
          o.y * scaleY,
          o.w * scaleX,
          o.h * scaleY,
          this.getColorHex(o.fg),
          o.isDakuten,
          fontCache
        );
      } else {
        const first = lineOverlays[li++];
        if (first.isBox) {
          this.drawSingleHqVectorLine(ctx, first, scaleX, scaleY);
        } else {
          // Batch consecutive same-color non-box vector segments into a single GPU path stroke
          const batchColor = first.color;
          ctx.strokeStyle = this.getColorHex(batchColor);
          ctx.lineWidth = strokeW;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo((first.x1 + 0.5) * scaleX, (first.y1 + 0.5) * scaleY);
          ctx.lineTo((first.x2 + 0.5) * scaleX, (first.y2 + 0.5) * scaleY);
          while (
            li < lineOverlays.length &&
            !lineOverlays[li].isBox &&
            lineOverlays[li].color === batchColor &&
            (ti >= textOverlays.length || lineOverlays[li].seq < textOverlays[ti].seq)
          ) {
            const nextLine = lineOverlays[li++];
            ctx.moveTo((nextLine.x1 + 0.5) * scaleX, (nextLine.y1 + 0.5) * scaleY);
            ctx.lineTo((nextLine.x2 + 0.5) * scaleX, (nextLine.y2 + 0.5) * scaleY);
          }
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  public render(): void {
    if (this.batchDepth > 0) {
      this.renderPending = true;
      return;
    }
    this.renderPending = false;
    this.renderNow();
  }

  private renderNow(): void {
    this.renderNowInternal();
    this.hasRenderedFrame = true;
    this.blitFrameToVisibleCanvas();
    this.renderedFrameCount++;
    this.onFrameRendered?.();
  }

  private renderNowInternal(): void {
    this.syncCanvasBufferSize();
    const ctx = this.frameCtx;
    const hq = this.hqSmoothEnabled;
    if (hq && !this.hqScaler) {
      this.ensureHqScaler();
    }
    ctx.imageSmoothingEnabled = hq;
    if (hq) {
      ctx.imageSmoothingQuality = 'high';
    }
    const canvasW = this.frameCanvas.width;
    const canvasH = this.frameCanvas.height;

    // Mid-frame raster split (e.g. SCREEN 3 multicolor top + SCREEN 1 text bottom via sprite collision)
    if (this.rasterSplitsForRender.length > 1) {
      this.ensureVdpBuffer(MSX_HEIGHT);
      this.renderRasterSplitToBuffer(this.rasterSplitsForRender);
      if (hq) {
        const vdpHash = this.hashPixels32(this.vdpData32);
        this.blitHqBuffer(
          this.vdpImageData.data,
          this.vdpCanvas,
          MSX_WIDTH,
          MSX_HEIGHT,
          ctx,
          canvasW,
          canvasH,
          vdpHash,
          () => this.vdpCtx.putImageData(this.vdpImageData, 0, 0)
        );
      } else {
        this.vdpCtx.putImageData(this.vdpImageData, 0, 0);
        ctx.drawImage(this.vdpCanvas, 0, 0, canvasW, canvasH);
      }
      return;
    }

    // VDP R#1 bit 6 (BL): 0 = display disabled/blanked (DISSCR), fill with border color
    if ((this.vdpRegs[1] & 0x40) === 0) {
      ctx.fillStyle = this.getBorderColorHex();
      ctx.fillRect(0, 0, canvasW, canvasH);
      return;
    }

    const hqGfxOverlays = hq ? this.getDisplayGraphicTextOverlays() : [];
    const hqVectorLines = hq ? this.getDisplayVectorLineOverlays() : [];
    const hasHqOverlays = hqGfxOverlays.length > 0 || hqVectorLines.length > 0;
    const canApplyGfxOverlays = hasHqOverlays && this.canApplyHqGraphicOverlays();

    if (this.screenMode === 3 && this.vramCustomized) {
      this.ensureVdpBuffer(MSX_HEIGHT);
      this.renderScreen3ToBuffer();
      if (hq && hasHqOverlays) {
        this.scrubHqGraphicOverlaysFromImageData(
          this.vdpImageData,
          MSX_WIDTH,
          MSX_HEIGHT,
          hqGfxOverlays,
          hqVectorLines
        );
      }
      if (hq) {
        const vdpHash = this.hashPixels32(this.vdpData32);
        this.blitHqBuffer(
          this.vdpImageData.data,
          this.vdpCanvas,
          MSX_WIDTH,
          MSX_HEIGHT,
          ctx,
          canvasW,
          canvasH,
          vdpHash,
          () => this.vdpCtx.putImageData(this.vdpImageData, 0, 0)
        );
        if (canApplyGfxOverlays) {
          this.drawHqGraphicOverlays(ctx, canvasW, canvasH, hqGfxOverlays, hqVectorLines);
        }
      } else {
        this.vdpCtx.putImageData(this.vdpImageData, 0, 0);
        ctx.drawImage(this.vdpCanvas, 0, 0, canvasW, canvasH);
      }
      return;
    }

    if ((this.screenMode === 1 || this.screenMode === 2 || this.screenMode === 4) && this.vramCustomized) {
      this.ensureVdpBuffer(MSX_HEIGHT);
      const hqVramTexts: HqVramTextCell[] | undefined = hq ? [] : undefined;
      this.renderVramAndSpritesToBuffer(true, hqVramTexts);
      if (hq && hasHqOverlays) {
        this.scrubHqGraphicOverlaysFromImageData(
          this.vdpImageData,
          MSX_WIDTH,
          MSX_HEIGHT,
          hqGfxOverlays,
          hqVectorLines
        );
      }
      if (hq) {
        const vdpHash = this.hashPixels32(this.vdpData32);
        this.blitHqBuffer(
          this.vdpImageData.data,
          this.vdpCanvas,
          MSX_WIDTH,
          MSX_HEIGHT,
          ctx,
          canvasW,
          canvasH,
          vdpHash,
          () => this.vdpCtx.putImageData(this.vdpImageData, 0, 0)
        );
        if (hqVramTexts && hqVramTexts.length > 0) {
          this.drawHqVramTextCells(ctx, hqVramTexts, canvasW, canvasH);
        }
        if (canApplyGfxOverlays) {
          this.drawHqGraphicOverlays(ctx, canvasW, canvasH, hqGfxOverlays, hqVectorLines);
        }
      } else {
        this.vdpCtx.putImageData(this.vdpImageData, 0, 0);
        ctx.drawImage(this.vdpCanvas, 0, 0, canvasW, canvasH);
      }
      return;
    }

    const spritesActive = this.hasActiveSprites && (this.vdpRegs[8] & 0x02) === 0;
    let spritesAlreadyComposited = false;

    // Draw active displayPage graphics framebuffer pixels scaled cleanly to CRT canvas
    const page = this.gfxPages[this.displayPage];
    if (this.isYjkEnabled() || this.screenMode >= 5) {
      const skipPut = Boolean(hq && this.hqScaler?.isWebGlActive());
      if (this.isYjkEnabled()) {
        this.renderYjkFramebuffer(skipPut);
      } else {
        this.renderBitmapFramebuffer(skipPut);
      }
      if (hq) {
        if (hasHqOverlays) {
          this.scrubHqGraphicOverlaysFromImageData(
            this.gfxImageData,
            this.gfxCanvas.width,
            this.gfxCanvas.height,
            hqGfxOverlays,
            hqVectorLines
          );
        }
        if (spritesActive) {
          this.ensureVdpBuffer(this.gfxHeight);
          this.vdpData32.fill(0);
          this.renderVramAndSpritesToBuffer(false);
          this.compositeVdpSpritesOntoGfxBuffer();
          spritesAlreadyComposited = true;
        }
        const gfxHash = this.hashPixels32(this.gfxData32);
        this.blitHqBuffer(
          this.gfxImageData.data,
          this.gfxCanvas,
          this.gfxCanvas.width,
          this.gfxCanvas.height,
          ctx,
          canvasW,
          canvasH,
          gfxHash,
          () => this.gfxCtx.putImageData(this.gfxImageData, 0, 0)
        );
        if (canApplyGfxOverlays) {
          this.drawHqGraphicOverlays(ctx, canvasW, canvasH, hqGfxOverlays, hqVectorLines);
        }
      } else {
        ctx.drawImage(this.gfxCanvas, 0, 0, canvasW, canvasH);
      }
    } else if (this.screenMode === 2 || this.screenMode === 4) {
      // Render SCREEN 2 / 4 directly from VRAM Pattern & Color Tables so COLOR fg,bg,bd
      // preserves the existing Color Table (&H2000-&H37FF) just like real MSX / MSXpen,
      // while still allowing textGrid overlay below for learning samples that use PRINT.
      this.ensureVdpBuffer(MSX_HEIGHT);
      const hqVramTexts: HqVramTextCell[] | undefined = hq ? [] : undefined;
      this.renderVramAndSpritesToBuffer(true, hqVramTexts);
      if (hq && hasHqOverlays) {
        this.scrubHqGraphicOverlaysFromImageData(
          this.vdpImageData,
          MSX_WIDTH,
          MSX_HEIGHT,
          hqGfxOverlays,
          hqVectorLines
        );
      }
      if (hq) {
        const vdpHash = this.hashPixels32(this.vdpData32);
        this.blitHqBuffer(
          this.vdpImageData.data,
          this.vdpCanvas,
          MSX_WIDTH,
          MSX_HEIGHT,
          ctx,
          canvasW,
          canvasH,
          vdpHash,
          () => this.vdpCtx.putImageData(this.vdpImageData, 0, 0)
        );
        if (hqVramTexts && hqVramTexts.length > 0) {
          this.drawHqVramTextCells(ctx, hqVramTexts, canvasW, canvasH);
        }
        if (canApplyGfxOverlays) {
          this.drawHqGraphicOverlays(ctx, canvasW, canvasH, hqGfxOverlays, hqVectorLines);
        }
      } else {
        this.vdpCtx.putImageData(this.vdpImageData, 0, 0);
        ctx.drawImage(this.vdpCanvas, 0, 0, canvasW, canvasH);
      }
      spritesAlreadyComposited = true;
    } else if (hq) {
      // Composite native 256x192 background + BASIC graphics + sprites, then apply smooth curve upscaling
      this.ensureVdpBuffer(MSX_HEIGHT);
      this.renderNativeGfxPageToVdpBuffer(page);
      if (hasHqOverlays) {
        this.scrubHqGraphicOverlaysFromImageData(
          this.vdpImageData,
          MSX_WIDTH,
          MSX_HEIGHT,
          hqGfxOverlays,
          hqVectorLines
        );
      }
      if (spritesActive) {
        this.renderVramAndSpritesToBuffer(false);
        spritesAlreadyComposited = true;
      }
      const vdpHash = this.hashPixels32(this.vdpData32);
      this.blitHqBuffer(
        this.vdpImageData.data,
        this.vdpCanvas,
        MSX_WIDTH,
        MSX_HEIGHT,
        ctx,
        canvasW,
        canvasH,
        vdpHash,
        () => this.vdpCtx.putImageData(this.vdpImageData, 0, 0)
      );
      if (canApplyGfxOverlays) {
        this.drawHqGraphicOverlays(ctx, canvasW, canvasH, hqGfxOverlays, hqVectorLines);
      }
    } else {
      // Fill background color
      ctx.fillStyle = this.getColorHex(this.bgColor);
      ctx.fillRect(0, 0, canvasW, canvasH);

      const scaleX = canvasW / this.gfxWidth;
      const scaleY = canvasH / this.gfxHeight;
      for (let y = 0; y < this.gfxHeight; y++) {
        const rowOffset = y * this.gfxWidth;
        let x = 0;
        while (x < this.gfxWidth) {
          const c = page[rowOffset + x];
          if (c < 0) {
            x++;
            continue;
          }
          let runEnd = x + 1;
          while (runEnd < this.gfxWidth && page[rowOffset + runEnd] === c) {
            runEnd++;
          }
          ctx.fillStyle = this.getColorHex(c);
          ctx.fillRect(
            x * scaleX,
            y * scaleY,
            Math.ceil((runEnd - x) * scaleX),
            Math.ceil(scaleY)
          );
          x = runEnd;
        }
      }
    }

    const cursorVisible =
      this.showCursor && this.screenMode < 2 && Math.floor(this.cursorBlinkPhase * 2) % 2 === 0;

    // Draw text cells on top (supports both 32/40-col and MSX2 80-col WIDTH)
    const effectiveCols =
      this.screenMode === 0 ? (this.textCols > 40 ? 80 : 40) : COLS;
    const textScale = canvasH / (MSX_HEIGHT * SCALE);
    const cellW = canvasW / effectiveCols;
    const cellH = canvasH / ROWS;
    const fontSize = (effectiveCols > 40 ? 11 : 15) * textScale;
    const textFontBase =
      this.screenMode === 0
        ? this.textCols > 40
          ? 0x1000
          : 0x0800
        : ((this.vdpRegs[4] & 0x07) * 0x0800) & 0x3fff;
    const hqFontCache: { fontSize: number; align: CanvasTextAlign; baseline: CanvasTextBaseline } = {
      fontSize: -1,
      align: 'left',
      baseline: 'top',
    };

    ctx.save();
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const hasVramFontTable = this.screenMode === 0 || this.screenMode === 1;
    let lastStdFont = '';
    for (let row = 0; row < ROWS; row++) {
      const rowCells = this.textGrid[row];
      for (let col = 0; col < effectiveCols; col++) {
        const cell = rowCells[col];
        if (!cell) continue;
        const px = col * cellW;
        const py = row * cellH;
        const fgHex = this.getColorHex(cell.fg);
        ctx.fillStyle = fgHex;

        if (hq) {
          if (cell.wide) {
            this.drawHqChar(ctx, cell.ch, px, py, cellW * 2, cellH, fgHex, false, hqFontCache);
            continue;
          }
          const code = cell.vramCode ?? toMsxCharCode(cell.ch);
          const isMsxChar =
            cell.vramCode !== undefined || isMsx8BitChar(cell.ch);
          const canReplaceHq =
            isMsxChar &&
            (hasVramFontTable
              ? this.isUnmodifiedRomChar(code, textFontBase + code * 8, this.screenMode === 0)
              : code in MSX_HQ_REPLACEABLE_CHAR);
          if (canReplaceHq) {
            this.drawHqChar(
              ctx,
              MSX_HQ_REPLACEABLE_CHAR[code],
              px,
              py,
              cellW,
              cellH,
              fgHex,
              code === 0xde || code === 0xdf,
              hqFontCache
            );
            continue;
          }
          if (!isMsxChar && cell.ch.charCodeAt(0) > 0x7e) {
            this.drawHqChar(ctx, cell.ch, px, py, cellW, cellH, fgHex, false, hqFontCache);
            continue;
          }
          // Custom VPOKE'd PCG character or MSX graphic/box-drawing tile: draw authentic 8x8 pattern
          const dotW = cellW / 8;
          const dotH = cellH / 8;
          const fallbackRows = !hasVramFontTable ? this.getBuiltinFontRows(code) : undefined;
          for (let r = 0; r < 8; r++) {
            const patByte = fallbackRows
              ? fallbackRows[r]
              : hasVramFontTable
                ? this.vram[(textFontBase + code * 8 + r) & 0x3fff]
                : 0;
            if (patByte === 0) continue;
            for (let b = 0; b < 8; b++) {
              if ((patByte & (0x80 >> b)) !== 0) {
                ctx.fillRect(
                  Math.floor(px + b * dotW),
                  Math.floor(py + r * dotH),
                  Math.ceil(dotW),
                  Math.ceil(dotH)
                );
              }
            }
          }
          continue;
        }

        if (cell.wide) {
          const wideFont = `700 ${Math.max(10, fontSize - textScale)}px "Hiragino Kaku Gothic ProN", "Yu Gothic", "Meiryo", sans-serif`;
          if (lastStdFont !== wideFont) {
            ctx.font = wideFont;
            lastStdFont = wideFont;
          }
          ctx.fillText(cell.ch, px + textScale, py + textScale);
        } else if (
          (cell.ch.charCodeAt(0) >= 0x80 && cell.ch.charCodeAt(0) <= 0xff) ||
          (cell.ch.charCodeAt(0) >= 0x01 && cell.ch.charCodeAt(0) <= 0x1f) ||
          (cell.ch.charCodeAt(0) >= 0xff61 && cell.ch.charCodeAt(0) <= 0xff9f) ||
          cell.ch in MSX_GRAPHIC_CHAR_MAP ||
          cell.ch in MSX_HIRAGANA_MAP
        ) {
          const code = cell.vramCode ?? toMsxCharCode(cell.ch);
          const dotW = cellW / 8;
          const dotH = cellH / 8;
          const fallbackRows = !hasVramFontTable ? this.getBuiltinFontRows(code) : undefined;
          for (let r = 0; r < 8; r++) {
            const patByte = fallbackRows
              ? fallbackRows[r]
              : hasVramFontTable
                ? this.vram[(textFontBase + code * 8 + r) & 0x3fff]
                : 0;
            if (patByte === 0) continue;
            for (let b = 0; b < 8; b++) {
              if ((patByte & (0x80 >> b)) !== 0) {
                ctx.fillRect(
                  Math.floor(px + b * dotW),
                  Math.floor(py + r * dotH),
                  Math.ceil(dotW),
                  Math.ceil(dotH)
                );
              }
            }
          }
        } else {
          const monoFont = `700 ${fontSize}px "SpaceMono", monospace`;
          if (lastStdFont !== monoFont) {
            ctx.font = monoFont;
            lastStdFont = monoFont;
          }
          ctx.fillText(cell.ch, px + textScale, py);
        }
      }
    }
    ctx.restore();

    // Draw sprites on top if any are active and not already composited into the HQ pass
    if (spritesActive && !spritesAlreadyComposited) {
      this.ensureVdpBuffer(this.screenMode >= 5 ? this.gfxHeight : MSX_HEIGHT);
      this.vdpData32.fill(0);
      this.renderVramAndSpritesToBuffer(false);
      this.vdpCtx.putImageData(this.vdpImageData, 0, 0);
      ctx.drawImage(this.vdpCanvas, 0, 0, canvasW, canvasH);
    }

    // Blinking MSX block cursor (text modes SCREEN 0/1 only)
    if (cursorVisible) {
      ctx.fillStyle = this.getColorHex(this.fgColor);
      ctx.fillRect(
        (this.marginX + this.cursorX) * cellW + textScale,
        this.cursorY * cellH + cellH - 4 * textScale,
        Math.max(4 * textScale, cellW - 2 * textScale),
        3 * textScale
      );
    }
  }

  public exportStateSnapshot(): DisplayStateSnapshot {
    return {
      screenMode: this.screenMode,
      fgColor: this.fgColor,
      bgColor: this.bgColor,
      bdColor: this.bdColor,
      textCols: this.textCols,
      marginX: this.marginX,
      cursorX: this.cursorX,
      cursorY: this.cursorY,
      displayPage: this.displayPage,
      activePage: this.activePage,
      spriteSize: this.spriteSize,
      vramCustomized: this.vramCustomized,
      vramExtendedColor: this.vramExtendedColor,
      vdpRegsB64: uint8ToBase64(this.vdpRegs),
      paletteRgb: this.paletteRgb.map((c) => [c[0], c[1], c[2]] as [number, number, number]),
      vramB64: uint8ToBase64(this.vram),
    };
  }

  public importStateSnapshot(snap: DisplayStateSnapshot): void {
    this.screenMode = Math.max(0, Math.min(12, Math.floor(snap.screenMode)));
    this.fgColor = this.normalizeColorCode(snap.fgColor);
    this.bgColor = this.normalizeColorCode(snap.bgColor);
    this.bdColor = this.normalizeColorCode(snap.bdColor);
    this.textCols = Math.max(1, Math.min(80, Math.floor(snap.textCols || COLS)));
    this.marginX = Math.max(0, Math.floor(snap.marginX || 0));
    this.cursorX = Math.max(0, Math.floor(snap.cursorX || 0));
    this.cursorY = Math.max(0, Math.floor(snap.cursorY || 0));
    this.displayPage = Math.max(0, Math.min(3, Math.floor(snap.displayPage || 0)));
    this.activePage = Math.max(0, Math.min(3, Math.floor(snap.activePage || 0)));
    this.spriteSize = Math.max(0, Math.min(3, Math.floor(snap.spriteSize || 0)));
    this.vramCustomized = Boolean(snap.vramCustomized);
    this.vramExtendedColor = Boolean(snap.vramExtendedColor);

    const regs = base64ToUint8(snap.vdpRegsB64);
    this.vdpRegs.fill(0);
    this.vdpRegs.set(regs.subarray(0, this.vdpRegs.length));
    const restoreImplicit3Bank =
      this.screenMode === 1 &&
      this.vramExtendedColor &&
      (this.vdpRegs[0] & 0x06) === 0 &&
      this.vdpRegs[3] === 0x80 &&
      this.vdpRegs[4] === 0x00;
    this.vramBank12PatWritten = restoreImplicit3Bank;
    this.vramBank12ColWritten = restoreImplicit3Bank;

    if (Array.isArray(snap.paletteRgb) && snap.paletteRgb.length >= 16) {
      for (let i = 0; i < 16; i++) {
        const c = snap.paletteRgb[i];
        this.paletteRgb[i] = [c[0] & 0xff, c[1] & 0xff, c[2] & 0xff];
      }
      this.syncPaletteCaches();
    }

    const vramBytes = base64ToUint8(snap.vramB64);
    this.vram.fill(0);
    this.vram.set(vramBytes.subarray(0, this.vram.length));

    if (this.screenMode === 6 || this.screenMode === 7) {
      this.gfxWidth = 512;
      this.gfxHeight = (this.vdpRegs[9] & 0x80) !== 0 ? 212 : 192;
    } else if (this.screenMode >= 5) {
      this.gfxWidth = 256;
      this.gfxHeight = (this.vdpRegs[9] & 0x80) !== 0 ? 212 : 192;
      this.syncGfxPagesFromVram();
    } else {
      this.gfxWidth = MSX_WIDTH;
      this.gfxHeight = MSX_HEIGHT;
    }

    this.syncSpritePlanesFromVram();
    this.syncBorderColor();
    this.onDisplayConfigChange?.();
    this.forceRedraw();
  }
}
