import { RetroAudio } from './audio';
import {
  analyzeAsmProgram,
  ASM_LINE_ROLE_META,
  ASM_NODE_ROLE_META,
  type AsmLineRole,
  type AsmProgramAnalysis,
  type AsmRoleNode,
} from './asmAnalyzer';
import {
  ASM_INSTRUCTIONS,
  inspectAsmLine,
  type AsmLineInspection,
} from './asmDocs';
import { BasicInterpreter } from './basicInterpreter';
import {
  analyzeBasicProgram,
  LINE_ROLE_META,
  NODE_ROLE_META,
  type LineRole,
  type ProgramAnalysis,
  type RoleNode,
} from './codeAnalyzer';
import {
  CATEGORY_LABELS,
  COMMANDS,
  findCommandDocByKeyword,
  MSX_COLORS,
  SAMPLES,
  tokenizeBasicLineForDocs,
} from './commands';
import { MSX_HEIGHT, MSX_WIDTH, MsxDisplay } from './msxDisplay';
import { DatEditorController } from './datEditor';
import { loadSavedValue, saveValue } from './platform';
import {
  detectLineConflicts,
  insertSnippetSmart,
  mergePastedCode,
  mergePastedCodeWithSelection,
  renumberProgram,
} from './renum';
import type {
  AppGameState,
  AutoFixEntry,
  CommandCategory,
  CommandDoc,
  DisplayOutputMode,
  RunStatus,
} from './types';
import {
  buildMsxBinBytes,
  createDemoBinFile,
  decodeBasicBuffer,
  decodeTextBuffer,
  formatHex16,
  detectMsxScreenModeFromFilename,
  isNonExecutableAssetFilename,
  selectMainBasicFile,
  selectMainBinFile,
  type VirtualBinFile,
} from './virtualDisk';
import { assembleZ80, type AssembleError } from './z80Assembler';
import { extractDskImage, isDskBuffer } from './dskReader';
import { extractCasArchive, isCasBuffer } from './casReader';
import { decodeWavToCas, isWavBuffer } from './wavCasDecoder';
import {
  base64ToUint8,
  deserializeStateSave,
  isStaBuffer,
  serializeStateSave,
  STA_MAGIC,
  uint8ToBase64,
  type MsxStateSavePayload,
} from './stateSave';
import { extractLzhArchive, isLzhBuffer } from './lzhReader';
import { extractZipArchive, isZipBuffer } from './zipReader';
import { createZipArchive, encodeTextCrlf, type ZipWriteEntry } from './zipWriter';
import { isProtectedBasic, isTokenizedBasic } from './basicDetokenizer';
import { DebugLogger, hex16 } from './debugLog';

const STORAGE_CODE_KEY = 'retro_basic_dojo_code_v1';
const STORAGE_ASM_KEY = 'retro_basic_dojo_asm_v1';
const STORAGE_CRISP_DISPLAY_KEY = 'retro_basic_dojo_crisp_display_v1';
const STORAGE_MSX1_SPEED_KEY = 'retro_basic_dojo_msx1_speed_v1';
const STORAGE_LAYOUT_KEY = 'retro_basic_dojo_layout_v1';
const DEFAULT_SPLIT_COL = 0.525;
const DEFAULT_SPLIT_ROW = 0.36;
const MIN_SPLIT_COL = 0.2;
const MAX_SPLIT_COL = 0.8;
const MIN_SPLIT_ROW = 0.15;
const MAX_SPLIT_ROW = 0.8;
const MAX_UNDO_HISTORY = 100;

const ASM_SAMPLE_CODE = `; MSX Z80 アセンブリ サンプル
; BASICから DEFUSR=&HC000 : PRINT USR(21) でも、
; BASICを空にしてそのまま実行しても動きます！
        ORG &HC000
CHPUT   EQU &H00A2

START:  LD HL, MSG
LOOP:   LD A, (HL)
        OR A
        JR Z, DONE
        CALL CHPUT
        INC HL
        JR LOOP
DONE:   LD HL, (&HF7F8) ; USR引数 (DAC+2) を読み込み
        ADD HL, HL      ; 2倍して
        LD (&HF7F8), HL ; DAC+2 に書き戻して返す
        RET

MSG:    DB "HELLO Z80 ASM!", 13, 10, 0`;

interface EditorSnapshot {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

class RetroBasicDojoApp {
  private audio = new RetroAudio();
  private display: MsxDisplay;
  private interpreter: BasicInterpreter;

  // DOM elements
  private btnBgm = document.getElementById('btn-bgm') as HTMLButtonElement;
  private btnFsBgm = document.getElementById('btn-fs-bgm') as HTMLButtonElement | null;
  private sampleQuickbar = document.getElementById('sample-quickbar') as HTMLElement;

  private tabBasic = document.getElementById('tab-basic') as HTMLButtonElement;
  private tabAsm = document.getElementById('tab-asm') as HTMLButtonElement;
  private tabDat = document.getElementById('tab-dat') as HTMLButtonElement;
  private asmTabDot = document.getElementById('asm-tab-dot') as HTMLElement;
  private datTabCount = document.getElementById('dat-tab-count') as HTMLElement;
  private asmStatusBadge = document.getElementById('asm-status-badge') as HTMLElement;
  private datStatusBadge = document.getElementById('dat-status-badge') as HTMLElement;
  private autoRenumWrap = document.getElementById('auto-renum-wrap') as HTMLElement;
  private paletteSection = document.getElementById('palette-section') as HTMLElement;
  private asmInfoBar = document.getElementById('asm-info-bar') as HTMLElement;
  private basicOnlyCtrls = Array.from(document.querySelectorAll<HTMLElement>('.basic-only-ctrl'));
  private asmOnlyCtrls = Array.from(document.querySelectorAll<HTMLElement>('.asm-only-ctrl'));
  private codeOnlyCtrls = Array.from(document.querySelectorAll<HTMLElement>('.code-only-ctrl'));
  private btnAsmSample = document.getElementById('btn-asm-sample') as HTMLButtonElement;
  private datEditorContainer = document.getElementById('dat-editor-container') as HTMLElement;

  private editorContainer = document.getElementById('editor-container') as HTMLElement;
  private editorHighlightLayer = document.getElementById('editor-highlight-layer') as HTMLElement;
  private colorLegend = document.getElementById('color-legend') as HTMLElement;
  private nodeViewContainer = document.getElementById('node-view-container') as HTMLElement;
  private editor = document.getElementById('code-editor') as HTMLTextAreaElement;
  private lineGutter = document.getElementById('line-gutter') as HTMLElement;
  private asmEditorContainer = document.getElementById('asm-editor-container') as HTMLElement;
  private asmLineGutter = document.getElementById('asm-line-gutter') as HTMLElement;
  private asmHighlightLayer = document.getElementById('asm-editor-highlight-layer') as HTMLElement;
  private asmEditor = document.getElementById('asm-editor') as HTMLTextAreaElement;
  private asmErrorPanel = document.getElementById('asm-error-panel') as HTMLElement;
  private asmErrorTitle = document.getElementById('asm-error-title') as HTMLElement;
  private asmErrorList = document.getElementById('asm-error-list') as HTMLElement;
  private btnAsmErrorClose = document.getElementById('btn-asm-error-close') as HTMLButtonElement;
  private statusBadge = document.getElementById('editor-status-badge') as HTMLElement;
  private chkAutoRenum = document.getElementById('chk-auto-renum') as HTMLInputElement;
  private editorToast = document.getElementById('editor-toast') as HTMLElement;

  private autofixPanel = document.getElementById('autofix-panel') as HTMLElement;
  private autofixTitle = document.getElementById('autofix-title') as HTMLElement;
  private autofixList = document.getElementById('autofix-list') as HTMLElement;
  private btnAutofixApply = document.getElementById('btn-autofix-apply') as HTMLButtonElement;
  private btnAutofixClose = document.getElementById('btn-autofix-close') as HTMLButtonElement;

  private btnRun = document.getElementById('btn-run') as HTMLButtonElement;
  private btnStop = document.getElementById('btn-stop') as HTMLButtonElement;
  private btnRenum = document.getElementById('btn-renum') as HTMLButtonElement;
  private btnColorCode = document.getElementById('btn-color-code') as HTMLButtonElement;
  private btnNodeView = document.getElementById('btn-node-view') as HTMLButtonElement;
  private btnLoad = document.getElementById('btn-load') as HTMLButtonElement;
  private btnSave = document.getElementById('btn-save') as HTMLButtonElement;
  private btnSaveZip = document.getElementById('btn-save-zip') as HTMLButtonElement;
  private btnSaveState = document.getElementById('btn-save-state') as HTMLButtonElement | null;
  private btnBinDisk = document.getElementById('btn-bindisk') as HTMLButtonElement;
  private btnCopy = document.getElementById('btn-copy') as HTMLButtonElement;
  private btnPaste = document.getElementById('btn-paste') as HTMLButtonElement;
  private btnClear = document.getElementById('btn-clear') as HTMLButtonElement;
  private fileLoadInput = document.getElementById('file-load-input') as HTMLInputElement;
  private binDiskFileInput = document.getElementById('bindisk-file-input') as HTMLInputElement;

  private paletteCats = document.getElementById('palette-cats') as HTMLElement;
  private paletteChips = document.getElementById('palette-chips') as HTMLElement;

  private guideBody = document.getElementById('guide-body') as HTMLElement;
  private guideTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.guide-tab'));

  private workspaceEl = document.getElementById('workspace') as HTMLElement;
  private splitterCol = document.getElementById('splitter-col') as HTMLElement | null;
  private splitterRow = document.getElementById('splitter-row') as HTMLElement | null;
  private paneOutput = document.getElementById('pane-output') as HTMLElement;
  private msxScreenStage = document.getElementById('msx-screen-stage') as HTMLElement;
  private msxCanvas = document.getElementById('msx-canvas') as HTMLCanvasElement;
  private msxLed = document.getElementById('msx-led') as HTMLElement;
  private msxScreenMode = document.getElementById('msx-screen-mode') as HTMLElement;
  private msxGamepadBadge = document.getElementById('msx-gamepad-badge') as HTMLElement | null;
  private msxRunStatus = document.getElementById('msx-run-status') as HTMLElement;
  private btnMsx1Speed = document.getElementById('btn-msx1-speed') as HTMLButtonElement;
  private btnCrispMode = document.getElementById('btn-crisp-mode') as HTMLButtonElement;
  private btnDebugLog = document.getElementById('btn-debug-log') as HTMLButtonElement;
  private debugLogBadge = document.getElementById('debug-log-badge') as HTMLElement;
  private debugLogPanel = document.getElementById('debug-log-panel') as HTMLElement;
  private debugLogSummary = document.getElementById('debug-log-summary') as HTMLElement;
  private debugLogList = document.getElementById('debug-log-list') as HTMLElement;
  private btnDebugCopy = document.getElementById('btn-debug-copy') as HTMLButtonElement;
  private btnDebugClear = document.getElementById('btn-debug-clear') as HTMLButtonElement;
  private btnDebugClose = document.getElementById('btn-debug-close') as HTMLButtonElement;
  private btnFullscreen = document.getElementById('btn-fullscreen') as HTMLButtonElement;
  private btnFsRun = document.getElementById('btn-fs-run') as HTMLButtonElement;
  private btnFsStop = document.getElementById('btn-fs-stop') as HTMLButtonElement;

  private msxInputForm = document.getElementById('msx-input-form') as HTMLFormElement;
  private msxInputLabel = document.getElementById('msx-input-label') as HTMLElement;
  private msxInputField = document.getElementById('msx-input-field') as HTMLInputElement;
  private msxInputSubmit = document.getElementById('msx-input-submit') as HTMLButtonElement;

  private pasteModal = document.getElementById('paste-modal') as HTMLElement;
  private pasteModalTitle = document.getElementById('paste-modal-title') as HTMLElement;
  private pasteModalDesc = document.querySelector('#paste-modal .modal-desc') as HTMLElement;
  private pasteModalClose = document.getElementById('paste-modal-close') as HTMLButtonElement;
  private pasteModalText = document.getElementById('paste-modal-text') as HTMLTextAreaElement;
  private pasteBtnAppend = document.getElementById('paste-btn-append') as HTMLButtonElement;
  private pasteBtnReplace = document.getElementById('paste-btn-replace') as HTMLButtonElement;

  private binDiskModal = document.getElementById('bindisk-modal') as HTMLElement;
  private binDiskModalClose = document.getElementById('bindisk-modal-close') as HTMLButtonElement;
  private binDiskDropzone = document.getElementById('bindisk-dropzone') as HTMLElement;
  private btnBinDiskUpload = document.getElementById('btn-bindisk-upload') as HTMLButtonElement;
  private binDiskList = document.getElementById('bindisk-list') as HTMLElement;
  private binDiskCountLabel = document.getElementById('bindisk-count-label') as HTMLElement;
  private btnBinDiskDemo = document.getElementById('btn-bindisk-demo') as HTMLButtonElement;
  private btnBinDiskClear = document.getElementById('btn-bindisk-clear') as HTMLButtonElement;
  private btnBinDiskDone = document.getElementById('btn-bindisk-done') as HTMLButtonElement;
  private globalDropOverlay = document.getElementById('global-drop-overlay') as HTMLElement;

  // App state
  private datEditor!: DatEditorController;
  private debugLogger = new DebugLogger(500);
  private debugLogOpen = false;
  private debugLogDirty = false;
  private activeEditorTab: 'basic' | 'asm' | 'dat' = 'basic';
  private activeCategory: CommandCategory | 'all' = 'all';
  private activeGuideTab: 'doc' | 'samples' | 'colors' = 'doc';
  private selectedDoc: CommandDoc = COMMANDS[0];
  private activeSampleId = SAMPLES[0].id;
  private loadedFileBaseName: string | null = null;
  private activeExecLineNum: number | null = null;
  private lastFixedCode: string | null = null;
  private isFullscreen = false;
  private splitCol = DEFAULT_SPLIT_COL;
  private splitRow = DEFAULT_SPLIT_ROW;
  private displayOutputMode: DisplayOutputMode = 'standard';
  private lastVisibilityCheckAt = 0;
  private msx1SpeedMode = false;
  private crispDisplayEnabled = false;
  private colorCodingEnabled = false;
  private nodeViewEnabled = false;
  private editingNodeId: string | null = null;
  private editingNodeTargetLine: number | null = null;
  private editingNodeTargetCol: number | null = null;
  private highlightedNodeId: string | null = null;
  private activeCursorLineIdx = 0;
  private activeAsmCursorLineIdx = 0;
  private currentAnalysis: ProgramAnalysis = analyzeBasicProgram('');
  private currentAsmAnalysis: AsmProgramAnalysis = analyzeAsmProgram('');
  private selectedAsmInspection: AsmLineInspection = {
    instruction: ASM_INSTRUCTIONS[0],
    bios: null,
    matchedMnemonic: ASM_INSTRUCTIONS[0].mnemonic,
    matchedBiosSymbol: null,
  };
  private undoStack: EditorSnapshot[] = [];
  private redoStack: EditorSnapshot[] = [];
  private inputHistoryTimer: number | null = null;
  private asmUndoStack: EditorSnapshot[] = [];
  private asmRedoStack: EditorSnapshot[] = [];
  private asmInputHistoryTimer: number | null = null;
  private asmErrorLines = new Set<number>();
  private paused = false;
  private lastRafTime = 0;
  private heldKeys = new Set<string>();
  // Virtual MSX mouse cursor position anchored to screen center (128, 96) so PAD(13)/PAD(14) stays aligned with the browser pointer
  private virtualMouseX = 128;
  private virtualMouseY = 96;
  private pointerInsideCanvas = false;
  private pointerCanvasX = 128;
  private pointerCanvasY = 96;
  private connectedGamepadCount = 0;
  private globalDragDepth = 0;
  private saveBtnFlashTimer: number | null = null;
  private zipBtnFlashTimer: number | null = null;

  public state: AppGameState = {
    screen: 'playing',
    score: 0,
    lives: 1,
    player: { x: 0, y: 0 },
    runStatus: 'READY',
    screenMode: 1,
    cpuMode: 0,
    lineCount: 0,
    activeCommand: COMMANDS[0].id,
    activeSample: SAMPLES[0].id,
    bgmEnabled: false,
    soundEnabled: true,
    muted: false,
    outputLines: [],
    lastError: null,
    lastFixes: [],
    fullscreen: false,
    msx1SpeedMode: false,
    crispDisplayEnabled: false,
    crispScale: 0,
    displayOutputMode: 'standard',
    rendererMode: '2d-standard',
    colorCodingEnabled: false,
    nodeViewEnabled: false,
    nodeCount: 0,
    undoDepth: 0,
    binFiles: [],
    gamepadCount: 0,
    editorTab: 'basic',
    asmLineCount: 0,
    asmErrorCount: 0,
    asmStartAddr: null,
    asmNodeCount: 0,
    activeAsmDoc: ASM_INSTRUCTIONS[0].id,
    debugLogCount: 0,
    debugLogOpen: false,
    renderedFrames: 0,
    splitCol: DEFAULT_SPLIT_COL,
    splitRow: DEFAULT_SPLIT_ROW,
  };

  constructor() {
    this.display = new MsxDisplay(this.msxCanvas);
    this.display.onFrameRendered = () => {
      this.state.renderedFrames = this.display.getRenderedFrameCount();
    };
    this.interpreter = new BasicInterpreter(
      this.display,
      this.audio,
      {
        onStatusChange: (status, lineNum, errorMsg) =>
          this.handleRunStatus(status, lineNum, errorMsg),
        onInputRequest: (prompt) => this.handleInputRequest(prompt),
        onInputResolved: () => this.handleInputResolved(),
        onAutoFix: (fixes, fixedCode) => this.handleAutoFix(fixes, fixedCode),
        onBinFileMissing: (filename) => this.handleBinFileMissing(filename),
        onBinFilesChanged: () => this.syncBinDiskUi(),
        onProgramLoadedFromDisk: (filename) => {
          this.showToast(`仮想ディスクから「${filename}」を読み込みました`, 'info');
        },
      },
      this.debugLogger
    );
    this.debugLogger.subscribe(() => {
      this.debugLogDirty = true;
      this.state.debugLogCount = this.debugLogger.getEntries().length;
    });

    this.datEditor = new DatEditorController(this.datEditorContainer, {
      listFiles: () => this.interpreter.listBinFiles(),
      getFile: (name) => this.interpreter.getBinFile(name),
      saveFile: (name, bytes, relativePath) => this.interpreter.addBinFile(name, bytes, relativePath),
      onOpenVirtualDisk: () => this.openBinDiskModal(),
      onCreateDemoBin: () => {
        const demo = createDemoBinFile();
        this.interpreter.addBinFile(demo.name, demo.bytes);
        this.datEditor.selectFile(demo.name);
        this.showToast('テスト用 DEMO.BIN を仮想ディスクに作成しました', 'success');
      },
      onToast: (msg, kind) => this.showToast(msg, kind),
      onStatusChanged: () => this.syncDatStatusBadge(),
      onInspectLine: (lang, lineText, col) => {
        if (lang === 'asm') {
          this.inspectAsmCursorLine(lineText);
        } else {
          this.inspectCursorLineCommand(lineText, col, true);
        }
      },
      onClickFeedback: () => {
        this.audio.unlock();
        this.audio.playClick();
      },
    });

    this.buildSampleQuickbar();
    this.buildPaletteCategories();
    this.buildColorLegend();
    this.renderPaletteChips();
    this.bindEvents();
    this.restorePaneSizesSync();
    this.bindPaneSplitters();
    this.restoreCrispDisplaySync();
    this.restoreMsx1SpeedSync();
    this.syncBinDiskUi();

    // Load default sample and boot directly into the workspace
    this.editor.value = SAMPLES[0].code;
    this.resetHistory(SAMPLES[0].code);
    this.asmEditor.value = '';
    this.resetAsmHistory('');
    this.syncEditorMeta();
    this.syncAsmMeta();
    this.renderGuide();

    this.registerWindowHandle();
    this.ensureMsxScreenVisible();
    this.runProgram();
    this.display.forceRedraw();
    this.startLoop();

    // Hydrate saved user code asynchronously without blocking boot
    void this.hydrateSavedCode();
  }

  private parseSavedLayout(saved: string | null): { col: number; row: number } | null {
    if (!saved) return null;
    try {
      const parsed = JSON.parse(saved) as { col?: unknown; row?: unknown };
      const col = typeof parsed.col === 'number' && Number.isFinite(parsed.col) ? parsed.col : null;
      const row = typeof parsed.row === 'number' && Number.isFinite(parsed.row) ? parsed.row : null;
      if (col === null || row === null) return null;
      return { col, row };
    } catch {
      return null;
    }
  }

  private restorePaneSizesSync(): void {
    try {
      const saved = window.localStorage?.getItem(STORAGE_LAYOUT_KEY) ?? null;
      const parsed = this.parseSavedLayout(saved);
      if (parsed) {
        this.applyPaneSizes(parsed.col, parsed.row, false);
        return;
      }
    } catch {
      // Ignore sandboxed iframe SecurityError
    }
    this.applyPaneSizes(DEFAULT_SPLIT_COL, DEFAULT_SPLIT_ROW, false);
  }

  public applyPaneSizes(col: number, row: number, persist = true): void {
    const clampedCol = Math.max(MIN_SPLIT_COL, Math.min(MAX_SPLIT_COL, col));
    const clampedRow = Math.max(MIN_SPLIT_ROW, Math.min(MAX_SPLIT_ROW, row));
    this.splitCol = clampedCol;
    this.splitRow = clampedRow;
    this.state.splitCol = Number(clampedCol.toFixed(4));
    this.state.splitRow = Number(clampedRow.toFixed(4));

    if (this.workspaceEl) {
      this.workspaceEl.style.setProperty('--split-left', `${(clampedCol * 100).toFixed(2)}fr`);
      this.workspaceEl.style.setProperty(
        '--split-right',
        `${((1 - clampedCol) * 100).toFixed(2)}fr`
      );
      this.workspaceEl.style.setProperty('--split-top', `${(clampedRow * 100).toFixed(2)}fr`);
      this.workspaceEl.style.setProperty(
        '--split-bottom',
        `${((1 - clampedRow) * 100).toFixed(2)}fr`
      );
    }

    this.splitterCol?.setAttribute('aria-valuenow', String(Math.round(clampedCol * 100)));
    this.splitterRow?.setAttribute('aria-valuenow', String(Math.round(clampedRow * 100)));

    if (persist) {
      const serialized = JSON.stringify({
        col: Number(clampedCol.toFixed(4)),
        row: Number(clampedRow.toFixed(4)),
      });
      try {
        window.localStorage?.setItem(STORAGE_LAYOUT_KEY, serialized);
      } catch {
        // Ignore sandboxed iframe SecurityError
      }
      saveValue(STORAGE_LAYOUT_KEY, serialized);
    }

    this.display.forceRedraw();
  }

  public resetPaneSizes(axis: 'both' | 'col' | 'row' = 'both', announce = true): void {
    const nextCol = axis === 'row' ? this.splitCol : DEFAULT_SPLIT_COL;
    const nextRow = axis === 'col' ? this.splitRow : DEFAULT_SPLIT_ROW;
    this.applyPaneSizes(nextCol, nextRow, true);
    if (announce) {
      this.showToast('枠サイズを初期設定に戻しました', 'info');
    }
  }

  private bindPaneSplitters(): void {
    const bindAxis = (splitter: HTMLElement | null, axis: 'col' | 'row'): void => {
      if (!splitter) return;
      let activePointerId: number | null = null;
      const bodyClass = axis === 'col' ? 'is-resizing-col' : 'is-resizing-row';

      const updateFromClientPos = (clientX: number, clientY: number): void => {
        const rect = this.workspaceEl.getBoundingClientRect();
        const style = window.getComputedStyle(this.workspaceEl);
        const padLeft = parseFloat(style.paddingLeft) || 0;
        const padRight = parseFloat(style.paddingRight) || 0;
        const padTop = parseFloat(style.paddingTop) || 0;
        const padBottom = parseFloat(style.paddingBottom) || 0;

        if (axis === 'col') {
          const splitW = splitter.getBoundingClientRect().width || 10;
          const usableW = Math.max(1, rect.width - padLeft - padRight - splitW);
          const rawRatio = (clientX - rect.left - padLeft - splitW * 0.5) / usableW;
          this.applyPaneSizes(rawRatio, this.splitRow, false);
        } else {
          const splitH = splitter.getBoundingClientRect().height || 10;
          const usableH = Math.max(1, rect.height - padTop - padBottom - splitH);
          const rawRatio = (clientY - rect.top - padTop - splitH * 0.5) / usableH;
          this.applyPaneSizes(this.splitCol, rawRatio, false);
        }
      };

      const finishDrag = (): void => {
        if (activePointerId === null) return;
        activePointerId = null;
        splitter.classList.remove('is-dragging');
        document.body.classList.remove(bodyClass);
        this.applyPaneSizes(this.splitCol, this.splitRow, true);
      };

      splitter.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.preventDefault();
        activePointerId = e.pointerId;
        splitter.classList.add('is-dragging');
        document.body.classList.add(bodyClass);
        try {
          splitter.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture is unsupported
        }
        updateFromClientPos(e.clientX, e.clientY);
      });

      splitter.addEventListener('pointermove', (e) => {
        if (activePointerId !== e.pointerId) return;
        e.preventDefault();
        updateFromClientPos(e.clientX, e.clientY);
      });

