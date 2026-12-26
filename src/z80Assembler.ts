/**
 * Client-side two-pass Z80 Assembler (MSXpen / Pasmo / SjASM / z80asm compatible).
 * Supports standard Z80 instructions, IX/IY indexed addressing, expressions,
 * labels (global & local `.label`), EQU/= constants, ORG, DB/DEFB/DM, DW/DEFW,
 * DS/DEFS, ALIGN, END, and multiple hex/bin number formats (&H, 0x, $, # and trailing H/B).
 */

export interface AssembleError {
  line: number; // 1-based line number
  message: string;
  sourceLine: string;
}

export interface AssembleSegment {
  addr: number;
  bytes: Uint8Array;
}

export interface AssembleResult {
  ok: boolean;
  startAddr: number;
  endAddr: number;
  execAddr: number;
  bytes: Uint8Array;
  rawBytes: Uint8Array;
  hasMsxBsaveHeader: boolean;
  segments: AssembleSegment[];
  symbols: Map<string, number>;
  errors: AssembleError[];
  outputName?: string;
}

const DEFAULT_ORG = 0xc000;

const REG8_MAP: Record<string, number> = {
  B: 0,
  C: 1,
  D: 2,
  E: 3,
  H: 4,
  L: 5,
  '(HL)': 6,
  A: 7,
};

const COND_MAP: Record<string, number> = {
  NZ: 0,
  Z: 1,
  NC: 2,
  C: 3,
  PO: 4,
  PE: 5,
  P: 6,
  M: 7,
};

const DD_MAP: Record<string, number> = {
  BC: 0,
  DE: 1,
  HL: 2,
  SP: 3,
};

const QQ_MAP: Record<string, number> = {
  BC: 0,
  DE: 1,
  HL: 2,
  AF: 3,
};

const ALU_OP_MAP: Record<string, number> = {
  ADD: 0,
  ADC: 1,
  SUB: 2,
  SBC: 3,
  AND: 4,
  XOR: 5,
  OR: 6,
  CP: 7,
};

const ROT_OP_MAP: Record<string, number> = {
  RLC: 0,
  RRC: 1,
  RL: 2,
  RR: 3,
  SLA: 4,
  SRA: 5,
  SLL: 6,
  SL1: 6,
  SRL: 7,
};

const SIMPLE_NO_ARG_OPS: Record<string, number[]> = {
  NOP: [0x00],
  RLCA: [0x07],
  RRCA: [0x0f],
  RLA: [0x17],
  RRA: [0x1f],
  DAA: [0x27],
  CPL: [0x2f],
  SCF: [0x37],
  CCF: [0x3f],
  HALT: [0x76],
  RET: [0xc9],
  EXX: [0xd9],
  DI: [0xf3],
  EI: [0xfb],
  NEG: [0xed, 0x44],
  RETN: [0xed, 0x45],
  RETI: [0xed, 0x4d],
  RRD: [0xed, 0x67],
  RLD: [0xed, 0x6f],
  LDI: [0xed, 0xa0],
  CPI: [0xed, 0xa1],
  INI: [0xed, 0xa2],
  OUTI: [0xed, 0xa3],
  LDD: [0xed, 0xa8],
  CPD: [0xed, 0xa9],
  IND: [0xed, 0xaa],
  OUTD: [0xed, 0xab],
  LDIR: [0xed, 0xb0],
  CPIR: [0xed, 0xb1],
  INIR: [0xed, 0xb2],
  OTIR: [0xed, 0xb3],
  LDDR: [0xed, 0xb8],
  CPDR: [0xed, 0xb9],
  INDR: [0xed, 0xba],
  OTDR: [0xed, 0xbb],
};

const KNOWN_MNEMONICS = new Set<string>([
  ...Object.keys(SIMPLE_NO_ARG_OPS),
  'LD',
  'PUSH',
  'POP',
  'EX',
  'ADD',
  'ADC',
  'SUB',
  'SBC',
  'AND',
  'OR',
  'XOR',
  'CP',
  'INC',
  'DEC',
  'IM',
  'RLC',
  'RRC',
  'RL',
  'RR',
  'SLA',
  'SRA',
  'SLL',
  'SL1',
  'SRL',
  'BIT',
  'SET',
  'RES',
  'JP',
  'JR',
  'DJNZ',
  'CALL',
  'RST',
  'IN',
  'OUT',
  // Directives
  'ORG',
  '.ORG',
  'EQU',
  'DEFL',
  'DB',
  '.DB',
  'DEFB',
  'DM',
  'DEFM',
  'BYTE',
  '.BYTE',
  'FCB',
  'DC',
  'DW',
  '.DW',
  'DEFW',
  'WORD',
  '.WORD',
  'FDB',
  'DS',
  '.DS',
  'DEFS',
  'RMEM',
  'BLOCK',
  'SPACE',
  'ALIGN',
  '.ALIGN',
  'END',
  '.END',
  'FNAME',
  'OUTPUT',
  'CPU',
  'INCLUDE',
  'MACRO',
  '.MACRO',
  'ENDM',
  '.ENDM',
  'MEND',
  'LOCAL',
  'IF',
  '.IF',
  'IFDEF',
  '.IFDEF',
  'IFNDEF',
  '.IFNDEF',
  'ELSEIF',
  '.ELSEIF',
  'ELSIF',
  '.ELSIF',
  'ELSE',
  '.ELSE',
  'ENDIF',
  '.ENDIF',
]);

// ============================================================================
// String & Operand Parsing Helpers
// ============================================================================

function stripComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === "'" && !inDouble) {
      if (
        !inSingle &&
        i >= 2 &&
        line.slice(i - 2, i).toUpperCase() === 'AF' &&
        (i === 2 || !/[A-Za-z0-9_]/.test(line[i - 3]))
      ) {
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === ';' && !inSingle && !inDouble) {
      return line.slice(0, i);
    }
  }
  return line;
}

function splitOperands(str: string, keepEmpty = false): string[] {
  const result: string[] = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let depth = 0;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      cur += ch;
    } else if (ch === "'" && !inDouble) {
      if (
        !inSingle &&
        i >= 2 &&
        str.slice(i - 2, i).toUpperCase() === 'AF' &&
        (i === 2 || !/[A-Za-z0-9_]/.test(str[i - 3]))
      ) {
        cur += ch;
        continue;
      }
      inSingle = !inSingle;
      cur += ch;
    } else if (!inSingle && !inDouble) {
      if (ch === '(' || ch === '[') depth++;
      else if ((ch === ')' || ch === ']') && depth > 0) depth--;
      else if (ch === ',' && depth === 0) {
        result.push(cur.trim());
        cur = '';
        continue;
      }
      cur += ch;
    } else {
      cur += ch;
    }
  }
  if (cur.trim().length > 0 || result.length > 0) {
    result.push(cur.trim());
  }
  return keepEmpty ? result : result.filter((s) => s.length > 0);
}

/**
 * Returns the inner expression if `op` is wrapped in a single outer pair of
 * parentheses or square brackets like `(LABEL+1)` or `[LABEL+1]`, or null if
 * it is not (e.g. `(1+2)*3` or `[1+2]*3`).
 */
function unwrapOuterParens(op: string): string | null {
  const s = op.trim();
  const first = s[0];
  const last = s[s.length - 1];
  const isRound = first === '(' && last === ')';
  const isSquare = first === '[' && last === ']';
  if (!isRound && !isSquare) return null;

  const stack: string[] = [];
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (!inSingle && !inDouble) {
      if (ch === '(' || ch === '[') {
        stack.push(ch);
      } else if (ch === ')' || ch === ']') {
        const expected = ch === ')' ? '(' : '[';
        if (stack.length === 0 || stack[stack.length - 1] !== expected) {
          return null;
        }
        stack.pop();
        if (stack.length === 0 && i < s.length - 1) {
          return null;
        }
      }
    }
  }
  if (stack.length !== 0) return null;
  return s.slice(1, -1).trim();
}

function isStringLiteral(s: string): boolean {
  const t = s.trim();
  return (
    (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) ||
    (t.length >= 2 && t.startsWith("'") && t.endsWith("'"))
  );
}

function decodeStringLiteral(s: string): number[] {
  const t = s.trim();
  const quote = t[0];
  const inner = t.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === '\\' && i + 1 < inner.length) {
      const next = inner[i + 1];
      if (next === 'n') {
        bytes.push(0x0a);
        i++;
        continue;
      }
      if (next === 'r') {
        bytes.push(0x0d);
        i++;
        continue;
      }
      if (next === 't') {
        bytes.push(0x09);
        i++;
        continue;
      }
      if (next === '0') {
        bytes.push(0x00);
        i++;
        continue;
      }
      if (next === '\\' || next === quote) {
        bytes.push(next.charCodeAt(0) & 0xff);
        i++;
        continue;
      }
    }
    bytes.push(inner.charCodeAt(i) & 0xff);
  }
  return bytes;
}

// ============================================================================
// Expression Evaluator
// ============================================================================

type ExprToken =
  | { type: 'num'; val: number }
  | { type: 'hexOrId'; name: string; val: number }
  | { type: 'id'; name: string }
  | { type: 'op'; op: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'lbracket' }
  | { type: 'rbracket' };

