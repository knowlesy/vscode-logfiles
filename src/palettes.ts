// Ready-made colours for the levels. The colours themselves are theme colours in package.json, so that they suit
// dark, light and high contrast themes. This only says which one to use, and how the text looks.

import { Level } from './levels';

export const PALETTES = ['standard', 'redGreen', 'blueYellow', 'brightness'] as const;
export type Palette = (typeof PALETTES)[number];

/** How the text of a level looks, apart from its colour. */
export interface LevelStyle { bold?: boolean; italic?: boolean; underline?: 'solid' | 'dotted'; block?: boolean }

const BOLD: LevelStyle = { bold: true };
/** Greys alone are hard to tell apart, so each level has its own look as well. */
const BRIGHTNESS: Record<Level, LevelStyle> = {
  fatal: { bold: true, block: true }, error: { bold: true, underline: 'solid' }, warning: BOLD, info: {}, debug: { italic: true }, trace: { underline: 'dotted' },
};

/** The user's own colour for a level, or the ID of the palette's theme colour. */
export const levelColor = (level: Level, palette: Palette, own: string | undefined): string =>
  own ?? (palette === 'standard' ? `simpleLogViewer.${level}` : `simpleLogViewer.${palette}.${level}`);

export const levelStyle = (level: Level, palette: Palette): LevelStyle =>
  palette === 'brightness' ? BRIGHTNESS[level] : level === 'error' || level === 'fatal' ? BOLD : {};

/** How many colours the names of combined logs have. */
export const LOG_COLOURS = 8;

/** The ID of the theme colour for a log in a combined tab, counted from 0. */
export const logColor = (n: number, palette: Palette): string =>
  `simpleLogViewer.${palette === 'standard' ? '' : `${palette}.`}log${(n % LOG_COLOURS) + 1}`;
