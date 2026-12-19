import {
  analyzeBasicProgram,
  LINE_ROLE_META,
  LineRole,
  NODE_ROLE_META,
  ProgramAnalysis,
  RoleNode,
} from './codeAnalyzer';
import {
  analyzeAsmProgram,
  ASM_LINE_ROLE_META,
  ASM_NODE_ROLE_META,
  AsmLineRole,
  AsmProgramAnalysis,
  AsmRoleNode,
} from './asmAnalyzer';
import { findCommandDocByKeyword, tokenizeBasicLineForDocs } from './commands';
import {
  decodeBasicBuffer,
  decodeTextBuffer,
  formatHex16,
  VirtualBinFile,
} from './virtualDisk';

export type DatViewMode = 'hex' | 'text';
export type DatProgramLang = 'basic' | 'asm' | null;

export interface DatEditorHost {
  listFiles(): VirtualBinFile[];
  getFile(name: string): VirtualBinFile | undefined;
  saveFile(name: string, bytes: Uint8Array, relativePath?: string): VirtualBinFile;
  onOpenVirtualDisk(): void;
  onCreateDemoBin(): void;
  onToast(msg: string, kind: 'info' | 'success' | 'warn' | 'error'): void;
  onStatusChanged(): void;
  onInspectLine?(lang: 'basic' | 'asm', lineText: string, col?: number): void;
  onClickFeedback?(): void;
}

const BYTES_PER_ROW = 16;
const ROWS_PER_PAGE = 32;
const BYTES_PER_PAGE = BYTES_PER_ROW * ROWS_PER_PAGE; // 512 bytes per page
const LINE_HEIGHT_PX = 21.7;

function hex2(n: number): string {
  return (n & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

function hexOffset(n: number): string {
  return Math.max(0, n).toString(16).toUpperCase().padStart(n > 0xffff ? 5 : 4, '0');
}

function isLikelyTextFile(file: VirtualBinFile): boolean {
  if (file.fileKind === 'text' || file.fileKind === 'bas') return true;
  if (file.hasMsxHeader) return false;
  if (/\.(BIN|ROM|SC[0-8A-C]|SR[5-8A-C]|GE[5-8A-C]|GRP|PIC|SPR|CHR|MUS|BGM|MGS|OVL|COM|OBJ|ML|MAP)$/i.test(file.name)) {
    return false;
  }
  const sampleLen = Math.min(file.bytes.length, 512);
  if (sampleLen === 0) return true;
  let printable = 0;
  let binaryCtrl = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = file.bytes[i];
    if (b === 0x1a) break; // MSX-DOS EOF
    if (b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b <= 0x7e) || b >= 0x80) {
      printable++;
    } else if (b === 0x00 || b < 0x07 || (b > 0x0d && b < 0x20)) {
      binaryCtrl++;
    }
  }
  return binaryCtrl === 0 && printable > 0;
}

const BASIC_LINE_RE = /^\s*\d{1,5}(?:\s+[A-Za-z?'_:]|[A-Za-z?'_])/;
const BASIC_KW_RE =
  /\b(PRINT|GOTO|GOSUB|SCREEN|FOR|NEXT|IF|THEN|ELSE|DEFUSR|DEFINT|DEFSNG|DEFSTR|BLOAD|BSAVE|PUT\s*SPRITE|COLOR|LOCATE|DATA|READ|RESTORE|REM|RETURN|POKE|VPOKE|PLAY|SOUND|CLS|LINE|CIRCLE|COPY|PAINT|DRAW|DIM|INPUT|OPEN|CLOSE|END|STOP|RUN|MERGE|LOAD|CALL|OUT|VDP|STICK|STRIG|PAD)\b/i;
const ASM_DIRECTIVE_RE =
  /^\s*(?:[A-Za-z_.$?][A-Za-z0-9_.$?]*:?\s+)?(ORG|EQU|DB|DW|DS|DEFB|DEFW|DEFS|DEFM|END|INCLUDE|MACRO|ENDM)\b/i;
const ASM_MNEMONIC_RE =
  /^\s*(?:[A-Za-z_.$?][A-Za-z0-9_.$?]*:\s*)?(LD|LDI|LDIR|LDD|LDDR|PUSH|POP|EX|EXX|ADD|ADC|SUB|SBC|AND|OR|XOR|CP|INC|DEC|RLCA|RRCA|RLA|RRA|RLC|RRC|RL|RR|SLA|SRA|SRL|BIT|SET|RES|JP|JR|DJNZ|CALL|RET|RETI|RETN|RST|IN|OUT|INI|INIR|OUTI|OTIR|NOP|HALT|DI|EI|IM|DAA|CPL|NEG|CCF|SCF)\b(?:\s|$|;)/i;

export function detectDatProgramLang(file: VirtualBinFile, decodedText: string): DatProgramLang {
  if (!isLikelyTextFile(file)) return null;
  if (file.fileKind === 'bas' || /\.BAS$/i.test(file.name)) return 'basic';
  if (/\.(ASM|Z80|MAC|INC|S)$/i.test(file.name)) return 'asm';

  const rawLines = decodedText.split(/\r?\n/);
  const nonEmpty: string[] = [];
  for (const line of rawLines) {
    const t = line.trim();
    if (t.length > 0) {
      nonEmpty.push(t);
      if (nonEmpty.length >= 80) break;
    }
  }
  if (nonEmpty.length === 0) return null;

  let numberedLines = 0;
  let basicKwLines = 0;
  let asmDirectiveLines = 0;
  let asmMnemonicLines = 0;
  let asmLabelLines = 0;

  for (const line of nonEmpty) {
    if (BASIC_LINE_RE.test(line)) {
      numberedLines++;
      if (BASIC_KW_RE.test(line) || line.includes('=') || line.includes('?')) {
        basicKwLines++;
      }
    } else if (BASIC_KW_RE.test(line) && !line.startsWith(';')) {
      basicKwLines++;
    }

    if (ASM_DIRECTIVE_RE.test(line)) {
      asmDirectiveLines++;
    } else if (ASM_MNEMONIC_RE.test(line)) {
      asmMnemonicLines++;
    } else if (/^[A-Za-z_][A-Za-z0-9_]*:\s*(?:;.*)?$/.test(line)) {
      asmLabelLines++;
    }
  }

  const total = nonEmpty.length;
  const basicScore = numberedLines * 2 + basicKwLines;
  const asmHits = asmDirectiveLines + asmMnemonicLines;
  const asmScore = asmDirectiveLines * 2 + asmMnemonicLines * 2 + asmLabelLines;

  const isBasic =
    numberedLines >= 2 ||
    (numberedLines >= 1 && basicKwLines >= 1) ||
    (numberedLines / total >= 0.4 && total >= 2);
  const isAsm =
    (asmHits >= 3 && asmScore >= 6) ||
    (asmHits >= 2 && asmHits / total >= 0.35);

  if (isBasic && isAsm) {
    return basicScore >= asmScore ? 'basic' : 'asm';
  }
  if (isBasic) return 'basic';
  if (isAsm) return 'asm';
  return null;
}

function encodeTextToBytes(text: string): Uint8Array {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r\n');
  return new TextEncoder().encode(normalized);
}

export class DatEditorController {
  private container: HTMLElement;
  private host: DatEditorHost;

  private fileSelect: HTMLSelectElement;
  private fileChipsEl: HTMLElement;
  private btnModeHex: HTMLButtonElement;
  private btnModeText: HTMLButtonElement;
  private btnSaveDisk: HTMLButtonElement;
  private btnRevert: HTMLButtonElement;
  private metaBarEl: HTMLElement;
  private emptyStateEl: HTMLElement;
  private hexWrapEl: HTMLElement;
  private hexBodyEl: HTMLElement;
  private hexPageInfoEl: HTMLElement;
  private btnPrevPage: HTMLButtonElement;
  private btnNextPage: HTMLButtonElement;
  private jumpInputEl: HTMLInputElement;
  private btnJumpGo: HTMLButtonElement;
  private inspectorEl: HTMLElement;
  private textWrapEl: HTMLElement;
  private colorLegendEl: HTMLElement;
  private textEditorContainerEl: HTMLElement;
  private lineGutterEl: HTMLElement;
  private highlightLayerEl: HTMLElement;
  private textAreaEl: HTMLTextAreaElement;
  private nodeViewEl: HTMLElement;
  private textStatsEl: HTMLElement;

  private selectedFileName: string | null = null;
  private viewMode: DatViewMode = 'hex';
  private programLang: DatProgramLang = null;
  private colorCodingEnabled = false;
  private nodeViewEnabled = false;
  private activeCursorLineIdx = 0;
  private editingNodeId: string | null = null;
  private editingNodeTargetLine: number | null = null;
  private editingNodeTargetCol: number | null = null;
  private highlightedNodeId: string | null = null;
  private basicAnalysis: ProgramAnalysis | null = null;
  private asmAnalysis: AsmProgramAnalysis | null = null;

  private workingBytes: Uint8Array = new Uint8Array(0);
  private originalBytes: Uint8Array = new Uint8Array(0);
  private modifiedOffsets = new Set<number>();
  private textDirty = false;
  private currentPage = 0;
  private selectedOffset = 0;
  private dirty = false;

