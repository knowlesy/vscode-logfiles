// Reads the settings and checks each one. A bad value is replaced by its default and reported.

import { MAX_FORMAT, PRESETS, ZoneChoice } from './dateFormat';
import { DayOrder } from './dates';
import { CLOSE_CHOICES, CloseChoice } from './closedPane';
import { Kind, KINDS } from './highlight';
import { Level, LEVELS } from './levels';
import { Ticks } from './hiding';
import { Palette, PALETTES } from './palettes';
import { checkPattern, Pattern } from './patterns';

export const TEXT_STYLES = ['normal', 'bold', 'italic', 'underline', 'strikethrough'] as const;
export type TextStyle = (typeof TEXT_STYLES)[number];
export interface HighlightPattern extends Pattern { style: TextStyle; color?: string }

export interface Settings {
  filePatterns: string[];
  highlight: boolean;
  colors: Partial<Record<Kind | 'arrivedLineBackground' | 'arrivedLineBorder', string>>;
  palette: Palette;
  customHighlights: HighlightPattern[];
  standardDates: boolean;
  datePattern: string;
  timeZone: ZoneChoice;
  dateOrder: DayOrder | 'auto';
  guessYear: boolean;
  /** Hidden all the time. */
  alwaysHide: Ticks;
  /** Hidden too while the screen sharing button is on. */
  hideWhenSharing: Ticks;
  /** The secrets button is in the status bar. */
  secretsButton: boolean;
  secretsButtonInAllFiles: boolean;
  hidePatterns: Pattern[];
  countsPane: boolean;
  /** What closing the counts pane means. */
  afterClosing: CloseChoice;
  /** The log options are in the counts pane too. */
  optionsInCountsPane: boolean;
  /** The log items are in the status bar. */
  statusBar: boolean;
  /** The levels that are always marked in the scroll bar. */
  marks: Level[];
  /**
   * What was wrong, worded for the user. It never repeats a setting's text: VS Code turns [text](command:...) in
   * a pop-up into a link that runs the command, and a folder's settings may come from someone else.
   */
  problems: string[];
}

const MAX_PATTERNS = 50;
const SINGLE_WORD_COLORS = ['foreground', 'errorForeground', 'descriptionForeground', 'disabledForeground', 'focusBorder'];

/** A hex colour or the ID of a theme colour. Nothing else, because VS Code puts the text straight into its style sheet. */
export const isColor = (value: unknown): value is string => typeof value === 'string'
  && (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) || /^[A-Za-z]\w*(?:\.[\w-]+)+$/.test(value) || SINGLE_WORD_COLORS.includes(value));

export function readSettings(get: (name: string) => unknown): Settings {
  const problems: string[] = [];
  const list = (name: string): unknown[] => {
    const value = get(name);
    if (!Array.isArray(value)) { return []; }
    if (value.length > MAX_PATTERNS) { problems.push(`${name}: only the first ${MAX_PATTERNS} are used.`); }
    return value.slice(0, MAX_PATTERNS);
  };
  const patterns = (name: string): { pattern: Pattern; entry: Record<string, unknown> }[] => list(name).flatMap((raw, i) => {
    const entry = typeof raw === 'string' ? { pattern: raw } : isObject(raw) ? raw : {};
    const pattern = { source: typeof entry.pattern === 'string' ? entry.pattern : '', ignoreCase: entry.ignoreCase === true, position: i + 1 };
    const wrong = checkPattern(pattern);
    if (wrong) { problems.push(`${name}: pattern ${i + 1} is not used. It ${wrong}.`); }
    return wrong ? [] : [{ pattern, entry }];
  });
  const oneOf = <T extends string>(name: string, allowed: readonly T[]): T => {
    const value = get(name);
    return allowed.find(a => a === value) ?? allowed[0];
  };
  const color = (value: unknown, where: string): string | undefined => {
    if (value === undefined || value === '') { return undefined; }
    if (isColor(value)) { return value; }
    problems.push(`${where} is not a hex colour, such as #ff8800, or a theme colour, such as charts.red.`);
    return undefined;
  };

  const colors: Settings['colors'] = {};
  const chosen = get('colors');
  if (isObject(chosen)) {
    for (const kind of [...KINDS, 'arrivedLineBackground', 'arrivedLineBorder'] as const) {
      const value = color(chosen[kind], `colors.${kind}`);
      if (value) { colors[kind] = value; }
    }
  }
  const ticks = (section: string, defaults: Ticks): Ticks => Object.fromEntries(Object.entries(defaults).map(([name, fallback]) => {
    const value = get(`${section}.${name}`);
    return [name, typeof value === 'boolean' ? value : fallback];
  })) as unknown as Ticks;
  const format = oneOf('dateFormat', ['iso', 'isoWithSpace', 'dayMonthYear', 'monthDayYear', 'custom']);
  const custom = get('customDateFormat');
  const marks = get('scrollBarMarks');
  return {
    filePatterns: list('filePatterns').filter((p): p is string => typeof p === 'string' && p !== '' && p.length <= 200),
    highlight: get('highlight') !== false,
    colors,
    palette: oneOf('palette', PALETTES),
    customHighlights: patterns('customHighlights').map(({ pattern, entry }) => ({
      ...pattern,
      style: TEXT_STYLES.find(s => s === entry.style) ?? 'normal',
      color: color(entry.color, `customHighlights: color of pattern ${pattern.position}`),
    })),
    standardDates: get('standardDates') !== false,
    datePattern: format === 'custom' && typeof custom === 'string' && custom.trim() ? custom.slice(0, MAX_FORMAT) : PRESETS[format] ?? PRESETS.iso,
    timeZone: oneOf('timeZone', ['asWritten', 'local', 'utc']),
    dateOrder: oneOf('dateOrder', ['auto', 'dayFirst', 'monthFirst']),
    guessYear: get('guessYear') === true,
    alwaysHide: ticks('alwaysHide', { secrets: false, emails: false, ipAddresses: false, patterns: false }),
    hideWhenSharing: ticks('hideWhenSharing', { secrets: true, emails: true, ipAddresses: false, patterns: true }),
    secretsButton: get('secretsButton') !== false,
    secretsButtonInAllFiles: get('secretsButtonInAllFiles') !== false,
    hidePatterns: patterns('hidePatterns').map(p => p.pattern),
    countsPane: get('countsPane') !== false,
    afterClosing: oneOf('afterClosing', CLOSE_CHOICES),
    optionsInCountsPane: get('optionsInCountsPane') !== false,
    statusBar: get('statusBar') === 'on',
    marks: LEVELS.filter(level => isObject(marks) && marks[level] === true),
    problems,
  };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
