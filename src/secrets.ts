// Finds passwords, tokens, keys and the like, so they can be hidden. When unsure, it hides.

import { isIPv6 } from 'node:net';
import { CleanLine } from './ansi';
import { LineCache } from './lineCache';
import { PatternRunner } from './patterns';
import { isHeaderName, isSecretName } from './secretNames';
import { merge, Span } from './spans';

/** Only this much of a line is read. The rest is hidden unread. */
export const MAX_LINE = 10_000;
/** How far a private key's END line may be from its BEGIN line. */
const MAX_KEY_LINES = 400;

export interface SecretOptions { secrets: boolean; emails: boolean; ips: boolean }

export interface Found {
  /** What to hide on each line, as columns of the original text. */
  spans: Span[][];
  /** Lines that together hold one value, such as a private key. */
  blocks: { first: number; last: number }[];
}

/** What one line holds, before the lines around it are taken into account. */
interface LineFacts {
  spans: Span[];
  /** The line ends with a secret's name and an open value, so deeper lines below belong to it. */
  opens: boolean;
  /** The value of a field called "value", which is a secret if a secret's name is close by. */
  value?: Span;
  namesSecret: boolean;
}

const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/;
const KEY_END = /-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/;
const KEY_BODY = /^\s*(?:[A-Za-z0-9+/=]+|[\w-]{1,40}: .*)?\s*$/;

