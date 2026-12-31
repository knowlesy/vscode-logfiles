// A combined tab as combined.ts builds it, read by the real mask. All secrets here are made up for the tests.

import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, renameSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Document, Editor, Range, Uri, useStub, window, workspace } from './stub';

useStub();
/* eslint-disable @typescript-eslint/no-var-requires */
const { Combined } = require('../combined') as typeof import('../combined');
const { Mask } = require('../mask') as typeof import('../mask');

const ALL = { secrets: true, emails: true, ipAddresses: false, patterns: true };
const S = (second: number, text: string): string => `2026-07-14T09:00:${String(second).padStart(2, '0')}+00:00 ${text}`;
const folder = mkdtempSync(join(tmpdir(), 'combined-'));

function write(name: string, lines: string[]): string {
  const file = join(folder, name);
  writeFileSync(file, lines.join('\n'));
  return file;
}

function memento(kept = new Map<string, unknown>()) {
  return { keys: () => [...kept.keys()], get: <T>(key: string, fallback?: T) => (kept.get(key) ?? fallback) as T, update: (key: string, value: unknown) => { kept.set(key, value); return Promise.resolve(); } };
}

function make(remembered?: Map<string, unknown>) {
  window.visibleTextEditors.length = 0;
  workspace.textDocuments.length = 0;
  const settings = { dateOrder: 'auto', datePattern: 'YYYY-MM-DDTHH:mm:ssFZ', timeZone: 'asWritten' };
  const combined = new Combined(memento(remembered), memento(), () => settings as never, () => false);
  combined.dispose();
  workspace.provider = combined as never;
  return combined;
}

async function open(logs: Record<string, string[]>, patterns: { source: string; ignoreCase: boolean; position: number }[] = []) {
  const combined = make();
  const mask = new Mask(() => undefined);
  mask.use(ALL, patterns);
  mask.knows(combined);
  const files = Object.entries(logs).map(([name, lines]) => Uri.file(write(name, lines)));
  const editor = await combined.create(files as never) as unknown as Editor;
  const document = editor.document as Document & import('vscode').TextDocument;
  return { combined, mask, editor, document };
}

/** What would be readable in a tab of this text with hiding on. */
function readable(text: string, patterns: { source: string; ignoreCase: boolean; position: number }[] = []): string {
  const mask = new Mask(() => undefined);
  mask.use(ALL, patterns);
  const document = new Document(Uri.file('/copy.log'), text), editor = new Editor(document);
  editor.visibleRanges = [new Range(0, 0, document.lineCount - 1, 0)];
  window.visibleTextEditors.push(editor);
  mask.hideAll();
  return Array.from({ length: document.lineCount }, (_, line) => {
    const shown = [...document.lineAt(line).text];
    for (const { start, end } of mask.hiddenOn(editor as never, line)) { shown.fill('#', start, Math.min(end, shown.length)); }
    return shown.join('');
  }).join('\n');
}

const COPIES: [string, Record<string, string[]>, string, { source: string; ignoreCase: boolean; position: number }[]?][] = [
  ['a stamped key with an END line of another log between', {
    'a.log': [S(1, '-----BEGIN PRIVATE KEY-----'), S(3, 'TUFERVVQMADEUPBODY1'), S(4, '-----END PRIVATE KEY-----')], 'b.log': [S(2, 'got -----END PRIVATE KEY-----')],
  }, 'MADEUPBODY'],
  ['a stamped key with 500 lines of another log between', {
    'a.log': [S(1, '-----BEGIN PRIVATE KEY-----'), S(3, 'TUFERVVQMADEUPBODY1'), S(4, '-----END PRIVATE KEY-----')], 'b.log': Array.from({ length: 500 }, () => S(2, 'ok')),
  }, 'MADEUPBODY'],
  ['an email and more on the same line of a block', { 'a.log': [S(1, 'password: |'), '  bob@example.com made-up-tail'], 'b.log': [S(9, 'ok')] }, 'made-up-tail'],
  ['a ^ pattern that takes in the stamp', { 'a.log': [S(1, 'CUST-991 paid')], 'b.log': [S(2, 'x')] }, 'CUST-991', [{ source: '^\\S+ CUST-\\d+', ignoreCase: false, position: 1 }]],
];

for (const [name, logs, secret, patterns = []] of COPIES) {
  test(`an unsaved copy made with nothing hidden still hides ${name}`, async () => {
    const { combined, mask, document } = await open(logs, patterns);
    const everything = mask.everything(ALL, patterns);
    for (const hidingThen of [undefined, everything[1]]) {
      const copy = await combined.textOf(document, 0, document.lineCount - 1, hidingThen, false, everything);
      assert.ok(!readable(copy!, patterns).includes(secret), readable(copy!, patterns).slice(0, 300));
    }
  });
}

test('after two changes in a row the cover stays until the newest text is there', async () => {
  const { combined, mask, editor, document } = await open({ 'a.log': [S(1, 'one')], 'b.log': [S(2, 'two')], 'c.log': [S(3, 'three')] });
  combined.onWillChange(({ document: changing, from }) => mask.coverFrom(changing, from));
  const cover = (mask as unknown as { cover: object }).cover;
  const coversFrom = (line: number): boolean => editor.decorations.get(cover)!.some(r => r.start.line === line && r.end.line > 1000);
  editor.visibleRanges = [new Range(0, 0, 2, 0)];
  mask.hideAll();
  await combined.setHidden(document, combined.logsOf(document)[1].key, true);
  const between = combined.view(document)!.build.text.split('\n').filter(l => !l.includes('two')).join('\n');
  await combined.setHidden(document, combined.logsOf(document)[0].key, true);
  assert.ok(coversFrom(0), 'covered from the first line that changes in either');
  document.set(between);
  document.version++;
  mask.hideAll();
  assert.ok(!combined.isNewest(document) && editor.decorations.get(cover)!.some(r => r.start.line === 0 && r.end.line > 1000), 'still covered');
});

