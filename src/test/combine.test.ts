// Combining logs: names, times, zones and the order of lines. All logs here are made up.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { columnZone, combine, copiedLine, inFile, Member, showTime, sortKeys, timeLog } from '../combine';
import { findEntries } from '../entries';
import { columns, nameLogs, padColumns, rotationKey, rotationNumber } from '../logNames';
import { decode, splitLines } from '../sources';
import { allZones, instants, readMinutes, zoneReader, ZoneChoice, zoneUsesLetters } from '../zones';

const LONDON = 'Europe/London';
const CHANGED = new Date('2026-07-15T12:00:00Z');
const iso = (at: number): string => new Date(at).toISOString();

async function entries(lines: string[], changed = CHANGED) { return (await findEntries(lines, changed, undefined))!; }

async function log(name: string, lines: string[], more: Partial<Member> = {}): Promise<Member> {
  const found = await entries(lines);
  return { name, colour: 0, hidden: false, lines, starts: [0], entries: found.entries, leftOut: found.leftOut, guessedYear: found.guessedYear, ...more };
}

const times = async (lines: string[], choice?: ZoneChoice, computer = LONDON) => {
  const found = timeLog(await log('a', lines), choice, computer);
  return { ...found, at: found.instants.map(iso) };
};

// The 14 names that were worked out before this was built.
const NAMES: [string[], string[]][] = [
  [['/l/payments-api.log', '/l/payments-worker.log'], ['api', 'worker']],
  [['/x/uk/server.log', '/x/paris/server.log'], ['uk/server', 'paris/server']],
  [['/l/app.log'], ['app']],
  [['/l/prod-euw1-payments-api-7d9f8b6c5d-x2x9z_payments_payments-3f2a.log'], ['payments-api']],
  [['/l/prod-euw1-payments-api-7d9f8b6c5d-x2x9z_payments_payments-3f2a.log', '/l/prod-euw1-orders-api-66c9d7f8b-qq7lm_orders_orders-91bc.log'], ['payments-api', 'orders-api']],
  [['/l/prod-euw1-payments-api-7d9f8b6c5d-x2x9z_payments_payments-3f2a.log', '/l/prod-euw1-payments-api-7d9f8b6c5d-k4m8p_payments_payments-91bc.log'], ['api x2x9z', 'api k4m8p']],
  [['/l/nginx-access.log', '/l/nginx-error.log'], ['access', 'nginx-error']],
  [['/srv/nginx/access.log', '/srv/shop.log'], ['access', 'shop']],
  [['/l/catalina.2026-12-30.log'], ['catalina']],
  [['/l/u_ex261231.log'], ['u_ex']],
  [['/srv/nginx/error.log', '/srv/api.log'], ['nginx/error', 'api']],
  [['/a/logs/server.log', '/b/logs/server.log'], ['a/server', 'b/server']],
  [['/l/7f3c9a1e-2b4d-4c8a-9f10-1234567890ab.log', '/l/api.log'], ['log 1', 'api']],
  [['/l/MicrosoftIntuneManagementExtension.log', '/l/AgentExecutor.log'], ['MicrosoftIntu~', 'AgentExecutor']],
];
NAMES.forEach(([paths, names], i) => test(`name example ${i + 1}: ${names.join(', ')}`, () => assert.deepEqual(nameLogs(paths), names)));

test('rotated files are one log, and older ones have higher numbers', () => {
  const same = (...paths: string[]): number => new Set(paths.map(rotationKey)).size;
  assert.equal(same('/l/app.log', '/l/app.log.1', '/l/app.log.2.gz'), 1);
  assert.equal(same('/l/catalina.2026-12-30.log', '/l/catalina.2026-12-31.log'), 1);
  assert.equal(same('/l/u_ex261231.log', '/l/u_ex261230.log'), 1);
  assert.equal(same('/l/app.log', '/m/app.log'), 2);
  assert.equal(same('/l/web1.log', '/l/web2.log'), 2);
  assert.equal(same('/l/2026-12-30.log', '/l/2026-12-31.log'), 2);
  assert.deepEqual(['/l/app.log', '/l/app.log.2', '/l/app.log.1'].sort((a, b) => rotationNumber(b) - rotationNumber(a)), ['/l/app.log.2', '/l/app.log.1', '/l/app.log']);
});