/** Shapes that are secrets whatever is around them. The group `v` is the part to hide. */
const SHAPES = [
  // user:password@ in any link, a long user name alone, and every database link.
  /\b[a-z][a-z0-9+.-]{0,20}:\/\/(?<v>(?:[^\s/@:"'<>`]*:[^\s/"'<>`]*|[^\s/@:"'<>`]{16,})@[^\s"'<>`)]*)/gi,
  /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|mariadb|rediss?|amqps?|sqlserver|mssql|oracle):\/\/(?<v>[^\s"'<>`)]+)/gi,
  /\bhttps:\/\/(?:hooks\.slack\.com\/services|discord(?:app)?\.com\/api\/webhooks)\/(?<v>[^\s"'<>`)]+)/gi,
  // JSON Web Tokens, whole or cut short.
  /(?<![A-Za-z0-9])(?<v>eyJ[\w-]{5,}(?:\.[\w-]*){0,4})/g,
  // Keys with a known shape: AWS, GitHub, Slack, OpenAI style, Stripe, GitLab, Google, SendGrid, npm and others.
  /(?<![A-Za-z0-9])(?<v>A[KS]IA[0-9A-Z]{12,}|(?:gh[opsur]|github_pat|npm|hf|shp(?:at|ca|pa|ss)|(?:sk|rk|pk)_(?:test|live|prod))_\w{10,}|xox[a-z]-[\w-]{8,}|sk-[\w-]{16,})/g,
  /(?<![A-Za-z0-9])(?<v>whsec_[\w+/=]{16,}|gl(?:pat|oas|dt|rtr?|cbt|ptt|ft|imt|agent|soat|ffct)-[\w-]{20,}(?:\.[\w.]+)?|AIza[\w-]{30,}|GOCSPX-[\w-]{16,}|SG\.[\w-]{16,}\.[\w-]{16,}|hv[bsr]\.[\w-]{20,}|dapi[a-f0-9]{32}|\d{5,16}:A[\w-]{34})/g,
  /(?<![A-Za-z0-9])(?<v>[A-Za-z0-9]{14}\.atlasv1\.[\w=-]{20,}|[\w~.]{3}\dQ~[\w~.-]{30,})/g,
  // Bearer tokens. In lower case the next word needs a digit, or "the bearer of" would be hidden.
  /\b(?:Bearer|BEARER)\s+(?<v>[\w.~+/=-]+)/g,
  /\bbearer\s+(?<v>(?=\S*\d)[\w.~+/=-]+)/gi,
  // curl -u user:password, and "password is x".
  /(?<!\S)(?:-u|--user)\s+["']?(?<v>[^\s"':]+:[^\s"']+)/g,
  /\b(?:password|passphrase|passcode|secret|token|(?:api|access) key)\s+(?:is|was)\s+(?<v>\S+)/gi,
  // "password x" at the end of a line, after a tab, or where x has a digit.
  /(?<![\w-])(?:password|passwd|passphrase|passcode|pwd)(?:\t+(?<v>[^\s:=]\S*)|\s+(?<v2>[^\s:=]\S*)\s*$)/gi,
  /(?<![\w-])(?:password|passwd|passphrase|passcode|pwd|secret|token)\s+(?<v>\d\s+\S+|(?=\S*\d)[^\s:=]\S*)/gi,
];
const EMAIL = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
const IPV4 = /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?!\d|\.\d)/g;
const IPV6 = /(?<![\w:.])[0-9A-Fa-f:]*:[0-9A-Fa-f:]+(?:(?:\.\d{1,3}){3})?(?!\w)/g;

/** `name=value`, `name: value`, `"name": value`, `name => value` and `name := value`. */
const FIELD = /(?<![\w.$-])((?:(?:api|access|secret|private|account|auth|license|connection|session|client) )?[\w.$-]+)\\*["'`]?\s*(?::=|=>|[:=])\s*/gi;
const NEXT_FIELD = /(?<![\s,;&|])[\s,;&|]+[\\"'`]*[\w.$-]+[\\"'`]*\s*[:=]/g;
const VALUE_END = /\s|[,;&](?=[\\"'`]*[\w.$-]+[\\"'`]*\s*[:=])/g;
const OPTION = /(?<![\w-])--?([\w-]+)\s+(?!-)("[^"]*"?|'[^']*'?|\S+)/g;
const ELEMENT = /<([\w.:-]+)((?:\s[^<>]*)?)>(<!\[CDATA\[.*?(?:\]\]>|$)|[^<]+)/g;
const NAMED = /\b(?:name|key|variable)["']?\s*[:=]\s*["']?([\w.$/ -]+)/gi;
const RUN = /[A-Za-z0-9+/_=-]{24,}/g;

/** Finds what to hide. Lines are remembered, so reading them again after an edit or a scroll is quick. */
export class SecretFinder {
  private readonly seen = new LineCache<LineFacts>();

  /** `patterns` are the user's own. If one takes too long, every line is hidden whole. */
  constructor(private readonly options: SecretOptions, private readonly patterns: readonly PatternRunner[] = []) {}

  /**
   * What to hide in `lines`. Give it some lines before and after the ones you need: a private key or an open
   * block is only known from its first line.
   */
  find(lines: readonly string[]): Found {
    const clean = lines.map(line => new CleanLine(line.length > MAX_LINE ? line.slice(0, MAX_LINE) : line));
    const texts = clean.map(line => line.text);
    const own = this.patterns.map(p => p.match(texts));
    if (this.patterns.some(p => p.broken)) { return { spans: lines.map(l => merge([{ start: 0, end: l.length }])), blocks: [] }; }
    const facts = texts.map(text => this.facts(text));
    const out: Span[][] = [], blocks: Found['blocks'] = [];
    let keyUntil = -1, blockIndent = -1;
    for (let i = 0; i < lines.length; i++) {
      const { text } = clean[i];
      const spans: Span[] = [];
      const all = { start: text.length - text.trimStart().length, end: text.length };
      if (i <= keyUntil) {
        spans.push(i === keyUntil ? { start: all.start, end: KEY_END.exec(text)?.index ?? all.end } : all);
      }
      if (blockIndent >= 0 && text.trim()) {
        if (all.start > blockIndent) {
          spans.push(all);
          blocks[blocks.length - 1].last = i;
        } else { blockIndent = -1; }
      }
      if (blockIndent < 0 && facts[i].opens) {
        blockIndent = all.start;
        blocks.push({ first: i + 1, last: i });
      }

      const begin = this.options.secrets && i > keyUntil ? KEY_BEGIN.exec(text) : null;
      if (begin) {
        const start = begin.index + begin[0].length;
        const end = KEY_END.exec(text.slice(start));
        spans.push({ start, end: end ? start + end.index : text.length });
        if (!end) {
          keyUntil = lastKeyLine(texts, i);
          blocks.push({ first: i + 1, last: keyUntil });
        }
      }

      const { value } = facts[i];
      if (value && (facts[i].namesSecret || facts[i - 1]?.namesSecret || facts[i + 1]?.namesSecret)) { spans.push(value); }
      const raw = [...spans, ...facts[i].spans, ...own.flatMap(o => o[i])].map(s => clean[i].toRaw(s));
      if (lines[i].length > MAX_LINE) { raw.push({ start: MAX_LINE, end: lines[i].length }); }
      out.push(merge(raw));
    }
    return { spans: out, blocks: blocks.filter(b => b.last >= b.first) };
  }

  private facts(text: string): LineFacts {
    let known = this.seen.get(text);
    if (!known) {
      known = readLine(text, this.options);
      this.seen.set(text, known);
    }
    return known;
  }
}

/** The line with the key's END marker or, if there is none near, the last line that still looks like a key. */
function lastKeyLine(lines: readonly string[], begin: number): number {
  const limit = Math.min(lines.length, begin + MAX_KEY_LINES);
  for (let i = begin + 1; i < limit; i++) {
    if (KEY_END.test(lines[i])) { return i; }
  }
  let last = begin;
  while (last + 1 < limit && KEY_BODY.test(lines[last + 1])) { last++; }
  return last;
}

function readLine(text: string, options: SecretOptions): LineFacts {
  const facts: LineFacts = { spans: [], opens: false, namesSecret: false };
  if (!text.trim()) { return facts; }
  const { spans } = facts;
  const whole = (re: RegExp, keep: (match: string) => boolean = () => true): void => {
    for (const m of text.matchAll(re)) {
      if (keep(m[0])) { spans.push({ start: m.index, end: m.index + m[0].length }); }
    }
  };
  if (options.emails) { whole(EMAIL); }
  if (options.ips) {
    whole(IPV4);
    whole(IPV6, isIPv6);
  }
  if (!options.secrets) { return facts; }
  for (const shape of SHAPES) {
    for (const m of text.matchAll(shape)) {
      const value = m.groups!.v ?? m.groups!.v2;
      const start = m.index + m[0].lastIndexOf(value);
      spans.push({ start, end: start + value.length });
    }
  }
  readFields(text, facts);
  for (const m of text.matchAll(OPTION)) {
    if (isSecretName(m[1])) { spans.push({ start: m.index + m[0].length - m[2].length, end: m.index + m[0].length }); }
  }
  for (const m of text.matchAll(ELEMENT)) {
    const named = /\b(?:key|name)\s*=\s*["']([^"']*)/.exec(m[2]);
    if (isSecretName(m[1]) || (named && isSecretName(named[1]))) {
      spans.push({ start: m.index + m[0].length - m[3].length, end: m.index + m[0].length });
    }
  }
  facts.namesSecret = [...text.matchAll(NAMED)].some(m => isSecretName(m[1]));
  whole(RUN, looksRandom);
  return facts;
}

function readFields(text: string, facts: LineFacts): void {
  FIELD.lastIndex = 0;
  for (let m = FIELD.exec(text); m; m = FIELD.exec(text)) {
    const from = FIELD.lastIndex, name = m[1];
    const isValue = /^val(?:ue)?$/i.test(name);
    if (!isValue && !isSecretName(name)) { continue; }
    if (/tokens$/i.test(name) && /^\d[\d,._]*(?![\w-])/.test(text.slice(from, from + 40))) { continue; }
    const span = valueAt(text, from, m.index, name, /\s$/.test(m[0]));
    if (isValue) { facts.value = span; continue; }
    facts.spans.push(span);
    facts.opens = /^\s*(?:!\S+\s*)?(?:[|>][-+\d]*|[[{])?\s*$/.test(text.slice(from));
    FIELD.lastIndex = Math.max(from, span.end);
  }
}

/** The stretch that a value takes up. `spaced` means there is a space after the `=` or `:`, so the value may hold spaces too. */
function valueAt(text: string, from: number, nameAt: number, name: string, spaced: boolean): Span {
  const quote = /^(\\*)(["'`])/.exec(text.slice(from, from + 20));
  if (quote) {
    const start = from + quote[0].length;
    return { start, end: closingQuote(text, start, quote[2], quote[1].length) };
  }
  // A field inside a quoted string ends with that string. The name's own quote doesn't count.
  const before = text.slice(0, text[nameAt - 1] === '"' && text[nameAt + name.length] === '"' ? nameAt - 1 : nameAt);
  const inside = (before.match(/(?<!\\)"/g)?.length ?? 0) % 2 === 1;
  const limit = inside ? closingQuote(text, from, '"', 0) : text.length;
  if (isHeaderName(name)) { return { start: from, end: limit }; }
  if (/[[{]/.test(text[from] ?? '')) { return { start: from, end: Math.min(limit, closingBracket(text, from)) }; }
  const stop = spaced ? NEXT_FIELD : VALUE_END;
  stop.lastIndex = from;
  return { start: from, end: Math.min(limit, stop.exec(text)?.index ?? text.length) };
}

/** Where a quoted value ends. `escapes` is how many backslashes its opening quote had. */
function closingQuote(text: string, from: number, quote: string, escapes: number): number {
  for (let i = text.indexOf(quote, from); i >= 0; i = text.indexOf(quote, i + 1)) {
    let slashes = 0;
    while (i - slashes > from && text[i - slashes - 1] === '\\') { slashes++; }
    if (escapes ? slashes <= escapes : slashes % 2 === 0) { return i - Math.min(slashes, escapes); }
  }
  return text.length;
}

function closingBracket(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (/[[{]/.test(text[i])) { depth++; }
    if (/[\]}]/.test(text[i]) && --depth === 0) { return i + 1; }
  }
  return text.length;
}

/** Long runs that change between capitals, small letters and digits as often as a key does. Words, paths and GUIDs don't. */
export function looksRandom(run: string): boolean {
  const part = run.split(/[-_=]+/).reduce((a, b) => (b.length > a.length ? b : a), '');
  if (part.length < 16 || /^\d+$/.test(part)) { return false; }
  if (/^[0-9a-f]+$/i.test(part)) { return part.length >= 32 && /\d/.test(part) && /[a-f]/i.test(part); }
  const kind = (c: string): number => (c >= 'a' && c <= 'z' ? 0 : c >= 'A' && c <= 'Z' ? 1 : c >= '0' && c <= '9' ? 2 : 3);
  let changes = 0;
  for (let i = 1; i < part.length; i++) {
    const a = kind(part[i - 1]), b = kind(part[i]);
    if (a !== b && a < 3 && b < 3) { changes++; }
  }
  return changes / (part.length - 1) >= 0.3;
}
