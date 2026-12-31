// What is hidden in a combined tab. The rule: a line hides there exactly what it hides in its own log read by itself,
// whatever lines of other logs stand around it. All secrets here are made up for the tests.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Line, Source } from '../combine';
import { coverWhatWouldShow, readWindow } from '../combinedSecrets';
import { PatternRunner } from '../patterns';
import { SecretFinder } from '../secrets';
import { Span } from '../spans';

const finder = (patterns: PatternRunner[] = []): SecretFinder => new SecretFinder({ secrets: true, emails: true, ips: false }, patterns);
const source = (lines: string[], starts = [0]): Source => ({ lines, starts, entries: [], guessedYear: false });
const OTHER = source(Array.from({ length: 3000 }, (_, i) => `2026-07-14 09:00:00 INFO request ${i} "handled" </password> -----END PRIVATE KEY-----`));

/** `every`: how many lines of the other log stand between two lines of the first. */
function mix(a: Source, every: number): Line[] {
  const out: Line[] = [];
  let b = 0;
  a.lines.forEach((_, line) => {
    out.push({ log: 0, line });
    for (let n = 0; n < every && b < OTHER.lines.length; n++) { out.push({ log: 1, line: b++ }); }
  });
  return out;
}

const hiddenText = (line: string, spans: readonly Span[]): string => spans.map(s => line.slice(s.start, s.end)).join('|');

/** The text hidden on each line of the first log, through the combined tab and by itself. */
function compare(lines: string[], secret: string[], every: number, patterns: PatternRunner[] = []): void {
  const a = source(lines), combined = mix(a, every);
  const alone = finder(patterns).find(lines);
  const whole = readWindow(finder(patterns), combined, [a, OTHER], { first: 0, last: combined.length - 1 });
  combined.forEach(({ log, line }, at) => {
    if (log === 0) { assert.deepEqual(whole.spans.get(at), alone.spans[line], `line ${line}, ${every} between`); }
    else { assert.deepEqual(whole.spans.get(at), [], `a line of the other log at ${at} is left alone`); }
  });
  for (const value of secret) {
    lines.forEach((text, line) => {
      if (text.includes(value)) {
        const at = combined.findIndex(l => l.log === 0 && l.line === line);
        assert.ok(hiddenText(text, whole.spans.get(at)!).includes(value), `${value} is hidden, ${every} between`);
      }
    });
  }
}

const CASES: [string, string[], string[]][] = [
  ['a) an indented block under a secret name', ['password: |', '  made-up-one', '  made-up-two', 'next: 1'], ['made-up-one', 'made-up-two']],
  ['b) a name and value pair', ['- name: DB_PASSWORD', '  value: made-up-three', 'done'], ['made-up-three']],
  ['c) a quoted value over lines', ['password: "made-up-four', 'made-up-five', 'made-up-six"', 'x'], ['made-up-four', 'made-up-five', 'made-up-six']],
  ['d) an XML element over lines', ['<password>', 'made-up-seven', '</password>'], ['made-up-seven']],
  ['e) a private key with a stamp on every line', [
    '2026-07-14 09:00:00 -----BEGIN PRIVATE KEY-----', '2026-07-14 09:00:00 TUFERVVQTUFERVVQ', '2026-07-14 09:00:00 RkFLRUZBS0U=', '2026-07-14 09:00:00 -----END PRIVATE KEY-----', 'x',
  ], ['TUFERVVQTUFERVVQ', 'RkFLRUZBS0U=']],
];

for (const [name, lines, secret] of CASES) {
  // f) More than 400 lines of another log between two lines: the reading still counts the log's own lines.
  for (const every of [1, 3, 500]) {
    test(`${name}, with ${every} lines of another log between`, () => compare(lines, secret, every));
  }
}

test("a secret hidden by the user's own pattern is hidden in the combined tab", () => {
  compare(['order CUST-12345 paid', 'x'], ['CUST-12345'], 2, [new PatternRunner({ source: 'CUST-\\d+', ignoreCase: false, position: 1 }, 10_000)]);
});

test('g) a block owns its own lines, and not the lines of other logs between them', () => {
  const a = source(['password: |', '  made-up-one', '  made-up-two']), combined = mix(a, 2);
  const { blocks } = readWindow(finder(), combined, [a, OTHER], { first: 0, last: combined.length - 1 });
  assert.deepEqual(blocks.map(b => [...b.lines]), [[3, 6]]);
});

test('any window hides what the whole reading hides, also one that starts inside a block or a key', () => {
  const lines = ['users:', '  password:', ...Array.from({ length: 900 }, (_, i) => `  - made-up-item-${i}`), 'end: 1', 'token: "made-up-start', 'made-up-end"'];
  const a = source(lines), combined = mix(a, 1), alone = finder().find(lines);
  for (const [first, last] of [[1500, 1600], [1700, 1801], [1802, combined.length - 1], [3, 3]]) {
    const found = readWindow(finder(), combined, [a, OTHER], { first, last });
    for (let at = first; at <= last; at++) {
      if (combined[at].log === 0) { assert.deepEqual(found.spans.get(at), alone.spans[combined[at].line], `line ${at}`); }
    }
  }
});

test('a rotated log hides what each file hides by itself, and what runs from one file into the next', () => {
  const older = ['ok', 'password: |'], newer = ['  made-up-one', 'x', '  - name: API_KEY', '    value: made-up-two'];
  const joined = source([...older, ...newer], [0, older.length]), combined = mix(joined, 1);
  const found = readWindow(finder(), combined, [joined, OTHER], { first: 0, last: combined.length - 1 });
  const at = (line: number): string => hiddenText(joined.lines[line], found.spans.get(combined.findIndex(l => l.log === 0 && l.line === line))!);
  assert.equal(at(2), 'made-up-one');
  assert.equal(at(5), 'made-up-two');
});

test('a copy that stays on screen has *** wherever a later reading of it would miss something', async () => {
  const copy = ['api  09:00  password: |', 'api          made-up-one', 'web  09:00  token=made-up-two ok', 'web         *** made-up-tail'];
  const whole = (i: number, from: number): Span[] => [{ start: from, end: copy[i].length }];
  await coverWhatWouldShow(copy, [[[], whole(1, 13), [{ start: 18, end: 29 }], whole(3, 12)]], [finder()]);
  assert.deepEqual(copy, ['api  09:00  password: |', 'api          ***', 'web  09:00  token=made-up-two ok', 'web         ***']);
});
