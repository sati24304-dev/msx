export type CommandCategory = 'display' | 'io' | 'control' | 'graphics' | 'sound';

export interface CommandDoc {
  id: string;
  keyword: string;
  aliases?: string[];
  category: CommandCategory;
  categoryLabel: string;
  shortDesc: string;
  syntax: string;
  description: string;
  params: string[];
  snippet: string[];
  example: string;
  tip: string;
}

export interface SampleProgram {
  id: string;
  title: string;
  shortLabel: string;
  level: string;
  description: string;
  code: string;
}

export interface RenumResult {
  code: string;
  changed: boolean;
  hasConflictBefore: boolean;
  summary: string;
  lineCount: number;
  lineMap: Map<number, number>;
}

export interface AutoFixEntry {
  lineNum: number | null;
  reason: string;
  original?: string;
  fixed?: string;
  kind: 'syntax' | 'runtime';
}

export interface AutoFixResult {
  code: string;
  changed: boolean;
  fixes: AutoFixEntry[];
}

export type RunStatus = 'READY' | 'RUNNING' | 'PAUSED' | 'INPUT' | 'STOPPED' | 'ERROR';

export type DisplayOutputMode = 'standard' | 'hq' | 'image';

export interface AppGameState {
  screen: 'title' | 'playing' | 'gameover';
  score: number;
  lives: number;
  player: { x: number; y: number };
  runStatus: RunStatus;
  screenMode: number;
  cpuMode: number;
  lineCount: number;
  activeCommand: string;
  activeSample: string;
  bgmEnabled: boolean;
  soundEnabled?: boolean;
  muted?: boolean;
  outputLines: string[];
  lastError: string | null;
  lastFixes: AutoFixEntry[];
  fullscreen?: boolean;
  crispDisplayEnabled?: boolean;
  crispScale?: number;
  displayOutputMode?: DisplayOutputMode;
  rendererMode?: string;
  colorCodingEnabled?: boolean;
  nodeViewEnabled?: boolean;
  nodeCount?: number;
  undoDepth?: number;
  binFiles?: string[];
  gamepadCount?: number;
  editorTab?: 'basic' | 'asm' | 'dat';
  datSelectedFile?: string | null;
  datViewMode?: 'hex' | 'text';
  asmLineCount?: number;
  asmErrorCount?: number;
  asmStartAddr?: number | null;
  asmNodeCount?: number;
  activeAsmDoc?: string | null;
  debugLogCount?: number;
  debugLogOpen?: boolean;
  renderedFrames?: number;
  splitCol?: number;
  splitRow?: number;
}

export interface GameHandle {
  state: AppGameState;
  sim(seconds: number): void;
  pause(): void;
  resume(): void;
  start(): void;
  run(): void;
  stop(): void;
  togglePause?(): void;
  toggleSound?(enable?: boolean): boolean;
  toggleBgm?(enable?: boolean): boolean;
  getAudioDebugState?(): {
    soundEnabled: boolean;
    bgmEnabled: boolean;
    muted: boolean;
    programRunning: boolean;
    msxAudioActive: boolean;
    masterGain: number | null;
    bgmPaused: boolean;
    bgmMuted: boolean;
    activeOneShots: number;
    activeOpllVoices: number;
    psgCreated: boolean;
  };
  renum(): void;
  loadSample(id: string): void;
  setCode(code: string): void;
  setAsmCode?(code: string): void;
  getAsmCode?(): string;
  setEditorTab?(tab: 'basic' | 'asm' | 'dat'): void;
  selectDatFile?(name: string): void;
  submitInput(value: string): void;
  setStick?(dir: number): void;
  setStrig?(pressed: boolean): void;
  setGamepad?(port: 1 | 2, dir: number, trigA: boolean, trigB?: boolean): void;
  pressKey?(key: string): void;
  toggleFullscreen?(enable?: boolean): void;
  toggleCrispDisplay?(enable?: boolean): void;
  setDisplayOutputMode?(mode: DisplayOutputMode): void;
  applyAutoFixes?(): void;
  toggleColorCoding?(enable?: boolean): void;
  toggleNodeView?(enable?: boolean): void;
  toggleDebugLog?(enable?: boolean): void;
  getDebugLogs?(): string;
  clearDebugLogs?(): void;
  undo?(): boolean;
  redo?(): boolean;
  loadBinFile?(name: string, bytes: Uint8Array | number[]): void;
  removeBinFile?(name: string): boolean;
  clearBinFiles?(): number;
  listBinFiles?(): string[];
  openBinDisk?(): void;
  loadZipFile?(name: string, bytes: Uint8Array | number[]): Promise<void>;
  loadLzhFile?(name: string, bytes: Uint8Array | number[]): Promise<void>;
  loadDskFile?(name: string, bytes: Uint8Array | number[]): Promise<void>;
  loadDroppedFiles?(files: Array<{ name: string; bytes: Uint8Array | number[] }>): Promise<void>;
  saveProgramFile?(): void;
  buildProjectZip?(): {
    fileName: string;
    entryNames: string[];
    bytes: Uint8Array;
    asmErrorCount: number;
  } | null;
  setPaneSizes?(col: number, row: number): void;
  resetPaneSizes?(): void;
  listMemmanTsrs?(): Array<{ id: number; name: string; seg: number; slot: number; addr: number; sourceFile?: string }>;
  clearMemmanTsrs?(): void;
}

declare global {
  interface Window {
    game?: GameHandle;
    pillowfort?: {
      storage?: {
        getItem?(key: string): Promise<string | null> | string | null;
        setItem?(key: string, value: string): Promise<void> | void;
      };
      gamepad?: {
        setControls?(config: unknown): void;
      };
    };
  }
}
