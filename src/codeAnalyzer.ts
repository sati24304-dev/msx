export type LineRole =
  | 'init'
  | 'graphics'
  | 'control'
  | 'subroutine'
  | 'data'
  | 'io_sound'
  | 'comment'
  | 'calc';

export type NodeRole =
  | 'init'
  | 'loop'
  | 'graphics'
  | 'control'
  | 'subroutine'
  | 'data'
  | 'io_sound'
  | 'calc';

export interface RoleMeta {
  label: string;
  shortLabel: string;
  color: string;
  bg: string;
  border: string;
}

export const LINE_ROLE_META: Record<LineRole, RoleMeta> = {
  init: {
    label: '初期設定',
    shortLabel: '設定',
    color: '#3ee4ff',
    bg: 'rgba(62, 228, 255, 0.14)',
    border: '#3ee4ff',
  },
  graphics: {
    label: '描画・表示',
    shortLabel: '描画',
    color: '#42e685',
    bg: 'rgba(66, 230, 133, 0.13)',
    border: '#42e685',
  },
  control: {
    label: '制御・ジャンプ',
    shortLabel: '制御',
    color: '#ffd94a',
    bg: 'rgba(255, 217, 74, 0.15)',
    border: '#ffd94a',
  },
  subroutine: {
    label: 'サブルーチン',
    shortLabel: 'サブ',
    color: '#ff8a5b',
    bg: 'rgba(255, 138, 91, 0.16)',
    border: '#ff8a5b',
  },
  data: {
    label: 'データ定義',
    shortLabel: 'DATA',
    color: '#c78bff',
    bg: 'rgba(199, 139, 255, 0.16)',
    border: '#c78bff',
  },
  io_sound: {
    label: '入力・サウンド',
    shortLabel: '入音',
    color: '#ff6ba9',
    bg: 'rgba(255, 107, 169, 0.15)',
    border: '#ff6ba9',
  },
  comment: {
    label: 'コメント',
    shortLabel: 'REM',
    color: '#9db4e8',
    bg: 'rgba(157, 180, 232, 0.10)',
    border: '#6d88c9',
  },
  calc: {
    label: '変数・計算',
    shortLabel: '変数',
    color: '#7da8ff',
    bg: 'rgba(125, 168, 255, 0.12)',
    border: '#7da8ff',
  },
};

export const NODE_ROLE_META: Record<NodeRole, RoleMeta> = {
  init: LINE_ROLE_META.init,
  loop: {
    label: 'メインループ',
    shortLabel: 'ループ',
    color: '#ffbe3d',
    bg: 'rgba(255, 190, 61, 0.16)',
    border: '#ffbe3d',
  },
  graphics: LINE_ROLE_META.graphics,
  control: LINE_ROLE_META.control,
  subroutine: LINE_ROLE_META.subroutine,
  data: LINE_ROLE_META.data,
  io_sound: LINE_ROLE_META.io_sound,
  calc: LINE_ROLE_META.calc,
};

export const JUMP_PALETTE = [
  '#ff6b6b',
  '#ffd93d',
  '#4dffb8',
  '#4dd2ff',
  '#d28aff',
  '#ff9f43',
  '#ff78c4',
  '#a6ff4d',
];

export type JumpKind = 'GOTO' | 'GOSUB' | 'THEN' | 'ELSE' | 'RESTORE';

export interface JumpRef {
  target: number;
  kind: JumpKind;
  groupId: number;
  color: string;
}

export interface IncomingJumpRef {
  fromIndex: number;
  fromLineNum: number | null;
  kind: JumpKind;
  groupId: number;
  color: string;
}

export interface AnalyzedLine {
  index: number;
  raw: string;
  lineNum: number | null;
  body: string;
  role: LineRole;
  jumpsOut: JumpRef[];
  jumpsIn: IncomingJumpRef[];
  jumpGroupIds: number[];
  isRemHeader: boolean;
  remText: string;
}

export interface RoleNode {
  id: string;
  role: NodeRole;
  roleLabel: string;
  title: string;
  startIndex: number;
  endIndex: number;
  startLineNum: number | null;
  endLineNum: number | null;
  lines: AnalyzedLine[];
  outgoingJumps: Array<{
    targetLineNum: number;
    targetNodeId: string | null;
    kind: JumpKind;
    groupId: number;
    color: string;
  }>;
  incomingJumps: Array<{
    fromLineNum: number | null;
    fromNodeId: string | null;
    kind: JumpKind;
    groupId: number;
    color: string;
  }>;
}

