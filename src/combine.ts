// Puts the lines of several logs in time order. A file's own lines never change places: the files are merged by time.

import { CleanLine } from './ansi';
import { formatDate } from './dateFormat';
import { DayOrder } from './dates';
import { Entry } from './entries';
import { merge, replace, Span } from './spans';
import { offsetAt, ONE_MEANING, Reader, SEVERAL_MEANINGS, writeMinutes, ZoneChoice, zoneName, zoneReader, zoneUsesLetters } from './zones';

export const ALL_UNTICKED = 'All logs are unticked. Tick one in Log Counts.';
export const MAX_BYTES = 40_000_000;
export const MAX_LINES = 500_000;
/** An entry this far ahead of the ones after it has a wrong time. */
const STRAY_MS = 5 * 60_000;
/** Entries looked at after one, so that up to five wrong stamps in a row are seen for what they are. */
const STRAY_LOOK = 7;

/** One log: a file, or the files of a rotated log, oldest first. */
export interface Source {
  lines: readonly string[];
  entries: readonly Entry[];
  /** The first line of each file, in `lines`. */
  starts: readonly number[];
  /** Why it can't be put in order, or can't be read. */
  leftOut?: string;
  guessedYear: boolean;
  unread?: boolean;
  /** Its dates could be read either way, and the user's setting said which. */
  orderSet?: DayOrder;
}

export interface Member extends Source {
  name: string;
  /** 0 to 7. */
  colour: number;
  choice?: ZoneChoice;
  hidden: boolean;
}

/** What was done with a log's times. */
export interface Times {
  /** Milliseconds since 1970 for each entry. */
  instants: number[];
  /** The log's zone, or day order, is assumed. Its name gets a ?. */
  doubtful: boolean;
  /** A few words for the row in the list, the doubtful thing first. */
  short: string;
  /** All of it, for the tooltips. */
  words: string;
  warn: boolean;
  /** A zone chosen by the user would change something. */
  changeable: boolean;
  /** Without a choice, this computer's zone would be assumed for some lines. */
  assumes: boolean;
}

export interface Line {
  /** Which log, and which of its lines. */
  log: number;
  line: number;
  /** The entry this line starts, in the log's entries. */
  entry?: number;
}

export interface Build {
  lines: Line[];
  text: string;
  times: Times[];
}

/**
 * Reads each entry's clock time in the zone that applies to it, and says in words what that was. A zone the user chose
 * counts only where the log doesn't settle it: no zone, letters nobody knows, or letters read with a ?.
 */
export function timeLog(source: Source, choice: ZoneChoice | undefined, computer: string): Times {
  const readers = new Map<string, Reader>();
  const inZone = (zone: string, wall: number): number => {
    let reader = readers.get(zone);
    if (!reader) { readers.set(zone, reader = zoneReader(zone)); }
    return reader(wall);
  };
  const uses = new Map<string, boolean>();
  const several = new Map<string, boolean>(), unknown = new Set<string>(), overridden = new Set<string>();
  let exact = 0, chosen = 0, assumed = 0, open = 0, assumes = false, order = false;
  const instants = source.entries.map(({ date, offset, letters, orderDoubt }) => {
    // Digits past the thousandths count too, as a fraction of a millisecond.
    const wall = Date.UTC(date.year, date.month - 1, date.day, date.hour, date.minute, date.second, Number(date.fraction.padEnd(3, '0').slice(0, 3)))
      + Number(`0.${date.fraction.slice(3) || 0}`);
    order ||= orderDoubt;
    if (offset !== undefined) { exact++; return wall - offset * 60_000; }
    let minutes: number | undefined, sure = false;
    if (letters && Object.hasOwn(SEVERAL_MEANINGS, letters)) {
      minutes = SEVERAL_MEANINGS[letters];
      const key = `${letters} ${date.year}`;
      let used = uses.get(key);
      if (used === undefined) { uses.set(key, used = zoneUsesLetters(computer, letters, minutes, date.year)); }
      sure = used;
    }
    if (!sure) {
      open++;
      assumes ||= minutes === undefined;
      if (choice) {
        if (letters) { overridden.add(letters); }
        chosen++;
        return 'minutes' in choice ? wall - choice.minutes * 60_000 : inZone(choice.zone, wall);
      }
    }
    if (minutes !== undefined) {
      several.set(letters!, sure);
      return wall - minutes * 60_000;
    }
    if (letters && !Object.hasOwn(ONE_MEANING, letters)) { unknown.add(letters); } else { assumed++; }
    return inZone(computer, wall);
  });

  const name = zoneName({ zone: computer });
  const unsure = [...readers.values()].some(r => r.unsure());
  // [for the row, for the tooltip, in doubt]
  const said: [string, string, boolean][] = [];
  if (chosen) {
    const where = zoneName(choice!);
    const what = overridden.size ? `${[...overridden].join(' and ')} in its lines, read as ${where}, your choice`
      : exact || several.size ? `lines without a zone read as ${where}, your choice` : `no zone in the log, read as ${where}, your choice`;
    said.push([`${where}, set by you`, what, false]);
  }
  if (assumed) {
    said.push([`${name} assumed`, exact || several.size || unknown.size ? `zone in some lines, ${name} assumed for the rest` : `no zone in the log, ${name} assumed`, true]);
  }
  if (unknown.size) {
    const letters = [...unknown].join(' and ');
    said.push([`${letters}? ${name} assumed`, `${letters} not known, ${name} assumed`, true]);
  }
  for (const [letters, sure] of several) {
    const how = `${letters} read as ${writeMinutes(SEVERAL_MEANINGS[letters])}`;
    said.push([how, how, !sure]);
  }
  if (!said.length) { said.push(['from the log', 'zone in the log', false]); }
  if (unsure) { said.push(['repeated hour?', 'starts in the repeated hour, read as its first pass', true]); }
  if (order) { said.push(['day/month?', 'read as day/month', true]); }
  if (source.orderSet) { said.push(['', `read as ${source.orderSet === 'dayFirst' ? 'day/month' : 'month/day'}, as simpleLogViewer.dateOrder says`, false]); }
  if (source.guessedYear) { said.push(['', 'year from the file\'s date', false]); }
  if (source.unread) { said.push(['times not read', 'some lines have times that aren\'t read', false]); }
  const doubtful = said.some(s => s[2]);
  const short = [...said].sort((a, b) => Number(b[2]) - Number(a[2])).map(s => s[0]).filter(Boolean).slice(0, 2).join(', ');
  return {
    instants, doubtful, short, words: said.map(s => s[1]).join(', '), warn: doubtful || source.unread === true, changeable: open > 0, assumes,
  };
}

