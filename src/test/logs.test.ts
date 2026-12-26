import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { findParts } from '../highlight';
import { findLevel } from '../levels';
import { LogType, looksLikeLog, recognise } from '../logTypes';

const SAMPLES: Record<Exclude<LogType, 'plain'>, string[]> = {
  json: ['{"level":"info","time":1772643967250,"msg":"a"}', '{"level":50,"msg":"b"}', '{"ts":"x"}'],
  access: ['192.0.2.7 - bob [04/Mar/2026:17:06:07 +0000] "GET / HTTP/1.1" 200 512', '2001:db8::1 - - [04/Mar/2026:17:06:08 +0000] "GET /a HTTP/1.1" 500 -', 'host.test:80 192.0.2.7 - - [04/Mar/2026:17:06:08 +0000] "GET /a HTTP/1.1" 404 1'],
  klog: ['I0304 17:06:07.123456       1 main.go:42] Starting', 'E0304 17:06:08.123456       1 a.go:1] Failed', 'W0304 17:06:08.123456  1 a.go:1] Hm'],
  syslog: ['Mar  4 17:06:07 web1 sshd[123]: Accepted', '<34>1 2026-03-04T17:06:07Z web1 app - - x', '2026-03-04T17:06:07.1+00:00 web1 cron[1]: x'],
  windows: ['2026-03-04 17:06:07, Info                  CBS    Starting', '2026-03-04 17:06:08, Error                 CSI    x', '#Software: Microsoft Internet Information Services 10.0'],
  python: ['2026-03-04 17:06:07,123 - app.db - INFO - Connected', 'WARNING:root:Careful', '2026-03-04 17:06:07,123 app ERROR x'],
  log4j: ['2026-03-04 17:06:07.123 [main] INFO  c.e.App - Started', '2026-03-04 17:06:07,123 ERROR [main] App - x', '2026-03-04T17:06:07.123  INFO 1 --- [main] c.e.App : x'],
  iso: ['2026-03-04T17:06:07Z started', '[2026-03-04 17:06:08] going', '2026-03-04 17:06:09 INFO done'],
};

test('recognises each kind of log', () => {
  for (const [type, lines] of Object.entries(SAMPLES)) {
    assert.equal(recognise(lines).type, type);
    for (const line of lines) { assert.equal(recognise([line]).type, type, line); }
    assert.equal(looksLikeLog(lines), true, type);
  }
});

test('stack traces and a few odd lines do not get in the way', () => {
  assert.equal(recognise([...SAMPLES.log4j, '\tat a.b.C(D.java:1)', '\tat a.b.C(D.java:2)', 'odd', 'odder']).type, 'log4j');
});

test('ordinary text is not a log', () => {
  assert.equal(looksLikeLog(['Shopping list', 'milk', 'eggs', '2026-03-04 10:00:00 meet Bob']), false);
  assert.equal(looksLikeLog(['2026-03-04T17:06:07Z one line']), false);
  assert.equal(looksLikeLog([]), false);
  assert.equal(recognise(['hello', 'there']).type, 'plain');
});

test('finds the level of a line', () => {
  const table: [string, string | undefined][] = [
    ['10:00 ERROR failed', 'error'], ['[warn] careful', 'warning'], ['level=debug x', 'debug'], ['{"level":"fatal"}', 'fatal'], ['{"level":50}', 'error'],
    ['E0304 17:06:07.1 1 a.go:1] x', 'error'], ['"GET / HTTP/1.1" 503 12', 'error'], ['"GET / HTTP/1.1" 404 -', 'warning'], ['"GET / HTTP/1.1" 200 500', undefined],
    ['error: no such file', 'error'], ['CRITICAL disk', 'fatal'], ['the error was fixed', undefined], ['no errors found', undefined], ['TERROR', undefined],
    ['INFO an ERROR was handled', 'info'], ['level=info retry after ERROR', 'info'], ['NON-FATAL', undefined],
  ];
  for (const [line, level] of table) { assert.equal(findLevel(line)?.level, level, line); }
});

/** Such as "date:10:00 level:ERROR". */
const parts = (line: string): string[] => findParts(line).map(p => `${p.kind}:${line.slice(p.start, p.end)}`);

test('splits a line into coloured parts', () => {
  assert.deepEqual(parts('2026-03-04 17:06:07 ERROR java.io.IOException: "disk full" after 250ms at 192.0.2.7:80'), [
    'date:2026-03-04 17:06:07', 'error:ERROR', 'exception:java.io.IOException', 'string:"disk full"', 'number:250ms', 'ip:192.0.2.7:80',
  ]);
  assert.deepEqual(parts('id=550e8400-e29b-41d4-a716-446655440000 https://host.test/a?b=1 v1.2.3 don\'t'), [
    'guid:550e8400-e29b-41d4-a716-446655440000', 'url:https://host.test/a?b=1',
  ]);
  assert.deepEqual(parts('from 2001:db8::1 at 17:06:07'), ['ip:2001:db8::1', 'number:17', 'number:06', 'number:07']);
  assert.deepEqual(parts('    at run (/app/main.js:10:5)'), ['stackTrace:at run (/app/main.js:10:5)']);
  assert.deepEqual(parts('Caused by: x'), ['exception:Caused by:']);
  assert.deepEqual(parts(''), []);
});

test('coloured parts never overlap', () => {
  for (const line of Object.values(SAMPLES).flat()) {
    findParts(line).forEach((p, i, all) => assert.ok(p.start < p.end && (i === 0 || all[i - 1].end <= p.start), line));
  }
});

test('stays quick on odd long input', () => {
  const lines = ['a'.repeat(300_000), 'A'.repeat(300_000), 'a.'.repeat(150_000), 'Error'.repeat(60_000), '"'.repeat(300_000), "' ".repeat(150_000), '1'.repeat(300_000), 'ab:'.repeat(100_000), '1.'.repeat(150_000), ' '.repeat(300_000), 'http://'.repeat(40_000)];
  for (const line of lines) {
    const start = performance.now();
    findParts(line.slice(0, 5000));
    findLevel(line.slice(0, 5000));
    recognise([line]);
    const took = performance.now() - start;
    assert.ok(took < 200, `${line.slice(0, 10)} took ${took.toFixed(0)} ms`);
  }
});

test('notes with a few dated lines are not a log', () => {
  const dated = ['2026-03-04 17:06:07 called the shop', '2026-03-05 09:00:00 they called back', '2026-03-06 10:30:00 fixed'];
  assert.equal(looksLikeLog(dated), true);
  assert.equal(looksLikeLog([...dated, 'Bring milk', 'Bring eggs', 'Ask about the door', 'Pay the bill']), false);
});
