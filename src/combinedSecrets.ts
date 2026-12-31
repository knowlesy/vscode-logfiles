// Finds what to hide in a combined tab. Each log is read on its own lines, as if it were open by itself, and what is
// found is carried to where those lines now stand. Another log's lines in between change nothing.

import { Line, Source } from './combine';
import { CONTEXT_LINES, Lines } from './scanWindow';
import { Found, SecretFinder } from './secrets';
import { merge, replace, Span } from './spans';

/** A value that takes several lines. `lines` are its own: lines of other logs can stand between them. */
export interface Block { first: number; last: number; lines: Set<number> }

export interface Hidden { spans: Map<number, Span[]>; blocks: Block[] }

/** Lines of a copy read at a time. */
const STEP = 4000;

/** What to hide on the combined lines `first` to `last`. */
export function readWindow(finder: SecretFinder, lines: readonly Line[], sources: readonly Source[], { first, last }: Lines): Hidden {
  const spans = new Map<number, Span[]>(), blocks: Block[] = [];
  // Where each log's lines are in the window. Its own lines there follow one another, as merging keeps their order.
  const here = new Map<number, Map<number, number>>();
  for (let at = first; at <= last && at < lines.length; at++) {
    const { log, line } = lines[at];
    let own = here.get(log);
    if (!own) { here.set(log, own = new Map()); }
    own.set(line, at);
    spans.set(at, []);
  }
  for (const [log, own] of here) {
    const source = sources[log], wanted = [...own.keys()];
    const low = wanted.reduce((a, b) => Math.min(a, b)), high = wanted.reduce((a, b) => Math.max(a, b));
    const read = (from: number, to: number, offset: number, size: number, lineAt: (line: number) => string): void => {
      const start = Math.max(0, from - CONTEXT_LINES), end = Math.min(size - 1, to + CONTEXT_LINES);
      if (end < start) { return; }
      const part = Array.from({ length: end - start + 1 }, (_, i) => lineAt(start + i));
      const found: Found = finder.find(part, finder.blockBefore(lineAt, size, start));
      found.spans.forEach((values, i) => {
        const at = own.get(offset + start + i);
        if (at !== undefined && values.length) { spans.set(at, merge([...spans.get(at)!, ...values])); }
      });
      for (const block of found.blocks) {
        const inside: number[] = [];
        for (let line = block.first; line <= block.last; line++) {
          const at = own.get(offset + start + line);
          if (at !== undefined) { inside.push(at); }
        }
        if (inside.length) { blocks.push({ first: inside[0], last: inside[inside.length - 1], lines: new Set(inside) }); }
      }
    };
    read(low, high, 0, source.lines.length, line => source.lines[line]);
    // A rotated log is also read file by file, so that nothing hidden in a file by itself shows here.
    if (source.starts.length > 1) {
      source.starts.forEach((offset, i) => {
        const size = (source.starts[i + 1] ?? source.lines.length) - offset;
        if (high >= offset && low < offset + size) {
          read(Math.max(0, low - offset), Math.min(size - 1, high - offset), offset, size, line => source.lines[offset + line]);
        }
      });
    }
  }
  return { spans, blocks };
}

/**
 * A copy that stays on screen may be hidden later. With names in front, other logs in between and the lines' own times
 * gone, what was found in a log would not always be found in the copy. So what a reading of the copy itself would not
 * cover is *** from the start. `hidden[kind][line]` are the stretches of each copied line that the finder of that kind
 * hides in the line's own log. Each kind is checked by itself, as each can be ticked by itself later.
 */
export async function coverWhatWouldShow(
  copy: string[], hidden: Span[][][], finders: readonly SecretFinder[], pause: () => Promise<unknown> = () => Promise.resolve(),
): Promise<void> {
  // A *** can change what the lines after it mean, so it is checked again until nothing changes.
  for (let changed = true; changed;) {
    changed = false;
    for (let kind = 0; kind < finders.length; kind++) {
      const read = [...copy];
      for (let from = 0; from < read.length; from += STEP) {
        const start = Math.max(0, from - CONTEXT_LINES);
        const part = read.slice(start, from + STEP + CONTEXT_LINES);
        const found = finders[kind].find(part, finders[kind].blockBefore(line => read[line], read.length, start)).spans;
        for (let i = from; i < Math.min(read.length, from + STEP); i++) {
          const missed = merge(hidden[kind][i].filter(value => !covers(found[i - start], value)));
          if (!missed.length) { continue; }
          const cut = replace(copy[i], missed.map(m => ({ ...m, put: '***' })));
          copy[i] = cut.text;
          for (const other of hidden) { other[i] = other[i].flatMap(value => cut.move(value) ?? []); }
          changed = true;
        }
        await pause();
      }
    }
  }
}

/** Whether these stretches, in order and apart, cover all of another. */
function covers(spans: readonly Span[], { start, end }: Span): boolean {
  let at = start;
  for (const span of spans) {
    if (span.start <= at) { at = Math.max(at, span.end); }
  }
  return at >= end;
}
