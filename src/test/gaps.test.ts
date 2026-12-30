import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { CleanLine } from '../ansi';
import { SecretFinder } from '../secrets';

const finder = (): SecretFinder => new SecretFinder({ secrets: true, emails: true, ips: false });
/** The lines as they would be on screen, with hidden parts as *. */
const covered = (lines: string[]): string[] => finder().find(lines).spans.map((spans, i) => spans.reduce(
  (line, { start, end }) => line.slice(0, start) + '*'.repeat(end - start) + line.slice(end), lines[i]));
const shows = (lines: string[], value: string): boolean => covered(lines).join('\n').includes(value);
const hides = (lines: string[], ...values: string[]): void => {
  for (const value of values) { assert.ok(!shows(lines, value), `${value} is readable in ${JSON.stringify(covered(lines))}`); }
};
const keeps = (lines: string[], ...values: string[]): void => {
  for (const value of values) { assert.ok(shows(lines, value), `${value} is covered in ${JSON.stringify(covered(lines))}`); }
};

test('triple quotes, doubled quotes and quoted values over several lines', () => {
  hides(['password = """madeupTRIPLE1"""'], 'madeupTRIPLE1');
  hides(["password: 'it''s-madeupQUOTE1'"], 'it', 'madeupQUOTE1');
  hides(['password: "madeupFIRST1', '  madeupSECOND1"'], 'madeupFIRST1', 'madeupSECOND1');
  hides(['password = """', 'madeupTRIPLE2', '"""', 'level: info'], 'madeupTRIPLE2');
  keeps(['password = """', 'madeupTRIPLE2', '"""', 'level: info'], 'level: info');
  hides(["export TOKEN='madeupA1", "madeupB1' next"], 'madeupA1', 'madeupB1');
  keeps(["export TOKEN='madeupA1", "madeupB1' next"], 'next');
  keeps(['password=""', 'level: info "x"'], 'level: info "x"');
  keeps(['{"password":"","user":"jo"}'], 'jo');
  hides(['{"password":"madeupJ1","user":"jo"}'], 'madeupJ1');
});

test('a quote that never closes, or in a log line, hides no later lines', () => {
  keeps(['password="madeupCUT1', 'one', 'two'], 'one', 'two');
  keeps(['2026-03-04 ERROR password="madeupCUT1', 'it said "no"'], 'it said "no"');
  keeps(['password="madeupCUT1', ...Array<string>(400).fill('one'), 'end"'], 'one');
});

test('an element over several lines', () => {
  const lines = ['<password>', '  madeupXML1', '</password>', '<level>info</level>'];
  hides(lines, 'madeupXML1');
  keeps(lines, '</password>', 'info');
  hides(['  <add key="ApiKey">', '    madeupXML2', '  </add>'], 'madeupXML2');
  keeps(['Usage: login <password>', 'then wait'], 'then wait');
  keeps(['<password>', 'never closed'], 'never closed');
});

test('a comment between a name and its value', () => {
  hides(['- name: DB_PASSWORD', '  # prod', '  value: madeupKUBE1'], 'madeupKUBE1');
  hides(['  value: madeupKUBE2', '  # prod', '  name: DB_PASSWORD'], 'madeupKUBE2');
  keeps(['- name: DB_PASSWORD', '# next', '- value: plain1'], 'plain1');
  keeps(['- value: plain2', '# next', '- name: DB_PASSWORD'], 'plain2');
});

test('percent-encoded = and @, a table row and zero-width characters', () => {
  hides(['GET /x?password%3DmadeupENC1%26page%3D2'], 'madeupENC1');
  keeps(['GET /x?password%3DmadeupENC1%26page%3D2'], 'page%3D2');
  hides(['user jo%40example.com signed in'], 'jo%40example.com');
  hides(['| password | madeupROW1 |'], 'madeupROW1');
  hides(['| **API key** | `madeupROW2` |'], 'madeupROW2');
  keeps(['| Name | Role |', '| --- | --- |', '| jo | admin |'], 'Role', 'admin');
  keeps(['| Token type | Bearer |'], 'Token type');
  for (const gap of ['\u200b', '\u00ad', '\u200d', '\u2060']) { hides([`pass${gap}word=madeupZW1`], 'madeupZW1'); }
});

test('terminal codes between a name and its value', () => {
  for (const code of ['\x1b(B', '\x1b[0m', '\x1b]8;;http://example.com\x07', '\x1b]8;;http://example.com\x1b\\', '\x1b=', '\x1bPq\x1b\\']) {
    hides([`password${code}=madeupESC1`], 'madeupESC1');
  }
  hides(['\x1b]8;;https://jo:madeupLINK1@example.com\x07link\x1b]8;;\x07'], 'madeupLINK1');
  hides(['\x1b]0;password=madeupTITLE1\x07ready'], 'madeupTITLE1');
  hides(['\x1b]8;; password=madeupOPEN1'], 'madeupOPEN1');
  assert.equal(new CleanLine('a\x1b(Bb\x1b]8;;u\x07c').text, 'abc');
});

test('CSV-escaped JSON is read as before', () => {
  keeps(['""user"":""jo""'], 'jo');
});

test('a list or block is covered however far down it starts', () => {
  const check = (head: string[], item: (n: number) => string, total = 6000): void => {
    const lines = [...head, ...Array.from({ length: total }, (_, n) => item(n)), 'level: info'];
    const secret = finder(), from = total - 500;
    const open = secret.blockBefore(line => lines[line], lines.length, from);
    assert.ok(open, `no block found for ${head.join(' / ')}`);
    const found = secret.find(lines.slice(from), open);
    assert.ok(found.spans.slice(0, -1).every((s, i) => !lines[from + i].trim() || s.length > 0), `readable under ${head.join(' / ')}`);
    assert.equal(found.spans.at(-1)!.length, 0);
    assert.deepEqual(found.blocks[0], { first: 0, last: found.spans.length - 2 });
  };
  check(['tokens:'], n => `  - madeupvalue${n}`);
  check(['tokens:'], n => `- madeupvalue${n}`);
  check(['  tokens:'], n => (n % 7 ? `  - name: madeup${n}` : `    other: madeup${n}`));
  check(['password: |'], n => (n % 9 ? `  madeupvalue${n}` : ''));
  check(['"tokens": [', '  {'], n => `    "k${n}": "v",`);
  check(['secrets:', '  inner:'], n => (n === 5990 ? '  other: x' : `    madeupvalue${n}`));
  check(['tokens:', '  - a', '# old'], n => `  - madeupvalue${n}`);
});

test('nothing is open in a plain log, and it takes one look', () => {
  const lines = ['password:', ...Array.from({ length: 1000 }, (_, n) => `INFO line ${n}`)];
  let looks = 0;
  assert.equal(finder().blockBefore(line => { looks++; return lines[line]; }, lines.length, 900), undefined);
  assert.ok(looks < 10, `${looks} looks`);
});

test('long hostile lines stay quick', () => {
  const lines = ['a%40'.repeat(2500), '%40'.repeat(3300), '|password'.repeat(1100), '<a'.repeat(5000), '<a ' + ' '.repeat(9000),
    '"'.repeat(10000), "password='" + "''".repeat(4900), 'password ' + '\x1b]'.repeat(5000), 'export '.repeat(1400), 'password%3D'.repeat(900),
    '- '.repeat(5000), '<password' + ' a'.repeat(4900) + '>'];
  for (const line of lines) {
    const start = performance.now();
    finder().find([line]);
    assert.ok(performance.now() - start < 100, `${(performance.now() - start).toFixed(0)} ms for ${line.slice(0, 20)}`);
  }
});
