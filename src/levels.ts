// How serious a line is.

import { Span } from './spans';

export const LEVELS = ['trace', 'debug', 'info', 'warning', 'error', 'fatal'] as const;
export type Level = (typeof LEVELS)[number];
export interface FoundLevel extends Span { level: Level }

const WORDS: Record<string, Level> = {
  trace: 'trace', verbose: 'trace', finest: 'trace', finer: 'trace', debug: 'debug', fine: 'debug',
  info: 'info', information: 'info', notice: 'info', warn: 'warning', warning: 'warning',
  error: 'error', err: 'error', severe: 'error', critical: 'fatal', crit: 'fatal', fatal: 'fatal', alert: 'fatal', emerg: 'fatal', panic: 'fatal',
};
const NAMES = Object.keys(WORDS).join('|');
const CAPITALS = new RegExp(`(?<![\\w-])(?:${NAMES.toUpperCase()})(?![\\w-])`);
/** In small letters a word is only a level where a level is written: [info], level=info, "level":"info" or info: */
const MARKED = new RegExp(
  `(?:\\b(?:level|lvl|severity|loglevel|levelname)["']?\\s*[:=]\\s*["']?|\\[)(${NAMES})(?![\\w-])|(?<![\\w-])(?:${NAMES})(?=:\\s)`, 'i',
);
/** The numbers that pino and bunyan write. */
const NUMBER = /"level"\s*:\s*([1-6])0(?!\d)/;
const KLOG = /^([IWEF])\d{4} \d{2}:/;
const KLOG_LEVELS: Record<string, Level> = { I: 'info', W: 'warning', E: 'error', F: 'fatal' };
/** The status code after the quoted request in a web server's access log. */
const STATUS = /" ([45])\d{2} (?:\d+|-)(?= |$)/;

export function findLevel(line: string): FoundLevel | undefined {
  const klog = KLOG.exec(line);
  if (klog) { return { start: 0, end: 1, level: KLOG_LEVELS[klog[1]] }; }
  const status = STATUS.exec(line);
  if (status) { return { start: status.index + 2, end: status.index + 5, level: status[1] === '5' ? 'error' : 'warning' }; }
  const number = NUMBER.exec(line);
  if (number) {
    const end = number.index + number[0].length;
    return { start: end - 2, end, level: LEVELS[Number(number[1]) - 1] };
  }
  const capitals = CAPITALS.exec(line), marked = MARKED.exec(line);
  const found = capitals && marked ? (capitals.index <= marked.index ? capitals : marked) : capitals ?? marked;
  if (!found) { return undefined; }
  const word = found[1] ?? found[0];
  const end = found.index + found[0].length;
  return { start: end - word.length, end, level: WORDS[word.toLowerCase()] };
}

export const isBad = (level: Level | undefined): boolean => level === 'error' || level === 'fatal';
