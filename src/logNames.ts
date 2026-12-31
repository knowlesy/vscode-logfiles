// Short names for the logs in a combined tab, and which files are one log that was rotated.

export const MAX_NAME = 14;

const LEVEL_WORDS = new Set(['trace', 'debug', 'info', 'notice', 'warn', 'warning', 'error', 'fatal', 'critical']);
const GENERIC = new Set(['server', 'app', 'error', 'access', 'output', 'log', 'syslog', 'messages', 'stdout', ...LEVEL_WORDS]);
const EXTENSION = /\.(?:log|txt|out|err|json)$/i;
const POD = /^([a-z0-9][a-z0-9.-]*)_[a-z0-9-]+_[\w-]+$/;
/** The hashes that Kubernetes adds: of a Deployment's pod, or of a DaemonSet's. */
const POD_HASH = /(?:-[a-f0-9]{7,10})?-(?=[a-z0-9]{0,4}\d)[a-z0-9]{5}$|-[a-f0-9]{8,10}-[a-z0-9]{5}$/;
const DATE = /[-._]?(?<!\d)(?:19|20)\d\d(?:[-_.]?\d\d){2}(?!\d)/g;
const ONLY_DATE = /^(?:19|20)\d\d[-_.]?\d\d[-_.]?\d\d$/;
const LONG_ID = /[-._]?(?<![a-z0-9])(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|(?=[a-f]*\d)[0-9a-f]{8,})(?![a-z0-9])/gi;

const PACKED = /\.(?:gz|bz2|xz|zip|zst)$/i;
/** Names that logrotate adds a bare number to. */
const LOG_NAME = /(?:\.(?:log|txt|out|err|json)|(?:^|\/)(?:syslog|messages|secure|maillog|cron|kern|auth|debug|daemon))$/i;

/** A number at the end that may be rotation's, or may tell two instances apart, as in web.1 and web.2. */
export function looseNumber(path: string): boolean {
  const name = fileName(path).replace(PACKED, '');
  return /\.\d{1,3}$/.test(name) && !LOG_NAME.test(name.replace(/\.\d{1,3}$/, ''));
}

/** A file name without what rotation adds: .1, .gz or a date. */
function withoutRotation(name: string): string {
  return name.replace(PACKED, '').replace(/(\.(?:log|txt|out|err|json))\.\d{1,3}$/i, '$1').replace(/\.\d{1,3}$/, '')
    .replace(/^(u_ex|u_nc|u_in)\d{6,8}/i, '$1').replace(DATE, '');
}

const folders = (path: string): string[] => path.split('/').slice(0, -1).filter(Boolean);
const fileName = (path: string): string => path.split('/').pop() ?? path;

/** The same for files that are one rotated log: the same folder and the same name, without what rotation adds. */
export function rotationKey(path: string): string {
  const name = fileName(path);
  const stem = withoutRotation(name).replace(EXTENSION, '');
  // A name with nothing left, such as 2026-12-30.log, is a log of its own.
  return stem ? `${folders(path).join('/')}/${stem}` : path;
}

/** The number logrotate gives: higher is older. */
export const rotationNumber = (path: string): number => Number(/\.(\d{1,3})(?:\.gz)?$/.exec(fileName(path))?.[1] ?? 0);

interface Word { text: string; separator: string }

interface Draft { words: Word[]; dropped: Word[]; folders: string[]; hash: string }

/** `numbered` keeps a bare number, for logs that only differ by it. */
function draft(path: string, numbered: boolean): Draft {
  // Characters that can't be seen, or that turn text round, are no part of a name.
  const own = (numbered ? fileName(path).replace(PACKED, '') : withoutRotation(fileName(path))).replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  let name = own.replace(EXTENSION, ''), hash = '';
  // A file that is named by its date alone keeps the date.
  const full = fileName(path).replace(PACKED, '').replace(EXTENSION, '');
  if (ONLY_DATE.test(full)) { return { words: [{ separator: '', text: full }], dropped: [], folders: folders(path), hash: '' }; }
  const pod = POD.exec(name);
  if (pod) {
    const plain = pod[1].replace(POD_HASH, '');
    hash = pod[1].slice(plain.length).split('-').pop() ?? '';
    name = plain;
  }
  name = name.replace(LONG_ID, '');
  const words = [...name.matchAll(/([-_.\s]*)([^-_.\s]+)/gu)].map(m => ({ separator: m[1].replace(/\s+/g, ' '), text: m[2] }));
  return { words, dropped: [], folders: folders(path), hash };
}

