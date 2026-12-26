import {
  findMsxBiosByAddress,
  findMsxBiosByName,
  parseAsmNumberLiteral,
  stripAsmComment,
} from './asmDocs';
import { JUMP_PALETTE, type RoleMeta } from './codeAnalyzer';

export type AsmLineRole =
  | 'transfer'
  | 'alu'
  | 'control'
  | 'io_bios'
  | 'data'
  | 'directive'
  | 'comment';

export type AsmNodeRole =
  | 'directive'
  | 'subroutine'
  | 'loop'
  | 'io_bios'
  | 'data'
  | 'transfer'
  | 'alu'
  | 'control';

export const ASM_LINE_ROLE_META: Record<AsmLineRole, RoleMeta> = {
  transfer: {
    label: '転送・スタック',
    shortLabel: '転送',
    color: '#3ee4ff',
    bg: 'rgba(62, 228, 255, 0.14)',
    border: '#3ee4ff',
  },
  alu: {
    label: '演算・比較',
    shortLabel: '演算',
    color: '#7da8ff',
    bg: 'rgba(125, 168, 255, 0.14)',
    border: '#7da8ff',
  },
  control: {
    label: '分岐・呼出',
    shortLabel: '分岐',
    color: '#ffd94a',
    bg: 'rgba(255, 217, 74, 0.15)',
    border: '#ffd94a',
  },
  io_bios: {
    label: 'BIOS / I/O',
    shortLabel: 'BIOS',
    color: '#ff6ba9',
    bg: 'rgba(255, 107, 169, 0.16)',
    border: '#ff6ba9',
  },
  data: {
    label: 'データ定義',
    shortLabel: 'DATA',
    color: '#c78bff',
    bg: 'rgba(199, 139, 255, 0.16)',
    border: '#c78bff',
  },
  directive: {
    label: '疑似命令',
    shortLabel: '疑似',
    color: '#42e685',
    bg: 'rgba(66, 230, 133, 0.14)',
    border: '#42e685',
  },
  comment: {
    label: 'コメント',
    shortLabel: '注釈',
    color: '#9db4e8',
    bg: 'rgba(157, 180, 232, 0.10)',
    border: '#6d88c9',
  },
};

export const ASM_NODE_ROLE_META: Record<AsmNodeRole, RoleMeta> = {
  directive: {
    label: '配置・定数定義',
    shortLabel: '設定',
    color: '#42e685',
    bg: 'rgba(66, 230, 133, 0.14)',
    border: '#42e685',
  },
  subroutine: {
    label: 'サブルーチン',
    shortLabel: 'サブ',
    color: '#ff8a5b',
    bg: 'rgba(255, 138, 91, 0.16)',
    border: '#ff8a5b',
  },
  loop: {
    label: 'ループ処理',
    shortLabel: 'ループ',
    color: '#ffbe3d',
    bg: 'rgba(255, 190, 61, 0.16)',
    border: '#ffbe3d',
  },
  io_bios: ASM_LINE_ROLE_META.io_bios,
  data: ASM_LINE_ROLE_META.data,
  transfer: ASM_LINE_ROLE_META.transfer,
  alu: ASM_LINE_ROLE_META.alu,
  control: ASM_LINE_ROLE_META.control,
};

export type AsmJumpKind = 'JP' | 'JR' | 'CALL' | 'DJNZ';

export interface AsmJumpRef {
  targetLabel: string;
  kind: AsmJumpKind;
  groupId: number;
  color: string;
}

export interface AsmIncomingJumpRef {
  fromIndex: number;
  fromLabel: string | null;
  kind: AsmJumpKind;
  groupId: number;
  color: string;
}

export interface AnalyzedAsmLine {
  index: number;
  raw: string;
  labelDef: string | null;
  mnemonic: string | null;
  operands: string;
  role: AsmLineRole;
  biosName: string | null;
  jumpsOut: AsmJumpRef[];
  jumpsIn: AsmIncomingJumpRef[];
  jumpGroupIds: number[];
  isCommentOnly: boolean;
  commentText: string;
}

