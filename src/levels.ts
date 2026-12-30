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
/** Short forms and names that are only a level in the places below. */
const SHORT: Record<string, Level> = {
  ...WORDS,
  vrb: 'trace', trc: 'trace', dbg: 'debug', inf: 'info', wrn: 'warning', ftl: 'fatal', pnc: 'fatal', trce: 'trace', dbug: 'debug', fail: 'error',
  silly: 'trace', http: 'info', timing: 'info', log: 'info', note: 'info', system: 'info',
  '.': 'debug', '-': 'debug', '*': 'info', '#': 'warning',
};
const CAPITALS = new RegExp(`(?<![\\w-])(?:${NAMES.toUpperCase()})(?![\\w-])`);
/** In small letters a word is only a level where a level is written: [info], level=info, "level":"info" or info: */
const MARKED = new RegExp(
  `(?:\\b(?:level|lvl|severity|loglevel|levelname)["']?\\s*[:=]\\s*["']?|\\[ {0,8})(${NAMES})(?![\\w-])|(?<![\\w-])(?:${NAMES})(?=:\\s)`, 'i',
);
/** The numbers that pino and bunyan write. */
const NUMBER = /"level"\s*:\s*([1-6])0(?!\d)/;
/** Kubernetes puts its own time in front when it is asked to. */
const KLOG = /^(?:\d{4}-\d{2}-\d{2}T\S{8,20}Z (?:std(?:out|err) [FP] )?)?([IWEF])\d{4} \d{2}:/d;
const LETTERS: Record<string, Level> = { D: 'debug', I: 'info', W: 'warning', E: 'error', F: 'fatal' };
/** The status code after the quoted request in a web server's access log. */
const STATUS = /" ([45])\d{2} (?:\d+|-)(?= |$)/;
/** Status codes in other places: Envoy, Amazon load balancers and Squid. */
const STATUSES = [
  /^\[\d{4}-\d{2}-\d{2}T[^\]]{8,20}\] "[^"]*" (([45])\d{2}) /d, /^\w+ \d{4}-\d{2}-\d{2}T\S+ app\/\S+(?: \S+){5} (([45])\d{2}) /d, /^\d{10}\.\d{3} +\d+ \S+ \w+\/(([45])\d{2}) /d,
];
const TIME = '\\d{2}:\\d{2}:\\d{2}(?:[.,]\\d{1,9})?(?:Z| ?[+-]\\d{2}:?\\d{2})?';
/** Places where one kind of log writes its level. The level is the first group. */
const PLACES = [
  // Serilog, zerolog: 17:06:07 INF
  new RegExp(`${TIME} \\[?(VRB|TRC|DBG|INF|WRN|FTL|PNC)(?![\\w-])`, 'd'),
  // zap: a word between tabs
  new RegExp(`${TIME}\\t(${NAMES})\\t`, 'd'),
  // Telegraf: 17:06:07Z I!
  new RegExp(`${TIME} ([DIWE])! `, 'd'),
  // Apache: [core:error]
  new RegExp(`^\\[[^\\]]{20,40}\\] \\[\\w+:(${NAMES})\\]`, 'd'),
  // .NET: fail: Shop.Orders[5]
  /^(trce|dbug|fail): \S+\[-?\d+\]\s*$/d,
  // Compilers: a.cs(4,2): error CS1002:
  /: (error|warning) [A-Z]{1,8}\d{1,6}: /d,
  // Octopus Deploy: 17:06:07   Fatal    |
  /^\d{2}:\d{2}:\d{2} +(Verbose|Info|Warning|Error|Fatal) +\|/d,
  // Redis: 1:M 04 Mar 2026 17:06:07.123 *
  /^(?:\d+:[XCSM]|\[\d+\]) \d{1,2} \w{3} (?:\d{4} )?\d{2}:\d{2}:\d{2}\.\d{3} ([.*#-]) /d,
  // MongoDB: "s":"I",  "c":
  /"s":"([DIWEF])\d?",\s*"c":/d,
  // PostgreSQL: [123] LOG:
  /^\d{4}-\d{2}-\d{2} [^[]{8,30} \[\d+\] (?:[^:]{0,60} )?(LOG|DEBUG)\d?: /d,
  // MySQL: 17:06:07 0 [Note]
  /^\d{4}-\d{2}-\d{2}[T ]\S+ +\d+ \[(Note|System)\]/d,
];
/** Configuration Manager and Intune: type="3" after the message. */
const CMTRACE = /\]LOG\]!><time="[^>]{0,300} type="([123])"/d;
/** npm numbers its lines, so "3 error" is only a level in its own logs. */
const NPM = /^\d+ (silly|verbose|http|timing|info|notice|warn|error)(?= |$)/d;

/** `type` is the kind of log, for levels that are ordinary words elsewhere. */
export function findLevel(line: string, type?: string): FoundLevel | undefined {
  const klog = KLOG.exec(line);
  if (klog) { return at(klog, LETTERS[klog[1]]); }
  const status = STATUS.exec(line);
  if (status) { return { start: status.index + 2, end: status.index + 5, level: status[1] === '5' ? 'error' : 'warning' }; }
  for (const other of STATUSES) {
    const found = other.exec(line);
    if (found) { return at(found, found[2] === '5' ? 'error' : 'warning'); }
  }
  const number = NUMBER.exec(line);
  if (number) {
    const end = number.index + number[0].length;
    return { start: end - 2, end, level: LEVELS[Number(number[1]) - 1] };
  }
  const cmtrace = CMTRACE.exec(line);
  if (cmtrace) { return at(cmtrace, (['info', 'warning', 'error'] as const)[Number(cmtrace[1]) - 1]); }
  for (const place of type === 'npm' ? [NPM] : PLACES) {
    const found = place.exec(line);
    if (found) { return at(found, LETTERS[found[1]] ?? SHORT[found[1].toLowerCase()]); }
  }
  const capitals = CAPITALS.exec(line), marked = MARKED.exec(line);
  const found = capitals && marked ? (capitals.index <= marked.index ? capitals : marked) : capitals ?? marked;
  if (!found) { return undefined; }
  const word = found[1] ?? found[0];
  const end = found.index + found[0].length;
  return { start: end - word.length, end, level: WORDS[word.toLowerCase()] };
}

/** The first group of a match. */
const at = (match: RegExpExecArray, level: Level): FoundLevel => ({ start: match.indices![1][0], end: match.indices![1][1], level });

export const isLevel = (kind: string): kind is Level => LEVELS.some(l => l === kind);
export const BAD: readonly Level[] = ['error', 'fatal'];
