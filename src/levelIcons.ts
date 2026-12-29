// The icons in the counts pane. VS Code can only colour its own icons with a theme colour, so a hex colour that the
// user chose gets a small drawing of the same shape.

import * as vscode from 'vscode';
import { Level } from './levels';

const NAMES: Record<Level, string> = { error: 'error', warning: 'warning', info: 'info', fatal: 'flame', debug: 'debug-alt', trace: 'list-tree' };
const DRAWINGS: Record<Level, string> = {
  error: '<circle cx="8" cy="8" r="6"/><path d="M5.7 5.7l4.6 4.6M10.3 5.7l-4.6 4.6"/>',
  warning: '<path d="M8 2.2L14.3 13.5H1.7zM8 6.4v3.6M8 11.3v.6"/>',
  info: '<circle cx="8" cy="8" r="6"/><path d="M8 7.2v3.9M8 4.8v.7"/>',
  fatal: '<path d="M8.2 1.8c.4 2.5 3.8 4 3.8 7.6a4 4 0 0 1-8 .2c0-1.7 1-2.6 1.5-3.7 1 .5 1.4 1.2 1.5 2 1.3-1.5 1.7-3.6 1.2-6.1z"/>',
  debug: '<path d="M5 3.5l7.5 4.5L5 12.5z"/>',
  trace: '<path d="M2.5 3.5h11M5.5 8h8M5.5 12.5h8M2.5 3.5v9h3M2.5 8h3"/>',
};

/** `color` is a hex colour, or the ID of a theme colour. */
export function levelIcon(level: Level, color: string): vscode.ThemeIcon | vscode.Uri {
  if (!color.startsWith('#')) { return new vscode.ThemeIcon(NAMES[level], new vscode.ThemeColor(color)); }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="${color}" stroke-linejoin="round" stroke-linecap="round">${DRAWINGS[level]}</svg>`;
  return vscode.Uri.parse(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`);
}