export interface AsmRoleNode {
  id: string;
  role: AsmNodeRole;
  roleLabel: string;
  title: string;
  labelName: string | null;
  startIndex: number;
  endIndex: number;
  lines: AnalyzedAsmLine[];
  outgoingJumps: Array<{
    targetLabel: string;
    targetNodeId: string | null;
    kind: AsmJumpKind;
    groupId: number;
    color: string;
  }>;
  incomingJumps: Array<{
    fromIndex: number;
    fromLabel: string | null;
    fromNodeId: string | null;
    kind: AsmJumpKind;
    groupId: number;
    color: string;
  }>;
}

export interface AsmProgramAnalysis {
  lines: AnalyzedAsmLine[];
  equMap: Map<string, number>;
  labelToIndex: Map<string, number>;
  targetToGroupId: Map<string, number>;
  nodes: AsmRoleNode[];
}

const TRANSFER_MNEMONICS = new Set([
  'LD',
  'PUSH',
  'POP',
  'EX',
  'EXX',
  'LDI',
  'LDIR',
  'LDD',
  'LDDR',
]);

const ALU_MNEMONICS = new Set([
  'ADD',
  'ADC',
  'SUB',
  'SBC',
  'AND',
  'OR',
  'XOR',
  'CP',
  'CPI',
  'CPIR',
  'CPD',
  'CPDR',
  'INC',
  'DEC',
  'DAA',
  'CPL',
  'NEG',
  'CCF',
  'SCF',
  'RLCA',
  'RLA',
  'RRCA',
  'RRA',
  'RLC',
  'RL',
  'RRC',
  'RR',
  'SLA',
  'SRA',
  'SRL',
  'SLL',
  'RLD',
  'RRD',
  'BIT',
  'SET',
  'RES',
]);

const CONTROL_MNEMONICS = new Set([
  'JP',
  'JR',
  'CALL',
  'RET',
  'RETI',
  'RETN',
  'DJNZ',
  'RST',
  'HALT',
  'NOP',
]);

const IO_MNEMONICS = new Set([
  'IN',
  'INI',
  'INIR',
  'IND',
  'INDR',
  'OUT',
  'OUTI',
  'OTIR',
  'OUTD',
  'OTDR',
  'DI',
  'EI',
  'IM',
]);

const DATA_MNEMONICS = new Set(['DB', 'DEFB', 'DM', 'DEFM', 'DW', 'DEFW', 'DS', 'DEFS']);