/** Why a log is left out, short enough for its row. */
export const shortReason = (why: string): string => ({
  'no date in its times': 'no dates', 'no times': 'no times', empty: 'empty', 'not a text file': 'not text', 'the file is gone': 'file gone',
  'its times are written in a way that isn\'t read': 'times not read', 'only a few of its lines have a time': 'few times',
}[why] ?? why);

/** The times to sort by. One stamp far ahead of the lines after it is placed by the entry before it. */
export function sortKeys(instants: readonly number[]): number[] {
  const keys: number[] = [];
  instants.forEach((at, i) => {
    const next = instants.slice(i + 1, i + 1 + STRAY_LOOK);
    const earlier = next.filter(n => at - n > STRAY_MS).length;
    const stray = next.length > 0 && earlier >= Math.min(2, next.length) && (i === 0 || at - keys[i - 1] > STRAY_MS);
    keys.push(!stray ? at : i ? keys[i - 1] : Math.min(...next));
  });
  return keys;
}

/** Merges the logs that are not hidden. Equal times: the order of the list, then of the lines. */
export function combine(members: readonly Member[], computer: string): Build {
  const times = members.map(m => timeLog(m, m.choice, computer));
  const keys = times.map(t => sortKeys(t.instants));
  const shown = members.map((_, i) => i).filter(i => !members[i].hidden && !members[i].leftOut && members[i].entries.length);
  const next = members.map(() => 0);
  const lines: Line[] = [], text: string[] = [];
  for (;;) {
    let best = -1;
    for (const i of shown) {
      if (next[i] < members[i].entries.length && (best < 0 || keys[i][next[i]] < keys[best][next[best]])) { best = i; }
    }
    if (best < 0) { break; }
    const { entries, lines: own } = members[best];
    const n = next[best]++;
    // Lines before the first time go with the first entry.
    const from = n ? entries[n].line : 0, to = n + 1 < entries.length ? entries[n + 1].line : own.length;
    for (let line = from; line < to; line++) {
      lines.push(line === entries[n].line ? { log: best, line, entry: n } : { log: best, line });
      text.push(own[line]);
    }
  }
  const unticked = !shown.length && members.some(m => m.hidden && !m.leftOut);
  return { lines, text: unticked ? ALL_UNTICKED : text.join('\n'), times };
}

/** A time in the one zone the tab shows: this computer's, or UTC. The fraction is as written. */
export function showTime(at: number, fraction: string, utc: boolean, computer: string, pattern: string): string {
  // Three digits of a second at most in the column, cut and never rounded. The order uses them all.
  const offset = utc ? 0 : offsetAt(computer, at);
  const there = new Date(at + offset * 60_000);
  return formatDate({
    start: 0, end: 0, offset, fraction: fraction.slice(0, 3),
    year: there.getUTCFullYear(), month: there.getUTCMonth() + 1, day: there.getUTCDate(),
    hour: there.getUTCHours(), minute: there.getUTCMinutes(), second: there.getUTCSeconds(),
  }, pattern, 'asWritten');
}

/** Which file of a rotated log a line is in, and its number there, counted from 1. */
export function inFile(starts: readonly number[], line: number): { file: number; line: number } {
  let file = 0;
  while (file + 1 < starts.length && starts[file + 1] <= line) { file++; }
  return { file, line: line - starts[file] + 1 };
}

/**
 * A line as it is copied for others: without its own time where the column has it, without terminal codes, and with
 * what is hidden as ***. `tracked` are stretches of the line, and `moved` says where each of them ended up.
 */
export function copiedLine(
  raw: string, hidden: readonly Span[], ownTime: Span | undefined, tracked: readonly Span[] = [],
): { text: string; moved: (Span | undefined)[] } {
  const marks = merge(hidden.map(h => ({ start: Math.max(0, h.start), end: Math.min(raw.length, h.end) })));
  const cuts = marks.map(m => ({ ...m, put: '***' }));
  // Where the two overlap, hiding wins.
  if (ownTime && !marks.some(m => m.start < ownTime.end && ownTime.start < m.end)) { cuts.push({ ...ownTime, put: '' }); }
  const cut = replace(raw, cuts.sort((a, b) => a.start - b.start));
  const clean = new CleanLine(cut.text);
  const moved = tracked.map(t => {
    const now = cut.move({ start: t.start, end: Math.min(raw.length, t.end) });
    const span = now && { start: clean.fromRaw(now.start), end: clean.fromRaw(now.end) };
    return span && span.end > span.start ? span : undefined;
  });
  return { text: clean.text, moved };
}

/** "London time" */
export const columnZone = (utc: boolean, computer: string): string => (utc ? 'UTC' : `${zoneName({ zone: computer })} time`);