      splitter.addEventListener('pointerup', (e) => {
        if (activePointerId !== e.pointerId) return;
        try {
          splitter.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
        finishDrag();
      });

      splitter.addEventListener('pointercancel', (e) => {
        if (activePointerId !== e.pointerId) return;
        finishDrag();
      });

      splitter.addEventListener('dblclick', (e) => {
        e.preventDefault();
        this.resetPaneSizes(axis, true);
      });

      splitter.addEventListener('keydown', (e) => {
        const step = e.shiftKey ? 0.05 : 0.02;
        if (axis === 'col') {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            this.applyPaneSizes(this.splitCol - step, this.splitRow, true);
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            this.applyPaneSizes(this.splitCol + step, this.splitRow, true);
          } else if (e.key === 'Home' || e.key === 'Enter') {
            e.preventDefault();
            this.resetPaneSizes('col', true);
          }
        } else {
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            this.applyPaneSizes(this.splitCol, this.splitRow - step, true);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            this.applyPaneSizes(this.splitCol, this.splitRow + step, true);
          } else if (e.key === 'Home' || e.key === 'Enter') {
            e.preventDefault();
            this.resetPaneSizes('row', true);
          }
        }
      });
    };

    bindAxis(this.splitterCol, 'col');
    bindAxis(this.splitterRow, 'row');

    window.addEventListener('resize', () => {
      this.display.forceRedraw();
    });
  }

  private parseSavedOutputMode(saved: string | null): DisplayOutputMode | null {
    if (saved === '1' || saved === 'true' || saved === 'hq') return 'hq';
    if (
      saved === '0' ||
      saved === 'false' ||
      saved === 'standard' ||
      saved === 'image' ||
      saved === 'img' ||
      saved === '2'
    ) {
      return 'standard';
    }
    return null;
  }

  private restoreCrispDisplaySync(): void {
    try {
      const saved = window.localStorage?.getItem(STORAGE_CRISP_DISPLAY_KEY) ?? null;
      const mode = this.parseSavedOutputMode(saved);
      if (mode) {
        this.setDisplayOutputMode(mode, false);
        return;
      }
    } catch {
      // Ignore sandboxed iframe SecurityError
    }
    this.setDisplayOutputMode('standard', false);
  }

  private parseSavedMsx1Speed(saved: string | null): boolean | null {
    if (saved === '1' || saved === 'true' || saved === 'msx1') return true;
    if (saved === '0' || saved === 'false' || saved === 'fast') return false;
    return null;
  }

  private restoreMsx1SpeedSync(): void {
    try {
      const saved = window.localStorage?.getItem(STORAGE_MSX1_SPEED_KEY) ?? null;
      const parsed = this.parseSavedMsx1Speed(saved);
      if (parsed !== null) {
        this.setMsx1SpeedMode(parsed, false, false);
        return;
      }
    } catch {
      // Ignore sandboxed iframe SecurityError
    }
    this.setMsx1SpeedMode(false, false, false);
  }

  private async hydrateSavedCode(): Promise<void> {
    const [saved, savedAsm, savedCrisp, savedMsx1Speed, savedLayout] = await Promise.all([
      loadSavedValue(STORAGE_CODE_KEY),
      loadSavedValue(STORAGE_ASM_KEY),
      loadSavedValue(STORAGE_CRISP_DISPLAY_KEY),
      loadSavedValue(STORAGE_MSX1_SPEED_KEY),
      loadSavedValue(STORAGE_LAYOUT_KEY),
    ]);
    const savedMode = this.parseSavedOutputMode(savedCrisp);
    if (savedMode) {
      this.setDisplayOutputMode(savedMode, false);
    }
    const parsedMsx1Speed = this.parseSavedMsx1Speed(savedMsx1Speed);
    if (parsedMsx1Speed !== null) {
      this.setMsx1SpeedMode(parsedMsx1Speed, false, false);
    }
    const parsedLayout = this.parseSavedLayout(savedLayout);
    if (parsedLayout) {
      this.applyPaneSizes(parsedLayout.col, parsedLayout.row, false);
    }
    if (saved && saved.trim().length > 0 && this.editor.value === SAMPLES[0].code && saved !== SAMPLES[0].code) {
      this.editor.value = saved;
      this.resetHistory(saved);
      this.syncEditorMeta();
    }
    if (savedAsm && savedAsm.trim().length > 0 && this.asmEditor.value === '') {
      this.asmEditor.value = savedAsm;
      this.resetAsmHistory(savedAsm);
      this.syncAsmMeta();
    }
  }

  private buildColorLegend(): void {
    this.colorLegend.innerHTML = '';
    if (this.activeEditorTab === 'asm') {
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
        this.colorLegend.appendChild(item);
      }
      const hint = document.createElement('span');
      hint.className = 'legend-jump-hint';
      hint.textContent = '🔗 JP/JR/CALL/DJNZ の飛び先ラベルを同色バッジで強調（クリックでジャンプ）';
      this.colorLegend.appendChild(hint);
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
      this.colorLegend.appendChild(item);
    }
    const hint = document.createElement('span');
    hint.className = 'legend-jump-hint';
    hint.textContent = '🔗 飛び先ペアは同色バッジで強調（行番号クリックでジャンプ）';
    this.colorLegend.appendChild(hint);
  }

  private buildSampleQuickbar(): void {
    this.sampleQuickbar.innerHTML = '';
    for (const s of SAMPLES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sample-pill${s.id === this.activeSampleId ? ' active' : ''}`;
      btn.textContent = s.shortLabel;
      btn.dataset.sampleId = s.id;
      btn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.loadSample(s.id, true);
      });
      this.sampleQuickbar.appendChild(btn);
    }
  }

  private buildPaletteCategories(): void {
    this.paletteCats.innerHTML = '';
    const cats: Array<CommandCategory | 'all'> = [
      'all',
      'display',
      'io',
      'control',
      'graphics',
      'sound',
    ];
    for (const cat of cats) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cat-btn${cat === this.activeCategory ? ' active' : ''}`;
      btn.textContent = CATEGORY_LABELS[cat];
      btn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.activeCategory = cat;
        this.buildPaletteCategories();
        this.renderPaletteChips();
      });
      this.paletteCats.appendChild(btn);
    }
  }

  private renderPaletteChips(): void {
    this.paletteChips.innerHTML = '';
    const list =
      this.activeCategory === 'all'
        ? COMMANDS
        : COMMANDS.filter((c) => c.category === this.activeCategory);

    for (const cmd of list) {
      const chip = document.createElement('div');
      chip.className = `cmd-chip${cmd.id === this.selectedDoc.id ? ' selected' : ''}`;

      const nameBtn = document.createElement('button');
      nameBtn.type = 'button';
      nameBtn.className = 'cmd-chip-name';
      nameBtn.textContent = cmd.keyword;
      nameBtn.title = `${cmd.shortDesc}（クリックで解説、ダブルクリックで挿入）`;
      nameBtn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.selectCommandDoc(cmd);
      });
      nameBtn.addEventListener('dblclick', () => {
        this.audio.unlock();
        this.insertCommandSnippet(cmd);
      });

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'cmd-chip-insert';
      addBtn.textContent = '＋';
      addBtn.title = `${cmd.keyword} を自動採番で挿入`;
      addBtn.addEventListener('click', () => {
        this.audio.unlock();
        this.selectCommandDoc(cmd);
        this.insertCommandSnippet(cmd);
      });

      chip.appendChild(nameBtn);
      chip.appendChild(addBtn);
      this.paletteChips.appendChild(chip);
    }
  }

  private bindEvents(): void {
    // Unlock WebAudio cleanly on first user interaction (browser autoplay policy)
    const unlockOnce = (): void => {
      this.audio.unlock();
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
    window.addEventListener('keydown', unlockOnce, { passive: true });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.binDiskModal.classList.contains('hidden')) {
        e.preventDefault();
        this.closeBinDiskModal();
        return;
      }

      if (
        e.key === 'Escape' &&
        this.isFullscreen &&
        (e.shiftKey || this.interpreter.getStatus() !== 'RUNNING')
      ) {
        e.preventDefault();
        this.toggleFullscreen(false);
        return;
      }

      const active = document.activeElement;
      const isCtrlOrMeta = e.ctrlKey || e.metaKey;
      const isSecondaryInput =
        active === this.msxInputField ||
        active === this.pasteModalText ||
        (active instanceof HTMLTextAreaElement && active.classList.contains('node-inline-editor'));

      // App-level Undo / Redo shortcuts (Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z)
      if (isCtrlOrMeta && !e.altKey && !isSecondaryInput && this.state.screen === 'playing') {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          this.undo();
          return;
        }
        if (key === 'y' || (key === 'z' && e.shiftKey)) {
          e.preventDefault();
          this.redo();
          return;
        }
      }

      // Route keys to MSX BASIC STICK/STRIG/INKEY$/BREAKX when not typing in a text input/textarea
      const isTextInput =
        active instanceof HTMLInputElement &&
        !['file', 'checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'image', 'hidden'].includes(
          (active.type || 'text').toLowerCase()
        );
      const isEditing =
        active instanceof HTMLTextAreaElement ||
        isTextInput ||
        (active instanceof HTMLElement && active.isContentEditable);

      if (isEditing) return;

      this.handleMsxKeyDown(e);
    });

    window.addEventListener('keyup', (e) => {
      this.handleMsxKeyUp(e);
    });

    window.addEventListener('blur', () => {
      this.heldKeys.clear();
      this.pointerInsideCanvas = false;
      this.interpreter.clearInput();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.heldKeys.clear();
        this.pointerInsideCanvas = false;
        this.interpreter.clearInput();
      }
    });

    window.addEventListener('gamepadconnected', (e) => {
      this.updateGamepadBadge();
      const padName = (e as GamepadEvent).gamepad?.id?.split('(')[0]?.trim() || 'USBゲームパッド';
      this.showToast(`🎮 ${padName} を接続しました（STICK / STRIG 対応）`, 'success');
    });

    window.addEventListener('gamepaddisconnected', () => {
      this.pollHardwareGamepad();
      this.updateGamepadBadge();
      this.showToast('🎮 USBゲームパッドの接続が解除されました', 'info');
    });

    const pointerTargets: HTMLElement[] = [this.msxCanvas];
    const getCanvasMsxCoords = (
      e: PointerEvent,
      target: HTMLElement
    ): { px: number; py: number } | null => {
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const canvasW = this.msxCanvas.width || 512;
      const canvasH = this.msxCanvas.height || 384;
      const aspect = canvasW / canvasH;
      let drawW = rect.width;
      let drawH = drawW / aspect;
      if (drawH > rect.height) {
        drawH = rect.height;
        drawW = drawH * aspect;
      }
      const offsetX = (rect.width - drawW) * 0.5;
      const offsetY = (rect.height - drawH) * 0.5;
      const msxH = this.display.screenMode >= 5 ? this.display.gfxHeight : 192;
      const px = Math.max(0, Math.min(255, ((e.clientX - rect.left - offsetX) / drawW) * 256));
      const py = Math.max(0, Math.min(msxH - 1, ((e.clientY - rect.top - offsetY) / drawH) * msxH));
      return { px, py };
    };

    const syncPadAndButtons = (
      e: PointerEvent,
      target: HTMLElement,
      leftOverride?: boolean,
      rightOverride?: boolean
    ): void => {
      const coords = getCanvasMsxCoords(e, target);
      if (!coords) return;
      const left = leftOverride ?? (e.buttons & 1) !== 0;
      const right = rightOverride ?? (e.buttons & 2) !== 0;
      this.interpreter.setPadState(coords.px, coords.py, left, right);
    };

    for (const target of pointerTargets) {
      target.addEventListener('pointerenter', (e) => {
        const coords = getCanvasMsxCoords(e, target);
        if (!coords) return;
        this.pointerInsideCanvas = true;
        this.pointerCanvasX = coords.px;
        this.pointerCanvasY = coords.py;
        this.syncMousePositionToInterpreter(coords.px, coords.py);
        syncPadAndButtons(e, target);
      });

      target.addEventListener('pointerdown', (e) => {
        this.audio.unlock();
        const coords = getCanvasMsxCoords(e, target);
        if (coords) {
          this.pointerInsideCanvas = true;
          this.pointerCanvasX = coords.px;
          this.pointerCanvasY = coords.py;
          this.syncMousePositionToInterpreter(coords.px, coords.py);
          if (this.interpreter.getStatus() === 'RUNNING') {
            const left = (e.buttons & 1) !== 0 || e.button === 0;
            const right = (e.buttons & 2) !== 0 || e.button === 2;
            this.interpreter.setPadState(coords.px, coords.py, left, right);
          }
        }
        this.focusMsxScreen();
      });

      target.addEventListener('pointermove', (e) => {
        const coords = getCanvasMsxCoords(e, target);
        if (!coords) return;
        this.pointerInsideCanvas = true;
        this.pointerCanvasX = coords.px;
        this.pointerCanvasY = coords.py;
        this.syncMousePositionToInterpreter(coords.px, coords.py);
        if (this.interpreter.getStatus() === 'RUNNING' || (e.buttons & 3) === 0) {
          syncPadAndButtons(e, target);
        }
      });

      target.addEventListener('pointerup', (e) => {
        syncPadAndButtons(e, target);
      });

      target.addEventListener('pointerleave', (e) => {
        this.pointerInsideCanvas = false;
        syncPadAndButtons(e, target, false, false);
      });

      target.addEventListener('pointercancel', () => {
        this.pointerInsideCanvas = false;
        this.interpreter.setPadState(this.virtualMouseX, this.virtualMouseY, false, false);
      });

      target.addEventListener('contextmenu', (e) => {
        if (this.interpreter.getStatus() === 'RUNNING') {
          e.preventDefault();
        }
      });
    }

    const releasePointerButtons = (): void => {
      this.interpreter.setPadState(this.pointerCanvasX, this.pointerCanvasY, false, false);
    };
    window.addEventListener('pointerup', releasePointerButtons);
    window.addEventListener('mouseup', releasePointerButtons);
    window.addEventListener('pointercancel', releasePointerButtons);

    // Auto-Fix panel buttons
    this.btnAutofixApply.addEventListener('click', () => {
      this.audio.unlock();
      this.applyAutoFixes();
    });
    this.btnAutofixClose.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.autofixPanel.classList.add('hidden');
    });

    // Debug Log toggle & actions
    this.btnDebugLog.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.btnDebugLog.blur();
      this.toggleDebugLog();
    });

    this.btnDebugClose.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.toggleDebugLog(false);
    });

    this.btnDebugCopy.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      void this.copyDebugLogs();
    });

    this.btnDebugClear.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.clearDebugLogs();
    });

    // MSX1 3.58MHz / MSX1 BASIC speed throttling toggle (⚡ 高速 ↔ 🐢 MSX1速度)
    this.btnMsx1Speed.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.btnMsx1Speed.blur();
      this.setMsx1SpeedMode(!this.msx1SpeedMode, true, true);
    });

    // Output mode toggle (標準2D ↔ 高画質, unified single 2D canvas)
    this.btnCrispMode.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.btnCrispMode.blur();
      const nextMode: DisplayOutputMode =
        this.displayOutputMode === 'standard' ? 'hq' : 'standard';
      this.setDisplayOutputMode(nextMode, true, true);
    });

    // Clicking the MSX border area around the canvas also focuses MSX screen for keyboard play
    this.msxScreenStage.addEventListener('pointerdown', (e) => {
      if (e.target === this.msxScreenStage) {
        this.focusMsxScreen();
      }
    });

    // Fullscreen output toggle & fullscreen quick run/stop
    this.btnFullscreen.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.btnFullscreen.blur();
      this.toggleFullscreen();
    });

    this.btnFsRun.addEventListener('click', () => {
      this.audio.unlock();
      this.btnFsRun.blur();
      this.runProgram();
    });

    this.btnFsStop.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.btnFsStop.blur();
      this.togglePauseProgram();
    });

    // Master sound toggle (BGM + MSX PSG/FM/BEEP/PLAY + UI SFX)
    this.btnBgm.addEventListener('click', () => {
      this.toggleSound();
    });
    this.btnFsBgm?.addEventListener('click', () => {
      this.btnFsBgm?.blur();
      this.toggleSound();
    });

    // BASIC / ASM editor tabs
    this.tabBasic.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.setEditorTab('basic');
    });
    this.tabAsm.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.setEditorTab('asm');
    });
    this.tabDat.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.setEditorTab('dat');
    });

    this.btnAsmSample.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playRenumChime();
      this.setAsmEditorCode(ASM_SAMPLE_CODE, true);
      this.showToast('Z80 アセンブリサンプルを挿入しました（▶ 実行でアセンブル＆起動できます）', 'success');
    });

    this.btnAsmErrorClose.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.asmErrorPanel.classList.add('hidden');
    });

    // Editor primary buttons
    this.btnRun.addEventListener('click', () => {
      this.audio.unlock();
      this.btnRun.blur();
      this.editor.blur();
      this.asmEditor.blur();
      this.runProgram();
    });

    this.btnStop.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.btnStop.blur();
      this.togglePauseProgram();
    });

    this.btnRenum.addEventListener('click', () => {
      this.audio.unlock();
      this.renumEditor(true);
    });

    this.btnColorCode.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.toggleColorCoding();
    });

    this.btnNodeView.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.toggleNodeView();
    });

    this.btnLoad.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.fileLoadInput.value = '';
      this.fileLoadInput.click();
    });

    this.fileLoadInput.addEventListener('change', () => {
      const files = this.fileLoadInput.files;
      if (!files || files.length === 0) return;
      window.focus();
      void this.handleBrowserFileList(Array.from(files), {
        source: 'load-btn',
        autoRun: true,
      });
    });

    this.btnSave.addEventListener('click', () => {
      void this.saveProgramFile();
      this.audio.unlock();
      this.audio.playClick();
    });

    this.btnSaveZip.addEventListener('click', () => {
      void this.saveProjectZip();
      this.audio.unlock();
      this.audio.playClick();
    });

    this.btnSaveState?.addEventListener('click', () => {
      void this.saveStateFile();
      this.audio.unlock();
      this.audio.playClick();
    });

    this.btnCopy.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      void this.copyProgram();
    });

    this.btnPaste.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      void this.openPasteFlow();
    });

    this.btnClear.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.interpreter.stop();
      if (this.activeEditorTab === 'asm') {
        this.setAsmEditorCode('', true);
        this.interpreter.setAssembledBinary(null);
        this.clearAsmErrors();
        this.showToast('ASMコードをクリアしました (Ctrl+Zで復元可)', 'info');
      } else {
        this.loadedFileBaseName = null;
        this.setEditorCode('', true);
        this.display.showBootBanner();
        this.showToast('プログラムをクリアしました (NEW / Ctrl+Zで復元可)', 'info');
      }
    });

    // Editor input, scroll, cursor tracking, and smart paste
    this.editor.addEventListener('input', (e) => {
      const ie = e as InputEvent;
      const immediate =
        ie.inputType === 'insertFromPaste' ||
        ie.inputType === 'deleteByCut' ||
        ie.inputType === 'insertLineBreak' ||
        ie.inputType === 'insertFromDrop';
      this.scheduleHistoryCommit(immediate);
      this.updateCursorLine();
      this.syncEditorMeta();
      this.inspectCursorLineCommand();
      saveValue(STORAGE_CODE_KEY, this.editor.value);
    });

    this.editor.addEventListener('scroll', () => {
      this.lineGutter.scrollTop = this.editor.scrollTop;
      this.editorHighlightLayer.scrollTop = this.editor.scrollTop;
    });

    this.editor.addEventListener('click', () => {
      this.updateCursorLine();
      this.inspectCursorLineCommand(undefined, undefined, true);
      if (this.colorCodingEnabled) this.renderColorCodingOverlay();
    });
    this.editor.addEventListener('mouseup', () => {
      this.updateCursorLine();
      this.inspectCursorLineCommand(undefined, undefined, true);
    });
    this.editor.addEventListener('keyup', () => {
      this.updateCursorLine();
      this.inspectCursorLineCommand();
      if (this.colorCodingEnabled) this.renderColorCodingOverlay();
    });
    this.editor.addEventListener('select', () => {
      this.inspectCursorLineCommand();
    });

    this.editor.addEventListener('paste', (e) => {
      if (!this.chkAutoRenum.checked) return;
      const pasted = e.clipboardData?.getData('text/plain');
      if (!pasted) return;
      // Only intercept multi-line pastes or pastes containing line numbers so normal small word pastes feel natural
      if (pasted.includes('\n') || /^\s*\d{1,5}(?:\s|[A-Za-z?'_:])/.test(pasted)) {
        e.preventDefault();
        const selStart = this.editor.selectionStart ?? this.editor.value.length;
        const selEnd = this.editor.selectionEnd ?? selStart;
        const res = mergePastedCodeWithSelection(
          this.editor.value,
          selStart,
          selEnd,
          pasted,
          true
        );
        this.setEditorCode(res.code, true, true, res.cursorPos);
        this.audio.playRenumChime();
        this.showToast(res.summary, 'success');
      }
    });

    // ASM Editor input, scroll & cursor tracking (real-time guide + color-coding)
    this.asmEditor.addEventListener('input', (e) => {
      const ie = e as InputEvent;
      const immediate =
        ie.inputType === 'insertFromPaste' ||
        ie.inputType === 'deleteByCut' ||
        ie.inputType === 'insertLineBreak' ||
        ie.inputType === 'insertFromDrop';
      this.scheduleAsmHistoryCommit(immediate);
      this.asmErrorLines.clear();
      this.updateAsmCursorLine();
      this.syncAsmMeta();
      this.inspectAsmCursorLine();
      saveValue(STORAGE_ASM_KEY, this.asmEditor.value);
    });

    this.asmEditor.addEventListener('scroll', () => {
      this.asmLineGutter.scrollTop = this.asmEditor.scrollTop;
      this.asmHighlightLayer.scrollTop = this.asmEditor.scrollTop;
    });

    this.asmEditor.addEventListener('click', () => {
      this.updateAsmCursorLine();
      this.inspectAsmCursorLine();
      if (this.colorCodingEnabled) this.renderAsmColorCodingOverlay();
    });

    this.asmEditor.addEventListener('keyup', () => {
      this.updateAsmCursorLine();
      this.inspectAsmCursorLine();
      if (this.colorCodingEnabled) this.renderAsmColorCodingOverlay();
    });

    // Guide tabs
    for (const tabBtn of this.guideTabs) {
      tabBtn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playClick();
        const tab = tabBtn.dataset.tab as 'doc' | 'samples' | 'colors';
        this.activeGuideTab = tab;
        for (const b of this.guideTabs) {
          const active = b === tabBtn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        }
        this.renderGuide();
      });
    }

    // MSX INPUT / INKEY$ fallback submission
    this.msxInputForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const status = this.interpreter.getStatus();
      if (status === 'INPUT') {
        this.audio.unlock();
        this.audio.playClick();
        const val = this.msxInputField.value;
        this.msxInputField.value = '';
        this.interpreter.submitInput(val);
        return;
      }
      if (status === 'RUNNING' && this.msxInputForm.dataset.mode === 'inkey') {
        this.audio.unlock();
        const val = this.msxInputField.value;
        this.msxInputField.value = '';
        if (val.length > 0) {
          this.pushInkeyText(val);
        } else {
          this.interpreter.pushInkey('\r');
        }
        this.focusMsxScreen();
      }
    });

    this.msxInputField.addEventListener('input', (e) => {
      if (this.interpreter.getStatus() !== 'RUNNING') return;
      if (this.msxInputForm.dataset.mode !== 'inkey') return;
      if ((e as InputEvent).isComposing) return;
      const val = this.msxInputField.value;
      if (!val) return;
      this.audio.unlock();
      this.msxInputField.value = '';
      this.pushInkeyText(val);
    });

    this.msxInputField.addEventListener('compositionend', () => {
      if (this.interpreter.getStatus() !== 'RUNNING') return;
      if (this.msxInputForm.dataset.mode !== 'inkey') return;
      const val = this.msxInputField.value;
      if (!val) return;
      this.audio.unlock();
      this.msxInputField.value = '';
      this.pushInkeyText(val);
    });

    // Paste modal
    this.pasteModalClose.addEventListener('click', () => this.closePasteModal());
    this.pasteModal.addEventListener('click', (e) => {
      if (e.target === this.pasteModal) this.closePasteModal();
    });
    this.pasteBtnAppend.addEventListener('click', () => this.applyPasteModal(false));
    this.pasteBtnReplace.addEventListener('click', () => this.applyPasteModal(true));

    // Virtual Disk (.BIN) modal & file upload / drag-and-drop
    this.btnBinDisk.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.openBinDiskModal();
    });
    this.binDiskModalClose.addEventListener('click', () => this.closeBinDiskModal());
    this.btnBinDiskDone.addEventListener('click', () => this.closeBinDiskModal());
    this.binDiskModal.addEventListener('click', (e) => {
      if (e.target === this.binDiskModal) this.closeBinDiskModal();
    });
    this.btnBinDiskUpload.addEventListener('click', (e) => {
      e.stopPropagation();
      this.audio.unlock();
      this.audio.playClick();
      this.binDiskFileInput.value = '';
      this.binDiskFileInput.click();
    });
    this.binDiskDropzone.addEventListener('click', () => {
      this.audio.unlock();
      this.binDiskFileInput.value = '';
      this.binDiskFileInput.click();
    });
    this.binDiskDropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.binDiskFileInput.value = '';
        this.binDiskFileInput.click();
      }
    });
    this.binDiskFileInput.addEventListener('change', () => {
      const files = this.binDiskFileInput.files;
      if (!files || files.length === 0) return;
      window.focus();
      void this.handleBrowserFileList(Array.from(files), {
        source: 'bindisk',
        autoRun: true,
      });
    });

    // Virtual Disk modal dropzone
    this.binDiskDropzone.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      this.binDiskDropzone.classList.add('drag-over');
    });
    this.binDiskDropzone.addEventListener('dragleave', (e) => {
      e.stopPropagation();
      this.binDiskDropzone.classList.remove('drag-over');
    });
    this.binDiskDropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.binDiskDropzone.classList.remove('drag-over');
      this.hideGlobalDropOverlay();
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      this.audio.unlock();
      window.focus();
      void this.handleBrowserFileList(Array.from(files), {
        source: 'bindisk',
        autoRun: true,
      });
    });

    // Global workspace drag-and-drop (.zip, .bas, .bin, .dat, multi-file auto-launch)
    const isFileDrag = (e: DragEvent): boolean =>
      Boolean(e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files'));

    window.addEventListener('dragenter', (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      this.globalDragDepth++;
      if (this.binDiskModal.classList.contains('hidden')) {
        this.globalDropOverlay.classList.remove('hidden');
      }
    });
    window.addEventListener('dragover', (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
      if (this.binDiskModal.classList.contains('hidden')) {
        this.globalDropOverlay.classList.remove('hidden');
      }
    });
    window.addEventListener('dragleave', (e) => {
      if (!isFileDrag(e)) return;
      this.globalDragDepth = Math.max(0, this.globalDragDepth - 1);
      if (this.globalDragDepth === 0) {
        this.hideGlobalDropOverlay();
      }
    });
    window.addEventListener('drop', (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      this.hideGlobalDropOverlay();
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      this.audio.unlock();
      window.focus();
      const inBinModal = !this.binDiskModal.classList.contains('hidden');
      void this.handleBrowserFileList(Array.from(files), {
        source: inBinModal ? 'bindisk' : 'global-drop',
        autoRun: true,
      });
    });

    this.btnBinDiskDemo.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playRenumChime();
      const demo = createDemoBinFile();
      this.interpreter.addBinFile(demo.name, demo.bytes);
      this.showToast(
        `テスト用マシン語「${demo.name}」(${formatHex16(demo.startAddr)}) を仮想ディスクに追加しました！`,
        'success'
      );
    });

    this.btnBinDiskClear.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      const removedCount = this.interpreter.clearBinFiles();
      if (removedCount > 0) {
        this.showToast(
          `仮想ディスクのファイル（${removedCount}件）をすべてクリアしました`,
          'info'
        );
      }
    });
  }

  private focusMsxScreen(): void {
    if (
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== this.msxInputField &&
      document.activeElement !== this.msxCanvas
    ) {
      document.activeElement.blur();
    }
    try {
      window.focus();
      this.msxCanvas.focus({ preventScroll: true });
    } catch {
      // Ignore focus errors in restricted frames
    }
  }

  private pushInkeyText(text: string): void {
    for (const rawCh of text) {
      if (rawCh === '\u3000') {
        this.interpreter.pushInkey(' ');
        continue;
      }
      const cp = rawCh.charCodeAt(0);
      const normalized =
        cp >= 0xff01 && cp <= 0xff5e ? String.fromCharCode(cp - 0xfee0) : rawCh;
      if (normalized >= 'a' && normalized <= 'z') {
        this.interpreter.pushInkey(normalized.toUpperCase());
      } else {
        this.interpreter.pushInkey(normalized);
      }
    }
  }

  private handleMsxKeyDown(e: KeyboardEvent): void {
    const isCtrlOrMeta = e.ctrlKey || e.metaKey;

    // MSX CTRL+STOP / Break (Pause/Break key, Cancel from Ctrl+Break, or Ctrl+Escape)
    if (
      this.interpreter.getStatus() === 'RUNNING' &&
      (e.code === 'Pause' ||
        e.key === 'Pause' ||
        e.key === 'Cancel' ||
        (e.ctrlKey && e.code === 'Escape'))
    ) {
      e.preventDefault();
      this.heldKeys.add('Pause');
      this.syncKeyboardToInterpreter();
      return;
    }

    // MSX GRAPH (AltLeft) / CODE (AltRight) keys when running a program
    if (
      this.interpreter.getStatus() === 'RUNNING' &&
      (e.code === 'AltLeft' || e.code === 'AltRight')
    ) {
      e.preventDefault();
      this.heldKeys.add(e.code);
      this.syncKeyboardToInterpreter();
      return;
    }

    // Never intercept Ctrl/Cmd/Alt shortcuts (Ctrl+V, Ctrl+C, Ctrl+X, Ctrl+A, etc.) for MSX game input
    if (isCtrlOrMeta || e.altKey) return;

    if (this.interpreter.getStatus() !== 'RUNNING') return;

    const code =
      e.code ||
      (e.key === ' ' || e.key === '\u3000'
        ? 'Space'
        : e.key === 'Enter'
          ? 'Enter'
          : e.key === 'Escape'
            ? 'Escape'
            : '');
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space' ||
      code === 'Tab' ||
      code === 'Home' ||
      code === 'Insert' ||
      code === 'Delete' ||
      e.key === '/' ||
      e.key === "'"
    ) {
      e.preventDefault();
    }
    const fKeyMatch = code.match(/^F([1-9]|10)$/);
    if (fKeyMatch) {
      e.preventDefault();
      this.interpreter.triggerFunctionKey(parseInt(fKeyMatch[1], 10));
    }
    if (code) {
      this.heldKeys.add(code);
      this.syncKeyboardToInterpreter();
    }
    const pushFromPhysicalCode = (): boolean => {
      if (/^Key([A-Z])$/.test(code)) {
        this.interpreter.pushInkey(code.slice(3));
        return true;
      }
      if (/^Digit([0-9])$/.test(code)) {
        this.interpreter.pushInkey(code.slice(5));
        return true;
      }
      if (/^Numpad([0-9])$/.test(code)) {
        this.interpreter.pushInkey(code.slice(6));
        return true;
      }
      return false;
    };
    if (code === 'Space') {
      this.interpreter.pushInkey(' ');
    } else if (code === 'Enter' || code === 'NumpadEnter' || e.key === 'Enter') {
      e.preventDefault();
      this.interpreter.pushInkey('\r');
    } else if (code === 'ArrowRight' || e.key === 'ArrowRight') {
      this.interpreter.pushInkey('\x1c'); // MSX Right cursor (CHR$(28))
    } else if (code === 'ArrowLeft' || e.key === 'ArrowLeft') {
      this.interpreter.pushInkey('\x1d'); // MSX Left cursor (CHR$(29))
    } else if (code === 'ArrowUp' || e.key === 'ArrowUp') {
      this.interpreter.pushInkey('\x1e'); // MSX Up cursor (CHR$(30))
    } else if (code === 'ArrowDown' || e.key === 'ArrowDown') {
      this.interpreter.pushInkey('\x1f'); // MSX Down cursor (CHR$(31))
    } else if (code === 'Tab' || e.key === 'Tab') {
      this.interpreter.pushInkey('\t'); // MSX Tab (CHR$(9))
    } else if (code === 'Home' || e.key === 'Home') {
      this.interpreter.pushInkey('\x0b'); // MSX Home (CHR$(11))
    } else if (code === 'Insert' || e.key === 'Insert') {
      this.interpreter.pushInkey('\x12'); // MSX INS (CHR$(18))
    } else if (code === 'Delete' || e.key === 'Delete') {
      this.interpreter.pushInkey('\x7f'); // MSX DEL (CHR$(127))
    } else if (code === 'Backspace' || e.key === 'Backspace') {
      e.preventDefault();
      this.interpreter.pushInkey('\b');
    } else if (code === 'Escape' || e.key === 'Escape') {
      e.preventDefault();
      this.interpreter.pushInkey('\x1b');
    } else if (e.key === '\u3000') {
      this.interpreter.pushInkey(' ');
    } else if (e.key === 'Process' || e.key === 'Unidentified' || e.key === 'Dead' || e.isComposing) {
      // Japanese IME, dead keys, or mobile virtual keyboard: fall back to physical key code
      pushFromPhysicalCode();
    } else if (e.key.length === 1) {
      // Normalize fullwidth ASCII (e.g. ｅ/Ｅ/１) to halfwidth ASCII
      const cp = e.key.charCodeAt(0);
      const normalized =
        cp >= 0xff01 && cp <= 0xff5e ? String.fromCharCode(cp - 0xfee0) : e.key;
      if (normalized >= '\x20' && normalized <= '\x7e') {
        // MSX boots with CAPS OFF (uppercase ASCII by default); send uppercase A-Z for INKEY$/INPUT$
        const ch =
          normalized >= 'a' && normalized <= 'z' ? normalized.toUpperCase() : normalized;
        this.interpreter.pushInkey(ch);
      } else if (!pushFromPhysicalCode()) {
        this.interpreter.pushInkey(normalized);
      }
    } else {
      pushFromPhysicalCode();
    }
  }

  private handleMsxKeyUp(e: KeyboardEvent): void {
    let changed = e.code ? this.heldKeys.delete(e.code) : false;
    if ((e.key === ' ' || e.key === '\u3000') && this.heldKeys.delete('Space')) {
      changed = true;
    }
    if (e.key === 'Enter') {
      if (this.heldKeys.delete('Enter')) changed = true;
      if (this.heldKeys.delete('NumpadEnter')) changed = true;
    }
    if (e.key === 'Escape' && this.heldKeys.delete('Escape')) {
      changed = true;
    }
    if (
      (e.key === 'Pause' || e.key === 'Cancel' || e.code === 'Escape' || e.key === 'Control') &&
      this.heldKeys.delete('Pause')
    ) {
      changed = true;
    }
    if (
      changed ||
      e.code === 'Space' ||
      e.key === ' ' ||
      e.code === 'KeyZ' ||
      e.code === 'Enter' ||
      e.code === 'NumpadEnter'
    ) {
      this.syncKeyboardToInterpreter();
    }
  }

  public startApp(): void {
    this.audio.unlock();
    this.heldKeys.clear();
    this.interpreter.clearInput();
    this.audio.playRunChime();
    this.state.screen = 'playing';
    this.ensureMsxScreenVisible();
    this.runProgram();
    this.display.forceRedraw();
  }

  public loadSample(sampleId: string, autoRun = false): void {
    const sample = SAMPLES.find((s) => s.id === sampleId);
    if (!sample) return;
    this.interpreter.stop();
    this.loadedFileBaseName = null;
    this.activeSampleId = sample.id;
    this.state.activeSample = sample.id;
    this.editingNodeId = null;
    this.setEditorCode(sample.code, true);
    this.buildSampleQuickbar();
    this.showToast(`サンプル「${sample.title}」を読み込みました`, 'success');
    if (autoRun) {
      this.runProgram();
    }
  }

  private syncCodeToolButtons(): void {
    if (this.activeEditorTab === 'dat') {
      const canCode = this.datEditor?.supportsCodeFeatures() ?? false;
      const lang = this.datEditor?.getProgramLang();
      const langLabel = lang === 'asm' ? 'Z80 ASM' : 'MSX BASIC';
      this.btnColorCode.disabled = !canCode;
      this.btnNodeView.disabled = !canCode;
      this.btnColorCode.title = canCode
        ? `DAT 内 ${langLabel} ファイルを役割・ジャンプ関係で色分け表示`
        : 'BASIC / ASM として判定できるテキストファイルを選択すると色分けが有効になります';
      this.btnNodeView.title = canCode
        ? `DAT 内 ${langLabel} ファイルを役割別ノードに分割してクリック編集`
        : 'BASIC / ASM として判定できるテキストファイルを選択するとノード表示が有効になります';
    } else {
      this.btnColorCode.disabled = false;
      this.btnNodeView.disabled = false;
      this.btnColorCode.title =
        '役割ごと・ジャンプ先関係で色分け表示（BASIC / ASM / DATプログラム対応）';
      this.btnNodeView.title =
        '役割ごとのノードカードに分割し、クリックして直接編集（BASIC / ASM / DATプログラム対応）';
    }
  }

  private syncDatStatusBadge(): void {
    const info = this.datEditor?.getStatusSummary();
    if (!info) return;
    this.datStatusBadge.textContent = info.text;
    const cls = info.isDirty
      ? 'status-pill status-warn'
      : info.hasFile
        ? 'status-pill status-ok'
        : 'status-pill status-asm-idle';
    this.datStatusBadge.className = `${cls}${this.activeEditorTab === 'dat' ? '' : ' hidden'}`;
    this.state.datSelectedFile = this.datEditor.getSelectedFileName();
    this.state.datViewMode = this.datEditor.getViewMode();
    this.syncCodeToolButtons();
  }

  public setEditorTab(tab: 'basic' | 'asm' | 'dat'): void {
    this.activeEditorTab = tab;
    this.state.editorTab = tab;
    this.editingNodeId = null;
    this.highlightedNodeId = null;

    const isBasic = tab === 'basic';
    const isAsm = tab === 'asm';
    const isDat = tab === 'dat';

    this.tabBasic.classList.toggle('active', isBasic);
    this.tabBasic.setAttribute('aria-selected', String(isBasic));
    this.tabAsm.classList.toggle('active', isAsm);
    this.tabAsm.setAttribute('aria-selected', String(isAsm));
    this.tabDat.classList.toggle('active', isDat);
    this.tabDat.setAttribute('aria-selected', String(isDat));

    this.statusBadge.classList.toggle('hidden', !isBasic);
    this.asmStatusBadge.classList.toggle('hidden', !isAsm);
    this.datStatusBadge.classList.toggle('hidden', !isDat);
    this.autoRenumWrap.classList.toggle('hidden', !isBasic);
    this.paletteSection.classList.toggle('hidden', !isBasic);
    this.asmInfoBar.classList.toggle('hidden', !isAsm);

    for (const el of this.basicOnlyCtrls) {
      el.classList.toggle('hidden', !isBasic);
    }
    for (const el of this.asmOnlyCtrls) {
      el.classList.toggle('hidden', !isAsm);
    }
    for (const el of this.codeOnlyCtrls) {
      el.classList.toggle('hidden', isDat);
    }

    if (isDat) {
      this.colorLegend.classList.add('hidden');
      this.editorContainer.classList.add('hidden');
      this.asmEditorContainer.classList.add('hidden');
      this.nodeViewContainer.classList.add('hidden');
      this.datEditorContainer.classList.remove('hidden');
      this.datEditor.refreshFileList();
      this.datEditor.setColorCoding(this.colorCodingEnabled);
      this.datEditor.setNodeView(this.nodeViewEnabled);
      this.syncDatStatusBadge();
    } else {
      this.datEditorContainer.classList.add('hidden');
      this.buildColorLegend();
      this.colorLegend.classList.toggle('hidden', !this.colorCodingEnabled);
      this.editorContainer.classList.toggle('color-coded', this.colorCodingEnabled);
      this.asmEditorContainer.classList.toggle('color-coded', this.colorCodingEnabled);
      this.syncCodeToolButtons();

      if (isBasic) {
        this.asmEditorContainer.classList.add('hidden');
        this.editorContainer.classList.toggle('hidden', this.nodeViewEnabled);
        this.nodeViewContainer.classList.toggle('hidden', !this.nodeViewEnabled);
        this.syncEditorMeta();
        this.inspectCursorLineCommand();
      } else {
        this.editorContainer.classList.add('hidden');
        this.asmEditorContainer.classList.toggle('hidden', this.nodeViewEnabled);
        this.nodeViewContainer.classList.toggle('hidden', !this.nodeViewEnabled);
        this.updateAsmCursorLine();
        this.syncAsmMeta();
        this.inspectAsmCursorLine();
      }
    }
    this.renderGuide();
  }

  public togglePauseProgram(): void {
    const status = this.interpreter.getStatus();
    if (status === 'PAUSED') {
      this.heldKeys.clear();
      this.interpreter.clearInput();
      if (this.interpreter.resumeExecution()) {
        if (this.interpreter.getStatus() === 'INPUT') {
          this.msxInputField.disabled = false;
          this.msxInputSubmit.disabled = false;
          this.msxInputField.focus();
        }
        this.showToast('一時停止した場所から再開しました', 'info');
      }
      return;
    }
    if (status === 'RUNNING' || status === 'INPUT') {
      this.heldKeys.clear();
      this.interpreter.clearInput();
      if (this.interpreter.pauseExecution()) {
        if (status === 'INPUT') {
          this.msxInputField.disabled = true;
          this.msxInputSubmit.disabled = true;
        }
        this.showToast(
          '一時停止しました（もう一度押すと続きから再開、▶ 実行で最初からやり直し）',
          'warn'
        );
      }
    }
  }

  public runProgram(): void {
    // Focus MSX screen and release editor/file focus so INKEY$/STICK/STRIG receive keys immediately (including auto-run)
    this.focusMsxScreen();
    this.heldKeys.clear();
    this.interpreter.clearInput();
    const basicCode = this.editor.value;
    const asmCode = this.asmEditor.value;
    const hasBasic = basicCode.trim().length > 0;
    const hasAsm = asmCode.trim().length > 0;

    let asmSummary: { startAddr: number; byteLen: number; execAddr: number } | null = null;

    if (hasAsm) {
      const asmResult = assembleZ80(asmCode);
      if (!asmResult.ok) {
        this.interpreter.stop();
        this.showAsmErrors(asmResult.errors);
        this.state.lastError = `ASM ${asmResult.errors[0].line}行目: ${asmResult.errors[0].message}`;
        this.showToast(
          `Z80 アセンブルエラー（${asmResult.errors.length}件）: ${asmResult.errors[0].line}行目 ${asmResult.errors[0].message}`,
          'error'
        );
        return;
      }

      this.clearAsmErrors();
      this.state.asmStartAddr = asmResult.startAddr;

      const binBytes = asmResult.hasMsxBsaveHeader
        ? asmResult.rawBytes
        : buildMsxBinBytes(asmResult.startAddr, asmResult.bytes, asmResult.execAddr);
      const primaryBin = this.interpreter.addBinFile('PROGRAM.BIN', binBytes);
      if (asmResult.outputName && asmResult.outputName.toUpperCase() !== 'PROGRAM.BIN') {
        this.interpreter.addBinFile(asmResult.outputName, binBytes);
      }

      this.interpreter.setAssembledBinary({
        segments: asmResult.segments,
        startAddr: asmResult.startAddr,
        execAddr: asmResult.execAddr,
        binFile: primaryBin,
      });

      asmSummary = {
        startAddr: asmResult.startAddr,
        byteLen: asmResult.bytes.length,
        execAddr: asmResult.execAddr,
      };
      this.asmStatusBadge.textContent = `ASM OK (${asmResult.bytes.length}B · ${formatHex16(asmResult.startAddr)})`;
      this.asmStatusBadge.className = `status-pill status-ok${this.activeEditorTab === 'asm' ? '' : ' hidden'}`;
    } else {
      this.clearAsmErrors();
      this.interpreter.setAssembledBinary(null);
      this.state.asmStartAddr = null;
    }

    // Standalone ASM execution when BASIC tab is empty
    if (!hasBasic && hasAsm && asmSummary) {
      this.audio.playRunChime();
      this.state.score += 1;
      this.virtualMouseX = 128;
      this.virtualMouseY = 96;
      this.interpreter.runMachineCodeOnly();
      this.syncOutputState();
      this.showToast(
        `Z80 アセンブリを ${formatHex16(asmSummary.startAddr)} へアセンブルして実行しました（${asmSummary.byteLen}B）`,
        'success'
      );
      return;
    }

    // If editor is empty but files exist on the virtual disk, auto-select & launch from virtual disk
    if (!hasBasic && !hasAsm) {
      const diskFiles = this.interpreter.listBinFiles();
      if (diskFiles.length > 0) {
        const diskBas = selectMainBasicFile(diskFiles);
        if (diskBas) {
          const decoded = decodeBasicBuffer(diskBas.bytes);
          if (decoded.trim().length > 0) {
            this.debugLogger.info(
              'DISK',
              `エディタ空のため仮想ディスクから "${diskBas.name}" を自動起動`,
              { detail: `仮想ディスク ${diskFiles.length}件` }
            );
            this.loadBasicCodeIntoEditor(diskBas.name, decoded, true);
            this.showToast(`仮想ディスクから「${diskBas.name}」を自動起動しました！`, 'success');
            return;
          }
        }
        const diskBin = selectMainBinFile(diskFiles);
        if (diskBin) {
          const stub = this.buildBinLaunchStub(diskBin.name, diskBin.isRom);
          const romMeta = diskBin.isMegaRom
            ? `MegaROM ${diskBin.megaRomMapperLabel ?? 'ASCII8'} / ${Math.round(diskBin.bytes.length / 1024)}KB / INIT ${formatHex16(diskBin.execAddr)}`
            : `${formatHex16(diskBin.startAddr)}〜${formatHex16(diskBin.endAddr)} / INIT ${formatHex16(diskBin.execAddr)}`;
          this.debugLogger.info(
            'DISK',
            diskBin.isRom
              ? `エディタ空のため仮想ディスクから "${diskBin.name}" を ROM 起動 (${romMeta})`
              : `エディタ空のため仮想ディスクから "${diskBin.name}" を BLOAD 起動`,
            { detail: `仮想ディスク ${diskFiles.length}件` }
          );
          this.loadBasicCodeIntoEditor(diskBin.name, stub, true);
          this.showToast(
            diskBin.isRom
              ? diskBin.isMegaRom
                ? `仮想ディスクから「${diskBin.name}」を MegaROM (${diskBin.megaRomMapperLabel ?? 'ASCII8'}) 起動しました！`
                : `仮想ディスクから「${diskBin.name}」を ROM 起動しました！`
              : `仮想ディスクから「${diskBin.name}」を BLOAD 起動しました！`,
            'success'
          );
          return;
        }
      }
    }

    // Auto-resolve any line-number conflicts before running if auto-renum is checked
    if (this.chkAutoRenum.checked) {
      const conflict = detectLineConflicts(this.editor.value);
      if (conflict.hasConflict) {
        this.renumEditor(false);
      }
    }
    this.audio.playRunChime();
    this.state.score += 1;
    this.virtualMouseX = 128;
    this.virtualMouseY = 96;
    this.interpreter.run(this.editor.value);
    if (this.pointerInsideCanvas) {
      this.syncMousePositionToInterpreter(this.pointerCanvasX, this.pointerCanvasY);
    }
    this.display.forceRedraw();
    this.syncOutputState();
    if (asmSummary) {
      this.showToast(
        `Z80 ASM (${formatHex16(asmSummary.startAddr)}, ${asmSummary.byteLen}B) をロードして実行しました`,
        'success'
      );
    }
  }

  public renumEditor(playSound: boolean): void {
    const res = renumberProgram(this.editor.value, 10, 10);
    if (res.changed) {
      this.setEditorCode(res.code, true);
    }
    if (playSound) this.audio.playRenumChime();
    this.showToast(res.summary, res.changed ? 'success' : 'info');
  }

  private insertCommandSnippet(cmd: CommandDoc): void {
    if (this.activeEditorTab !== 'basic') {
      this.setEditorTab('basic');
    }
    const cursorLineIdx = this.getCursorLineIndex();
    const res = insertSnippetSmart(
      this.editor.value,
      cmd.snippet,
      cursorLineIdx,
      this.chkAutoRenum.checked
    );
    this.setEditorCode(res.code, true);
    this.audio.playRenumChime();
    this.showToast(`「${cmd.keyword}」を挿入し、行番号を自動整理しました`, 'success');
  }

  private getCursorLineIndex(): number | null {
    if (document.activeElement !== this.editor) return null;
    const pos = this.editor.selectionStart ?? this.editor.value.length;
    const before = this.editor.value.slice(0, pos);
    const linesBefore = before.split(/\r?\n/);
    return Math.max(0, linesBefore.length - 1);
  }

  private inspectCursorLineCommand(
    lineOverride?: string,
    caretCol?: number,
    switchTab = false
  ): boolean {
    let line = lineOverride;
    let col = caretCol;
    if (line === undefined) {
      const posInfo = this.getTextareaLineAndColAtCaret(this.editor);
      line = posInfo.line;
      col = posInfo.col;
    }

    const found = findCommandDocByKeyword(line, col);
    if (found) {
      if (found.id !== this.selectedDoc.id || (switchTab && this.activeGuideTab !== 'doc')) {
        this.selectCommandDoc(found, switchTab);
      }
      return true;
    }
    return false;
  }

  private selectCommandDoc(doc: CommandDoc, switchTab = true): void {
    this.selectedDoc = doc;
    this.state.activeCommand = doc.id;
    if (switchTab && this.activeGuideTab !== 'doc') {
      this.activeGuideTab = 'doc';
      for (const b of this.guideTabs) {
        const active = b.dataset.tab === 'doc';
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      }
    }
    this.renderPaletteChips();
    if (this.activeGuideTab === 'doc') {
      this.renderGuide();
    }
  }


  private getMsxExportStem(fallback: string): string {
    if (!this.loadedFileBaseName) return fallback;
    const cleaned = this.loadedFileBaseName
      .replace(/\.[^.]+$/, '')
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '')
      .slice(0, 8);
    return cleaned.length > 0 ? cleaned : fallback;
  }

  private getBasicExportFileName(): string {
    const stem = this.getMsxExportStem('MAIN');
    return `${stem}.BAS`;
  }

  private flashActionButton(
    btn: HTMLButtonElement,
    originalLabel: string,
    flashLabel: string,
    timerKind: 'save' | 'zip'
  ): void {
    const existing = timerKind === 'save' ? this.saveBtnFlashTimer : this.zipBtnFlashTimer;
    if (existing !== null) {
      window.clearTimeout(existing);
    }
    btn.textContent = flashLabel;
    btn.classList.add('btn-saved-flash');
    const timer = window.setTimeout(() => {
      btn.textContent = originalLabel;
      btn.classList.remove('btn-saved-flash');
      if (timerKind === 'save') {
        this.saveBtnFlashTimer = null;
      } else {
        this.zipBtnFlashTimer = null;
      }
    }, 1600);
    if (timerKind === 'save') {
      this.saveBtnFlashTimer = timer;
    } else {
      this.zipBtnFlashTimer = timer;
    }
  }

  private triggerBrowserDownload(
    fileName: string,
    data: Uint8Array,
    mimeType: string
  ): boolean {
    try {
      const copy = new Uint8Array(data.byteLength);
      copy.set(data);
      const blob = new Blob([copy], { type: mimeType });
      const url = URL.createObjectURL(blob);

      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      window.setTimeout(() => {
        if (a.parentNode) {
          a.parentNode.removeChild(a);
        }
      }, 1000);
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      return true;
    } catch {
      return false;
    }
  }

  private async saveBytesToLocalPc(
    fileName: string,
    data: Uint8Array,
    mimeType: string,
    fileDescription: string,
    extension: string
  ): Promise<{
    status: 'picker' | 'download' | 'cancelled' | 'failed';
    fileName: string;
    fallbackReason?: 'cross-origin-iframe' | 'unsupported' | 'security-error' | 'picker-error';
    error?: string;
  }> {
    type SaveFilePickerFn = (options?: {
      suggestedName?: string;
      types?: Array<{
        description?: string;
        accept: Record<string, string[]>;
      }>;
    }) => Promise<{
      name?: string;
      createWritable(): Promise<{
        write(data: Uint8Array): Promise<void>;
        close(): Promise<void>;
      }>;
    }>;

    // Detect cross-origin or sandboxed opaque-origin iframe synchronously so we do not lose
    // transient user activation by awaiting a showSaveFilePicker call that is guaranteed to throw SecurityError.
    let isCrossOriginFrame = false;
    try {
      const hasOpaqueOrigin = typeof window.origin === 'string' && window.origin === 'null';
      isCrossOriginFrame =
        hasOpaqueOrigin ||
        (window.self !== window.top && typeof window.top?.location?.href !== 'string');
    } catch {
      isCrossOriginFrame = true;
    }

    const showSaveFilePicker = (window as unknown as { showSaveFilePicker?: SaveFilePickerFn })
      .showSaveFilePicker;

    let fallbackReason: 'cross-origin-iframe' | 'unsupported' | 'security-error' | 'picker-error' =
      'unsupported';

    if (typeof showSaveFilePicker === 'function') {
      if (isCrossOriginFrame) {
        fallbackReason = 'cross-origin-iframe';
      } else {
        try {
          const handle = await showSaveFilePicker({
            suggestedName: fileName,
            types: [
              {
                description: fileDescription,
                accept: { [mimeType]: [extension] },
              },
            ],
          });
          const copy = new Uint8Array(data.byteLength);
          copy.set(data);
          const writable = await handle.createWritable();
          await writable.write(copy);
          await writable.close();
          return {
            status: 'picker',
            fileName: handle.name || fileName,
          };
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return { status: 'cancelled', fileName };
          }
          fallbackReason =
            err instanceof DOMException &&
            (err.name === 'SecurityError' || err.name === 'NotAllowedError')
              ? 'security-error'
              : 'picker-error';
          // Fall through to standard <a download> when File System Access API is restricted
        }
      }
    }

    const downloaded = this.triggerBrowserDownload(fileName, data, mimeType);
    if (downloaded) {
      return { status: 'download', fileName, fallbackReason };
    }
    return {
      status: 'failed',
      fileName,
      fallbackReason,
      error: 'ブラウザのダウンロードを開始できませんでした',
    };
  }

  public async saveProgramFile(): Promise<void> {
    if (this.activeEditorTab === 'dat') {
      const selected = this.datEditor.getSelectedFileName();
      if (!selected) {
        this.showToast('保存するDATファイルが選択されていません', 'warn');
        return;
      }
      const saved = this.datEditor.isDirty()
        ? this.datEditor.saveToVirtualDisk()
        : this.interpreter.getBinFile(selected);
      if (!saved) return;
      const dotIdx = saved.name.lastIndexOf('.');
      const ext = dotIdx >= 0 ? saved.name.slice(dotIdx).toLowerCase() : '.dat';
      const outcome = await this.saveBytesToLocalPc(
        saved.name,
        saved.bytes,
        'application/octet-stream',
        'MSX 仮想ディスクファイル',
        ext
      );
      if (outcome.status === 'cancelled') {
        this.showToast(`「${saved.name}」のPC保存をキャンセルしました（仮想ディスクには反映済み）`, 'info');
        return;
      }
      this.audio.playRenumChime();
      this.flashActionButton(
        this.btnSave,
        '保存',
        outcome.status === 'download' ? '✓ DL完了' : '✓ 保存済',
        'save'
      );
      return;
    }

    const isAsm = this.activeEditorTab === 'asm';
    const code = isAsm ? this.asmEditor.value : this.editor.value;
    if (!code.trim()) {
      this.showToast('保存するコードがありません', 'warn');
      return;
    }

    // Encode with CRLF line endings for real MSX / MSX-DOS / emulator compatibility
    const crlfBytes = encodeTextCrlf(code);
    const fileName = isAsm ? 'PROGRAM.ASM' : this.getBasicExportFileName();
    const ext = isAsm ? '.asm' : '.bas';
    const fileDesc = isAsm ? 'Z80 アセンブリ' : 'MSX BASIC プログラム';

    // Trigger File System Access picker (or <a download> fallback) directly inside user gesture
    const outcome = await this.saveBytesToLocalPc(
      fileName,
      crlfBytes,
      'text/plain',
      fileDesc,
      ext
    );

    // Persist to browser/platform storage and Virtual Disk memory
    saveValue(isAsm ? STORAGE_ASM_KEY : STORAGE_CODE_KEY, code);
    this.interpreter.addBinFile(fileName, crlfBytes);

    let binNote = '';
    if (isAsm) {
      const asmResult = assembleZ80(code);
      if (asmResult.ok) {
        this.clearAsmErrors();
        const binBytes = asmResult.hasMsxBsaveHeader
          ? asmResult.rawBytes
          : buildMsxBinBytes(asmResult.startAddr, asmResult.bytes, asmResult.execAddr);
        this.interpreter.addBinFile('PROGRAM.BIN', binBytes);
        if (asmResult.outputName && asmResult.outputName.toUpperCase() !== 'PROGRAM.BIN') {
          this.interpreter.addBinFile(asmResult.outputName, binBytes);
        }
        binNote = ' + PROGRAM.BIN生成';
      }
    }

    if (outcome.status === 'cancelled') {
      this.showToast(
        `「${fileName}」のPC保存をキャンセルしました（仮想ディスクには登録済み${binNote}）`,
        'info'
      );
      return;
    }

    this.audio.playRenumChime();
    this.flashActionButton(
      this.btnSave,
      '保存',
      outcome.status === 'download' ? '✓ DL完了' : '✓ 保存済',
      'save'
    );

    if (outcome.status === 'picker') {
      this.showToast(
        `指定した場所に「${outcome.fileName}」を保存しました（仮想ディスクにも登録 / ${crlfBytes.length}B / CRLF実機対応${binNote}）`,
        'success'
      );
    } else if (outcome.status === 'download') {
      this.showToast(
        `ブラウザのダウンロードフォルダに「${outcome.fileName}」を保存しました（仮想ディスクにも登録 / ${crlfBytes.length}B${binNote}）`,
        'success'
      );
    } else {
      this.showToast(
        `「${fileName}」を仮想ディスクへ保存しました（PCダウンロード失敗 / ${crlfBytes.length}B${binNote}）`,
        'warn'
      );
    }
  }

  public buildProjectZip(): {
    fileName: string;
    entryNames: string[];
    bytes: Uint8Array;
    asmErrorCount: number;
  } | null {
    const basicCode = this.editor.value;
    const asmCode = this.asmEditor.value;
    const hasBasic = basicCode.trim().length > 0;
    const hasAsm = asmCode.trim().length > 0;

    const entriesMap = new Map<string, ZipWriteEntry>();
    let asmErrorCount = 0;

    // 1. BASIC program (CRLF line endings for real MSX / MSX-DOS / emulators)
    if (hasBasic) {
      const basName = this.getBasicExportFileName();
      const basBytes = encodeTextCrlf(basicCode);
      entriesMap.set(basName.toUpperCase(), { name: basName, bytes: basBytes });
    }

    // 2. ASM source & assembled MSX .BIN (0xFE BSAVE header) — in-memory only, no virtual disk writes
    if (hasAsm) {
      const asmBytes = encodeTextCrlf(asmCode);
      entriesMap.set('PROGRAM.ASM', { name: 'PROGRAM.ASM', bytes: asmBytes });

      const asmResult = assembleZ80(asmCode);
      if (asmResult.ok) {
        this.clearAsmErrors();
        const binBytes = asmResult.hasMsxBsaveHeader
          ? asmResult.rawBytes
          : buildMsxBinBytes(asmResult.startAddr, asmResult.bytes, asmResult.execAddr);
        entriesMap.set('PROGRAM.BIN', { name: 'PROGRAM.BIN', bytes: binBytes });

        if (asmResult.outputName) {
          const outUpper = asmResult.outputName.trim().toUpperCase();
          if (outUpper && outUpper !== 'PROGRAM.BIN') {
            entriesMap.set(outUpper, { name: outUpper, bytes: binBytes });
          }
        }
      } else {
        asmErrorCount = asmResult.errors.length;
        this.showAsmErrors(asmResult.errors);
      }
    }

    // 3. All other files currently in the Virtual Disk (preserving raw bytes)
    for (const f of this.interpreter.listBinFiles()) {
      const key = f.name.toUpperCase();
      if (!entriesMap.has(key)) {
        entriesMap.set(key, { name: f.name, bytes: f.bytes });
      }
    }

    if (entriesMap.size === 0) {
      return null;
    }

    const entries = Array.from(entriesMap.values());
    const zipBytes = createZipArchive(entries);
    const customStem = this.loadedFileBaseName ? this.getMsxExportStem('') : '';
    const fileName = customStem ? `${customStem.toLowerCase()}_msx.zip` : 'msx_project.zip';

    return {
      fileName,
      entryNames: entries.map((e) => e.name),
      bytes: zipBytes,
      asmErrorCount,
    };
  }

  public async saveProjectZip(): Promise<void> {
    try {
      // Build ZIP synchronously so showSaveFilePicker runs directly inside the user click gesture
      const result = this.buildProjectZip();
      if (!result) {
        this.showToast('ZIPにまとめるファイルがありません', 'warn');
        return;
      }

      const outcome = await this.saveBytesToLocalPc(
        result.fileName,
        result.bytes,
        'application/zip',
        'ZIP アーカイブ',
        '.zip'
      );

      // Persist current editor contents
      if (this.editor.value.trim().length > 0) {
        saveValue(STORAGE_CODE_KEY, this.editor.value);
      }
      if (this.asmEditor.value.trim().length > 0) {
        saveValue(STORAGE_ASM_KEY, this.asmEditor.value);
      }

      if (outcome.status === 'cancelled') {
        this.showToast('ZIPファイルの保存をキャンセルしました', 'info');
        return;
      }

      if (outcome.status === 'failed') {
        this.showToast(
          `PCへのZIP保存に失敗しました（${outcome.error ?? 'ブラウザのダウンロード設定をご確認ください'}）`,
          'warn'
        );
        return;
      }

      this.audio.playRenumChime();
      this.flashActionButton(
        this.btnSaveZip,
        '📦 ZIP保存',
        outcome.status === 'download' ? '✓ DL完了' : '✓ 保存済',
        'zip'
      );

      const previewNames =
        result.entryNames.length <= 4
          ? result.entryNames.join(', ')
          : `${result.entryNames.slice(0, 4).join(', ')} ほか${result.entryNames.length - 4}件`;

      if (outcome.status === 'picker') {
        if (result.asmErrorCount > 0) {
          this.showToast(
            `📦 指定した場所に「${outcome.fileName}」を保存しました（${result.entryNames.length}件: ${previewNames}）※ASMエラー${result.asmErrorCount}件のため .BIN は未同梱`,
            'warn'
          );
        } else {
          this.showToast(
            `📦 指定した場所に「${outcome.fileName}」を保存しました（${result.entryNames.length}件: ${previewNames} / ${result.bytes.length.toLocaleString()}B）`,
            'success'
          );
        }
      } else {
        const pickerNote =
          outcome.fallbackReason === 'cross-origin-iframe' ||
          outcome.fallbackReason === 'security-error'
            ? ' ※埋め込み表示のブラウザ制限により保存先選択ダイアログは開けません'
            : ' ※お使いのブラウザは保存先選択ダイアログ非対応のため自動保存しました';
        if (result.asmErrorCount > 0) {
          this.showToast(
            `📦 ブラウザのダウンロードフォルダに「${outcome.fileName}」を保存しました（${result.entryNames.length}件: ${previewNames}）※ASMエラー${result.asmErrorCount}件のため .BIN は未同梱`,
            'warn'
          );
        } else {
          this.showToast(
            `📦 ブラウザのダウンロードフォルダに「${outcome.fileName}」を保存しました（${result.entryNames.length}件: ${previewNames} / ${result.bytes.length.toLocaleString()}B）${pickerNote}`,
            'success'
          );
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ZIPファイルの生成または保存中にエラーが発生しました';
      this.showToast(`PCへのZIP保存に失敗しました: ${msg}`, 'warn');
    }
  }

  public async saveStateFile(): Promise<void> {
    try {
      const virtualDisk = this.interpreter.listBinFiles().map((f) => ({
        name: f.name,
        relativePath: f.relativePath,
        bytesB64: uint8ToBase64(f.bytes),
      }));
      const payload: MsxStateSavePayload = {
        magic: STA_MAGIC,
        version: 1,
        savedAt: new Date().toISOString(),
        editor: {
          basicCode: this.editor.value,
          asmCode: this.asmEditor.value,
          activeTab: this.activeEditorTab,
          loadedFileBaseName: this.loadedFileBaseName,
        },
        display: this.display.exportStateSnapshot(),
        interpreter: this.interpreter.exportStateSnapshot(),
        virtualDisk,
      };
      const bytes = serializeStateSave(payload);
      const customStem = this.loadedFileBaseName ? this.getMsxExportStem('') : '';
      const fileName = customStem ? `${customStem.toLowerCase()}.sta` : 'msx_state.sta';

      const outcome = await this.saveBytesToLocalPc(
        fileName,
        bytes,
        'application/octet-stream',
        'MSX ステートセーブ (.sta)',
        '.sta'
      );

      if (outcome.status === 'cancelled') {
        this.showToast('ステートセーブ (.sta) の保存をキャンセルしました', 'info');
        return;
      }
      if (outcome.status === 'failed') {
        this.showToast(
          `ステートセーブ (.sta) の保存に失敗しました（${outcome.error ?? 'ブラウザのダウンロード設定をご確認ください'}）`,
          'warn'
        );
        return;
      }

      this.audio.playRenumChime();
      this.debugLogger.info(
        'DISK',
        `ステートセーブ "${outcome.fileName}" を保存 (${bytes.length.toLocaleString()}B / 仮想ディスク${virtualDisk.length}件)`
      );
      this.showToast(
        `💿 ステートセーブ「${outcome.fileName}」を保存しました（${bytes.length.toLocaleString()}B・仮想ディスク${virtualDisk.length}件）`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ステートセーブの作成に失敗しました';
      this.showToast(`ステートセーブ (.sta) の保存に失敗しました: ${msg}`, 'error');
    }
  }

  private restoreStateFile(fileName: string, bytes: Uint8Array): void {
    const payload = deserializeStateSave(bytes);
    this.closeBinDiskModal();

    // Restore virtual disk
    this.interpreter.clearBinFiles();
    if (Array.isArray(payload.virtualDisk)) {
      for (const entry of payload.virtualDisk) {
        if (!entry || !entry.name || !entry.bytesB64) continue;
        this.interpreter.addBinFile(
          entry.name,
          base64ToUint8(entry.bytesB64),
          entry.relativePath
        );
      }
    }
    this.syncBinDiskUi();

    // Restore editor contents
    if (payload.editor) {
      this.loadedFileBaseName = payload.editor.loadedFileBaseName ?? null;
      this.editor.value = payload.editor.basicCode ?? '';
      this.resetHistory(this.editor.value);
      this.syncEditorMeta();
      this.setAsmEditorCode(payload.editor.asmCode ?? '', true);
      if (payload.editor.activeTab) {
        this.setEditorTab(payload.editor.activeTab);
      }
    }

    // Restore VDP/VRAM & Interpreter RAM/CPU state
    this.display.importStateSnapshot(payload.display);
    this.interpreter.importStateSnapshot(payload.interpreter);
    this.state.screenMode = this.display.screenMode;
    this.msxScreenMode.textContent = `SCREEN ${this.display.screenMode}`;
    this.audio.playRenumChime();

    this.debugLogger.info(
      'DISK',
      `ステートセーブ "${fileName}" を復元しました (SCREEN ${this.display.screenMode} / 仮想ディスク${payload.virtualDisk?.length ?? 0}件)`
    );
    this.showToast(
      `💿 ステートセーブ「${fileName}」を復元しました！（SCREEN ${this.display.screenMode}・仮想ディスク${payload.virtualDisk?.length ?? 0}件）`,
      'success'
    );
  }

  private async copyProgram(): Promise<void> {
    const targetEl = this.activeEditorTab === 'asm' ? this.asmEditor : this.editor;
    const code = targetEl.value;
    if (!code.trim()) {
      this.showToast('コピーするコードがありません', 'warn');
      return;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(code);
        this.showToast(
          this.activeEditorTab === 'asm'
            ? 'ASMコードをクリップボードにコピーしました！'
            : 'プログラムをクリップボードにコピーしました！',
          'success'
        );
        return;
      }
    } catch {
      // Fallback below
    }

    // Fallback copy via temporary selection
    const prevStart = targetEl.selectionStart;
    const prevEnd = targetEl.selectionEnd;
    targetEl.focus();
    targetEl.select();
    try {
      document.execCommand('copy');
      this.showToast('コードをコピーしました！', 'success');
    } catch {
      this.showToast('コピーに失敗しました（Ctrl+C をご利用ください）', 'warn');
    }
    targetEl.setSelectionRange(prevStart, prevEnd);
  }

  private async openPasteFlow(): Promise<void> {
    const isAsm = this.activeEditorTab === 'asm';
    // Try direct clipboard read first; if blocked by iframe permissions, open the paste modal
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text && text.trim().length > 0) {
          if (isAsm) {
            const existing = this.asmEditor.value;
            const selStart = this.asmEditor.selectionStart ?? existing.length;
            const selEnd = this.asmEditor.selectionEnd ?? selStart;
            const normalized = text.replace(/\r\n?/g, '\n');
            let next: string;
            let cursorPos: number;
            if (selEnd > selStart) {
              next = existing.slice(0, selStart) + normalized + existing.slice(selEnd);
              cursorPos = selStart + normalized.length;
            } else if (existing.trim().length === 0) {
              next = normalized;
              cursorPos = normalized.length;
            } else {
              const prefix = existing.trimEnd();
              next = `${prefix}\n${normalized}`;
              cursorPos = next.length;
            }
            this.setAsmEditorCode(next, true, true, cursorPos);
            this.audio.playRenumChime();
            this.showToast(
              selEnd > selStart
                ? '選択範囲をASMコードで上書き貼り付けしました！'
                : 'ASMコードを貼り付けました！',
              'success'
            );
            return;
          }
          const selStart = this.editor.selectionStart ?? this.editor.value.length;
          const selEnd = this.editor.selectionEnd ?? selStart;
          const res = mergePastedCodeWithSelection(
            this.editor.value,
            selStart,
            selEnd,
            text,
            this.chkAutoRenum.checked
          );
          this.setEditorCode(res.code, true, true, res.cursorPos);
          this.audio.playRenumChime();
          this.showToast(res.summary, 'success');
          return;
        }
      }
    } catch {
      // Clipboard read not allowed in sandboxed iframe — fall through to modal
    }

    if (isAsm) {
      this.pasteModalTitle.textContent = 'Z80 アセンブリの貼り付け';
      this.pasteModalDesc.textContent =
        '下に Z80 アセンブリコードを貼り付けてください。そのまま ASM エディタへ反映されます。';
      this.pasteModalText.placeholder = 'ここに Z80 アセンブリコードを貼り付け (Ctrl+V / Cmd+V)';
      this.pasteBtnAppend.textContent = '末尾に追加';
      this.pasteBtnReplace.textContent = '全体を置き換え';
    } else {
      this.pasteModalTitle.textContent = 'プログラムの貼り付け';
      this.pasteModalDesc.textContent =
        '下にBASICコードを貼り付けてください。行番号の重複や飛び番は自動で矛盾なく整理されます。';
      this.pasteModalText.placeholder = 'ここにBASICコードを貼り付け (Ctrl+V / Cmd+V)';
      this.pasteBtnAppend.textContent = '末尾に追加 (自動整理)';
      this.pasteBtnReplace.textContent = '全体を置き換え (自動整理)';
    }

    this.pasteModalText.value = '';
    this.pasteModal.classList.remove('hidden');
    this.pasteModalText.focus();
  }

  private closePasteModal(): void {
    this.pasteModal.classList.add('hidden');
  }

  private applyPasteModal(replaceAll: boolean): void {
    const text = this.pasteModalText.value;
    if (this.activeEditorTab === 'asm') {
      if (!text.trim() && !replaceAll) {
        this.showToast('貼り付けるコードが空です', 'warn');
        this.closePasteModal();
        return;
      }
      const next =
        replaceAll || this.asmEditor.value.trim().length === 0
          ? text
          : `${this.asmEditor.value.trimEnd()}\n${text}`;
      this.setAsmEditorCode(next, true);
      this.audio.playRenumChime();
      this.showToast(
        replaceAll ? 'ASMコードを置き換えました！' : 'ASMコードを末尾に追加しました！',
        'success'
      );
      this.closePasteModal();
      return;
    }

    const res = mergePastedCode(this.editor.value, text, replaceAll);
    if (res.changed || replaceAll) {
      this.setEditorCode(res.code, true);
      this.audio.playRenumChime();
    }
    this.showToast(res.summary, res.changed ? 'success' : 'warn');
    this.closePasteModal();
  }

  // =========================================================================
  // Undo / Redo History Stack (BASIC & ASM)
  // =========================================================================

  private resetHistory(initialValue: string): void {
    if (this.inputHistoryTimer !== null) {
      window.clearTimeout(this.inputHistoryTimer);
      this.inputHistoryTimer = null;
    }
    this.undoStack = [
      {
        value: initialValue,
        selectionStart: 0,
        selectionEnd: 0,
      },
    ];
    this.redoStack = [];
    this.state.undoDepth = this.undoStack.length;
  }

  private commitHistorySnapshot(): void {
    if (this.inputHistoryTimer !== null) {
      window.clearTimeout(this.inputHistoryTimer);
      this.inputHistoryTimer = null;
    }
    const val = this.editor.value;
    const top = this.undoStack[this.undoStack.length - 1];
    if (top && top.value === val) return;

    this.undoStack.push({
      value: val,
      selectionStart: this.editor.selectionStart ?? val.length,
      selectionEnd: this.editor.selectionEnd ?? val.length,
    });
    if (this.undoStack.length > MAX_UNDO_HISTORY) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.state.undoDepth = this.undoStack.length;
  }

  private scheduleHistoryCommit(immediate: boolean): void {
    if (immediate) {
      this.commitHistorySnapshot();
      return;
    }
    if (this.inputHistoryTimer !== null) {
      window.clearTimeout(this.inputHistoryTimer);
    }
    this.inputHistoryTimer = window.setTimeout(() => {
      this.inputHistoryTimer = null;
      this.commitHistorySnapshot();
    }, 350);
  }

  private setEditorCode(
    newCode: string,
    recordUndo = true,
    save = true,
    cursorPos?: number
  ): void {
    if (recordUndo) {
      this.commitHistorySnapshot();
    }
    this.editor.value = newCode;
    if (cursorPos !== undefined) {
      const clamped = Math.max(0, Math.min(cursorPos, newCode.length));
      this.editor.setSelectionRange(clamped, clamped);
    }
    if (recordUndo) {
      this.commitHistorySnapshot();
    }
    this.updateCursorLine();
    this.syncEditorMeta();
    if (save) {
      saveValue(STORAGE_CODE_KEY, newCode);
    }
  }

  private resetAsmHistory(initialValue: string): void {
    if (this.asmInputHistoryTimer !== null) {
      window.clearTimeout(this.asmInputHistoryTimer);
      this.asmInputHistoryTimer = null;
    }
    this.asmUndoStack = [
      {
        value: initialValue,
        selectionStart: 0,
        selectionEnd: 0,
      },
    ];
    this.asmRedoStack = [];
  }

  private commitAsmHistorySnapshot(): void {
    if (this.asmInputHistoryTimer !== null) {
      window.clearTimeout(this.asmInputHistoryTimer);
      this.asmInputHistoryTimer = null;
    }
    const val = this.asmEditor.value;
    const top = this.asmUndoStack[this.asmUndoStack.length - 1];
    if (top && top.value === val) return;

    this.asmUndoStack.push({
      value: val,
      selectionStart: this.asmEditor.selectionStart ?? val.length,
      selectionEnd: this.asmEditor.selectionEnd ?? val.length,
    });
    if (this.asmUndoStack.length > MAX_UNDO_HISTORY) {
      this.asmUndoStack.shift();
    }
    this.asmRedoStack = [];
  }

  private scheduleAsmHistoryCommit(immediate: boolean): void {
    if (immediate) {
      this.commitAsmHistorySnapshot();
      return;
    }
    if (this.asmInputHistoryTimer !== null) {
      window.clearTimeout(this.asmInputHistoryTimer);
    }
    this.asmInputHistoryTimer = window.setTimeout(() => {
      this.asmInputHistoryTimer = null;
      this.commitAsmHistorySnapshot();
    }, 350);
  }

  public setAsmEditorCode(
    newCode: string,
    recordUndo = true,
    save = true,
    cursorPos?: number
  ): void {
    if (recordUndo) {
      this.commitAsmHistorySnapshot();
    }
    this.asmEditor.value = newCode;
    if (cursorPos !== undefined) {
      const clamped = Math.max(0, Math.min(cursorPos, newCode.length));
      this.asmEditor.setSelectionRange(clamped, clamped);
    }
    if (recordUndo) {
      this.commitAsmHistorySnapshot();
    }
    this.asmErrorLines.clear();
    this.updateAsmCursorLine();
    this.syncAsmMeta();
    if (this.activeEditorTab === 'asm') {
      this.inspectAsmCursorLine();
    }
    if (save) {
      saveValue(STORAGE_ASM_KEY, newCode);
    }
  }

  private updateAsmCursorLine(): void {
    const pos = this.asmEditor.selectionStart ?? 0;
    const before = this.asmEditor.value.slice(0, pos);
    this.activeAsmCursorLineIdx = Math.max(0, before.split(/\r?\n/).length - 1);
  }

  private getTextareaLineAndColAtCaret(ta: HTMLTextAreaElement): { line: string; col: number } {
    const pos = ta.selectionStart ?? 0;
    const text = ta.value;
    const lineStart = pos === 0 ? 0 : text.lastIndexOf('\n', pos - 1) + 1;
    let lineEnd = text.indexOf('\n', pos);
    if (lineEnd < 0) lineEnd = text.length;
    return { line: text.slice(lineStart, lineEnd), col: pos - lineStart };
  }

  private getTextareaLineAtCaret(ta: HTMLTextAreaElement): string {
    return this.getTextareaLineAndColAtCaret(ta).line;
  }

  private getLineOffset(
    lines: string[],
    targetLineIdx: number,
    targetCol?: number | null
  ): number {
    if (lines.length === 0) return 0;
    const clamped = Math.max(0, Math.min(lines.length - 1, targetLineIdx));
    let offset = 0;
    for (let i = 0; i < clamped; i++) {
      offset += lines[i].length + 1; // newline
    }
    const lineLen = lines[clamped].length;
    if (targetCol !== undefined && targetCol !== null) {
      return offset + Math.max(0, Math.min(lineLen, targetCol));
    }
    return offset + lineLen;
  }

  private getLineEndOffset(lines: string[], targetLineIdx: number): number {
    return this.getLineOffset(lines, targetLineIdx, null);
  }

  private inspectAsmCursorLine(lineOverride?: string): boolean {
    let line = lineOverride;
    if (line === undefined) {
      line = this.getTextareaLineAtCaret(this.asmEditor);
    }

    const result = inspectAsmLine(line, this.currentAsmAnalysis.equMap);
    if (result.bios || result.instruction) {
      const nextKey = result.bios
        ? `BIOS:${result.bios.addrHex}:${result.instruction?.id ?? ''}`
        : `ASM:${result.instruction?.id ?? ''}`;
      if (this.state.activeAsmDoc !== nextKey || this.activeEditorTab === 'asm') {
        this.selectedAsmInspection = result;
        this.state.activeAsmDoc = nextKey;
        if (this.activeEditorTab === 'asm' && this.activeGuideTab === 'doc') {
          this.renderGuide();
        }
      }
      return true;
    }
    return false;
  }

  private insertAsmSnippet(snippet: string): void {
    if (this.activeEditorTab !== 'asm') {
      this.setEditorTab('asm');
    }
    const existing = this.asmEditor.value;
    const pos = this.asmEditor.selectionStart ?? existing.length;
    const hasContent = existing.trim().length > 0;
    let nextCode: string;
    if (!hasContent) {
      nextCode = snippet;
    } else if (document.activeElement === this.asmEditor) {
      const lineEnd = existing.indexOf('\n', pos);
      const insertAt = lineEnd < 0 ? existing.length : lineEnd;
      nextCode = `${existing.slice(0, insertAt)}\n${snippet}${existing.slice(insertAt)}`;
    } else {
      nextCode = `${existing.trimEnd()}\n${snippet}`;
    }
    this.setAsmEditorCode(nextCode, true);
    this.audio.playRenumChime();
    this.showToast('ASMコードを挿入しました', 'success');
  }

  private syncAsmMeta(): void {
    const raw = this.asmEditor.value;
    const lines = raw.split(/\r?\n/);
    const nonEmptyCount = lines.filter((l) => l.trim().length > 0).length;
    this.state.asmLineCount = nonEmptyCount;

    // Analyze ASM roles, label jumps, EQU BIOS symbols, and nodes
    this.currentAsmAnalysis = analyzeAsmProgram(raw);
    this.state.asmNodeCount = this.currentAsmAnalysis.nodes.length;

    // Update ASM tab indicator dot
    this.asmTabDot.classList.toggle('hidden', nonEmptyCount === 0);
    this.asmTabDot.classList.toggle('has-error', this.asmErrorLines.size > 0);

    // Update ASM status badge
    const asmHidden = this.activeEditorTab === 'asm' ? '' : ' hidden';
    if (this.asmErrorLines.size > 0) {
      this.asmStatusBadge.textContent = `ASM エラー (${this.asmErrorLines.size}件)`;
      this.asmStatusBadge.className = `status-pill status-error${asmHidden}`;
    } else if (nonEmptyCount === 0) {
      this.asmStatusBadge.textContent = 'ASM 未入力';
      this.asmStatusBadge.className = `status-pill status-asm-idle${asmHidden}`;
    } else {
      this.asmStatusBadge.textContent = `ASM ${nonEmptyCount}行`;
      this.asmStatusBadge.className = `status-pill status-ok${asmHidden}`;
    }

    // Render ASM gutter and color-coding overlay
    this.renderAsmColorCodingOverlay();

    // Update node view if currently viewing ASM nodes
    if (this.nodeViewEnabled && this.activeEditorTab === 'asm') {
      this.renderAsmNodeView();
    }
  }

  private showAsmErrors(errors: AssembleError[]): void {
    this.asmErrorLines.clear();
    for (const err of errors) {
      this.asmErrorLines.add(err.line);
    }
    this.state.asmErrorCount = errors.length;
    this.asmErrorTitle.textContent = `⚠ Z80 アセンブルエラー（${errors.length}件）`;
    this.asmErrorList.innerHTML = '';

    for (const err of errors) {
      const li = document.createElement('li');
      li.className = 'asm-error-item';

      const lineBtn = document.createElement('button');
      lineBtn.type = 'button';
      lineBtn.className = 'asm-error-line-btn';
      lineBtn.textContent = `${err.line}行目`;
      lineBtn.title = `ASM タブの ${err.line}行目へ移動`;
      lineBtn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.setEditorTab('asm');
        if (this.nodeViewEnabled) {
          this.toggleNodeView(false);
        }
        this.jumpAsmToLine(err.line - 1);
      });

      const msgSpan = document.createElement('span');
      msgSpan.className = 'asm-error-msg';
      msgSpan.textContent = err.message;

      li.append(lineBtn, msgSpan);
      this.asmErrorList.appendChild(li);
    }

    this.asmErrorPanel.classList.remove('hidden');
    this.syncAsmMeta();
  }

  private clearAsmErrors(): void {
    this.asmErrorLines.clear();
    this.state.asmErrorCount = 0;
    this.asmErrorPanel.classList.add('hidden');
    this.asmErrorList.innerHTML = '';
    this.syncAsmMeta();
  }

  private jumpAsmToLine(lineIndex: number): void {
    const lines = this.asmEditor.value.split(/\r?\n/);
    if (lineIndex < 0 || lineIndex >= lines.length) return;
    let offset = 0;
    for (let i = 0; i < lineIndex; i++) {
      offset += lines[i].length + 1;
    }
    this.asmEditor.focus();
    this.asmEditor.setSelectionRange(offset, offset + lines[lineIndex].length);
    const targetScroll = Math.max(0, lineIndex * 21.7 - this.asmEditor.clientHeight / 3);
    this.asmEditor.scrollTop = targetScroll;
    this.asmLineGutter.scrollTop = targetScroll;
    this.asmHighlightLayer.scrollTop = targetScroll;
    this.activeAsmCursorLineIdx = lineIndex;
    this.inspectAsmCursorLine(lines[lineIndex]);
    this.renderAsmColorCodingOverlay();
  }

  public undo(): boolean {
    if (this.activeEditorTab === 'asm') {
      this.commitAsmHistorySnapshot();
      if (this.asmUndoStack.length <= 1) {
        this.showToast('これ以上戻せません', 'info');
        return false;
      }
      const current = this.asmUndoStack.pop()!;
      this.asmRedoStack.push(current);
      const prev = this.asmUndoStack[this.asmUndoStack.length - 1];
      this.asmEditor.value = prev.value;
      if (document.activeElement === this.asmEditor) {
        const start = Math.min(prev.selectionStart, prev.value.length);
        const end = Math.min(prev.selectionEnd, prev.value.length);
        this.asmEditor.setSelectionRange(start, end);
      }
      this.editingNodeId = null;
      this.asmErrorLines.clear();
      this.updateAsmCursorLine();
      this.syncAsmMeta();
      this.inspectAsmCursorLine();
      saveValue(STORAGE_ASM_KEY, prev.value);
      this.showToast('ASMを元に戻しました (Ctrl+Z)', 'info');
      return true;
    }

    // Flush any pending debounced typing first so Ctrl+Z undoes it cleanly
    this.commitHistorySnapshot();
    if (this.undoStack.length <= 1) {
      this.showToast('これ以上戻せません', 'info');
      return false;
    }
    const current = this.undoStack.pop()!;
    this.redoStack.push(current);
    const prev = this.undoStack[this.undoStack.length - 1];
    this.editor.value = prev.value;
    if (document.activeElement === this.editor) {
      const start = Math.min(prev.selectionStart, prev.value.length);
      const end = Math.min(prev.selectionEnd, prev.value.length);
      this.editor.setSelectionRange(start, end);
    }
    this.editingNodeId = null;
    this.state.undoDepth = this.undoStack.length;
    this.updateCursorLine();
    this.syncEditorMeta();
    saveValue(STORAGE_CODE_KEY, prev.value);
    this.showToast('元に戻しました (Ctrl+Z)', 'info');
    return true;
  }

  public redo(): boolean {
    if (this.activeEditorTab === 'asm') {
      if (this.asmRedoStack.length === 0) {
        this.showToast('やり直す操作がありません', 'info');
        return false;
      }
      const next = this.asmRedoStack.pop()!;
      this.asmUndoStack.push(next);
      this.asmEditor.value = next.value;
      if (document.activeElement === this.asmEditor) {
        const start = Math.min(next.selectionStart, next.value.length);
        const end = Math.min(next.selectionEnd, next.value.length);
        this.asmEditor.setSelectionRange(start, end);
      }
      this.editingNodeId = null;
      this.asmErrorLines.clear();
      this.updateAsmCursorLine();
      this.syncAsmMeta();
      this.inspectAsmCursorLine();
      saveValue(STORAGE_ASM_KEY, next.value);
      this.showToast('ASMをやり直しました (Ctrl+Y)', 'info');
      return true;
    }

    if (this.redoStack.length === 0) {
      this.showToast('やり直す操作がありません', 'info');
      return false;
    }
    const next = this.redoStack.pop()!;
    this.undoStack.push(next);
    this.editor.value = next.value;
    if (document.activeElement === this.editor) {
      const start = Math.min(next.selectionStart, next.value.length);
      const end = Math.min(next.selectionEnd, next.value.length);
      this.editor.setSelectionRange(start, end);
    }
    this.editingNodeId = null;
    this.state.undoDepth = this.undoStack.length;
    this.updateCursorLine();
    this.syncEditorMeta();
    saveValue(STORAGE_CODE_KEY, next.value);
    this.showToast('やり直しました (Ctrl+Y)', 'info');
    return true;
  }

  // =========================================================================
  // Color-Coding & Role-Based Node View
  // =========================================================================

  private updateCursorLine(): void {
    const pos = this.editor.selectionStart ?? 0;
    const before = this.editor.value.slice(0, pos);
    this.activeCursorLineIdx = Math.max(0, before.split(/\r?\n/).length - 1);
  }

  private jumpEditorToLine(lineIndex: number): void {
    const lines = this.editor.value.split(/\r?\n/);
    if (lineIndex < 0 || lineIndex >= lines.length) return;
    let offset = 0;
    for (let i = 0; i < lineIndex; i++) {
      offset += lines[i].length + 1;
    }
    this.editor.focus();
    this.editor.setSelectionRange(offset, offset + lines[lineIndex].length);
    const targetScroll = Math.max(0, lineIndex * 21.7 - this.editor.clientHeight / 3);
    this.editor.scrollTop = targetScroll;
    this.lineGutter.scrollTop = targetScroll;
    this.editorHighlightLayer.scrollTop = targetScroll;
    this.activeCursorLineIdx = lineIndex;
    this.inspectCursorLineCommand();
    this.syncEditorMeta();
  }

  public toggleColorCoding(force?: boolean): void {
    if (this.activeEditorTab === 'dat' && !this.datEditor.supportsCodeFeatures()) {
      this.showToast(
        'DAT タブの色分け表示は BASIC / ASM と判定できるテキストファイルで利用できます',
        'warn'
      );
      return;
    }

    const next = force !== undefined ? force : !this.colorCodingEnabled;
    this.colorCodingEnabled = next;
    this.state.colorCodingEnabled = next;
    this.btnColorCode.classList.toggle('active', next);
    this.btnColorCode.setAttribute('aria-pressed', String(next));
    this.editorContainer.classList.toggle('color-coded', next);
    this.asmEditorContainer.classList.toggle('color-coded', next);
    this.datEditor.setColorCoding(next);

    if (this.activeEditorTab === 'dat') {
      const langLabel = this.datEditor.getProgramLang() === 'asm' ? 'ASM' : 'BASIC';
      this.showToast(
        next
          ? `DAT (${langLabel}) 関連性色分け ON（役割色＋ジャンプ関係を強調）`
          : '関連性色分けを OFF にしました',
        'info'
      );
      return;
    }

    this.buildColorLegend();
    this.colorLegend.classList.toggle('hidden', !next);

    if (this.activeEditorTab === 'asm') {
      this.syncAsmMeta();
      this.showToast(
        next
          ? 'ASM 関連性色分け ON（命令役割＋JP/JR/CALL/DJNZの飛び先ラベルを強調）'
          : '関連性色分けを OFF にしました',
        'info'
      );
    } else {
      this.syncEditorMeta();
      this.showToast(
        next
          ? '関連性色分け ON（役割色＋GOTO/GOSUBの飛び先ペアを強調）'
          : '関連性色分けを OFF にしました',
        'info'
      );
    }
  }

  public toggleNodeView(force?: boolean): void {
    if (this.activeEditorTab === 'dat' && !this.datEditor.supportsCodeFeatures()) {
      this.showToast(
        'DAT タブのノード表示は BASIC / ASM と判定できるテキストファイルで利用できます',
        'warn'
      );
      return;
    }

    const next = force !== undefined ? force : !this.nodeViewEnabled;
    this.nodeViewEnabled = next;
    this.state.nodeViewEnabled = next;
    this.editingNodeId = null;
    this.highlightedNodeId = null;
    this.btnNodeView.classList.toggle('active', next);
    this.btnNodeView.setAttribute('aria-pressed', String(next));
    this.datEditor.setNodeView(next);

    if (this.activeEditorTab === 'dat') {
      const langLabel = this.datEditor.getProgramLang() === 'asm' ? 'ASM' : 'BASIC';
      this.showToast(
        next
          ? `DAT (${langLabel}) 役割別ノード表示 ON（${this.datEditor.getNodeCount()}個のノード・クリックで編集）`
          : 'DAT テキストエディタ表示に戻りました',
        'info'
      );
      return;
    }

    if (this.activeEditorTab === 'asm') {
      this.asmEditorContainer.classList.toggle('hidden', next);
      this.nodeViewContainer.classList.toggle('hidden', !next);
      this.syncAsmMeta();
      this.showToast(
        next
          ? `ASM 役割別ノード表示 ON（${this.currentAsmAnalysis.nodes.length}個のノード・クリックで編集）`
          : '通常 ASM エディタ表示に戻りました',
        'info'
      );
    } else {
      this.editorContainer.classList.toggle('hidden', next);
      this.nodeViewContainer.classList.toggle('hidden', !next);
      this.syncEditorMeta();
      this.showToast(
        next
          ? `役割別ノード表示 ON（${this.currentAnalysis.nodes.length}個のノード・クリックで編集）`
          : '通常コードエディタ表示に戻りました',
        'info'
      );
    }
  }

  private renderColorCodingOverlay(): void {
    const analyzedLines = this.currentAnalysis.lines;
    const activeLine = analyzedLines[this.activeCursorLineIdx];
    const activeGroups = new Set<number>(activeLine ? activeLine.jumpGroupIds : []);

    // Update gutter
    const gutterFrag = document.createDocumentFragment();
    const hlFrag = document.createDocumentFragment();

    for (let i = 0; i < analyzedLines.length; i++) {
      const info = analyzedLines[i];
      const roleMeta = LINE_ROLE_META[info.role];
      const isJumpLinked = info.jumpGroupIds.some((g) => activeGroups.has(g));

      // Gutter line
      const gDiv = document.createElement('div');
      gDiv.className = 'gutter-line';
      if (info.lineNum !== null && info.lineNum === this.activeExecLineNum) {
        gDiv.classList.add('active-exec');
      }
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
          tag.title = `${j.kind} ${j.target}（クリックで飛び先へ移動）`;
          gDiv.appendChild(tag);
          gDiv.classList.add('clickable-jump');
          const targetIdx = this.currentAnalysis.lineNumToIndex.get(j.target);
          if (targetIdx !== undefined) {
            gDiv.addEventListener('click', () => {
              this.audio.unlock();
              this.audio.playClick();
              this.jumpEditorToLine(targetIdx);
            });
          }
        } else if (info.jumpsIn.length > 0) {
          const ji = info.jumpsIn[0];
          const tag = document.createElement('span');
          tag.className = 'gutter-jump-tag';
          tag.style.background = ji.color;
          tag.textContent = `←${ji.fromLineNum ?? ''}`;
          tag.title = `${ji.fromLineNum ?? ''}行の${ji.kind}からジャンプ（クリックで元行へ移動）`;
          gDiv.appendChild(tag);
          gDiv.classList.add('clickable-jump');
          gDiv.addEventListener('click', () => {
            this.audio.unlock();
            this.audio.playClick();
            this.jumpEditorToLine(ji.fromIndex);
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

      // Highlight backdrop line (only populated when color-coding is active)
      if (this.colorCodingEnabled) {
        const hDiv = document.createElement('div');
        hDiv.className = `hl-line${isJumpLinked ? ' jump-active' : ''}`;
        if (info.raw.trim().length > 0) {
          hDiv.style.background = roleMeta.bg;
          hDiv.style.borderLeftColor = roleMeta.border;

          // Jump badges on the right edge
          for (const j of info.jumpsOut) {
            const pill = document.createElement('span');
            pill.className = 'hl-jump-pill';
            pill.style.background = j.color;
            pill.textContent = `${j.kind}→${j.target}`;
            hDiv.appendChild(pill);
          }
          if (info.jumpsIn.length > 0) {
            const ji = info.jumpsIn[0];
            const pill = document.createElement('span');
            pill.className = 'hl-jump-pill';
            pill.style.background = ji.color;
            pill.textContent = `★着地`;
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

    this.lineGutter.innerHTML = '';
    this.lineGutter.appendChild(gutterFrag);
    this.lineGutter.scrollTop = this.editor.scrollTop;

    this.editorHighlightLayer.innerHTML = '';
    if (this.colorCodingEnabled) {
      this.editorHighlightLayer.appendChild(hlFrag);
      this.editorHighlightLayer.scrollTop = this.editor.scrollTop;
    }
  }

  private renderNodeView(): void {
    const nodes = this.currentAnalysis.nodes;
    this.nodeViewContainer.innerHTML = '';

    const banner = document.createElement('div');
    banner.className = 'node-view-info';
    banner.innerHTML = `<span><strong>🧩 役割別ノード表示</strong>（全${nodes.length}ノード）— カードをクリックするとその場で編集できます</span><span>Ctrl+Enter で反映 / Esc でキャンセル</span>`;
    this.nodeViewContainer.appendChild(banner);

    if (nodes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'node-view-info';
      empty.textContent = 'コードがまだありません。下のボタンから最初のノードを追加できます。';
      this.nodeViewContainer.appendChild(empty);
    }

    nodes.forEach((node, idx) => {
      const meta = NODE_ROLE_META[node.role];
      const isEditing = this.editingNodeId === node.id;

      const card = document.createElement('div');
      card.className = `node-card${isEditing ? ' editing' : ''}${
        this.highlightedNodeId === node.id ? ' jump-highlighted' : ''
      }`;
      card.dataset.nodeId = node.id;
      card.style.setProperty('--node-color', meta.color);

      // Header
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

      // Jump relationship chips (if any)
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

        const inspectBasicTaCursor = (switchTab = false): void => {
          const { line, col } = this.getTextareaLineAndColAtCaret(ta);
          this.inspectCursorLineCommand(line, col, switchTab);
        };

        ta.addEventListener('click', (ev) => {
          ev.stopPropagation();
          inspectBasicTaCursor(true);
        });
        ta.addEventListener('mouseup', () => inspectBasicTaCursor(true));
        ta.addEventListener('keyup', () => inspectBasicTaCursor(false));
        ta.addEventListener('input', () => inspectBasicTaCursor(false));
        ta.addEventListener('select', () => inspectBasicTaCursor(false));
        ta.addEventListener('keydown', (ev) => {
          if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
            ev.preventDefault();
            this.applyNodeInlineEdit(node, ta.value);
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            this.editingNodeId = null;
            this.editingNodeTargetLine = null;
            this.editingNodeTargetCol = null;
            this.renderNodeView();
          }
        });

        const actions = document.createElement('div');
        actions.className = 'node-inline-actions';

        const tip = document.createElement('span');
        tip.className = 'node-inline-tip';
        tip.textContent = 'Ctrl+Z/Y・Ctrl+V対応 ／ Ctrl+Enterで反映';

        const btns = document.createElement('div');
        btns.className = 'node-inline-btns';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'action-btn btn-util';
        cancelBtn.textContent = 'キャンセル';
        cancelBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.audio.unlock();
          this.audio.playClick();
          this.editingNodeId = null;
          this.editingNodeTargetLine = null;
          this.editingNodeTargetCol = null;
          this.renderNodeView();
        });

        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'action-btn btn-run';
        applyBtn.textContent = '✓ 反映';
        applyBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.audio.unlock();
          this.applyNodeInlineEdit(node, ta.value);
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
          firstCodeIdx = node.lines.findIndex((l) => findCommandDocByKeyword(l.raw) !== null);
        }
        if (firstCodeIdx < 0) {
          firstCodeIdx = node.lines.findIndex((l) => l.raw.trim().length > 0);
        }
        const firstCode = firstCodeIdx >= 0 ? node.lines[firstCodeIdx] : undefined;

        const openBasicNodeAtLine = (
          localIdx: number | null,
          clickedRaw?: string,
          clickedCol?: number,
          clickedDoc?: CommandDoc | null
        ): void => {
          this.audio.unlock();
          this.audio.playClick();
          this.editingNodeId = node.id;
          this.editingNodeTargetLine = localIdx;
          this.editingNodeTargetCol = clickedCol ?? null;
          if (clickedDoc) {
            if (clickedDoc.id !== this.selectedDoc.id || this.activeGuideTab !== 'doc') {
              this.selectCommandDoc(clickedDoc, true);
            }
          } else {
            const matchedClicked =
              clickedRaw !== undefined
                ? this.inspectCursorLineCommand(clickedRaw, clickedCol, true)
                : false;
            if (!matchedClicked && firstCode) {
              this.inspectCursorLineCommand(firstCode.raw, undefined, true);
            }
          }
          this.renderNodeView();
        };

        node.lines.forEach((l, localIdx) => {
          if (l.raw.trim().length === 0) return;
          const row = document.createElement('div');
          row.className = 'node-code-line';
          if (l.lineNum !== null && l.lineNum === this.activeExecLineNum) {
            row.classList.add('active-exec');
          }
          if (this.colorCodingEnabled) {
            const lm = LINE_ROLE_META[l.role];
            row.style.background = lm.bg;
            row.style.borderLeftColor = lm.border;
          }

          const codeSpan = document.createElement('span');
          const segments = tokenizeBasicLineForDocs(l.raw);
          for (const seg of segments) {
            if (seg.doc) {
              const tokenDoc = seg.doc;
              const tokenEl = document.createElement('span');
              tokenEl.className = 'node-cmd-token';
              tokenEl.textContent = seg.text;
              tokenEl.dataset.cmdId = tokenDoc.id;
              tokenEl.dataset.col = String(seg.start);
              tokenEl.title = `${tokenDoc.keyword} の解説を表示（クリック）`;
              tokenEl.addEventListener('click', (ev) => {
                ev.stopPropagation();
                openBasicNodeAtLine(localIdx, l.raw, seg.start, tokenDoc);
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
            openBasicNodeAtLine(localIdx, l.raw);
          });

          preview.appendChild(row);
        });
        card.appendChild(preview);

        card.addEventListener('click', () => {
          openBasicNodeAtLine(firstCodeIdx >= 0 ? firstCodeIdx : null, firstCode?.raw);
        });
      }

      this.nodeViewContainer.appendChild(card);

      if (idx < nodes.length - 1) {
        const arrow = document.createElement('div');
        arrow.className = 'node-flow-arrow';
        arrow.textContent = '▼';
        this.nodeViewContainer.appendChild(arrow);
      }
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'node-add-btn';
    addBtn.textContent = '＋ 新しいノードを追加';
    addBtn.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.addNewNode();
    });
    this.nodeViewContainer.appendChild(addBtn);
  }

  private highlightAndScrollNode(nodeId: string): void {
    this.highlightedNodeId = nodeId;
    if (this.activeEditorTab === 'asm') {
      const targetNode = this.currentAsmAnalysis.nodes.find((n) => n.id === nodeId);
      const firstCode =
        targetNode?.lines.find((l) => l.biosName || l.mnemonic) ??
        targetNode?.lines.find((l) => l.raw.trim().length > 0);
      if (firstCode) {
        this.inspectAsmCursorLine(firstCode.raw);
      }
      this.renderAsmNodeView();
    } else {
      const targetNode = this.currentAnalysis.nodes.find((n) => n.id === nodeId);
      const firstCode =
        targetNode?.lines.find(
          (l) => l.role !== 'comment' && findCommandDocByKeyword(l.raw) !== null
        ) ??
        targetNode?.lines.find((l) => findCommandDocByKeyword(l.raw) !== null) ??
        targetNode?.lines.find((l) => l.raw.trim().length > 0);
      if (firstCode) {
        this.inspectCursorLineCommand(firstCode.raw, undefined, true);
      }
      this.renderNodeView();
    }
    const targetEl = this.nodeViewContainer.querySelector<HTMLElement>(
      `[data-node-id="${nodeId}"]`
    );
    targetEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  private renderAsmColorCodingOverlay(): void {
    const analyzedLines = this.currentAsmAnalysis.lines;
    const activeLine = analyzedLines[this.activeAsmCursorLineIdx];
    const activeGroups = new Set<number>(activeLine ? activeLine.jumpGroupIds : []);

    const gutterFrag = document.createDocumentFragment();
    const hlFrag = document.createDocumentFragment();

    for (let i = 0; i < analyzedLines.length; i++) {
      const info = analyzedLines[i];
      const roleMeta = ASM_LINE_ROLE_META[info.role];
      const isJumpLinked = info.jumpGroupIds.some((g) => activeGroups.has(g));

      // Gutter line
      const gDiv = document.createElement('div');
      gDiv.className = 'gutter-line';
      if (this.asmErrorLines.has(i + 1)) {
        gDiv.classList.add('has-asm-error');
      }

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
          const targetIdx = this.currentAsmAnalysis.labelToIndex.get(j.targetLabel);
          if (targetIdx !== undefined) {
            gDiv.addEventListener('click', () => {
              this.audio.unlock();
              this.audio.playClick();
              this.jumpAsmToLine(targetIdx);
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
            this.audio.unlock();
            this.audio.playClick();
            this.jumpAsmToLine(ji.fromIndex);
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

      // Highlight backdrop line (when color-coding is active)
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
            pill.textContent = `${j.kind}→${j.targetLabel}`;
            hDiv.appendChild(pill);
          }

          if (info.jumpsIn.length > 0) {
            const ji = info.jumpsIn[0];
            const pill = document.createElement('span');
            pill.className = 'hl-jump-pill';
            pill.style.background = ji.color;
            pill.textContent = `★${info.labelDef ?? '着地'}`;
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

    this.asmLineGutter.innerHTML = '';
    this.asmLineGutter.appendChild(gutterFrag);
    this.asmLineGutter.scrollTop = this.asmEditor.scrollTop;

    this.asmHighlightLayer.innerHTML = '';
    if (this.colorCodingEnabled) {
      this.asmHighlightLayer.appendChild(hlFrag);
      this.asmHighlightLayer.scrollTop = this.asmEditor.scrollTop;
    }
  }

  private renderAsmNodeView(): void {
    const nodes = this.currentAsmAnalysis.nodes;
    this.nodeViewContainer.innerHTML = '';

    const banner = document.createElement('div');
    banner.className = 'node-view-info';
    banner.innerHTML = `<span><strong>🧩 ASM 役割別ノード表示</strong>（全${nodes.length}ノード）— ラベル・セクションごとに分割、クリックで直接編集</span><span>Ctrl+Enter で反映 / Esc でキャンセル</span>`;
    this.nodeViewContainer.appendChild(banner);

    if (nodes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'node-view-info';
      empty.textContent =
        'ASMコードがまだありません。「🧪 ASMサンプル」または下のボタンからノードを追加できます。';
      this.nodeViewContainer.appendChild(empty);
    }

    nodes.forEach((node, idx) => {
      const meta = ASM_NODE_ROLE_META[node.role];
      const isEditing = this.editingNodeId === node.id;

      const card = document.createElement('div');
      card.className = `node-card${isEditing ? ' editing' : ''}${
        this.highlightedNodeId === node.id ? ' jump-highlighted' : ''
      }`;
      card.dataset.nodeId = node.id;
      card.style.setProperty('--node-color', meta.color);

      // Header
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

      // Jump relationship chips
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

        const inspectAsmTaCursor = (): void => {
          this.inspectAsmCursorLine(this.getTextareaLineAtCaret(ta));
        };

        ta.addEventListener('click', (ev) => {
          ev.stopPropagation();
          inspectAsmTaCursor();
        });
        ta.addEventListener('mouseup', inspectAsmTaCursor);
        ta.addEventListener('keyup', inspectAsmTaCursor);
        ta.addEventListener('input', inspectAsmTaCursor);
        ta.addEventListener('select', inspectAsmTaCursor);
        ta.addEventListener('keydown', (ev) => {
          if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
            ev.preventDefault();
            this.applyAsmNodeInlineEdit(node, ta.value);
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
        tip.textContent = 'Ctrl+EnterでASMエディタへ反映 ／ Escでキャンセル';

        const btns = document.createElement('div');
        btns.className = 'node-inline-btns';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'action-btn btn-util';
        cancelBtn.textContent = 'キャンセル';
        cancelBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.audio.unlock();
          this.audio.playClick();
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
          this.audio.unlock();
          this.applyAsmNodeInlineEdit(node, ta.value);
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
              ? this.getLineEndOffset(
                  node.lines.map((l) => l.raw),
                  targetLine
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

        const openAsmNodeAtLine = (localIdx: number | null, clickedRaw?: string): void => {
          this.audio.unlock();
          this.audio.playClick();
          this.editingNodeId = node.id;
          this.editingNodeTargetLine = localIdx;
          const matchedClicked =
            clickedRaw !== undefined ? this.inspectAsmCursorLine(clickedRaw) : false;
          if (!matchedClicked && firstCode) {
            this.inspectAsmCursorLine(firstCode.raw);
          }
          this.renderAsmNodeView();
        };

        node.lines.forEach((l, localIdx) => {
          if (l.raw.trim().length === 0) return;
          const row = document.createElement('div');
          row.className = 'node-code-line';
          if (this.asmErrorLines.has(l.index + 1)) {
            row.classList.add('asm-node-error-line');
          } else if (this.colorCodingEnabled) {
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
            openAsmNodeAtLine(localIdx, l.raw);
          });

          preview.appendChild(row);
        });
        card.appendChild(preview);

        card.addEventListener('click', () => {
          openAsmNodeAtLine(firstCodeIdx >= 0 ? firstCodeIdx : null, firstCode?.raw);
        });
      }

      this.nodeViewContainer.appendChild(card);

      if (idx < nodes.length - 1) {
        const arrow = document.createElement('div');
        arrow.className = 'node-flow-arrow';
        arrow.textContent = '▼';
        this.nodeViewContainer.appendChild(arrow);
      }
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'node-add-btn';
    addBtn.textContent = '＋ 新しいASMノードを追加';
    addBtn.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.addNewAsmNode();
    });
    this.nodeViewContainer.appendChild(addBtn);
  }

  private applyAsmNodeInlineEdit(node: AsmRoleNode, editedText: string): void {
    const allLines = this.asmEditor.value.split(/\r?\n/);
    const replacementLines = editedText.replace(/\r\n?/g, '\n').split('\n');
    const isAllEmpty = replacementLines.every((l) => l.trim().length === 0);

    const nextLines = [
      ...allLines.slice(0, node.startIndex),
      ...(isAllEmpty ? [] : replacementLines),
      ...allLines.slice(node.endIndex + 1),
    ];

    const nextCode = nextLines.join('\n');
    this.editingNodeId = null;
    this.setAsmEditorCode(nextCode, true);
    this.audio.playRenumChime();
    this.showToast(`ASMノード「${node.title}」の変更を反映しました！`, 'success');
  }

  private addNewAsmNode(): void {
    const base = this.asmEditor.value.trimEnd();
    let subNum = 1;
    while (this.currentAsmAnalysis.labelToIndex.has(`SUB_${subNum}`)) {
      subNum++;
    }
    const newBlock = !base
      ? `        ORG &HC000\nSTART:  LD A, 'A'\n        CALL &H00A2\n        RET`
      : `\nSUB_${subNum}:  ; 新しいサブルーチン\n        NOP\n        RET`;
    const nextCode = base ? `${base}\n${newBlock}` : newBlock;
    this.setAsmEditorCode(nextCode, true);
    const lastNode = this.currentAsmAnalysis.nodes[this.currentAsmAnalysis.nodes.length - 1];
    if (lastNode) {
      this.editingNodeId = lastNode.id;
      this.renderAsmNodeView();
    }
  }

  private applyNodeInlineEdit(node: RoleNode, editedText: string): void {
    const allLines = this.editor.value.split(/\r?\n/);
    const replacementLines = editedText.replace(/\r\n?/g, '\n').split('\n');
    const isAllEmpty = replacementLines.every((l) => l.trim().length === 0);

    const nextLines = [
      ...allLines.slice(0, node.startIndex),
      ...(isAllEmpty ? [] : replacementLines),
      ...allLines.slice(node.endIndex + 1),
    ];

    let nextCode = nextLines.join('\n');
    if (this.chkAutoRenum.checked && nextCode.trim().length > 0) {
      const conflict = detectLineConflicts(nextCode);
      if (conflict.hasConflict) {
        nextCode = renumberProgram(nextCode, 10, 10).code;
      }
    }

    this.editingNodeId = null;
    this.setEditorCode(nextCode, true);
    this.audio.playRenumChime();
    this.showToast(`ノード「${node.title}」の変更を反映しました！`, 'success');
  }

  private addNewNode(): void {
    const base = this.editor.value.trimEnd();
    const nextLineNum =
      this.currentAnalysis.lines.reduce((max, l) => Math.max(max, l.lineNum ?? 0), 0) + 10;
    const newBlock = `${nextLineNum} REM === 新しい処理 ===\n${nextLineNum + 10} PRINT "NEW NODE"`;
    const nextCode = base ? `${base}\n${newBlock}` : newBlock;
    this.setEditorCode(nextCode, true);
    const lastNode = this.currentAnalysis.nodes[this.currentAnalysis.nodes.length - 1];
    if (lastNode) {
      this.editingNodeId = lastNode.id;
      this.renderNodeView();
    }
  }

  private syncEditorMeta(): void {
    const lines = this.editor.value.split(/\r?\n/);
    this.state.lineCount = lines.filter((l) => l.trim().length > 0).length;

    // Analyze roles, jumps, and nodes
    this.currentAnalysis = analyzeBasicProgram(this.editor.value);
    this.state.nodeCount = this.currentAnalysis.nodes.length;

    // Update gutter and color-coding overlay
    this.renderColorCodingOverlay();

    // Update node view if visible on BASIC tab
    if (this.nodeViewEnabled && this.activeEditorTab === 'basic') {
      this.renderNodeView();
    }

    // Conflict indicator badge
    const conflict = detectLineConflicts(this.editor.value);
    this.statusBadge.textContent = conflict.reason;
    const basicHidden = this.activeEditorTab === 'basic' ? '' : ' hidden';
    this.statusBadge.className = `status-pill ${conflict.hasConflict ? 'status-warn' : 'status-ok'}${basicHidden}`;
  }

  private renderAsmGuideDoc(): void {
    const { instruction, bios } = this.selectedAsmInspection;
    this.guideBody.innerHTML = '';

    // Prioritize MSX BIOS card when a BIOS address or EQU BIOS symbol is detected on the line
    if (bios) {
      const headRow = document.createElement('div');
      headRow.className = 'doc-header-row';
      headRow.innerHTML = `
        <div class="doc-title-wrap">
          <span class="doc-keyword">${bios.name}</span>
          <span class="asm-bios-addr-badge">${bios.addrHex}</span>
          <span class="doc-cat-badge">${bios.categoryLabel}</span>
        </div>
      `;
      const insertBtn = document.createElement('button');
      insertBtn.type = 'button';
      insertBtn.className = 'doc-insert-btn';
      insertBtn.textContent = '＋ CALL挿入';
      insertBtn.addEventListener('click', () => {
        this.audio.unlock();
        this.insertAsmSnippet(`        CALL &H${bios.addrHex.replace(/H$/i, '')} ; ${bios.name}`);
      });
      headRow.appendChild(insertBtn);

      const syntax = document.createElement('div');
      syntax.className = 'doc-syntax';
      syntax.textContent = `CALL &H${bios.addrHex.replace(/H$/i, '')}  ; ${bios.name} — ${bios.shortDesc}`;

      const desc = document.createElement('p');
      desc.className = 'doc-desc';
      desc.textContent = bios.description;

      const metaGrid = document.createElement('div');
      metaGrid.className = 'asm-doc-meta-grid';

      const inBox = document.createElement('div');
      inBox.className = 'asm-doc-meta-box';
      inBox.innerHTML = `<span class="asm-doc-meta-label">入力レジスタ</span>${bios.inputs.join(' / ')}`;

      const outBox = document.createElement('div');
      outBox.className = 'asm-doc-meta-box';
      outBox.innerHTML = `<span class="asm-doc-meta-label">出力・破壊レジスタ</span>出力: ${bios.outputs.join(' / ')}<br>破壊: ${bios.destroys}`;

      metaGrid.append(inBox, outBox);

      const exBox = document.createElement('div');
      exBox.className = 'doc-example-box';
      const exHead = document.createElement('div');
      exHead.className = 'doc-example-head';
      exHead.innerHTML = '<span>使用例 (Z80 ASM)</span>';
      const insertExBtn = document.createElement('button');
      insertExBtn.type = 'button';
      insertExBtn.className = 'lesson-load-btn';
      insertExBtn.textContent = 'この例を挿入';
      insertExBtn.addEventListener('click', () => {
        this.audio.unlock();
        this.insertAsmSnippet(bios.example);
      });
      exHead.appendChild(insertExBtn);

      const exCode = document.createElement('pre');
      exCode.className = 'doc-example-code';
      exCode.textContent = bios.example;
      exBox.append(exHead, exCode);

      const tip = document.createElement('div');
      tip.className = 'doc-tip';
      tip.textContent = `💡 ポイント: ${bios.tip}`;

      this.guideBody.append(headRow, syntax, desc, metaGrid, exBox, tip);

      if (instruction) {
        const note = document.createElement('div');
        note.className = 'asm-secondary-note';
        note.innerHTML = `<strong>${instruction.mnemonic}</strong>（${instruction.categoryLabel}）: ${instruction.shortDesc} — <code>${instruction.syntax}</code>`;
        this.guideBody.appendChild(note);
      }
      return;
    }

    const doc = instruction ?? ASM_INSTRUCTIONS[0];
    const headRow = document.createElement('div');
    headRow.className = 'doc-header-row';
    headRow.innerHTML = `
      <div class="doc-title-wrap">
        <span class="doc-keyword">${doc.mnemonic}</span>
        <span class="doc-cat-badge">Z80 · ${doc.categoryLabel}</span>
      </div>
    `;
    const insertBtn = document.createElement('button');
    insertBtn.type = 'button';
    insertBtn.className = 'doc-insert-btn';
    insertBtn.textContent = '＋ ASMに挿入';
    insertBtn.addEventListener('click', () => {
      this.audio.unlock();
      this.insertAsmSnippet(doc.snippet);
    });
    headRow.appendChild(insertBtn);

    const syntax = document.createElement('div');
    syntax.className = 'doc-syntax';
    syntax.textContent = doc.syntax;

    const desc = document.createElement('p');
    desc.className = 'doc-desc';
    desc.textContent = doc.description;

    const params = document.createElement('div');
    params.className = 'doc-params';
    for (const op of doc.operands) {
      const tag = document.createElement('span');
      tag.className = 'doc-param-tag';
      tag.textContent = op;
      params.appendChild(tag);
    }

    const metaGrid = document.createElement('div');
    metaGrid.className = 'asm-doc-meta-grid';

    const regBox = document.createElement('div');
    regBox.className = 'asm-doc-meta-box';
    regBox.innerHTML = `<span class="asm-doc-meta-label">主なレジスタへの影響</span>${doc.registers}`;

    const flagBox = document.createElement('div');
    flagBox.className = 'asm-doc-meta-box';
    flagBox.innerHTML = `<span class="asm-doc-meta-label">フラグ変化 (S Z H P/V N C)</span>${doc.flags}`;

    metaGrid.append(regBox, flagBox);

    const exBox = document.createElement('div');
    exBox.className = 'doc-example-box';
    const exHead = document.createElement('div');
    exHead.className = 'doc-example-head';
    exHead.innerHTML = '<span>使用例 (Z80 ASM)</span>';
    const insertExBtn = document.createElement('button');
    insertExBtn.type = 'button';
    insertExBtn.className = 'lesson-load-btn';
    insertExBtn.textContent = 'この例を挿入';
    insertExBtn.addEventListener('click', () => {
      this.audio.unlock();
      this.insertAsmSnippet(doc.example);
    });
    exHead.appendChild(insertExBtn);

    const exCode = document.createElement('pre');
    exCode.className = 'doc-example-code';
    exCode.textContent = doc.example;
    exBox.append(exHead, exCode);

    const tip = document.createElement('div');
    tip.className = 'doc-tip';
    tip.textContent = `💡 ポイント: ${doc.tip}`;

    this.guideBody.append(headRow, syntax, desc, params, metaGrid, exBox, tip);
  }

  private renderGuide(): void {
    if (this.activeGuideTab === 'doc') {
      if (this.activeEditorTab === 'asm') {
        this.renderAsmGuideDoc();
        return;
      }

      const doc = this.selectedDoc;
      this.guideBody.innerHTML = '';

      const headRow = document.createElement('div');
      headRow.className = 'doc-header-row';
      headRow.innerHTML = `
        <div class="doc-title-wrap">
          <span class="doc-keyword">${doc.keyword}</span>
          <span class="doc-cat-badge">${doc.categoryLabel}</span>
        </div>
      `;
      const insertBtn = document.createElement('button');
      insertBtn.type = 'button';
      insertBtn.className = 'doc-insert-btn';
      insertBtn.textContent = '＋ コードに挿入';
      insertBtn.addEventListener('click', () => {
        this.audio.unlock();
        this.insertCommandSnippet(doc);
      });
      headRow.appendChild(insertBtn);

      const syntax = document.createElement('div');
      syntax.className = 'doc-syntax';
      syntax.textContent = doc.syntax;

      const desc = document.createElement('p');
      desc.className = 'doc-desc';
      desc.textContent = doc.description;

      const params = document.createElement('div');
      params.className = 'doc-params';
      for (const p of doc.params) {
        const tag = document.createElement('span');
        tag.className = 'doc-param-tag';
        tag.textContent = p;
        params.appendChild(tag);
      }

      const exBox = document.createElement('div');
      exBox.className = 'doc-example-box';
      const exHead = document.createElement('div');
      exHead.className = 'doc-example-head';
      exHead.innerHTML = '<span>ミニ例文</span>';
      const tryExBtn = document.createElement('button');
      tryExBtn.type = 'button';
      tryExBtn.className = 'lesson-load-btn';
      tryExBtn.textContent = 'この例を試す';
      tryExBtn.addEventListener('click', () => {
        this.audio.unlock();
        this.editingNodeId = null;
        this.setEditorCode(doc.example, true);
        this.runProgram();
      });
      exHead.appendChild(tryExBtn);

      const exCode = document.createElement('pre');
      exCode.className = 'doc-example-code';
      exCode.textContent = doc.example;
      exBox.appendChild(exHead);
      exBox.appendChild(exCode);

      const tip = document.createElement('div');
      tip.className = 'doc-tip';
      tip.textContent = `💡 ポイント: ${doc.tip}`;

      this.guideBody.append(headRow, syntax, desc, params, exBox, tip);
      return;
    }

    if (this.activeGuideTab === 'samples') {
      this.guideBody.innerHTML = '';
      const grid = document.createElement('div');
      grid.className = 'lesson-grid';
      for (const s of SAMPLES) {
        const card = document.createElement('div');
        card.className = 'lesson-card';
        card.innerHTML = `
          <div class="lesson-card-head">
            <span class="lesson-title">${s.title}</span>
            <span class="lesson-level">${s.level}</span>
          </div>
          <p class="lesson-desc">${s.description}</p>
        `;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'lesson-load-btn';
        btn.textContent = '読み込んで実行 ▶';
        btn.addEventListener('click', () => {
          this.audio.unlock();
          this.audio.playClick();
          this.loadSample(s.id, true);
        });
        card.appendChild(btn);
        grid.appendChild(card);
      }
      this.guideBody.appendChild(grid);
      return;
    }

    // Color code reference
    this.guideBody.innerHTML = '';
    const intro = document.createElement('p');
    intro.className = 'doc-desc';
    intro.textContent = 'COLOR や LINE / CIRCLE / PSET で指定できる MSX 標準カラーコード (0〜15) です。';
    const grid = document.createElement('div');
    grid.className = 'color-grid';
    for (const c of MSX_COLORS) {
      const sw = document.createElement('div');
      sw.className = 'color-swatch';
      sw.innerHTML = `
        <span class="swatch-box" style="background:${c.hex}"></span>
        <span><strong>${c.code}</strong>: ${c.name}</span>
      `;
      grid.appendChild(sw);
    }
    this.guideBody.append(intro, grid);
  }

  public setMsx1SpeedMode(
    enabled: boolean,
    persist = true,
    showFeedback = false
  ): void {
    const next = Boolean(enabled);
    this.msx1SpeedMode = next;
    this.state.msx1SpeedMode = next;
    this.interpreter.setMsx1SpeedMode(next);

    this.btnMsx1Speed.classList.toggle('active', next);
    this.btnMsx1Speed.setAttribute('aria-pressed', next ? 'true' : 'false');
    this.btnMsx1Speed.textContent = next ? '🐢 MSX1速度' : '⚡ 高速';
    this.btnMsx1Speed.title = next
      ? '現在: MSX1実機相当速度（Z80 3.58MHz / MSX1 BASIC）— クリックで高速モードへ切替'
      : '現在: 高速モード（快適動作）— クリックでMSX1実機相当速度（Z80 3.58MHz / MSX1 BASIC）へ切替';

    if (persist) {
      const val = next ? '1' : '0';
      try {
        window.localStorage?.setItem(STORAGE_MSX1_SPEED_KEY, val);
      } catch {
        // Ignore sandboxed iframe SecurityError
      }
      saveValue(STORAGE_MSX1_SPEED_KEY, val);
    }

    if (showFeedback) {
      if (next) {
        this.showToast('実行速度: 🐢 MSX1速度（Z80 3.58MHz / MSX1 BASIC相当）', 'info');
      } else {
        this.showToast('実行速度: ⚡ 高速モード（標準スピード）', 'info');
      }
    }
  }

  public toggleMsx1Speed(force?: boolean, persist = true): boolean {
    const next = force !== undefined ? Boolean(force) : !this.msx1SpeedMode;
    this.setMsx1SpeedMode(next, persist, false);
    return this.msx1SpeedMode;
  }

  public setDisplayOutputMode(
    mode: DisplayOutputMode,
    persist = true,
    showFeedback = false
  ): void {
    // Unify all output onto the single visible #msx-canvas (legacy 'image' maps to 'standard')
    const normalized: DisplayOutputMode = mode === 'hq' ? 'hq' : 'standard';
    const isHq = normalized === 'hq';
    this.displayOutputMode = normalized;
    this.crispDisplayEnabled = isHq;
    this.state.displayOutputMode = normalized;
    this.state.crispDisplayEnabled = isHq;
    this.state.crispScale = isHq ? 4 : 2;

    this.msxScreenStage.classList.toggle('is-crisp', isHq);
    this.btnCrispMode.classList.toggle('active', isHq);
    this.btnCrispMode.setAttribute('aria-pressed', isHq ? 'true' : 'false');
    this.btnCrispMode.textContent = isHq ? '✨ 高画質' : '表示: 標準2D';
    this.btnCrispMode.title = isHq
      ? '現在: 高画質表示（曲線補間＋高解像度フォント）— クリックで標準2Dへ切替'
      : '現在: 標準2D表示（直接2D Canvas描画）— クリックで高画質表示へ切替';

    this.display.setHqSmoothMode(isHq);
    this.state.rendererMode = this.display.getActiveRendererMode();

    if (persist) {
      const val = isHq ? '1' : '0';
      try {
        window.localStorage?.setItem(STORAGE_CRISP_DISPLAY_KEY, val);
      } catch {
        // Ignore sandboxed iframe SecurityError
      }
      saveValue(STORAGE_CRISP_DISPLAY_KEY, val);
    }

    if (showFeedback) {
      if (isHq) {
        this.showToast(
          '出力方式: ✨ 高画質（曲線補間＋高解像度フォント・単一2D Canvas出力）',
          'info'
        );
      } else {
        this.showToast('出力方式: 標準2D（直接2D Canvas描画）', 'info');
      }
    }
  }

  public toggleCrispDisplay(force?: boolean, persist = true): void {
    const next = force !== undefined ? force : !this.crispDisplayEnabled;
    this.setDisplayOutputMode(next ? 'hq' : 'standard', persist, false);
  }

  public toggleFullscreen(force?: boolean): void {
    const next = force !== undefined ? force : !this.isFullscreen;
    this.isFullscreen = next;
    this.state.fullscreen = next;
    this.paneOutput.classList.toggle('is-fullscreen', next);
    this.btnFullscreen.classList.toggle('active', next);
    if (next) {
      this.btnFullscreen.textContent = '✕ 閉じる (Shift+ESC)';
      this.btnFullscreen.setAttribute('aria-label', '全画面表示を閉じる');
      this.btnFullscreen.title = '元の分割画面に戻る (実行中はShift+ESC / 待機中はESC)';
      this.focusMsxScreen();
    } else {
      this.btnFullscreen.textContent = '⛶ 全画面';
      this.btnFullscreen.setAttribute('aria-label', '実行画面を全画面表示');
      this.btnFullscreen.title = '実行画面を全画面表示 (実行中はShift+ESCで戻る)';
    }
    this.display.forceRedraw();
  }

  private handleAutoFix(fixes: AutoFixEntry[], fixedCode: string): void {
    this.state.lastFixes = fixes;
    this.lastFixedCode = fixes.length > 0 ? fixedCode : null;

    if (fixes.length === 0) {
      this.autofixPanel.classList.add('hidden');
      this.autofixList.innerHTML = '';
      return;
    }

    this.autofixTitle.textContent = `🔧 ${fixes.length}件のエラーを自動訂正して起動しました`;
    this.autofixList.innerHTML = '';

    for (const fix of fixes) {
      const li = document.createElement('li');
      li.className = 'autofix-item';

      const lineBadge = document.createElement('span');
      lineBadge.className = 'autofix-line-badge';
      lineBadge.textContent = fix.lineNum !== null ? `${fix.lineNum}行目` : '実行時';

      const reasonSpan = document.createElement('span');
      reasonSpan.className = 'autofix-reason';
      reasonSpan.textContent = fix.reason;

      li.append(lineBadge, reasonSpan);

      if (fix.original && fix.fixed && fix.original !== fix.fixed) {
        const diffSpan = document.createElement('span');
        diffSpan.className = 'autofix-diff';
        diffSpan.textContent = `${fix.original} → ${fix.fixed}`;
        diffSpan.title = `${fix.original} → ${fix.fixed}`;
        li.appendChild(diffSpan);
      }

      this.autofixList.appendChild(li);
    }

    // Show "エディタに反映" button whenever static code repair differs from current editor
    const canApply =
      this.lastFixedCode !== null && this.lastFixedCode.trim() !== this.editor.value.trim();
    this.btnAutofixApply.style.display = canApply ? '' : 'none';
    this.autofixPanel.classList.remove('hidden');
    this.showToast(`構文エラー等を${fixes.length}件自動訂正して実行しました`, 'warn');
  }

  public applyAutoFixes(): void {
    if (!this.lastFixedCode) return;
    const fixed = this.lastFixedCode;
    this.lastFixedCode = null;
    this.autofixPanel.classList.add('hidden');
    this.setEditorCode(fixed, true);
    this.audio.playRenumChime();
    this.showToast('自動訂正の内容をエディタに反映しました！', 'success');
  }

  private handleRunStatus(status: RunStatus, activeLineNum: number | null, errorMsg?: string): void {
    this.activeExecLineNum = activeLineNum;
    this.state.runStatus = status;
    this.state.screenMode = this.display.screenMode;
    this.state.cpuMode = this.interpreter.cpuMode;
    this.state.lastError = errorMsg ?? null;
    this.audio.setProgramRunning(
      status === 'RUNNING' || status === 'INPUT' || status === 'PAUSED'
    );
    this.syncOutputState();

    const isPaused = status === 'PAUSED';
    const stopDisabled = status !== 'RUNNING' && status !== 'INPUT' && !isPaused;
    this.btnStop.disabled = stopDisabled;
    this.btnFsStop.disabled = stopDisabled;
    this.btnStop.classList.toggle('is-paused', isPaused);
    this.btnFsStop.classList.toggle('is-paused', isPaused);
    this.btnStop.textContent = isPaused ? '▶ 再開' : '⏸ 一時停止';
    this.btnStop.title = isPaused
      ? '一時停止した場所から再開'
      : 'プログラムを一時停止（もう一度押すと続きから再開）';
    this.btnFsStop.textContent = isPaused ? '▶ 再開' : '⏸ 一時停止';
    this.btnFsStop.title = isPaused
      ? '一時停止した場所から再開'
      : 'プログラムを一時停止（もう一度押すと続きから再開）';

    const cpuLabel = this.interpreter.cpuMode > 0 ? ' · R800' : '';
    this.msxScreenMode.textContent = `SCREEN ${this.display.screenMode}${cpuLabel}`;
    this.msxRunStatus.textContent = status;

    this.msxLed.className = 'msx-led';
    if (status === 'RUNNING') this.msxLed.classList.add('led-run');
    else if (status === 'PAUSED') this.msxLed.classList.add('led-paused');
    else if (status === 'INPUT') this.msxLed.classList.add('led-input');
    else if (status === 'ERROR') this.msxLed.classList.add('led-error');
    else this.msxLed.classList.add('led-ready');

    if (errorMsg) {
      this.showToast(errorMsg, 'error');
    }
    this.syncEditorMeta();
  }

  private handleInputRequest(prompt: string): void {
    this.msxInputForm.dataset.mode = 'input';
    this.msxInputForm.classList.add('waiting');
    this.msxInputLabel.textContent = prompt;
    this.msxInputField.disabled = false;
    this.msxInputSubmit.disabled = false;
    this.msxInputField.placeholder = 'ここに入力して Enter を押してください';
    this.msxInputField.focus();
    this.showToast(`入力待ち: ${prompt}（右下の入力欄から送信できます）`, 'warn');
  }

  private handleInputResolved(): void {
    this.msxInputForm.dataset.mode = '';
    this.msxInputForm.classList.remove('waiting');
    this.msxInputLabel.textContent = 'INPUT >';
    this.msxInputField.disabled = true;
    this.msxInputSubmit.disabled = true;
    this.msxInputField.placeholder = 'INPUT実行時にここへ入力してEnter';
  }

  private syncInkeyInputBar(): void {
    if (this.msxInputForm.dataset.mode === 'input') return;
    const inkeyWaiting = this.interpreter.isInkeyPollingActive();
    if (inkeyWaiting) {
      if (this.msxInputForm.dataset.mode !== 'inkey') {
        this.msxInputForm.dataset.mode = 'inkey';
        this.msxInputForm.classList.add('waiting');
        this.msxInputLabel.textContent = 'KEY >';
        this.msxInputField.disabled = false;
        this.msxInputSubmit.disabled = false;
        this.msxInputField.placeholder = 'キー入力待ち（直接キーを押すか、ここに入力）';
      }
    } else if (this.msxInputForm.dataset.mode === 'inkey') {
      const hadFocus = document.activeElement === this.msxInputField;
      this.msxInputForm.dataset.mode = '';
      this.msxInputForm.classList.remove('waiting');
      this.msxInputLabel.textContent = 'INPUT >';
      this.msxInputField.value = '';
      this.msxInputField.disabled = true;
      this.msxInputSubmit.disabled = true;
      this.msxInputField.placeholder = 'INPUT実行時にここへ入力してEnter';
      if (hadFocus && this.interpreter.getStatus() === 'RUNNING') {
        this.focusMsxScreen();
      }
    }
  }

  private syncOutputState(): void {
    this.state.outputLines = this.display.getOutputLines();
    this.state.screenMode = this.display.screenMode;
    this.state.cpuMode = this.interpreter.cpuMode;
    this.syncInkeyInputBar();
  }

  private showToast(message: string, kind: 'info' | 'success' | 'warn' | 'error'): void {
    this.editorToast.textContent = message;
    this.editorToast.title = message;
    this.editorToast.className = 'editor-toast';
    if (kind === 'success') this.editorToast.classList.add('toast-success');
    else if (kind === 'warn') this.editorToast.classList.add('toast-warn');
    else if (kind === 'error') this.editorToast.classList.add('toast-error');
    void this.editorToast.offsetWidth;
    this.editorToast.classList.add('toast-flash');
  }

  private syncKeyboardToInterpreter(): void {
    const up = this.heldKeys.has('ArrowUp') || this.heldKeys.has('KeyW');
    const down = this.heldKeys.has('ArrowDown') || this.heldKeys.has('KeyS');
    const left = this.heldKeys.has('ArrowLeft') || this.heldKeys.has('KeyA');
    const right = this.heldKeys.has('ArrowRight') || this.heldKeys.has('KeyD');

    let dir = 0;
    if (up && right) dir = 2;
    else if (down && right) dir = 4;
    else if (down && left) dir = 6;
    else if (up && left) dir = 8;
    else if (up) dir = 1;
    else if (right) dir = 3;
    else if (down) dir = 5;
    else if (left) dir = 7;

    this.interpreter.setHeldKeyCodes(this.heldKeys);
    this.interpreter.setStickDirection(dir);
    this.interpreter.setStrigPressed(
      this.heldKeys.has('Space') ||
        this.heldKeys.has('KeyZ') ||
        this.heldKeys.has('Enter') ||
        this.heldKeys.has('NumpadEnter')
    );
    this.interpreter.setStrig1Pressed(
      this.heldKeys.has('KeyZ') ||
        this.heldKeys.has('Space') ||
        this.heldKeys.has('Enter') ||
        this.heldKeys.has('NumpadEnter')
    );
    this.interpreter.setStrigBPressed(
      this.heldKeys.has('KeyX') ||
        this.heldKeys.has('Escape') ||
        this.heldKeys.has('Backspace')
    );
    this.interpreter.setBreakPressed(this.heldKeys.has('Pause'));
  }

  private syncMousePositionToInterpreter(px: number, py: number): void {
    const dx = px - this.virtualMouseX;
    const dy = py - this.virtualMouseY;
    this.virtualMouseX = px;
    this.virtualMouseY = py;
    if (this.interpreter.getStatus() === 'RUNNING') {
      this.interpreter.addMouseDelta(dx, dy);
    }
  }

  private updateGamepadBadge(countOverride?: number): void {
    let count = countOverride;
    if (count === undefined) {
      count = 0;
      if (typeof navigator !== 'undefined' && navigator.getGamepads) {
        for (const pad of navigator.getGamepads()) {
          if (pad && pad.connected) count++;
        }
      }
    }
    this.connectedGamepadCount = count;
    this.state.gamepadCount = count;
    if (this.msxGamepadBadge) {
      this.msxGamepadBadge.classList.toggle('hidden', count === 0);
      this.msxGamepadBadge.textContent = count > 1 ? `🎮 PAD×${count}` : '🎮 PAD';
    }
  }

  private readGamepadDirectionsAndTriggers(pad: Gamepad): {
    dir: number;
    trigA: boolean;
    trigB: boolean;
  } {
    const deadzone = 0.35;
    const ax = pad.axes[0] ?? 0;
    const ay = pad.axes[1] ?? 0;

    let up = ay < -deadzone || Boolean(pad.buttons[12]?.pressed);
    let down = ay > deadzone || Boolean(pad.buttons[13]?.pressed);
    let left = ax < -deadzone || Boolean(pad.buttons[14]?.pressed);
    let right = ax > deadzone || Boolean(pad.buttons[15]?.pressed);

    // Support non-standard USB retro gamepads that map the D-pad to a POV hat axis (typically axes[9])
    if (pad.mapping !== 'standard' && pad.axes.length >= 10) {
      const hat = pad.axes[9];
      if (Number.isFinite(hat) && hat >= -1.05 && hat <= 1.05) {
        if (hat < -0.9) up = true;
        else if (hat < -0.55) { up = true; right = true; }
        else if (hat < -0.25) right = true;
        else if (hat < 0.05) { down = true; right = true; }
        else if (hat < 0.35) down = true;
        else if (hat < 0.65) { down = true; left = true; }
        else if (hat < 0.9) left = true;
        else { up = true; left = true; }
      }
    }

    let dir = 0;
    if (up && right) dir = 2;
    else if (down && right) dir = 4;
    else if (down && left) dir = 6;
    else if (up && left) dir = 8;
    else if (up) dir = 1;
    else if (right) dir = 3;
    else if (down) dir = 5;
    else if (left) dir = 7;

    const trigA = Boolean(pad.buttons[0]?.pressed || pad.buttons[2]?.pressed);
    const trigB = Boolean(pad.buttons[1]?.pressed || pad.buttons[3]?.pressed);
    return { dir, trigA, trigB };
  }

  private pollHardwareGamepad(): void {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
    const rawPads = navigator.getGamepads();
    const connected: Gamepad[] = [];
    for (const pad of rawPads) {
      if (pad && pad.connected) {
        connected.push(pad);
      }
    }

    const prevCount = this.connectedGamepadCount;
    if (connected.length !== prevCount) {
      this.updateGamepadBadge(connected.length);
    }

    if (connected.length >= 1) {
      const p1 = this.readGamepadDirectionsAndTriggers(connected[0]);
      this.interpreter.setGamepadState(1, p1.dir, p1.trigA, p1.trigB);
    } else if (prevCount >= 1) {
      this.interpreter.setGamepadState(1, 0, false, false);
    }

    if (connected.length >= 2) {
      const p2 = this.readGamepadDirectionsAndTriggers(connected[1]);
      this.interpreter.setGamepadState(2, p2.dir, p2.trigA, p2.trigB);
    } else if (prevCount >= 2) {
      this.interpreter.setGamepadState(2, 0, false, false);
    }
  }

  public sim(seconds: number): void {
    const steps = Math.max(1, Math.round(seconds * 60));
    const dt = seconds / steps;
    this.display.beginFrameBatch();
    try {
      for (let i = 0; i < steps; i++) {
        this.interpreter.step(260);
        this.display.tickCursor(dt);
      }
    } finally {
      this.display.endFrameBatch();
    }
    this.syncOutputState();
    if (this.debugLogDirty) {
      this.syncDebugLogUi();
    }
  }

  private frameAccumulator = 0;

  private startLoop(): void {
    const STEP_SEC = 1 / 60;
    const STEP_TOLERANCE = 0.001; // Keeps 60Hz monitors and 16ms fixed clocks stepping 1:1
    const tick = (now: number): void => {
      if (!this.lastRafTime) this.lastRafTime = now;
      const dt = Math.min(0.05, Math.max(0, (now - this.lastRafTime) / 1000));
      this.lastRafTime = now;

      if (!this.paused) {
        this.frameAccumulator += dt;
        let steps = 0;
        this.display.beginFrameBatch();
        try {
          while (this.frameAccumulator + STEP_TOLERANCE >= STEP_SEC && steps < 2) {
            this.frameAccumulator = Math.max(0, this.frameAccumulator - STEP_SEC);
            this.pollHardwareGamepad();
            this.interpreter.step(260);
            this.display.tickCursor(STEP_SEC);
            steps++;
          }
        } finally {
          this.display.endFrameBatch();
        }
      }

      // Standard HTML5 2D game loop: always present the latest MSX frame to #msx-canvas
      this.display.present();

      if (now - this.lastVisibilityCheckAt >= 1000) {
        this.lastVisibilityCheckAt = now;
        this.ensureMsxScreenVisible();
      }

      if (this.debugLogDirty) {
        this.syncDebugLogUi();
      }

      window.requestAnimationFrame(tick);
    };
    window.requestAnimationFrame(tick);
  }

  /**
   * Guards the MSX execution screen against external cosmetic CSS rules
   * (e.g., browser extensions / ad blockers injecting display:none or visibility:hidden).
   */
  private ensureMsxScreenVisible(): void {
    const targets: Array<{ el: HTMLElement | null; expectedDisplay: string; allowMaxHeightReset?: boolean }> = [
      { el: this.paneOutput, expectedDisplay: 'flex' },
      { el: this.msxScreenStage, expectedDisplay: 'flex', allowMaxHeightReset: true },
      { el: this.msxCanvas, expectedDisplay: 'block' },
    ];
    let restored = false;
    for (const { el, expectedDisplay, allowMaxHeightReset } of targets) {
      if (!el) continue;
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none') {
        el.style.setProperty('display', expectedDisplay, 'important');
        restored = true;
      }
      if (cs.visibility === 'hidden' || cs.visibility === 'collapse') {
        el.style.setProperty('visibility', 'visible', 'important');
        restored = true;
      }
      if (cs.opacity === '0') {
        el.style.setProperty('opacity', '1', 'important');
        restored = true;
      }
      if (allowMaxHeightReset && cs.maxHeight === '0px') {
        el.style.setProperty('max-height', 'none', 'important');
        restored = true;
      }
    }
    if (restored) {
      this.display.forceRedraw();
    }
  }

  public openBinDiskModal(): void {
    this.btnBinDisk.classList.remove('needs-file');
    this.syncBinDiskUi();
    this.binDiskModal.classList.remove('hidden');
  }

  private closeBinDiskModal(): void {
    this.binDiskModal.classList.add('hidden');
  }

  private hideGlobalDropOverlay(): void {
    this.globalDragDepth = 0;
    this.globalDropOverlay.classList.add('hidden');
  }

  private loadBasicCodeIntoEditor(
    fileName: string,
    code: string,
    autoRun: boolean
  ): void {
    const baseName = fileName.replace(/\.(bas|txt|ldr)$/i, '').trim();
    this.loadedFileBaseName = baseName.length > 0 ? baseName : null;

    this.interpreter.stop();
    this.editingNodeId = null;
    this.setEditorCode(code, true);
    this.editor.scrollTop = 0;
    if (!autoRun) {
      this.editor.setSelectionRange(0, 0);
    }
    this.updateCursorLine();
    this.inspectCursorLineCommand();

    if (autoRun && code.trim().length > 0) {
      this.runProgram();
    }
  }

  private async handleBrowserFileList(
    files: File[],
    options: { source: 'load-btn' | 'global-drop' | 'bindisk'; autoRun: boolean }
  ): Promise<void> {
    const payload: Array<{ name: string; bytes: Uint8Array }> = [];
    for (const file of files) {
      try {
        const buffer = await file.arrayBuffer();
        payload.push({ name: file.name, bytes: new Uint8Array(buffer) });
      } catch {
        this.showToast(`「${file.name}」の読み込みに失敗しました`, 'error');
      }
    }
    if (payload.length === 0) return;
    await this.ingestFileBatch(payload, options);
  }

  private async ingestFileBatch(
    inputs: Array<{ name: string; bytes: Uint8Array }>,
    options: { source: 'load-btn' | 'global-drop' | 'bindisk'; autoRun: boolean }
  ): Promise<void> {
    // Check if a .STA state save file was dropped/loaded
    const staItem = inputs.find((item) => /\.sta$/i.test(item.name) || isStaBuffer(item.bytes));
    if (staItem) {
      try {
        this.restoreStateFile(staItem.name, staItem.bytes);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'ステートセーブ (.sta) の復元に失敗しました';
        this.showToast(`「${staItem.name}」: ${msg}`, 'error');
      }
      return;
    }

    const addedEntries: VirtualBinFile[] = [];
    let archiveName: string | undefined;
    let archiveKind: 'ZIP' | 'LZH' | 'DSK' | 'CAS' | 'WAV' = 'ZIP';
    let nestedDskName: string | undefined;
    let extractedArchiveCount = 0;

    const ingestExtractedArchiveEntries = (
      entries: Array<{ path: string; name: string; bytes: Uint8Array }>
    ): void => {
      const isDskEntry = (e: { name: string; bytes: Uint8Array }): boolean =>
        /\.dsk$/i.test(e.name) || isDskBuffer(e.bytes);
      const isCasEntry = (e: { name: string; bytes: Uint8Array }): boolean =>
        /\.cas$/i.test(e.name) || isCasBuffer(e.bytes);
      const isWavEntry = (e: { name: string; bytes: Uint8Array }): boolean =>
        /\.wav$/i.test(e.name) || isWavBuffer(e.bytes);
      const isTopLevelProgramEntry = (e: { name: string; bytes: Uint8Array }): boolean => {
        if (isDskEntry(e) || isCasEntry(e) || isWavEntry(e)) return false;
        if (isNonExecutableAssetFilename(e.name) || /\.(TXT|DOC|MD|NFO|ME)$/i.test(e.name)) {
          return false;
        }
        if (
          /\.(BAS|LDR|BIN|ROM|MX1|MX2|COM|SC[0-8A-C]|SR[5-8A-C]|GE[5-8A-C]|ASM|Z80|S)$/i.test(e.name)
        ) {
          return true;
        }
        return e.bytes.byteLength >= 7 && e.bytes[0] === 0xfe;
      };

      const hasNestedImage = entries.some((e) => isDskEntry(e) || isCasEntry(e) || isWavEntry(e));
      const hasTopLevelProgram = entries.some(isTopLevelProgramEntry);

      if (hasNestedImage && !hasTopLevelProgram) {
        for (const entry of entries) {
          if (isDskEntry(entry)) {
            try {
              const dskFiles = extractDskImage(entry.bytes);
              if (dskFiles.length === 0) {
                this.showToast(
                  `DSK「${entry.name}」からファイルが見つかりませんでした（ブートセクタ専用ディスクの可能性があります）`,
                  'warn'
                );
                continue;
              }
              if (!nestedDskName) {
                nestedDskName = entry.name;
              }
              for (const sub of dskFiles) {
                const added = this.interpreter.addBinFile(
                  sub.name,
                  sub.bytes,
                  `${entry.name}/${sub.path}`
                );
                addedEntries.push(added);
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'DSK の展開に失敗しました';
              this.showToast(`「${entry.name}」: ${msg}`, 'error');
            }
          } else if (isCasEntry(entry)) {
            try {
              const casFiles = extractCasArchive(entry.bytes, entry.name);
              if (!nestedDskName) nestedDskName = entry.name;
              for (const sub of casFiles) {
                const added = this.interpreter.addBinFile(
                  sub.name,
                  sub.bytes,
                  `${entry.name}/${sub.path}`
                );
                addedEntries.push(added);
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'CAS の展開に失敗しました';
              this.showToast(`「${entry.name}」: ${msg}`, 'error');
            }
          } else if (isWavEntry(entry)) {
            try {
              const decoded = decodeWavToCas(entry.bytes);
              const casFiles = extractCasArchive(decoded.casBytes, entry.name);
              if (!nestedDskName) nestedDskName = entry.name;
              for (const sub of casFiles) {
                const added = this.interpreter.addBinFile(
                  sub.name,
                  sub.bytes,
                  `${entry.name}/${sub.path}`
                );
                addedEntries.push(added);
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'WAV カセット音声の復調に失敗しました';
              this.showToast(`「${entry.name}」: ${msg}`, 'error');
            }
          } else {
            const added = this.interpreter.addBinFile(entry.name, entry.bytes, entry.path);
            addedEntries.push(added);
          }
        }
        return;
      }

      for (const entry of entries) {
        const added = this.interpreter.addBinFile(entry.name, entry.bytes, entry.path);
        addedEntries.push(added);
      }
    };

    for (const item of inputs) {
      const looksZip = /\.zip$/i.test(item.name) || isZipBuffer(item.bytes);
      const looksLzh = !looksZip && (/\.(lzh|lha)$/i.test(item.name) || isLzhBuffer(item.bytes));
      const looksDsk =
        !looksZip && !looksLzh && (/\.dsk$/i.test(item.name) || isDskBuffer(item.bytes));
      const looksCas =
        !looksZip && !looksLzh && !looksDsk && (/\.cas$/i.test(item.name) || isCasBuffer(item.bytes));
      const looksWav =
        !looksZip && !looksLzh && !looksDsk && !looksCas && (/\.wav$/i.test(item.name) || isWavBuffer(item.bytes));

      if (looksZip) {
        try {
          const entries = await extractZipArchive(item.bytes);
          if (entries.length === 0) {
            this.showToast(`ZIP「${item.name}」の中にファイルが見つかりませんでした`, 'warn');
            continue;
          }
          archiveName = item.name;
          archiveKind = 'ZIP';
          extractedArchiveCount++;
          ingestExtractedArchiveEntries(entries);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'ZIP の展開に失敗しました';
          this.showToast(`「${item.name}」: ${msg}`, 'error');
        }
      } else if (looksLzh) {
        try {
          const entries = extractLzhArchive(item.bytes);
          if (entries.length === 0) {
            this.showToast(`LZH「${item.name}」の中にファイルが見つかりませんでした`, 'warn');
            continue;
          }
          archiveName = item.name;
          archiveKind = 'LZH';
          extractedArchiveCount++;
          ingestExtractedArchiveEntries(entries);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'LZH の展開に失敗しました';
          this.showToast(`「${item.name}」: ${msg}`, 'error');
        }
      } else if (looksDsk) {
        try {
          const entries = extractDskImage(item.bytes);
          if (entries.length === 0) {
            this.showToast(
              `DSK「${item.name}」からファイルが見つかりませんでした（ブートセクタ専用ディスクの可能性があります）`,
              'warn'
            );
            continue;
          }
          archiveName = item.name;
          archiveKind = 'DSK';
          extractedArchiveCount++;
          for (const entry of entries) {
            const added = this.interpreter.addBinFile(entry.name, entry.bytes, entry.path);
            addedEntries.push(added);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'DSK の展開に失敗しました';
          this.showToast(`「${item.name}」: ${msg}`, 'error');
        }
      } else if (looksCas) {
        try {
          const entries = extractCasArchive(item.bytes, item.name);
          if (entries.length === 0) {
            this.showToast(`CAS「${item.name}」からプログラムを取り出せませんでした`, 'warn');
            continue;
          }
          archiveName = item.name;
          archiveKind = 'CAS';
          extractedArchiveCount++;
          for (const entry of entries) {
            const added = this.interpreter.addBinFile(entry.name, entry.bytes, entry.path);
            addedEntries.push(added);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'CAS の展開に失敗しました';
          this.showToast(`「${item.name}」: ${msg}`, 'error');
        }
      } else if (looksWav) {
        try {
          const decoded = decodeWavToCas(item.bytes);
          const entries = extractCasArchive(decoded.casBytes, item.name);
          if (entries.length === 0) {
            this.showToast(`WAV「${item.name}」からカセットデータを取り出せませんでした`, 'warn');
            continue;
          }
          archiveName = item.name;
          archiveKind = 'WAV';
          extractedArchiveCount++;
          this.debugLogger.info(
            'DISK',
            `WAVカセット音声 "${item.name}" を ${decoded.baud}bps で復調 (${decoded.blockCount}ブロック -> ${entries.length}件)`
          );
          for (const entry of entries) {
            const added = this.interpreter.addBinFile(entry.name, entry.bytes, entry.path);
            addedEntries.push(added);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'WAV カセット音声の復調に失敗しました';
          this.showToast(`「${item.name}」: ${msg}`, 'error');
        }
      } else {
        try {
          const added = this.interpreter.addBinFile(item.name, item.bytes);
          addedEntries.push(added);
        } catch {
          this.showToast(`「${item.name}」の読み込みに失敗しました`, 'error');
        }
      }
    }

    if (addedEntries.length === 0) {
      return;
    }

    const sourceLabelForLog =
      extractedArchiveCount > 0 && archiveName
        ? nestedDskName
          ? `${archiveKind}「${archiveName}」/ 「${nestedDskName}」`
          : `${archiveKind}「${archiveName}」`
        : '個別ファイル';
    const basCount = addedEntries.filter((f) => f.fileKind === 'bas').length;
    const binCount = addedEntries.filter((f) => f.fileKind === 'bin').length;
    const otherCount = addedEntries.length - basCount - binCount;
    const sampleNames = addedEntries
      .slice(0, 6)
      .map((f) => f.name)
      .join(', ');
    this.debugLogger.info(
      'DISK',
      `${sourceLabelForLog} から ${addedEntries.length}件を仮想ディスクへ登録`,
      {
        detail: `BAS=${basCount} / BIN=${binCount} / その他=${otherCount} [${sampleNames}${addedEntries.length > 6 ? ', ...' : ''}]`,
      }
    );

    this.btnBinDisk.classList.remove('needs-file');
    const mainAsm = addedEntries.find((f) => /\.(ASM|Z80|S)$/i.test(f.name));
    if (mainAsm) {
      this.setAsmEditorCode(decodeTextBuffer(mainAsm.bytes), true);
    }

    const mainBas = selectMainBasicFile(addedEntries, nestedDskName ?? archiveName);

    if (mainBas) {
      this.closeBinDiskModal();
      const tokenized = isTokenizedBasic(mainBas.bytes);
      const protectedBas = !tokenized && isProtectedBasic(mainBas.bytes);
      const decoded = decodeBasicBuffer(mainBas.bytes);
      if (protectedBas) {
        this.debugLogger.warn(
          'DISK',
          `「${mainBas.name}」は MSX-BASIC プロテクト形式 (SAVE ,P / 0xFE) の可能性があります`,
          { detail: `${mainBas.bytes.length}B` }
        );
      }
      if (decoded.trim().length === 0) {
        this.debugLogger.warn(
          'DISK',
          `自動選択された "${mainBas.name}" のデコード結果が空でした`,
          { detail: `${mainBas.bytes.length}B / 先頭バイト=0x${(mainBas.bytes[0] ?? 0).toString(16).toUpperCase().padStart(2, '0')}` }
        );
        this.loadBasicCodeIntoEditor(mainBas.name, decoded, false);
        this.showToast(`「${mainBas.name}」は空のファイルでした`, 'warn');
        return;
      }

      const decodedLineCount = decoded.split('\n').filter((l) => l.trim().length > 0).length;
      this.debugLogger.info(
        'DISK',
        `自動起動: "${mainBas.name}" (${tokenized ? '中間コード' : 'テキスト'}, ${decodedLineCount}行)`,
        { detail: `autoRun=${options.autoRun} / ${mainBas.bytes.length}B` }
      );

      this.loadBasicCodeIntoEditor(mainBas.name, decoded, options.autoRun);

      if (extractedArchiveCount > 0 && archiveName) {
        const sourceLabel = nestedDskName
          ? `${archiveKind}「${archiveName}」内の「${nestedDskName}」`
          : `${archiveKind}「${archiveName}」`;
        this.showToast(
          `${sourceLabel}から ${addedEntries.length}件を仮想ディスクに登録し、「${mainBas.name}」を自動起動しました！`,
          'success'
        );
      } else if (addedEntries.length > 1) {
        this.showToast(
          `${addedEntries.length}件を仮想ディスクに登録し、「${mainBas.name}」を自動起動しました！`,
          'success'
        );
      } else {
        this.showToast(
          options.autoRun
            ? `「${mainBas.name}」を読み込んで自動起動しました！（${this.state.lineCount}行）`
            : `「${mainBas.name}」を読み込みました（${this.state.lineCount}行）`,
          'success'
        );
      }
      return;
    }

    if (mainAsm) {
      this.closeBinDiskModal();
      this.setEditorTab('asm');
      this.debugLogger.info('DISK', `ASM自動読込: "${mainAsm.name}" (${this.state.asmLineCount}行)`);
      this.showToast(`ASMファイル「${mainAsm.name}」を読み込みました（${this.state.asmLineCount}行）`, 'success');
      if (options.autoRun) {
        this.runProgram();
      }
      return;
    }

    // No .BAS entry found: check .BIN / .ROM / .MX1 / .MX2 / .COM files
    const mainBin = selectMainBinFile(addedEntries, nestedDskName ?? archiveName);
    const shouldAutoLaunchBin =
      Boolean(mainBin) &&
      options.autoRun &&
      (extractedArchiveCount > 0 || options.source !== 'bindisk');

    if (mainBin && shouldAutoLaunchBin) {
      this.closeBinDiskModal();

      // If current editor already references this .BIN via BLOAD and it was a loose single drop, just run current code
      const alreadyReferenced =
        extractedArchiveCount === 0 &&
        addedEntries.length === 1 &&
        new RegExp(`BLOAD\\s*"[^"]*${mainBin.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`, 'i').test(
          this.editor.value
        );

      if (alreadyReferenced) {
        this.debugLogger.info('DISK', `BLOAD参照済み "${mainBin.name}" を登録して再実行`);
        this.runProgram();
        this.showToast(
          `仮想ディスクに「${mainBin.name}」を登録し、プログラムを起動しました！`,
          'success'
        );
      } else {
        const gfxMode = detectMsxScreenModeFromFilename(mainBin.name);
        const stub = this.buildBinLaunchStub(
          mainBin.name,
          Boolean(mainBin.isRom),
          Boolean(mainBin.isCom),
          Boolean(mainBin.isTsr)
        );
        const launchDesc =
          gfxMode !== null
            ? `SCREEN ${gfxMode}`
            : mainBin.isRom && mainBin.isMegaRom
              ? `MegaROM Slot 2 (${mainBin.megaRomMapperLabel ?? 'ASCII8'}) ${Math.round(mainBin.bytes.length / 1024)}KB / INIT ${formatHex16(mainBin.execAddr)}`
              : mainBin.isRom
                ? `ROM Slot 2 ${formatHex16(mainBin.startAddr)}〜${formatHex16(mainBin.endAddr)} / INIT ${formatHex16(mainBin.execAddr)}`
                : mainBin.isCom
                  ? `MSX-DOS .COM TPA &H0100 (${mainBin.payloadLength}B)`
                  : mainBin.isTsr
                    ? `MEMMAN .TSR Page 1 &H4000 (${mainBin.payloadLength}B)`
                    : `BLOAD ${formatHex16(mainBin.startAddr)} / EXEC ${formatHex16(mainBin.execAddr)}`;
        const headerLabel =
          mainBin.isRom && mainBin.isMegaRom
            ? `MegaROM (${mainBin.megaRomMapperLabel ?? 'ASCII8'})`
            : mainBin.isRom
              ? `MSX ROM (${(mainBin.romKind ?? 'rom').toUpperCase()})`
              : mainBin.isCom
                ? 'MSX-DOS COM'
                : mainBin.isTsr
                  ? 'MEMMAN TSR'
                  : mainBin.hasMsxHeader
                    ? 'MSX BIN'
                    : 'RAW';
        const mapperReason =
          mainBin.isRom && mainBin.isMegaRom && mainBin.megaRomDetectionReason
            ? ` / ${mainBin.megaRomDetectionReason}`
            : '';
        this.debugLogger.info(
          'DISK',
          `${mainBin.isRom && mainBin.isMegaRom ? 'MegaROM自動起動' : mainBin.isRom ? 'ROM自動起動' : mainBin.isCom ? 'MSX-DOS .COM自動起動' : mainBin.isTsr ? 'MEMMAN .TSR常駐読込' : 'バイナリ自動起動'}: "${mainBin.name}" (${launchDesc})`,
          { detail: `${mainBin.bytes.length}B / ヘッダ=${headerLabel}${mapperReason}` }
        );
        this.loadBasicCodeIntoEditor(mainBin.name, stub, true);
        const sourceLabel =
          extractedArchiveCount > 0 && archiveName
            ? nestedDskName
              ? `${archiveKind}「${archiveName}」内の「${nestedDskName}」`
              : `${archiveKind}「${archiveName}」`
            : null;
        const romLaunchKind = mainBin.isMegaRom
          ? `MegaROM (${mainBin.megaRomMapperLabel ?? 'ASCII8'})`
          : 'ROM';
        this.showToast(
          gfxMode !== null
            ? `「${mainBin.name}」を仮想ディスクに登録し、SCREEN ${gfxMode} で表示しました！`
            : mainBin.isRom
              ? sourceLabel
                ? `${sourceLabel}の ${addedEntries.length}件を仮想ディスクに登録し、「${mainBin.name}」を ${romLaunchKind} 起動しました！`
                : `「${mainBin.name}」を仮想ディスクに登録し、${romLaunchKind} 自動起動しました！`
              : mainBin.isCom
                ? sourceLabel
                  ? `${sourceLabel}の ${addedEntries.length}件を仮想ディスクに登録し、「${mainBin.name}」を MSX-DOS 起動しました！`
                  : `「${mainBin.name}」を仮想ディスクに登録し、MSX-DOS (.COM) 起動しました！`
                : mainBin.isTsr
                  ? sourceLabel
                    ? `${sourceLabel}の ${addedEntries.length}件を仮想ディスクに登録し、「${mainBin.name}」を MEMMAN TSR 常駐登録しました！`
                    : `「${mainBin.name}」を仮想ディスクに登録し、MEMMAN TSR 常駐登録しました！`
                  : sourceLabel
                    ? `${sourceLabel}の ${addedEntries.length}件を仮想ディスクに登録し、「${mainBin.name}」を BLOAD 起動しました！`
                    : `「${mainBin.name}」を仮想ディスクに登録し、BLOAD 自動起動しました！`,
          'success'
        );
      }
      return;
    }

    // Registered files into virtual disk without replacing editor
    const unrecognizedRoms = addedEntries.filter((e) => Boolean(e.unrecognizedRomReason));
    if (unrecognizedRoms.length > 0) {
      for (const badRom of unrecognizedRoms) {
        this.debugLogger.warn(
          'DISK',
          `非対応/ヘッダなし ROM のため自動起動をスキップ: "${badRom.name}" (${badRom.bytes.length}B)`,
          { detail: badRom.unrecognizedRomReason }
        );
      }
    } else if (extractedArchiveCount > 0) {
      this.debugLogger.warn(
        'DISK',
        `自動起動できる .BAS / .BIN / .ROM / .COM が見つかりませんでした（${addedEntries.length}件登録）`,
        { detail: sampleNames }
      );
    }
    this.audio.playRenumChime();
    if (unrecognizedRoms.length > 0) {
      const firstBad = unrecognizedRoms[0];
      this.showToast(
        `「${firstBad.name}」は MSX カートリッジROM ("AB"ヘッダ) が見つからないため自動起動できませんでした（仮想ディスクへ登録済）`,
        'error'
      );
      return;
    }
    if (addedEntries.length === 1) {
      const entry = addedEntries[0];
      const detail = entry.isRom && entry.isMegaRom
        ? `${entry.name} (MegaROM ${entry.megaRomMapperLabel ?? 'ASCII8'} / ${Math.round(entry.bytes.length / 1024)}KB / INIT:${formatHex16(entry.execAddr)})`
        : entry.isRom
          ? `${entry.name} (${formatHex16(entry.startAddr)}〜${formatHex16(entry.endAddr)} / INIT:${formatHex16(entry.execAddr)})`
          : entry.isCom
            ? `${entry.name} (MSX-DOS &H0100 / ${entry.bytes.length}B)`
            : entry.isTsr
              ? `${entry.name} (MEMMAN TSR &H4000 / ${entry.bytes.length}B)`
              : entry.hasMsxHeader
                ? `${entry.name} (${formatHex16(entry.startAddr)}〜${formatHex16(entry.endAddr)})`
                : `${entry.name} (${entry.bytes.length}B)`;
      this.showToast(`仮想ディスクに「${detail}」を登録しました`, 'success');
    } else {
      const sourceLabel =
        extractedArchiveCount > 0 && archiveName
          ? nestedDskName
            ? `${archiveKind}「${archiveName}」内の「${nestedDskName}」`
            : `${archiveKind}「${archiveName}」`
          : null;
      this.showToast(
        sourceLabel
          ? `${sourceLabel}から ${addedEntries.length}件を仮想ディスクに登録しました`
          : `仮想ディスクに ${addedEntries.length}件のファイルを登録しました`,
        'success'
      );
    }
  }

  private buildBinLaunchStub(filename: string, isRom = false, isCom = false, isTsr = false): string {
    const gfxMode = detectMsxScreenModeFromFilename(filename);
    if (gfxMode !== null) {
      const needsPalette =
        gfxMode === 5 || gfxMode === 6 || gfxMode === 7 || gfxMode === 10 || gfxMode === 11;
      const lines = [
        `10 REM === MSX SCREEN ${gfxMode} グラフィック表示 ===`,
        `20 SCREEN ${gfxMode}`,
        `30 BLOAD "${filename}", S`,
      ];
      if (needsPalette) {
        lines.push('40 COLOR=RESTORE');
      }
      return lines.join('\n');
    }
    if (isRom) {
      return `10 REM === MSX カートリッジROM 自動起動 ===\n20 BLOAD "${filename}", R`;
    }
    if (isTsr) {
      return `10 REM === MEMMAN 2.4 .TSR 常駐ドライバ読込 ===\n20 BLOAD "${filename}", R`;
    }
    if (isCom) {
      const diskFiles = this.interpreter.listBinFiles();
      const upperTarget = filename.toUpperCase();
      const tsrFiles = diskFiles.filter((f) => f.isTsr && f.name.toUpperCase() !== upperTarget);
      const preloadLines: string[] = [];
      for (const tsr of tsrFiles) {
        preloadLines.push(`BLOAD "${tsr.name}", R`);
        const tsrStem = tsr.name.replace(/\.[^.]+$/, '').toUpperCase();
        const companionCom = diskFiles.find(
          (f) =>
            f.isCom &&
            f.name.toUpperCase() === `${tsrStem}.COM` &&
            f.name.toUpperCase() !== upperTarget
        );
        if (companionCom) {
          preloadLines.push(`BLOAD "${companionCom.name}", R`);
        }
      }
      const sampleArg = diskFiles.find(
        (f) =>
          f.name.toUpperCase() !== upperTarget &&
          /\.(SCE|DAT|TXT|BGM|MML|BIN|GIO)$/i.test(f.name) &&
          !/^README\./i.test(f.name)
      );
      const hint = sampleArg ? ` (引数例: BLOAD "${filename} ${sampleArg.name}", R)` : '';
      const lines = [`10 REM === MSX-DOS .COM 自動起動${hint} ===`];
      let lineNo = 20;
      for (const stmt of preloadLines) {
        lines.push(`${lineNo} ${stmt}`);
        lineNo += 10;
      }
      lines.push(`${lineNo} BLOAD "${filename}", R`);
      return lines.join('\n');
    }
    return `10 REM === 仮想ディスク バイナリ自動起動 ===\n20 BLOAD "${filename}", R`;
  }

  private handleBinFileMissing(filename: string): void {
    this.btnBinDisk.classList.add('needs-file');
    this.showToast(
      `「${filename}」が仮想ディスクにありません。ツールバーの「💾 仮想ディスク」やドロップで .zip / .lzh / .dsk / 必要ファイルを読み込んでください。`,
      'warn'
    );
  }

  private syncBinDiskUi(): void {
    const files = this.interpreter.listBinFiles();
    this.state.binFiles = files.map((f) => f.name);
    this.btnBinDisk.textContent =
      files.length > 0 ? `💾 仮想ディスク (${files.length})` : '💾 仮想ディスク';
    this.btnBinDisk.classList.toggle('has-files', files.length > 0);
    this.datTabCount.textContent = String(files.length);
    this.datTabCount.classList.toggle('hidden', files.length === 0);
    this.binDiskCountLabel.textContent = `${files.length}件`;
    this.btnBinDiskClear.disabled = files.length === 0;
    this.renderBinDiskList(files);
    this.datEditor?.refreshFileList();
  }

  private renderBinDiskList(files: ReturnType<BasicInterpreter['listBinFiles']>): void {
    this.binDiskList.innerHTML = '';
    if (files.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'bindisk-empty';
      empty.textContent =
        'まだファイルが読み込まれていません。上の枠に .zip / .lzh / .dsk や .bas / .bin / .dat をドロップするか、下の「テスト用 DEMO.BIN を作成」で試せます。';
      this.binDiskList.appendChild(empty);
      return;
    }

    for (const f of files) {
      const item = document.createElement('div');
      item.className = 'bindisk-item';

      const info = document.createElement('div');
      info.className = 'bindisk-item-info';

      const nameRow = document.createElement('div');
      nameRow.className = 'bindisk-item-name-row';

      const badge = document.createElement('span');
      badge.className = `bindisk-kind-badge bindisk-kind-${f.isRom ? 'rom' : f.isTsr ? 'tsr' : f.fileKind}`;
      badge.textContent = f.isRom
        ? 'ROM'
        : f.isTsr
          ? 'TSR'
          : f.isCom
            ? 'COM'
            : f.fileKind === 'bas'
              ? 'BAS'
              : f.fileKind === 'bin'
                ? 'BIN'
                : f.fileKind === 'text'
                  ? 'TXT'
                  : 'DAT';

      const nameEl = document.createElement('span');
      nameEl.className = 'bindisk-item-name';
      nameEl.textContent = f.name;
      nameRow.append(badge, nameEl);

      const metaEl = document.createElement('span');
      metaEl.className = 'bindisk-item-meta';
      if (f.fileKind === 'bas') {
        metaEl.textContent = `MSX BASIC (${f.bytes.length}B)${f.relativePath && f.relativePath !== f.name ? ` · ${f.relativePath}` : ''}`;
      } else if (f.isRom && f.isMegaRom) {
        metaEl.textContent = `MegaROM (${Math.round(f.bytes.length / 1024)}KB · ${f.megaRomMapperLabel ?? 'ASCII8'}) · INIT:${formatHex16(f.execAddr)}`;
      } else if (f.isRom) {
        metaEl.textContent = `MSX ROM (${Math.round(f.bytes.length / 1024)}KB) · ${formatHex16(f.startAddr)}〜${formatHex16(f.endAddr)} / INIT:${formatHex16(f.execAddr)}`;
      } else if (f.isTsr) {
        metaEl.textContent = `MEMMAN TSR (${f.bytes.length}B) · Page 1 ${formatHex16(f.startAddr)}〜${formatHex16(f.endAddr)} 常駐ドライバ`;
      } else if (f.isCom) {
        metaEl.textContent = `MSX-DOS .COM (${f.bytes.length}B) · ${formatHex16(f.startAddr)}〜${formatHex16(f.endAddr)}`;
      } else if (f.hasMsxHeader) {
        metaEl.textContent = `MSX BIN (${f.bytes.length}B) · ${formatHex16(f.startAddr)}〜${formatHex16(f.endAddr)} / 実行:${formatHex16(f.execAddr)}`;
      } else if (f.fileKind === 'bin') {
        metaEl.textContent = `RAW BIN (${f.bytes.length}B) · 既定読込:${formatHex16(f.startAddr)}`;
      } else {
        metaEl.textContent = `DATA / TEXT (${f.bytes.length}B) · OPEN / LOAD 対応`;
      }

      info.append(nameRow, metaEl);

      const actions = document.createElement('div');
      actions.className = 'bindisk-item-actions';

      if (f.fileKind === 'bas') {
        const runBasBtn = document.createElement('button');
        runBasBtn.type = 'button';
        runBasBtn.className = 'action-btn btn-run bindisk-mini-btn';
        runBasBtn.textContent = '▶ 読込＆実行';
        runBasBtn.title = `${f.name} をエディタに読み込んで実行します`;
        runBasBtn.addEventListener('click', () => {
          this.audio.unlock();
          this.closeBinDiskModal();
          this.loadBasicCodeIntoEditor(f.name, decodeBasicBuffer(f.bytes), true);
          this.showToast(`仮想ディスクの「${f.name}」を読み込んで起動しました！`, 'success');
        });
        actions.appendChild(runBasBtn);
      } else if (f.fileKind === 'bin') {
        const gfxMode = detectMsxScreenModeFromFilename(f.name);
        const runBinBtn = document.createElement('button');
        runBinBtn.type = 'button';
        runBinBtn.className = 'action-btn btn-run bindisk-mini-btn';
        runBinBtn.textContent =
          gfxMode !== null
            ? `▶ SCREEN ${gfxMode}表示`
            : f.isRom
              ? '▶ ROM起動'
              : f.isTsr
                ? '▶ TSR常駐'
                : f.isCom
                  ? '▶ COM起動'
                  : '▶ BLOAD起動';
        runBinBtn.title =
          gfxMode !== null
            ? `SCREEN ${gfxMode} で BLOAD "${f.name}", S 表示します`
            : f.isRom
              ? `カートリッジROM "${f.name}" を Slot 2 に配置して INIT (${formatHex16(f.execAddr)}) から起動します`
              : f.isTsr
                ? `MEMMAN 2.4 常駐ドライバ "${f.name}" をマッパーセグメントに読み込み常駐登録します`
                : `BLOAD "${f.name}", R で即実行します`;
        runBinBtn.addEventListener('click', () => {
          this.audio.unlock();
          this.closeBinDiskModal();
          const stub = this.buildBinLaunchStub(f.name, f.isRom, f.isCom, f.isTsr);
          this.loadBasicCodeIntoEditor(f.name, stub, true);
          this.showToast(
            gfxMode !== null
              ? `「${f.name}」を SCREEN ${gfxMode} で表示しました！`
              : f.isRom && f.isMegaRom
                ? `「${f.name}」を MegaROM (${f.megaRomMapperLabel ?? 'ASCII8'}) 起動しました！`
                : f.isRom
                  ? `「${f.name}」を ROM 起動しました！`
                  : f.isTsr
                    ? `「${f.name}」を MEMMAN TSR 常駐登録しました！`
                    : f.isCom
                      ? `「${f.name}」を MSX-DOS (.COM) 起動しました！`
                      : `「${f.name}」を BLOAD 起動しました！`,
            'success'
          );
        });

        const insertBtn = document.createElement('button');
        insertBtn.type = 'button';
        insertBtn.className = 'action-btn btn-renum bindisk-mini-btn';
        insertBtn.textContent = '＋ BLOAD挿入';
        insertBtn.title =
          gfxMode !== null
            ? `BLOAD "${f.name}",S をエディタに挿入します`
            : `BLOAD "${f.name}",R をエディタに挿入します`;
        insertBtn.addEventListener('click', () => {
          this.audio.unlock();
          const cursorLineIdx = this.getCursorLineIndex();
          const lines =
            gfxMode !== null
              ? gfxMode === 5 || gfxMode === 6 || gfxMode === 7 || gfxMode === 10 || gfxMode === 11
                ? [`10 SCREEN ${gfxMode}`, `20 BLOAD "${f.name}", S`, '30 COLOR=RESTORE']
                : [`10 SCREEN ${gfxMode}`, `20 BLOAD "${f.name}", S`]
              : [`10 BLOAD "${f.name}", R`];
          const res = insertSnippetSmart(
            this.editor.value,
            lines,
            cursorLineIdx,
            this.chkAutoRenum.checked
          );
          this.setEditorCode(res.code, true);
          this.audio.playRenumChime();
          this.closeBinDiskModal();
          this.showToast(
            gfxMode !== null
              ? `SCREEN ${gfxMode} / BLOAD "${f.name}", S を挿入しました`
              : `BLOAD "${f.name}", R を挿入しました`,
            'success'
          );
        });
        actions.append(runBinBtn, insertBtn);
      } else {
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'action-btn btn-renum bindisk-mini-btn';
        openBtn.textContent = '＋ OPEN挿入';
        openBtn.title = `OPEN "${f.name}" FOR INPUT AS #1 を挿入します`;
        openBtn.addEventListener('click', () => {
          this.audio.unlock();
          const cursorLineIdx = this.getCursorLineIndex();
          const res = insertSnippetSmart(
            this.editor.value,
            [`10 OPEN "${f.name}" FOR INPUT AS #1`],
            cursorLineIdx,
            this.chkAutoRenum.checked
          );
          this.setEditorCode(res.code, true);
          this.audio.playRenumChime();
          this.closeBinDiskModal();
          this.showToast(`OPEN "${f.name}" を挿入しました`, 'success');
        });
        actions.appendChild(openBtn);
      }

      const editDatBtn = document.createElement('button');
      editDatBtn.type = 'button';
      editDatBtn.className = 'action-btn btn-util bindisk-mini-btn';
      editDatBtn.textContent = 'DAT編集';
      editDatBtn.title = `${f.name} を DAT タブで開いて閲覧・編集します`;
      editDatBtn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.closeBinDiskModal();
        this.setEditorTab('dat');
        this.datEditor.selectFile(f.name);
      });
      actions.appendChild(editDatBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'action-btn btn-danger bindisk-mini-btn';
      delBtn.textContent = '削除';
      delBtn.title = `仮想ディスクから ${f.name} を削除`;
      delBtn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.interpreter.removeBinFile(f.name);
        this.showToast(`仮想ディスクから「${f.name}」を削除しました`, 'info');
      });

      actions.appendChild(delBtn);
      item.append(info, actions);
      this.binDiskList.appendChild(item);
    }
  }

  public toggleDebugLog(enable?: boolean): void {
    const next = enable !== undefined ? enable : !this.debugLogOpen;
    this.debugLogOpen = next;
    this.state.debugLogOpen = next;
    this.debugLogPanel.classList.toggle('hidden', !next);
    this.btnDebugLog.classList.toggle('active', next);
    this.btnDebugLog.setAttribute('aria-pressed', next ? 'true' : 'false');
    if (next) {
      this.syncDebugLogUi();
    }
  }

  private clearDebugLogs(): void {
    this.debugLogger.clear();
    this.state.debugLogCount = 0;
    this.syncDebugLogUi();
    this.showToast('デバッグログをクリアしました', 'info');
  }

  private async copyDebugLogs(): Promise<void> {
    const text = this.debugLogger.formatAsText();
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        this.showToast('デバッグログをクリップボードへコピーしました', 'success');
        return;
      }
    } catch {
      // Fall through to execCommand fallback in sandboxed iframes
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'true');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      this.showToast('デバッグログをコピーしました', 'success');
    } catch {
      this.showToast('コピーに失敗しました（ブラウザの権限をご確認ください）', 'warn');
    }
  }

  private syncDebugLogUi(): void {
    this.debugLogDirty = false;
    const entries = this.debugLogger.getEntries();
    const counts = this.debugLogger.getCounts();
    this.state.debugLogCount = counts.total;

    // Update header toggle button badge & highlight
    if (counts.total > 0) {
      this.debugLogBadge.textContent = counts.total > 99 ? '99+' : String(counts.total);
      this.debugLogBadge.classList.remove('hidden', 'level-warn', 'level-error');
      this.btnDebugLog.classList.remove('has-warn', 'has-error');
      if (counts.error > 0) {
        this.debugLogBadge.classList.add('level-error');
        this.btnDebugLog.classList.add('has-error');
      } else if (counts.warn > 0) {
        this.debugLogBadge.classList.add('level-warn');
        this.btnDebugLog.classList.add('has-warn');
      }
    } else {
      this.debugLogBadge.textContent = '0';
      this.debugLogBadge.classList.add('hidden');
      this.debugLogBadge.classList.remove('level-warn', 'level-error');
      this.btnDebugLog.classList.remove('has-warn', 'has-error');
    }

    // Update summary text
    const parts: string[] = [`${counts.total}件`];
    if (counts.error > 0) parts.push(`エラー:${counts.error}`);
    if (counts.warn > 0) parts.push(`警告:${counts.warn}`);
    this.debugLogSummary.textContent = parts.join(' / ');

    if (!this.debugLogOpen) return;

    this.debugLogList.innerHTML = '';
    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'debug-log-empty';
      empty.textContent =
        'ログはまだありません。BLOAD / USR / CALL / Z80 アセンブリを実行すると、BIOS呼出・未実装命令・VDP/VRAM操作がここに記録されます。';
      this.debugLogList.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const entry of entries) {
      const row = document.createElement('div');
      row.className = `debug-log-row level-${entry.level}`;

      const ts = document.createElement('span');
      ts.className = 'debug-log-ts';
      ts.textContent = entry.timestamp;

      const lvl = document.createElement('span');
      lvl.className = 'debug-log-lvl';
      lvl.textContent =
        entry.level === 'error' ? 'ERR' : entry.level === 'warn' ? 'WARN' : 'INFO';

      const cat = document.createElement('span');
      cat.className = 'debug-log-cat';
      cat.textContent = entry.category;

      row.append(ts, lvl, cat);

      if (entry.pc !== undefined) {
        const pcEl = document.createElement('span');
        pcEl.className = 'debug-log-pc';
        pcEl.textContent =
          entry.step !== undefined
            ? `PC=${hex16(entry.pc)} #${entry.step}`
            : `PC=${hex16(entry.pc)}`;
        row.appendChild(pcEl);
      }

      const body = document.createElement('span');
      body.className = 'debug-log-body';
      body.textContent = entry.message;

      if (entry.detail) {
        const detail = document.createElement('span');
        detail.className = 'debug-log-detail';
        detail.textContent = entry.detail;
        body.appendChild(detail);
      }
      row.appendChild(body);

      if (entry.count > 1) {
        const cnt = document.createElement('span');
        cnt.className = 'debug-log-count';
        cnt.textContent = `×${entry.count}`;
        row.appendChild(cnt);
      }

      frag.appendChild(row);
    }

    this.debugLogList.appendChild(frag);
    this.debugLogList.scrollTop = this.debugLogList.scrollHeight;
  }

  private syncAudioButtonUi(): void {
    const on = this.audio.isSoundEnabled();
    this.state.bgmEnabled = this.audio.isBgmEnabled();
    this.state.soundEnabled = on;
    this.state.muted = !on;
    const html = `<span class="btn-icon">${on ? '🔊' : '🔇'}</span> 音声: ${on ? 'ON' : 'OFF'}`;
    this.btnBgm.innerHTML = html;
    this.btnBgm.classList.toggle('muted', !on);
    this.btnBgm.setAttribute('aria-pressed', String(on));
    if (this.btnFsBgm) {
      this.btnFsBgm.innerHTML = html;
      this.btnFsBgm.classList.toggle('muted', !on);
      this.btnFsBgm.setAttribute('aria-pressed', String(on));
    }
  }

  public toggleSound(enable?: boolean): boolean {
    this.audio.unlock();
    const target = typeof enable === 'boolean' ? enable : !this.audio.isSoundEnabled();
    this.audio.setSoundEnabled(target);
    this.syncAudioButtonUi();
    if (target) {
      this.audio.playClick();
    }
    return target;
  }

  public toggleBgm(enable?: boolean): boolean {
    this.audio.unlock();
    const target = typeof enable === 'boolean' ? enable : !this.audio.isBgmEnabled();
    this.audio.setBgmEnabled(target);
    this.state.bgmEnabled = this.audio.isBgmEnabled();
    return this.state.bgmEnabled;
  }

  private registerWindowHandle(): void {
    window.game = {
      state: this.state,
      sim: (seconds: number) => this.sim(seconds),
      pause: () => {
        this.paused = true;
        this.audio.pauseProgramAudio();
      },
      resume: () => {
        this.paused = false;
        if (this.interpreter.getStatus() !== 'PAUSED') {
          this.audio.resumeProgramAudio();
        }
      },
      start: () => this.startApp(),
      run: () => this.runProgram(),
      stop: () => this.interpreter.stop(),
      togglePause: () => this.togglePauseProgram(),
      toggleSound: (enable?: boolean) => this.toggleSound(enable),
      toggleBgm: (enable?: boolean) => this.toggleBgm(enable),
      getAudioDebugState: () => this.audio.getDebugState(),
      renum: () => this.renumEditor(false),
      loadSample: (id: string) => this.loadSample(id, true),
      setCode: (code: string) => {
        this.setEditorCode(code, true, false);
      },
      setAsmCode: (code: string) => {
        this.setAsmEditorCode(code, true, false);
      },
      getAsmCode: () => this.asmEditor.value,
      setEditorTab: (tab: 'basic' | 'asm' | 'dat') => this.setEditorTab(tab),
      selectDatFile: (name: string) => {
        this.setEditorTab('dat');
        this.datEditor.selectFile(name);
      },
      submitInput: (value: string) => this.interpreter.submitInput(value),
      setStick: (dir: number) => this.interpreter.setStickDirection(dir),
      setStrig: (pressed: boolean) => this.interpreter.setStrigPressed(pressed),
      setGamepad: (port: 1 | 2, dir: number, trigA: boolean, trigB = false) =>
        this.interpreter.setGamepadState(port, dir, trigA, trigB),
      pressKey: (key: string) => this.interpreter.pushInkey(key),
      toggleFullscreen: (enable?: boolean) => this.toggleFullscreen(enable),
      toggleMsx1Speed: (enable?: boolean) => this.toggleMsx1Speed(enable),
      setMsx1SpeedMode: (enable: boolean) => this.setMsx1SpeedMode(enable),
      toggleCrispDisplay: (enable?: boolean) => this.toggleCrispDisplay(enable),
      setDisplayOutputMode: (mode: DisplayOutputMode) => this.setDisplayOutputMode(mode),
      applyAutoFixes: () => this.applyAutoFixes(),
      toggleColorCoding: (enable?: boolean) => this.toggleColorCoding(enable),
      toggleNodeView: (enable?: boolean) => this.toggleNodeView(enable),
      toggleDebugLog: (enable?: boolean) => this.toggleDebugLog(enable),
      getDebugLogs: () => this.debugLogger.formatAsText(),
      clearDebugLogs: () => this.clearDebugLogs(),
      undo: () => this.undo(),
      redo: () => this.redo(),
      loadBinFile: (name: string, bytes: Uint8Array | number[]) => {
        const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        this.interpreter.addBinFile(name, arr);
      },
      removeBinFile: (name: string) => this.interpreter.removeBinFile(name),
      clearBinFiles: () => this.interpreter.clearBinFiles(),
      listBinFiles: () => this.interpreter.listBinFiles().map((f) => f.name),
      openBinDisk: () => this.openBinDiskModal(),
      loadZipFile: async (name: string, bytes: Uint8Array | number[]) => {
        const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        await this.ingestFileBatch([{ name, bytes: arr }], {
          source: 'global-drop',
          autoRun: true,
        });
      },
      loadLzhFile: async (name: string, bytes: Uint8Array | number[]) => {
        const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        await this.ingestFileBatch([{ name, bytes: arr }], {
          source: 'global-drop',
          autoRun: true,
        });
      },
      loadDskFile: async (name: string, bytes: Uint8Array | number[]) => {
        const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        await this.ingestFileBatch([{ name, bytes: arr }], {
          source: 'global-drop',
          autoRun: true,
        });
      },
      loadDroppedFiles: async (files: Array<{ name: string; bytes: Uint8Array | number[] }>) => {
        const normalized = files.map((f) => ({
          name: f.name,
          bytes: f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes),
        }));
        await this.ingestFileBatch(normalized, {
          source: 'global-drop',
          autoRun: true,
        });
      },
      saveProgramFile: () => this.saveProgramFile(),
      buildProjectZip: () => this.buildProjectZip(),
      setPaneSizes: (col: number, row: number) => this.applyPaneSizes(col, row, true),
      resetPaneSizes: () => this.resetPaneSizes('both', false),
      listMemmanTsrs: () => this.interpreter.listMemmanTsrs(),
      clearMemmanTsrs: () => this.interpreter.clearMemmanTsrs(),
    };
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new RetroBasicDojoApp();
});
