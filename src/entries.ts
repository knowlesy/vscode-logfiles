// Finds where the entries of one log start, and what time each was written at. An entry starts only where that log
// normally writes its time: a date anywhere else, such as in a stack trace, belongs to the entry above.

import { CleanLine } from './ansi';
import { DateReading, DayOrder, findDates, guessOrder, LogDate } from './dates';
import { Span } from './spans';
import { ONE_MEANING, SEVERAL_MEANINGS } from './zones';

/** Only this much of a line is searched for its time. */
const MAX_CHARS = 2000;
/** The share of the dated lines that another way of writing the time needs, to count as well as the commonest. */
const FAIR_SHARE = 0.1;
/** How far after the start of a Configuration Manager entry its time may be. */
const MAX_ENTRY_LINES = 200;
const STEP = 2000;

export interface Entry {
  /** The first line of the entry, counted from 0 in its file. */
  line: number;
  date: LogDate;
  /** Letters after the time that name a zone, whether or not anyone knows them. */
  letters?: string;
  /** Minutes ahead of UTC, if the line says so in a way that can't be misread. */
  offset?: number;
  /** The time as the line writes it. */
  written: string;
  /** Where the time and its letters stand, as columns of the line, if only spaces or a bracket come before them. */
  collapse?: Span;
  /** The day and the month could be either way round, and nothing settles it. */
  orderDoubt: boolean;
}

export interface Found {
  entries: Entry[];
  /** Why the log can't be put in order, in words for the list. */
  leftOut?: 'no date in its times' | 'no times' | 'empty' | 'its times are written in a way that isn\'t read' | 'only a few of its lines have a time';
  /** Many lines carry a date where this log doesn't usually write its time, so they got none of their own. */
  unread?: boolean;
  /** Its dates could be read either way, and the order given to this settled it. */
  orderSet?: DayOrder;
  /** A year was worked out from the file's last change. */
  guessedYear: boolean;
}

/** What was read from one line that has a date. */
interface Dated { line: number; date: LogDate; text: string; signature: string; letters?: string; offset?: number; end: number; written: string }

