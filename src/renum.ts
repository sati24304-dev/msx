import type { RenumResult } from './types';

interface ParsedLine {
  oldNum: number | null;
  body: string;
  originalIndex: number;
}

/**
 * Joins wrapped continuation lines from 40-column MSX LIST output (where a numbered line
 * wraps onto subsequent lines without a leading `<digits><space>` line number, or mid-string).
 * If the source has no numbered lines at all, lines are preserved as-is.
 */
export function joinWrappedBasicLines(source: string): string[] {
  const rawLines = source.split(/\r?\n/);
  const nonEmpty = rawLines.map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) return [];

  // Check if this source uses BASIC line numbers (digits followed by whitespace or statement start)
  const hasNumberedLines = nonEmpty.some((l) => /^\s*\d{1,5}(?:\s+\S|[A-Za-z?'_:])/.test(l));
  if (!hasNumberedLines) {
    return nonEmpty.map((l) => l.trim());
  }

  const countUnescapedQuotes = (s: string): number => {
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '"') n++;
    }
    return n;
  };

  const logicalLines: string[] = [];
  let lastLineNum = -1;
  for (const raw of nonEmpty) {
    const trimmed = raw.trim();
    const prev = logicalLines.length > 0 ? logicalLines[logicalLines.length - 1] : null;
    const prevHasOpenQuote = prev !== null && countUnescapedQuotes(prev) % 2 === 1;

    const numMatch = trimmed.match(/^(\d{1,5})(?:\s+(.*)|([A-Za-z?'_:].*)|)$/);
    const numVal = numMatch ? parseInt(numMatch[1], 10) : null;
    const hasSpaceAfterNum = /^\d{1,5}(?:\s+|$)/.test(trimmed);
    const looksLikeNewStatementLine =
      numVal !== null && numVal > lastLineNum && /^\d{1,5}\s*[A-Za-z?'_:]/.test(trimmed);

    // A new numbered line starts with digits + whitespace, or space-omitted digits + statement
    // with a higher line number (to avoid splitting wrapped 40-col lines like "30ANDPX(I)")
    const startsNewNumberedLine =
      (!prevHasOpenQuote && numVal !== null && (hasSpaceAfterNum || numVal > lastLineNum)) ||
      looksLikeNewStatementLine;

    if (startsNewNumberedLine || prev === null) {
      logicalLines.push(trimmed);
      if (numVal !== null) lastLineNum = numVal;
    } else {
      // Continuation of previous wrapped line (join directly so split tokens/strings reconnect)
      logicalLines[logicalLines.length - 1] = prev + raw.replace(/^\r?/, '');
    }
  }

  return logicalLines;
}

/**
 * Checks whether the current editor text has duplicate, missing, or out-of-order line numbers.
 */
export function detectLineConflicts(source: string): {
  hasConflict: boolean;
  reason: string;
} {
  const rawLines = joinWrappedBasicLines(source);
  if (rawLines.length === 0) {
    return { hasConflict: false, reason: '行番号OK' };
  }

  let prev = -1;
  const seen = new Set<number>();

  for (const line of rawLines) {
    const m = line.match(/^\s*(\d{1,5})(?:\s|[A-Za-z?'_:]|$)/);
    if (!m) {
      return { hasConflict: true, reason: '行番号なしあり' };
    }
    const num = parseInt(m[1], 10);
    if (seen.has(num)) {
      return { hasConflict: true, reason: `重複行あり (${num})` };
    }
    if (num <= prev) {
      return { hasConflict: true, reason: '順番の乱れあり' };
    }
    seen.add(num);
    prev = num;
  }

  return { hasConflict: false, reason: '行番号OK' };
}

/**
 * Rewrites jump target line numbers (GOTO, GOSUB, THEN <num>, ELSE <num>, ON ... GOTO/GOSUB)
 * without altering string literals or REM/' comments.
 */
function rewriteJumpTargets(body: string, lineMap: Map<number, number>): string {
  // Split into segments: code vs string literals vs comments
  let result = '';
  let i = 0;

  while (i < body.length) {
    const ch = body[i];

    // String literal
    if (ch === '"') {
      let j = i + 1;
      while (j < body.length && body[j] !== '"') j++;
      if (j < body.length) j++;
      result += body.slice(i, j);
      i = j;
      continue;
    }

    // Single-quote comment
    if (ch === "'") {
      result += body.slice(i);
      break;
    }

    // Collect code segment up to next string or quote
    let j = i;
    while (j < body.length && body[j] !== '"' && body[j] !== "'") {
      j++;
    }
    const seg = body.slice(i, j);

    // Check if REM appears in this segment
    const remMatch = seg.match(/\bREM\b/i);
    if (remMatch && remMatch.index !== undefined) {
      const beforeRem = seg.slice(0, remMatch.index);
      const fromRem = body.slice(i + remMatch.index);
      result += rewriteCodeSegment(beforeRem, lineMap) + fromRem;
      break;
    }

    result += rewriteCodeSegment(seg, lineMap);
    i = j;
  }

  return result;
}

function rewriteCodeSegment(seg: string, lineMap: Map<number, number>): string {
  // Match GOTO/GOSUB followed by optional spaces and comma-separated line numbers
  // (covers space-omitted GOSUB6, GOTO3, THENGOTO3, ON x GOTO 10,20,30)
  let out = seg.replace(
    /(GOTO|GOSUB)(\s*)(\d+(?:\s*,\s*\d+)*)/gi,
    (_match, kw: string, sp: string, list: string) => {
      const mapped = list.replace(/\d+/g, (numStr) => {
        const oldN = parseInt(numStr, 10);
        return String(lineMap.get(oldN) ?? oldN);
      });
      return `${kw}${sp}${mapped}`;
    }
  );

  // Match THEN <lineNum>, ELSE <lineNum>, or RESTORE <lineNum> (including space-omitted THEN4ELSE)
  out = out.replace(
    /(THEN|ELSE|RESTORE)(\s*)(\d+)(?=\s*(?::|ELSE|'|$))/gi,
    (_match, kw: string, sp: string, numStr: string) => {
      const oldN = parseInt(numStr, 10);
      const newN = lineMap.get(oldN) ?? oldN;
      return `${kw}${sp}${newN}`;
    }
  );

  return out;
}

/**
 * Automatically assigns clean sequential line numbers (10, 20, 30...) and updates all
 * GOTO / GOSUB / THEN / ELSE jump targets so there are zero contradictions.
 */
export function renumberProgram(
  source: string,
  startLine = 10,
  step = 10
): RenumResult {
  const conflictCheck = detectLineConflicts(source);
  const rawLines = joinWrappedBasicLines(source);
  const parsed: ParsedLine[] = [];

  for (let idx = 0; idx < rawLines.length; idx++) {
    const trimmed = rawLines[idx].trim();
    if (!trimmed) continue;

    const m = trimmed.match(/^(\d{1,5})(?:\s+(.*)|([A-Za-z?'_:].*)|)$/);
    if (m) {
      parsed.push({
        oldNum: parseInt(m[1], 10),
        body: (m[2] ?? m[3] ?? '').trim(),
        originalIndex: idx,
      });
    } else {
      parsed.push({
        oldNum: null,
        body: trimmed,
        originalIndex: idx,
      });
    }
  }

  const lineMap = new Map<number, number>();
  const newLines: string[] = [];

  // First pass: assign new sequential numbers in visual order
  for (let i = 0; i < parsed.length; i++) {
    const newNum = startLine + i * step;
    const oldNum = parsed[i].oldNum;
    // Keep the first occurrence in lineMap if there were duplicates
    if (oldNum !== null && !lineMap.has(oldNum)) {
      lineMap.set(oldNum, newNum);
    }
  }

  // Second pass: rewrite jump targets and emit lines
  for (let i = 0; i < parsed.length; i++) {
    const newNum = startLine + i * step;
    const rewrittenBody = rewriteJumpTargets(parsed[i].body, lineMap);
    newLines.push(rewrittenBody ? `${newNum} ${rewrittenBody}` : `${newNum}`);
  }

  const code = newLines.join('\n');
  const changed = code.trim() !== source.trim();

  let summary = '行番号はすでに整理されています';
  if (changed) {
    summary = conflictCheck.hasConflict
      ? `矛盾を解消し、${parsed.length}行を ${startLine}〜 に自動採番しました（ジャンプ先も更新）`
      : `${parsed.length}行の行番号を ${startLine} 刻みに整理しました`;
  }

  return {
    code,
    changed,
    hasConflictBefore: conflictCheck.hasConflict,
    summary,
    lineCount: parsed.length,
    lineMap,
  };
}

/**
 * Inserts a single- or multi-line snippet cleanly after cursorLineIndex (or at the end),
 * resolving internal snippet jump targets so they never collide with existing lines,
 * and renumbering automatically when autoRenum is enabled or a conflict exists.
 */
export function insertSnippetSmart(
  currentCode: string,
  snippetLines: string[],
  cursorLineIndex: number | null,
  autoRenum = true
): RenumResult {
  const existingLines = currentCode
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  // Give snippet lines temporary high unique line numbers (90000+) so internal GOSUB/GOTO
  // inside the snippet (e.g., GOSUB 100 -> 100 RETURN) map to the snippet's own lines
  // instead of colliding with an existing line 100!
  const snippetTempMap = new Map<number, number>();
  const parsedSnippet = snippetLines.map((raw, idx) => {
    const m = raw.trim().match(/^(\d+)\s*(.*)$/);
    const oldNum = m ? parseInt(m[1], 10) : null;
    const body = m ? m[2].trim() : raw.trim();
    const tempNum = 90000 + idx * 10;
    if (oldNum !== null && !snippetTempMap.has(oldNum)) {
      snippetTempMap.set(oldNum, tempNum);
    }
    return { tempNum, body };
  });

  const preparedSnippet = parsedSnippet.map(({ tempNum, body }) => {
    const rewritten = rewriteJumpTargets(body, snippetTempMap);
    return `${tempNum} ${rewritten}`;
  });

  const insertAt =
    cursorLineIndex === null || cursorLineIndex < 0 || cursorLineIndex >= existingLines.length
      ? existingLines.length
      : cursorLineIndex + 1;

  const merged = [
    ...existingLines.slice(0, insertAt),
    ...preparedSnippet,
    ...existingLines.slice(insertAt),
  ].join('\n');

  if (autoRenum) {
    const res = renumberProgram(merged, 10, 10);
    return {
      ...res,
      summary: `コマンドを挿入し、行番号を自動で矛盾なく整理しました（全${res.lineCount}行）`,
    };
  }

  // Even when autoRenum is off, still resolve the temporary 90000 numbers cleanly
  return renumberProgram(merged, 10, 10);
}

/**
 * Merges pasted BASIC code (either replacing or appending) and resolves all line-number conflicts.
 */
export function mergePastedCode(
  currentCode: string,
  pastedText: string,
  replaceAll: boolean
): RenumResult {
  const cleanPasted = joinWrappedBasicLines(pastedText);

  if (cleanPasted.length === 0) {
    return {
      code: currentCode,
      changed: false,
      hasConflictBefore: false,
      summary: '貼り付けるコードが空でした',
      lineCount: currentCode.split(/\r?\n/).filter((l) => l.trim().length > 0).length,
      lineMap: new Map(),
    };
  }

  if (replaceAll || currentCode.trim().length === 0) {
    const res = renumberProgram(cleanPasted.join('\n'), 10, 10);
    return {
      ...res,
      summary: `貼り付け完了！${res.lineCount}行の行番号を自動で整理しました`,
    };
  }

  const res = insertSnippetSmart(currentCode, cleanPasted, null, true);
  return {
    ...res,
    summary: `末尾に${cleanPasted.length}行を追加し、行番号を自動整理しました（全${res.lineCount}行）`,
  };
}

export interface SelectionPasteResult {
  code: string;
  cursorPos: number;
  changed: boolean;
  summary: string;
}

/**
 * Replaces the selected range [selStart, selEnd] in `currentCode` with `pastedText`,
 * keeping cursor placement right after the pasted region.
 * When `autoRenum` is true and the paste contains multiple lines or BASIC line numbers,
 * resolves line-number conflicts cleanly without leaving previously selected lines behind.
 */
export function mergePastedCodeWithSelection(
  currentCode: string,
  selStart: number,
  selEnd: number,
  pastedText: string,
  autoRenum: boolean
): SelectionPasteResult {
  const start = Math.max(0, Math.min(selStart, currentCode.length));
  const end = Math.max(start, Math.min(selEnd, currentCode.length));
  const hasSelection = end > start;
  const before = currentCode.slice(0, start);
  const after = currentCode.slice(end);
  const remainingText = `${before}${after}`;

  // Normalize CRLF -> LF for consistent cursor math
  const normalizedPaste = pastedText.replace(/\r\n?/g, '\n');

  if (normalizedPaste.length === 0) {
    return {
      code: currentCode,
      cursorPos: end,
      changed: false,
      summary: '貼り付けるコードが空でした',
    };
  }

  // Case 1: Full overwrite (either everything was selected, or editor was empty)
  if (remainingText.trim().length === 0) {
    if (autoRenum) {
      const cleanPasted = joinWrappedBasicLines(normalizedPaste);
      if (cleanPasted.length > 0) {
        const res = renumberProgram(cleanPasted.join('\n'), 10, 10);
        return {
          code: res.code,
          cursorPos: res.code.length,
          changed: true,
          summary: hasSelection
            ? `選択範囲を上書き貼り付けしました（全${res.lineCount}行を自動整理）`
            : `貼り付け完了！${res.lineCount}行の行番号を自動で整理しました`,
        };
      }
    }
    return {
      code: normalizedPaste,
      cursorPos: normalizedPaste.length,
      changed: normalizedPaste !== currentCode,
      summary: hasSelection ? '選択範囲を上書き貼り付けしました' : 'コードを貼り付けました',
    };
  }

  // Case 2: Raw overwrite splice (when autoRenum is off)
  if (!autoRenum) {
    const spliced = before + normalizedPaste + after;
    return {
      code: spliced,
      cursorPos: start + normalizedPaste.length,
      changed: spliced !== currentCode,
      summary: hasSelection ? '選択範囲を上書き貼り付けしました' : 'コードを貼り付けました',
    };
  }

  // Case 3: Partial selection or mid-document insertion with auto-renum enabled
  const cleanPasted = joinWrappedBasicLines(normalizedPaste);
  const atLineBoundaryBefore = before.length === 0 || /\n[ \t]*$/.test(before);
  const atLineBoundaryAfter = after.length === 0 || /^[ \t]*\n/.test(after);

  if (cleanPasted.length > 0 && atLineBoundaryBefore && atLineBoundaryAfter) {
    // Preserve internal jump targets inside the pasted block using temporary 90000+ line numbers
    const snippetTempMap = new Map<number, number>();
    const parsedSnippet = cleanPasted.map((raw, idx) => {
      const m = raw.trim().match(/^(\d{1,5})(?:\s+(.*)|([A-Za-z?'_:].*)|)$/);
      const oldNum = m ? parseInt(m[1], 10) : null;
      const body = m ? (m[2] ?? m[3] ?? '').trim() : raw.trim();
      const tempNum = 90000 + idx * 10;
      if (oldNum !== null && !snippetTempMap.has(oldNum)) {
        snippetTempMap.set(oldNum, tempNum);
      }
      return { tempNum, body };
    });
    const preparedSnippet = parsedSnippet.map(({ tempNum, body }) => {
      const rewritten = rewriteJumpTargets(body, snippetTempMap);
      return rewritten ? `${tempNum} ${rewritten}` : `${tempNum}`;
    });

    const beforeLines = joinWrappedBasicLines(before);
    const afterLines = joinWrappedBasicLines(after);
    const mergedLines = [...beforeLines, ...preparedSnippet, ...afterLines];
    const res = renumberProgram(mergedLines.join('\n'), 10, 10);

    // Place cursor at the end of the last pasted line
    const outLines = res.code.split('\n');
    const pastedEndLineIdx = Math.min(
      outLines.length - 1,
      Math.max(0, beforeLines.length + preparedSnippet.length - 1)
    );
    let cursorPos = 0;
    for (let i = 0; i <= pastedEndLineIdx; i++) {
      cursorPos += outLines[i].length + (i < pastedEndLineIdx ? 1 : 0);
    }

    return {
      code: res.code,
      cursorPos,
      changed: true,
      summary: hasSelection
        ? `選択範囲を上書きし、全${res.lineCount}行の行番号を自動整理しました`
        : `${cleanPasted.length}行を挿入し、全${res.lineCount}行の行番号を自動整理しました`,
    };
  }

  // Inline / mid-line splice: overwrite the exact selection first, then renumber if conflicts exist
  const spliced = before + normalizedPaste + after;
  const conflict = detectLineConflicts(spliced);
  if (conflict.hasConflict) {
    const res = renumberProgram(spliced, 10, 10);
    const cursorPos = Math.min(res.code.length, start + normalizedPaste.length);
    return {
      code: res.code,
      cursorPos,
      changed: true,
      summary: hasSelection
        ? `選択範囲を上書きし、行番号を自動整理しました（全${res.lineCount}行）`
        : `貼り付け後に行番号を自動整理しました（全${res.lineCount}行）`,
    };
  }

  return {
    code: spliced,
    cursorPos: start + normalizedPaste.length,
    changed: spliced !== currentCode,
    summary: hasSelection ? '選択範囲を上書き貼り付けしました' : 'コードを貼り付けました',
  };
}
