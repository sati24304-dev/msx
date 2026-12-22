import { joinWrappedBasicLines } from './renum';
import type { AutoFixEntry, AutoFixResult } from './types';

// Common MSX BASIC statement typos -> canonical keyword
const KEYWORD_TYPOS: Record<string, string> = {
  PRNT: 'PRINT',
  PIRNT: 'PRINT',
  PRITN: 'PRINT',
  PRIN: 'PRINT',
  PINT: 'PRINT',
  PRNIT: 'PRINT',
  PRING: 'PRINT',
  PRONT: 'PRINT',
  GTO: 'GOTO',
  GOOT: 'GOTO',
  GTOO: 'GOTO',
  GOT: 'GOTO',
  GOSB: 'GOSUB',
  GOSBU: 'GOSUB',
  GOSU: 'GOSUB',
  GSUB: 'GOSUB',
  RETRUN: 'RETURN',
  REUTRN: 'RETURN',
  RETUN: 'RETURN',
  RETUR: 'RETURN',
  RETERN: 'RETURN',
  SCREN: 'SCREEN',
  SCREEM: 'SCREEN',
  SCEREN: 'SCREEN',
  SCREE: 'SCREEN',
  SCREAN: 'SCREEN',
  COLRO: 'COLOR',
  CLOR: 'COLOR',
  COLOUR: 'COLOR',
  COLR: 'COLOR',
  LOCAT: 'LOCATE',
  LOACTE: 'LOCATE',
  LOCTE: 'LOCATE',
  LCOATE: 'LOCATE',
  CIRCEL: 'CIRCLE',
  CIRLCE: 'CIRCLE',
  CRICLE: 'CIRCLE',
  CIRCL: 'CIRCLE',
  PANIT: 'PAINT',
  PIANT: 'PAINT',
  PAITN: 'PAINT',
  INPT: 'INPUT',
  INUPT: 'INPUT',
  INPU: 'INPUT',
  IMPUT: 'INPUT',
  BEPE: 'BEEP',
  BEEEP: 'BEEP',
  PALY: 'PLAY',
  PLYA: 'PLAY',
  PLY: 'PLAY',
  THNE: 'THEN',
  TEHN: 'THEN',
  THEM: 'THEN',
  THN: 'THEN',
  ELES: 'ELSE',
  ESLE: 'ELSE',
  ELS: 'ELSE',
  NXET: 'NEXT',
  NXT: 'NEXT',
  NECT: 'NEXT',
  FRO: 'FOR',
  FORR: 'FOR',
  PSEST: 'PSET',
  PSTE: 'PSET',
  PRSET: 'PRESET',
  LIEN: 'LINE',
  LNIE: 'LINE',
  DAW: 'DRAW',
  DRWA: 'DRAW',
  CSL: 'CLS',
  CLSS: 'CLS',
  ENDD: 'END',
  DIMM: 'DIM',
  RAED: 'READ',
  REDA: 'READ',
  DAAT: 'DATA',
  DTAA: 'DATA',
  RESOTRE: 'RESTORE',
  RESTOR: 'RESTORE',
  DEFNIT: 'DEFINT',
  SWPA: 'SWAP',
  SAWP: 'SWAP',
  CLERA: 'CLEAR',
  CLAER: 'CLEAR',
  RESUEM: 'RESUME',
  RESUM: 'RESUME',
  PALTTE: 'PALETTE',
  PALETE: 'PALETTE',
  PALETT: 'PALETTE',
  SPITE: 'SPRITE',
  SPTIRE: 'SPRITE',
  SPIRTE: 'SPRITE',
  PUTSPIRTE: 'PUT SPRITE',
  PUTSPTIRE: 'PUT SPRITE',
  SOUDN: 'SOUND',
  SOUN: 'SOUND',
  WIDHT: 'WIDTH',
  WDITH: 'WIDTH',
  VPOEK: 'VPOKE',
  VPKE: 'VPOKE',
  POEK: 'POKE',
  INTERVL: 'INTERVAL',
  INTRVAL: 'INTERVAL',
  ERAES: 'ERASE',
  OPNE: 'OPEN',
  CLSOE: 'CLOSE',
  COYP: 'COPY',
  CPY: 'COPY',
  CAL: 'CALL',
  CALLS: 'CALL',
  STPO: 'STOP',
  SOTP: 'STOP',
};