const CMTRACE_START = /^<!\[LOG\[/;
const CMTRACE_TIME = /\]LOG\]!><time="(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:[+-]\d{1,4})?" date="(\d{1,2})-(\d{1,2})-(\d{4})"/;
const TIME_ONLY = /^\s*(?:[[(]\s*)?(?:(?:TRACE|DEBUG|INFO|WARN|ERROR)\s+)?\d{1,2}:\d{2}:\d{2}/;
const HAS_TIME = /(?<!\d)\d{1,2}:\d{2}:\d{2}(?!\d)/;
/** A banner at the top or the bottom of a log that has no times on its lines. */
const BANNER = /^(?:=== .*started|Build started |\*{3}|[\w ]{0,20}[Tt]ime: ?\d)/;
/** Something near the start of a line, or under a key that sounds like a time, that could be a date nobody reads. */
const DATE_LIKE = /^.{0,60}?(?<![\w.])(?:\d{4}-\d\d-\d\d[ T_-]|20\d{6}T\d{4}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}[ T_-]+\d{1,2}:\d\d|\d{6} +\d{1,2}:\d\d)|"[^"]{0,40}(?:[Tt]ime|[Dd]ate|[Ss]tamp)[^"]{0,40}"\s*:\s*"?\d{4}/;
/** Ways of writing a date that only combining reads. The groups are named as in dates.ts. */
const MORE_DATES: RegExp[] = [
  // 20260714T090000.123Z
  /(?<![\w.])(?<y>20\d\d)(?<mo>\d\d)(?<d>\d\d)T(?<h>\d\d)(?<mi>\d\d)(?<s>\d\d)(?:[.,](?<frac>\d{1,9}))?(?<zone>Z|[+-]\d\d:?\d\d)?(?!\w)/,
  // 2026-07-14 09:00
  /(?<![\d/.:-])(?<y>\d{4})-(?<mo>\d\d)-(?<d>\d\d)[ T](?<h>\d\d):(?<mi>\d\d)(?![\d:])/,
  // MySQL before 5.7: 260714  9:00:00
  /^(?<yy>\d\d)(?<mo>\d\d)(?<d>\d\d) {1,2}(?<h>\d{1,2}):(?<mi>\d\d):(?<s>\d\d)(?![\d:])/,
  // Spark and YARN: 26/07/14 09:00:00
  /^(?<yy>\d\d)\/(?<mo>\d\d)\/(?<d>\d\d) (?<h>\d\d):(?<mi>\d\d):(?<s>\d\d)(?![\d:])/,
];
/** journald's JSON: microseconds since 1970. */
const JOURNALD = /"__REALTIME_TIMESTAMP"\s*:\s*"?(\d{16})(?!\d)/;
/** Words that can follow a time and are not a zone. */
const NOT_ZONES = new Set([
  'AT', 'ALERT', 'AUDIT', 'EVENT', 'GET', 'PUT', 'POST', 'START', 'INIT', 'TEST', 'LOG', 'NOTICE', 'DEBUG', 'FAULT', 'PATCH', 'HEAD', 'DELETE',
  'TRACE', 'TRC', 'DBG', 'VRB', 'INFO', 'INF', 'WARN', 'WRN', 'ERROR', 'ERR', 'FATAL', 'FTL', 'PNC', 'CRIT', 'PANIC', 'EMERG', 'FINE', 'ERRO', 'FATA',
]);

/** The keys that JSON logs write their time under. Serilog has "@t", and MongoDB "t":{"$date": */
const JSON_KEY = /"(time|ts|timestamp|@timestamp|@t|\$date|t|eventtime|asctime|requestreceivedtimestamp|timegenerated|receivetimestamp|__realtime_timestamp)"\s*:\s*"?$/i;

/** Where in a line a date stands, so that other lines of the same log can be held against it. */
export function signature(text: string, date: Span): string {
  const before = text.slice(0, date.start);
  if (text.startsWith('{')) { return `json:${JSON_KEY.exec(before)?.[1].toLowerCase() ?? 'elsewhere'}`; }
  const keyed = /(?:^|[\s,{])(time|ts|timestamp)\s*=\s*"?$/i.exec(before);
  if (keyed) { return `key:${keyed[1].toLowerCase()}`; }
  const shape = text.slice(date.start, date.end)
    // Morning or afternoon, and the letters of summer or winter time, don't make it another way of writing.
    .replace(/(\d:\d\d)[.,]\d+/, '$1').replace(/ ?[AP]M\b/, '').replace(/ [A-Z]{2,5}(?= \d{4}$)/, '').replace(/ ?(?:Z|UTC|GMT|[+-]\d\d:?\d\d)$/, '')
    .replace(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,? +/g, '').replace(/[A-Z][a-z]{2,}/g, 'M').replace(/\d+/g, '0').replace(/ +/g, ' ');
  // An access log's user can be missing or hold spaces, so only the bracket counts.
  if (shape === '0/M/0:0:0:0' && before.endsWith('[')) { return 'access'; }
  if (/^\s*\d+:$/.test(before)) { return 'zabbix'; }
  // The words inside a pair of brackets, such as a thread's name, can be any number.
  const words = before.replace(/\[[^[\]]*\]|\([^()]*\)/g, '[]').split(/\s+/).filter(Boolean).length;
  const last = before.trimEnd().slice(-1);
  return `${/^\s/.test(text) ? 'indented ' : ''}${words} ${/[[("<=:]/.test(last) ? last : ''} ${shape}`;
}

/** The zone that stands after a time and that dates.ts doesn't read: letters, Postgres' +01, or GMT+01:00. */
function after(text: string, date: LogDate): { letters?: string; offset?: number; end: number } {
  const rest = text.slice(date.end, date.end + 12);
  // dates.ts stops at GMT or UTC, and what follows says how far from it.
  const from = /(?:GMT|UTC)$/.test(text.slice(date.start, date.end)) && /^([+-])(\d{1,2})(?::?([0-5]\d))?(?![\w:])/.exec(rest);
  if (from) { return { offset: (from[1] === '-' ? -1 : 1) * (Number(from[2]) * 60 + Number(from[3] ?? 0)), end: date.end + from[0].length }; }
  const hours = /^ ?([+-])(0\d|1[0-4])(?=[ \])]|$)/.exec(rest);
  if (hours && date.offset === undefined) { return { offset: (hours[1] === '-' ? -60 : 60) * Number(hours[2]), end: date.end + hours[0].length }; }
  const word = /^ ([A-Z]{2,5})(?![\w:=/.-])/.exec(rest);
  if (word && date.offset === undefined) { return { letters: word[1], end: date.end + word[0].length }; }
  return { end: date.end };
}

