import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { checkFormat, formatDate, PRESETS } from '../dateFormat';
import { DateReading, findDates, guessOrder } from '../dates';
import { describeTime, timeBetween } from '../timeSpan';

/** The line with its dates in ISO form. A date in doubt is left, with its doubt in brackets. */
function iso(line: string, reading: DateReading = {}, zone: 'asWritten' | 'utc' = 'asWritten'): string {
  let out = '', from = 0;
  for (const d of findDates(line, reading)) {
    out += line.slice(from, d.start) + (d.doubt ? `${line.slice(d.start, d.end)}(${d.doubt})` : formatDate(d, PRESETS.iso, zone));
    from = d.end;
  }
  return out + line.slice(from);
}
const cases = (table: [string, string][], reading?: DateReading): void => {
  for (const [input, expected] of table) { assert.equal(iso(input, reading), expected, input); }
};

test('reads the common formats', () => cases([
  ['2026-03-04T17:06:07.250Z start', '2026-03-04T17:06:07.250Z start'],
  ['[2026-03-04 17:06:07,250] start', '[2026-03-04T17:06:07.250] start'],
  ['2026/03/04 17:06:07 start', '2026-03-04T17:06:07 start'],
  ['2026-03-04 17:06:07 +0100 start', '2026-03-04T17:06:07+01:00 start'],
  ['2026-03-04 17:06:07, Info  CBS', '2026-03-04T17:06:07, Info  CBS'],
  ['h - - [04/Mar/2026:17:06:07 -0530] "GET', 'h - - [2026-03-04T17:06:07-05:30] "GET'],
  ['Wed, 04 Mar 2026 17:06:07 GMT', '2026-03-04T17:06:07Z'],
  ['4 March 2026 17:06:07', '2026-03-04T17:06:07'],
  ['Mar 4, 2026 5:06:07 PM', '2026-03-04T17:06:07'],
  ['Mar 4, 2026 12:06:07 AM', '2026-03-04T00:06:07'],
  ['Wed Mar  4 17:06:07 2026', '2026-03-04T17:06:07'],
  ['Wed Mar  4 17:06:07 UTC 2026', '2026-03-04T17:06:07Z'],
  ['25/04/2026 17:06:07', '2026-04-25T17:06:07'],
  ['04/25/2026, 5:06:07 PM', '2026-04-25T17:06:07'],
  ['25.04.2026 17:06:07', '2026-04-25T17:06:07'],
  ['{"ts":1772643967.25,"n":1772643967}', '{"ts":2026-03-04T17:06:07.25Z,"n":1772643967}'],
  ['{"time":1772643967250}', '{"time":2026-03-04T17:06:07.250Z}'],
  ['a 2026-03-04 17:06:07 b 2026-03-04 17:06:08 c', 'a 2026-03-04T17:06:07 b 2026-03-04T17:06:08 c'],
]));

test('reads the dates that some programs write in their own way', () => cases([
  ['2026-03-04\t17:06:07\tLHR1', '2026-03-04T17:06:07\tLHR1'],
  ['  42:20260304:170607.123 Starting', '  42:2026-03-04T17:06:07.123 Starting'],
  ['Start time: 20260304170607', 'Start time: 2026-03-04T17:06:07'],
  ['Command start time: 20260304170607', 'Command start time: 2026-03-04T17:06:07'],
  ['1772643967.123   5006 192.0.2.7 TCP_MISS/200 1976 GET x', '2026-03-04T17:06:07.123Z   5006 192.0.2.7 TCP_MISS/200 1976 GET x'],
  ['type=USER_CMD msg=audit(1772643967.123:42): pid=1', 'type=USER_CMD msg=audit(2026-03-04T17:06:07.123Z:42): pid=1'],
  // Numbers that only look like these
  ['42:20261304:170607.123 x', '42:20261304:170607.123 x'],
  ['id 20260304170607', 'id 20260304170607'],
  ['Order time: 20260304170607 x', 'Order time: 20260304170607 x'],
  ['1772643967.123 seconds', '1772643967.123 seconds'],
  ['x:20260304:170607.123 y', 'x:20260304:170607.123 y'],
]));

test('leaves alone what is not a real date', () => cases([
  '2026-02-30 10:00:00', '2026-13-01 10:00:00', '2026-03-04 25:00:00', '2026-03-04 10:61:00', '2026-03-04', '10:00:00', '1.2.3.4 10:00:00',
  '31/04/2026 10:00:00', 'May 5 apples', '13:06:07 PM', 'Mar 4, 2026 13:06:07 PM', '2026-03-04 10:00', '99/99/2026 10:00:00', '',
].map(l => [l, l])));

test('a date that could mean two days is left as written until the order is known', () => {
  const line = '03/04/2026 17:06:07';
  assert.equal(iso(line), `${line}(order)`);
  assert.equal(iso(line, { order: 'dayFirst' }), '2026-04-03T17:06:07');
  assert.equal(iso(line, { order: 'monthFirst' }), '2026-03-04T17:06:07');
  assert.equal(iso('04/04/2026 17:06:07'), '2026-04-04T17:06:07');
});