test('a name never changes once given, and every name is different and at most 14 long', () => {
  const first = nameLogs(['/a/server.log']);
  assert.deepEqual(nameLogs(['/a/server.log', '/b/server.log'], first), ['server', 'b/server']);
  const many = nameLogs(['/a/service-with-a-very-long-name.log', '/b/service-with-a-very-long-name.log', '/c/c/x.log', '/c/c/x.txt', '/d/c/x.log']);
  assert.equal(new Set(many).size, many.length);
  assert.ok(many.every(n => n.length <= 14 && n), many.join());
});

test('bytes are read as UTF-8 or UTF-16, and binary is refused', () => {
  const text = 'one\ntwo é\n';
  for (const bytes of [Buffer.from(text), Buffer.from('\uFEFF' + text), Buffer.from('\uFEFF' + text, 'utf16le'), Buffer.from(text, 'utf16le'), Buffer.from('\uFEFF' + text, 'utf16le').swap16()]) {
    assert.equal(decode(bytes), text);
  }
  assert.equal(decode(Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0])), undefined);
  assert.deepEqual(splitLines('a\r\nb\rc\nd\n'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(splitLines('a\n\n'), ['a', '']);
});

test('an entry starts only where the log writes its time, not at a date in a stack trace or a message', async () => {
  const lines = [
    '2026-07-14 09:00:00 INFO started', '2026-07-14 09:00:01 ERROR failed', '    at check (a.js:1) since 2025-01-01 00:00:00', 'Caused by: token expired at 2025-01-01 00:00:00',
    '  notAfter: 2025-01-01 00:00:00', '2025-01-01T00:00:00Z is when it ran out', '2026-07-14 09:00:02 INFO again',
  ];
  assert.deepEqual((await entries(lines)).entries.map(e => e.line), [0, 1, 6]);
});

test('JSON is read by its key, whatever date the message holds', async () => {
  const lines = ['{"msg":"expires 2030-01-01T00:00:00Z","time":"2026-07-14T09:00:00Z"}', '{"time":"2026-07-14T09:00:01Z","msg":"ok"}'];
  assert.deepEqual((await times(lines)).at, ['2026-07-14T09:00:00.000Z', '2026-07-14T09:00:01.000Z']);
});

test('access logs, pods and syslog are read where they write their times', async () => {
  const access = ['203.0.113.7 - - [14/Jul/2026:09:00:00 +0100] "GET / HTTP/1.1" 200 1', '203.0.113.7 - sam [14/Jul/2026:09:00:01 +0100] "GET / HTTP/1.1" 200 1'];
  assert.deepEqual((await times(access)).at, ['2026-07-14T08:00:00.000Z', '2026-07-14T08:00:01.000Z']);
  const pod = ['2026-07-14T09:00:00.5Z stdout F 2026-07-14 11:00:00 ERROR inner time'];
  assert.deepEqual((await times(pod)).at, ['2026-07-14T09:00:00.500Z']);
  const syslog = await entries(['Jul 14 09:00:00 web app: one', 'Jul  4 09:00:01 web app: two']);
  assert.equal(syslog.entries.length, 2);
  assert.ok(syslog.guessedYear);
});

test('Configuration Manager entries take their time from their last line', async () => {
  const lines = [
    '<![LOG[first]LOG]!><time="17:06:13.2754550" date="7-14-2026" component="A" type="1">',
    '<![LOG[second, over', 'two lines]LOG]!><time="17:06:14.100-060" date="7-14-2026" component="A" type="1">',
  ];
  const found = await entries(lines);
  assert.deepEqual(found.entries.map(e => [e.line, e.date.month, e.date.day, e.date.second]), [[0, 7, 14, 13], [1, 7, 14, 14]]);
});

test('a log without dates is left out, with the reason', async () => {
  assert.equal((await entries(['17:06:07 INF started expiring 2030-01-01 00:00:00', '17:06:08 INF a', '17:06:09 INF b'])).leftOut, 'no date in its times');
  assert.equal((await entries(['hello', 'there'])).leftOut, 'no times');
  assert.equal((await entries(['', ' '])).leftOut, 'empty');
});