function tokenizeExpr(expr: string, pc: number): ExprToken[] {
  const tokens: ExprToken[] = [];
  let i = 0;
  const len = expr.length;

  while (i < len) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Single-quoted character literal: 'A'
    if (ch === "'" && i + 2 < len && expr[i + 2] === "'") {
      tokens.push({ type: 'num', val: expr.charCodeAt(i + 1) & 0xff });
      i += 3;
      continue;
    }

    // Double-quoted 1-char literal: "A"
    if (ch === '"' && i + 2 < len && expr[i + 2] === '"') {
      tokens.push({ type: 'num', val: expr.charCodeAt(i + 1) & 0xff });
      i += 3;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === '[') {
      tokens.push({ type: 'lbracket' });
      i++;
      continue;
    }
    if (ch === ']') {
      tokens.push({ type: 'rbracket' });
      i++;
      continue;
    }

    // &H / &B / &O (MSX BASIC style) and standalone &xxxx hex literal
    if (ch === '&' && i + 1 < len) {
      const next = expr[i + 1];
      const nextUpper = next.toUpperCase();
      if (nextUpper === 'H' || nextUpper === 'O') {
        i += 2;
        const start = i;
        if (nextUpper === 'H') {
          while (i < len && /[0-9a-fA-F]/.test(expr[i])) i++;
          const raw = expr.slice(start, i);
          if (!raw) throw new Error('16進数リテラル &H の後に数字がありません');
          tokens.push({ type: 'num', val: parseInt(raw, 16) });
        } else {
          while (i < len && /[0-7]/.test(expr[i])) i++;
          const raw = expr.slice(start, i);
          if (!raw) throw new Error('8進数リテラル &O の後に数字がありません');
          tokens.push({ type: 'num', val: parseInt(raw, 8) });
        }
        continue;
      }
      if (nextUpper === 'B') {
        let j = i + 2;
        while (j < len && /[01_]/.test(expr[j])) j++;
        const rawBin = expr.slice(i + 2, j).replace(/_/g, '');
        const hasNonBinHex = j < len && /[2-9a-fA-F]/.test(expr[j]);
        if (rawBin && !hasNonBinHex) {
          tokens.push({ type: 'num', val: parseInt(rawBin, 2) });
          i = j;
          continue;
        }
        if (!hasNonBinHex) {
          throw new Error('2進数リテラル &B の後に数字がありません');
        }
      }
      if (/[0-9a-fA-F]/.test(next)) {
        const prev = tokens[tokens.length - 1];
        const canBeLiteral =
          !prev || prev.type === 'op' || prev.type === 'lparen' || prev.type === 'lbracket';
        if (canBeLiteral) {
          i++;
          const start = i;
          while (i < len && /[0-9a-fA-F]/.test(expr[i])) i++;
          tokens.push({ type: 'num', val: parseInt(expr.slice(start, i), 16) });
          continue;
        }
      }
    }

    // $xxxx hex literal vs standalone $ (current PC)
    if (ch === '$') {
      if (i + 1 < len && /[0-9a-fA-F]/.test(expr[i + 1])) {
        i++;
        const start = i;
        while (i < len && /[0-9a-fA-F]/.test(expr[i])) i++;
        tokens.push({ type: 'num', val: parseInt(expr.slice(start, i), 16) });
      } else {
        tokens.push({ type: 'num', val: pc });
        i++;
      }
      continue;
    }

    // #xxxx hex literal
    if (ch === '#' && i + 1 < len && /[0-9a-fA-F]/.test(expr[i + 1])) {
      i++;
      const start = i;
      while (i < len && /[0-9a-fA-F]/.test(expr[i])) i++;
      tokens.push({ type: 'num', val: parseInt(expr.slice(start, i), 16) });
      continue;
    }

    // %bbbb binary literal (when followed by 0/1 and at start or after operator/lparen/lbracket)
    if (ch === '%' && i + 1 < len && /[01]/.test(expr[i + 1])) {
      const prev = tokens[tokens.length - 1];
      const canBeLiteral = !prev || prev.type === 'op' || prev.type === 'lparen' || prev.type === 'lbracket';
      if (canBeLiteral) {
        i++;
        const start = i;
        while (i < len && /[01_]/.test(expr[i])) i++;
        tokens.push({ type: 'num', val: parseInt(expr.slice(start, i).replace(/_/g, ''), 2) });
        continue;
      }
    }

    // Two-character operators
    const two = expr.slice(i, i + 2);
    if (
      two === '<<' ||
      two === '>>' ||
      two === '==' ||
      two === '!=' ||
      two === '<>' ||
      two === '<=' ||
      two === '>=' ||
      two === '&&' ||
      two === '||'
    ) {
      tokens.push({ type: 'op', op: two });
      i += 2;
      continue;
    }

    // Single-character operators
    if ('+-*/%&|^~!=<>'.includes(ch)) {
      tokens.push({ type: 'op', op: ch });
      i++;
      continue;
    }

    // Numbers (0x..., 0b..., 0C000H, 1010B, 1234, 1AF8)
    if (/[0-9]/.test(ch)) {
      if (ch === '0' && i + 1 < len && (expr[i + 1] === 'x' || expr[i + 1] === 'X')) {
        i += 2;
        const start = i;
        while (i < len && /[0-9a-fA-F]/.test(expr[i])) i++;
        const raw = expr.slice(start, i);
        if (!raw) throw new Error('16進数リテラル 0x の後に数字がありません');
        tokens.push({ type: 'num', val: parseInt(raw, 16) });
        continue;
      }
      if (ch === '0' && i + 1 < len && (expr[i + 1] === 'b' || expr[i + 1] === 'B')) {
        // Distinguish 0b1010 from 0B (hex 0B without H? no, 0b followed by 0/1 only)
        let j = i + 2;
        while (j < len && /[01_]/.test(expr[j])) j++;
        if (j > i + 2 && (j >= len || !/[0-9a-fA-FHh]/.test(expr[j]))) {
          const raw = expr.slice(i + 2, j).replace(/_/g, '');
          tokens.push({ type: 'num', val: parseInt(raw, 2) });
          i = j;
          continue;
        }
      }
      const start = i;
      while (i < len && /[0-9a-fA-F]/.test(expr[i])) i++;
      // Optional trailing radix suffix H, B, O, Q, D
      if (i < len && /[hHoOqQdD]/.test(expr[i]) && (i + 1 >= len || !/[A-Za-z0-9_]/.test(expr[i + 1]))) {
        i++;
      } else if (i < len && /[A-Za-z_]/.test(expr[i])) {
        while (i < len && /[A-Za-z0-9_]/.test(expr[i])) i++;
      }
      const raw = expr.slice(start, i);
      const upper = raw.toUpperCase();
      if (upper.endsWith('H')) {
        const hexPart = upper.slice(0, -1);
        if (!/^[0-9A-F]+$/.test(hexPart)) {
          throw new Error(`不正な16進数リテラル: ${raw}`);
        }
        tokens.push({ type: 'num', val: parseInt(hexPart, 16) });
      } else if (upper.endsWith('B') && /^[01]+B$/.test(upper)) {
        tokens.push({ type: 'num', val: parseInt(upper.slice(0, -1), 2) });
      } else if ((upper.endsWith('O') || upper.endsWith('Q')) && /^[0-7]+[OQ]$/.test(upper)) {
        tokens.push({ type: 'num', val: parseInt(upper.slice(0, -1), 8) });
      } else if (upper.endsWith('D') && /^[0-9]+D$/.test(upper)) {
        tokens.push({ type: 'num', val: parseInt(upper.slice(0, -1), 10) });
      } else if (/^[0-9]+$/.test(upper)) {
        tokens.push({ type: 'num', val: parseInt(upper, 10) });
      } else if (/^[0-9][0-9A-F]*$/.test(upper)) {
        // Contains A-F without trailing H (e.g. 1AF8, 004A): resolve as label if defined, else hex
        tokens.push({ type: 'hexOrId', name: upper, val: parseInt(upper, 16) });
      } else {
        throw new Error(`不正な数値リテラル: ${raw}`);
      }
      continue;
    }

    // Identifiers / keyword operators / local labels (.loop, @@loop)
    if (/[A-Za-z_?.@]/.test(ch)) {
      const start = i;
      while (i < len && /[A-Za-z0-9_?.@]/.test(expr[i])) i++;
      const name = expr.slice(start, i).toUpperCase();
      if (
        name === 'AND' ||
        name === 'OR' ||
        name === 'XOR' ||
        name === 'MOD' ||
        name === 'SHL' ||
        name === 'SHR' ||
        name === 'LOW' ||
        name === 'HIGH' ||
        name === 'NOT'
      ) {
        tokens.push({ type: 'op', op: name });
      } else {
        tokens.push({ type: 'id', name });
      }
      continue;
    }

    throw new Error(`式の中に不正な文字があります: "${ch}"`);
  }

  return tokens;
}

interface EvalResult {
  value: number;
  unresolved: boolean;
  missingSymbol?: string;
}

function resolveSymbolName(name: string, currentGlobalLabel: string): string {
  const upper = name.toUpperCase();
  if ((upper.startsWith('.') || upper.startsWith('@@')) && currentGlobalLabel) {
    return `${currentGlobalLabel}${upper}`;
  }
  return upper;
}

