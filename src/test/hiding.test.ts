import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { any, buttonWords, hiding, list, nothingToShare, Ticks } from '../hiding';
import { SecretFinder } from '../secrets';
import { readSettings } from '../settings';
import { Memory, sharedFile, Sharing, stillOn } from '../sharing';

const settings = (values: Record<string, unknown> = {}) => readSettings(name => values[name]);
const none: Ticks = { secrets: false, emails: false, ipAddresses: false, patterns: false };
const KEYS = Object.keys(none) as (keyof Ticks)[];
const ticks = (bits: number): Ticks => Object.fromEntries(KEYS.map((k, i) => [k, (bits & (1 << i)) !== 0])) as unknown as Ticks;
const own = [{ source: 'CUST-\\d+', ignoreCase: false, position: 1 }];

test('by default nothing is always hidden, and the button hides secrets, emails and your patterns', () => {
  const s = settings();
  assert.deepEqual(s.alwaysHide, none);
  assert.deepEqual(s.hideWhenSharing, { secrets: true, emails: true, ipAddresses: false, patterns: true });
  assert.equal(any(hiding(s, false).now), false);
  assert.equal(list(hiding(s, true).now), 'secrets and emails');
  assert.equal(list(hiding(settings({ hidePatterns: [{ pattern: 'CUST-\\d+' }] }), true).now), 'secrets, emails and your patterns');
});

test('every combination of the two sets of ticks', () => {
  for (let a = 0; a < 16; a++) {
    for (let b = 0; b < 16; b++) {
      const s = { alwaysHide: ticks(a), hideWhenSharing: ticks(b), hidePatterns: own };
      assert.deepEqual(hiding(s, false).now, ticks(a));
      assert.deepEqual(hiding(s, true).now, ticks(a | b));
    }
  }
});

test('the patterns tick counts for nothing without patterns', () => {
  const s = { alwaysHide: ticks(8), hideWhenSharing: ticks(8), hidePatterns: [] };
  assert.deepEqual([hiding(s, true).now, hiding(s, true).sharing], [none, false]);
});

test('each tick hides only its own kind', () => {
  const line = 'password=fake1234 a@example.com 10.0.0.1';
  const found = (secrets: boolean, emails: boolean, ips: boolean): string[] =>
    new SecretFinder({ secrets, emails, ips }).find([line]).spans[0].map(s => line.slice(s.start, s.end));
  assert.deepEqual(found(true, false, false), ['fake1234']);
  assert.deepEqual(found(false, true, false), ['a@example.com']);
  assert.deepEqual(found(false, false, true), ['10.0.0.1']);
  const key = ['-----BEGIN PRIVATE KEY-----', 'fakefakefake', '-----END PRIVATE KEY-----', 'password:', '  fake'];
  assert.deepEqual(new SecretFinder({ secrets: false, emails: true, ips: true }).find(key), { spans: key.map(() => []), blocks: [] });
});

test('the words say what is really hidden', () => {
  const words = (values: Record<string, unknown>, on: boolean) => buttonWords(hiding(settings(values), on), false);
  assert.equal(words({}, false).text, 'Secrets shown');
  assert.match(words({}, false).tooltip, /^Click here to hide secrets and emails,/);
  assert.equal(words({}, true).text, 'Secrets and emails hidden');
  assert.doesNotMatch(words({}, true).tooltip, /Still hidden/);
  const always = { 'alwaysHide.emails': true };
  assert.equal(words(always, false).text, 'Emails hidden');
  assert.match(words(always, false).tooltip, /Click here to also hide secrets,/);
  assert.doesNotMatch(words(always, false).tooltip, /stop hiding/);
  assert.match(words(always, true).tooltip, /Still hidden after that: emails\.$/);
  const nothing = { 'hideWhenSharing.secrets': false, 'hideWhenSharing.emails': false };
  assert.equal(words(nothing, true).text, 'Secrets shown');
  assert.match(words(nothing, false).tooltip, /Nothing is ticked/);
  assert.match(nothingToShare(settings(nothing)), /Your list of patterns is empty\.$/);
  assert.match(nothingToShare(settings({ ...nothing, ...always })), /stays hidden\.$/);
  assert.equal(buttonWords(hiding(settings(always), false), true).text, 'Emails NOT hidden in a file on screen');
});

test('the button stays on until a new run, and stays on when the run is unknown', () => {
  assert.equal(stillOn(undefined, '1'), false);
  assert.equal(stillOn({ on: false, run: '1' }, '1'), false);
  assert.equal(stillOn({ on: true, run: '1' }, '1'), true);
  assert.equal(stillOn({ on: true, run: '1' }, '2'), false);
  assert.equal(stillOn({ on: true }, '2'), true);
  assert.equal(stillOn({ on: true, run: '1' }, undefined), true);
});

test('windows and profiles share the button, and a restart finds it off', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'sharing-'));
  const memory = (): Memory => {
    const kept = new Map<string, unknown>();
    return { get: <T>(k: string) => kept.get(k) as T | undefined, update: async (k, v) => { kept.set(k, v); } };
  };
  const file = sharedFile(join(folder, 'User', 'globalStorage', 'me.it'));
  assert.equal(sharedFile(join(folder, 'User', 'profiles', 'ab12', 'globalStorage', 'me.it')), file);
  const mine = memory(), one = new Sharing(mine, file, '1'), other = new Sharing(memory(), file, '1');
  await one.set(true);
  assert.deepEqual([one.on, other.on], [true, true]);
  await other.set(false);
  assert.deepEqual([one.on, other.on], [false, false]);
  await one.set(true);
  const later = new Sharing(mine, file, '2'), remote = new Sharing(mine, undefined, undefined);
  assert.deepEqual([later.on, remote.on], [false, true]);
  await later.tidy();
  assert.equal(remote.on, false);
  rmSync(folder, { recursive: true });
});
