// Runs regular expressions written by the user. A badly written one could run for minutes, so each run has a
// time limit, and a line's text a length limit.

import { createContext, Script } from 'node:vm';
import { LineCache } from './lineCache';
import { Span } from './spans';

const MAX_PATTERN = 500;
const MAX_MATCHES = 200;
export const TIME_LIMIT_MS = 100;

/** `position` is its place in the user's list, from 1. */
export interface Pattern { source: string; ignoreCase: boolean; position: number }

/** Says what is wrong with a pattern, or nothing if it can be used. */
export function checkPattern({ source, ignoreCase }: Pattern): string | undefined {
  if (!source) { return 'is empty'; }
  if (source.length > MAX_PATTERN) { return `is longer than ${MAX_PATTERN} characters`; }
  try {
    return new RegExp(source, flags(ignoreCase)).test('') ? 'matches empty text' : undefined;
  } catch (e) {
    // The message ends with the reason. The part before it repeats the pattern, which pop-ups must not show.
    return `isn't a valid regular expression: ${e instanceof Error ? e.message.slice(e.message.lastIndexOf(': ') + 2) : 'unknown error'}`;
  }
}

/** Finds a pattern in each line. A line with too many matches counts as matched from there to its end. */
const SCRIPT = new Script(`
  lines.map(line => {
    const found = [];
    pattern.lastIndex = 0;
    for (let m = pattern.exec(line); m; m = pattern.exec(line)) {
      if (m[0] === '') { pattern.lastIndex++; continue; }
      if (found.length === limit) { found.push([m.index, line.length]); break; }
      found.push([m.index, m.index + m[0].length]);
    }
    return found;
  })`);

/** What a pattern matches in each line, or undefined if it ran out of time. */
export function runPattern(pattern: Pattern, lines: readonly string[], maxChars: number, timeLimit = TIME_LIMIT_MS): Span[][] | undefined {
  const context = createContext({
    lines: lines.map(l => (l.length > maxChars ? l.slice(0, maxChars) : l)),
    pattern: new RegExp(pattern.source, flags(pattern.ignoreCase)), limit: MAX_MATCHES,
  });
  try {
    const found: [number, number][][] = SCRIPT.runInContext(context, { timeout: timeLimit });
    return Array.from(found, line => Array.from(line, ([start, end]) => ({ start, end })));
  } catch {
    return undefined;
  }
}

/** One pattern, with its results remembered by line. After it runs out of time once it isn't run again. */
export class PatternRunner {
  private readonly seen = new LineCache<Span[]>();
  broken = false;

  constructor(readonly pattern: Pattern, private readonly maxChars: number, private readonly timeLimit = TIME_LIMIT_MS) {}

  match(lines: readonly string[]): Span[][] {
    const result = lines.map(l => this.seen.get(l));
    const unseen = this.broken ? [] : lines.flatMap((_, i) => (result[i] ? [] : [i]));
    if (unseen.length) {
      const found = runPattern(this.pattern, unseen.map(i => lines[i]), this.maxChars, this.timeLimit);
      this.broken = !found;
      found?.forEach((spans, n) => {
        result[unseen[n]] = spans;
        this.seen.set(lines[unseen[n]], spans);
      });
    }
    return result.map(spans => spans ?? []);
  }
}

const flags = (ignoreCase: boolean): string => (ignoreCase ? 'gi' : 'g');
