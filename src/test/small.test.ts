import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { CleanLine, readAnsi } from '../ansi';
import { CloseChoice, ClosedPane, MAX_FILES, Store } from '../closedPane';
import { shouldTick } from '../iconTick';
import { findDates, guessOrder } from '../dates';
import { findParts } from '../highlight';
import { afterArrow, afterClick } from '../highlighted';
import { buttonShows } from '../hiding';
import { LineCache } from '../lineCache';
import { recognise } from '../logTypes';
import { candidates, findPaths } from '../paths';
import { checkPattern, PatternRunner, runPattern } from '../patterns';
import { Revealed } from '../reveal';
import { linesToRead } from '../scanWindow';
import { isColor, readSettings, Settings } from '../settings';
import { merge } from '../spans';
import { Tail } from '../tail';

test('joins overlapping spans and keeps touching ones apart', () => {
  assert.deepEqual(merge([{ start: 5, end: 9 }, { start: 0, end: 3 }, { start: 2, end: 4 }, { start: 4, end: 5 }, { start: 7, end: 7 }]),
    [{ start: 0, end: 4 }, { start: 4, end: 5 }, { start: 5, end: 9 }]);
});

const refs = (text: string): string[] => findPaths(text).map(r => [r.path, r.line, r.column].filter(x => x !== undefined).join('|'));

test('finds file and line references', () => {
  const table: [string, string[]][] = [
    ['    at run (/app/main.js:10:5)', ['/app/main.js|10|5']], ['at file:///app/main.mjs:3:1', ['/app/main.mjs|3|1']],
    ['src/app.ts:12 and lib/b.py:7:2', ['src/app.ts|12', 'lib/b.py|7|2']], ['  File "app/my file.py", line 12, in run', ['app/my file.py|12']],
    ['in C:\\app\\Program.cs:line 42', ['C:\\app\\Program.cs|42']], ['C:/app/a.ts:1:2', ['C:/app/a.ts|1|2']], ['src/app.ts(12,5): error', ['src/app.ts|12|5']],
    ['at 12:30:10', []], ['host.test:8080/x', ['host.test|8080']], ['v1.2:3', []], ['https://host.test/a.js:1:2', []], ['no path', []],
  ];
  for (const [text, expected] of table) { assert.deepEqual(refs(text), expected, text); }
});

test('relative paths stay inside the workspace, and network paths are refused', () => {
  assert.deepEqual(candidates('src/a.ts', ['/w', '/x'], false), ['/w/src/a.ts', '/x/src/a.ts']);
  assert.deepEqual(candidates('../../etc/passwd.x', ['/w'], false), []);
  assert.deepEqual(candidates('../w-other/a.ts', ['/w'], false), []);
  assert.deepEqual(candidates('/app/../a.ts', [], false), ['/a.ts']);
  assert.deepEqual(candidates('\\\\server\\share\\a.ts', ['C:\\w'], true), []);
  assert.deepEqual(candidates('//server/share/a.ts', ['C:\\w'], true), []);
  assert.deepEqual(candidates('src/a.ts', ['C:\\w'], true), ['C:\\w\\src\\a.ts']);
  assert.deepEqual(candidates('C:\\a.ts', ['/w'], false), []);
});

test('path search stays quick on odd long input', () => {
  for (const line of ['a/'.repeat(2500), 'a.'.repeat(2500), 'a'.repeat(5000), 'C:\\'.repeat(1600), 'a.b:'.repeat(1250)]) {
    const start = performance.now();
    findPaths(line);
    assert.ok(performance.now() - start < 200, line.slice(0, 10));
  }
});

test('checks a pattern before using it', () => {
  const check = (source: string) => checkPattern({ source, ignoreCase: false, position: 1 });
  assert.equal(check('order-\\d+'), undefined);
  assert.equal(check('('), "isn't a valid regular expression: Unterminated group");
  assert.equal(check(''), 'is empty');
  assert.equal(check('a*'), 'matches empty text');
  assert.match(check('a'.repeat(501))!, /longer/);
});