test('the time at the start of a line is squeezed away, with its brackets and zone, and nowhere else', async () => {
  const cut = async (line: string): Promise<string> => {
    const [entry] = (await entries([line])).entries;
    return entry.collapse ? line.slice(0, entry.collapse.start) + line.slice(entry.collapse.end) : line;
  };
  assert.equal(await cut('2026-07-14 09:00:00 BST INFO x'), 'INFO x');
  assert.equal(await cut('[2026-07-14 09:00:00 +01] LOG x'), '[2026-07-14 09:00:00 +01] LOG x'.replace('[2026-07-14 09:00:00 +01] ', ''));
  assert.equal(await cut('  2026-07-14T09:00:00.123Z x'), '  x');
  assert.equal(await cut('a - - [14/Jul/2026:09:00:00 +0000] "x"'), 'a - - [14/Jul/2026:09:00:00 +0000] "x"');
  assert.equal(await cut('2026-07-14 09:00:00 GET /x'), 'GET /x');
});

test('a written zone is exact, also +01 as Postgres writes it and letters with one meaning', async () => {
  const line = async (text: string): Promise<[string, string, boolean]> => {
    const found = await times([text], undefined, 'Asia/Tokyo');
    return [found.at[0], found.words, found.doubtful];
  };
  assert.deepEqual(await line('2026-07-14 09:00:00+02:00 x'), ['2026-07-14T07:00:00.000Z', 'zone in the log', false]);
  assert.deepEqual(await line('2026-07-14 09:00:00 +01 LOG: x'), ['2026-07-14T08:00:00.000Z', 'zone in the log', false]);
  assert.deepEqual(await line('2026-07-14 09:00:00 CEST x'), ['2026-07-14T07:00:00.000Z', 'zone in the log', false]);
  assert.deepEqual(await line('2026-07-14 09:00:00 AEST x'), ['2026-07-13T23:00:00.000Z', 'zone in the log', false]);
});

test('letters with several meanings are read the usual way, with a ? unless this computer uses them', async () => {
  const bst = ['2026-07-14 09:00:00 BST x'];
  assert.deepEqual([(await times(bst)).at[0], (await times(bst)).doubtful], ['2026-07-14T08:00:00.000Z', false]);
  assert.deepEqual([(await times(bst, undefined, 'Europe/Paris')).at[0], (await times(bst, undefined, 'Europe/Paris')).doubtful], ['2026-07-14T08:00:00.000Z', true]);
  assert.equal((await times(['2026-07-14 09:00:00 IST x'], undefined, 'Asia/Kolkata')).doubtful, false);
  assert.equal((await times(['2026-07-14 09:00:00 CST x'], undefined, 'America/Chicago')).at[0], '2026-07-14T15:00:00.000Z');
  // Dublin writes IST too, but an hour ahead and not five and a half.
  assert.equal(zoneUsesLetters('Europe/Dublin', 'IST', 330, 2026), false);
  assert.equal((await times(['Tue Jul 14 09:00:00 BST 2026 x'])).at[0], '2026-07-14T08:00:00.000Z');
});

test('letters nobody knows mean this computer and a ?, and the list says which', async () => {
  const found = await times(['2026-07-14 09:00:00 SGT x', '2026-07-14 09:00:01 SGT y']);
  assert.deepEqual([found.at[0], found.doubtful, found.words], ['2026-07-14T08:00:00.000Z', true, 'SGT not known, London assumed']);
});

test('without a zone this computer is assumed, until one is chosen', async () => {
  const lines = ['14/07/2026 10:31:07 x'];
  const found = await times(lines);
  assert.deepEqual([found.at[0], found.doubtful, found.words], ['2026-07-14T09:31:07.000Z', true, 'no zone in the log, London assumed']);
  const paris = await times(lines, { zone: 'Europe/Paris' });
  assert.deepEqual([paris.at[0], paris.doubtful, paris.words], ['2026-07-14T08:31:07.000Z', false, 'no zone in the log, read as Paris, your choice']);
  assert.equal((await times(lines, { zone: LONDON })).doubtful, false);
  assert.deepEqual((await times(lines, { minutes: 330 })).at, ['2026-07-14T05:01:07.000Z']);
});

