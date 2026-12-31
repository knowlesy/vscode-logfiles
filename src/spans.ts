// Stretches of one line, as start and end columns. The end is not included.

export interface Span { start: number; end: number }

export const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end;

export const overlapsAny = (span: Span, others: readonly Span[]): boolean => others.some(o => overlaps(span, o));

/** Sorts spans and joins the ones that overlap. Empty ones are dropped. */
export function merge(spans: readonly Span[]): Span[] {
  const sorted = spans.filter(s => s.end > s.start).sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  for (const { start, end } of sorted) {
    const last = out[out.length - 1];
    if (last && start < last.end) { last.end = Math.max(last.end, end); } else { out.push({ start, end }); }
  }
  return out;
}

/**
 * Replaces stretches of a line with other text. The cuts are in order and don't overlap. `move` says where a stretch of
 * the old line is now, without what was cut out of it, or undefined if nothing of it is left.
 */
export function replace(text: string, cuts: readonly (Span & { put: string })[]): { text: string; move: (span: Span) => Span | undefined } {
  let out = '', from = 0;
  for (const { start, end, put } of cuts) {
    out += text.slice(from, start) + put;
    from = end;
  }
  const column = (at: number, ends: boolean): number => {
    let shift = 0;
    for (const { start, end, put } of cuts) {
      if (ends ? at <= start : at < start) { break; }
      if (ends ? at <= end : at < end) { return ends ? start + shift : start + shift + put.length; }
      shift += put.length - (end - start);
    }
    return at + shift;
  };
  return {
    text: out + text.slice(from),
    move: ({ start, end }) => {
      const moved = { start: column(start, false), end: column(end, true) };
      return moved.end > moved.start ? moved : undefined;
    },
  };
}