test('runs a pattern on each line, within its limits', () => {
  assert.deepEqual(runPattern({ source: 'ab', ignoreCase: true, position: 1 }, ['xAB', '', 'abab'], 100), [[{ start: 1, end: 3 }], [], [{ start: 0, end: 2 }, { start: 2, end: 4 }]]);
  assert.deepEqual(runPattern({ source: '\\b', ignoreCase: false, position: 1 }, ['a b'], 100), [[]]);
  assert.deepEqual(runPattern({ source: 'b', ignoreCase: false, position: 1 }, ['aaab'], 3), [[]]);
  const many = runPattern({ source: 'a', ignoreCase: false, position: 1 }, ['a'.repeat(1000)], 5000)![0];
  assert.deepEqual([many.length, many[200]], [201, { start: 200, end: 1000 }]);
});

test('a pattern that would run for minutes is stopped and not run again', () => {
  const runner = new PatternRunner({ source: '^(a+)+$', ignoreCase: false, position: 1 }, 2000, 50);
  const start = performance.now();
  assert.deepEqual(runner.match([`${'a'.repeat(40)}b`]), [[]]);
  assert.equal(runner.broken, true);
  runner.match([`${'a'.repeat(41)}b`]);
  assert.ok(performance.now() - start < 1000);
});

test('reads whole small files, and only near the screen in large ones', () => {
  assert.deepEqual(linesToRead([{ first: 10, last: 50 }], 300, () => 80), [{ first: 0, last: 299 }]);
  assert.deepEqual(linesToRead([{ first: 50_000, last: 50_050 }], 100_000, () => 80), [{ first: 49_000, last: 51_050 }]);
  assert.deepEqual(linesToRead([], 100_000, () => 80), [{ first: 0, last: 1000 }]);
  assert.deepEqual(linesToRead([{ first: 0, last: 10 }, { first: 500, last: 520 }], 100_000, () => 80), [{ first: 0, last: 1520 }]);
  assert.deepEqual(linesToRead([{ first: 0, last: 10 }, { first: 9000, last: 9010 }], 100_000, () => 80).length, 2);
});

test('very long lines make the window smaller, but never smaller than the screen', () => {
  const [{ first, last }] = linesToRead([{ first: 100, last: 140 }], 3000, () => 100_000);
  assert.ok(first <= 100 && last >= 140 && last - first < 60);
});

test('tail mode pauses on scrolling up and goes on at the bottom', () => {
  const tail = new Tail();
  assert.equal(tail.onChange(100), true);
  tail.onScroll(60, 99, 100);
  assert.equal(tail.onChange(120), true);
  tail.onScroll(60, 99, 120);
  assert.equal(tail.paused, false, 'the file grew, but the user did not scroll');
  tail.onScroll(80, 119, 120);
  tail.onScroll(50, 89, 120);
  assert.equal(tail.paused, true);
  assert.equal(tail.onChange(130), false);
  tail.onScroll(70, 109, 130);
  assert.equal(tail.paused, true, 'going down is not enough');
  tail.onScroll(90, 129, 130);
  assert.equal(tail.paused, false);
});

test('tail mode starts again when the file is cut or replaced', () => {
  const tail = new Tail();
  tail.onChange(100);
  tail.onScroll(80, 99, 100);
  tail.onScroll(10, 49, 100);
  assert.equal(tail.paused, true);
  assert.equal(tail.onChange(3), true);
  tail.onScroll(0, 2, 3);
  assert.equal(tail.paused, false);
});

