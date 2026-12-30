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