  constructor(container: HTMLElement, host: DatEditorHost) {
    this.container = container;
    this.host = host;

    this.fileSelect = container.querySelector('#dat-file-select') as HTMLSelectElement;
    this.fileChipsEl = container.querySelector('#dat-file-chips') as HTMLElement;
    this.btnModeHex = container.querySelector('#dat-mode-hex') as HTMLButtonElement;
    this.btnModeText = container.querySelector('#dat-mode-text') as HTMLButtonElement;
    this.btnSaveDisk = container.querySelector('#dat-btn-save') as HTMLButtonElement;
    this.btnRevert = container.querySelector('#dat-btn-revert') as HTMLButtonElement;
    this.metaBarEl = container.querySelector('#dat-meta-bar') as HTMLElement;
    this.emptyStateEl = container.querySelector('#dat-empty-state') as HTMLElement;
    this.hexWrapEl = container.querySelector('#dat-hex-wrap') as HTMLElement;
    this.hexBodyEl = container.querySelector('#dat-hex-body') as HTMLElement;
    this.hexPageInfoEl = container.querySelector('#dat-page-info') as HTMLElement;
    this.btnPrevPage = container.querySelector('#dat-btn-prev') as HTMLButtonElement;
    this.btnNextPage = container.querySelector('#dat-btn-next') as HTMLButtonElement;
    this.jumpInputEl = container.querySelector('#dat-jump-input') as HTMLInputElement;
    this.btnJumpGo = container.querySelector('#dat-jump-go') as HTMLButtonElement;
    this.inspectorEl = container.querySelector('#dat-inspector') as HTMLElement;
    this.textWrapEl = container.querySelector('#dat-text-wrap') as HTMLElement;
    this.colorLegendEl = container.querySelector('#dat-color-legend') as HTMLElement;
    this.textEditorContainerEl = container.querySelector('#dat-text-editor-container') as HTMLElement;
    this.lineGutterEl = container.querySelector('#dat-line-gutter') as HTMLElement;
    this.highlightLayerEl = container.querySelector('#dat-highlight-layer') as HTMLElement;
    this.textAreaEl = container.querySelector('#dat-text-editor') as HTMLTextAreaElement;
    this.nodeViewEl = container.querySelector('#dat-node-view') as HTMLElement;
    this.textStatsEl = container.querySelector('#dat-text-stats') as HTMLElement;

    const btnEmptyDisk = container.querySelector('#dat-empty-open-disk') as HTMLButtonElement | null;
    const btnEmptyDemo = container.querySelector('#dat-empty-demo-bin') as HTMLButtonElement | null;
    btnEmptyDisk?.addEventListener('click', () => this.host.onOpenVirtualDisk());
    btnEmptyDemo?.addEventListener('click', () => this.host.onCreateDemoBin());

    this.bindEvents();
    this.refreshFileList();
  }