const join = (words: readonly Word[]): string => words.map((w, i) => (i ? w.separator : '') + w.text).join('');

/** Cut to a length, without leaving half of a character. */
function cut(text: string, length: number): string {
  let out = '';
  for (const character of text) {
    if (out.length + character.length > length) { break; }
    out += character;
  }
  return out;
}

/** At most 14 characters: whole words from the right that fit, or the start of one long word. */
function fit(words: readonly Word[], room = MAX_NAME): string {
  let from = 0;
  while (from < words.length - 1 && join(words.slice(from)).length > room) { from++; }
  const name = join(words.slice(from));
  return name.length > room ? `${cut(name, room - 1)}~` : name;
}

const short = (folder: string): string => (folder.length > 8 ? cut(folder, 7) + '~' : folder);

/**
 * One name for each log, from the path of its newest file. `fixed` holds the names already given, by the same place in
 * the list: they never change.
 */
export function nameLogs(paths: readonly string[], fixed: readonly (string | undefined)[] = []): string[] {
  // Two logs that would be one without their numbers are told apart by them.
  const keys = paths.map(rotationKey);
  const drafts = paths.map((path, i) => draft(path, looseNumber(path) && keys.indexOf(keys[i]) !== keys.lastIndexOf(keys[i])));
  // Words that all the logs start with say nothing.
  while (drafts.length > 1 && drafts.every(d => d.words.length > 1 && !/^\d+$/.test(d.words[1].text)) && new Set(drafts.map(d => d.words[0].text.toLowerCase())).size === 1) {
    drafts.forEach(d => d.dropped.push(d.words.shift()!));
  }
  const plain = drafts.map(d => fit(d.words));
  const taken = new Set(fixed.filter((n): n is string => n !== undefined));
  const names: string[] = [];
  let numbered = 0;
  paths.forEach((_, i) => {
    const kept = fixed[i];
    if (kept !== undefined) { names[i] = kept; return; }
    const { words, dropped, folders: dirs, hash } = drafts[i];
    let name = plain[i];
    const others = plain.filter((_, j) => j !== i);
    const clashes = (candidate: string): boolean => taken.has(candidate) || others.includes(candidate);
    const word = name.toLowerCase();
    if (name && GENERIC.has(word) && (LEVEL_WORDS.has(word) || clashes(name))) {
      const back = dropped[dropped.length - 1];
      if (back) { name = fit([back, { ...words[0], separator: words[0].separator || '-' }, ...words.slice(1)]); }
      else if (dirs.length) { name = `${folderFor(i)}/${name}`; }
    }
    if (name && (taken.has(name) || plain.some((p, j) => j !== i && p === plain[i] && name === plain[i]))) {
      const withFolder = folderFor(i);
      if (withFolder) { name = `${withFolder}/${fit(words, MAX_NAME - withFolder.length - 1)}`; }
      else if (hash) { name = `${fit(words, MAX_NAME - hash.length - 1)} ${hash}`; }
    }
    if (name.length > MAX_NAME) { name = `${cut(name, MAX_NAME - 1)}~`; }
    if (!name) {
      do { name = `log ${++numbered}`; } while (taken.has(name));
    }
    for (let n = 2, base = name; taken.has(name); n++) { name = `${cut(base, MAX_NAME - 1 - String(n).length)} ${n}`; }
    taken.add(name);
    names[i] = name;
  });
  return names;

  /** The nearest folder that tells this log from the others of the same name. */
  function folderFor(i: number): string {
    const mine = drafts[i].folders;
    const same = drafts.filter((_, j) => j !== i && plain[j] === plain[i]);
    for (let up = 1; up <= mine.length; up++) {
      const folder = mine[mine.length - up];
      if (same.every(o => o.folders[o.folders.length - up] !== folder)) { return short(folder); }
    }
    return '';
  }
}

const WIDE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]|\p{Emoji_Presentation}/u;

/** The columns a text takes in a fixed-width font: two for a wide character, none for one that sits on another. */
export function columns(text: string): number {
  let n = 0;
  for (const character of text) { n += WIDE.test(character) ? 2 : /[\p{Mn}\p{Me}\p{Cf}]/u.test(character) ? 0 : 1; }
  return n;
}

export const padColumns = (text: string, width: number): string => text + ' '.repeat(Math.max(0, width - columns(text)));