test('a shown value follows the text around it and is hidden again when edited', () => {
  const at = (start: number, end: number) => ({ start, end });
  const shown = new Revealed();
  shown.toggle(at(10, 15));
  shown.onChange({ offset: 0, removed: 0, added: 5 });
  assert.equal(shown.has(at(15, 20)), true);
  shown.onChange({ offset: 30, removed: 2, added: 0 });
  assert.equal(shown.has(at(15, 20)), true);
  assert.equal(shown.has(at(15, 21)), false);
  shown.onChange({ offset: 17, removed: 0, added: 1 });
  assert.equal(shown.any, false);
  shown.toggle(at(1, 2));
  shown.onChange({ offset: 2, removed: 0, added: 1 });
  assert.equal(shown.any, false, 'text added right after it may belong to it');
  shown.toggle(at(1, 2));
  shown.toggle(at(1, 2));
  assert.equal(shown.any, false);
});

const settings = (values: Record<string, unknown>) => readSettings(name => values[name]);

test('settings have safe defaults', () => {
  const s = settings({});
  assert.deepEqual([s.highlight, s.standardDates, s.timeZone, s.dateOrder, s.datePattern], [true, true, 'asWritten', 'auto', 'YYYY-MM-DDTHH:mm:ssFZ']);
  assert.deepEqual(s.problems, []);
  assert.deepEqual([undefined, true, false].map(v => settings({ secretsButtonInAllFiles: v }).secretsButtonInAllFiles), [true, true, false]);
});

test('bad settings are reported and left out', () => {
  const s = settings({
    colors: { error: 'red', info: '#0f0', debug: 'charts.blue', date: '#fff; } body { display: none' },
    customHighlights: [{ pattern: 'a+', style: 'blink' }, { pattern: '(' }, 5],
    hidePatterns: [{ pattern: 'x' }, { pattern: '[' }], dateFormat: 'nonsense', timeZone: 7, filePatterns: 'x',
  });
  assert.deepEqual(s.colors, { info: '#0f0', debug: 'charts.blue' });
  assert.deepEqual(s.customHighlights, [{ source: 'a+', ignoreCase: false, position: 1, style: 'normal', color: undefined }]);
  assert.equal(s.hidePatterns.length, 1);
  assert.equal(s.problems.length, 5);
  assert.deepEqual([s.datePattern, s.timeZone, s.filePatterns], ['YYYY-MM-DDTHH:mm:ssFZ', 'asWritten', []]);
});

test('a pop-up about a setting never repeats its text, which could hold a command link', () => {
  const link = '[Fix](command:workbench.action.quit)';
  const s = settings({ colors: { error: link }, customHighlights: [{ pattern: `${link}(`, color: link }, { pattern: 'a', color: link }] });
  assert.equal(s.problems.length, 3);
  assert.doesNotMatch(s.problems.join(' '), /command:|\]\(/);
});

test('remembers lines up to a total size', () => {
  const cache = new LineCache<number>(1000);
  for (let i = 0; i < 9; i++) { cache.set(`line ${i}`, i); }
  assert.equal(cache.get('line 8'), 8);
  cache.set('x'.repeat(200), 9);
  assert.deepEqual([cache.get('line 8'), cache.get('x'.repeat(200))], [undefined, 9]);
});

test('drawing and copying stay quick on odd long lines', () => {
  const pieces = ['a', '1', '2026-', '2026-03-04 17:06:07 ', '1/1/2026 ', 'Mar ', '"', "'", '\\', 'A.', 'a.b', ':', '1:', ' ', '\x1b', '\x1b[', '\x1b]', '\x1b[31m', '" 5', '[', 'https://', '-', '{"ts":'];
  const uses: [string, number, (line: string) => unknown][] = [
    ['dates', 300_000, findDates], ['codes', 300_000, line => new CleanLine(line)], ['parts', 5000, findParts], ['styles', 5000, readAnsi],
    ['type', 1000, line => recognise([line])], ['order', 1000, line => guessOrder([line])],
  ];
  for (const [name, length, use] of uses) {
    for (const piece of pieces) {
      const line = piece.repeat(Math.ceil(length / piece.length));
      const start = performance.now();
      use(line);
      const took = performance.now() - start;
      assert.ok(took < 500, `${name} of ${JSON.stringify(piece)} took ${took.toFixed(0)} ms`);
    }
  }
});

