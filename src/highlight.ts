// Splits a log line into the parts that get a colour.

import { findDates } from './dates';
import { findLevel, Level } from './levels';
import { overlapsAny, Span } from './spans';

/** Everything that has its own colour. */
export const KINDS = [
  'trace', 'debug', 'info', 'warning', 'error', 'fatal', 'date', 'exception', 'stackTrace', 'number', 'string', 'guid', 'url', 'ip',
] as const;
export type Kind = Level | 'date' | 'exception' | 'stackTrace' | 'number' | 'string' | 'guid' | 'url' | 'ip';
export interface Part extends Span { kind: Kind }

const STACK = /^\s+(?:at\s+\S|\.\.\. \d+ (?:more|common frames)|File "[^"]*", line \d+)|^\s*(?:goroutine \d+ \[|Traceback \(most recent call last\))/;
/** Earlier rules win where two overlap. */
const RULES: [Kind, RegExp][] = [
  ['url', /\b(?:https?|wss?|ftp|file):\/\/[^\s"'<>`)\]}]+/g],
  ['guid', /(?<![\w-])[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?![\w-])/gi],
  ['ip', /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?![\w.])|(?<![\w:.])(?=[0-9a-f:]*::|(?:[0-9a-f]{1,4}:){7})[0-9a-f:]*[0-9a-f](?![\w:])/gi],
  ['exception', /(?<![\w.$])(?:[A-Za-z_$][\w$]*\.){0,20}[A-Z][\w$]{0,100}(?:Exception|Error)\b|\bCaused by:/g],
  ['string', /"(?:[^"\\]|\\.){0,2000}"|(?<!\w)'[^']{0,500}'(?!\w)/g],
  ['number', /(?<![\w.#-])-?(?:0x[0-9a-f]+|\d+(?:\.\d+)?)(?:ms|us|ns|s|m|h|%|[KMG]i?B|B)?(?![\w.]*\w)/gi],
];

export const isStackLine = (line: string): boolean => STACK.test(line);

/** The coloured parts of a line, in order and never overlapping. `type` is the kind of log. */
export function findParts(line: string, type?: string): Part[] {
  if (isStackLine(line)) {
    return [{ start: line.length - line.trimStart().length, end: line.trimEnd().length, kind: 'stackTrace' }];
  }
  const parts: Part[] = findDates(line).map(({ start, end }) => ({ start, end, kind: 'date' }));
  const add = (part: Part): void => { if (!overlapsAny(part, parts)) { parts.push(part); } };
  const level = findLevel(line, type);
  if (level) { add({ start: level.start, end: level.end, kind: level.level }); }
  for (const [kind, rule] of RULES) {
    for (const m of line.matchAll(rule)) { add({ start: m.index, end: m.index + m[0].length, kind }); }
  }
  return parts.sort((a, b) => a.start - b.start);
}
