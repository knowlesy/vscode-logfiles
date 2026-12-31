// Terminal (ANSI) codes: finding them, reading the colours they set, and reading a line without them.

import { Span } from './spans';

/** A colour is '0' to '15' for the terminal's own palette, or '#rrggbb'. */
export interface AnsiStyle {
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  inverse?: boolean;
}

export interface AnsiLine {
  codes: Span[];
  styled: (Span & { style: AnsiStyle })[];
  /** The style still on at the end of the line. */
  end: AnsiStyle;
}

const ESC = '\x1b';
/** Colour and cursor codes, such as ESC [ 31 m, and titles and links, such as ESC ] 8 ; ; url BEL. */
const ANY_CODE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;

export const hasAnsi = (line: string): boolean => line.includes(ESC);

/** Every terminal code, and characters that take no room, such as a zero-width space. */
const UNSEEN = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[P^_X][^\x1b]*\x1b\\|[ -/]*[0-~])|[\u00ad\u200b-\u200f\u2060\ufeff]/g;
const HAS_UNSEEN = /[\x1b\u00ad\u200b-\u200f\u2060\ufeff]/;

/** A line without what can't be seen on screen, so that nothing in the middle of a word can hide the word. */
export class CleanLine {
  readonly text: string;
  /** The words inside codes that carry some, such as the address of a terminal link, and where each starts. */
  readonly payloads: { start: number; text: string }[] = [];
  private readonly columns: number[] | undefined;

  constructor(raw: string) {
    if (!HAS_UNSEEN.test(raw)) {
      this.text = raw;
      return;
    }
    const columns: number[] = [];
    let text = '', from = 0;
    const keep = (to: number): void => {
      text += raw.slice(from, to);
      for (let i = from; i < to; i++) { columns.push(i); }
    };
    for (const m of raw.matchAll(UNSEEN)) {
      if (/^\x1b[\]P^_X]./.test(m[0])) { this.payloads.push({ start: m.index + 2, text: m[0].slice(2).replace(/(?:\x07|\x1b\\)$/, '') }); }
      keep(m.index);
      from = m.index + m[0].length;
    }
    keep(raw.length);
    this.text = text;
    this.columns = columns;
  }

  /** Where a column of the original line is once the codes are gone. */
  fromRaw(column: number): number {
    if (!this.columns) { return column; }
    let low = 0, high = this.columns.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.columns[middle] < column) { low = middle + 1; } else { high = middle; }
    }
    return low;
  }

  /** The same stretch in the original line. */
  toRaw({ start, end }: Span): Span {
    if (!this.columns || end <= start) { return { start, end }; }
    return { start: this.columns[start], end: this.columns[end - 1] + 1 };
  }
}

/** Reads a line's codes. `style` is what earlier lines left switched on. */
export function readAnsi(line: string, style: AnsiStyle = {}): AnsiLine {
  const codes: Span[] = [], styled: AnsiLine['styled'] = [];
  let from = 0, now = style;
  const add = (to: number): void => {
    if (to > from && Object.keys(now).length) { styled.push({ start: from, end: to, style: now }); }
  };
  if (hasAnsi(line)) {
    for (const m of line.matchAll(ANY_CODE)) {
      add(m.index);
      from = m.index + m[0].length;
      codes.push({ start: m.index, end: from });
      if (/^\x1b\[[\d;:]*m$/.test(m[0])) { now = applyCodes(now, m[0].slice(2, -1)); }
    }
  }
  add(line.length);
  return { codes, styled, end: now };
}

function applyCodes(style: AnsiStyle, list: string): AnsiStyle {
  const codes = list.split(/[;:]/).map(Number);
  let next = { ...style };
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    if (code === 0) { next = {}; }
    else if (code === 1) { next.bold = true; }
    else if (code === 2) { next.dim = true; }
    else if (code === 3) { next.italic = true; }
    else if (code === 4) { next.underline = true; }
    else if (code === 7) { next.inverse = true; }
    else if (code === 9) { next.strike = true; }
    else if (code === 22) { delete next.bold; delete next.dim; }
    else if (code === 23) { delete next.italic; }
    else if (code === 24) { delete next.underline; }
    else if (code === 27) { delete next.inverse; }
    else if (code === 29) { delete next.strike; }
    else if (code >= 30 && code <= 37) { next.fg = String(code - 30); }
    else if (code >= 90 && code <= 97) { next.fg = String(code - 82); }
    else if (code >= 40 && code <= 47) { next.bg = String(code - 40); }
    else if (code >= 100 && code <= 107) { next.bg = String(code - 92); }
    else if (code === 39) { delete next.fg; }
    else if (code === 49) { delete next.bg; }
    else if (code === 38 || code === 48) {
      const colour = codes[i + 1] === 5 ? palette(codes[i + 2]) : codes[i + 1] === 2 ? hex(codes.slice(i + 2, i + 5)) : undefined;
      if (colour) { next[code === 38 ? 'fg' : 'bg'] = colour; }
      i += codes[i + 1] === 5 ? 2 : 4;
    }
  }
  return next;
}

/** The 256-colour palette: 16 named colours, a 6 x 6 x 6 cube, then 24 greys. */
function palette(n: number): string | undefined {
  if (!(n >= 0 && n <= 255)) { return undefined; }
  if (n < 16) { return String(n); }
  if (n >= 232) { return hex(Array(3).fill(8 + (n - 232) * 10)); }
  const level = (i: number): number => (i ? 55 + i * 40 : 0);
  return hex([Math.floor((n - 16) / 36), Math.floor((n - 16) / 6) % 6, (n - 16) % 6].map(level));
}

function hex(rgb: number[]): string | undefined {
  if (rgb.length !== 3 || !rgb.every(n => n >= 0 && n <= 255)) { return undefined; }
  return '#' + rgb.map(n => n.toString(16).padStart(2, '0')).join('');
}