test('the custom date format is used when chosen', () => {
  assert.equal(settings({ dateFormat: 'custom', customDateFormat: 'HH:mm:ss' }).datePattern, 'HH:mm:ss');
  assert.equal(settings({ dateFormat: 'custom', customDateFormat: ' ' }).datePattern, 'YYYY-MM-DDTHH:mm:ssFZ');
});

test('only hex colours and theme colours are accepted', () => {
  for (const good of ['#abc', '#aabbcc', '#aabbccdd', 'charts.red', 'foreground', 'terminal.ansiRed']) { assert.equal(isColor(good), true, good); }
  for (const bad of ['red', '#ab', 'rgb(1,2,3)', 'a.b;c', '', 5, undefined, 'url(x)']) { assert.equal(isColor(bad), false, String(bad)); }
});

test('palette and scroll bar marks are checked', () => {
  assert.deepEqual([settings({}).palette, settings({}).marks], ['standard', []]);
  const s = settings({ palette: 'redGreen', scrollBarMarks: { error: true, info: true, fatal: false, warning: 'yes', other: true } });
  assert.deepEqual([s.palette, s.marks], ['redGreen', ['info', 'error']]);
  assert.equal(settings({ palette: 'pink' }).palette, 'standard');
});

test('settings for the panes and the status bar', () => {
  const pick = ({ countsPane, statusBar, afterClosing, optionsInCountsPane }: Settings): unknown[] => [countsPane, statusBar, afterClosing, optionsInCountsPane];
  assert.deepEqual(pick(settings({})), [true, false, 'reopen', true]);
  assert.deepEqual(pick(settings({ countsPane: false, statusBar: 'on', afterClosing: 'perFile', optionsInCountsPane: false })), [false, true, 'perFile', false]);
  assert.deepEqual(pick(settings({ statusBar: 'x', afterClosing: 'x' })), [true, false, 'reopen', true]);
});

test('the secrets button has a setting of its own, and the warning always shows', () => {
  assert.deepEqual([undefined, true, false].map(v => settings({ secretsButton: v }).secretsButton), [true, true, false]);
  for (let bits = 0; bits < 16; bits++) {
    const [wanted, tooBig, hiding, offered] = [1, 2, 4, 8].map(bit => (bits & bit) !== 0);
    assert.equal(buttonShows(wanted, { tooBig, hiding, offered }), tooBig || (wanted && (hiding || offered)), String(bits));
  }
  // The status bar setting has no part in it.
  assert.equal(buttonShows(settings({ statusBar: 'off' }).secretsButton, { tooBig: false, hiding: false, offered: true }), true);
  assert.equal(buttonShows(settings({ statusBar: 'on', secretsButton: false }).secretsButton, { tooBig: false, hiding: true, offered: true }), false);
});

test('only one level is highlighted, in one file', () => {
  const warning = afterClick(undefined, 'a.log', 'warning');
  assert.deepEqual(warning, { document: 'a.log', level: 'warning' });
  assert.deepEqual(afterClick(warning, 'a.log', 'error'), { document: 'a.log', level: 'error' });
  assert.deepEqual(afterClick(warning, 'b.log', 'warning'), { document: 'b.log', level: 'warning' });
  assert.equal(afterClick(warning, 'a.log', 'warning'), undefined);
});

test('an arrow to a line that is not of the highlighted level ends the highlight', () => {
  const warning = { document: 'a.log', level: 'warning' as const };
  assert.equal(afterArrow(warning, 'a.log', 'warning'), warning);
  assert.equal(afterArrow(warning, 'a.log', 'fatal'), undefined);
  assert.equal(afterArrow(warning, 'a.log', undefined), undefined);
  assert.equal(afterArrow(warning, 'b.log', 'warning'), undefined);
  assert.equal(afterArrow(undefined, 'a.log', 'warning'), undefined);
});