export interface ProgramAnalysis {
  lines: AnalyzedLine[];
  lineNumToIndex: Map<number, number>;
  targetToGroupId: Map<number, number>;
  nodes: RoleNode[];
}

/**
 * Strip string literals and REM/' comments so keyword/jump regexes never match inside text or comments.
 */
function stripStringsAndComments(body: string): string {
  let out = '';
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < body.length && body[j] !== '"') j++;
      if (j < body.length) j++;
      out += ' "" ';
      i = j;
      continue;
    }
    if (ch === "'") {
      break;
    }
    // Check for REM keyword at word boundary
    if (
      (ch === 'R' || ch === 'r') &&
      (i === 0 || !/[A-Za-z0-9_]/.test(body[i - 1])) &&
      /^REM(?:\s|$|:)/i.test(body.slice(i))
    ) {
      break;
    }
    out += ch;
    i++;
  }
  return out;
}

function extractJumpTargets(codeOnly: string): Array<{ target: number; kind: JumpKind }> {
  const results: Array<{ target: number; kind: JumpKind }> = [];
  const seen = new Set<string>();

  const pushRef = (target: number, kind: JumpKind): void => {
    const key = `${kind}:${target}`;
    if (!seen.has(key)) {
      seen.add(key);
      results.push({ target, kind });
    }
  };

  // GOTO / GOSUB (including ON ... GOTO 10, 20, 30 and space-omitted GOTO100)
  const gotoRe = /(GOTO|GOSUB)\s*(\d+(?:\s*,\s*\d+)*)/gi;
  let m: RegExpExecArray | null;
  while ((m = gotoRe.exec(codeOnly)) !== null) {
    const kind = m[1].toUpperCase() as 'GOTO' | 'GOSUB';
    const nums = m[2].match(/\d+/g);
    if (nums) {
      for (const n of nums) {
        pushRef(parseInt(n, 10), kind);
      }
    }
  }

  // THEN <lineNum>, ELSE <lineNum>, RESTORE <lineNum>
  const branchRe = /\b(THEN|ELSE|RESTORE)\s*(\d+)(?=\s*(?::|ELSE|'|$))/gi;
  while ((m = branchRe.exec(codeOnly)) !== null) {
    const kind = m[1].toUpperCase() as 'THEN' | 'ELSE' | 'RESTORE';
    pushRef(parseInt(m[2], 10), kind);
  }

  return results;
}

function classifyLineRole(body: string, codeOnly: string): LineRole {
  const trimmed = body.trim();
  if (!trimmed) return 'comment';

  if (/^(?:REM\b|')/i.test(trimmed)) {
    return 'comment';
  }

  const upper = codeOnly.toUpperCase().trim();
  if (!upper) return 'comment';

  // Data statements
  if (/\b(?:DATA|READ|RESTORE)\b/.test(upper)) {
    return 'data';
  }

  // Return from subroutine
  if (/\bRETURN\b/.test(upper)) {
    return 'subroutine';
  }

  // Init / setup commands
  if (
    /^(?:SCREEN|COLOR|CLS|WIDTH|KEY|DIM|CLEAR|DEFINT|DEFSNG|DEFDBL|DEFSTR|DEF\s+FN|SET\s+CPU|SET\s+PAGE|SET\s+VIDEO|SET\s+ADJUST|BASE|MAXFILES|VDP)\b/.test(
      upper
    )
  ) {
    return 'init';
  }

  // Control flow / jumps
  if (
    /\b(?:GOTO|GOSUB|IF|FOR|NEXT|WHILE|WEND|ON|END|STOP|WAIT)\b/.test(upper)
  ) {
    return 'control';
  }

  // Input / Sound
  if (
    /\b(?:INPUT|INKEY\$|STICK|STRIG|PAD|BEEP|PLAY|SOUND|PSG)\b/.test(upper)
  ) {
    return 'io_sound';
  }

  // Graphics & Display
  if (
    /(?:^|[:\s])\?/.test(upper) ||
    /\b(?:PRINT|LOCATE|PSET|PRESET|LINE|CIRCLE|PAINT|DRAW|COPY|PUT|GET|SPRITE\$|COLOR=|POINT|GRPPRT|CSRLIN|POS)\b/.test(
      upper
    )
  ) {
    return 'graphics';
  }

  // Secondary init keywords appearing later in a multi-statement line
  if (/\b(?:SCREEN|COLOR|CLS|DIM|CLEAR|SET)\b/.test(upper)) {
    return 'init';
  }

  return 'calc';
}

export function analyzeBasicProgram(source: string): ProgramAnalysis {
  const rawLines = source.split(/\r?\n/);
  const lineNumToIndex = new Map<number, number>();
  const targetToGroupId = new Map<number, number>();

  const analyzed: AnalyzedLine[] = rawLines.map((raw, index) => {
    const trimmed = raw.trim();
    const m = trimmed.match(/^(\d{1,5})(?:\s+(.*)|([A-Za-z?'_:].*)|)$/);
    const lineNum = m ? parseInt(m[1], 10) : null;
    const body = m ? (m[2] ?? m[3] ?? '').trim() : trimmed;

    if (lineNum !== null && !lineNumToIndex.has(lineNum)) {
      lineNumToIndex.set(lineNum, index);
    }

    const isRem = /^(?:REM\b|')/i.test(body);
    const remText = isRem
      ? body.replace(/^(?:REM\b|')\s*/i, '').replace(/^[=\-*#\s]+|[=\-*#\s]+$/g, '').trim()
      : '';
    const codeOnly = stripStringsAndComments(body);
    const role = classifyLineRole(body, codeOnly);

    return {
      index,
      raw,
      lineNum,
      body,
      role,
      jumpsOut: [],
      jumpsIn: [],
      jumpGroupIds: [],
      isRemHeader: isRem && remText.length > 0,
      remText,
    };
  });

  // Pass 2: Extract jump targets and assign Jump Group IDs
  const gosubTargetIndices = new Set<number>();
  const backwardLoopTargets = new Set<number>();

  let nextGroupId = 0;
  const getGroupId = (targetLineNum: number): number => {
    const existing = targetToGroupId.get(targetLineNum);
    if (existing !== undefined) return existing;
    const id = nextGroupId++;
    targetToGroupId.set(targetLineNum, id);
    return id;
  };

  for (const line of analyzed) {
    const codeOnly = stripStringsAndComments(line.body);
    const rawTargets = extractJumpTargets(codeOnly);

    for (const ref of rawTargets) {
      const groupId = getGroupId(ref.target);
      const color = JUMP_PALETTE[groupId % JUMP_PALETTE.length];
      line.jumpsOut.push({
        target: ref.target,
        kind: ref.kind,
        groupId,
        color,
      });
      if (!line.jumpGroupIds.includes(groupId)) {
        line.jumpGroupIds.push(groupId);
      }

      const targetIdx = lineNumToIndex.get(ref.target);
      if (targetIdx !== undefined) {
        const targetLine = analyzed[targetIdx];
        targetLine.jumpsIn.push({
          fromIndex: line.index,
          fromLineNum: line.lineNum,
          kind: ref.kind,
          groupId,
          color,
        });
        if (!targetLine.jumpGroupIds.includes(groupId)) {
          targetLine.jumpGroupIds.push(groupId);
        }

        if (ref.kind === 'GOSUB') {
          gosubTargetIndices.add(targetIdx);
        }
        if ((ref.kind === 'GOTO' || ref.kind === 'THEN' || ref.kind === 'ELSE') && targetIdx <= line.index) {
          backwardLoopTargets.add(targetIdx);
        }
      }
    }
  }

  // Pass 3: Mark subroutine bodies (from GOSUB target until RETURN)
  for (const startIdx of gosubTargetIndices) {
    for (let i = startIdx; i < analyzed.length; i++) {
      const l = analyzed[i];
      if (l.raw.trim().length === 0) continue;
      if (l.role !== 'data' && l.role !== 'comment') {
        l.role = 'subroutine';
      }
      const codeOnly = stripStringsAndComments(l.body).toUpperCase();
      if (/\bRETURN\b/.test(codeOnly)) {
        break;
      }
      // Stop if we hit another GOSUB target
      if (i > startIdx && gosubTargetIndices.has(i)) {
        break;
      }
    }
  }

  // Pass 4: Group into logical Role Nodes
  const nodes = buildRoleNodes(analyzed, gosubTargetIndices, backwardLoopTargets);

  return {
    lines: analyzed,
    lineNumToIndex,
    targetToGroupId,
    nodes,
  };
}

function buildRoleNodes(
  lines: AnalyzedLine[],
  gosubTargetIndices: Set<number>,
  backwardLoopTargets: Set<number>
): RoleNode[] {
  const nonEmptyIndices = lines
    .map((l, i) => (l.raw.trim().length > 0 ? i : -1))
    .filter((i) => i >= 0);

  if (nonEmptyIndices.length === 0) return [];

  interface DraftNode {
    role: NodeRole;
    title: string;
    startIndex: number;
    endIndex: number;
    lines: AnalyzedLine[];
    inForDepth: number;
  }

  const drafts: DraftNode[] = [];
  let current: DraftNode | null = null;
  let forDepth = 0;

  const mapLineToNodeRole = (line: AnalyzedLine, idx: number, isInsideSub: boolean): NodeRole => {
    if (isInsideSub || line.role === 'subroutine') return 'subroutine';
    if (backwardLoopTargets.has(idx)) return 'loop';
    if (line.role === 'comment') return current ? current.role : 'init';
    return line.role;
  };

  let insideSubroutine = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.raw.trim().length === 0) {
      // Attach blank line to current node if one exists, otherwise skip leading blanks
      if (current) {
        current.lines.push(line);
        current.endIndex = i;
      }
      continue;
    }

    const codeOnly = stripStringsAndComments(line.body).toUpperCase();
    const isSubStart = gosubTargetIndices.has(i);
    const isLoopStart = backwardLoopTargets.has(i);
    const isRemSection = line.isRemHeader && i > 0;
    const isDataLine = line.role === 'data';

    if (isSubStart) {
      insideSubroutine = true;
    }

    const lineNodeRole = mapLineToNodeRole(line, i, insideSubroutine);

    let shouldSplit = false;
    if (!current) {
      shouldSplit = true;
    } else if (isSubStart) {
      shouldSplit = true;
    } else if (isLoopStart && current.role !== 'loop') {
      shouldSplit = true;
    } else if (isRemSection && forDepth === 0) {
      shouldSplit = true;
    } else if (forDepth === 0) {
      // Split when switching between major structural roles
      if (current.role === 'subroutine' && !insideSubroutine) {
        shouldSplit = true;
      } else if (isDataLine && current.role !== 'data') {
        shouldSplit = true;
      } else if (!isDataLine && current.role === 'data') {
        shouldSplit = true;
      } else if (
        current.role === 'init' &&
        lineNodeRole !== 'init' &&
        line.role !== 'comment' &&
        // Keep early variable initializations with init if there's no print/control yet
        !(lineNodeRole === 'calc' && current.lines.length <= 5)
      ) {
        shouldSplit = true;
      } else if (
        current.role !== 'init' &&
        current.role !== 'loop' &&
        current.role !== 'subroutine' &&
        lineNodeRole !== current.role &&
        line.role !== 'comment' &&
        current.lines.filter((l) => l.raw.trim().length > 0).length >= 2
      ) {
        // Don't split a single BEEP/PLAY or END away from a 2-line branch unless it's a new block
        const isTinyTail =
          /\b(?:END|STOP)\b/.test(codeOnly) && i === nonEmptyIndices[nonEmptyIndices.length - 1];
        if (!isTinyTail) {
          shouldSplit = true;
        }
      }
    }

    if (shouldSplit) {
      const nextRole: NodeRole = isSubStart
        ? 'subroutine'
        : isLoopStart
          ? 'loop'
          : line.isRemHeader
            ? peekNextNonCommentRole(lines, i + 1) ?? 'init'
            : lineNodeRole;

      const title = line.isRemHeader
        ? line.remText
        : inferNodeTitle(nextRole, line, drafts.length);

      current = {
        role: nextRole,
        title,
        startIndex: i,
        endIndex: i,
        lines: [line],
        inForDepth: forDepth,
      };
      drafts.push(current);
    } else if (current) {
      current.lines.push(line);
      current.endIndex = i;
      if (line.isRemHeader && current.title === NODE_ROLE_META[current.role].label) {
        current.title = line.remText;
      }
    }

    // Track FOR...NEXT nesting so loops stay inside one node
    const forMatches = codeOnly.match(/\bFOR\b/g);
    const nextMatches = codeOnly.match(/\bNEXT\b/g);
    if (forMatches) forDepth += forMatches.length;
    if (nextMatches) forDepth = Math.max(0, forDepth - nextMatches.length);

    if (insideSubroutine && /\bRETURN\b/.test(codeOnly)) {
      insideSubroutine = false;
    }
  }

  // Trim trailing empty lines from each node except keeping exact index bounds
  const nodes: RoleNode[] = drafts.map((d, idx) => {
    const nonEmpty = d.lines.filter((l) => l.raw.trim().length > 0);
    const firstNum = nonEmpty.find((l) => l.lineNum !== null)?.lineNum ?? null;
    let lastNum: number | null = null;
    for (let k = nonEmpty.length - 1; k >= 0; k--) {
      if (nonEmpty[k].lineNum !== null) {
        lastNum = nonEmpty[k].lineNum;
        break;
      }
    }
    return {
      id: `node-${idx}`,
      role: d.role,
      roleLabel: NODE_ROLE_META[d.role].label,
      title: d.title,
      startIndex: d.startIndex,
      endIndex: d.endIndex,
      startLineNum: firstNum,
      endLineNum: lastNum,
      lines: d.lines,
      outgoingJumps: [],
      incomingJumps: [],
    };
  });

  // Resolve inter-node jump links
  const lineNumToNodeId = new Map<number, string>();
  for (const node of nodes) {
    for (const l of node.lines) {
      if (l.lineNum !== null && !lineNumToNodeId.has(l.lineNum)) {
        lineNumToNodeId.set(l.lineNum, node.id);
      }
    }
  }

  for (const node of nodes) {
    const outSeen = new Set<string>();
    const inSeen = new Set<string>();
    for (const l of node.lines) {
      for (const j of l.jumpsOut) {
        const key = `${j.kind}:${j.target}`;
        if (!outSeen.has(key)) {
          outSeen.add(key);
          node.outgoingJumps.push({
            targetLineNum: j.target,
            targetNodeId: lineNumToNodeId.get(j.target) ?? null,
            kind: j.kind,
            groupId: j.groupId,
            color: j.color,
          });
        }
      }
      for (const ji of l.jumpsIn) {
        const fromNodeId = ji.fromLineNum !== null ? (lineNumToNodeId.get(ji.fromLineNum) ?? null) : null;
        const key = `${ji.kind}:${ji.fromLineNum ?? ji.fromIndex}`;
        if (!inSeen.has(key)) {
          inSeen.add(key);
          node.incomingJumps.push({
            fromLineNum: ji.fromLineNum,
            fromNodeId,
            kind: ji.kind,
            groupId: ji.groupId,
            color: ji.color,
          });
        }
      }
    }
  }

  return nodes;
}

function peekNextNonCommentRole(lines: AnalyzedLine[], startIdx: number): NodeRole | null {
  for (let i = startIdx; i < lines.length; i++) {
    const l = lines[i];
    if (l.raw.trim().length === 0 || l.role === 'comment') continue;
    return l.role;
  }
  return null;
}

function inferNodeTitle(role: NodeRole, firstLine: AnalyzedLine, nodeIndex: number): string {
  if (nodeIndex === 0 && role === 'init') {
    return '初期設定・画面準備';
  }
  switch (role) {
    case 'init':
      return '初期設定';
    case 'loop':
      return 'メインループ';
    case 'graphics':
      return '描画・画面表示';
    case 'control':
      return '条件分岐・制御';
    case 'subroutine':
      return firstLine.lineNum !== null ? `サブルーチン (${firstLine.lineNum}〜)` : 'サブルーチン';
    case 'data':
      return 'DATA・データ定義';
    case 'io_sound':
      return '入力・サウンド処理';
    case 'calc':
      return '変数・計算処理';
  }
}