const KNOWN_STMT_START = new Set([
  'PRINT', 'CLS', 'LOCATE', 'COLOR', 'SCREEN', 'INPUT', 'LET', 'REM', 'IF',
  'FOR', 'NEXT', 'GOTO', 'GOSUB', 'RETURN', 'END', 'STOP', 'PSET', 'PRESET',
  'LINE', 'CIRCLE', 'PAINT', 'DRAW', 'COPY', 'BEEP', 'PLAY', 'SOUND', 'DIM',
  'READ', 'DATA', 'RESTORE', 'ON', 'WIDTH', 'VPOKE', 'POKE', 'OUT', 'WAIT',
  'DEFINT', 'DEFSNG', 'DEFDBL', 'DEFSTR', 'DEFUSR', 'DEF', 'SPRITE', 'PUT',
  'SET', 'PALETTE', 'SWAP', 'ERASE', 'CLEAR', 'OPTION', 'KEY', 'STRIG',
  'INTERVAL', 'RESUME', 'ERROR', 'CALL', 'OPEN', 'CLOSE', 'BLOAD', 'BSAVE',
  'FILES', 'KILL', 'NAME', 'LOAD', 'SAVE', 'MERGE', 'CHAIN', 'RUN', 'KANJI', 'ANK',
  'PCMPLAY', 'PCMREC', 'MID$', 'TIME', 'VDP', 'BASE', 'GET', 'GETTIME', 'GETDATE',
  'MAX', 'MAXFILES',
]);

/**
 * Converts full-width Japanese ASCII equivalents outside string literals and comments to half-width.
 */
function normalizeFullWidthOutsideStrings(body: string): { text: string; changed: boolean } {
  let out = '';
  let inStr = false;
  let changed = false;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    const code = ch.charCodeAt(0);

    if (ch === '"') {
      inStr = !inStr;
      out += ch;
      continue;
    }
    if (!inStr && (ch === '”' || ch === '“')) {
      inStr = !inStr;
      out += '"';
      changed = true;
      continue;
    }
    if (inStr) {
      out += ch;
      continue;
    }
    // Inline comment: keep comment text as-is
    if (ch === "'") {
      out += body.slice(i);
      break;
    }
    if (ch === '’') {
      out += "'" + body.slice(i + 1);
      changed = true;
      break;
    }
    // REM comment: keep rest of line as-is
    if (
      (ch === 'R' || ch === 'r') &&
      /^REM(?![A-Za-z0-9$])/i.test(body.slice(i)) &&
      (i === 0 || !/[A-Za-z0-9$]/.test(body[i - 1]))
    ) {
      out += body.slice(i);
      break;
    }

    if (ch === '\u3000') {
      out += ' ';
      changed = true;
      continue;
    }
    // Full-width ASCII variants U+FF01..U+FF5E -> U+0021..U+007E
    if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCharCode(code - 0xfee0);
      changed = true;
      continue;
    }
    out += ch;
  }

  return { text: out, changed };
}

/**
 * Splits a BASIC line into code segments (outside strings and comments) and raw segments
 * so transformations never corrupt string literals or REM/' comments.
 */
interface CodePiece {
  isCode: boolean;
  text: string;
}