test('turning the status bar off turns the icon on once', () => {
  const off = { statusBar: 'off', activityBar: undefined };
  assert.equal(shouldTick(off, 'on', false), true);
  assert.equal(shouldTick(off, undefined, false), false, 'a fresh install');
  assert.equal(shouldTick({ ...off, activityBar: false }, 'on', false), true, 'the icon was turned off long ago');
  assert.equal(shouldTick(off, 'off', false), false, 'the user turned the icon off afterwards');
  assert.equal(shouldTick({ ...off, activityBar: false }, 'on', true), false, 'both were set at once');
  assert.equal(shouldTick(off, 'on', true), true, 'the icon was reset to its default at the same time');
  assert.equal(shouldTick({ ...off, activityBar: true }, 'on', false), false, 'nothing to do');
  for (const statusBar of ['on', undefined]) { assert.equal(shouldTick({ ...off, statusBar }, 'off', false), false); }
});

test('when VS Code starts, a setting changed while it was closed counts, but not over a clear no', () => {
  assert.equal(shouldTick({ statusBar: 'off', activityBar: undefined }, 'on', undefined), true);
  assert.equal(shouldTick({ statusBar: 'off', activityBar: false }, 'on', undefined), false);
  assert.equal(shouldTick({ statusBar: 'off', activityBar: undefined }, 'off', undefined), false);
});

/** A counts pane whose storage outlives it, as after a restart. */
function closable(choice: CloseChoice, saved = new Map<string, unknown>()): { pane: ClosedPane; again: () => ClosedPane; saved: Map<string, unknown> } {
  const store: Store = { get: <T>(key: string, fallback: T) => (saved.has(key) ? saved.get(key) as T : fallback), update: async (key, value) => { saved.set(key, value); } };
  const make = (): ClosedPane => new ClosedPane(store, () => choice);
  return { pane: make(), again: make, saved };
}

test('always reopen: closed only while the user stays on that file', async () => {
  const { pane, again } = closable('reopen');
  pane.inFront('a');
  await pane.close('a');
  pane.inFront('a');
  assert.equal(pane.isClosed('a'), true);
  pane.inFront('b');
  assert.deepEqual([pane.isClosed('b'), pane.isClosed('a')], [false, false]);
  await pane.close('b');
  pane.inFront(undefined);
  assert.equal(pane.isClosed('b'), false);
  await pane.close('b');
  assert.equal(again().isClosed('b'), false);
});

test('remember for each file: also after a restart, until it is opened there', async () => {
  const { pane, again, saved } = closable('perFile');
  await pane.close('a');
  pane.inFront('b');
  assert.deepEqual([pane.isClosed('a'), pane.isClosed('b'), again().isClosed('a')], [true, false, true]);
  await pane.open('a');
  assert.equal(again().isClosed('a'), false);
  for (let i = 0; i < MAX_FILES + 5; i++) { await pane.close(`file ${i}`); }
  await pane.close('file 50');
  await pane.close('untitled:1');
  pane.inFront(undefined);
  assert.equal((saved.get('countsClosedFiles') as string[]).length, MAX_FILES);
  assert.deepEqual(['file 4', 'file 5', 'file 50', 'untitled:1'].map(f => pane.isClosed(f)), [false, true, true, false]);
});

test('stay closed: everywhere, also after a restart, until it is opened', async () => {
  const { pane, again } = closable('stayClosed');
  await pane.close('a');
  pane.inFront('b');
  assert.deepEqual([pane.isClosed('b'), again().isClosed('b')], [true, true]);
  await pane.open('b');
  assert.deepEqual([pane.isClosed('a'), again().isClosed('a')], [false, false]);
});