test('a named pipe is left out and holds nothing up', async () => {
  const { combined, document } = await open({ 'a.log': [S(1, 'a')], 'b.log': [S(2, 'b')] });
  const pipe = join(folder, 'pipe.log');
  execFileSync('mkfifo', [pipe]);
  const added = combined.add(document, [Uri.file(pipe)] as never).then(() => true);
  const inTime = await Promise.race([added, new Promise(resolve => setTimeout(() => resolve(false), 1500))]);
  // Lets go of a reader, if there is one, so that the test can end.
  if (!inTime) { closeSync(openSync(pipe, 'w')); }
  assert.ok(inTime);
  assert.equal(combined.logsOf(document)[2].leftOut, 'not an ordinary file');
});

test('a tab that is not remembered reads nothing, whatever its address says', async () => {
  const secret = write('notes.txt', [S(1, 'made-up private note')]);
  const uri = new Uri({ scheme: 'simplelogviewer-combined', authority: 'zzz', path: '/Combined logs.log', query: JSON.stringify([Uri.file(secret).toString()]) });
  assert.equal(Buffer.from(await make().readFile(uri as never)).toString().replace('\uFEFF', ''), 'Run Combine Logs again to build this tab.');
});

test('a rotated file of continuation lines only keeps them, and two instances stay two logs', async () => {
  const rotated = await open({ 'app.log.1': [S(1, 'ERROR boom')], 'app.log': ['  at handler (app.js:4)'], 'other.log': [S(2, 'x')] });
  assert.ok(rotated.document.getText().includes('ERROR boom\n  at handler'));
  const two = await open({ 'web.1': [S(1, 'one'), S(30, 'one late')], 'web.2': [S(2, 'two')], 'db.log': [S(10, 'db')] });
  assert.deepEqual(two.combined.logsOf(two.document).map(l => l.name), ['web.1', 'web.2', 'db']);
  const turns = await open({ 'x.1': [S(1, 'older')], 'x.2': [S(0, 'oldest')], 'db.log': [S(10, 'db')] });
  assert.equal(turns.combined.logsOf(turns.document).length, 2);
});

test('the time written by a Configuration Manager entry of two lines can be told', async () => {
  const lines = ['<![LOG[first', 'second]LOG]!><time="09:00:00.000+000" date="7-14-2026" component="x">'];
  const { combined, mask, document } = await open({ 'cm.log': lines, 'b.log': [S(9, 'ok')] });
  assert.ok(combined.writtenTime(document, document.getText().split('\n').indexOf(lines[0]), mask.reader()));
});

test('each selected line is copied once, and a copy that starts inside an entry says when', async () => {
  const { combined, document } = await open({ 'a.log': [S(1, 'ERROR boom'), '  at handler (app.js:4)', '  at main (app.js:9)'], 'b.log': [S(2, 'x')] });
  const copy = (await combined.textOfLines(document, [1, 2], undefined, true))!.split('\n');
  assert.equal(copy.length, 2);
  assert.match(copy[0], /^a\s+2026-07-14T09:00:01Z\s+ {2}at handler/);
  assert.match(copy[1], /^a\s+ {2}at main|^a {20,}at main/);
});

test('a zone chosen in one tab reaches every tab with that file, and the second tab has its own name', async () => {
  const first = await open({ 'z.log': ['2026-07-14 09:00:00 x'], 'y.log': [S(2, 'y')] });
  const files = [Uri.file(join(folder, 'z.log')), Uri.file(join(folder, 'y.log'))];
  const second = (await first.combined.create(files as never) as unknown as Editor).document as typeof first.document;
  assert.deepEqual([first.document.uri.path, second.uri.path], ['/Combined logs.log', '/Combined logs 2.log']);
  await first.combined.setZone(second, first.combined.logsOf(second)[0].key, { zone: 'Europe/Paris' });
  for (const document of [first.document, second]) { assert.deepEqual(first.combined.logsOf(document)[0].choice, { zone: 'Europe/Paris' }); }
  await first.combined.setZone(first.document, first.combined.logsOf(first.document)[0].key, undefined);
  assert.equal(first.combined.logsOf(second)[0].choice, undefined);
});

test('when a followed file is rotated, the renamed file joins its log', async () => {
  const { combined, document } = await open({ 'r.log': [S(1, 'before the rotation')], 'o.log': [S(2, 'x')] });
  renameSync(join(folder, 'r.log'), join(folder, 'r.log.1'));
  write('r.log', [S(30, 'after the rotation')]);
  await combined.refresh(document);
  const text = combined.logsOf(document)[0].lines.join('\n');
  assert.ok(text.includes('before the rotation') && text.includes('after the rotation'), text);
  assert.equal(combined.logsOf(document).length, 2);
});

test('a tab that could not be read after a reload says so, and is never blank', async () => {
  const big = join(folder, 'big.log');
  writeFileSync(big, '');
  truncateSync(big, 41_000_000);
  const combined = make(new Map([['combined:old', [{ files: [Uri.file(big).toString()] }]]]));
  const uri = new Uri({ scheme: 'simplelogviewer-combined', authority: 'old', path: '/Combined logs.log' });
  assert.match(Buffer.from(await combined.readFile(uri as never)).toString(), /These logs were not read\. Click Refresh/);
});