/** Letters inside a date that dates.ts matched but couldn't read, as in "Sat Dec 26 21:41:00 BST 2026". */
const inside = (text: string): string | undefined => /\d:\d\d(?:[.,]\d+)? ([A-Z]{2,5}) \d{4}$/.exec(text)?.[1];

/** A date written in one of the ways that dates.ts leaves alone. */
function moreDates(text: string): LogDate[] {
  const micro = JOURNALD.exec(text);
  if (micro) {
    const at = new Date(Number(micro[1].slice(0, 13))), start = micro.index + micro[0].length - micro[1].length;
    return [{
      start, end: start + micro[1].length, offset: 0, fraction: micro[1].slice(10),
      year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate(), hour: at.getUTCHours(), minute: at.getUTCMinutes(), second: at.getUTCSeconds(),
    }];
  }
  for (const pattern of MORE_DATES) {
    const m = pattern.exec(text);
    const g = m?.groups;
    if (!m || !g) { continue; }
    const [year, month, day, hour, minute, second] = [g.y ?? `20${g.yy}`, g.mo, g.d, g.h, g.mi, g.s ?? '0'].map(Number);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) { continue; }
    const sign = g.zone && g.zone !== 'Z' ? (g.zone[0] === '-' ? -1 : 1) : 0;
    const offset = !g.zone ? undefined : sign * (Number(g.zone.slice(1, 3) || 0) * 60 + Number(g.zone.slice(-2).replace('Z', '0')));
    return [{ start: m.index, end: m.index + m[0].length, year, month, day, hour, minute, second, fraction: g.frac ?? '', offset }];
  }
  return [];
}

function readDated(line: number, text: string, reading: DateReading): Dated | undefined {
  let dates = findDates(text, reading);
  // In JSON the message may hold a date that dates.ts reads, while the key holds one that it doesn't.
  if (!dates.length || text.startsWith('{')) { dates = [...dates, ...moreDates(text)].sort((a, b) => a.start - b.start); }
  if (!dates.length) { return undefined; }
  let date = dates[0];
  // JSON is read by the key, so a date in the message doesn't count.
  if (text.startsWith('{')) { date = dates.find(d => signature(text, d) !== 'json:elsewhere') ?? date; }
  const written = text.slice(date.start, date.end);
  const found: Dated = { line, date, text, signature: signature(text, date), end: date.end, written };
  const name = inside(written);
  if (name && date.offset === undefined) { return { ...found, letters: name }; }
  if (name) { return found; }
  const more = after(text, date);
  return { ...found, ...more, written: text.slice(date.start, more.end) };
}

/** The signatures that count: the commonest, and others that a fair share of the dated lines have where a time could be. */
function learn(dated: readonly Dated[]): Set<string> {
  const counts = new Map<string, number>();
  for (const d of dated) { counts.set(d.signature, (counts.get(d.signature) ?? 0) + 1); }
  counts.delete('json:elsewhere');
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  return new Set(sorted.filter(([name, count], i) => i === 0 || (count >= Math.max(3, dated.length * FAIR_SHARE) && /^(?:json:|key:|access|zabbix|[01] )/.test(name))).map(([name]) => name));
}

