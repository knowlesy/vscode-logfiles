// The address of a combined tab, and what is remembered about one.

import { isZone, ZoneChoice } from './zones';

export const SCHEME = 'simplelogviewer-combined';
export const fileName = (number: number): string => `Combined logs${number > 1 ? ` ${number}` : ''}.log`;
const MAX_LOGS = 100;

/** One log as it is remembered. */
export interface Kept {
  files: string[];
  name?: string;
  colour?: number;
  choice?: ZoneChoice;
  hidden?: boolean;
}

/** The tab's own ID is where a server name would be, so that it shows nowhere. The address names no files. */
export const addressParts = (id: string, number = 1): { scheme: string; authority: string; path: string } =>
  ({ scheme: SCHEME, authority: id, path: `/${fileName(number)}` });

/** What was remembered about a tab. Anything that isn't as expected is dropped. */
export function keptLogs(remembered: unknown): Kept[] {
  const list: unknown[] = Array.isArray(remembered) ? remembered : [];
  return list.slice(0, MAX_LOGS).flatMap(raw => {
    const { files, name, colour, choice, hidden } = (raw ?? {}) as Record<string, unknown>;
    if (!Array.isArray(files) || !files.length || !files.every(f => typeof f === 'string' && !f.startsWith(`${SCHEME}:`))) { return []; }
    return [{
      files: files as string[],
      name: typeof name === 'string' ? name.slice(0, 14) : undefined,
      colour: typeof colour === 'number' && colour >= 0 && colour < 8 ? Math.floor(colour) : undefined,
      choice: readChoice(choice),
      hidden: hidden === true,
    }];
  });
}

export function readChoice(value: unknown): ZoneChoice | undefined {
  const { zone, minutes } = (value ?? {}) as { zone?: unknown; minutes?: unknown };
  if (typeof zone === 'string' && isZone(zone)) { return { zone }; }
  return typeof minutes === 'number' && Math.abs(minutes) <= 14 * 60 ? { minutes } : undefined;
}