  private bindEvents(): void {
    this.fileSelect.addEventListener('change', () => {
      const next = this.fileSelect.value;
      if (next) {
        this.selectFile(next);
      }
    });

    this.btnModeHex.addEventListener('click', () => this.setViewMode('hex'));
    this.btnModeText.addEventListener('click', () => this.setViewMode('text'));
    this.btnSaveDisk.addEventListener('click', () => this.saveToVirtualDisk());
    this.btnRevert.addEventListener('click', () => this.revertChanges());

    this.btnPrevPage.addEventListener('click', () => {
      if (this.currentPage > 0) {
        this.currentPage--;
        this.selectedOffset = this.currentPage * BYTES_PER_PAGE;
        this.renderHexGrid();
      }
    });

    this.btnNextPage.addEventListener('click', () => {
      const totalPages = Math.max(1, Math.ceil(this.workingBytes.length / BYTES_PER_PAGE));
      if (this.currentPage + 1 < totalPages) {
        this.currentPage++;
        this.selectedOffset = this.currentPage * BYTES_PER_PAGE;
        this.renderHexGrid();
      }
    });

    const handleJump = () => {
      const raw = this.jumpInputEl.value.trim().replace(/^(&H|0x|\$)/i, '');
      if (!raw) return;
      const addr = parseInt(raw, 16);
      if (Number.isNaN(addr) || addr < 0) {
        this.host.onToast('16進数オフセットを入力してください（例: 0100）', 'warn');
        return;
      }
      if (this.workingBytes.length === 0) return;
      const clamped = Math.min(this.workingBytes.length - 1, addr);
      this.currentPage = Math.floor(clamped / BYTES_PER_PAGE);
      this.selectedOffset = clamped;
      this.renderHexGrid();
      const targetInput = this.hexBodyEl.querySelector<HTMLInputElement>(
        `input[data-offset="${clamped}"]`
      );
      targetInput?.focus();
      targetInput?.select();
    };

    this.btnJumpGo.addEventListener('click', handleJump);
    this.jumpInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleJump();
      }
    });

    this.textAreaEl.addEventListener('input', () => {
      this.textDirty = true;
      this.dirty = true;
      this.reanalyzeCurrentText();
      this.updateCursorLineFromTextarea(false);
      this.renderTextDecoration();
      this.updateTextStats();
      this.updateDirtyUi();
      this.host.onStatusChanged();
    });

    this.textAreaEl.addEventListener('scroll', () => {
      this.lineGutterEl.scrollTop = this.textAreaEl.scrollTop;
      this.highlightLayerEl.scrollTop = this.textAreaEl.scrollTop;
    });

    const handleCursorMove = (inspectDoc: boolean) => {
      const prev = this.activeCursorLineIdx;
      this.updateCursorLineFromTextarea(inspectDoc);
      if (prev !== this.activeCursorLineIdx && this.colorCodingEnabled && this.programLang) {
        this.renderColorCodingOverlay();
      }
    };

    this.textAreaEl.addEventListener('click', () => handleCursorMove(true));
    this.textAreaEl.addEventListener('mouseup', () => handleCursorMove(true));
    this.textAreaEl.addEventListener('keyup', () => handleCursorMove(true));

    this.textAreaEl.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        this.saveToVirtualDisk();
      }
    });

    this.hexWrapEl.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        this.saveToVirtualDisk();
      }
    });
  }

  public getSelectedFileName(): string | null {
    return this.selectedFileName;
  }

  public getViewMode(): DatViewMode {
    return this.viewMode;
  }

  public getProgramLang(): DatProgramLang {
    return this.programLang;
  }

  public supportsCodeFeatures(): boolean {
    return this.selectedFileName !== null && this.programLang !== null;
  }

  public getNodeCount(): number {
    if (this.programLang === 'basic') return this.basicAnalysis?.nodes.length ?? 0;
    if (this.programLang === 'asm') return this.asmAnalysis?.nodes.length ?? 0;
    return 0;
  }

  public setColorCoding(enabled: boolean): void {
    this.colorCodingEnabled = enabled;
    if (enabled && this.programLang !== null && this.viewMode === 'hex') {
      this.setViewMode('text');
      return;
    }
    this.renderTextDecoration();
  }

  public setNodeView(enabled: boolean): void {
    this.nodeViewEnabled = enabled;
    this.editingNodeId = null;
    this.highlightedNodeId = null;
    if (enabled && this.programLang !== null && this.viewMode === 'hex') {
      this.setViewMode('text');
      return;
    }
    this.renderTextDecoration();
  }

  public isDirty(): boolean {
    return this.dirty;
  }

  public getCurrentBytes(): Uint8Array {
    if (this.viewMode === 'text' && this.textDirty) {
      return encodeTextToBytes(this.textAreaEl.value);
    }
    return new Uint8Array(this.workingBytes);
  }

  public getStatusSummary(): { text: string; isDirty: boolean; hasFile: boolean } {
    if (!this.selectedFileName) {
      return { text: 'DAT 未選択', isDirty: false, hasFile: false };
    }
    const modeLabel =
      this.viewMode === 'hex'
        ? 'HEX'
        : this.programLang === 'basic'
          ? 'BAS'
          : this.programLang === 'asm'
            ? 'ASM'
            : 'TXT';
    const len = this.viewMode === 'text' && this.textDirty
      ? encodeTextToBytes(this.textAreaEl.value).length
      : this.workingBytes.length;
    const dirtyTag = this.dirty ? ' *未保存' : '';
    return {
      text: `${this.selectedFileName} (${len}B · ${modeLabel})${dirtyTag}`,
      isDirty: this.dirty,
      hasFile: true,
    };
  }

  public refreshFileList(): void {
    const files = this.host.listFiles();

    // Update <select>
    this.fileSelect.innerHTML = '';
    if (files.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '（仮想ディスクにファイルがありません）';
      this.fileSelect.appendChild(opt);
      this.fileSelect.disabled = true;
    } else {
      this.fileSelect.disabled = false;
      for (const f of files) {
        const opt = document.createElement('option');
        opt.value = f.name;
        opt.textContent = `${f.name} (${f.bytes.length}B)`;
        this.fileSelect.appendChild(opt);
      }
    }

    // Update quick file chips
    this.fileChipsEl.innerHTML = '';
    for (const f of files) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `dat-file-chip${f.name === this.selectedFileName ? ' active' : ''}`;
      chip.dataset.filename = f.name;
      const badge = document.createElement('span');
      badge.className = `dat-chip-kind dat-kind-${f.fileKind}`;
      badge.textContent =
        f.fileKind === 'bas'
          ? 'BAS'
          : f.fileKind === 'bin'
            ? 'BIN'
            : f.fileKind === 'text'
              ? 'TXT'
              : 'DAT';
      const label = document.createElement('span');
      label.textContent = f.name;
      chip.append(badge, label);
      chip.addEventListener('click', () => this.selectFile(f.name));
      this.fileChipsEl.appendChild(chip);
    }

    if (files.length === 0) {
      this.selectedFileName = null;
      this.programLang = null;
      this.basicAnalysis = null;
      this.asmAnalysis = null;
      this.editingNodeId = null;
      this.highlightedNodeId = null;
      this.workingBytes = new Uint8Array(0);
      this.originalBytes = new Uint8Array(0);
      this.modifiedOffsets.clear();
      this.dirty = false;
      this.textDirty = false;
      this.renderVisibility();
      this.host.onStatusChanged();
      return;
    }

    // Keep current selection if it still exists; otherwise pick the first .DAT/.MAP/.BIN or first file
    const stillExists = this.selectedFileName
      ? files.find((f) => f.name === this.selectedFileName)
      : undefined;

    if (stillExists) {
      this.fileSelect.value = stillExists.name;
      if (!this.dirty) {
        this.loadFileBuffer(stillExists, false);
      } else {
        this.renderMetaBar(stillExists);
      }
    } else {
      const preferred =
        files.find((f) => f.fileKind === 'data') ??
        files.find((f) => f.fileKind === 'bin') ??
        files[0];
      this.selectFile(preferred.name);
    }
  }

  public selectFile(name: string): void {
    const file = this.host.getFile(name);
    if (!file) return;
    this.selectedFileName = file.name;
    this.fileSelect.value = file.name;
    this.loadFileBuffer(file, true);

    // Highlight active chip
    for (const chip of Array.from(this.fileChipsEl.querySelectorAll<HTMLElement>('.dat-file-chip'))) {
      chip.classList.toggle('active', chip.dataset.filename === file.name);
    }
  }

  private decodeBufferForFile(file: VirtualBinFile): string {
    return file.fileKind === 'bas'
      ? decodeBasicBuffer(this.workingBytes)
      : decodeTextBuffer(this.workingBytes);
  }

  private loadFileBuffer(file: VirtualBinFile, autoDetectMode: boolean): void {
    this.originalBytes = new Uint8Array(file.bytes);
    this.workingBytes = new Uint8Array(file.bytes);
    this.modifiedOffsets.clear();
    this.dirty = false;
    this.textDirty = false;
    this.currentPage = 0;
    this.selectedOffset = 0;
    this.activeCursorLineIdx = 0;
    this.editingNodeId = null;
    this.highlightedNodeId = null;

    const textLikely = isLikelyTextFile(file);
    if (textLikely) {
      const decoded = this.decodeBufferForFile(file);
      this.programLang = detectDatProgramLang(file, decoded);
      this.textAreaEl.value = decoded;
    } else {
      this.programLang = null;
      this.basicAnalysis = null;
      this.asmAnalysis = null;
    }

    if (autoDetectMode) {
      this.viewMode = textLikely ? 'text' : 'hex';
    }

    this.renderVisibility();
    this.renderMetaBar(file);
    this.updateModeButtons();
    this.updateDirtyUi();

    if (this.viewMode === 'text') {
      if (!textLikely) {
        this.populateTextEditor(file);
      } else {
        this.textDirty = false;
        this.reanalyzeCurrentText();
        this.renderTextDecoration();
        this.updateTextStats();
      }
    } else {
      this.renderHexGrid();
    }

    this.host.onStatusChanged();
  }

  private populateTextEditor(file?: VirtualBinFile): void {
    const isBas = file?.fileKind === 'bas';
    const text = isBas
      ? decodeBasicBuffer(this.workingBytes)
      : decodeTextBuffer(this.workingBytes);
    this.textAreaEl.value = text;
    this.textDirty = false;
    this.programLang = file ? detectDatProgramLang(file, text) : null;
    this.reanalyzeCurrentText();
    this.renderTextDecoration();
    this.updateTextStats();
  }

  private reanalyzeCurrentText(): void {
    const file = this.selectedFileName ? this.host.getFile(this.selectedFileName) : undefined;
    if (file) {
      this.programLang = detectDatProgramLang(file, this.textAreaEl.value);
    }
    if (this.programLang === 'basic') {
      this.basicAnalysis = analyzeBasicProgram(this.textAreaEl.value);
      this.asmAnalysis = null;
    } else if (this.programLang === 'asm') {
      this.asmAnalysis = analyzeAsmProgram(this.textAreaEl.value);
      this.basicAnalysis = null;
    } else {
      this.basicAnalysis = null;
      this.asmAnalysis = null;
    }
  }

  public setViewMode(mode: DatViewMode): void {
    if (this.viewMode === mode) return;
    // Sync pending text edits into workingBytes before switching to HEX
    if (this.viewMode === 'text' && this.textDirty) {
      this.workingBytes = encodeTextToBytes(this.textAreaEl.value);
      this.recomputeModifiedOffsets();
      this.textDirty = false;
    }

    this.viewMode = mode;
    this.editingNodeId = null;
    this.highlightedNodeId = null;
    this.updateModeButtons();
    this.renderVisibility();

    if (mode === 'text') {
      const file = this.selectedFileName ? this.host.getFile(this.selectedFileName) : undefined;
      this.populateTextEditor(file);
      if (file) this.renderMetaBar(file);
    } else {
      const totalPages = Math.max(1, Math.ceil(this.workingBytes.length / BYTES_PER_PAGE));
      if (this.currentPage >= totalPages) {
        this.currentPage = 0;
      }
      this.renderHexGrid();
    }
    this.host.onStatusChanged();
  }

  public setByteAt(offset: number, value: number): boolean {
    if (offset < 0 || offset >= this.workingBytes.length) return false;
    const v = value & 0xff;
    this.workingBytes[offset] = v;
    if (offset < this.originalBytes.length && this.originalBytes[offset] === v) {
      this.modifiedOffsets.delete(offset);
    } else {
      this.modifiedOffsets.add(offset);
    }
    this.dirty = this.modifiedOffsets.size > 0 || this.workingBytes.length !== this.originalBytes.length;
    this.selectedOffset = offset;
    this.updateDirtyUi();
    this.updateInspector();
    this.host.onStatusChanged();
    return true;
  }

  public saveToVirtualDisk(): VirtualBinFile | null {
    if (!this.selectedFileName) {
      this.host.onToast('保存するファイルが選択されていません', 'warn');
      return null;
    }
    const existing = this.host.getFile(this.selectedFileName);
    const bytesToSave =
      this.viewMode === 'text' && this.textDirty
        ? encodeTextToBytes(this.textAreaEl.value)
        : new Uint8Array(this.workingBytes);

    const saved = this.host.saveFile(this.selectedFileName, bytesToSave, existing?.relativePath);
    this.originalBytes = new Uint8Array(saved.bytes);
    this.workingBytes = new Uint8Array(saved.bytes);
    this.modifiedOffsets.clear();
    this.dirty = false;
    this.textDirty = false;

    this.renderMetaBar(saved);
    this.updateDirtyUi();
    if (this.viewMode === 'hex') {
      this.renderHexGrid();
    } else {
      this.reanalyzeCurrentText();
      this.renderTextDecoration();
      this.updateTextStats();
    }
    this.host.onStatusChanged();
    this.host.onToast(
      `「${saved.name}」（${saved.bytes.length}B）を仮想ディスクへ反映しました`,
      'success'
    );
    return saved;
  }

  public revertChanges(): void {
    if (!this.selectedFileName) return;
    const file = this.host.getFile(this.selectedFileName);
    if (!file) return;
    this.loadFileBuffer(file, false);
    this.host.onToast(`「${file.name}」の変更を元に戻しました`, 'info');
  }

  private recomputeModifiedOffsets(): void {
    this.modifiedOffsets.clear();
    const minLen = Math.min(this.workingBytes.length, this.originalBytes.length);
    for (let i = 0; i < minLen; i++) {
      if (this.workingBytes[i] !== this.originalBytes[i]) {
        this.modifiedOffsets.add(i);
      }
    }
    for (let i = minLen; i < this.workingBytes.length; i++) {
      this.modifiedOffsets.add(i);
    }
  }

  private renderVisibility(): void {
    const hasFile = this.selectedFileName !== null;
    this.emptyStateEl.classList.toggle('hidden', hasFile);
    this.metaBarEl.classList.toggle('hidden', !hasFile);
    this.hexWrapEl.classList.toggle('hidden', !hasFile || this.viewMode !== 'hex');
    this.textWrapEl.classList.toggle('hidden', !hasFile || this.viewMode !== 'text');
    this.btnModeHex.disabled = !hasFile;
    this.btnModeText.disabled = !hasFile;
  }

  private updateModeButtons(): void {
    this.btnModeHex.classList.toggle('active', this.viewMode === 'hex');
    this.btnModeHex.setAttribute('aria-pressed', String(this.viewMode === 'hex'));
    this.btnModeText.classList.toggle('active', this.viewMode === 'text');
    this.btnModeText.setAttribute('aria-pressed', String(this.viewMode === 'text'));
  }

  private updateDirtyUi(): void {
    const hasFile = this.selectedFileName !== null;
    this.btnSaveDisk.disabled = !hasFile || !this.dirty;
    this.btnRevert.disabled = !hasFile || !this.dirty;
    this.btnSaveDisk.classList.toggle('is-dirty', this.dirty);
  }

  private renderMetaBar(file: VirtualBinFile): void {
    let kindLabel =
      file.fileKind === 'bas'
        ? 'MSX BASIC'
        : file.fileKind === 'bin'
          ? file.hasMsxHeader
            ? 'MSX BIN (0xFEヘッダ付)'
            : 'バイナリ'
          : file.fileKind === 'text'
            ? 'テキスト'
            : 'データ (.DAT)';

    if (this.programLang === 'basic' && file.fileKind !== 'bas') {
      kindLabel += ' (BASIC判定 · 色分け/ノード対応)';
    } else if (this.programLang === 'asm') {
      kindLabel += ' (Z80 ASM判定 · 色分け/ノード対応)';
    } else if (this.programLang === 'basic') {
      kindLabel += ' (色分け/ノード対応)';
    }

    const parts: string[] = [
      `<strong>${file.name}</strong>`,
      `サイズ: ${this.workingBytes.length.toLocaleString()} B (&H${hexOffset(this.workingBytes.length)})`,
      `種別: ${kindLabel}`,
    ];
    if (file.hasMsxHeader) {
      parts.push(
        `ヘッダ: ${formatHex16(file.startAddr)}〜${formatHex16(file.endAddr)} / 実行:${formatHex16(file.execAddr)}`
      );
    }
    this.metaBarEl.innerHTML = parts.join(' <span class="dat-meta-sep">|</span> ');
  }

  private updateTextStats(): void {
    const text = this.textAreaEl.value;
    const lines = text.length === 0 ? 0 : text.split('\n').length;
    const byteLen = encodeTextToBytes(text).length;
    const langTag =
      this.programLang === 'basic'
        ? ' · BASIC'
        : this.programLang === 'asm'
          ? ' · Z80 ASM'
          : '';
    this.textStatsEl.textContent = `${lines}行 · ${byteLen.toLocaleString()} B${langTag}${this.dirty ? ' · 未保存の変更あり' : ''}`;
  }

  // ---------- Program Color-Coding & Node View for DAT Text Files ----------

  private renderTextDecoration(): void {
    if (this.viewMode !== 'text') return;

    const canCode = this.programLang !== null;
    const showColor = canCode && this.colorCodingEnabled;
    const showNodes = canCode && this.nodeViewEnabled;

    this.buildColorLegend();
    this.colorLegendEl.classList.toggle('hidden', !showColor);
    this.textEditorContainerEl.classList.toggle('color-coded', showColor);
    this.textEditorContainerEl.classList.toggle('hidden', showNodes);
    this.nodeViewEl.classList.toggle('hidden', !showNodes);

    if (showNodes) {
      if (this.programLang === 'basic') {
        this.renderBasicNodeView();
      } else if (this.programLang === 'asm') {
        this.renderAsmNodeView();
      }
    } else {
      this.renderColorCodingOverlay();
    }
  }

  private buildColorLegend(): void {
    this.colorLegendEl.innerHTML = '';
    if (!this.programLang) return;

    if (this.programLang === 'asm') {
      const roles: AsmLineRole[] = [
        'transfer',
        'alu',
        'control',
        'io_bios',
        'data',
        'directive',
        'comment',
      ];
      for (const role of roles) {
        const meta = ASM_LINE_ROLE_META[role];
        const item = document.createElement('span');
        item.className = 'legend-item';
        item.innerHTML = `<span class="legend-swatch" style="background:${meta.color}"></span>${meta.label}`;
        this.colorLegendEl.appendChild(item);
      }
      const hint = document.createElement('span');
      hint.className = 'legend-jump-hint';
      hint.textContent = '🔗 JP/JR/CALL/DJNZ の飛び先ラベルを同色バッジで強調';
      this.colorLegendEl.appendChild(hint);
      return;
    }

    const roles: LineRole[] = [
      'init',
      'graphics',
      'control',
      'subroutine',
      'data',
      'io_sound',
      'calc',
      'comment',
    ];
    for (const role of roles) {
      const meta = LINE_ROLE_META[role];
      const item = document.createElement('span');
      item.className = 'legend-item';
      item.innerHTML = `<span class="legend-swatch" style="background:${meta.color}"></span>${meta.label}`;
      this.colorLegendEl.appendChild(item);
    }
    const hint = document.createElement('span');
    hint.className = 'legend-jump-hint';
    hint.textContent = '🔗 飛び先ペアは同色バッジで強調（行番号クリックでジャンプ）';
    this.colorLegendEl.appendChild(hint);
  }

  private updateCursorLineFromTextarea(inspectDoc: boolean): void {
    const pos = this.textAreaEl.selectionStart ?? 0;
    const before = this.textAreaEl.value.slice(0, pos);
    const linesBefore = before.split('\n');
    const lineIdx = linesBefore.length - 1;
    const col = linesBefore[linesBefore.length - 1].length;
    this.activeCursorLineIdx = lineIdx;

    if (inspectDoc && this.programLang && this.host.onInspectLine) {
      const allLines = this.textAreaEl.value.split('\n');
      const lineText = allLines[lineIdx] ?? '';
      this.host.onInspectLine(this.programLang, lineText, col);
    }
  }

  private jumpTextAreaToLine(lineIndex: number): void {
    const lines = this.textAreaEl.value.split('\n');
    const clamped = Math.max(0, Math.min(lines.length - 1, lineIndex));
    let offset = 0;
    for (let i = 0; i < clamped; i++) {
      offset += lines[i].length + 1;
    }
    this.textAreaEl.focus();
    this.textAreaEl.setSelectionRange(offset, offset);
    const targetScroll = Math.max(0, clamped * LINE_HEIGHT_PX - this.textAreaEl.clientHeight * 0.35);
    this.textAreaEl.scrollTop = targetScroll;
    this.lineGutterEl.scrollTop = targetScroll;
    this.highlightLayerEl.scrollTop = targetScroll;
    this.activeCursorLineIdx = clamped;
    if (this.programLang && this.host.onInspectLine) {
      this.host.onInspectLine(this.programLang, lines[clamped] ?? '', 0);
    }
    this.renderColorCodingOverlay();
  }

  private renderColorCodingOverlay(): void {
    const gutterFrag = document.createDocumentFragment();
    const hlFrag = document.createDocumentFragment();

    if (this.programLang === 'basic' && this.basicAnalysis) {
      const analyzedLines = this.basicAnalysis.lines;
      const activeLine = analyzedLines[this.activeCursorLineIdx];
      const activeGroups = new Set<number>(activeLine ? activeLine.jumpGroupIds : []);

      for (let i = 0; i < analyzedLines.length; i++) {
        const info = analyzedLines[i];
        const roleMeta = LINE_ROLE_META[info.role];
        const isJumpLinked = info.jumpGroupIds.some((g) => activeGroups.has(g));

        const gDiv = document.createElement('div');
        gDiv.className = 'gutter-line';
        if (this.colorCodingEnabled) {
          if (isJumpLinked) gDiv.classList.add('jump-linked');

          const dot = document.createElement('span');
          dot.className = 'gutter-role-dot';
          dot.style.background = roleMeta.color;
          dot.title = roleMeta.label;
          gDiv.appendChild(dot);

          if (info.jumpsOut.length > 0) {
            const j = info.jumpsOut[0];
            const tag = document.createElement('span');
            tag.className = 'gutter-jump-tag';
            tag.style.background = j.color;
            tag.textContent = `→${j.target}`;
            tag.title = `${j.kind} ${j.target}（クリックでジャンプ先へ移動）`;
            gDiv.appendChild(tag);
            gDiv.classList.add('clickable-jump');
            const targetIdx = this.basicAnalysis.lineNumToIndex.get(j.target);
            if (targetIdx !== undefined) {
              gDiv.addEventListener('click', () => {
                this.host.onClickFeedback?.();
                this.jumpTextAreaToLine(targetIdx);
              });
            }
          } else if (info.jumpsIn.length > 0) {
            const ji = info.jumpsIn[0];
            const tag = document.createElement('span');
            tag.className = 'gutter-jump-tag';
            tag.style.background = ji.color;
            tag.textContent = `←${ji.fromLineNum ?? ji.fromIndex + 1}`;
            tag.title = `${ji.fromLineNum ?? ji.fromIndex + 1}行目の ${ji.kind} からジャンプ（クリックで元行へ移動）`;
            gDiv.appendChild(tag);
            gDiv.classList.add('clickable-jump');
            gDiv.addEventListener('click', () => {
              this.host.onClickFeedback?.();
              this.jumpTextAreaToLine(ji.fromIndex);
            });
          }

          const numSpan = document.createElement('span');
          numSpan.className = 'gutter-num';
          numSpan.textContent = String(i + 1);
          gDiv.appendChild(numSpan);
        } else {
          gDiv.textContent = String(i + 1);
        }
        gutterFrag.appendChild(gDiv);

        if (this.colorCodingEnabled) {
          const hDiv = document.createElement('div');
          hDiv.className = `hl-line${isJumpLinked ? ' jump-active' : ''}`;
          if (info.raw.trim().length > 0) {
            hDiv.style.background = roleMeta.bg;
            hDiv.style.borderLeftColor = roleMeta.border;

            for (const j of info.jumpsOut) {
              const pill = document.createElement('span');
              pill.className = 'hl-jump-pill';
              pill.style.background = j.color;
              pill.textContent = `${j.kind} ${j.target}`;
              hDiv.appendChild(pill);
            }
            if (info.jumpsIn.length > 0) {
              const ji = info.jumpsIn[0];
              const pill = document.createElement('span');
              pill.className = 'hl-jump-pill';
              pill.style.background = ji.color;
              pill.textContent = `← ${ji.fromLineNum ?? ji.fromIndex + 1}`;
              hDiv.appendChild(pill);
            }
            const badge = document.createElement('span');
            badge.className = 'hl-badge';
            badge.style.background = roleMeta.bg;
            badge.style.color = roleMeta.color;
            badge.style.border = `1px solid ${roleMeta.border}`;
            badge.textContent = roleMeta.shortLabel;
            hDiv.appendChild(badge);
          }
          hlFrag.appendChild(hDiv);
        }
      }
    } else if (this.programLang === 'asm' && this.asmAnalysis) {
      const analyzedLines = this.asmAnalysis.lines;
      const activeLine = analyzedLines[this.activeCursorLineIdx];
      const activeGroups = new Set<number>(activeLine ? activeLine.jumpGroupIds : []);

      for (let i = 0; i < analyzedLines.length; i++) {
        const info = analyzedLines[i];
        const roleMeta = ASM_LINE_ROLE_META[info.role];
        const isJumpLinked = info.jumpGroupIds.some((g) => activeGroups.has(g));

        const gDiv = document.createElement('div');
        gDiv.className = 'gutter-line';
        if (this.colorCodingEnabled) {
          if (isJumpLinked) gDiv.classList.add('jump-linked');

          const dot = document.createElement('span');
          dot.className = 'gutter-role-dot';
          dot.style.background = roleMeta.color;
          dot.title = roleMeta.label;
          gDiv.appendChild(dot);

          if (info.jumpsOut.length > 0) {
            const j = info.jumpsOut[0];
            const tag = document.createElement('span');
            tag.className = 'gutter-jump-tag';
            tag.style.background = j.color;
            tag.textContent = `→${j.targetLabel}`;
            tag.title = `${j.kind} ${j.targetLabel}（クリックでラベル行へ移動）`;
            gDiv.appendChild(tag);
            gDiv.classList.add('clickable-jump');
            const targetIdx = this.asmAnalysis.labelToIndex.get(j.targetLabel);
            if (targetIdx !== undefined) {
              gDiv.addEventListener('click', () => {
                this.host.onClickFeedback?.();
                this.jumpTextAreaToLine(targetIdx);
              });
            }
          } else if (info.jumpsIn.length > 0) {
            const ji = info.jumpsIn[0];
            const tag = document.createElement('span');
            tag.className = 'gutter-jump-tag';
            tag.style.background = ji.color;
            tag.textContent = `←L${ji.fromIndex + 1}`;
            tag.title = `${ji.fromIndex + 1}行目の ${ji.kind} からジャンプ（クリックで元行へ移動）`;
            gDiv.appendChild(tag);
            gDiv.classList.add('clickable-jump');
            gDiv.addEventListener('click', () => {
              this.host.onClickFeedback?.();
              this.jumpTextAreaToLine(ji.fromIndex);
            });
          }

          const numSpan = document.createElement('span');
          numSpan.className = 'gutter-num';
          numSpan.textContent = String(i + 1);
          gDiv.appendChild(numSpan);
        } else {
          gDiv.textContent = String(i + 1);
        }
        gutterFrag.appendChild(gDiv);

        if (this.colorCodingEnabled) {
          const hDiv = document.createElement('div');
          hDiv.className = `hl-line${isJumpLinked ? ' jump-active' : ''}`;
          if (info.raw.trim().length > 0) {
            hDiv.style.background = roleMeta.bg;
            hDiv.style.borderLeftColor = roleMeta.border;

            if (info.biosName) {
              const biosPill = document.createElement('span');
              biosPill.className = 'hl-jump-pill';
              biosPill.style.background = '#ff6ba9';
              biosPill.textContent = `BIOS:${info.biosName}`;
              hDiv.appendChild(biosPill);
            }
            for (const j of info.jumpsOut) {
              const pill = document.createElement('span');
              pill.className = 'hl-jump-pill';
              pill.style.background = j.color;
              pill.textContent = `${j.kind} ${j.targetLabel}`;
              hDiv.appendChild(pill);
            }
            if (info.jumpsIn.length > 0) {
              const ji = info.jumpsIn[0];
              const pill = document.createElement('span');
              pill.className = 'hl-jump-pill';
              pill.style.background = ji.color;
              pill.textContent = `← L${ji.fromIndex + 1}`;
              hDiv.appendChild(pill);
            }
            const badge = document.createElement('span');
            badge.className = 'hl-badge';
            badge.style.background = roleMeta.bg;
            badge.style.color = roleMeta.color;
            badge.style.border = `1px solid ${roleMeta.border}`;
            badge.textContent = roleMeta.shortLabel;
            hDiv.appendChild(badge);
          }
          hlFrag.appendChild(hDiv);
        }
      }
    } else {
      // Plain text / non-program data file: simple line numbers only
      const lineCount = Math.max(1, this.textAreaEl.value.split('\n').length);
      for (let i = 0; i < lineCount; i++) {
        const gDiv = document.createElement('div');
        gDiv.className = 'gutter-line';
        gDiv.textContent = String(i + 1);
        gutterFrag.appendChild(gDiv);
      }
    }

    this.lineGutterEl.innerHTML = '';
    this.lineGutterEl.appendChild(gutterFrag);
    this.lineGutterEl.scrollTop = this.textAreaEl.scrollTop;

    this.highlightLayerEl.innerHTML = '';
    if (this.colorCodingEnabled && this.programLang) {
      this.highlightLayerEl.appendChild(hlFrag);
      this.highlightLayerEl.scrollTop = this.textAreaEl.scrollTop;
    }
  }

  private getLineOffset(lines: string[], targetLineIdx: number, targetCol: number | null): number {
    const clampedLine = Math.max(0, Math.min(lines.length - 1, targetLineIdx));
    let offset = 0;
    for (let i = 0; i < clampedLine; i++) {
      offset += lines[i].length + 1;
    }
    const lineLen = lines[clampedLine]?.length ?? 0;
    if (targetCol !== null) {
      return offset + Math.max(0, Math.min(lineLen, targetCol));
    }
    return offset + lineLen;
  }

  private getTextareaLineAndColAtCaret(ta: HTMLTextAreaElement): { line: string; col: number } {
    const pos = ta.selectionStart ?? 0;
    const before = ta.value.slice(0, pos);
    const lineStart = before.lastIndexOf('\n') + 1;
    const nextNl = ta.value.indexOf('\n', pos);
    const lineEnd = nextNl === -1 ? ta.value.length : nextNl;
    return {
      line: ta.value.slice(lineStart, lineEnd),
      col: Math.max(0, pos - lineStart),
    };
  }

  private highlightAndScrollNode(nodeId: string): void {
    this.highlightedNodeId = nodeId;
    if (this.programLang === 'asm' && this.asmAnalysis) {
      const targetNode = this.asmAnalysis.nodes.find((n) => n.id === nodeId);
      const firstCode =
        targetNode?.lines.find((l) => l.biosName || l.mnemonic) ??
        targetNode?.lines.find((l) => l.raw.trim().length > 0);
      if (firstCode) {
        this.host.onInspectLine?.('asm', firstCode.raw, 0);
      }
      this.renderAsmNodeView();
    } else if (this.programLang === 'basic' && this.basicAnalysis) {
      const targetNode = this.basicAnalysis.nodes.find((n) => n.id === nodeId);
      const firstCode =
        targetNode?.lines.find(
          (l) => l.role !== 'comment' && findCommandDocByKeyword(l.raw) !== null
        ) ??
        targetNode?.lines.find((l) => findCommandDocByKeyword(l.raw) !== null) ??
        targetNode?.lines.find((l) => l.raw.trim().length > 0);
      if (firstCode) {
        this.host.onInspectLine?.('basic', firstCode.raw, 0);
      }
      this.renderBasicNodeView();
    }
    const targetEl = this.nodeViewEl.querySelector<HTMLElement>(`[data-node-id="${nodeId}"]`);
    targetEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  private renderBasicNodeView(): void {
    const nodes = this.basicAnalysis?.nodes ?? [];
    this.nodeViewEl.innerHTML = '';

    const banner = document.createElement('div');
    banner.className = 'node-view-banner';
    banner.innerHTML = `<span><strong>🧩 DAT BASIC 役割別ノード表示</strong>（${this.selectedFileName ?? ''} · 全${nodes.length}ノード）— カードをクリックで編集</span><span>Ctrl+Enter で反映 / Esc でキャンセル</span>`;
    this.nodeViewEl.appendChild(banner);

    nodes.forEach((node, idx) => {
      const meta = NODE_ROLE_META[node.role];
      const isEditing = this.editingNodeId === node.id;

      const card = document.createElement('div');
      card.className = `node-card${isEditing ? ' editing' : ''}${
        this.highlightedNodeId === node.id ? ' jump-highlighted' : ''
      }`;
      card.dataset.nodeId = node.id;
      card.style.setProperty('--node-color', meta.color);

      const head = document.createElement('div');
      head.className = 'node-card-head';

      const headLeft = document.createElement('div');
      headLeft.className = 'node-head-left';

      const badge = document.createElement('span');
      badge.className = 'node-role-badge';
      badge.textContent = node.roleLabel;

      const title = document.createElement('span');
      title.className = 'node-title';
      title.textContent = node.title;

      const range = document.createElement('span');
      range.className = 'node-range';
      if (node.startLineNum !== null && node.endLineNum !== null) {
        range.textContent =
          node.startLineNum === node.endLineNum
            ? `${node.startLineNum}行`
            : `${node.startLineNum}〜${node.endLineNum}行`;
      } else {
        range.textContent = `${node.startIndex + 1}〜${node.endIndex + 1}行目`;
      }

      headLeft.append(badge, title, range);

      const headRight = document.createElement('div');
      headRight.className = 'node-head-right';
      const editHint = document.createElement('span');
      editHint.className = 'node-edit-hint';
      editHint.textContent = isEditing ? '✎ 編集中' : '✎ クリックで編集';
      headRight.appendChild(editHint);

      head.append(headLeft, headRight);
      card.appendChild(head);

      if (node.outgoingJumps.length > 0 || node.incomingJumps.length > 0) {
        const jumpBar = document.createElement('div');
        jumpBar.className = 'node-jump-bar';

        for (const ji of node.incomingJumps) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'node-jump-chip incoming';
          chip.style.borderColor = ji.color;
          chip.textContent = `↩ ${ji.fromLineNum ?? '?'}行 (${ji.kind})`;
          chip.title = 'ジャンプ元ノードを強調表示';
          chip.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (ji.fromNodeId) this.highlightAndScrollNode(ji.fromNodeId);
          });
          jumpBar.appendChild(chip);
        }

        for (const jo of node.outgoingJumps) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'node-jump-chip';
          chip.style.background = jo.color;
          chip.textContent = `↪ ${jo.kind} ${jo.targetLineNum}`;
          chip.title = 'ジャンプ先ノードを強調表示';
          chip.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (jo.targetNodeId) this.highlightAndScrollNode(jo.targetNodeId);
          });
          jumpBar.appendChild(chip);
        }

        card.appendChild(jumpBar);
      }

      if (isEditing) {
        const wrap = document.createElement('div');
        wrap.className = 'node-inline-editor-wrap';

        const ta = document.createElement('textarea');
        ta.className = 'node-inline-editor';
        ta.spellcheck = false;
        ta.value = node.lines.map((l) => l.raw).join('\n');
        ta.rows = Math.max(3, Math.min(14, node.lines.length + 1));
        ta.setAttribute('aria-label', `${node.title} のコード編集`);

        const inspectCursor = (): void => {
          const { line, col } = this.getTextareaLineAndColAtCaret(ta);
          this.host.onInspectLine?.('basic', line, col);
        };

        ta.addEventListener('click', (ev) => {
          ev.stopPropagation();
          inspectCursor();
        });
        ta.addEventListener('mouseup', inspectCursor);
        ta.addEventListener('keyup', inspectCursor);
        ta.addEventListener('input', inspectCursor);
        ta.addEventListener('keydown', (ev) => {
          if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
            ev.preventDefault();
            this.applyNodeInlineEdit(node.startIndex, node.endIndex, ta.value);
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            this.editingNodeId = null;
            this.editingNodeTargetLine = null;
            this.editingNodeTargetCol = null;
            this.renderBasicNodeView();
          }
        });

        const actions = document.createElement('div');
        actions.className = 'node-inline-actions';

        const tip = document.createElement('span');
        tip.className = 'node-inline-tip';
        tip.textContent = 'Ctrl+Enterで反映 ／ 反映後に「💾 仮想ディスクへ反映」で保存';

        const btns = document.createElement('div');
        btns.className = 'node-inline-btns';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'action-btn btn-util';
        cancelBtn.textContent = 'キャンセル';
        cancelBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.host.onClickFeedback?.();
          this.editingNodeId = null;
          this.editingNodeTargetLine = null;
          this.editingNodeTargetCol = null;
          this.renderBasicNodeView();
        });

        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'action-btn btn-run';
        applyBtn.textContent = '✓ 反映';
        applyBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.host.onClickFeedback?.();
          this.applyNodeInlineEdit(node.startIndex, node.endIndex, ta.value);
        });

        btns.append(cancelBtn, applyBtn);
        actions.append(tip, btns);
        wrap.append(ta, actions);
        card.appendChild(wrap);

        const targetLine = this.editingNodeTargetLine;
        const targetCol = this.editingNodeTargetCol;
        this.editingNodeTargetLine = null;
        this.editingNodeTargetCol = null;
        window.setTimeout(() => {
          ta.focus();
          const offset =
            targetLine !== null
              ? this.getLineOffset(
                  node.lines.map((l) => l.raw),
                  targetLine,
                  targetCol
                )
              : ta.value.length;
          ta.setSelectionRange(offset, offset);
        }, 0);
      } else {
        const preview = document.createElement('div');
        preview.className = 'node-code-preview';
        let firstCodeIdx = node.lines.findIndex(
          (l) => l.role !== 'comment' && findCommandDocByKeyword(l.raw) !== null
        );
        if (firstCodeIdx < 0) {
          firstCodeIdx = node.lines.findIndex((l) => l.raw.trim().length > 0);
        }
        const firstCode = firstCodeIdx >= 0 ? node.lines[firstCodeIdx] : undefined;

        const openNodeAtLine = (
          localIdx: number | null,
          clickedRaw?: string,
          clickedCol?: number
        ): void => {
          this.host.onClickFeedback?.();
          this.editingNodeId = node.id;
          this.editingNodeTargetLine = localIdx;
          this.editingNodeTargetCol = clickedCol ?? null;
          if (clickedRaw !== undefined) {
            this.host.onInspectLine?.('basic', clickedRaw, clickedCol);
          } else if (firstCode) {
            this.host.onInspectLine?.('basic', firstCode.raw, 0);
          }
          this.renderBasicNodeView();
        };

        node.lines.forEach((l, localIdx) => {
          if (l.raw.trim().length === 0) return;
          const row = document.createElement('div');
          row.className = 'node-code-line';
          if (this.colorCodingEnabled) {
            const lm = LINE_ROLE_META[l.role];
            row.style.background = lm.bg;
            row.style.borderLeftColor = lm.border;
          }

          const codeSpan = document.createElement('span');
          const segments = tokenizeBasicLineForDocs(l.raw);
          for (const seg of segments) {
            if (seg.doc) {
              const tokenEl = document.createElement('span');
              tokenEl.className = 'node-cmd-token';
              tokenEl.textContent = seg.text;
              tokenEl.title = `${seg.doc.keyword} の解説を表示（クリック）`;
              tokenEl.addEventListener('click', (ev) => {
                ev.stopPropagation();
                openNodeAtLine(localIdx, l.raw, seg.start);
              });
              codeSpan.appendChild(tokenEl);
            } else {
              codeSpan.appendChild(document.createTextNode(seg.text));
            }
          }
          row.appendChild(codeSpan);

          if (l.jumpsOut.length > 0) {
            const j = l.jumpsOut[0];
            const pill = document.createElement('span');
            pill.className = 'hl-jump-pill';
            pill.style.background = j.color;
            pill.textContent = `→${j.target}`;
            row.appendChild(pill);
          }

          row.addEventListener('click', (ev) => {
            ev.stopPropagation();
            openNodeAtLine(localIdx, l.raw);
          });

          preview.appendChild(row);
        });
        card.appendChild(preview);

        card.addEventListener('click', () => {
          openNodeAtLine(firstCodeIdx >= 0 ? firstCodeIdx : null, firstCode?.raw);
        });
      }

      this.nodeViewEl.appendChild(card);

      if (idx < nodes.length - 1) {
        const arrow = document.createElement('div');
        arrow.className = 'node-flow-arrow';
        arrow.textContent = '▼';
        this.nodeViewEl.appendChild(arrow);
      }
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'node-add-btn';
    addBtn.textContent = '＋ 新しいノードを追加';
    addBtn.addEventListener('click', () => {
      this.host.onClickFeedback?.();
      this.addNewNode('basic');
    });
    this.nodeViewEl.appendChild(addBtn);
  }

  private renderAsmNodeView(): void {
    const nodes = this.asmAnalysis?.nodes ?? [];
    this.nodeViewEl.innerHTML = '';

    const banner = document.createElement('div');
    banner.className = 'node-view-banner';
    banner.innerHTML = `<span><strong>🧩 DAT Z80 ASM 役割別ノード表示</strong>（${this.selectedFileName ?? ''} · 全${nodes.length}ノード）— カードをクリックで編集</span><span>Ctrl+Enter で反映 / Esc でキャンセル</span>`;
    this.nodeViewEl.appendChild(banner);

    nodes.forEach((node: AsmRoleNode, idx: number) => {
      const meta = ASM_NODE_ROLE_META[node.role];
      const isEditing = this.editingNodeId === node.id;

      const card = document.createElement('div');
      card.className = `node-card${isEditing ? ' editing' : ''}${
        this.highlightedNodeId === node.id ? ' jump-highlighted' : ''
      }`;
      card.dataset.nodeId = node.id;
      card.style.setProperty('--node-color', meta.color);

      const head = document.createElement('div');
      head.className = 'node-card-head';

      const headLeft = document.createElement('div');
      headLeft.className = 'node-head-left';

      const badge = document.createElement('span');
      badge.className = 'node-role-badge';
      badge.textContent = node.roleLabel;

      const title = document.createElement('span');
      title.className = 'node-title';
      title.textContent = node.title;

      const range = document.createElement('span');
      range.className = 'node-range';
      range.textContent =
        node.startIndex === node.endIndex
          ? `${node.startIndex + 1}行目`
          : `${node.startIndex + 1}〜${node.endIndex + 1}行目`;

      headLeft.append(badge, title, range);

      const headRight = document.createElement('div');
      headRight.className = 'node-head-right';
      const editHint = document.createElement('span');
      editHint.className = 'node-edit-hint';
      editHint.textContent = isEditing ? '✎ 編集中' : '✎ クリックで編集';
      headRight.appendChild(editHint);

      head.append(headLeft, headRight);
      card.appendChild(head);

      if (node.outgoingJumps.length > 0 || node.incomingJumps.length > 0) {
        const jumpBar = document.createElement('div');
        jumpBar.className = 'node-jump-bar';

        for (const ji of node.incomingJumps) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'node-jump-chip incoming';
          chip.style.borderColor = ji.color;
          chip.textContent = `↩ ${ji.fromLabel ?? `L${ji.fromIndex + 1}`} (${ji.kind})`;
          chip.title = 'ジャンプ元ノードを強調表示';
          chip.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (ji.fromNodeId) this.highlightAndScrollNode(ji.fromNodeId);
          });
          jumpBar.appendChild(chip);
        }

        for (const jo of node.outgoingJumps) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'node-jump-chip';
          chip.style.background = jo.color;
          chip.textContent = `↪ ${jo.kind} ${jo.targetLabel}`;
          chip.title = 'ジャンプ先ノードを強調表示';
          chip.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (jo.targetNodeId) this.highlightAndScrollNode(jo.targetNodeId);
          });
          jumpBar.appendChild(chip);
        }

        card.appendChild(jumpBar);
      }

      if (isEditing) {
        const wrap = document.createElement('div');
        wrap.className = 'node-inline-editor-wrap';

        const ta = document.createElement('textarea');
        ta.className = 'node-inline-editor';
        ta.spellcheck = false;
        ta.value = node.lines.map((l) => l.raw).join('\n');
        ta.rows = Math.max(3, Math.min(14, node.lines.length + 1));
        ta.setAttribute('aria-label', `${node.title} のASMコード編集`);

        const inspectCursor = (): void => {
          const { line, col } = this.getTextareaLineAndColAtCaret(ta);
          this.host.onInspectLine?.('asm', line, col);
        };

        ta.addEventListener('click', (ev) => {
          ev.stopPropagation();
          inspectCursor();
        });
        ta.addEventListener('mouseup', inspectCursor);
        ta.addEventListener('keyup', inspectCursor);
        ta.addEventListener('input', inspectCursor);
        ta.addEventListener('keydown', (ev) => {
          if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
            ev.preventDefault();
            this.applyNodeInlineEdit(node.startIndex, node.endIndex, ta.value);
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            this.editingNodeId = null;
            this.editingNodeTargetLine = null;
            this.renderAsmNodeView();
          }
        });

        const actions = document.createElement('div');
        actions.className = 'node-inline-actions';

        const tip = document.createElement('span');
        tip.className = 'node-inline-tip';
        tip.textContent = 'Ctrl+Enterで反映 ／ 反映後に「💾 仮想ディスクへ反映」で保存';

        const btns = document.createElement('div');
        btns.className = 'node-inline-btns';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'action-btn btn-util';
        cancelBtn.textContent = 'キャンセル';
        cancelBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.host.onClickFeedback?.();
          this.editingNodeId = null;
          this.editingNodeTargetLine = null;
          this.renderAsmNodeView();
        });

        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'action-btn btn-run';
        applyBtn.textContent = '✓ 反映';
        applyBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.host.onClickFeedback?.();
          this.applyNodeInlineEdit(node.startIndex, node.endIndex, ta.value);
        });

        btns.append(cancelBtn, applyBtn);
        actions.append(tip, btns);
        wrap.append(ta, actions);
        card.appendChild(wrap);

        const targetLine = this.editingNodeTargetLine;
        this.editingNodeTargetLine = null;
        window.setTimeout(() => {
          ta.focus();
          const offset =
            targetLine !== null
              ? this.getLineOffset(
                  node.lines.map((l) => l.raw),
                  targetLine,
                  null
                )
              : ta.value.length;
          ta.setSelectionRange(offset, offset);
        }, 0);
      } else {
        const preview = document.createElement('div');
        preview.className = 'node-code-preview';
        let firstCodeIdx = node.lines.findIndex((l) => Boolean(l.biosName || l.mnemonic));
        if (firstCodeIdx < 0) {
          firstCodeIdx = node.lines.findIndex((l) => l.raw.trim().length > 0);
        }
        const firstCode = firstCodeIdx >= 0 ? node.lines[firstCodeIdx] : undefined;

        const openNodeAtLine = (localIdx: number | null, clickedRaw?: string): void => {
          this.host.onClickFeedback?.();
          this.editingNodeId = node.id;
          this.editingNodeTargetLine = localIdx;
          if (clickedRaw !== undefined) {
            this.host.onInspectLine?.('asm', clickedRaw, 0);
          } else if (firstCode) {
            this.host.onInspectLine?.('asm', firstCode.raw, 0);
          }
          this.renderAsmNodeView();
        };

        node.lines.forEach((l, localIdx) => {
          if (l.raw.trim().length === 0) return;
          const row = document.createElement('div');
          row.className = 'node-code-line';
          if (this.colorCodingEnabled) {
            const lm = ASM_LINE_ROLE_META[l.role];
            row.style.background = lm.bg;
            row.style.borderLeftColor = lm.border;
          }

          const codeSpan = document.createElement('span');
          codeSpan.textContent = l.raw;
          row.appendChild(codeSpan);

          if (l.biosName) {
            const pill = document.createElement('span');
            pill.className = 'hl-jump-pill';
            pill.style.background = '#ff6ba9';
            pill.textContent = `BIOS:${l.biosName}`;
            row.appendChild(pill);
          } else if (l.jumpsOut.length > 0) {
            const j = l.jumpsOut[0];
            const pill = document.createElement('span');
            pill.className = 'hl-jump-pill';
            pill.style.background = j.color;
            pill.textContent = `→${j.targetLabel}`;
            row.appendChild(pill);
          }

          row.addEventListener('click', (ev) => {
            ev.stopPropagation();
            openNodeAtLine(localIdx, l.raw);
          });

          preview.appendChild(row);
        });
        card.appendChild(preview);

        card.addEventListener('click', () => {
          openNodeAtLine(firstCodeIdx >= 0 ? firstCodeIdx : null, firstCode?.raw);
        });
      }

      this.nodeViewEl.appendChild(card);

      if (idx < nodes.length - 1) {
        const arrow = document.createElement('div');
        arrow.className = 'node-flow-arrow';
        arrow.textContent = '▼';
        this.nodeViewEl.appendChild(arrow);
      }
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'node-add-btn';
    addBtn.textContent = '＋ 新しいASMノードを追加';
    addBtn.addEventListener('click', () => {
      this.host.onClickFeedback?.();
      this.addNewNode('asm');
    });
    this.nodeViewEl.appendChild(addBtn);
  }

  private applyNodeInlineEdit(startIndex: number, endIndex: number, editedText: string): void {
    const allLines = this.textAreaEl.value.split(/\r?\n/);
    const replacementLines = editedText.replace(/\r\n?/g, '\n').split('\n');
    const isAllEmpty = replacementLines.every((l) => l.trim().length === 0);

    const nextLines = [
      ...allLines.slice(0, startIndex),
      ...(isAllEmpty ? [] : replacementLines),
      ...allLines.slice(endIndex + 1),
    ];

    this.textAreaEl.value = nextLines.join('\n');
    this.textDirty = true;
    this.dirty = true;
    this.editingNodeId = null;
    this.editingNodeTargetLine = null;
    this.editingNodeTargetCol = null;
    this.reanalyzeCurrentText();
    this.renderTextDecoration();
    this.updateTextStats();
    this.updateDirtyUi();
    this.host.onStatusChanged();
    this.host.onToast('ノードの編集を反映しました（「💾 仮想ディスクへ反映」で保存）', 'success');
  }

  private addNewNode(lang: 'basic' | 'asm'): void {
    const cur = this.textAreaEl.value.trimEnd();
    let snippet: string;
    if (lang === 'basic') {
      const nums = (this.basicAnalysis?.lines ?? [])
        .map((l) => l.lineNum)
        .filter((n): n is number => n !== null);
      const nextNum = nums.length > 0 ? Math.max(...nums) + 10 : 10;
      snippet = `${nextNum} REM 新しい処理`;
    } else {
      const idx = (this.asmAnalysis?.nodes.length ?? 0) + 1;
      snippet = `SUB_${idx}:\n        NOP\n        RET`;
    }
    this.textAreaEl.value = cur.length > 0 ? `${cur}\n${snippet}` : snippet;
    this.textDirty = true;
    this.dirty = true;
    this.reanalyzeCurrentText();
    const nodes: Array<RoleNode | AsmRoleNode> =
      lang === 'basic'
        ? (this.basicAnalysis?.nodes ?? [])
        : (this.asmAnalysis?.nodes ?? []);
    if (nodes.length > 0) {
      this.editingNodeId = nodes[nodes.length - 1].id;
    }
    this.renderTextDecoration();
    this.updateTextStats();
    this.updateDirtyUi();
    this.host.onStatusChanged();
  }

  // ---------- HEX Editor ----------

  private updateInspector(): void {
    if (this.workingBytes.length === 0) {
      this.inspectorEl.textContent = '空のファイル（0 B）';
      return;
    }
    const off = Math.max(0, Math.min(this.workingBytes.length - 1, this.selectedOffset));
    const val = this.workingBytes[off];
    const binStr = val.toString(2).padStart(8, '0');
    const signed = val >= 128 ? val - 256 : val;
    const ascii = val >= 0x20 && val <= 0x7e ? `'${String.fromCharCode(val)}'` : '制御/非ASCII';
    const modCount = this.modifiedOffsets.size;
    const modText = modCount > 0 ? ` · 変更: ${modCount}B` : '';
    this.inspectorEl.textContent =
      `位置: &H${hexOffset(off)} (${off}) | 値: &H${hex2(val)} (${val} / 符号付:${signed} / ${binStr}b) | ASCII: ${ascii}${modText}`;
  }

  private renderHexGrid(): void {
    const len = this.workingBytes.length;
    const totalPages = Math.max(1, Math.ceil(len / BYTES_PER_PAGE));
    if (this.currentPage >= totalPages) {
      this.currentPage = totalPages - 1;
    }
    const startOff = this.currentPage * BYTES_PER_PAGE;
    const endOff = Math.min(len, startOff + BYTES_PER_PAGE);

    this.hexPageInfoEl.textContent =
      len === 0
        ? '0 / 0 B'
        : `${this.currentPage + 1} / ${totalPages} ページ (&H${hexOffset(startOff)}〜&H${hexOffset(Math.max(startOff, endOff - 1))})`;
    this.btnPrevPage.disabled = this.currentPage <= 0;
    this.btnNextPage.disabled = this.currentPage + 1 >= totalPages;

    const frag = document.createDocumentFragment();

    // Column header row
    const headerRow = document.createElement('div');
    headerRow.className = 'dat-hex-row dat-hex-header';
    const addrHead = document.createElement('span');
    addrHead.className = 'dat-hex-addr';
    addrHead.textContent = 'ADDR';
    const bytesHead = document.createElement('div');
    bytesHead.className = 'dat-hex-bytes';
    for (let c = 0; c < BYTES_PER_ROW; c++) {
      const col = document.createElement('span');
      col.className = `dat-hex-col-hdr${c === 8 ? ' dat-hex-mid-gap' : ''}`;
      col.textContent = hex2(c);
      bytesHead.appendChild(col);
    }
    const asciiHead = document.createElement('span');
    asciiHead.className = 'dat-hex-ascii-hdr';
    asciiHead.textContent = 'ASCII';
    headerRow.append(addrHead, bytesHead, asciiHead);
    frag.appendChild(headerRow);

    if (len === 0) {
      const emptyRow = document.createElement('div');
      emptyRow.className = 'dat-hex-empty';
      emptyRow.textContent = 'このファイルは 0 バイトです。';
      frag.appendChild(emptyRow);
      this.hexBodyEl.innerHTML = '';
      this.hexBodyEl.appendChild(frag);
      this.updateInspector();
      return;
    }

    for (let rowOff = startOff; rowOff < endOff; rowOff += BYTES_PER_ROW) {
      const row = document.createElement('div');
      row.className = 'dat-hex-row';

      const addrEl = document.createElement('span');
      addrEl.className = 'dat-hex-addr';
      addrEl.textContent = hexOffset(rowOff);

      const bytesWrap = document.createElement('div');
      bytesWrap.className = 'dat-hex-bytes';

      const asciiWrap = document.createElement('div');
      asciiWrap.className = 'dat-hex-ascii';

      for (let col = 0; col < BYTES_PER_ROW; col++) {
        const off = rowOff + col;
        if (off >= endOff) {
          const pad = document.createElement('span');
          pad.className = `dat-hex-cell-pad${col === 8 ? ' dat-hex-mid-gap' : ''}`;
          bytesWrap.appendChild(pad);
          const aPad = document.createElement('span');
          aPad.className = 'dat-ascii-ch dat-ascii-pad';
          aPad.textContent = ' ';
          asciiWrap.appendChild(aPad);
          continue;
        }

        const b = this.workingBytes[off];
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.maxLength = 2;
        inp.spellcheck = false;
        inp.autocomplete = 'off';
        inp.dataset.offset = String(off);
        inp.value = hex2(b);
        inp.className = `dat-hex-cell${col === 8 ? ' dat-hex-mid-gap' : ''}${this.modifiedOffsets.has(off) ? ' modified' : ''}${off === this.selectedOffset ? ' active' : ''}`;
        inp.setAttribute('aria-label', `オフセット &H${hexOffset(off)} の16進値`);

        const asciiCh = document.createElement('span');
        asciiCh.className = `dat-ascii-ch${b >= 0x20 && b <= 0x7e ? '' : ' non-print'}${this.modifiedOffsets.has(off) ? ' modified' : ''}${off === this.selectedOffset ? ' active' : ''}`;
        asciiCh.dataset.offset = String(off);
        asciiCh.textContent = b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';

        const focusByte = () => {
          this.highlightActiveOffset(off);
          inp.select();
        };

        inp.addEventListener('focus', focusByte);
        asciiCh.addEventListener('click', () => {
          inp.focus();
          inp.select();
        });

        inp.addEventListener('input', () => {
          const cleaned = inp.value.replace(/[^0-9a-fA-F]/g, '').toUpperCase().slice(0, 2);
          if (inp.value !== cleaned) {
            inp.value = cleaned;
          }
          if (cleaned.length === 2) {
            const parsed = parseInt(cleaned, 16);
            this.setByteAt(off, parsed);
            inp.classList.toggle('modified', this.modifiedOffsets.has(off));
            asciiCh.classList.toggle('modified', this.modifiedOffsets.has(off));
            asciiCh.textContent = parsed >= 0x20 && parsed <= 0x7e ? String.fromCharCode(parsed) : '.';
            asciiCh.classList.toggle('non-print', !(parsed >= 0x20 && parsed <= 0x7e));
            // Auto-advance to next byte cell on the same page
            if (off + 1 < endOff) {
              const nextInp = this.hexBodyEl.querySelector<HTMLInputElement>(
                `input[data-offset="${off + 1}"]`
              );
              nextInp?.focus();
              nextInp?.select();
            }
          }
        });

        inp.addEventListener('blur', () => {
          const cleaned = inp.value.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
          if (cleaned.length === 1) {
            const parsed = parseInt(cleaned, 16);
            this.setByteAt(off, parsed);
            inp.value = hex2(parsed);
            inp.classList.toggle('modified', this.modifiedOffsets.has(off));
            asciiCh.classList.toggle('modified', this.modifiedOffsets.has(off));
            asciiCh.textContent = parsed >= 0x20 && parsed <= 0x7e ? String.fromCharCode(parsed) : '.';
            asciiCh.classList.toggle('non-print', !(parsed >= 0x20 && parsed <= 0x7e));
          } else if (cleaned.length === 0) {
            inp.value = hex2(this.workingBytes[off]);
          } else {
            inp.value = hex2(this.workingBytes[off]);
          }
        });

        inp.addEventListener('keydown', (e) => {
          let nextOff: number | null = null;
          if (e.key === 'ArrowRight') nextOff = off + 1;
          else if (e.key === 'ArrowLeft') nextOff = off - 1;
          else if (e.key === 'ArrowDown') nextOff = off + BYTES_PER_ROW;
          else if (e.key === 'ArrowUp') nextOff = off - BYTES_PER_ROW;
          else if (e.key === 'Enter') nextOff = off + 1;
          if (nextOff !== null) {
            e.preventDefault();
            if (nextOff >= startOff && nextOff < endOff) {
              const target = this.hexBodyEl.querySelector<HTMLInputElement>(
                `input[data-offset="${nextOff}"]`
              );
              target?.focus();
              target?.select();
            } else if (nextOff >= 0 && nextOff < len) {
              this.currentPage = Math.floor(nextOff / BYTES_PER_PAGE);
              this.selectedOffset = nextOff;
              this.renderHexGrid();
              const target = this.hexBodyEl.querySelector<HTMLInputElement>(
                `input[data-offset="${nextOff}"]`
              );
              target?.focus();
              target?.select();
            }
          }
        });

        bytesWrap.appendChild(inp);
        asciiWrap.appendChild(asciiCh);
      }

      row.append(addrEl, bytesWrap, asciiWrap);
      frag.appendChild(row);
    }

    this.hexBodyEl.innerHTML = '';
    this.hexBodyEl.appendChild(frag);
    this.updateInspector();
  }

  private highlightActiveOffset(off: number): void {
    const prev = this.selectedOffset;
    this.selectedOffset = off;
    if (prev !== off) {
      for (const el of Array.from(
        this.hexBodyEl.querySelectorAll<HTMLElement>(`[data-offset="${prev}"].active`)
      )) {
        el.classList.remove('active');
      }
    }
    for (const el of Array.from(
      this.hexBodyEl.querySelectorAll<HTMLElement>(`[data-offset="${off}"]`)
    )) {
      el.classList.add('active');
    }
    this.updateInspector();
  }
}