function splitCodeAndLiterals(body: string): CodePiece[] {
  const pieces: CodePiece[] = [];
  let buf = '';
  let i = 0;
  let atStmtStart = true;

  const flushCode = (): void => {
    if (buf.length > 0) {
      pieces.push({ isCode: true, text: buf });
      buf = '';
    }
  };

  while (i < body.length) {
    if (atStmtStart) {
      while (i < body.length && (body[i] === ' ' || body[i] === '\t')) {
        buf += body[i++];
      }
      if (i >= body.length) break;
      const rest = body.slice(i);
      if (
        /^DATA/i.test(rest) &&
        !/^DATA[A-Za-z0-9$%!#]*\s*(?:[\[(][^\]\)]*[\])]\s*)?=/i.test(rest)
      ) {
        flushCode();
        let j = i + 4;
        let inQ = false;
        while (j < body.length) {
          const c = body[j];
          if (c === '"') {
            inQ = !inQ;
          } else if (!inQ && c === ':') {
            break;
          }
          j++;
        }
        pieces.push({ isCode: false, text: body.slice(i, j) });
        i = j;
        atStmtStart = false;
        continue;
      }
      atStmtStart = false;
    }

    const ch = body[i];
    if (ch === '"') {
      flushCode();
      let j = i + 1;
      while (j < body.length && body[j] !== '"') j++;
      if (j < body.length) j++;
      pieces.push({ isCode: false, text: body.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === "'") {
      flushCode();
      pieces.push({ isCode: false, text: body.slice(i) });
      break;
    }
    if (
      (ch === 'R' || ch === 'r') &&
      /^REM(?![A-Za-z0-9$])/i.test(body.slice(i)) &&
      (i === 0 || !/[A-Za-z0-9$]/.test(body[i - 1]))
    ) {
      flushCode();
      pieces.push({ isCode: false, text: body.slice(i) });
      break;
    }
    if (ch === ':') {
      buf += ch;
      i++;
      atStmtStart = true;
      continue;
    }
    buf += ch;
    i++;
  }
  flushCode();
  return pieces;
}

function transformCodeOnly(body: string, fn: (code: string) => string): string {
  const pieces = splitCodeAndLiterals(body);
  return pieces.map((p) => (p.isCode ? fn(p.text) : p.text)).join('');
}

/**
 * Fixes unclosed double quotes in a BASIC line (outside REM/' comments).
 */
function fixUnclosedQuote(body: string): { text: string; fixed: boolean } {
  let inStr = false;
  let commentPos = -1;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"') {
      inStr = !inStr;
    } else if (!inStr) {
      if (ch === "'") {
        commentPos = i;
        break;
      }
      if (
        (ch === 'R' || ch === 'r') &&
        /^REM(?![A-Za-z0-9$])/i.test(body.slice(i)) &&
        (i === 0 || !/[A-Za-z0-9$]/.test(body[i - 1]))
      ) {
        commentPos = i;
        break;
      }
    }
  }
  if (!inStr) return { text: body, fixed: false };
  if (commentPos >= 0) {
    return {
      text: body.slice(0, commentPos).trimEnd() + '" ' + body.slice(commentPos),
      fixed: true,
    };
  }
  return { text: body + '"', fixed: true };
}

/**
 * Balances mismatched parentheses outside strings and comments.
 */
function fixMismatchedParens(body: string): { text: string; reason: string | null } {
  const pieces = splitCodeAndLiterals(body);
  let depth = 0;
  let totalAddedClose = 0;
  let removedExtraClose = false;

  const cleaned = pieces.map((p) => {
    if (!p.isCode) return p;
    let out = '';
    for (let i = 0; i < p.text.length; i++) {
      const ch = p.text[i];
      if (ch === '(') {
        depth++;
        out += ch;
      } else if (ch === ')') {
        if (depth > 0) {
          depth--;
          out += ch;
        } else {
          removedExtraClose = true;
        }
      } else if (ch === ':' && depth > 0) {
        // Close unclosed parens at statement boundary rather than corrupting later statements
        out += ')'.repeat(depth) + ch;
        totalAddedClose += depth;
        depth = 0;
      } else {
        out += ch;
      }
    }
    return { isCode: true, text: out };
  });

  if (depth > 0) {
    // Append remaining missing closing parens at the end of the last code piece
    for (let i = cleaned.length - 1; i >= 0; i--) {
      if (cleaned[i].isCode) {
        cleaned[i].text = cleaned[i].text.trimEnd() + ')'.repeat(depth);
        totalAddedClose += depth;
        break;
      }
    }
  }

  const text = cleaned.map((p) => p.text).join('');
  if (totalAddedClose > 0 && removedExtraClose) {
    return { text, reason: '括弧 ( ) の不一致を自動補正' };
  }
  if (totalAddedClose > 0) {
    return { text, reason: `閉じ括弧「${')'.repeat(totalAddedClose)}」を補完` };
  }
  if (removedExtraClose) {
    return { text, reason: '余分な閉じ括弧「)」を除去' };
  }
  return { text: body, reason: null };
}

/**
 * Fixes common statement-level typos and space-separated keywords (GO TO, GO SUB, PUT SPIRTE).
 */
function fixKeywordTypos(body: string): { text: string; reasons: string[] } {
  const reasons: string[] = [];

  const text = transformCodeOnly(body, (code) => {
    let out = code;

    // Fix "GO TO" -> "GOTO", "GO SUB" -> "GOSUB"
    out = out.replace(/\bGO\s+TO\b/gi, (m) => {
      reasons.push(`記述修正: ${m} → GOTO`);
      return 'GOTO';
    });
    out = out.replace(/\bGO\s+SUB\b/gi, (m) => {
      reasons.push(`記述修正: ${m} → GOSUB`);
      return 'GOSUB';
    });

    // Fix typo keywords at start of statement or after :, THEN, ELSE
    out = out.replace(
      /(^|[:\s]|THEN\s*|ELSE\s*)([A-Za-z]{3,12})(?=\s|$|[(":0-9])/gi,
      (full, prefix: string, word: string, offset: number, str: string) => {
        const upper = word.toUpperCase();
        // Don't touch if followed by '=' (likely a variable assignment or space-omitted FOR R=...)
        const after = str.slice(offset + full.length).trimStart();
        if (after.startsWith('=')) return full;
        // Preserve space-omitted DIM M(...) (e.g. DIMM(Z))
        if (upper === 'DIMM' && after.startsWith('(')) return full;
        const replacement = KEYWORD_TYPOS[upper];
        if (replacement && replacement !== upper) {
          reasons.push(`スペル修正: ${word} → ${replacement}`);
          return `${prefix}${replacement}`;
        }
        return full;
      }
    );

    return out;
  });

  return { text, reasons };
}

/**
 * Fixes C/JS/Python-style operators (==, !=, &&, ||) to MSX BASIC equivalents.
 */
function fixModernOperators(body: string): { text: string; reasons: string[] } {
  const reasons: string[] = [];
  const text = transformCodeOnly(body, (code) => {
    let out = code;
    if (/==/.test(out)) {
      out = out.replace(/==/g, '=');
      reasons.push('演算子修正: == → =');
    }
    let replacedNeq = false;
    out = out.replace(/!=/g, (match, offset: number, full: string) => {
      if (offset > 0 && /[A-Za-z0-9]/.test(full[offset - 1])) {
        return match;
      }
      replacedNeq = true;
      return '<>';
    });
    if (replacedNeq) {
      reasons.push('演算子修正: != → <>');
    }
    if (/&&/.test(out)) {
      out = out.replace(/&&/g, ' AND ');
      reasons.push('演算子修正: && → AND');
    }
    if (/\|\|/.test(out)) {
      out = out.replace(/\|\|/g, ' OR ');
      reasons.push('演算子修正: || → OR');
    }
    return out;
  });
  return { text, reasons };
}

/**
 * Fixes IF statements missing THEN (e.g., "IF A = 1 PRINT 1" or "IF X > 5 100").
 */
function fixMissingThen(body: string): { text: string; fixed: boolean } {
  const trimmed = body.trim();
  if (!/^IF\b/i.test(trimmed)) return { text: body, fixed: false };

  // Check if THEN or GOTO already exists at top level outside strings (including space-omitted IF A=1THEN100 / IF A=1GOTO100)
  let hasThenOrGoto = false;
  const pieces = splitCodeAndLiterals(trimmed);
  for (const p of pieces) {
    if (p.isCode && /(?:THEN|GOTO)/i.test(p.text)) {
      hasThenOrGoto = true;
      break;
    }
  }
  if (hasThenOrGoto) return { text: body, fixed: false };

  // Try to find where the condition ends and a statement or target line number starts
  const afterIf = trimmed.slice(2).trim();

  // Case 1: IF <cond> <KNOWN_STMT> ...
  const stmtNames = Array.from(KNOWN_STMT_START).join('|');
  const stmtRe = new RegExp(`^(.+?)\\s+((?:${stmtNames})\\b.*)$`, 'i');
  const mStmt = afterIf.match(stmtRe);
  if (mStmt && mStmt[1].trim().length > 0) {
    return {
      text: `IF ${mStmt[1].trim()} THEN ${mStmt[2].trim()}`,
      fixed: true,
    };
  }

  // Case 2: IF <cond> <lineNumber> (e.g. IF A = 1 100)
  const mLine = afterIf.match(/^(.+?[=<>]\s*(?:"[^"]*"|[A-Za-z0-9$.()+\-*/]+))\s+(\d+)$/);
  if (mLine) {
    return {
      text: `IF ${mLine[1].trim()} THEN ${mLine[2]}`,
      fixed: true,
    };
  }

  return { text: body, fixed: false };
}

/**
 * Fixes common malformed graphics / FOR / colon syntax patterns.
 */
function fixCommonSyntaxPatterns(body: string): { text: string; reasons: string[] } {
  const reasons: string[] = [];

  const text = transformCodeOnly(body, (code) => {
    let out = code;

    // Duplicate colons "::" -> ":"
    if (/:\s*:/.test(out)) {
      out = out.replace(/:\s*:/g, ':');
      reasons.push('重複したコロン「::」を整理');
    }

    // LINE (x1,y1),(x2,y2) -> LINE (x1,y1)-(x2,y2)
    out = out.replace(
      /\b(LINE|COPY)\s*(\([^)]*\))\s*,\s*(\([^)]*\))/gi,
      (_m, kw: string, p1: string, p2: string) => {
        reasons.push(`${kw.toUpperCase()} の座標区切りを「,」→「-」に修正`);
        return `${kw} ${p1}-${p2}`;
      }
    );

    // PSET x, y [, c] (missing parens) -> PSET (x, y) [, c]
    out = out.replace(
      /\b(PSET|PRESET)\s+([^(S\s][^,:]*?)\s*,\s*([^,:]+?)(\s*,[^:]*)?(?=$|:)/gi,
      (_m, kw: string, x: string, y: string, rest: string | undefined) => {
        if (/^STEP\b/i.test(x.trim())) return _m;
        reasons.push(`${kw.toUpperCase()} の座標に括弧 (X, Y) を補完`);
        return `${kw} (${x.trim()}, ${y.trim()})${rest ?? ''}`;
      }
    );

    // CIRCLE (x, y) r -> CIRCLE (x, y), r
    out = out.replace(
      /\bCIRCLE\s*(\([^)]*\))\s+(?!,)([A-Za-z0-9.(&-])/gi,
      (_m, center: string, nextCh: string) => {
        reasons.push('CIRCLE の中心座標の後ろに「,」を補完');
        return `CIRCLE ${center}, ${nextCh}`;
      }
    );

    // FOR I = 1, 10 -> FOR I = 1 TO 10
    out = out.replace(
      /\bFOR\s+([A-Za-z][A-Za-z0-9]*)\s*=\s*([^,:]+?)\s*,\s*([^,:]+)/gi,
      (_m, v: string, start: string, end: string) => {
        if (/\bTO\b/i.test(start)) return _m;
        const openCount = (start.match(/\(/g) ?? []).length;
        const closeCount = (start.match(/\)/g) ?? []).length;
        if (openCount > closeCount) return _m;
        reasons.push('FOR文の区切りを「,」→「TO」に修正');
        return `FOR ${v} = ${start.trim()} TO ${end.trim()}`;
      }
    );

    return out;
  });

  // Strip stray trailing colon at end of line (keep standalone ":" lines like `1060 :` intact)
  const trimmedEnd = text.trimEnd();
  if (
    trimmedEnd.length > 1 &&
    trimmedEnd.endsWith(':') &&
    !/REM\b/i.test(trimmedEnd) &&
    !trimmedEnd.includes("'")
  ) {
    reasons.push('行末の不要な「:」を除去');
    return { text: trimmedEnd.slice(0, -1).trimEnd(), reasons };
  }

  return { text, reasons };
}

/**
 * Predicts and repairs undefined GOTO / GOSUB / THEN <lineNum> targets to the nearest valid line.
 */
function fixUndefinedJumpTargets(
  lines: Array<{ lineNum: number; body: string }>,
  fixes: AutoFixEntry[]
): void {
  if (lines.length === 0) return;
  if (lines.some((l) => /(?:^|[:\s]|THEN\s*|ELSE\s*|CHAIN\s*)MERGE(?:\s|["(A-Za-z])/i.test(l.body))) return;
  const validNums = new Set(lines.map((l) => l.lineNum));
  const sortedNums = lines.map((l) => l.lineNum).sort((a, b) => a - b);

  const findNearestLine = (target: number): number => {
    // Prefer the first line >= target; if past the end, use the last line
    for (const n of sortedNums) {
      if (n >= target) return n;
    }
    return sortedNums[sortedNums.length - 1];
  };

  for (const entry of lines) {
    const origBody = entry.body;
    const changedTargets: string[] = [];

    const newBody = transformCodeOnly(origBody, (code) => {
      let out = code.replace(
        /\b(GOTO|GOSUB)(\s+)(\d+(?:\s*,\s*\d+)*)/gi,
        (full, kw: string, sp: string, list: string, offset: number, str: string) => {
          // Do not rewrite 0 in ON ERROR GOTO 0, ON STRIG/KEY/SPRITE/STOP/INTERVAL GOSUB 0,...,
          // or computed ON expr GOTO/GOSUB ..., 0, ... (0 disables handlers or acts as a no-op slot)
          const stmtStart = Math.max(
            str.lastIndexOf(':', offset),
            str.toUpperCase().lastIndexOf('THEN', offset),
            str.toUpperCase().lastIndexOf('ELSE', offset)
          );
          const beforeInStmt = str.slice(stmtStart + 1, offset).toUpperCase();
          const isOnStmt = /\bON\b/.test(beforeInStmt);
          const mapped = list.replace(/\d+/g, (numStr) => {
            const n = parseInt(numStr, 10);
            if (n === 0 && isOnStmt) return numStr;
            if (validNums.has(n)) return numStr;
            const nearest = findNearestLine(n);
            changedTargets.push(`${kw.toUpperCase()} ${n} → ${nearest}`);
            return String(nearest);
          });
          return `${kw}${sp}${mapped}`;
        }
      );

      out = out.replace(
        /\b(THEN|ELSE)(\s+)(\d+)(?=\s*(?::|ELSE|'|$))/gi,
        (_m, kw: string, sp: string, numStr: string) => {
          const n = parseInt(numStr, 10);
          if (validNums.has(n)) return `${kw}${sp}${numStr}`;
          const nearest = findNearestLine(n);
          changedTargets.push(`${kw.toUpperCase()} ${n} → ${nearest}`);
          return `${kw}${sp}${nearest}`;
        }
      );

      return out;
    });

    if (newBody !== origBody && changedTargets.length > 0) {
      entry.body = newBody;
      fixes.push({
        lineNum: entry.lineNum,
        reason: `存在しないジャンプ先を最寄り行に予測補正 (${changedTargets.join(', ')})`,
        original: `${entry.lineNum} ${origBody}`,
        fixed: `${entry.lineNum} ${newBody}`,
        kind: 'syntax',
      });
    }
  }
}

/**
 * Detects BLASTAR's STATUS BEAM routine where sprite 2 (player's red shots) remains on screen
 * while ON SPRITE GOSUB switches to the player-hit handler and sprite 5 (blue beam) descends.
 * On TMS9918A VDP, any two overlapping sprites set S#0 bit 5, so sprite 2 touching sprite 5
 * falsely triggers player death. Prepends PUT SPRITE 2,(0,205) before STATUS BEAM / ON SPRITE GOSUB
 * if not already hidden there.
 */
function fixBlastarStatusBeamCollision(
  lines: Array<{ lineNum: number; hasExplicitNum: boolean; body: string }>,
  fixes: AutoFixEntry[]
): void {
  const fullCode = lines.map((l) => l.body).join('\n');
  const hasSprite2 = /\bPUT\s*SPRITE\s*2\s*,/i.test(fullCode);
  const hasSprite5 = /\bPUT\s*SPRITE\s*5\s*,/i.test(fullCode);
  const hasOnSprite = /\bON\s*SPRITE\s*GOSUB/i.test(fullCode);
  if (!hasSprite2 || !hasSprite5 || !hasOnSprite) return;

  for (let i = 0; i < lines.length; i++) {
    const body = lines[i].body;
    // Match gameplay STATUS BEAM display (e.g. "S T A T U S   B E A M" or "STATUS BEAM"),
    // excluding instruction/mission text ("STATUS BEAM MACHINES", "MISSION:").
    if (!/"[^"]*S\s*T\s*A\s*T\s*U\s*S\s+B\s*E\s*A\s*M[^"]*"/i.test(body)) continue;
    if (/MACHINE|MISSION/i.test(body)) continue;

    const winStart = Math.max(0, i - 5);
    const winEnd = Math.min(lines.length - 1, i + 15);
    let alreadyHidesSprite2 = false;
    let hasNearbySprite5 = false;
    let onSpriteIdx = -1;

    for (let j = winStart; j <= winEnd; j++) {
      const b = lines[j].body;
      if (/\bPUT\s*SPRITE\s*2\s*,\s*\([^,]+,\s*(?:20[0-9]|21[0-9]|19[2-9])\s*\)/i.test(b)) {
        alreadyHidesSprite2 = true;
      }
      if (/\bPUT\s*SPRITE\s*5\s*,/i.test(b)) {
        hasNearbySprite5 = true;
      }
      if (onSpriteIdx < 0 && j <= i + 8 && /\bON\s*SPRITE\s*GOSUB/i.test(b)) {
        onSpriteIdx = j;
      }
    }

    if (alreadyHidesSprite2 || !hasNearbySprite5) continue;

    // Insert PUT SPRITE 2,(0,205) on the earliest unconditional line among STATUS BEAM / ON SPRITE GOSUB
    let targetIdx = i;
    if (onSpriteIdx >= 0 && onSpriteIdx < i && !/^\s*IF\b/i.test(lines[onSpriteIdx].body)) {
      targetIdx = onSpriteIdx;
    }

    const target = lines[targetIdx];
    const origBody = target.body;
    if (/^\s*IF\b/i.test(origBody)) {
      const replaced = origBody.replace(
        /\bTHEN\b(\s*)/i,
        'THEN$1PUT SPRITE 2,(0,205):'
      );
      if (replaced === origBody) continue;
      target.body = replaced;
    } else {
      target.body = `PUT SPRITE 2,(0,205):${origBody}`;
    }

    fixes.push({
      lineNum: target.lineNum,
      reason:
        'STATUS BEAM 発射前に自機の弾(スプライト2)を画面外(Y=205)へ退避し、青い弾(スプライト5)との誤衝突による自機被弾を防止',
      original: `${target.lineNum} ${origBody}`,
      fixed: `${target.lineNum} ${target.body}`,
      kind: 'syntax',
    });
    break;
  }
}

/**
 * Analyzes and auto-repairs syntax errors in MSX BASIC source code before execution,
 * returning both the repaired source and a structured list of Japanese correction logs.
 */
export function autoFixBasicProgram(
  source: string,
  options?: { skipUndefinedJumpFix?: boolean }
): AutoFixResult {
  const rawLines = joinWrappedBasicLines(source);
  if (rawLines.length === 0) {
    return { code: source, changed: false, fixes: [] };
  }

  const fixes: AutoFixEntry[] = [];
  const parsed: Array<{ lineNum: number; hasExplicitNum: boolean; body: string }> = [];
  let autoNum = 10;

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // Convert full-width leading digits too
    const normalizedLead = trimmed.replace(/^[０-９]+/, (m) =>
      m.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    );
    const leadWasFullWidth = normalizedLead !== trimmed;

    const m = normalizedLead.match(/^(\d{1,5})(?:\s+(.*)|([A-Za-z?'_:].*)|)$/);
    let lineNum: number;
    let body: string;
    let hasExplicitNum = false;
    if (m) {
      lineNum = parseInt(m[1], 10);
      body = (m[2] ?? m[3] ?? '').trim();
      hasExplicitNum = true;
      autoNum = Math.max(autoNum, lineNum + 10);
    } else {
      lineNum = autoNum;
      body = normalizedLead;
      autoNum += 10;
    }

    const originalLine = trimmed;
    let current = body;
    const lineReasons: string[] = [];

    if (leadWasFullWidth) {
      lineReasons.push('全角の行番号を半角に変換');
    }

    // 1. Full-width ASCII characters outside strings/comments
    const fw = normalizeFullWidthOutsideStrings(current);
    if (fw.changed) {
      current = fw.text;
      lineReasons.push('全角文字・記号を半角に変換');
    }

    // 2. Unclosed double quotes
    const qt = fixUnclosedQuote(current);
    if (qt.fixed) {
      current = qt.text;
      lineReasons.push('閉じ引用符「"」を補完');
    }

    // 3. Mismatched parentheses
    const pr = fixMismatchedParens(current);
    if (pr.reason) {
      current = pr.text;
      lineReasons.push(pr.reason);
    }

    // 4. Keyword typos
    const tp = fixKeywordTypos(current);
    if (tp.reasons.length > 0) {
      current = tp.text;
      lineReasons.push(...tp.reasons);
    }

    // 5. Modern operators (==, !=, &&, ||)
    const op = fixModernOperators(current);
    if (op.reasons.length > 0) {
      current = op.text;
      lineReasons.push(...op.reasons);
    }

    // 6. Missing THEN in IF
    const th = fixMissingThen(current);
    if (th.fixed) {
      current = th.text;
      lineReasons.push('IF文に「THEN」を補完');
    }

    // 7. Common syntax patterns (LINE comma, PSET parens, CIRCLE comma, FOR comma, ::)
    const sp = fixCommonSyntaxPatterns(current);
    if (sp.reasons.length > 0) {
      current = sp.text;
      lineReasons.push(...sp.reasons);
    }

    if (lineReasons.length > 0) {
      fixes.push({
        lineNum,
        reason: lineReasons.join(' / '),
        original: originalLine,
        fixed: hasExplicitNum ? `${lineNum} ${current}` : current,
        kind: 'syntax',
      });
    }

    parsed.push({ lineNum, hasExplicitNum, body: current });
  }

  // 8. Undefined jump target prediction (only when program uses line numbers and not a partial MERGE)
  const hasAnyExplicitNum = parsed.some((p) => p.hasExplicitNum);
  if (hasAnyExplicitNum && !options?.skipUndefinedJumpFix) {
    fixUndefinedJumpTargets(parsed, fixes);
  }

  // 9. BLASTAR STATUS BEAM sprite-2 off-screen guard
  fixBlastarStatusBeamCollision(parsed, fixes);

  const fixedCode = parsed
    .map((p) => (p.hasExplicitNum ? (p.body ? `${p.lineNum} ${p.body}` : `${p.lineNum}`) : p.body))
    .join('\n');

  return {
    code: fixes.length > 0 ? fixedCode : source,
    changed: fixes.length > 0,
    fixes,
  };
}