test('the order comes from other dates in the file, unless they disagree', () => {
  assert.equal(guessOrder(['03/04/2026 10:00:00', '25/04/2026 10:00:00']), 'dayFirst');
  assert.equal(guessOrder(['04/25/2026 10:00:00']), 'monthFirst');
  assert.equal(guessOrder(['04/25/2026 10:00:00', '25/04/2026 10:00:00']), undefined);
  assert.equal(guessOrder(['03/04/2026 10:00:00', 'no date']), undefined);
});

test('a date without a year is left as written unless a year may be worked out', () => {
  assert.equal(iso('Mar  4 17:06:07 host app: x'), 'Mar  4 17:06:07(year) host app: x');
  assert.equal(iso('E0304 17:06:07.123456 1 a.go:1] x'), 'E0304 17:06:07.123456(year) 1 a.go:1] x');
  const lastChange = new Date(2026, 2, 10);
  assert.equal(iso('Mar  4 17:06:07 host', { lastChange }), '2026-03-04T17:06:07 host');
  assert.equal(iso('Dec 31 23:59:59 host', { lastChange }), '2025-12-31T23:59:59 host');
  assert.equal(iso('E0304 17:06:07.123456 1', { lastChange }), 'E2026-03-04T17:06:07.123456 1');
});

test('a time zone name that could mean several is not guessed', () => {
  assert.equal(iso('Wed Mar  4 17:06:07 CST 2026'), 'Wed Mar  4 17:06:07 CST 2026(zone)');
});

test('shifts only dates that say their time zone', () => {
  assert.equal(iso('2026-03-04T00:30:00+01:00', {}, 'utc'), '2026-03-03T23:30:00Z');
  assert.equal(iso('2026-03-04 00:30:00', {}, 'utc'), '2026-03-04T00:30:00');
  const [date] = findDates('2026-07-04T12:00:00.123456Z');
  const local = new Date(Date.UTC(2026, 6, 4, 12));
  assert.equal(formatDate(date, 'DD HH:mm:ssF', 'local'), `${String(local.getDate()).padStart(2, '0')} ${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}:00.123456`);
});

test('writes the other formats, and custom ones', () => {
  const [date] = findDates('2026-03-04T17:06:07.25+01:00');
  const show = (pattern: string): string => formatDate(date, pattern, 'asWritten');
  assert.equal(show(PRESETS.isoWithSpace), '2026-03-04 17:06:07.25 +01:00');
  assert.equal(show(PRESETS.dayMonthYear), '04 Mar 2026 17:06:07.25 +01:00');
  assert.equal(show(PRESETS.monthDayYear), 'Mar 04, 2026 05:06:07.25 PM +01:00');
  assert.equal(show('DD/MM [at] HH:mm:ss.SSS'), '04/03 at 17:06:07.250');
  assert.equal(formatDate(findDates('2026-03-04 00:06:07')[0], PRESETS.monthDayYear, 'asWritten'), 'Mar 04, 2026 12:06:07 AM');
});

test('a typed format needs a part of a date, and has a limit', () => {
  assert.deepEqual(['DD/MM/YYYY', 'HH', '[at] mm', ...Object.values(PRESETS)].map(checkFormat).filter(Boolean), []);
  for (const wrong of ['', '   ', 'xx', '[YYYY]', 'YYYY'.padEnd(101)]) { assert.ok(checkFormat(wrong), JSON.stringify(wrong)); }
});

test('measures the time between dates, but not when only one has a zone', () => {
  const at = (s: string) => findDates(s)[0];
  assert.equal(timeBetween(at('2026-03-04T10:00:00Z'), at('2026-03-04T12:00:00+01:00')), 3_600_000);
  assert.equal(timeBetween(at('2026-03-04 10:00:01.250'), at('2026-03-04 10:00:00')), 1250);
  assert.equal(timeBetween(at('2026-03-04 10:00:00'), at('2026-03-04T10:00:00Z')), undefined);
});

test('describes a length of time with its two largest units', () => {
  const table: [number, string][] = [[0, '0ms'], [80, '80ms'], [1250, '1.25s'], [60_000, '1m'], [250_000, '4m 10s'], [3_600_000, '1h'], [97_200_000, '1d 3h'], [86_460_000, '1d']];
  for (const [ms, text] of table) { assert.equal(describeTime(ms), text); }
});

test('stays quick on odd long input', () => {
  for (const line of ['1'.repeat(300_000), '2026-'.repeat(60_000), 'Mar 4 '.repeat(50_000), '10:00:00 '.repeat(30_000), '1/2/'.repeat(75_000), '"ts":'.repeat(60_000)]) {
    const start = performance.now();
    findDates(line);
    guessOrder([line]);
    const took = performance.now() - start;
    assert.ok(took < 500, `${line.slice(0, 10)} took ${took.toFixed(0)} ms`);
  }
});
