// Recognises the common kinds of log from their first lines.

export const LOG_TYPES = {
  json: 'JSON lines',
  access: 'Web server access',
  klog: 'Kubernetes (klog)',
  syslog: 'Syslog',
  windows: 'Windows',
  python: 'Python logging',
  log4j: 'Log4j / Logback',
  iso: 'ISO-dated application',
  plain: 'Plain',
} as const;
export type LogType = keyof typeof LOG_TYPES;

/** How many lines are read to recognise a log. */
export const SAMPLE_LINES = 60;
const MAX_CHARS = 500;
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
const ISO = '\\[?\\d{4}[-/]\\d{2}[-/]\\d{2}[T ]\\d{2}:\\d{2}:\\d{2}';
const LEVEL = '(?:TRACE|DEBUG|INFO|WARN|WARNING|ERROR|CRITICAL|FATAL)';

/** Most particular first, since the later ones also match some lines of the earlier ones. */
const SHAPES: [LogType, RegExp][] = [
  ['json', /^\s*\{\s*"[^"]+"\s*:.*(?:\}\s*$|^.{499,})/],
  ['access', /^\S+ \S+ [^[]{1,100} ?\[\d{2}\/\w{3}\/\d{4}:\d{2}:\d{2}:\d{2} [+-]\d{4}\] "/],
  ['klog', /^[IWEF]\d{4} \d{2}:\d{2}:\d{2}\.\d+\s+\d+ [^\s\]]+:\d+\]/],
  ['syslog', new RegExp(`^(?:<\\d{1,3}>)?(?:${MONTH} [ \\d]\\d \\d{2}:\\d{2}:\\d{2} \\S+ \\S+|\\d ${ISO}\\S* \\S+ \\S+)`)],
  ['syslog', new RegExp(`^${ISO}\\S* [\\w.-]+ [\\w./-]+(?:\\[\\d+\\])?: `)],
  ['windows', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}, (?:Info|Warning|Error)\s+\S/],
  ['windows', /^(?:#(?:Software|Version|Date|Fields): |(?:Information|Warning|Error|Critical|Verbose)\t\d{1,2}\/\d{1,2}\/\d{4} )/],
  ['python', new RegExp(`^${ISO},\\d{3} (?:- )?[\\w.]+ (?:- )?${LEVEL}\\b|^${LEVEL}:[\\w.]+:`)],
  ['log4j', new RegExp(`^${ISO}(?:[.,]\\d{3})?\\]? +(?:\\[[^\\]]+\\] +${LEVEL}\\b|${LEVEL} +(?:\\d+ --- )?\\[)`)],
  ['iso', new RegExp(`^${ISO}`)],
];

/** Names a log's type from its first lines, and says how much of them it matches, from 0 to 1. */
export function recognise(lines: readonly string[]): { type: LogType; share: number; lines: number } {
  // Indented lines are the rest of a message, such as a stack trace.
  const heads = lines.slice(0, SAMPLE_LINES).filter(l => /^[^\s]/.test(l)).map(l => l.slice(0, MAX_CHARS));
  let best: LogType = 'plain', most = 0;
  for (const type of new Set(SHAPES.map(([t]) => t))) {
    const shapes = SHAPES.filter(([t]) => t === type).map(([, shape]) => shape);
    const count = heads.filter(l => shapes.some(s => s.test(l))).length;
    if (count > most) { [best, most] = [type, count]; }
  }
  const share = heads.length ? most / heads.length : 0;
  return share >= 0.3 ? { type: best, share, lines: most } : { type: 'plain', share, lines: most };
}

/** Whether a plain text file with no log-like name is clearly a log. */
export function looksLikeLog(lines: readonly string[]): boolean {
  const { type, share, lines: count } = recognise(lines);
  return type !== 'plain' && count >= 3 && share >= 0.6;
}
