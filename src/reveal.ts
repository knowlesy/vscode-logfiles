// Remembers which hidden values the user asked to see, and keeps track of them while the text changes.

import { Span } from './spans';

export interface TextChange { offset: number; removed: number; added: number }

/** Values as offsets in the document. One counts as shown only while it is exactly the value that was clicked. */
export class Revealed {
  private spans: Span[] = [];

  get any(): boolean { return this.spans.length > 0; }

  has(span: Span): boolean { return this.spans.some(s => s.start === span.start && s.end === span.end); }

  /** Shows a hidden value, or hides a shown one. */
  toggle(span: Span): void {
    if (this.has(span)) { this.spans = this.spans.filter(s => s.start !== span.start); } else { this.spans.push({ ...span }); }
  }

  clear(): void { this.spans = []; }

  /** Moves values with the text around them. A value that is itself edited is hidden again. */
  onChange({ offset, removed, added }: TextChange): void {
    this.spans = this.spans.flatMap(s => {
      if (offset > s.end || (offset === s.end && !added)) { return [s]; }
      if (offset + removed <= s.start) { return [{ start: s.start + added - removed, end: s.end + added - removed }]; }
      return [];
    });
  }
}
