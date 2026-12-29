// Finds dates with a time in a line and reads them. Anything that could mean two things is marked, not guessed.

import { overlaps, Span } from './spans';

export type DayOrder = 'dayFirst' | 'monthFirst';
/** Why a date is left as written. */
export type Doubt = 'order' | 'year' | 'zone';

export interface LogDate extends Span {
  year: number;
  /** 1 to 12. */
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** Digits after the seconds, as written. */
  fraction: string;
  /** Minutes ahead of UTC, if the log says. */
  offset?: number;
  doubt?: Doubt;
}

export interface DateReading {
  /** How to read 03/04/2026. Without it, such a date is in doubt. */
  order?: DayOrder;
  /** When the file was last changed, to work out a missing year. Without it, such a date is in doubt. */
  lastChange?: Date;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(?<mon>Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)[a-z]{0,6}\\.?';
const DAY_NAME = '(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]{0,6},? {1,2})?';
const TIME = '(?<h>\\d{1,2}):(?<mi>\\d{2}):(?<s>\\d{2})(?:\\.(?<frac>\\d{1,9})|,(?<comma>\\d{3,9}))?(?![\\d:])(?: ?(?<half>[AP]M)\\b)?';
const ZONE = '(?: ?(?<zone>Z|UTC|GMT|[+-]\\d{2}:?\\d{2})(?![\\w:]))?';
const START = '(?<![\\w/.:-])';

const PATTERNS = [
  // 2026-12-26T21:41:00.123+01:00, 2026/12/26 21:41:00,123
  `(?<![\\d/.:-])(?<y>\\d{4})(?<sep>[-/])(?<mo>\\d{2})\\k<sep>(?<d>\\d{2})(?:T| {1,2}|\\t)${TIME}${ZONE}`,
  // 26/Dec/2026:21:41:00 +0000
  `${START}(?<d>\\d{2})/${MON}/(?<y>\\d{4}):${TIME}${ZONE}`,
  // Sat, 26 Dec 2026 21:41:00 GMT
  `${START}${DAY_NAME}(?<d>\\d{1,2})[ -]${MON}[ -](?<y>\\d{4}),? ${TIME}${ZONE}`,
  // Dec 26, 2026 9:41:00 PM
  `${START}${DAY_NAME}${MON} {1,2}(?<d>\\d{1,2}),? (?<y>\\d{4}),? ${TIME}${ZONE}`,
  // Sat Dec 26 21:41:00 GMT 2026
  `${START}${DAY_NAME}${MON} {1,2}(?<d>\\d{1,2}) ${TIME}(?: (?<abbr>[A-Z]{2,5}))? (?<y>\\d{4})(?![\\d:.-])`,
  // Dec 26 21:41:00
  `${START}${DAY_NAME}${MON} {1,2}(?<d>\\d{1,2}) ${TIME}`,
  // I1226 21:41:00.123456
  `^[IWEFD](?<mo>\\d{2})(?<d>\\d{2}) ${TIME}`,
  // 26/12/2026 21:41:00, 12/26/2026, 9:41:00 PM, 26.12.2026 21:41:00
  `${START}(?<a>\\d{1,2})(?<sep>[/.-])(?<b>\\d{1,2})\\k<sep>(?<y>\\d{4}),? {1,2}${TIME}${ZONE}`,
  // Zabbix: 123:20261226:214100.123
  '(?<=^ {0,8}\\d{1,10}:)(?<y>\\d{4})(?<mo>\\d{2})(?<d>\\d{2}):(?<h>\\d{2})(?<mi>\\d{2})(?<s>\\d{2})\\.(?<frac>\\d{3})(?= )',
  // PowerShell: Start time: 20261226214100
  '(?<=^[\\w ]{0,20}[Tt]ime: )(?<y>\\d{4})(?<mo>\\d{2})(?<d>\\d{2})(?<h>\\d{2})(?<mi>\\d{2})(?<s>\\d{2})(?=\\s*$)',
].map(p => new RegExp(p, 'g'));

/** Seconds or milliseconds since 1970 in a JSON field with a name that says it is a time. */
const EPOCH = /"(?:@?timestamp|ts|time|date|epoch)"\s*:\s*"?(\d{10}(?:\.\d{1,9})?|\d{13})(?![\d.])/gi;
/** Seconds since 1970 where Squid and the Linux audit log write them. */
const EPOCH_FIRST = /^(?:(?:node=\S+ )?type=\S+ msg=audit\((\d{10}\.\d{3})(?=:\d+\))|(\d{10}\.\d{3})(?= +\d+ \S+ [A-Z_]+\/\d{3} ))/g;

/** The dates in a line, first to last. */
export function findDates(line: string, reading: DateReading = {}): LogDate[] {
  if (!/\d/.test(line)) { return []; }
  const found: { date: LogDate; rank: number }[] = [];
  PATTERNS.forEach((pattern, rank) => {
    for (const m of line.matchAll(pattern)) {
      const date = read(m, reading);
      if (date) { found.push({ date, rank }); }
    }
  });
  for (const m of [...line.matchAll(EPOCH), ...line.matchAll(EPOCH_FIRST)]) {
    const digits = m[1] ?? m[2], start = m.index + m[0].length - digits.length;
    found.push({ date: { start, end: start + digits.length, ...fromEpoch(digits) }, rank: PATTERNS.length });
  }
  // Where two overlap, the one from the earlier pattern stays.
  const kept: typeof found = [];
  for (const next of found.sort((a, b) => a.date.start - b.date.start)) {
    const last = kept[kept.length - 1];
    if (!last || !overlaps(last.date, next.date)) { kept.push(next); } else if (next.rank < last.rank) { kept[kept.length - 1] = next; }
  }
  return kept.map(k => k.date);
}

function read(m: RegExpMatchArray, reading: DateReading): LogDate | undefined {
  const g = m.groups!;
  let day = Number(g.d), month = g.mon ? MONTHS.indexOf(g.mon.slice(0, 3).toLowerCase()) + 1 : Number(g.mo);
  let doubt: Doubt | undefined;
  if (g.a) {
    const a = Number(g.a), b = Number(g.b);
    const dayFirst = a > 12 ? true : b > 12 ? false : reading.order ? reading.order === 'dayFirst' : undefined;
    if (dayFirst === undefined && a !== b) { doubt = 'order'; }
    [day, month] = dayFirst === false ? [b, a] : [a, b];
  }
  let hour = Number(g.h);
  if (g.half) {
    if (hour < 1 || hour > 12) { return undefined; }
    hour = (hour % 12) + (g.half === 'PM' ? 12 : 0);
  }
  const zone = g.zone ?? g.abbr;
  const offset = zone ? readOffset(zone) : undefined;
  if (g.abbr && offset === undefined) { doubt = 'zone'; }

  const letter = g.mo && !g.y ? 1 : 0;
  const date: LogDate = {
    start: m.index! + letter, end: m.index! + m[0].length,
    year: Number(g.y), month, day, hour, minute: Number(g.mi), second: Number(g.s), fraction: g.frac ?? g.comma ?? '', offset, doubt,
  };
  if (!g.y) {
    date.year = reading.lastChange ? latestYear(date, reading.lastChange) : 2000;
    if (!reading.lastChange) { date.doubt = 'year'; }
  }
  return isReal(date) ? date : undefined;
}

/** The latest year that doesn't put the date after the file's last change. A day's grace allows for time zones. */
function latestYear(date: LogDate, lastChange: Date): number {
  const year = lastChange.getFullYear();
  const at = new Date(year, date.month - 1, date.day, date.hour, date.minute, date.second).getTime();
  return at > lastChange.getTime() + 86_400_000 ? year - 1 : year;
}

function readOffset(zone: string): number | undefined {
  if (/^(?:Z|UTC|GMT)$/.test(zone)) { return 0; }
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : undefined;
}

function isReal(d: LogDate): boolean {
  const at = new Date(Date.UTC(d.year, d.month - 1, d.day));
  return d.year >= 1970 && d.hour < 24 && d.minute < 60 && d.second < 60 && Math.abs(d.offset ?? 0) <= 14 * 60
    && at.getUTCMonth() === d.month - 1 && at.getUTCDate() === d.day;
}

function fromEpoch(digits: string): Omit<LogDate, 'start' | 'end'> {
  const milliseconds = /^\d{13}$/.test(digits);
  const at = new Date(Number(milliseconds ? digits.slice(0, 10) : digits.split('.')[0]) * 1000);
  return {
    year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate(),
    hour: at.getUTCHours(), minute: at.getUTCMinutes(), second: at.getUTCSeconds(),
    fraction: milliseconds ? digits.slice(10) : digits.split('.')[1] ?? '', offset: 0,
  };
}

/** Works out whether numeric dates in some lines put the day or the month first. Undefined if nothing settles it. */
export function guessOrder(lines: readonly string[]): DayOrder | undefined {
  let dayFirst = false, monthFirst = false;
  for (const line of lines) {
    for (const m of line.matchAll(/(?<![\w/.:-])(\d{1,2})([/.-])(\d{1,2})\2\d{4},? {1,2}\d{1,2}:\d{2}/g)) {
      if (Number(m[1]) > 12) { dayFirst = true; }
      if (Number(m[3]) > 12) { monthFirst = true; }
    }
  }
  return dayFirst === monthFirst ? undefined : dayFirst ? 'dayFirst' : 'monthFirst';
}
