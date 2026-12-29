// Writes dates in the format and time zone the user chose.

import { LogDate } from './dates';

export type ZoneChoice = 'asWritten' | 'local' | 'utc';

export const PRESETS: Record<string, string> = {
  iso: 'YYYY-MM-DDTHH:mm:ssFZ',
  isoWithSpace: 'YYYY-MM-DD HH:mm:ssF Z',
  dayMonthYear: 'DD MMM YYYY HH:mm:ssF Z',
  monthDayYear: 'MMM DD, YYYY hh:mm:ssF A Z',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TOKEN = /\[([^\]]*)\]|YYYY|MMM|MM|DD|HH|hh|mm|ss|SSS|F|A|Z/g;
export const MAX_FORMAT = 100;

/** Why a format the user typed can't be used, or undefined if it can. */
export function checkFormat(pattern: string): string | undefined {
  if (pattern.length > MAX_FORMAT) { return `Use up to ${MAX_FORMAT} characters.`; }
  return [...pattern.matchAll(TOKEN)].some(([, literal]) => literal === undefined) ? undefined : 'Use at least one part of a date, such as YYYY or HH.';
}

const two = (n: number): string => String(n).padStart(2, '0');

/** Writes a date. One that has no time zone is never shifted, and nothing is added to say it has one. */
export function formatDate(date: LogDate, pattern: string, zone: ZoneChoice): string {
  const d = zone === 'asWritten' || date.offset === undefined ? date : shift(date, zone);
  const values: Record<string, string> = {
    YYYY: String(d.year), MMM: MONTHS[d.month - 1], MM: two(d.month), DD: two(d.day),
    HH: two(d.hour), hh: two(d.hour % 12 || 12), mm: two(d.minute), ss: two(d.second), A: d.hour < 12 ? 'AM' : 'PM',
    SSS: d.fraction.padEnd(3, '0').slice(0, 3),
    F: d.fraction && `.${d.fraction}`,
    Z: d.offset === undefined ? '' : writeOffset(d.offset),
  };
  return pattern.replace(TOKEN, (token, literal?: string) => literal ?? values[token]).trimEnd();
}

/** Milliseconds since 1970. A date with no zone is read as if it were UTC, so compare it only with others like it. */
export function toTime(d: LogDate): number {
  const milliseconds = Number(d.fraction.padEnd(3, '0').slice(0, 3));
  return Date.UTC(d.year, d.month - 1, d.day, d.hour, d.minute - (d.offset ?? 0), d.second, milliseconds);
}

function shift(date: LogDate, zone: 'local' | 'utc'): LogDate {
  const at = new Date(toTime(date));
  const offset = zone === 'utc' ? 0 : -at.getTimezoneOffset();
  const there = new Date(at.getTime() + offset * 60_000);
  return {
    ...date, offset,
    year: there.getUTCFullYear(), month: there.getUTCMonth() + 1, day: there.getUTCDate(),
    hour: there.getUTCHours(), minute: there.getUTCMinutes(), second: there.getUTCSeconds(),
  };
}

function writeOffset(minutes: number): string {
  if (minutes === 0) { return 'Z'; }
  const size = Math.abs(minutes);
  return `${minutes < 0 ? '-' : '+'}${two(Math.floor(size / 60))}:${two(size % 60)}`;
}