test('the repeated hour is read as earlier until the clock goes back, and the skipped hour moves forward', async () => {
  const autumn = ['00:59:00', '01:10:00', '01:50:00', '01:05:00', '01:40:00', '02:10:00'].map(t => `2026-10-25 ${t} x`);
  assert.deepEqual((await times(autumn)).at.map(t => t.slice(11, 16)), ['23:59', '00:10', '00:50', '01:05', '01:40', '02:10']);
  assert.deepEqual((await times(['2026-03-29 01:30:00 x'])).at, ['2026-03-29T01:30:00.000Z']);
  assert.equal(instants(LONDON, Date.UTC(2026, 9, 25, 1, 30)).length, 2);
  assert.equal(instants(LONDON, Date.UTC(2026, 2, 29, 1, 30)).length, 0);
  assert.equal(zoneReader('Europe/Paris')(Date.UTC(2026, 0, 1, 12)), Date.UTC(2026, 0, 1, 11));
  assert.deepEqual(['+05:30', '-6', '+0100', 'x', '15:00'].map(readMinutes), [330, -360, 60, undefined, undefined]);
});

test('day or month first, and a missing year, are worked out for each log by itself', async () => {
  const uk = await entries(['03/04/2026 09:00:00 x', '25/04/2026 09:00:00 x']);
  const us = await entries(['03/04/2026 09:00:00 x', '04/25/2026 09:00:00 x']);
  assert.deepEqual([uk.entries[0].date.month, us.entries[0].date.month], [4, 3]);
  const unsettled = await log('a', ['03/04/2026 09:00:00 x']);
  const read = timeLog(unsettled, { zone: LONDON }, LONDON);
  assert.deepEqual([unsettled.entries[0].date.month, read.doubtful, read.words], [4, true, 'no zone in the log, read as London, your choice, read as day/month']);
  const old = await entries(['Dec 31 23:00:00 h a: x'], new Date('2027-01-02T00:00:00Z'));
  assert.deepEqual([old.entries[0].date.year, old.guessedYear], [2026, true]);
});

test('files merge by time, without reordering a file, and equal times keep the order of the list', async () => {
  const a = await log('a', ['banner', '2026-07-14T10:00:00Z a1', '  stack', '2026-07-14T10:00:05Z a2', '2026-07-14T10:00:03Z a3 written late']);
  const b = await log('b', ['2026-07-14T10:00:00Z b1', '2026-07-14T10:00:04Z b2']);
  const built = combine([a, b], LONDON);
  assert.deepEqual(built.text.split('\n'), [
    'banner', '2026-07-14T10:00:00Z a1', '  stack', '2026-07-14T10:00:00Z b1', '2026-07-14T10:00:04Z b2', '2026-07-14T10:00:05Z a2', '2026-07-14T10:00:03Z a3 written late',
  ]);
  assert.deepEqual(built.lines.map(l => [l.log, l.line, l.entry])[0], [0, 0, undefined]);
  assert.deepEqual(built.lines.slice(1, 4).map(l => [l.log, l.line, l.entry]), [[0, 1, 0], [0, 2, undefined], [1, 0, 0]]);
  assert.deepEqual(combine([{ ...a, hidden: true }, b], LONDON).lines.map(l => l.log), [1, 1]);
});

test('one stamp far ahead of the lines after it does not hold the rest of its file back', () => {
  const at = (minutes: number): number => Date.UTC(2026, 6, 14, 10, minutes);
  assert.deepEqual(sortKeys([at(0), at(600), at(1), at(2), at(3)]), [at(0), at(0), at(1), at(2), at(3)]);
  assert.deepEqual(sortKeys([at(600), at(1), at(2)]), [at(1), at(1), at(2)]);
  // A real gap, and a line written a little late, stay as they are.
  assert.deepEqual(sortKeys([at(0), at(600), at(601), at(599)]), [at(0), at(600), at(601), at(599)]);
});

