// Remembers the level of every line in one file, so that a growing file only needs its new lines read.

import { Level, LEVELS } from './levels';

const UNREAD = 0, NONE = 1, FIRST = 2;

export type LevelCounts = Record<Level, number>;
/** Finds the level of a line by its number. */
export type ReadLevel = (line: number) => Level | undefined;

export class LineLevels {
  /** One number for each line: not read, no level, or a place in LEVELS. */
  private codes: Uint8Array;
  /** How many lines have each number. */
  private readonly totals = new Array<number>(FIRST + LEVELS.length).fill(0);
  /** Lines outside these have been read. */
  private from = 0;
  private to: number;

  constructor(lineCount: number) {
    this.codes = new Uint8Array(lineCount);
    this.totals[UNREAD] = lineCount;
    this.to = lineCount;
  }

  get lineCount(): number { return this.codes.length; }
  get done(): boolean { return this.totals[UNREAD] === 0; }
  get counts(): LevelCounts {
    return Object.fromEntries(LEVELS.map((level, i) => [level, this.totals[FIRST + i]])) as LevelCounts;
  }

  /** The level of a line. Null means that it hasn't been read yet. */
  at(line: number): Level | undefined | null {
    const code = this.codes[line];
    return code === UNREAD ? null : LEVELS[code - FIRST];
  }

  /** The lines of each level. In a long file, only the first one of each level in each of `parts` equal parts. */
  spread(parts: number): Record<Level, number[]> {
    const size = Math.max(1, Math.ceil(this.codes.length / parts));
    const lines = LEVELS.map((): number[] => []);
    const last = LEVELS.map(() => -1);
    for (let line = 0; line < this.codes.length; line++) {
      const level = this.codes[line] - FIRST, part = Math.floor(line / size);
      if (level < 0 || last[level] === part) { continue; }
      last[level] = part;
      lines[level].push(line);
    }
    return Object.fromEntries(LEVELS.map((level, i) => [level, lines[i]])) as Record<Level, number[]>;
  }

  /** Some lines, from `first` on, were replaced by others. */
  replace(first: number, removed: number, added: number): void {
    const after = first + removed;
    for (let line = first; line < after; line++) { this.totals[this.codes[line]]--; }
    this.totals[UNREAD] += added;
    if (added === removed) {
      this.codes.fill(UNREAD, first, after);
    } else {
      const codes = new Uint8Array(this.codes.length - removed + added);
      codes.set(this.codes.subarray(0, first));
      codes.set(this.codes.subarray(after), first + added);
      this.codes = codes;
    }
    const wasRead = this.from >= this.to;
    this.to = Math.max(first + added, !wasRead && this.to > after ? this.to - removed + added : 0);
    this.from = wasRead ? first : Math.min(this.from, first);
  }

  /** Reads lines that haven't been read, up to a number of them. */
  read(level: ReadLevel, most: number): void {
    for (let left = most; left > 0 && this.from < this.to; this.from++) {
      if (this.codes[this.from] !== UNREAD) { continue; }
      const found = level(this.from), code = found ? FIRST + LEVELS.indexOf(found) : NONE;
      this.codes[this.from] = code;
      this.totals[UNREAD]--;
      this.totals[code]++;
      left--;
    }
  }
}
