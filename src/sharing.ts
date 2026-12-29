// Whether the screen sharing button is on. It is on for every window of this run of VS Code, and off after a restart.
// Kept in two places: the extension's own memory, which remote windows share, and a file, which every profile shares.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const KEY = 'sharing';

interface Saved {
  on: boolean;
  /** Which run of VS Code saved it. Missing where that can't be known, as in a remote window. */
  run?: string;
  /** Higher is newer. */
  change: number;
}

export interface Memory {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

/** Off only if it was switched off, or was certainly switched on in an earlier run. */
export function stillOn(saved: { on: boolean; run?: string } | undefined, run: string | undefined): boolean {
  return saved?.on === true && !(saved.run && run && saved.run !== run);
}

/** Each profile has its own storage folder. This is the file in the default one, which they can all reach. */
export function sharedFile(storage: string): string {
  return join(storage.replace(/([\\/]User)[\\/]profiles[\\/][^\\/]+(?=[\\/]globalStorage[\\/])/, '$1'), 'sharing.json');
}

export class Sharing {
  private own: Saved | undefined;

  /** `file` and `run` are undefined in a remote window: its disk and processes are another computer's. */
  constructor(private readonly memory: Memory, private readonly file: string | undefined, private readonly run: string | undefined) {}

  get on(): boolean { return stillOn(this.newest(), this.run); }

  /** Forgets that an earlier run had it on, so that remote windows, which can't tell, don't read it as on. */
  async tidy(): Promise<void> {
    if (this.newest()?.on && !this.on) { await this.set(false); }
  }

  /** Throws if the other windows can't be told. This window follows either way. */
  async set(on: boolean): Promise<void> {
    const saved: Saved = { on, run: this.run, change: (this.newest()?.change ?? 0) + 1 };
    this.own = saved;
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      const half = `${this.file}.${process.pid}`;
      writeFileSync(half, JSON.stringify(saved));
      renameSync(half, this.file);
    }
    await this.memory.update(KEY, saved);
  }

  private newest(): Saved | undefined {
    let inFile: Saved | undefined;
    try {
      if (this.file) { inFile = JSON.parse(readFileSync(this.file, 'utf8')) as Saved; }
    } catch { /* not written yet */ }
    return [inFile, this.own, this.memory.get<Saved>(KEY)].reduce((a, b) => (b && (!a || b.change > a.change) ? b : a), undefined);
  }
}