const DIRECTIVE_MNEMONICS = new Set([
  'ORG',
  'EQU',
  'END',
  'INCLUDE',
  'PHASE',
  'DEPHASE',
  'OUTPUT',
  'FNAME',
  'BINSAVE',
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

const ALL_KNOWN_MNEMONICS = new Set([
  ...TRANSFER_MNEMONICS,
  ...ALU_MNEMONICS,
  ...CONTROL_MNEMONICS,
  ...IO_MNEMONICS,
  ...DATA_MNEMONICS,
  ...DIRECTIVE_MNEMONICS,
]);

const JUMP_CONDITION_CODES = new Set(['NZ', 'Z', 'NC', 'C', 'PO', 'PE', 'P', 'M']);

interface ParsedAsmParts {
  labelDef: string | null;
  mnemonic: string | null;
  operands: string;
  isCommentOnly: boolean;
  commentText: string;
}

function parseAsmLineParts(raw: string): ParsedAsmParts {
  const semiIdx = raw.indexOf(';');
  const code = stripAsmComment(raw).trim();
  const commentText =
    semiIdx >= 0
      ? raw
          .slice(semiIdx + 1)
          .replace(/^[=\-*#\s]+|[=\-*#\s]+$/g, '')
          .trim()
      : '';

  if (!code) {
    return {
      labelDef: null,
      mnemonic: null,
      operands: '',
      isCommentOnly: semiIdx >= 0,
      commentText,
    };
  }

  // Handle "NAME EQU VALUE" (without colon)
  const equMatch = code.match(/^([A-Za-z_.@?][A-Za-z0-9_.@?$]*)\s+(EQU)\s+(.+)$/i);
  if (equMatch) {
    return {
      labelDef: equMatch[1].toUpperCase(),
      mnemonic: 'EQU',
      operands: equMatch[3].trim(),
      isCommentOnly: false,
      commentText,
    };
  }

  let labelDef: string | null = null;
  let rest = code;

  // Label with colon: "START: LD HL, MSG" or "START:"
  const colonMatch = rest.match(/^([A-Za-z_.@?][A-Za-z0-9_.@?$]*):\s*(.*)$/);
  if (colonMatch) {
    labelDef = colonMatch[1].toUpperCase();
    rest = colonMatch[2].trim();
  }

  if (!rest) {
    return {
      labelDef,
      mnemonic: null,
      operands: '',
      isCommentOnly: false,
      commentText,
    };
  }

  const tokens = rest.split(/\s+/);
  const firstUpper = tokens[0].toUpperCase();

  // If no colon label yet, check for colon-less label followed by known mnemonic/directive (e.g. "MSG DB 'HI'")
  if (!labelDef && !ALL_KNOWN_MNEMONICS.has(firstUpper) && tokens.length >= 2) {
    const secondUpper = tokens[1].toUpperCase();
    if (ALL_KNOWN_MNEMONICS.has(secondUpper)) {
      labelDef = firstUpper;
      const idx = rest.indexOf(tokens[1], tokens[0].length);
      const operands = idx >= 0 ? rest.slice(idx + tokens[1].length).trim() : '';
      return {
        labelDef,
        mnemonic: secondUpper,
        operands,
        isCommentOnly: false,
        commentText,
      };
    }
  }

  const operands = rest.slice(tokens[0].length).trim();
  return {
    labelDef,
    mnemonic: firstUpper,
    operands,
    isCommentOnly: false,
    commentText,
  };
}

function detectBiosCallName(
  mnemonic: string | null,
  operands: string,
  equMap: Map<string, number>
): string | null {
  if (!mnemonic || !operands) return null;
  if (mnemonic !== 'CALL' && mnemonic !== 'JP' && mnemonic !== 'EQU') return null;

  const parts = operands.split(',').map((p) => p.trim());
  const target = parts[parts.length - 1];
  if (!target || target.startsWith('(') || target.startsWith('[')) return null;

  const num = parseAsmNumberLiteral(target);
  if (num !== null) {
    const doc = findMsxBiosByAddress(num);
    return doc ? doc.name : null;
  }

  const upper = target.toUpperCase();
  if (equMap.has(upper)) {
    const doc = findMsxBiosByAddress(equMap.get(upper)!);
    return doc ? doc.name : null;
  }

  const byName = findMsxBiosByName(upper);
  return byName ? byName.name : null;
}

function classifyAsmLineRole(
  mnemonic: string | null,
  biosName: string | null,
  labelDef: string | null
): AsmLineRole {
  if (!mnemonic) {
    return labelDef ? 'control' : 'comment';
  }
  if (mnemonic === 'EQU') {
    return biosName ? 'io_bios' : 'directive';
  }
  if (DIRECTIVE_MNEMONICS.has(mnemonic)) return 'directive';
  if (DATA_MNEMONICS.has(mnemonic)) return 'data';
  if (IO_MNEMONICS.has(mnemonic)) return 'io_bios';
  if (biosName && (mnemonic === 'CALL' || mnemonic === 'JP')) return 'io_bios';
  if (TRANSFER_MNEMONICS.has(mnemonic)) return 'transfer';
  if (ALU_MNEMONICS.has(mnemonic)) return 'alu';
  if (CONTROL_MNEMONICS.has(mnemonic)) return 'control';
  return 'comment';
}

function extractJumpTargetLabel(
  mnemonic: string | null,
  operands: string
): { kind: AsmJumpKind; targetLabel: string } | null {
  if (!mnemonic || !operands) return null;
  if (mnemonic !== 'JP' && mnemonic !== 'JR' && mnemonic !== 'CALL' && mnemonic !== 'DJNZ') {
    return null;
  }

  const parts = operands.split(',').map((p) => p.trim());
  let rawTarget = parts[0];
  if (parts.length >= 2 && JUMP_CONDITION_CODES.has(parts[0].toUpperCase())) {
    rawTarget = parts[1];
  }
  if (!rawTarget || rawTarget.startsWith('(') || rawTarget.startsWith('[')) return null;
  // Ignore pure numeric literals (e.g. CALL &H00A2)
  if (parseAsmNumberLiteral(rawTarget) !== null) return null;
  if (!/^[A-Za-z_.@?][A-Za-z0-9_.@?$]*$/.test(rawTarget)) return null;

  return {
    kind: mnemonic as AsmJumpKind,
    targetLabel: rawTarget.toUpperCase(),
  };
}

export function analyzeAsmProgram(source: string): AsmProgramAnalysis {
  const rawLines = source.split(/\r?\n/);
  const equMap = new Map<string, number>();
  const labelToIndex = new Map<string, number>();
  const targetToGroupId = new Map<string, number>();

  // Pass 1: Parse basic structure & collect EQU values + label definitions
  const parsedList = rawLines.map((raw) => parseAsmLineParts(raw));

  for (let i = 0; i < parsedList.length; i++) {
    const p = parsedList[i];
    if (p.mnemonic === 'EQU' && p.labelDef) {
      const val = parseAsmNumberLiteral(p.operands);
      if (val !== null) {
        equMap.set(p.labelDef, val);
      }
    } else if (p.labelDef && !labelToIndex.has(p.labelDef)) {
      labelToIndex.set(p.labelDef, i);
    }
  }

  // Pass 2: Build AnalyzedAsmLine array
  const lines: AnalyzedAsmLine[] = parsedList.map((p, index) => {
    const biosName = detectBiosCallName(p.mnemonic, p.operands, equMap);
    const role = classifyAsmLineRole(p.mnemonic, biosName, p.labelDef);
    return {
      index,
      raw: rawLines[index],
      labelDef: p.labelDef,
      mnemonic: p.mnemonic,
      operands: p.operands,
      role,
      biosName,
      jumpsOut: [],
      jumpsIn: [],
      jumpGroupIds: [],
      isCommentOnly: p.isCommentOnly,
      commentText: p.commentText,
    };
  });

  // Pass 3: Extract label jumps (JP / JR / CALL / DJNZ) and assign group colors
  const callTargetIndices = new Set<number>();
  const backwardLoopTargets = new Set<number>();

  let nextGroupId = 0;
  const getGroupId = (label: string): number => {
    const existing = targetToGroupId.get(label);
    if (existing !== undefined) return existing;
    const id = nextGroupId++;
    targetToGroupId.set(label, id);
    return id;
  };

  // Track nearest preceding label for each line to display nice "fromLabel" names
  let activeLabel: string | null = null;
  const enclosingLabelAtLine: Array<string | null> = new Array(lines.length).fill(null);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.labelDef && l.mnemonic !== 'EQU') {
      activeLabel = l.labelDef;
    }
    enclosingLabelAtLine[i] = activeLabel;
  }

  for (const line of lines) {
    const jump = extractJumpTargetLabel(line.mnemonic, line.operands);
    if (!jump) continue;
    const targetIdx = labelToIndex.get(jump.targetLabel);
    if (targetIdx === undefined) continue;

    const groupId = getGroupId(jump.targetLabel);
    const color = JUMP_PALETTE[groupId % JUMP_PALETTE.length];

    line.jumpsOut.push({
      targetLabel: jump.targetLabel,
      kind: jump.kind,
      groupId,
      color,
    });
    if (!line.jumpGroupIds.includes(groupId)) {
      line.jumpGroupIds.push(groupId);
    }

    const targetLine = lines[targetIdx];
    targetLine.jumpsIn.push({
      fromIndex: line.index,
      fromLabel: enclosingLabelAtLine[line.index],
      kind: jump.kind,
      groupId,
      color,
    });
    if (!targetLine.jumpGroupIds.includes(groupId)) {
      targetLine.jumpGroupIds.push(groupId);
    }

    if (jump.kind === 'CALL') {
      callTargetIndices.add(targetIdx);
    }
    if ((jump.kind === 'JR' || jump.kind === 'JP' || jump.kind === 'DJNZ') && targetIdx <= line.index) {
      backwardLoopTargets.add(targetIdx);
    }
  }

  // Pass 4: Build Role Nodes
  const nodes = buildAsmRoleNodes(lines, callTargetIndices, backwardLoopTargets);

  return {
    lines,
    equMap,
    labelToIndex,
    targetToGroupId,
    nodes,
  };
}

function inferAsmNodeRole(
  nodeLines: AnalyzedAsmLine[],
  startIndex: number,
  callTargetIndices: Set<number>,
  backwardLoopTargets: Set<number>
): AsmNodeRole {
  const codeLines = nodeLines.filter((l) => l.raw.trim().length > 0 && !l.isCommentOnly);
  if (codeLines.length === 0) return 'directive';

  // If all code lines are ORG/EQU/END
  if (codeLines.every((l) => l.mnemonic === 'ORG' || l.mnemonic === 'EQU' || l.mnemonic === 'END')) {
    return 'directive';
  }

  // If all code lines are DB/DW/DS (or label + data)
  const dataCount = codeLines.filter((l) => l.role === 'data').length;
  if (dataCount > 0 && dataCount >= codeLines.length * 0.6) {
    return 'data';
  }

  // Check if this label is jumped backward to (loop)
  const firstCodeIdx = codeLines[0].index;
  if (backwardLoopTargets.has(startIndex) || backwardLoopTargets.has(firstCodeIdx)) {
    return 'loop';
  }

  // Check if called via CALL or ends with RET
  const hasRet = codeLines.some(
    (l) => l.mnemonic === 'RET' || l.mnemonic === 'RETI' || l.mnemonic === 'RETN'
  );
  if (callTargetIndices.has(startIndex) || callTargetIndices.has(firstCodeIdx)) {
    return 'subroutine';
  }

  // Dominant instruction role
  const counts: Record<AsmLineRole, number> = {
    transfer: 0,
    alu: 0,
    control: 0,
    io_bios: 0,
    data: 0,
    directive: 0,
    comment: 0,
  };
  for (const l of codeLines) {
    counts[l.role]++;
  }

  if (counts.io_bios > 0 && counts.io_bios >= codeLines.length * 0.4) {
    return 'io_bios';
  }
  if (hasRet) {
    return 'subroutine';
  }
  if (counts.alu >= counts.transfer && counts.alu >= counts.control && counts.alu > 0) {
    return 'alu';
  }
  if (counts.control > counts.transfer && counts.control > 0) {
    return 'control';
  }
  return 'transfer';
}

function inferAsmNodeTitle(
  role: AsmNodeRole,
  labelName: string | null,
  nodeLines: AnalyzedAsmLine[],
  nodeIndex: number
): string {
  const firstComment = nodeLines.find((l) => l.isCommentOnly && l.commentText.length > 0)?.commentText;
  const orgLine = nodeLines.find((l) => l.mnemonic === 'ORG');

  if (role === 'directive') {
    if (orgLine) {
      return `ORG ${orgLine.operands} / 定数定義`;
    }
    return nodeIndex === 0 ? 'ヘッダ・定数定義 (EQU)' : '疑似命令セクション';
  }

  if (labelName) {
    switch (role) {
      case 'loop':
        return `${labelName}: ループ処理`;
      case 'subroutine':
        return `${labelName}: サブルーチン / 処理`;
      case 'data':
        return `${labelName}: データテーブル`;
      case 'io_bios':
        return `${labelName}: BIOS / I/O 処理`;
      default:
        return `${labelName}: ${ASM_NODE_ROLE_META[role].label}`;
    }
  }

  if (firstComment) {
    return firstComment.slice(0, 28);
  }
  return ASM_NODE_ROLE_META[role].label;
}

function buildAsmRoleNodes(
  lines: AnalyzedAsmLine[],
  callTargetIndices: Set<number>,
  backwardLoopTargets: Set<number>
): AsmRoleNode[] {
  const hasAnyContent = lines.some((l) => l.raw.trim().length > 0);
  if (!hasAnyContent) return [];

  interface DraftAsmNode {
    labelName: string | null;
    startIndex: number;
    endIndex: number;
    lines: AnalyzedAsmLine[];
    isDirectiveBlock: boolean;
  }

  const drafts: DraftAsmNode[] = [];
  let current: DraftAsmNode | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.raw.trim();

    if (trimmed.length === 0) {
      if (current) {
        current.lines.push(line);
        current.endIndex = i;
      }
      continue;
    }

    const isOrg = line.mnemonic === 'ORG';
    const isEqu = line.mnemonic === 'EQU';
    const isLabelStart = Boolean(line.labelDef && !isEqu);
    const isDirectiveLine = isOrg || isEqu || line.mnemonic === 'END';

    let shouldSplit = false;
    if (!current) {
      shouldSplit = true;
    } else if (isOrg) {
      // Split on ORG unless the current block is just leading comments before the first ORG
      const hasCodeBefore = current.lines.some((l) => l.raw.trim().length > 0 && !l.isCommentOnly);
      if (hasCodeBefore) shouldSplit = true;
    } else if (isLabelStart) {
      shouldSplit = true;
    } else if (current.isDirectiveBlock && !isDirectiveLine && !line.isCommentOnly) {
      // Transition from ORG/EQU header into executable code without a label
      shouldSplit = true;
    }

    if (shouldSplit) {
      current = {
        labelName: isLabelStart ? line.labelDef : null,
        startIndex: i,
        endIndex: i,
        lines: [line],
        isDirectiveBlock: isDirectiveLine || line.isCommentOnly,
      };
      drafts.push(current);
    } else if (current) {
      current.lines.push(line);
      current.endIndex = i;
      if (!isDirectiveLine && !line.isCommentOnly) {
        current.isDirectiveBlock = false;
      }
    }
  }

  // Build final AsmRoleNode objects
  const nodes: AsmRoleNode[] = drafts.map((d, idx) => {
    const role = inferAsmNodeRole(d.lines, d.startIndex, callTargetIndices, backwardLoopTargets);
    const title = inferAsmNodeTitle(role, d.labelName, d.lines, idx);
    return {
      id: `asm-node-${idx}`,
      role,
      roleLabel: ASM_NODE_ROLE_META[role].label,
      title,
      labelName: d.labelName,
      startIndex: d.startIndex,
      endIndex: d.endIndex,
      lines: d.lines,
      outgoingJumps: [],
      incomingJumps: [],
    };
  });

  // Map labels and line indices to node IDs
  const labelToNodeId = new Map<string, string>();
  const lineIndexToNodeId = new Map<number, string>();
  for (const node of nodes) {
    for (const l of node.lines) {
      lineIndexToNodeId.set(l.index, node.id);
      if (l.labelDef && l.mnemonic !== 'EQU' && !labelToNodeId.has(l.labelDef)) {
        labelToNodeId.set(l.labelDef, node.id);
      }
    }
  }

  for (const node of nodes) {
    const outSeen = new Set<string>();
    const inSeen = new Set<string>();
    for (const l of node.lines) {
      for (const j of l.jumpsOut) {
        const key = `${j.kind}:${j.targetLabel}`;
        if (!outSeen.has(key)) {
          outSeen.add(key);
          node.outgoingJumps.push({
            targetLabel: j.targetLabel,
            targetNodeId: labelToNodeId.get(j.targetLabel) ?? null,
            kind: j.kind,
            groupId: j.groupId,
            color: j.color,
          });
        }
      }
      for (const ji of l.jumpsIn) {
        const fromNodeId = lineIndexToNodeId.get(ji.fromIndex) ?? null;
        const key = `${ji.kind}:${ji.fromLabel ?? ji.fromIndex}`;
        if (!inSeen.has(key)) {
          inSeen.add(key);
          node.incomingJumps.push({
            fromIndex: ji.fromIndex,
            fromLabel: ji.fromLabel,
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
