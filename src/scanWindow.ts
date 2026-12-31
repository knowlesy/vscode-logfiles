// Chooses which lines to read for secrets. Everything else stays covered until it is read.

export interface Lines { first: number; last: number }

/** Extra lines read around the window, to see where private keys and quoted values begin and end. */
export const CONTEXT_LINES = 400;
/** Lines read on each side of what is on screen, so that scrolling meets lines already read. */
const MARGIN = 1000;
/** A file up to this many lines is read whole, if it is within the character limit. */
const WHOLE_FILE = 4000;
/** Characters read beyond what is on screen. */
const MAX_CHARS = 400_000;

/** The lines to read, in order, for the lines on screen. `length` gives a line's length. */
export function linesToRead(visible: readonly Lines[], lineCount: number, length: (line: number) => number): Lines[] {
  const last = lineCount - 1;
  const margin = lineCount <= WHOLE_FILE ? lineCount : MARGIN;
  const out: Lines[] = [];
  for (const range of visible.length ? visible : [{ first: 0, last: 0 }]) {
    let from = Math.min(range.first, last), to = Math.min(range.last, last);
    let left = MAX_CHARS;
    for (let n = 0; n < margin && left > 0; n++) {
      if (to < last) { left -= length(++to); }
      if (from > 0) { left -= length(--from); }
    }
    const previous = out[out.length - 1];
    if (previous && from <= previous.last + 1) { previous.last = Math.max(previous.last, to); } else { out.push({ first: from, last: to }); }
  }
  return out;
}
