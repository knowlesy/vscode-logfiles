import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CleanLine } from '../ansi';
import { findDates, guessOrder } from '../dates';
import { findLevel } from '../levels';
import { LOG_TYPES, LogType, recognise } from '../logTypes';
import { SecretFinder } from '../secrets';
import { combine, Member } from '../combine';
import { readWindow } from '../combinedSecrets';
import { findEntries } from '../entries';
import { nameLogs } from '../logNames';
import { splitLines } from '../sources';
import { ZoneChoice } from '../zones';

const FOLDER = join(__dirname, '../../examples/logs');
const read = (name: string): string[] => readFileSync(join(FOLDER, name), 'utf8').trimEnd().split('\n');

/** What each example is, and whether this kind of log has levels. */
const EXAMPLES: Record<string, [LogType, boolean]> = {
  'access.log': ['access', true], 'apache-error.log': ['apache', true], 'apt-history.log': ['apt', false], 'audit.log': ['audit', false],
  'aws-load-balancer.log': ['aws', true], 'catalina.log': ['tomcat', true], 'colours.log': ['iso', true], 'dmesg.log': ['dmesg', false],
  'dotnet.log': ['dotnet', true], 'envoy-access.log': ['envoy', true], 'events.log': ['json', true], 'fluent-bit.log': ['fluentbit', true],
  'github-actions.log': ['ci', true], 'go.log': ['go', true], 'helm.log': ['logfmt', true], 'helm3-debug.log': ['helm', true],
  'installer-msi.log': ['msi', false], 'intune.log': ['cmtrace', true], 'jenkins-build.log': ['jenkins', true], 'kubelet.log': ['klog', true],
  'kubernetes-pod.log': ['pod', true], 'maven.log': ['bracketed', true], 'mixed-dates.log': ['plain', true], 'msbuild.log': ['msbuild', true],
  'nginx-error.log': ['nginx', true], 'npm-debug.log': ['npm', true], 'octopus.log': ['octopus', true], 'powershell-transcript.txt': ['powershell', true],
  'redis.log': ['redis', true], 'ruby.log': ['ruby', true], 'secrets.log': ['iso', true], 'serilog.log': ['serilog', true], 'shop.log': ['log4j', true],
  'squid.log': ['squid', true], syslog: ['syslog', true], 'telegraf.log': ['telegraf', true], 'terraform.log': ['hashicorp', true],
  'traefik.log': ['zerolog', true], 'unclear-dates.log': ['plain', true], 'vscode.log': ['vscode', true], 'zabbix-server.log': ['zabbix', false],
};

test('every example is known, long enough and recognised', () => {
  assert.deepEqual(readdirSync(FOLDER).sort(), Object.keys(EXAMPLES).sort());
  for (const [name, [type, hasLevels]] of Object.entries(EXAMPLES)) {
    const lines = read(name).map(line => new CleanLine(line).text);
    assert.ok(lines.length >= 200 && lines.length <= 600, `${name} has ${lines.length} lines`);
    assert.equal(recognise(lines).type, type, name);
    const levels = new Set(lines.map(line => findLevel(line, type)?.level));
    // Redis has warnings, but no errors.
    if (hasLevels) { assert.ok(levels.has('warning') && (levels.has('error') || type === 'redis'), `${name} has warnings and errors`); }
  }
});

test('each type that was added has an example', () => {
  const shown = new Set(Object.values(EXAMPLES).map(([type]) => type));
  assert.deepEqual((Object.keys(LOG_TYPES) as LogType[]).filter(type => !shown.has(type)), ['windows', 'python']);
});

test('the examples still show what they are for', () => {
  assert.equal(read('shop.log')[5].trim(), 'at loadOrder (src/orders.js:4:11)');
  assert.equal(guessOrder(read('unclear-dates.log')), undefined);
  // 04/04/2026 is the same both ways.
  assert.ok(read('unclear-dates.log').every(line => { const [{ doubt, day, month }] = findDates(line); return doubt === 'order' || day === month; }));
  assert.equal(guessOrder(read('mixed-dates.log')), 'dayFirst');
  const secret = read('secrets.log').filter(line => /made[-.]up/.test(line)), finder = new SecretFinder({ secrets: true, emails: false, ips: false });
  assert.ok(secret.length >= 100);
  for (const line of secret) {
    const [spans] = finder.find([line]).spans;
    assert.ok(!/made[-.]up/.test([...spans].reverse().reduce((text, { start, end }) => text.slice(0, start) + text.slice(end), line)), line);
  }
});

test('the logs to combine tell one story, in the right order only with Paris time for the Paris log', async () => {
  const folder = join(__dirname, '../../examples/combine');
  const files = readdirSync(folder).filter(f => f.endsWith('.log'));
  const names = nameLogs(files.map(f => join(folder, f)));
  assert.deepEqual([...names].sort(), ['access', 'card-paris', 'checkout-uk', 'payments-api']);
  const members: Member[] = [];
  for (const [i, file] of files.entries()) {
    const lines = splitLines(readFileSync(join(folder, file), 'utf8'));
    assert.ok(lines.length >= 200 && lines.length <= 600, `${file}: ${lines.length} lines`);
    const found = (await findEntries(lines, new Date('2026-07-14T12:00:00Z'), undefined))!;
    assert.equal(found.leftOut, undefined);
    members.push({ name: names[i], colour: i, hidden: false, lines, starts: [0], entries: found.entries, guessedYear: found.guessedYear });
  }
  const story = (choice?: ZoneChoice): string[] => {
    const built = combine(members.map(m => (m.name === 'card-paris' ? { ...m, choice } : m)), 'Europe/London');
    return built.text.split('\n').flatMap((text, i) => (/4411/.test(text) && !/^\s|^Caused/.test(text) ? [members[built.lines[i].log].name] : []));
  };
  assert.deepEqual(story({ zone: 'Europe/Paris' }), ['checkout-uk', 'access', 'payments-api', 'card-paris', 'card-paris', 'payments-api', 'checkout-uk']);
  assert.equal(story().slice(-2).join(), 'card-paris,card-paris');
  const built = combine(members, 'Europe/London');
  const found = readWindow(new SecretFinder({ secrets: true, emails: true, ips: false }), built.lines, members, { first: 0, last: built.lines.length - 1 });
  const shown = built.text.split('\n').map((text, i) => [...found.spans.get(i)!].reverse().reduce((t, s) => t.slice(0, s.start) + '***' + t.slice(s.end), text)).join('\n');
  assert.doesNotMatch(shown, /made-up|TUFERS|QUxTTy/);
  const dated = readFileSync(join(folder, 'no-dates/router.log'), 'utf8');
  assert.equal((await findEntries(splitLines(dated), new Date(), undefined))!.leftOut, 'no date in its times');
});
