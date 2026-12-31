// Time zones: what a written clock time means, in a named zone, at a fixed difference from UTC, or by its letters.

/** What the user chose for a log whose times don't say their zone. */
export type ZoneChoice = { zone: string } | { minutes: number };

const BUCKET = 900_000, DAY = 86_400_000;
const formats = new Map<string, Intl.DateTimeFormat>();
const offsets = new Map<string, Map<number, number>>();

export const computerZone = (): string => new Intl.DateTimeFormat('en-US').resolvedOptions().timeZone || 'UTC';

function format(zone: string): Intl.DateTimeFormat {
  let known = formats.get(zone);
  if (!known) {
    known = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formats.set(zone, known);
  }
  return known;
}

/** Minutes ahead of UTC that a zone is at an instant. Asked once for each quarter of an hour, then remembered. */
export function offsetAt(zone: string, at: number): number {
  const bucket = Math.floor(at / BUCKET);
  let known = offsets.get(zone);
  if (!known) { offsets.set(zone, known = new Map()); }
  let found = known.get(bucket);
  if (found === undefined) {
    const t = bucket * BUCKET;
    const p: Record<string, number> = {};
    for (const part of format(zone).formatToParts(t)) { p[part.type] = Number(part.value); }
    found = Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t) / 60_000);
    known.set(bucket, found);
  }
  return found;
}

/** Every instant at which a zone's clock shows `wall` (a time written as if it were UTC): usually one, two in the repeated hour, none in the skipped one. */
export function instants(zone: string, wall: number): number[] {
  const before = offsetAt(zone, wall - DAY), after = offsetAt(zone, wall + DAY);
  const out: number[] = [];
  for (const offset of before === after ? [before] : [before, after]) {
    const at = wall - offset * 60_000;
    if (offsetAt(zone, at) === offset) { out.push(at); }
  }
  return out.sort((a, b) => a - b);
}

/** A step back of this much in the repeated hour means the clock has gone back. Less is lines written out of order. */
const BACK = 600_000, STEP_BACK_AT_MOST = 2 * 3_600_000;

export interface Reader {
  (wall: number): number;
  /** The first time it read was in the repeated hour, and nothing after said which pass. */
  unsure(): boolean;
}

/**
 * Reads one file's clock times, in the file's order. In the repeated hour it takes the earlier reading until the file's
 * clock goes back, then the later one. A time in the skipped hour is moved forward.
 */
export function zoneReader(zone: string): Reader {
  let previous = -Infinity, second = false, started = false, doubt = false;
  const read = (wall: number): number => {
    const found = instants(zone, wall);
    if (found.length === 2) {
      if (!started) { doubt = true; }
      // One stamp far ahead is not where the clock was.
      if (previous - wall >= BACK && previous - wall <= STEP_BACK_AT_MOST) { second = true; doubt = false; }
    } else {
      second = false;
    }
    started = true;
    previous = wall;
    return found.length ? found[found.length === 2 && second ? 1 : 0] : wall - offsetAt(zone, wall - DAY) * 60_000;
  };
  return Object.assign(read, { unsure: () => doubt });
}

/** Letters with one meaning, and the minutes ahead of UTC they stand for. */
export const ONE_MEANING: Readonly<Record<string, number>> = {
  Z: 0, UTC: 0, GMT: 0, CET: 60, CEST: 120, WET: 0, WEST: 60, EET: 120, EEST: 180,
  EDT: -240, PST: -480, PDT: -420, EST: -300, MST: -420, MDT: -360, CDT: -300, JST: 540, AEST: 600, AEDT: 660,
};
/** Letters with several meanings, and the usual one. */
export const SEVERAL_MEANINGS: Readonly<Record<string, number>> = { BST: 60, IST: 330, CST: -360 };

/** Whether a zone itself writes these letters for this difference from UTC, in the year given. */
export function zoneUsesLetters(zone: string, letters: string, minutes: number, year: number): boolean {
  return ['en-GB', 'en-US', 'en-IN', 'en-AU'].some(locale => {
    const names = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: 'short' });
    return [0, 6].some(month => {
      const at = Date.UTC(year, month, 15);
      return offsetAt(zone, at) === minutes && names.formatToParts(at).some(p => p.type === 'timeZoneName' && p.value === letters);
    });
  });
}

export function isZone(zone: string): boolean {
  try {
    format(zone);
    return true;
  } catch {
    return false;
  }
}

const two = (n: number): string => String(n).padStart(2, '0');

/** +05:30, -06:00 */
export function writeMinutes(minutes: number): string {
  const size = Math.abs(minutes);
  return `${minutes < 0 ? '-' : '+'}${two(Math.floor(size / 60))}:${two(size % 60)}`;
}

/** Reads +05:30, -6, +0100 or 90. Undefined if it isn't a difference from UTC. */
export function readMinutes(text: string): number | undefined {
  const m = /^\s*([+-])?(\d{1,2})(?::?([0-5]\d))?\s*$/.exec(text);
  if (!m) { return undefined; }
  const minutes = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return minutes <= 14 * 60 ? (m[1] === '-' ? -minutes : minutes) : undefined;
}

/** "London", "Paris", "UTC", "UTC+05:30". */
export function zoneName(choice: ZoneChoice): string {
  if ('minutes' in choice) { return `UTC${writeMinutes(choice.minutes)}`; }
  return /^(?:Etc\/)?(?:UTC|GMT)$/.test(choice.zone) ? 'UTC' : choice.zone.split('/').pop()!.replace(/_/g, ' ');
}

/** Spellings that are in use now, where VS Code's own list still has an older one, and UTC. */
const CURRENT = [
  'UTC', 'Asia/Kolkata', 'Europe/Kyiv', 'Asia/Kathmandu', 'Asia/Ho_Chi_Minh', 'Asia/Yangon', 'America/Nuuk', 'Atlantic/Faroe',
  'America/Argentina/Buenos_Aires', 'America/Indiana/Indianapolis', 'Pacific/Chuuk', 'Pacific/Pohnpei', 'Pacific/Kanton',
];

export const allZones = (): string[] => [...new Set([...Intl.supportedValuesOf('timeZone'), ...CURRENT.filter(isZone)])].sort();
