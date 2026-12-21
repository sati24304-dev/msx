/**
 * Structured Z80 / MSX BIOS / VDP / VRAM / USR / CALL / BLOAD debug logger.
 * Caps history to the latest 200 entries and deduplicates/throttles repeated
 * identical events (incrementing repeat count) to prevent log flooding.
 */

export type DebugLogLevel = 'error' | 'warn' | 'info';

export type DebugLogCategory =
  | 'Z80'
  | 'BIOS'
  | 'VDP'
  | 'VRAM'
  | 'USR'
  | 'CALL'
  | 'BLOAD'
  | 'DISK'
  | 'IO'
  | 'BASIC';

export interface DebugLogEntry {
  id: number;
  timestamp: string;
  level: DebugLogLevel;
  category: DebugLogCategory;
  pc?: number;
  step?: number;
  message: string;
  detail?: string;
  count: number;
  dedupeKey: string;
}

export interface DebugLogInput {
  level: DebugLogLevel;
  category: DebugLogCategory;
  message: string;
  detail?: string;
  pc?: number;
  step?: number;
  dedupeKey?: string;
}

export interface DebugLogCounts {
  total: number;
  error: number;
  warn: number;
  info: number;
}

export function hex8(val: number): string {
  return '&H' + (val & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

export function hex16(val: number): string {
  return '&H' + (val & 0xffff).toString(16).toUpperCase().padStart(4, '0');
}

export function hexVram(val: number): string {
  const a = val & 0x1ffff;
  return '&H' + a.toString(16).toUpperCase().padStart(a > 0xffff ? 5 : 4, '0');
}

function formatTimestamp(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const ms = String(now.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

export class DebugLogger {
  private readonly maxEntries: number;
  private entries: DebugLogEntry[] = [];
  private nextId = 1;
  private listeners = new Set<() => void>();

  // Window size for collapsing repeated identical events inside tight loops
  private static readonly DEDUPE_LOOKBACK = 12;

  constructor(maxEntries = 200) {
    this.maxEntries = maxEntries;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  public log(input: DebugLogInput): void {
    const key =
      input.dedupeKey ??
      `${input.level}|${input.category}|${input.pc ?? ''}|${input.message}|${input.detail ?? ''}`;
    const ts = formatTimestamp();

    // Check recent entries (up to DEDUPE_LOOKBACK) to collapse identical loop events
    const startIdx = Math.max(0, this.entries.length - DebugLogger.DEDUPE_LOOKBACK);
    for (let i = this.entries.length - 1; i >= startIdx; i--) {
      const existing = this.entries[i];
      if (existing.dedupeKey === key) {
        existing.count++;
        existing.timestamp = ts;
        if (input.step !== undefined) {
          existing.step = input.step;
        }
        this.notify();
        return;
      }
    }

    const entry: DebugLogEntry = {
      id: this.nextId++,
      timestamp: ts,
      level: input.level,
      category: input.category,
      pc: input.pc,
      step: input.step,
      message: input.message,
      detail: input.detail,
      count: 1,
      dedupeKey: key,
    };

    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }
    this.notify();
  }

  public info(
    category: DebugLogCategory,
    message: string,
    opts?: { detail?: string; pc?: number; step?: number; dedupeKey?: string }
  ): void {
    this.log({ level: 'info', category, message, ...opts });
  }

  public warn(
    category: DebugLogCategory,
    message: string,
    opts?: { detail?: string; pc?: number; step?: number; dedupeKey?: string }
  ): void {
    this.log({ level: 'warn', category, message, ...opts });
  }

  public error(
    category: DebugLogCategory,
    message: string,
    opts?: { detail?: string; pc?: number; step?: number; dedupeKey?: string }
  ): void {
    this.log({ level: 'error', category, message, ...opts });
  }

  public clear(): void {
    if (this.entries.length === 0) return;
    this.entries = [];
    this.notify();
  }

  public getEntries(): readonly DebugLogEntry[] {
    return this.entries;
  }

  public getCounts(): DebugLogCounts {
    let error = 0;
    let warn = 0;
    let info = 0;
    for (const e of this.entries) {
      if (e.level === 'error') error++;
      else if (e.level === 'warn') warn++;
      else info++;
    }
    return { total: this.entries.length, error, warn, info };
  }

  public formatAsText(): string {
    if (this.entries.length === 0) {
      return '(デバッグログはありません)';
    }
    return this.entries
      .map((e) => {
        const lvl = e.level.toUpperCase().padEnd(5, ' ');
        const pcPart = e.pc !== undefined ? ` PC=${hex16(e.pc)}` : '';
        const stepPart = e.step !== undefined ? ` #${e.step}` : '';
        const detailPart = e.detail ? ` | ${e.detail}` : '';
        const repeatPart = e.count > 1 ? ` (x${e.count})` : '';
        return `[${e.timestamp}] [${lvl}] [${e.category}]${pcPart}${stepPart} ${e.message}${detailPart}${repeatPart}`;
      })
      .join('\n');
  }
}