/** Which of the letters seen are a zone: the known ones, and unknown ones that almost every time carries. */
function zoneLetters(dated: readonly Dated[]): Set<string> {
  const known = new Set<string>(), unknown = new Map<string, number>();
  for (const { letters } of dated) {
    if (!letters) { continue; }
    if (Object.hasOwn(ONE_MEANING, letters) || Object.hasOwn(SEVERAL_MEANINGS, letters)) { known.add(letters); }
    else if (!NOT_ZONES.has(letters)) { unknown.set(letters, (unknown.get(letters) ?? 0) + 1); }
  }
  // Summer and winter time give two sets of letters at most.
  const common = [...unknown].sort((a, b) => b[1] - a[1]).slice(0, 2);
  if (common.reduce((sum, [, n]) => sum + n, 0) >= dated.length * 0.8) { common.forEach(([letters]) => known.add(letters)); }
  return known;
}

/** The columns to squeeze away: the time, when nothing but spaces or a bracket stands before it. */
function collapsed(text: string, start: number, end: number): Span | undefined {
  const before = text.slice(0, start);
  if (!/^\s*[[(]?\s*$/.test(before)) { return undefined; }
  const bracket = /[[(]\s*$/.exec(before);
  const close = bracket && (bracket[0][0] === '[' ? ']' : ')');
  let from = start, to = end;
  if (bracket && text[end] === close) { [from, to] = [bracket.index, end + 1]; }
  while (text[to] === ' ' || text[to] === '\t') { to++; }
  return { start: from, end: to };
}

/**
 * Reads one log. `reading` holds its own file's last change, and the day order if the user's settings give one.
 * `pause` is called now and then, so that VS Code doesn't freeze. It returns false to give up, and then this returns undefined.
 */
export async function findEntries(
  lines: readonly string[], lastChange: Date | undefined, order: DayOrder | undefined, pause: () => Promise<boolean> = () => Promise.resolve(true),
): Promise<Found | undefined> {
  if (!lines.some(l => l.trim())) { return { entries: [], leftOut: 'empty', guessedYear: false }; }
  if (lines.slice(0, 50).some(l => CMTRACE_START.test(l))) { return cmtrace(lines); }
  // Every line has its say before any is read, so that one file is never read both ways.
  const reading: DateReading = { order: order ?? guessOrder(lines), lastChange };
  const dated: Dated[] = [];
  /** Lines that start with a time without a date, and lines with a clock time anywhere and no date. */
  let timeFirst = 0, clockOnly = 0, filled = 0, dateLike = 0, timed = false;
  for (let i = 0; i < lines.length; i++) {
    if (i % STEP === STEP - 1 && !await pause()) { return undefined; }
    const head = lines[i].slice(0, MAX_CHARS);
    const clean = new CleanLine(head).text;
    if (clean.trim()) { filled++; }
    const found = readDated(i, clean, reading);
    const clock = HAS_TIME.test(clean);
    timed ||= clock;
    // A date in doubt for any reason but the order of day and month can't be used.
    if (found && found.date.doubt !== 'year') { dated.push(found); continue; }
    if (TIME_ONLY.test(clean)) { timeFirst++; }
    if (clock) { clockOnly++; }
    if (!found && DATE_LIKE.test(clean)) { dateLike++; }
  }
  const wanted = learn(dated);
  const chosen = dated.filter(d => wanted.has(d.signature));
  const without = (leftOut: Found['leftOut']): Found => ({ entries: [], leftOut, guessedYear: false });
  // A transcript or a build log: a time in its banner, and hardly any line with one after that.
  if (chosen.length && chosen.length <= 4 && filled > 20 && clockOnly <= filled / 2 && dated.some(d => BANNER.test(d.text))) { return without('only a few of its lines have a time'); }
  // Times without a date, at the start of the lines or nearly everywhere: placing them at a header's date would be wrong.
  if (!chosen.length || timeFirst > chosen.length || (clockOnly > 4 * chosen.length && clockOnly > filled / 2)) {
    return without(dateLike > filled / 4 ? 'its times are written in a way that isn\'t read' : timed ? 'no date in its times' : 'no times');
  }
  const unfit = dated.filter(d => !wanted.has(d.signature) && !/^\s/.test(d.text) && !d.text.startsWith('{')).length;
  const zones = zoneLetters(chosen);
  // Read without the file's last change, a stamp that has no year says so. One of each way of writing is enough.
  const yearless = new Set([...new Map(chosen.map(d => [d.signature, d])).values()]
    .filter(d => findDates(d.text, { order: reading.order }).some(date => date.start === d.date.start && date.doubt === 'year'))
    .map(d => d.signature));
  const entries = chosen.map(d => {
    const isZone = d.letters !== undefined && zones.has(d.letters);
    const insideDate = d.letters !== undefined && d.end === d.date.end;
    // Letters that nobody knows stay in the line: they may not be a zone at all.
    const known = isZone && (Object.hasOwn(ONE_MEANING, d.letters!) || Object.hasOwn(SEVERAL_MEANINGS, d.letters!));
    const end = d.letters !== undefined && !known ? d.date.end : d.end;
    const clean = new CleanLine(lines[d.line].slice(0, MAX_CHARS));
    const collapse = collapsed(clean.text, d.date.start, insideDate ? d.date.end : end);
    // A log written ahead of this computer can be in January while its file's last change is still in December here.
    const next = yearless.has(d.signature) && lastChange !== undefined
      && new Date(d.date.year + 1, d.date.month - 1, d.date.day, d.date.hour, d.date.minute, d.date.second).getTime() <= lastChange.getTime() + 86_400_000;
    return {
      line: d.line, date: next ? { ...d.date, year: d.date.year + 1 } : d.date,
      letters: isZone ? d.letters : undefined,
      // What stands after GMT or UTC counts for more than those letters.
      offset: d.offset ?? d.date.offset ?? (isZone ? ONE_MEANING[d.letters!] : undefined),
      written: clean.text.slice(d.date.start, end),
      collapse: collapse && clean.toRaw(collapse),
      orderDoubt: d.date.doubt === 'order',
    } satisfies Entry;
  });
  const either = order !== undefined && !guessOrder(lines) && entries.some(e => /^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}/.test(e.written));
  return { entries, guessedYear: yearless.size > 0, unread: unfit >= Math.max(3, entries.length * 0.05), orderSet: either ? order : undefined };
}

/** Configuration Manager and Intune write the time and the date at the end of an entry, which can be many lines down. */
function cmtrace(lines: readonly string[]): Found {
  const entries: Entry[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!CMTRACE_START.test(lines[i])) { continue; }
    for (let j = i; j < lines.length && j <= i + MAX_ENTRY_LINES && (j === i || !CMTRACE_START.test(lines[j])); j++) {
      const m = CMTRACE_TIME.exec(lines[j]);
      if (!m) { continue; }
      const [hour, minute, second] = [m[1], m[2], m[3]].map(Number), [month, day, year] = [m[5], m[6], m[7]].map(Number);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && hour < 24 && minute < 60 && second < 60) {
        const date: LogDate = { start: 0, end: 0, year, month, day, hour, minute, second, fraction: m[4] ?? '' };
        entries.push({ line: i, date, written: m[0].slice(m[0].indexOf('time=')), orderDoubt: false });
      }
      break;
    }
  }
  return entries.length ? { entries, guessedYear: false } : { entries, leftOut: 'no times', guessedYear: false };
}
