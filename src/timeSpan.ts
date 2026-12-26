// The time between the first and last dates of some lines.

import { toTime } from './dateFormat';
import { LogDate } from './dates';

const UNITS: [string, number][] = [['d', 86_400_000], ['h', 3_600_000], ['m', 60_000], ['s', 1000]];

/** Milliseconds between two dates, or undefined if only one of them has a time zone. */
export function timeBetween(a: LogDate, b: LogDate): number | undefined {
  if ((a.offset === undefined) !== (b.offset === undefined)) { return undefined; }
  return Math.abs(toTime(b) - toTime(a));
}

/** Such as "2d 3h", "4m 10s", "1.25s" or "80ms": the two largest units. */
export function describeTime(ms: number): string {
  if (ms < 1000) { return `${ms}ms`; }
  if (ms < 60_000) { return `${ms / 1000}s`; }
  const parts: string[] = [];
  let left = ms;
  for (const [name, size] of UNITS) {
    const count = Math.floor(left / size);
    left -= count * size;
    if (count || parts.length) { parts.push(`${count}${name}`); }
  }
  return parts.slice(0, 2).filter(p => !p.startsWith('0')).join(' ');
}
