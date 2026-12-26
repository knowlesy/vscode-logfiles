// Finds references to a file and line, such as src/app.ts:12:5, in a line of text.

import { posix, win32 } from 'node:path';
import { Span } from './spans';

export interface PathRef extends Span { path: string; line: number; column?: number }

const PATTERNS = [
  // File "app/main.py", line 12
  /\bFile "(?<path>[^"\n]{1,500})", line (?<line>\d{1,7})/g,
  // C:\app\Program.cs:line 12 and C:\app\main.ts:12:5
  /(?<![\w\\/])(?<path>[A-Za-z]:[\\/][^\s:*?"<>|]{1,500}):(?:line )?(?<line>\d{1,7})(?::(?<column>\d{1,5}))?/g,
  // src/app.ts:12:5, /app/main.go:42, src/app.ts(12,5). It needs a file extension, so that 12:30 isn't one.
  /(?<![\w./\\:@~+-])(?:file:\/\/)?(?<path>[\w./\\@~+-]{1,500}\.[A-Za-z]\w{0,9})(?::(?:line )?(?<line>\d{1,7})(?::(?<column>\d{1,5}))?|\((?<line2>\d{1,7})(?:,(?<column2>\d{1,5}))?\))/g,
];

export function findPaths(text: string): PathRef[] {
  const found: PathRef[] = [];
  for (const pattern of PATTERNS) {
    for (const m of text.matchAll(pattern)) {
      const g = m.groups!;
      const start = m.index, end = start + m[0].length;
      if (found.some(f => start < f.end && f.start < end)) { continue; }
      const column = g.column ?? g.column2;
      found.push({ start, end, path: g.path, line: Number(g.line ?? g.line2), column: column ? Number(column) : undefined });
    }
  }
  return found;
}

/**
 * The full paths a reference could mean. A relative one is looked for in each workspace folder and can't climb out
 * of it. Network paths are refused: only asking Windows whether one exists sends the user's login to that computer.
 */
export function candidates(path: string, folders: readonly string[], windows = process.platform === 'win32'): string[] {
  const { isAbsolute, normalize, join, sep } = windows ? win32 : posix;
  if (/^[\\/]{2}/.test(path) || path.includes('\0')) { return []; }
  if (isAbsolute(path)) { return [normalize(path)]; }
  if (!windows && /^[A-Za-z]:/.test(path)) { return []; }
  return folders.flatMap(folder => {
    const full = join(folder, path);
    return full.startsWith(folder.endsWith(sep) ? folder : folder + sep) ? [full] : [];
  });
}