test('the column shows one zone, pads nothing and makes up no digits', () => {
  const at = Date.UTC(2026, 6, 14, 8, 31, 7, 120), winter = Date.UTC(2026, 0, 14, 8);
  assert.equal(showTime(at, '12', false, LONDON, 'YYYY-MM-DD HH:mm:ssF Z'), '2026-07-14 09:31:07.12 +01:00');
  assert.equal(showTime(at, '', false, LONDON, 'YYYY-MM-DDTHH:mm:ssFZ'), '2026-07-14T09:31:07+01:00');
  assert.equal(showTime(winter, '', false, LONDON, 'HH:mm Z'), '08:00 Z');
  assert.equal(showTime(at, '', true, LONDON, 'HH:mm Z'), '08:31 Z');
  assert.deepEqual([columnZone(false, LONDON), columnZone(true, LONDON), columnZone(false, 'America/New_York')], ['London time', 'UTC', 'New York time']);
});

test('a line is copied without its own time and terminal codes, with hidden values as ***', () => {
  assert.equal(copiedLine('2026-07-14 \x1b[31mpassword=abc\x1b[0m end', [{ start: 25, end: 28 }], { start: 0, end: 11 }).text, 'password=*** end');
  assert.equal(copiedLine('a secret', [{ start: 2, end: Number.MAX_SAFE_INTEGER }], undefined).text, 'a ***');
  assert.equal(copiedLine('10:00 x', [{ start: 0, end: 5 }], { start: 0, end: 6 }).text, '*** x');
  assert.deepEqual(inFile([0, 10, 25], 12), { file: 1, line: 3 });
});

test('morning and afternoon, and summer and winter letters, are one way of writing the time', async () => {
  const at = (hour: number, half: string, i: number): string => `7/14/2026 ${hour}:${String(i % 60).padStart(2, '0')}:00 ${half} x`;
  const day = [...Array.from({ length: 210 }, (_, i) => at(9, 'AM', i)), at(1, 'PM', 0), at(2, 'PM', 0)];
  assert.equal((await entries(day)).entries.length, 212);
  const change = [...Array.from({ length: 210 }, () => 'Sun Oct 25 00:30:00 BST 2026 x'), 'Sun Oct 25 01:30:00 GMT 2026 y'];
  assert.equal((await entries(change)).entries.length, 211);
});

test('a missing year is said also where the line has other runs of four digits', async () => {
  assert.ok((await entries(['I0714 09:00:00.123456 1 a.go:1] x'])).guessedYear);
  assert.ok((await entries(['Jul 14 09:00:00.123456 web app: x'])).guessedYear);
  assert.ok(!(await entries(['2026-07-14 09:00:00 x'])).guessedYear);
  assert.ok(!(await entries(['1767225600.123 12 203.0.113.7 TCP_MISS/200 1 GET x'])).guessedYear);
});

test('JSON from Serilog and MongoDB is read by its own key', async () => {
  for (const line of ['{"@t":"2026-07-14T09:00:00Z","@m":"x"}', '{"t":{"$date":"2026-07-14T09:00:01Z"},"msg":"y"}']) {
    assert.equal((await entries([line, line])).entries.length, 2, line);
  }
});