function evalExpression(
  expr: string,
  symbols: Map<string, number>,
  pc: number,
  currentGlobalLabel: string
): EvalResult {
  const tokens = tokenizeExpr(expr, pc);
  if (tokens.length === 0) {
    throw new Error('式が空です');
  }

  let pos = 0;
  let unresolved = false;
  let missingSymbol: string | undefined;

  const peek = (): ExprToken | undefined => tokens[pos];
  const consume = (): ExprToken => tokens[pos++];

  const parseLogicalOr = (): number => {
    let left = parseLogicalAnd();
    while (true) {
      const t = peek();
      if (t?.type === 'op' && t.op === '||') {
        consume();
        const right = parseLogicalAnd();
        left = left !== 0 || right !== 0 ? 1 : 0;
      } else {
        break;
      }
    }
    return left;
  };

  const parseLogicalAnd = (): number => {
    let left = parseOr();
    while (true) {
      const t = peek();
      if (t?.type === 'op' && t.op === '&&') {
        consume();
        const right = parseOr();
        left = left !== 0 && right !== 0 ? 1 : 0;
      } else {
        break;
      }
    }
    return left;
  };

  const parseOr = (): number => {
    let left = parseXor();
    while (true) {
      const t = peek();
      if (t?.type === 'op' && (t.op === '|' || t.op === 'OR')) {
        consume();
        left = left | parseXor();
      } else {
        break;
      }
    }
    return left;
  };

  const parseXor = (): number => {
    let left = parseAnd();
    while (true) {
      const t = peek();
      if (t?.type === 'op' && (t.op === '^' || t.op === 'XOR')) {
        consume();
        left = left ^ parseAnd();
      } else {
        break;
      }
    }
    return left;
  };

  const parseAnd = (): number => {
    let left = parseEquality();
    while (true) {
      const t = peek();
      if (t?.type === 'op' && (t.op === '&' || t.op === 'AND')) {
        consume();
        left = left & parseEquality();
      } else {
        break;
      }
    }
    return left;
  };

  const parseEquality = (): number => {
    let left = parseRelational();
    while (true) {
      const t = peek();
      if (t?.type === 'op' && (t.op === '==' || t.op === '=')) {
        consume();
        const right = parseRelational();
        left = left === right ? 1 : 0;
      } else if (t?.type === 'op' && (t.op === '!=' || t.op === '<>')) {
        consume();
        const right = parseRelational();
        left = left !== right ? 1 : 0;
      } else {
        break;
      }
    }
    return left;
  };

  const parseRelational = (): number => {
    let left = parseShift();
    while (true) {
      const t = peek();
      if (t?.type === 'op' && t.op === '<') {
        consume();
        const right = parseShift();
        left = left < right ? 1 : 0;
      } else if (t?.type === 'op' && t.op === '<=') {
        consume();
        const right = parseShift();
        left = left <= right ? 1 : 0;
      } else if (t?.type === 'op' && t.op === '>') {
        consume();
        const right = parseShift();
        left = left > right ? 1 : 0;
      } else if (t?.type === 'op' && t.op === '>=') {
        consume();
        const right = parseShift();
        left = left >= right ? 1 : 0;
      } else {
        break;
      }
    }
    return left;
  };

  const parseShift = (): number => {
    let left = parseAddSub();
    while (true) {
      const t = peek();
      if (t?.type === 'op' && (t.op === '<<' || t.op === 'SHL')) {
        consume();
        left = left << parseAddSub();
      } else if (t?.type === 'op' && (t.op === '>>' || t.op === 'SHR')) {
        consume();
        left = left >>> parseAddSub();
      } else {
        break;
      }
    }
    return left;
  };

  const parseAddSub = (): number => {
    let left = parseMulDiv();
    while (true) {
      const t = peek();
      if (t?.type === 'op' && t.op === '+') {
        consume();
        left = left + parseMulDiv();
      } else if (t?.type === 'op' && t.op === '-') {
        consume();
        left = left - parseMulDiv();
      } else {
        break;
      }
    }
    return left;
  };

  const parseMulDiv = (): number => {
    let left = parseUnary();
    while (true) {
      const t = peek();
      if (t?.type === 'op' && t.op === '*') {
        consume();
        left = left * parseUnary();
      } else if (t?.type === 'op' && t.op === '/') {
        consume();
        const right = parseUnary();
        if (right === 0) {
          if (unresolved) return 0;
          throw new Error('0による除算です');
        }
        left = Math.trunc(left / right);
      } else if (t?.type === 'op' && (t.op === '%' || t.op === 'MOD')) {
        consume();
        const right = parseUnary();
        if (right === 0) {
          if (unresolved) return 0;
          throw new Error('0による剰余演算です');
        }
        left = left % right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseUnary = (): number => {
    const t = peek();
    if (t?.type === 'op') {
      if (t.op === '+') {
        consume();
        return parseUnary();
      }
      if (t.op === '-') {
        consume();
        return -parseUnary();
      }
      if (t.op === '~' || t.op === 'NOT') {
        consume();
        return ~parseUnary();
      }
      if (t.op === '!') {
        consume();
        return parseUnary() === 0 ? 1 : 0;
      }
      if (t.op === 'LOW') {
        consume();
        return parseUnary() & 0xff;
      }
      if (t.op === 'HIGH') {
        consume();
        return (parseUnary() >> 8) & 0xff;
      }
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    const t = peek();
    if (!t) throw new Error(`式の途中で終了しました: "${expr}"`);
    if (t.type === 'num') {
      consume();
      return t.val;
    }
    if (t.type === 'hexOrId') {
      consume();
      const scoped = resolveSymbolName(t.name, currentGlobalLabel);
      if (symbols.has(scoped)) {
        return symbols.get(scoped)!;
      }
      if (symbols.has(t.name)) {
        return symbols.get(t.name)!;
      }
      return t.val;
    }
    if (t.type === 'id') {
      consume();
      const scoped = resolveSymbolName(t.name, currentGlobalLabel);
      if (symbols.has(scoped)) {
        return symbols.get(scoped)!;
      }
      if (symbols.has(t.name)) {
        return symbols.get(t.name)!;
      }
      unresolved = true;
      if (!missingSymbol) missingSymbol = t.name;
      return 0;
    }
    if (t.type === 'lparen') {
      consume();
      const val = parseLogicalOr();
      const closing = peek();
      if (!closing || closing.type !== 'rparen') {
        throw new Error(`閉じ括弧 ')' がありません: "${expr}"`);
      }
      consume();
      return val;
    }
    if (t.type === 'lbracket') {
      consume();
      const val = parseLogicalOr();
      const closing = peek();
      if (!closing || closing.type !== 'rbracket') {
        throw new Error(`閉じ括弧 ']' がありません: "${expr}"`);
      }
      consume();
      return val;
    }
    throw new Error(`式を解釈できません: "${expr}"`);
  };

  const value = parseLogicalOr();
  if (pos < tokens.length) {
    throw new Error(`式の末尾に余分なトークンがあります: "${expr}"`);
  }
  return { value, unresolved, missingSymbol };
}

// ============================================================================
// Indexed & Register Operand Classifiers
// ============================================================================

interface IndexedMem {
  prefix: 0xdd | 0xfd;
  dispExpr: string;
}

function parseIndexedMem(op: string): IndexedMem | null {
  const inner = unwrapOuterParens(op);
  if (inner === null) return null;
  const trimmed = inner.trim();
  const m = trimmed.match(/^(IX|IY)(?:\s*([+-][\s\S]*))?$/i);
  if (!m) return null;
  const prefix: 0xdd | 0xfd = m[1].toUpperCase() === 'IX' ? 0xdd : 0xfd;
  const dispExpr = m[2] ? m[2].trim() : '0';
  return { prefix, dispExpr };
}

interface IndexHalfReg {
  prefix: 0xdd | 0xfd;
  code: 4 | 5;
}

function parseIndexHalfReg(op: string): IndexHalfReg | null {
  const u = op.trim().toUpperCase();
  if (u === 'IXH' || u === 'XH') return { prefix: 0xdd, code: 4 };
  if (u === 'IXL' || u === 'XL') return { prefix: 0xdd, code: 5 };
  if (u === 'IYH' || u === 'YH') return { prefix: 0xfd, code: 4 };
  if (u === 'IYL' || u === 'YL') return { prefix: 0xfd, code: 5 };
  return null;
}

function normReg(op: string): string {
  const s = op.trim().toUpperCase();
  // Normalize "( HL )" -> "(HL)"
  const inner = unwrapOuterParens(s);
  if (inner !== null) {
    const iu = inner.trim().toUpperCase();
    if (iu === 'HL' || iu === 'BC' || iu === 'DE' || iu === 'SP' || iu === 'IX' || iu === 'IY' || iu === 'C') {
      return `(${iu})`;
    }
  }
  return s;
}

// ============================================================================
// Macro Preprocessor (MACRO / ENDM / LOCAL)
// ============================================================================

interface PreprocessedLine {
  text: string;
  lineNum: number; // 1-based original source line number
  sourceLine: string; // original source line for error reporting
}

interface MacroDef {
  name: string; // uppercase macro name
  params: string[]; // original-case parameter names (without leading &)
  body: string[]; // comment-stripped body lines preserving indentation
  defLineNum: number;
  defSourceLine: string;
}

const MAX_MACRO_DEPTH = 32;

const Z80_RESERVED_UPPER = new Set<string>([
  ...KNOWN_MNEMONICS,
  'A',
  'B',
  'C',
  'D',
  'E',
  'H',
  'L',
  'F',
  'I',
  'R',
  'AF',
  'BC',
  'DE',
  'HL',
  'SP',
  'IX',
  'IY',
  'IXH',
  'IXL',
  'IYH',
  'IYL',
  'XH',
  'XL',
  'YH',
  'YL',
  'NZ',
  'Z',
  'NC',
  'PO',
  'PE',
  'P',
  'M',
]);

function stripOptionalLineNumber(trimmed: string): { body: string; hadLineNumber: boolean } {
  const m = trimmed.match(/^\d+(?:\s+([\s\S]*))?$/);
  if (m) {
    return { body: (m[1] ?? '').trim(), hadLineNumber: true };
  }
  return { body: trimmed, hadLineNumber: false };
}

function parseMacroParams(raw: string): string[] {
  let s = raw.trim();
  if (!s) return [];
  const unwrapped = unwrapOuterParens(s);
  if (unwrapped !== null) {
    s = unwrapped.trim();
  }
  if (!s) return [];
  return s
    .split(/[\s,]+/)
    .map((p) => p.trim().replace(/^&/, ''))
    .filter((p) => p.length > 0);
}

type MacroHeaderResult =
  | { kind: 'none' }
  | { kind: 'header'; name: string; params: string[] }
  | { kind: 'error'; message: string };

function parseMacroHeader(body: string): MacroHeaderResult {
  // Pattern 1: MACRO NAME [params]  /  .MACRO NAME [params]  /  MACRO NAME(params)
  const m1 = body.match(/^\.?MACRO(?:\s+([\s\S]*))?$/i);
  if (m1) {
    const rest = (m1[1] ?? '').trim();
    if (!rest) {
      return { kind: 'error', message: 'MACRO にマクロ名が指定されていません' };
    }
    const nameMatch = rest.match(
      /^([A-Za-z_?.@][A-Za-z0-9_?.@]*)(?:\s*,\s*([\s\S]*)|\s*\(([\s\S]*)\)\s*|\s+([\s\S]*))?$/
    );
    if (!nameMatch) {
      return { kind: 'error', message: `MACRO のマクロ名が不正です: ${rest}` };
    }
    const name = nameMatch[1].toUpperCase();
    const paramsRaw = (nameMatch[2] ?? nameMatch[3] ?? nameMatch[4] ?? '').trim();
    return { kind: 'header', name, params: parseMacroParams(paramsRaw) };
  }

  // Pattern 2: NAME MACRO [params]  /  NAME: MACRO [params]  /  NAME: .MACRO [params]
  const m2 = body.match(
    /^([A-Za-z_?.@][A-Za-z0-9_?.@]*)(?:\s*:\s*|\s+)\.?MACRO(?:\s+([\s\S]*))?$/i
  );
  if (m2) {
    const name = m2[1].toUpperCase();
    const paramsRaw = (m2[2] ?? '').trim();
    return { kind: 'header', name, params: parseMacroParams(paramsRaw) };
  }

  return { kind: 'none' };
}

function isEndmLine(body: string): boolean {
  return /^(?:\.?ENDM|MEND)(?:\s+[A-Za-z_?.@][A-Za-z0-9_?.@]*)?$/i.test(body);
}

function consumeNumericLiteralLength(line: string, i: number): number {
  const len = line.length;
  const ch = line[i];
  // 0x..., 0b..., 0C000H, 1010B, 123
  if (/[0-9]/.test(ch)) {
    let j = i + 1;
    while (j < len && /[A-Za-z0-9_]/.test(line[j])) j++;
    return j - i;
  }
  // $xxxx or #xxxx hex literal
  if ((ch === '$' || ch === '#') && i + 1 < len && /[0-9a-fA-F]/.test(line[i + 1])) {
    let j = i + 2;
    while (j < len && /[0-9a-fA-F]/.test(line[j])) j++;
    return j - i;
  }
  return 0;
}

function bodyContainsExactIdent(bodyLines: string[], ident: string): boolean {
  for (const line of bodyLines) {
    let inSingle = false;
    let inDouble = false;
    let i = 0;
    while (i < line.length) {
      const ch = line[i];
      if (ch === '"' && !inSingle) {
        inDouble = !inDouble;
        i++;
      } else if (ch === "'" && !inDouble) {
        if (
          !inSingle &&
          i >= 2 &&
          line.slice(i - 2, i).toUpperCase() === 'AF' &&
          (i === 2 || !/[A-Za-z0-9_]/.test(line[i - 3]))
        ) {
          i++;
          continue;
        }
        inSingle = !inSingle;
        i++;
      } else if (!inSingle && !inDouble) {
        const numLen = consumeNumericLiteralLength(line, i);
        if (numLen > 0) {
          i += numLen;
          continue;
        }
        if (/[A-Za-z_?.@]/.test(ch)) {
          const start = i;
          while (i < line.length && /[A-Za-z0-9_?.@]/.test(line[i])) i++;
          if (line.slice(start, i) === ident) return true;
        } else {
          i++;
        }
      } else {
        i++;
      }
    }
  }
  return false;
}

function substituteMacroLine(
  line: string,
  exactParamMap: Map<string, string>,
  ciParamMap: Map<string, string>,
  localMap: Map<string, string>
): string {
  let out = '';
  let inSingle = false;
  let inDouble = false;
  let i = 0;
  const len = line.length;

  const lookupParam = (ident: string): string | undefined => {
    const localHit = localMap.get(ident.toUpperCase());
    if (localHit !== undefined) return localHit;
    const exactHit = exactParamMap.get(ident);
    if (exactHit !== undefined) return exactHit;
    return ciParamMap.get(ident.toUpperCase());
  };

  while (i < len) {
    const ch = line[i];
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      out += ch;
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) {
      if (
        !inSingle &&
        i >= 2 &&
        line.slice(i - 2, i).toUpperCase() === 'AF' &&
        (i === 2 || !/[A-Za-z0-9_]/.test(line[i - 3]))
      ) {
        out += ch;
        i++;
        continue;
      }
      inSingle = !inSingle;
      out += ch;
      i++;
      continue;
    }
    if (inSingle || inDouble) {
      out += ch;
      i++;
      continue;
    }
    if (ch === ';') {
      out += line.slice(i);
      break;
    }

    const numLen = consumeNumericLiteralLength(line, i);
    if (numLen > 0) {
      out += line.slice(i, i + numLen);
      i += numLen;
      continue;
    }

    // M80-style `&param` (optional trailing `&`), avoiding `&H`/`&B`/`&O` hex/bin/oct literals
    if (ch === '&' && i + 1 < len && /[A-Za-z_?.@]/.test(line[i + 1])) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_?.@]/.test(line[j])) j++;
      const ident = line.slice(i + 1, j);
      const rep = lookupParam(ident);
      if (rep !== undefined) {
        out += rep;
        i = j < len && line[j] === '&' ? j + 1 : j;
        continue;
      }
      out += line.slice(i, j);
      i = j;
      continue;
    }

    if (/[A-Za-z_?.@]/.test(ch)) {
      const start = i;
      while (i < len && /[A-Za-z0-9_?.@]/.test(line[i])) i++;
      const ident = line.slice(start, i);
      const rep = lookupParam(ident);
      out += rep !== undefined ? rep : ident;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

interface MacroInvocation {
  label?: string;
  macro: MacroDef;
  argsRaw: string;
}

function matchMacroInvocation(body: string, macros: Map<string, MacroDef>): MacroInvocation | null {
  if (macros.size === 0) return null;

  // Never treat EQU / = / DEFL assignments as macro calls
  if (/^[A-Za-z_?.@][A-Za-z0-9_?.@]*\s*:?\s*(?:=|EQU\b|DEFL\b)\s*.+$/i.test(body)) {
    return null;
  }

  // Case 1: `LABEL: MACRO_NAME [args]`
  const colonMatch = body.match(/^([A-Za-z_?.@][A-Za-z0-9_?.@]*)\s*:(.*)$/);
  if (colonMatch) {
    const label = colonMatch[1];
    const rest = colonMatch[2].trim();
    if (!rest) return null;
    const callMatch = rest.match(
      /^([A-Za-z_?.@][A-Za-z0-9_?.@]*)(?:\s+([\s\S]*)|\(([\s\S]*)\)\s*)?$/
    );
    if (callMatch) {
      const macro = macros.get(callMatch[1].toUpperCase());
      if (macro) {
        return {
          label,
          macro,
          argsRaw: (callMatch[2] ?? callMatch[3] ?? '').trim(),
        };
      }
    }
    return null;
  }

  // Case 2: `MACRO_NAME [args]` or `MACRO_NAME(args)`
  const directMatch = body.match(
    /^([A-Za-z_?.@][A-Za-z0-9_?.@]*)(?:\s+([\s\S]*)|\(([\s\S]*)\)\s*)?$/
  );
  if (directMatch) {
    const word1Upper = directMatch[1].toUpperCase();
    const directMacro = macros.get(word1Upper);
    if (directMacro) {
      return {
        macro: directMacro,
        argsRaw: (directMatch[2] ?? directMatch[3] ?? '').trim(),
      };
    }

    // Case 3: `LABEL MACRO_NAME [args]` (colon-less label followed by macro name)
    if (!KNOWN_MNEMONICS.has(word1Upper) && directMatch[2]) {
      const rest = directMatch[2].trim();
      const secondMatch = rest.match(
        /^([A-Za-z_?.@][A-Za-z0-9_?.@]*)(?:\s+([\s\S]*)|\(([\s\S]*)\)\s*)?$/
      );
      if (secondMatch) {
        const secondMacro = macros.get(secondMatch[1].toUpperCase());
        if (secondMacro) {
          return {
            label: directMatch[1],
            macro: secondMacro,
            argsRaw: (secondMatch[2] ?? secondMatch[3] ?? '').trim(),
          };
        }
      }
    }
  }

  return null;
}

function preprocessMacros(source: string, errors: AssembleError[]): PreprocessedLine[] {
  const rawLines = source.replace(/\r\n?/g, '\n').split('\n');
  const macros = new Map<string, MacroDef>();
  const output: PreprocessedLine[] = [];
  let activeMacro: MacroDef | null = null;
  let expansionCounter = 0;

  const expandLine = (
    rawText: string,
    lineNum: number,
    sourceLine: string,
    depth: number
  ): void => {
    const noComment = stripComment(rawText);
    const trimmed = noComment.trim();
    if (!trimmed) return;

    const { body } = stripOptionalLineNumber(trimmed);
    if (!body) return;

    const invocation = matchMacroInvocation(body, macros);
    if (!invocation) {
      output.push({ text: rawText, lineNum, sourceLine });
      return;
    }

    if (depth >= MAX_MACRO_DEPTH) {
      errors.push({
        line: lineNum,
        message: `マクロの展開ネストが深すぎます（再帰呼び出しの可能性があります）: ${invocation.macro.name}`,
        sourceLine,
      });
      return;
    }

    if (invocation.label) {
      output.push({ text: `${invocation.label}:`, lineNum, sourceLine });
    }

    const macro = invocation.macro;
    const args = invocation.argsRaw ? splitOperands(invocation.argsRaw, true) : [];

    const exactParamMap = new Map<string, string>();
    const ciParamMap = new Map<string, string>();
    for (let p = 0; p < macro.params.length; p++) {
      const paramName = macro.params[p];
      const argVal = p < args.length ? args[p] : '';
      const upper = paramName.toUpperCase();
      // Avoid clobbering Z80 register/mnemonic names when a lowercase param shares their name (e.g. `LD A, a`)
      if (
        Z80_RESERVED_UPPER.has(upper) &&
        paramName !== upper &&
        bodyContainsExactIdent(macro.body, paramName)
      ) {
        exactParamMap.set(paramName, argVal);
      } else {
        ciParamMap.set(upper, argVal);
      }
    }

    // Collect LOCAL labels declared inside the macro body
    const expansionId = ++expansionCounter;
    const localMap = new Map<string, string>();
    const bodyWithoutLocals: string[] = [];
    for (const bodyLine of macro.body) {
      const bt = stripOptionalLineNumber(stripComment(bodyLine).trim()).body;
      const localMatch = bt.match(/^LOCAL\s+(.+)$/i);
      if (localMatch) {
        const names = localMatch[1]
          .split(/[\s,]+/)
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        for (const n of names) {
          localMap.set(n.toUpperCase(), `__M${expansionId}_${n.toUpperCase()}`);
        }
      } else {
        bodyWithoutLocals.push(bodyLine);
      }
    }

    for (const bodyLine of bodyWithoutLocals) {
      const substituted = substituteMacroLine(bodyLine, exactParamMap, ciParamMap, localMap);
      expandLine(substituted, lineNum, sourceLine, depth + 1);
    }
  };

  for (let i = 0; i < rawLines.length; i++) {
    const sourceLine = rawLines[i];
    const lineNum = i + 1;
    const noComment = stripComment(sourceLine);
    const trimmed = noComment.trim();

    if (!trimmed) {
      continue;
    }

    const { body } = stripOptionalLineNumber(trimmed);
    if (!body) {
      continue;
    }

    if (activeMacro) {
      if (isEndmLine(body)) {
        macros.set(activeMacro.name, activeMacro);
        activeMacro = null;
        continue;
      }
      const nestedHeader = parseMacroHeader(body);
      if (nestedHeader.kind !== 'none') {
        errors.push({
          line: lineNum,
          message: 'MACRO ブロック内でネストした MACRO 定義には対応していません',
          sourceLine,
        });
        continue;
      }
      activeMacro.body.push(noComment);
      continue;
    }

    if (isEndmLine(body)) {
      errors.push({
        line: lineNum,
        message: '対応する MACRO のない ENDM です',
        sourceLine,
      });
      continue;
    }

    const header = parseMacroHeader(body);
    if (header.kind === 'error') {
      errors.push({
        line: lineNum,
        message: header.message,
        sourceLine,
      });
      continue;
    }
    if (header.kind === 'header') {
      activeMacro = {
        name: header.name,
        params: header.params,
        body: [],
        defLineNum: lineNum,
        defSourceLine: sourceLine,
      };
      continue;
    }

    expandLine(sourceLine, lineNum, sourceLine, 0);
  }

  if (activeMacro) {
    errors.push({
      line: activeMacro.defLineNum,
      message: `MACRO が ENDM で閉じられていません: ${activeMacro.name}`,
      sourceLine: activeMacro.defSourceLine,
    });
  }

  return output;
}

// ============================================================================
// Parsed Statement Structure
// ============================================================================

interface ParsedLine {
  lineNum: number; // 1-based
  sourceLine: string;
  label?: string; // normalized (global or scoped)
  isLocalLabel?: boolean;
  globalScope: string;
  mnemonic?: string; // uppercase
  operandsRaw: string;
  isEqu?: boolean;
  equName?: string;
  equExpr?: string;
}

function parseSourceLines(preprocessedLines: PreprocessedLine[]): ParsedLine[] {
  const parsed: ParsedLine[] = [];

  for (let i = 0; i < preprocessedLines.length; i++) {
    const entry = preprocessedLines[i];
    const sourceLine = entry.sourceLine;
    const lineNum = entry.lineNum;
    const noComment = stripComment(entry.text);
    const trimmed = noComment.trim();

    if (!trimmed) {
      continue;
    }

    // Strip optional leading MSX/BASIC-style line number (e.g. `1000 ORG 0D000H`, `1010`, `1250 NOCHEG: LD B,0`)
    let body = trimmed;
    let hadLineNumber = false;
    const lineNumMatch = body.match(/^\d+(?:\s+([\s\S]*))?$/);
    if (lineNumMatch) {
      hadLineNumber = true;
      body = (lineNumMatch[1] ?? '').trim();
      if (!body) {
        continue;
      }
    }

    // Check for `NAME = expr` or `NAME: EQU expr` or `NAME EQU expr`
    const eqAssign = body.match(/^([A-Za-z_?.@][A-Za-z0-9_?.@]*)\s*:?\s*(?:=|EQU\b|DEFL\b)\s*(.+)$/i);
    if (eqAssign) {
      const rawName = eqAssign[1];
      const upperName = rawName.toUpperCase();
      if (!KNOWN_MNEMONICS.has(upperName)) {
        parsed.push({
          lineNum,
          sourceLine,
          globalScope: '',
          isEqu: true,
          equName: upperName,
          equExpr: eqAssign[2].trim(),
          operandsRaw: '',
        });
        continue;
      }
    }

    let rest = body;
    let label: string | undefined;
    let isLocalLabel = false;

    // 1. Colon label: `LABEL: ...`
    const colonMatch = rest.match(/^([A-Za-z_?.@][A-Za-z0-9_?.@]*)\s*:(.*)$/);
    if (colonMatch) {
      const rawLbl = colonMatch[1].toUpperCase();
      isLocalLabel = rawLbl.startsWith('.') || rawLbl.startsWith('@@');
      label = rawLbl;
      rest = colonMatch[2].trim();
    } else if (!/^\s/.test(noComment) && !hadLineNumber) {
      // 2. Column-0 label without colon: e.g. `LOOP LD A, 1` or `DATA DB 1, 2`
      const firstWordMatch = rest.match(/^([A-Za-z_?.@][A-Za-z0-9_?.@]*)(?:\s+(.*))?$/);
      if (firstWordMatch) {
        const word = firstWordMatch[1].toUpperCase();
        if (!KNOWN_MNEMONICS.has(word)) {
          isLocalLabel = word.startsWith('.') || word.startsWith('@@');
          label = word;
          rest = (firstWordMatch[2] ?? '').trim();
        }
      }
    } else {
      // 3. Label without colon after a line number or leading whitespace when followed by a known mnemonic/directive:
      //    e.g. `1250 LOOP LD A, 1` or `\tmsg db 'hello, world',0`
      const twoWordMatch = rest.match(/^([A-Za-z_?.@][A-Za-z0-9_?.@]*)\s+(\.?[A-Za-z_][A-Za-z0-9_]*)(?:\s+([\s\S]*))?$/);
      if (twoWordMatch) {
        const word1 = twoWordMatch[1].toUpperCase();
        const word2 = twoWordMatch[2].toUpperCase();
        if (!KNOWN_MNEMONICS.has(word1) && KNOWN_MNEMONICS.has(word2)) {
          isLocalLabel = word1.startsWith('.') || word1.startsWith('@@');
          label = word1;
          rest = twoWordMatch[3] ? `${twoWordMatch[2]} ${twoWordMatch[3]}`.trim() : twoWordMatch[2];
        }
      }
    }

    if (!rest) {
      parsed.push({
        lineNum,
        sourceLine,
        label,
        isLocalLabel,
        globalScope: '',
        operandsRaw: '',
      });
      continue;
    }

    const opMatch = rest.match(/^(\.?[A-Za-z_][A-Za-z0-9_]*)(?:\s+([\s\S]*))?$/);
    if (!opMatch) {
      parsed.push({
        lineNum,
        sourceLine,
        label,
        isLocalLabel,
        globalScope: '',
        mnemonic: rest.toUpperCase(),
        operandsRaw: '',
      });
      continue;
    }

    parsed.push({
      lineNum,
      sourceLine,
      label,
      isLocalLabel,
      globalScope: '',
      mnemonic: opMatch[1].toUpperCase(),
      operandsRaw: (opMatch[2] ?? '').trim(),
    });
  }

  return parsed;
}

// ============================================================================
// Instruction Encoder
// ============================================================================

function encodeInstruction(
  mnemonic: string,
  operandsRaw: string,
  pc: number,
  pass: 1 | 2,
  symbols: Map<string, number>,
  globalScope: string
): number[] {
  const evalVal = (expr: string): number => {
    const res = evalExpression(expr, symbols, pc, globalScope);
    if (pass === 2 && res.unresolved) {
      throw new Error(`未定義のシンボルまたはラベルです: ${res.missingSymbol ?? expr}`);
    }
    return res.value;
  };

  const evalByte = (expr: string): number => {
    const v = evalVal(expr);
    if (pass === 2 && (v < -128 || v > 255)) {
      throw new Error(`8ビット値の範囲外です (${v}): ${expr}`);
    }
    return v & 0xff;
  };

  const evalDisp = (expr: string): number => {
    const v = evalVal(expr);
    if (pass === 2 && (v < -128 || v > 127)) {
      throw new Error(`インデックスオフセットが範囲外です (-128〜+127): ${v}`);
    }
    return v & 0xff;
  };

  const evalWord = (expr: string): [number, number] => {
    const v = evalVal(expr) & 0xffff;
    return [v & 0xff, (v >> 8) & 0xff];
  };

  const evalRel8 = (expr: string): number => {
    const target = evalVal(expr);
    if (pass === 1) return 0;
    const offset = target - (pc + 2);
    if (offset < -128 || offset > 127) {
      throw new Error(`相対ジャンプの距離が範囲外です (${offset}, 範囲 -128〜+127): ${expr}`);
    }
    return offset & 0xff;
  };

  const ops = operandsRaw ? splitOperands(operandsRaw) : [];

  // 0-operand simple instructions (except RET which can also take a condition)
  if (ops.length === 0 && SIMPLE_NO_ARG_OPS[mnemonic]) {
    return SIMPLE_NO_ARG_OPS[mnemonic].slice();
  }

  // ---- LD ----
  if (mnemonic === 'LD') {
    if (ops.length !== 2) {
      throw new Error('LD 命令には2つのオペランドが必要です');
    }
    const dstRaw = ops[0];
    const srcRaw = ops[1];
    const dst = normReg(dstRaw);
    const src = normReg(srcRaw);

    // Special register transfers: I, R
    if (dst === 'A' && src === 'I') return [0xed, 0x57];
    if (dst === 'A' && src === 'R') return [0xed, 0x5f];
    if (dst === 'I' && src === 'A') return [0xed, 0x47];
    if (dst === 'R' && src === 'A') return [0xed, 0x4f];

    // LD SP, HL / IX / IY
    if (dst === 'SP' && src === 'HL') return [0xf9];
    if (dst === 'SP' && src === 'IX') return [0xdd, 0xf9];
    if (dst === 'SP' && src === 'IY') return [0xfd, 0xf9];

    // LD A, (BC)/(DE) and LD (BC)/(DE), A
    if (dst === 'A' && src === '(BC)') return [0x0a];
    if (dst === 'A' && src === '(DE)') return [0x1a];
    if (dst === '(BC)' && src === 'A') return [0x02];
    if (dst === '(DE)' && src === 'A') return [0x12];

    const dstIdx = parseIndexedMem(dstRaw);
    const srcIdx = parseIndexedMem(srcRaw);
    const dstHalf = parseIndexHalfReg(dstRaw);
    const srcHalf = parseIndexHalfReg(srcRaw);

    // LD r, (IX+d)/(IY+d)
    if (dst in REG8_MAP && dst !== '(HL)' && srcIdx) {
      return [srcIdx.prefix, 0x40 | (REG8_MAP[dst] << 3) | 6, evalDisp(srcIdx.dispExpr)];
    }

    // LD (IX+d)/(IY+d), r
    if (dstIdx && src in REG8_MAP && src !== '(HL)') {
      return [dstIdx.prefix, 0x40 | (6 << 3) | REG8_MAP[src], evalDisp(dstIdx.dispExpr)];
    }

    // LD (IX+d)/(IY+d), n
    if (dstIdx) {
      return [dstIdx.prefix, 0x36, evalDisp(dstIdx.dispExpr), evalByte(srcRaw)];
    }

    // LD with undocumented IXH/IXL/IYH/IYL
    if (dstHalf || srcHalf) {
      if (dstHalf && srcHalf) {
        if (dstHalf.prefix !== srcHalf.prefix) {
          throw new Error('IX と IY の半レジスタ同士の転送はできません');
        }
        return [dstHalf.prefix, 0x40 | (dstHalf.code << 3) | srcHalf.code];
      }
      if (dstHalf) {
        if (src in REG8_MAP && src !== 'H' && src !== 'L' && src !== '(HL)') {
          return [dstHalf.prefix, 0x40 | (dstHalf.code << 3) | REG8_MAP[src]];
        }
        return [dstHalf.prefix, 0x06 | (dstHalf.code << 3), evalByte(srcRaw)];
      }
      if (srcHalf && dst in REG8_MAP && dst !== 'H' && dst !== 'L' && dst !== '(HL)') {
        return [srcHalf.prefix, 0x40 | (REG8_MAP[dst] << 3) | srcHalf.code];
      }
      throw new Error(`不正な LD オペランド: ${dstRaw}, ${srcRaw}`);
    }

    // LD r, r' (including (HL))
    if (dst in REG8_MAP && src in REG8_MAP) {
      if (dst === '(HL)' && src === '(HL)') {
        throw new Error('LD (HL), (HL) は無効な命令です');
      }
      return [0x40 | (REG8_MAP[dst] << 3) | REG8_MAP[src]];
    }

    // LD A, (nn)
    const srcParen = unwrapOuterParens(srcRaw);
    if (dst === 'A' && srcParen !== null) {
      const [lo, hi] = evalWord(srcParen);
      return [0x3a, lo, hi];
    }

    // LD r/(HL), n
    if (dst in REG8_MAP) {
      return [0x06 | (REG8_MAP[dst] << 3), evalByte(srcRaw)];
    }

    // 16-bit loads: LD HL/IX/IY/BC/DE/SP, (nn) or nn
    if (dst in DD_MAP || dst === 'IX' || dst === 'IY') {
      if (srcParen !== null) {
        const [lo, hi] = evalWord(srcParen);
        if (dst === 'HL') return [0x2a, lo, hi];
        if (dst === 'IX') return [0xdd, 0x2a, lo, hi];
        if (dst === 'IY') return [0xfd, 0x2a, lo, hi];
        return [0xed, 0x4b | (DD_MAP[dst] << 4), lo, hi];
      }
      const [lo, hi] = evalWord(srcRaw);
      if (dst === 'IX') return [0xdd, 0x21, lo, hi];
      if (dst === 'IY') return [0xfd, 0x21, lo, hi];
      return [0x01 | (DD_MAP[dst] << 4), lo, hi];
    }

    // LD (nn), A / HL / IX / IY / BC / DE / SP
    const dstParen = unwrapOuterParens(dstRaw);
    if (dstParen !== null) {
      const [lo, hi] = evalWord(dstParen);
      if (src === 'A') return [0x32, lo, hi];
      if (src === 'HL') return [0x22, lo, hi];
      if (src === 'IX') return [0xdd, 0x22, lo, hi];
      if (src === 'IY') return [0xfd, 0x22, lo, hi];
      if (src in DD_MAP) return [0xed, 0x43 | (DD_MAP[src] << 4), lo, hi];
    }

    throw new Error(`LD 命令のオペランドが不正です: ${dstRaw}, ${srcRaw}`);
  }

  // ---- PUSH / POP ----
  if (mnemonic === 'PUSH' || mnemonic === 'POP') {
    if (ops.length !== 1) throw new Error(`${mnemonic} には1つのレジスタペアが必要です`);
    const reg = normReg(ops[0]);
    const isPush = mnemonic === 'PUSH';
    if (reg === 'IX') return [0xdd, isPush ? 0xe5 : 0xe1];
    if (reg === 'IY') return [0xfd, isPush ? 0xe5 : 0xe1];
    if (reg in QQ_MAP) {
      return [(isPush ? 0xc5 : 0xc1) | (QQ_MAP[reg] << 4)];
    }
    throw new Error(`${mnemonic} の対象が不正です: ${ops[0]}`);
  }

  // ---- EX ----
  if (mnemonic === 'EX') {
    if (ops.length !== 2) throw new Error('EX 命令には2つのオペランドが必要です');
    const a = normReg(ops[0]);
    const b = normReg(ops[1]);
    if ((a === 'DE' && b === 'HL') || (a === 'HL' && b === 'DE')) return [0xeb];
    if (a === 'AF' && (b === "AF'" || b === 'AF')) return [0x08];
    if (a === '(SP)' && b === 'HL') return [0xe3];
    if (a === '(SP)' && b === 'IX') return [0xdd, 0xe3];
    if (a === '(SP)' && b === 'IY') return [0xfd, 0xe3];
    throw new Error(`EX 命令のオペランドが不正です: ${ops[0]}, ${ops[1]}`);
  }

  // ---- 8-bit & 16-bit ALU (ADD, ADC, SUB, SBC, AND, XOR, OR, CP) ----
  if (mnemonic in ALU_OP_MAP) {
    const aluOp = ALU_OP_MAP[mnemonic];

    // 16-bit ADD / ADC / SBC
    if (ops.length === 2) {
      const dst = normReg(ops[0]);
      const src = normReg(ops[1]);
      if (mnemonic === 'ADD') {
        if (dst === 'HL' && src in DD_MAP) return [0x09 | (DD_MAP[src] << 4)];
        if (dst === 'IX') {
          const map: Record<string, number> = { BC: 0, DE: 1, IX: 2, SP: 3 };
          if (src in map) return [0xdd, 0x09 | (map[src] << 4)];
        }
        if (dst === 'IY') {
          const map: Record<string, number> = { BC: 0, DE: 1, IY: 2, SP: 3 };
          if (src in map) return [0xfd, 0x09 | (map[src] << 4)];
        }
      } else if (mnemonic === 'ADC' && dst === 'HL' && src in DD_MAP) {
        return [0xed, 0x4a | (DD_MAP[src] << 4)];
      } else if (mnemonic === 'SBC' && dst === 'HL' && src in DD_MAP) {
        return [0xed, 0x42 | (DD_MAP[src] << 4)];
      }
    }

    // 8-bit ALU: accept both `ADD A, x` and `ADD x`, `SUB x` and `SUB A, x`, etc.
    let srcRaw: string;
    if (ops.length === 2) {
      if (normReg(ops[0]) !== 'A') {
        throw new Error(`${mnemonic} の第1オペランドが不正です: ${ops[0]}`);
      }
      srcRaw = ops[1];
    } else if (ops.length === 1) {
      srcRaw = ops[0];
    } else {
      throw new Error(`${mnemonic} のオペランド数が不正です`);
    }

    const src = normReg(srcRaw);
    if (src in REG8_MAP) {
      return [0x80 | (aluOp << 3) | REG8_MAP[src]];
    }
    const idx = parseIndexedMem(srcRaw);
    if (idx) {
      return [idx.prefix, 0x80 | (aluOp << 3) | 6, evalDisp(idx.dispExpr)];
    }
    const half = parseIndexHalfReg(srcRaw);
    if (half) {
      return [half.prefix, 0x80 | (aluOp << 3) | half.code];
    }
    return [0xc6 | (aluOp << 3), evalByte(srcRaw)];
  }

  // ---- INC / DEC ----
  if (mnemonic === 'INC' || mnemonic === 'DEC') {
    if (ops.length !== 1) throw new Error(`${mnemonic} には1つのオペランドが必要です`);
    const isInc = mnemonic === 'INC';
    const raw = ops[0];
    const reg = normReg(raw);

    if (reg in DD_MAP) {
      return [(isInc ? 0x03 : 0x0b) | (DD_MAP[reg] << 4)];
    }
    if (reg === 'IX') return [0xdd, isInc ? 0x23 : 0x2b];
    if (reg === 'IY') return [0xfd, isInc ? 0x23 : 0x2b];
    if (reg in REG8_MAP) {
      return [(isInc ? 0x04 : 0x05) | (REG8_MAP[reg] << 3)];
    }
    const idx = parseIndexedMem(raw);
    if (idx) {
      return [idx.prefix, (isInc ? 0x04 : 0x05) | (6 << 3), evalDisp(idx.dispExpr)];
    }
    const half = parseIndexHalfReg(raw);
    if (half) {
      return [half.prefix, (isInc ? 0x04 : 0x05) | (half.code << 3)];
    }
    throw new Error(`${mnemonic} の対象が不正です: ${raw}`);
  }

  // ---- IM ----
  if (mnemonic === 'IM') {
    if (ops.length !== 1) throw new Error('IM には 0, 1, 2 のいずれかを指定してください');
    const mode = evalVal(ops[0]);
    if (mode === 0) return [0xed, 0x46];
    if (mode === 1) return [0xed, 0x56];
    if (mode === 2) return [0xed, 0x5e];
    throw new Error(`IM のモードが不正です (0〜2): ${mode}`);
  }

  // ---- Rotate / Shift (CB) ----
  if (mnemonic in ROT_OP_MAP) {
    if (ops.length !== 1) throw new Error(`${mnemonic} には1つのオペランドが必要です`);
    const rotOp = ROT_OP_MAP[mnemonic];
    const raw = ops[0];
    const reg = normReg(raw);
    if (reg in REG8_MAP) {
      return [0xcb, (rotOp << 3) | REG8_MAP[reg]];
    }
    const idx = parseIndexedMem(raw);
    if (idx) {
      return [idx.prefix, 0xcb, evalDisp(idx.dispExpr), (rotOp << 3) | 6];
    }
    throw new Error(`${mnemonic} の対象が不正です: ${raw}`);
  }

  // ---- BIT / RES / SET ----
  if (mnemonic === 'BIT' || mnemonic === 'RES' || mnemonic === 'SET') {
    if (ops.length !== 2) throw new Error(`${mnemonic} にはビット番号と対象が必要です`);
    const bit = evalVal(ops[0]);
    if (pass === 2 && (bit < 0 || bit > 7)) {
      throw new Error(`${mnemonic} のビット番号は 0〜7 です: ${bit}`);
    }
    const base = mnemonic === 'BIT' ? 0x40 : mnemonic === 'RES' ? 0x80 : 0xc0;
    const raw = ops[1];
    const reg = normReg(raw);
    if (reg in REG8_MAP) {
      return [0xcb, base | ((bit & 7) << 3) | REG8_MAP[reg]];
    }
    const idx = parseIndexedMem(raw);
    if (idx) {
      return [idx.prefix, 0xcb, evalDisp(idx.dispExpr), base | ((bit & 7) << 3) | 6];
    }
    throw new Error(`${mnemonic} の対象が不正です: ${raw}`);
  }

  // ---- JP ----
  if (mnemonic === 'JP') {
    if (ops.length === 1) {
      const reg = normReg(ops[0]);
      if (reg === '(HL)' || reg === 'HL') return [0xe9];
      if (reg === '(IX)' || reg === 'IX') return [0xdd, 0xe9];
      if (reg === '(IY)' || reg === 'IY') return [0xfd, 0xe9];
      const [lo, hi] = evalWord(ops[0]);
      return [0xc3, lo, hi];
    }
    if (ops.length === 2) {
      const cc = normReg(ops[0]);
      if (!(cc in COND_MAP)) {
        throw new Error(`JP の条件コードが不正です: ${ops[0]}`);
      }
      const [lo, hi] = evalWord(ops[1]);
      return [0xc2 | (COND_MAP[cc] << 3), lo, hi];
    }
    throw new Error('JP のオペランド数が不正です');
  }

  // ---- JR ----
  if (mnemonic === 'JR') {
    if (ops.length === 1) {
      return [0x18, evalRel8(ops[0])];
    }
    if (ops.length === 2) {
      const cc = normReg(ops[0]);
      if (cc === 'NZ') return [0x20, evalRel8(ops[1])];
      if (cc === 'Z') return [0x28, evalRel8(ops[1])];
      if (cc === 'NC') return [0x30, evalRel8(ops[1])];
      if (cc === 'C') return [0x38, evalRel8(ops[1])];
      throw new Error(`JR の条件コードは NZ, Z, NC, C のみです: ${ops[0]}`);
    }
    throw new Error('JR のオペランド数が不正です');
  }

  // ---- DJNZ ----
  if (mnemonic === 'DJNZ') {
    if (ops.length !== 1) throw new Error('DJNZ には飛び先アドレスが必要です');
    return [0x10, evalRel8(ops[0])];
  }

  // ---- CALL ----
  if (mnemonic === 'CALL') {
    if (ops.length === 1) {
      const [lo, hi] = evalWord(ops[0]);
      return [0xcd, lo, hi];
    }
    if (ops.length === 2) {
      const cc = normReg(ops[0]);
      if (!(cc in COND_MAP)) {
        throw new Error(`CALL の条件コードが不正です: ${ops[0]}`);
      }
      const [lo, hi] = evalWord(ops[1]);
      return [0xc4 | (COND_MAP[cc] << 3), lo, hi];
    }
    throw new Error('CALL のオペランド数が不正です');
  }

  // ---- RET (conditional) ----
  if (mnemonic === 'RET') {
    if (ops.length === 1) {
      const cc = normReg(ops[0]);
      if (!(cc in COND_MAP)) {
        throw new Error(`RET の条件コードが不正です: ${ops[0]}`);
      }
      return [0xc0 | (COND_MAP[cc] << 3)];
    }
    throw new Error('RET のオペランド数が不正です');
  }

  // ---- RST ----
  if (mnemonic === 'RST') {
    if (ops.length !== 1) throw new Error('RST にはベクタアドレス (00H〜38H) が必要です');
    const v = evalVal(ops[0]);
    if (pass === 2 && (v < 0 || v > 0x38 || (v & 7) !== 0)) {
      throw new Error(`RST のアドレスは 00H, 08H, 10H, 18H, 20H, 28H, 30H, 38H のみです: ${v}`);
    }
    return [0xc7 | (v & 0x38)];
  }

  // ---- IN ----
  if (mnemonic === 'IN') {
    if (ops.length === 1 && normReg(ops[0]) === '(C)') {
      return [0xed, 0x70];
    }
    if (ops.length === 2) {
      const dst = normReg(ops[0]);
      const src = normReg(ops[1]);
      if (src === '(C)') {
        if (dst === 'F') return [0xed, 0x70];
        if (dst in REG8_MAP && dst !== '(HL)') {
          return [0xed, 0x40 | (REG8_MAP[dst] << 3)];
        }
      }
      if (dst === 'A') {
        const inner = unwrapOuterParens(ops[1]);
        if (inner !== null) {
          return [0xdb, evalByte(inner)];
        }
      }
    }
    throw new Error(`IN 命令のオペランドが不正です: ${operandsRaw}`);
  }

  // ---- OUT ----
  if (mnemonic === 'OUT') {
    if (ops.length === 2) {
      const dst = normReg(ops[0]);
      const src = normReg(ops[1]);
      if (dst === '(C)') {
        if (src in REG8_MAP && src !== '(HL)') {
          return [0xed, 0x41 | (REG8_MAP[src] << 3)];
        }
        if (src === '0') {
          return [0xed, 0x71];
        }
      }
      if (src === 'A') {
        const inner = unwrapOuterParens(ops[0]);
        if (inner !== null) {
          return [0xd3, evalByte(inner)];
        }
      }
    }
    throw new Error(`OUT 命令のオペランドが不正です: ${operandsRaw}`);
  }

  throw new Error(`未対応または不明な命令です: ${mnemonic}`);
}

// ============================================================================
// Main Two-Pass Assembler Entry Point
// ============================================================================

export function assembleZ80(source: string): AssembleResult {
  const errors: AssembleError[] = [];
  const preprocessed = preprocessMacros(source, errors);
  const lines = parseSourceLines(preprocessed);
  const symbols = new Map<string, number>();
  let outputName: string | undefined;

  const isDataByteDir = (m: string): boolean =>
    m === 'DB' || m === '.DB' || m === 'DEFB' || m === 'DM' || m === 'DEFM' || m === 'BYTE' || m === '.BYTE' || m === 'FCB';
  const isDataWordDir = (m: string): boolean =>
    m === 'DW' || m === '.DW' || m === 'DEFW' || m === 'WORD' || m === '.WORD' || m === 'FDB';
  const isSpaceDir = (m: string): boolean =>
    m === 'DS' || m === '.DS' || m === 'DEFS' || m === 'RMEM' || m === 'BLOCK' || m === 'SPACE';

  // ---- Pass 1: Collect Labels & Constants, Evaluate Conditional Assembly, Verify Structure ----
  interface CondFrame {
    parentActive: boolean;
    condMet: boolean;
    branchActive: boolean;
    seenElse: boolean;
    lineNum: number;
    sourceLine: string;
  }

  let pc = DEFAULT_ORG;
  let orgExplicit = false;
  let firstAddr: number | null = null;
  let explicitExecAddr: number | null = null;
  let currentGlobalLabel = '';
  const condStack: CondFrame[] = [];
  const activeLines: ParsedLine[] = [];

  const isCondActive = (): boolean =>
    condStack.length === 0 || condStack[condStack.length - 1].branchActive;

  const isIfDir = (m: string): boolean => m === 'IF' || m === '.IF';
  const isIfDefDir = (m: string): boolean => m === 'IFDEF' || m === '.IFDEF';
  const isIfNDefDir = (m: string): boolean => m === 'IFNDEF' || m === '.IFNDEF';
  const isElseIfDir = (m: string): boolean =>
    m === 'ELSEIF' || m === '.ELSEIF' || m === 'ELSIF' || m === '.ELSIF';
  const isElseDir = (m: string): boolean => m === 'ELSE' || m === '.ELSE';
  const isEndIfDir = (m: string): boolean => m === 'ENDIF' || m === '.ENDIF';

  const evalCondExpr = (line: ParsedLine, directiveName: string): boolean => {
    const expr = line.operandsRaw.trim();
    if (!expr) {
      errors.push({
        line: line.lineNum,
        message: `${directiveName} に条件式が指定されていません`,
        sourceLine: line.sourceLine,
      });
      return false;
    }
    try {
      const res = evalExpression(expr, symbols, pc, currentGlobalLabel);
      if (res.unresolved) {
        errors.push({
          line: line.lineNum,
          message: `${directiveName} の条件式に未定義シンボルがあります: ${res.missingSymbol ?? expr}`,
          sourceLine: line.sourceLine,
        });
        return false;
      }
      return res.value !== 0;
    } catch (err) {
      errors.push({
        line: line.lineNum,
        message: err instanceof Error ? err.message : String(err),
        sourceLine: line.sourceLine,
      });
      return false;
    }
  };

  for (const line of lines) {
    const m = line.mnemonic;

    // Conditional assembly directives must be tracked even when inactive (for nesting depth)
    if (m && (isIfDir(m) || isIfDefDir(m) || isIfNDefDir(m))) {
      const parentActive = isCondActive();
      if (!parentActive) {
        condStack.push({
          parentActive: false,
          condMet: true,
          branchActive: false,
          seenElse: false,
          lineNum: line.lineNum,
          sourceLine: line.sourceLine,
        });
        continue;
      }

      let truthy = false;
      if (isIfDir(m)) {
        truthy = evalCondExpr(line, m);
      } else {
        const symRaw = line.operandsRaw.trim();
        if (!symRaw) {
          errors.push({
            line: line.lineNum,
            message: `${m} にシンボル名が指定されていません`,
            sourceLine: line.sourceLine,
          });
        } else {
          const symUpper = symRaw.toUpperCase();
          const scoped = resolveSymbolName(symUpper, currentGlobalLabel);
          const isDefined = symbols.has(scoped) || symbols.has(symUpper);
          truthy = isIfDefDir(m) ? isDefined : !isDefined;
        }
      }

      condStack.push({
        parentActive: true,
        condMet: truthy,
        branchActive: truthy,
        seenElse: false,
        lineNum: line.lineNum,
        sourceLine: line.sourceLine,
      });
      continue;
    }

    if (m && isElseIfDir(m)) {
      if (condStack.length === 0) {
        errors.push({
          line: line.lineNum,
          message: `対応する IF のない ${m} です`,
          sourceLine: line.sourceLine,
        });
        continue;
      }
      const top = condStack[condStack.length - 1];
      if (top.seenElse) {
        errors.push({
          line: line.lineNum,
          message: `ELSE の後に ${m} は記述できません`,
          sourceLine: line.sourceLine,
        });
        continue;
      }
      if (!top.parentActive || top.condMet) {
        top.branchActive = false;
      } else {
        const truthy = evalCondExpr(line, m);
        top.condMet = truthy;
        top.branchActive = truthy;
      }
      continue;
    }

    if (m && isElseDir(m)) {
      if (condStack.length === 0) {
        errors.push({
          line: line.lineNum,
          message: `対応する IF のない ${m} です`,
          sourceLine: line.sourceLine,
        });
        continue;
      }
      const top = condStack[condStack.length - 1];
      if (top.seenElse) {
        errors.push({
          line: line.lineNum,
          message: '同じ IF ブロック内に複数の ELSE があります',
          sourceLine: line.sourceLine,
        });
        continue;
      }
      top.seenElse = true;
      top.branchActive = top.parentActive && !top.condMet;
      if (top.branchActive) {
        top.condMet = true;
      }
      continue;
    }

    if (m && isEndIfDir(m)) {
      if (condStack.length === 0) {
        errors.push({
          line: line.lineNum,
          message: `対応する IF のない ${m} です`,
          sourceLine: line.sourceLine,
        });
        continue;
      }
      condStack.pop();
      continue;
    }

    // Skip all lines inside inactive conditional blocks
    if (!isCondActive()) {
      continue;
    }

    if (line.isEqu && line.equName && line.equExpr !== undefined) {
      const isLocalEqu = line.equName.startsWith('.') || line.equName.startsWith('@@');
      const scopedEquName =
        isLocalEqu && currentGlobalLabel ? `${currentGlobalLabel}${line.equName}` : line.equName;
      line.globalScope = currentGlobalLabel;
      try {
        const res = evalExpression(line.equExpr, symbols, pc, currentGlobalLabel);
        if (res.unresolved) {
          errors.push({
            line: line.lineNum,
            message: `EQU の式に未定義シンボルがあります: ${res.missingSymbol ?? line.equExpr}`,
            sourceLine: line.sourceLine,
          });
        } else {
          symbols.set(scopedEquName, res.value);
        }
      } catch (err) {
        errors.push({
          line: line.lineNum,
          message: err instanceof Error ? err.message : String(err),
          sourceLine: line.sourceLine,
        });
      }
      continue;
    }

    if (line.label) {
      const isLocal = Boolean(line.isLocalLabel);
      let scopedLabel: string;
      if (!isLocal) {
        currentGlobalLabel = line.label;
        scopedLabel = line.label;
      } else {
        scopedLabel = currentGlobalLabel ? `${currentGlobalLabel}${line.label}` : line.label;
      }
      if (symbols.has(scopedLabel)) {
        errors.push({
          line: line.lineNum,
          message: `ラベルが重複しています: ${scopedLabel}`,
          sourceLine: line.sourceLine,
        });
      } else {
        symbols.set(scopedLabel, pc);
      }
    }

    line.globalScope = currentGlobalLabel;
    activeLines.push(line);

    if (!m) continue;

    if (m === 'ORG' || m === '.ORG') {
      try {
        const res = evalExpression(line.operandsRaw, symbols, pc, line.globalScope);
        if (res.unresolved) {
          errors.push({
            line: line.lineNum,
            message: `ORG のアドレスが解決できません: ${line.operandsRaw}`,
            sourceLine: line.sourceLine,
          });
        } else {
          pc = res.value & 0xffff;
          if (!orgExplicit) {
            orgExplicit = true;
            if (firstAddr === null) firstAddr = pc;
          }
        }
      } catch (err) {
        errors.push({
          line: line.lineNum,
          message: err instanceof Error ? err.message : String(err),
          sourceLine: line.sourceLine,
        });
      }
      continue;
    }

    if (m === 'END' || m === '.END') {
      break;
    }

    if (m === 'FNAME' || m === 'OUTPUT') {
      const cleaned = line.operandsRaw.trim().replace(/^["']|["']$/g, '').trim();
      if (cleaned) outputName = cleaned;
      continue;
    }

    if (m === 'CPU' || m === 'INCLUDE') {
      continue;
    }

    if (m === 'ALIGN' || m === '.ALIGN') {
      try {
        const res = evalExpression(line.operandsRaw, symbols, pc, line.globalScope);
        const align = Math.max(1, res.value);
        const rem = pc % align;
        if (rem !== 0) pc = (pc + (align - rem)) & 0xffff;
      } catch (err) {
        errors.push({
          line: line.lineNum,
          message: err instanceof Error ? err.message : String(err),
          sourceLine: line.sourceLine,
        });
      }
      continue;
    }

    if (firstAddr === null) firstAddr = pc;

    if (isDataByteDir(m) || m === 'DC') {
      const items = splitOperands(line.operandsRaw);
      for (const item of items) {
        if (isStringLiteral(item)) {
          pc = (pc + decodeStringLiteral(item).length) & 0xffff;
        } else {
          pc = (pc + 1) & 0xffff;
        }
      }
      continue;
    }

    if (isDataWordDir(m)) {
      const items = splitOperands(line.operandsRaw);
      pc = (pc + items.length * 2) & 0xffff;
      continue;
    }

    if (isSpaceDir(m)) {
      const items = splitOperands(line.operandsRaw);
      if (items.length < 1) {
        errors.push({
          line: line.lineNum,
          message: `${m} には確保するバイト数が必要です`,
          sourceLine: line.sourceLine,
        });
        continue;
      }
      try {
        const res = evalExpression(items[0], symbols, pc, line.globalScope);
        if (res.unresolved) {
          errors.push({
            line: line.lineNum,
            message: `${m} のサイズが解決できません: ${items[0]}`,
            sourceLine: line.sourceLine,
          });
        } else if (res.value < 0 || res.value > 65536) {
          errors.push({
            line: line.lineNum,
            message: `${m} のサイズが範囲外です: ${res.value}`,
            sourceLine: line.sourceLine,
          });
        } else {
          pc = (pc + res.value) & 0xffff;
        }
      } catch (err) {
        errors.push({
          line: line.lineNum,
          message: err instanceof Error ? err.message : String(err),
          sourceLine: line.sourceLine,
        });
      }
      continue;
    }

    try {
      const encoded = encodeInstruction(m, line.operandsRaw, pc, 1, symbols, line.globalScope);
      pc = (pc + encoded.length) & 0xffff;
    } catch (err) {
      errors.push({
        line: line.lineNum,
        message: err instanceof Error ? err.message : String(err),
        sourceLine: line.sourceLine,
      });
    }
  }

  for (const unclosed of condStack) {
    errors.push({
      line: unclosed.lineNum,
      message: 'IF が ENDIF で閉じられていません',
      sourceLine: unclosed.sourceLine,
    });
  }

  if (errors.length > 0) {
    return {
      ok: false,
      startAddr: firstAddr ?? DEFAULT_ORG,
      endAddr: firstAddr ?? DEFAULT_ORG,
      execAddr: firstAddr ?? DEFAULT_ORG,
      bytes: new Uint8Array(0),
      rawBytes: new Uint8Array(0),
      hasMsxBsaveHeader: false,
      segments: [],
      symbols,
      errors,
      outputName,
    };
  }

  // ---- Pass 2: Emit Machine Code ----
  pc = DEFAULT_ORG;
  const segments: Array<{ addr: number; data: number[] }> = [];
  let activeSeg: { addr: number; data: number[] } | null = null;
  const rawOut: number[] = [];
  let firstOrgBeforeEmit = false;
  let firstOrgVal = DEFAULT_ORG;

  const emitBytes = (bytes: number[]): void => {
    if (bytes.length === 0) return;
    if (!activeSeg || activeSeg.addr + activeSeg.data.length !== pc) {
      activeSeg = { addr: pc, data: [] };
      segments.push(activeSeg);
    }
    for (const b of bytes) {
      const byte = b & 0xff;
      activeSeg.data.push(byte);
      rawOut.push(byte);
    }
    pc = (pc + bytes.length) & 0xffff;
  };

  for (const line of activeLines) {
    if (line.isEqu) continue;
    const m = line.mnemonic;
    if (!m) continue;

    if (m === 'ORG' || m === '.ORG') {
      const res = evalExpression(line.operandsRaw, symbols, pc, line.globalScope);
      pc = res.value & 0xffff;
      if (rawOut.length === 0 && !firstOrgBeforeEmit) {
        firstOrgBeforeEmit = true;
        firstOrgVal = pc;
      }
      activeSeg = null;
      continue;
    }

    if (m === 'END' || m === '.END') {
      if (line.operandsRaw.trim()) {
        try {
          const res = evalExpression(line.operandsRaw, symbols, pc, line.globalScope);
          if (res.unresolved) {
            errors.push({
              line: line.lineNum,
              message: `END の実行アドレスが未定義です: ${line.operandsRaw}`,
              sourceLine: line.sourceLine,
            });
          } else {
            explicitExecAddr = res.value & 0xffff;
          }
        } catch (err) {
          errors.push({
            line: line.lineNum,
            message: err instanceof Error ? err.message : String(err),
            sourceLine: line.sourceLine,
          });
        }
      }
      break;
    }

    if (m === 'FNAME' || m === 'OUTPUT' || m === 'CPU' || m === 'INCLUDE') {
      continue;
    }

    if (m === 'ALIGN' || m === '.ALIGN') {
      const res = evalExpression(line.operandsRaw, symbols, pc, line.globalScope);
      const align = Math.max(1, res.value);
      const rem = pc % align;
      if (rem !== 0) {
        emitBytes(new Array<number>(align - rem).fill(0));
      }
      continue;
    }

    if (isDataByteDir(m) || m === 'DC') {
      const items = splitOperands(line.operandsRaw);
      const out: number[] = [];
      for (const item of items) {
        if (isStringLiteral(item)) {
          const strBytes = decodeStringLiteral(item);
          if (m === 'DC' && strBytes.length > 0) {
            strBytes[strBytes.length - 1] |= 0x80;
          }
          out.push(...strBytes);
        } else {
          try {
            const res = evalExpression(item, symbols, pc + out.length, line.globalScope);
            if (res.unresolved) {
              errors.push({
                line: line.lineNum,
                message: `未定義のシンボルです: ${res.missingSymbol ?? item}`,
                sourceLine: line.sourceLine,
              });
            } else {
              out.push(res.value & 0xff);
            }
          } catch (err) {
            errors.push({
              line: line.lineNum,
              message: err instanceof Error ? err.message : String(err),
              sourceLine: line.sourceLine,
            });
          }
        }
      }
      emitBytes(out);
      continue;
    }

    if (isDataWordDir(m)) {
      const items = splitOperands(line.operandsRaw);
      const out: number[] = [];
      for (const item of items) {
        try {
          const res = evalExpression(item, symbols, pc + out.length, line.globalScope);
          if (res.unresolved) {
            errors.push({
              line: line.lineNum,
              message: `未定義のシンボルです: ${res.missingSymbol ?? item}`,
              sourceLine: line.sourceLine,
            });
          } else {
            const w = res.value & 0xffff;
            out.push(w & 0xff, (w >> 8) & 0xff);
          }
        } catch (err) {
          errors.push({
            line: line.lineNum,
            message: err instanceof Error ? err.message : String(err),
            sourceLine: line.sourceLine,
          });
        }
      }
      emitBytes(out);
      continue;
    }

    if (isSpaceDir(m)) {
      const items = splitOperands(line.operandsRaw);
      const count = evalExpression(items[0], symbols, pc, line.globalScope).value;
      let fill = 0;
      if (items.length >= 2) {
        try {
          const fres = evalExpression(items[1], symbols, pc, line.globalScope);
          if (fres.unresolved) {
            errors.push({
              line: line.lineNum,
              message: `未定義のシンボルです: ${fres.missingSymbol ?? items[1]}`,
              sourceLine: line.sourceLine,
            });
          } else {
            fill = fres.value & 0xff;
          }
        } catch (err) {
          errors.push({
            line: line.lineNum,
            message: err instanceof Error ? err.message : String(err),
            sourceLine: line.sourceLine,
          });
        }
      }
      emitBytes(new Array<number>(Math.max(0, count)).fill(fill));
      continue;
    }

    try {
      const encoded = encodeInstruction(m, line.operandsRaw, pc, 2, symbols, line.globalScope);
      emitBytes(encoded);
    } catch (err) {
      errors.push({
        line: line.lineNum,
        message: err instanceof Error ? err.message : String(err),
        sourceLine: line.sourceLine,
      });
    }
  }

  if (errors.length > 0) {
    return {
      ok: false,
      startAddr: firstAddr ?? DEFAULT_ORG,
      endAddr: firstAddr ?? DEFAULT_ORG,
      execAddr: explicitExecAddr ?? firstAddr ?? DEFAULT_ORG,
      bytes: new Uint8Array(0),
      rawBytes: new Uint8Array(0),
      hasMsxBsaveHeader: false,
      segments: [],
      symbols,
      errors,
      outputName,
    };
  }

  const rawBytes = new Uint8Array(rawOut);

  const finalSegments: AssembleSegment[] = segments.map((s) => ({
    addr: s.addr,
    bytes: new Uint8Array(s.data),
  }));

  if (finalSegments.length === 0) {
    const start = firstAddr ?? DEFAULT_ORG;
    return {
      ok: true,
      startAddr: start,
      endAddr: start,
      execAddr: explicitExecAddr ?? start,
      bytes: new Uint8Array(0),
      rawBytes,
      hasMsxBsaveHeader: false,
      segments: [],
      symbols,
      errors: [],
      outputName,
    };
  }

  // Detect self-contained MSX BSAVE binary emitted directly in ASM (e.g. DB $FE,$00,$00,$9F,$FA,$00,$00)
  // before any ORG (or at ORG 0). Preserve rawBytes verbatim so we never wrap around 0xC000->0x0000
  // or prepend a duplicate 7-byte BSAVE header.
  if (rawBytes.length >= 8 && rawBytes[0] === 0xfe && (!firstOrgBeforeEmit || firstOrgVal === 0)) {
    const hdrStart = rawBytes[1] | (rawBytes[2] << 8);
    const hdrEnd = rawBytes[3] | (rawBytes[4] << 8);
    const hdrExec = rawBytes[5] | (rawBytes[6] << 8);
    const available = rawBytes.length - 7;
    const isWrapped64k = hdrStart === 0x0000 && hdrEnd === 0x0000 && available >= 0x1000;
    const expected = isWrapped64k
      ? available
      : hdrEnd >= hdrStart
        ? hdrEnd - hdrStart + 1
        : -1;
    const isPlausibleBsave =
      expected > 0 &&
      (Math.abs(available - expected) <= 16 ||
        (hdrStart === 0x0000 && (hdrEnd >= 0x1000 || isWrapped64k) && available >= 0x1000));

    if (isPlausibleBsave) {
      const payloadLen = Math.min(available, expected);
      const payloadBytes = rawBytes.slice(7, 7 + payloadLen);
      const hdrSegments: AssembleSegment[] =
        hdrStart >= 0x4000 ? [{ addr: hdrStart, bytes: payloadBytes }] : [];
      return {
        ok: true,
        startAddr: hdrStart,
        endAddr: hdrEnd,
        execAddr: hdrExec,
        bytes: payloadBytes,
        rawBytes,
        hasMsxBsaveHeader: true,
        segments: hdrSegments,
        symbols,
        errors: [],
        outputName,
      };
    }
  }

  let minAddr = finalSegments[0].addr;
  let maxEnd = finalSegments[0].addr + finalSegments[0].bytes.length - 1;
  for (const seg of finalSegments) {
    if (seg.addr < minAddr) minAddr = seg.addr;
    const segEnd = seg.addr + seg.bytes.length - 1;
    if (segEnd > maxEnd) maxEnd = segEnd;
  }

  const totalLen = Math.max(0, maxEnd - minAddr + 1);
  const flatBytes = new Uint8Array(totalLen);
  for (const seg of finalSegments) {
    flatBytes.set(seg.bytes, seg.addr - minAddr);
  }

  const execAddr = explicitExecAddr ?? finalSegments[0].addr;

  return {
    ok: true,
    startAddr: minAddr & 0xffff,
    endAddr: maxEnd & 0xffff,
    execAddr: execAddr & 0xffff,
    bytes: flatBytes,
    rawBytes,
    hasMsxBsaveHeader: false,
    segments: finalSegments,
    symbols,
    errors: [],
    outputName,
  };
}