test('words inside brackets are not counted, and other ways of writing with a fair share count too', async () => {
  const threads = ['[main] 2026-07-14 09:00:00 a', '[pool 1 thread 2] 2026-07-14 09:00:02 b', '[main] 2026-07-14 09:00:03 a'];
  assert.equal((await entries(threads)).entries.length, 3);
  const banner = [...Array.from({ length: 250 }, () => '2026-07-14 09:00:00 banner'), ...Array.from({ length: 100 }, () => 'INFO 2026-07-14T09:00:01 main')];
  assert.equal((await entries(banner)).entries.length, 350);
  const odd = [...Array.from({ length: 30 }, () => '2026-07-14 09:00:00 x'), ...Array.from({ length: 3 }, () => 'saw it on 2026-07-14 09:00:01 x')];
  assert.equal((await entries(odd)).unread, true);
  assert.match(timeLog(await log('a', odd, { unread: true }), undefined, LONDON).words, /some lines have times that aren't read/);
});

test('a log whose lines have times without dates is left out, wherever the time stands', async () => {
  const msi = ['=== Verbose logging started: 04/03/2026  17:06:07 ===', ...Array.from({ length: 30 }, () => 'MSI (c) (7C:D8) [17:06:07:255]: x')];
  assert.equal((await entries(msi)).leftOut, 'no date in its times');
  const shell = ['**********', 'Start time: 20260304170607', ...Array.from({ length: 30 }, () => 'PS C:\\shop> Get-Service')];
  assert.equal((await entries(shell)).leftOut, 'only a few of its lines have a time');
  assert.equal((await entries(['26-07-2026_09:00 ran', '26-07-2026_09:01 ran'])).leftOut, "its times are written in a way that isn't read");
});

test('day or month first is settled by all the lines of a file', async () => {
  const lines = [...Array.from({ length: 1100 }, () => '04/03/2026 10:00:00 x'), '04/12/2026 10:00:00 x', '04/13/2026 10:00:00 x'];
  assert.deepEqual((await entries(lines)).entries.slice(-3).map(e => e.date.month), [4, 4, 4]);
});

test('a step back of ten minutes in the repeated hour is the second pass, and a stray stamp is not', async () => {
  const utc = async (lines: string[]): Promise<string[]> => (await times(lines)).at.map(t => t.slice(11, 16));
  assert.deepEqual(await utc(['2026-10-25 01:40:00 x', '2026-10-25 01:20:00 y']), ['00:40', '01:20']);
  assert.deepEqual(await utc(['2026-10-25 01:40:00 x', '2026-10-25 01:35:00 y']), ['00:40', '00:35']);
  assert.equal((await utc(['2026-10-25 00:30:00 a', '2027-10-25 00:30:00 b', '2026-10-25 01:10:00 c']))[2], '00:10');
  const unsure = await times(['2026-10-25 01:10:00 x', '2026-10-25 01:20:00 y'], { zone: LONDON });
  assert.ok(unsure.doubtful && unsure.words.includes('starts in the repeated hour'));
});

test('GMT+01:00, UTC+2 and +02 with no space are read, and a year that begins ahead of this computer', async () => {
  for (const line of ['2026-07-14 09:00:00 GMT+01:00 a', '2026-07-14 10:00:00 UTC+2 a', '2026-07-14 09:00:00.000+01 a']) {
    assert.deepEqual((await times([line])).at, ['2026-07-14T08:00:00.000Z'], line);
  }
  const jan = await entries(['Jan  1 00:49:38 host app: a'], new Date('2026-12-31T23:49:39Z'));
  assert.equal(jan.entries[0].date.year, 2027);
});

test('more JSON keys, journald, basic ISO, no seconds, old MySQL and Spark are read', async () => {
  for (const line of [
    '{"eventTime":"2026-07-14T09:00:00Z"}', '{"asctime":"2026-07-14 09:00:00,123"}', '{"TimeGenerated":"2026-07-14T09:00:00Z"}',
    '{"__REALTIME_TIMESTAMP":"1784019600000000","MESSAGE":"x"}', '20260714T090000.123Z INFO a', '2026-07-14 09:00 INFO a', '260714  9:00:00 x', '26/07/14 09:00:00 INFO x',
  ]) {
    const found = await entries([line, line]);
    assert.equal(found.leftOut, undefined, line);
    assert.deepEqual([found.entries[0].date.year, found.entries[0].date.month, found.entries[0].date.day], [2026, 7, 14], line);
  }
});

test('a chosen zone never moves a time whose zone is written or whose letters are sure', async () => {
  for (const line of ['2026-07-14 09:00:00 BST a', '2026-07-14 09:00:00+01:00 a', '2026-07-14 10:00:00 CEST a']) {
    const found = await times([line], { zone: 'Europe/Paris' });
    assert.deepEqual([found.at[0], found.changeable, found.words.includes('no zone')], ['2026-07-14T08:00:00.000Z', false, false], line);
  }
  // BST seen from a computer in Paris is in doubt, so there the choice counts, and the way back is what the log says.
  const doubt = await times(['2026-07-14 09:00:00 BST a'], { zone: 'Europe/Paris' }, 'Europe/Paris');
  assert.deepEqual([doubt.at[0], doubt.short, doubt.changeable, doubt.assumes], ['2026-07-14T07:00:00.000Z', 'Paris, set by you', true, false]);
});

test('the row says the zone first and short, and the doubtful thing before the sure one', async () => {
  const short = async (lines: string[], choice?: ZoneChoice): Promise<string> => (await times(lines, choice)).short;
  assert.equal(await short(['2026-07-14 09:00:00Z a']), 'from the log');
  assert.equal(await short(['2026-07-14 09:00:00 a']), 'London assumed');
  assert.equal(await short(['2026-07-14 09:00:00 a'], { zone: 'Europe/Paris' }), 'Paris, set by you');
  assert.equal(await short(['2026-07-14 09:00:00 BST a']), 'BST read as +01:00');
  assert.equal(await short(['2026-07-14 09:00:00 MSK a']), 'MSK? London assumed');
  assert.equal(await short(['03/04/2026 09:00:00+01:00 a']), 'day/month?, from the log');
});

test('the day order from the settings settles it, and the tooltip says so', async () => {
  const lines = ['03/04/2026 09:00:00Z a'];
  const found = (await findEntries(lines, CHANGED, 'monthFirst'))!;
  const read = timeLog({ lines, starts: [0], ...found }, undefined, LONDON);
  assert.deepEqual([found.entries[0].date.month, read.doubtful, read.words], [3, false, 'zone in the log, read as month/day, as simpleLogViewer.dateOrder says']);
});

test('with every log unticked the tab says so', async () => {
  const built = combine([await log('a', ['2026-07-14T09:00:00Z x'], { hidden: true })], LONDON);
  assert.deepEqual([built.text, built.lines.length], ['All logs are unticked. Tick one in Log Counts.', 0]);
});

test('a file named by its date keeps it, and wide characters take two columns', () => {
  assert.deepEqual(nameLogs(['/a/2026-07-14.log', '/a/20260715.log']), ['2026-07-14', '20260715']);
  assert.deepEqual(['ab', '\u670D\u52A1', '\u{1F525}x', 'e\u0301'].map(columns), [2, 4, 3, 1]);
  assert.equal(columns(padColumns('\u670D', 6)), 6);
});

test('current spellings of zones and UTC can be found', () => {
  for (const zone of ['UTC', 'Asia/Kolkata', 'Europe/Kyiv', 'Asia/Kathmandu', 'Asia/Ho_Chi_Minh', 'Asia/Yangon']) { assert.ok(allZones().includes(zone), zone); }
});

test('names lose characters that cannot be seen, are cut between characters and stay within 14', () => {
  for (const path of ['/a/\u202Egnp.log', '/a/x\u0007y\ny.log', '/a/\u200B.log', '/a/\u3000.log', '/a/\t.log']) {
    const [name] = nameLogs([path]);
    assert.ok(name.trim() && !/[\p{Cc}\p{Cf}]/u.test(name), JSON.stringify(name));
  }
  assert.doesNotMatch(nameLogs(['/a/abcdefghijkl\u{1F600}zz.log'])[0], /[\uD800-\uDFFF](?![\uDC00-\uDFFF])/u);
  assert.ok(Math.max(...nameLogs(Array<string>(110).fill('/a/abcdefghijklmn.log')).map(n => n.length)) <= 14);
});

test('all the digits order the lines, and the column shows three', async () => {
  const built = combine([await log('a', ['2026-07-14T09:00:00.000900Z later']), await log('b', ['2026-07-14T09:00:00.000100Z first'])], LONDON);
  assert.ok(built.text.startsWith('2026-07-14T09:00:00.000100Z'));
  assert.equal(showTime(Date.UTC(2026, 6, 14, 8), '123999999', false, LONDON, 'HH:mm:ssF'), '09:00:00.123');
});

test('five wrong stamps in a row do not hold the rest of a file back', () => {
  const at = (minutes: number): number => Date.UTC(2026, 6, 14, 10, minutes);
  const keys = sortKeys([at(0), at(600), at(601), at(602), at(603), at(604), at(1), at(2), at(3)]);
  assert.deepEqual(keys, [0, 0, 0, 0, 0, 0, 1, 2, 3].map(at));
});
