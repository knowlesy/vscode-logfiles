import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { findDates } from '../dates';
import { findParts } from '../highlight';
import { findLevel } from '../levels';
import { LOG_TYPES, LogType, looksLikeLog, recognise } from '../logTypes';

const SAMPLES: Record<Exclude<LogType, 'plain'>, string[]> = {
  json: ['{"level":"info","time":1772643967250,"msg":"a"}', '{"level":50,"msg":"b"}', '{"ts":"x"}'],
  access: ['192.0.2.7 - bob [04/Mar/2026:17:06:07 +0000] "GET / HTTP/1.1" 200 512', '2001:db8::1 - - [04/Mar/2026:17:06:08 +0000] "GET /a HTTP/1.1" 500 -', 'host.test:80 192.0.2.7 - - [04/Mar/2026:17:06:08 +0000] "GET /a HTTP/1.1" 404 1'],
  klog: ['I0304 17:06:07.123456       1 main.go:42] Starting', 'E0304 17:06:08.123456       1 a.go:1] Failed', 'W0304 17:06:08.123456  1 a.go:1] Hm'],
  syslog: ['Mar  4 17:06:07 web1 sshd[123]: Accepted', '<34>1 2026-03-04T17:06:07Z web1 app - - x', '2026-03-04T17:06:07.1+00:00 web1 cron[1]: x'],
  windows: ['2026-03-04 17:06:07, Info                  CBS    Starting', '2026-03-04 17:06:08, Error                 CSI    x', '#Software: Microsoft Internet Information Services 10.0'],
  python: ['2026-03-04 17:06:07,123 - app.db - INFO - Connected', 'WARNING:root:Careful', '2026-03-04 17:06:07,123 app ERROR x'],
  log4j: ['2026-03-04 17:06:07.123 [main] INFO  c.e.App - Started', '2026-03-04 17:06:07,123 ERROR [main] App - x', '2026-03-04T17:06:07.123  INFO 1 --- [main] c.e.App : x'],
  apache: ['[Wed Mar 04 17:06:07.123456 2026] [core:error] [pid 42:tid 7] [client 192.0.2.7:5000] Cannot read /srv/www/a.ico', '[Wed Mar 04 17:06:08 2026] [notice] Resuming normal operations'],
  apt: ['Start-Date: 2026-03-04  17:06:07', 'Commandline: apt-get install -y shop-tools', 'Install: shop-tools:amd64 (1.2-3)', 'End-Date: 2026-03-04  17:06:09'],
  aws: [
    'https 2026-03-04T17:06:07.123456Z app/shop/0123456789abcdef 192.0.2.7:5000 198.51.100.9:80 0.001 0.020 0.000 502 502 90 120 "GET https://shop.example.com:443/ HTTP/1.1"',
    `${'ab01'.repeat(16)} shop-files [04/Mar/2026:17:06:07 +0000] 192.0.2.7 - 1A2B REST.GET.OBJECT a.png "GET /a.png HTTP/1.1" 200 - 512`,
    '2 123456789012 eni-0a1b2c3d 192.0.2.7 198.51.100.9 5000 443 6 10 840 1772643967 1772644027 ACCEPT OK',
    'START RequestId: 7d2f1c0a-5b6e-4c3d-9a8b-0c1d2e3f4a5b Version: $LATEST', '2026-03-04T17:06:07.123Z\t7d2f1c0a-5b6e-4c3d-9a8b-0c1d2e3f4a5b\tERROR\tNo order',
  ],
  ci: ['2026-03-04T17:06:07.1234567Z ##[group]Run make', '2026-03-04T17:06:08.1234567Z ##[error]Process completed with exit code 2.', '2026-03-04T17:06:09.123456Z 00O Running with a runner'],
  cmtrace: ['<![LOG[Checking for the app.]LOG]!><time="17:06:07.1234567" date="3-4-2026" component="Shop" context="" type="1" thread="4" file="">', '<![LOG[No token.]LOG]!><time="17:06:08.1234567" date="3-4-2026" component="Shop" context="" type="3" thread="4" file="">'],
  dotnet: ['info: Shop.Orders.Worker[14]', 'fail: Shop.Orders.Worker[5]', 'dbug: Shop.Cache`1[0]'],
  envoy: ['[2026-03-04T17:06:07.123Z] "GET /orders HTTP/1.1" 503 UH no_healthy_upstream - "-" 0 19 0 - "-" "shop/1.0"', '[2026-03-04 17:06:07.123][1][warning][main] [source/a.cc:42] low on memory'],
  fluentbit: ['[2026/03/04 17:06:07.123] [ info] [storage] ready', '[2026/03/04 17:06:08.123] [error] [output:http:0] no connection'],
  go: ['2026/03/04 17:06:07 starting worker: id=1', '2026/03/04 17:06:07.123456 done', '2026/03/04 17:06:08 [WARN] slow plugin'],
  hashicorp: ['2026-03-04T17:06:07.123Z [INFO]  agent: ready', '2026-03-04T17:06:08.123+0100 [ERROR] core: request error: path=orders', '    2026-03-04T17:06:09.123Z [DEBUG] agent: found plugin: name=shop'],
  helm: ['install.go:225: 2026-03-04 17:06:07.123456 +0000 UTC m=+0.01 [debug] reading the chart', 'client.go:42: [debug] creating 3 resource(s)'],
  jenkins: ['Started by user Sam', 'Running in Durability level: MAX_SURVIVABILITY', '[Pipeline] Start of Pipeline', '[Pipeline] node', '+ make', 'done'],
  pod: ['2026-03-04T17:06:07.123456789Z stdout F Shop started', '2026-03-04T17:06:08.123456789+01:00 stderr P part of a long li'],
  bracketed: ['[INFO] Scanning for projects', '[WARNING] An old plugin', '[ERROR] plugin/errors: 2 shop.example.com. A: no route to host'],
  audit: ['type=USER_CMD msg=audit(1772643967.123:42): pid=1 uid=0 res=success', 'node=web1 type=PROCTITLE msg=audit(1772643968.123:43): proctitle="bash"'],
  dmesg: ['[    0.000000] Linux version 6.1.0', '[ 1234.567890] usb 1-1: new device', '[12345.678901] eth0: link up'],
  logfmt: ['level=DEBUG msg="checking the new pods" total=3', 'time="2026-03-04T17:06:07Z" level=info msg="Starting" port=8080', 'logger=settings t=2026-03-04T17:06:07.123456789Z level=error msg="no \\"file\\"" x=1', 'ts=2026-03-04T17:06:07Z caller=main.go:1 msg=ready'],
  msbuild: ['Build started 3/4/2026 5:06:07 PM.', 'Project "C:\\src\\shop.csproj" on node 1 (default targets).', 'C:\\src\\a.cs(4,2): error CS1002: ; expected [C:\\src\\shop.csproj]', 'Build FAILED.'],
  nginx: ['2026/03/04 17:06:07 [error] 42#7: *1 open() "/srv/www/a.ico" failed (2: No such file or directory), client: 192.0.2.7', '2026/03/04 17:06:08 [notice] 1#1: start worker processes'],
  npm: ['0 verbose cli /usr/bin/node /usr/bin/npm', '1 info using npm@11.0.0', '2 silly config load:file:/etc/npmrc', '3 http fetch GET 200 https://registry.example.com/shop 90ms', '4 error code ENOENT'],
  octopus: [
    '2026-03-04 17:06:07.1234   2096     16  INFO  The server is starting', '2026-03-04 17:06:08.1234   2096     16 ERROR  Error executing job "Tidy"', 'Task status:    Failed',
    '17:06:07   Verbose  |   Looking for a worker', '17:06:08   Fatal    |   A step failed',
  ],
  powershell: ['**********************', 'Windows PowerShell transcript start', 'Start time: 20260304170607', 'Username: SHOP\\sam', 'PS C:\\> Get-Date', 'anything at all'],
  redis: ['1:M 04 Mar 2026 17:06:07.123 * Ready to accept connections', '42:S 04 Mar 2026 17:06:08.123 # Connection lost', '[42] 04 Mar 17:06:09.123 - Accepted 192.0.2.7:5000'],
  ruby: ['I, [2026-03-04T17:06:07.123456 #42]  INFO -- : Started', 'E, [2026-03-04T17:06:08.123456 #42] ERROR -- shop: Failed'],
  serilog: ['[17:06:07 INF] Shop is open on http://localhost:5000', '[17:06:08 WRN] Slow', '2026-03-04 17:06:09.123 +00:00 [ERR] Failed'],
  squid: ['1772643967.123   5006 192.0.2.7 TCP_MISS/200 1976 GET http://shop.example.com/ sam DIRECT/198.51.100.9 text/html', '1772643968.123     12 192.0.2.7 TCP_DENIED/403 214 CONNECT shop.example.com:443 - NONE/- -'],
  telegraf: ['2026-03-04T17:06:07Z I! Loading config: /etc/telegraf.conf', '2026-03-04T17:06:08Z E! [inputs.cpu] no data'],
  tomcat: ['04-Mar-2026 17:06:07.123 INFO [main] org.example.Shop.start Server startup in 42 ms', '04-Mar-2026 17:06:08.123 SEVERE [http-1] org.example.Shop.run Failed'],
  vscode: ['2026-03-04 17:06:07.123 [info] Window opened for shop', '2026-03-04 17:06:08.123 [warning] An extension is slow', '2026-03-04 17:06:09.123 [error] Error: no such file'],
  msi: ['=== Verbose logging started: 04/03/2026  17:06:07  Build type: SHIP UNICODE 5.00.10011.00  Calling process: C:\\Windows\\System32\\msiexec.exe ===', 'MSI (s) (2A:10) [17:06:07:123]: Reading the package', 'Action start 17:06:08: INSTALL.'],
  zabbix: ['  6329:20260304:170607.123 Starting Zabbix Server.', '16330:20260304:170608.123 SNMP monitoring: YES'],
  zerolog: ['2026-03-04T17:06:07Z INF shop.go:42 > Starting version=1.2.3', '2026-03-04T17:06:08Z ERR error="no such file"', '2026-03-04T17:06:09+01:00 WRN Loading: slow'],
  iso: ['2026-03-04T17:06:07Z started', '[2026-03-04 17:06:08] going', '2026-03-04 17:06:09 INFO done'],
};

/** Known by their first lines, because the rest can be anything. */
const TITLED = ['jenkins', 'msbuild', 'powershell'];

test('recognises each kind of log', () => {
  for (const [type, lines] of Object.entries(SAMPLES)) {
    assert.equal(recognise(lines).type, type);
    for (const line of TITLED.includes(type) ? [] : lines) { assert.equal(recognise([line]).type, type, line); }
    assert.equal(looksLikeLog([...lines, ...lines]), true, type);
  }
});

const repeat = (count: number, line: (i: number) => string): string[] => Array.from({ length: count }, (_, i) => line(i));

test('a JSON line that is too long to read whole is still JSON', () => {
  for (const length of [400, 490, 500, 900]) { assert.equal(recognise([`{"level":"info","msg":"${'x'.repeat(length)}"}`]).type, 'json'); }
});

test('one odd dated line does not change the type', () => {
  assert.equal(recognise([...repeat(10, i => `2026-03-04 17:06:07.12${i} [main] INFO  c.e.App - Step ${i}`), '2026-03-04 17:06:08 something else']).type, 'log4j');
  assert.equal(recognise([...repeat(3, i => `2026-03-04 17:06:07.12${i} [main] INFO  c.e.App - Step ${i}`), ...repeat(10, i => `2026-03-04 17:06:08 step ${i}`)]).type, 'iso');
});

test('the headers of a W3C log decide, however many lines follow', () => {
  const headers = ['#Software: Microsoft Internet Information Services 10.0', '#Version: 1.0', '#Date: 2026-03-04 17:06:07', '#Fields: date time c-ip cs-method cs-uri-stem sc-status'];
  assert.equal(recognise([...headers, ...repeat(50, () => '2026-03-04 17:06:07 192.0.2.7 GET /a 200')]).type, 'windows');
  assert.equal(recognise(['#Version: 1.0', '#Fields: date time x-edge-location', ...repeat(50, () => '2026-03-04\t17:06:07\tLHR1')]).type, 'windows');
});

test('a CI job is known by its markers, and other logs do not become one', () => {
  const steps = repeat(20, i => `2026-03-04T17:06:07.1234567Z Step ${i}`);
  assert.equal(recognise(steps).type, 'iso');
  assert.equal(recognise(['2026-03-04T17:06:07.1234567Z ##[group]Run make', ...steps]).type, 'ci');
});

test('ordinary files are not taken for one of the short formats', () => {
  const files = {
    env: ['SHOP_PORT=8080', 'LOG_LEVEL=info', 'NAME="My shop"', 'level=info'], ini: ['[shop]', 'level = info', 'time = 10'], list: ['1. Buy milk', '2 eggs', '3 error messages to look at', '4 pans'],
    prose: ['info: call Bob', 'warn: the dog bites', 'Install: see below'], markdown: ['# Shop', '#Fields: name', '**********************', 'Start: now'], csv: ['1,2,3', '4,5,6', '7,8,9'],
    checklist: ['[x] milk', '[ ] eggs', '[INFORMAL] note'], numbers: ['[ 1.5] a', '1772643967 b', '12:30 lunch | cafe'],
  };
  for (const [name, lines] of Object.entries(files)) { assert.equal(looksLikeLog(lines), false, name); }
});

test('every type can be chosen from the list by name', () => {
  assert.equal(new Set(Object.values(LOG_TYPES)).size, Object.keys(LOG_TYPES).length);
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

test('finds levels where each kind of log writes them', () => {
  const table: [string, string | undefined, string?][] = [
    ['2026-03-04T17:06:07Z INF started', 'info'], ['[17:06:07 WRN] slow', 'warning'], ['[17:06:07 DBG] x', 'debug'], ['[17:06:07 VRB] x', 'trace'], ['2026-03-04 17:06:07.123 +00:00 [FTL] x', 'fatal'],
    ['2026-03-04T17:06:07Z TRC x', 'trace'], ['2026-03-04T17:06:07Z PNC x', 'fatal'], ['2026/03/04 17:06:07.123\tinfo\tadmin\tstarted', 'info'], ['2026-03-04T17:06:07.123+0100\terror\ta.go:1\tx', 'error'],
    ['2026-03-04T17:06:07Z W! slow', 'warning'], ['2026-03-04T17:06:07Z D! x', 'debug'], ['[Wed Mar 04 17:06:07.123456 2026] [core:error] [pid 1] x', 'error'], ['[Wed Mar 04 17:06:07 2026] [ssl:warn] x', 'warning'],
    ['[2026/03/04 17:06:07.123] [ info] ready', 'info'], ['[salt.minion:1][WARNING ][42] x', 'warning'], ['fail: Shop.Orders[5]', 'error'], ['trce: Shop.Orders[5]', 'trace'], ['dbug: Shop.Orders[5]', 'debug'],
    ['a.cs(4,2): error CS1002: ; expected', 'error'], ['a.cs(4,2): warning CS0168: x', 'warning'], ['17:06:07   Fatal    |   A step failed', 'fatal'], ['17:06:07   Verbose  |   x', 'trace'],
    ['1:M 04 Mar 2026 17:06:07.123 # low memory', 'warning'], ['1:M 04 Mar 2026 17:06:07.123 * ready', 'info'], ['1:M 04 Mar 2026 17:06:07.123 - x', 'debug'], ['1:M 04 Mar 2026 17:06:07.123 . x', 'debug'],
    ['{"t":{"$date":"2026-03-04T17:06:07.123+00:00"},"s":"W",  "c":"NETWORK",  "id":1}', 'warning'], ['2026-03-04 17:06:07.123 UTC [42] LOG:  ready', 'info'], ['2026-03-04 17:06:07.123 UTC [42] ERROR:  no table', 'error'],
    ['2026-03-04T17:06:07.123456Z 0 [Note] [MY-010116] x', 'info'], ['2026-03-04T17:06:07.123456Z 0 [System] [MY-010116] x', 'info'], ['2026-03-04 17:06:07 0 [ERROR] x', 'error'],
    [SAMPLES.cmtrace[0], 'info'], [SAMPLES.cmtrace[1], 'error'], [SAMPLES.envoy[0], 'error'], ['[2026-03-04T17:06:07.123Z] "GET /a HTTP/1.1" 404 NR 0 0', 'warning'], [SAMPLES.aws[0], 'error'], [SAMPLES.squid[1], 'warning'], [SAMPLES.squid[0], undefined],
    ['2026-03-04T17:06:07.123456789Z E0304 17:06:07.123456       1 a.go:1] x', 'error'], ['2026-03-04T17:06:07.123456789Z stderr F W0304 17:06:07.123456       1 a.go:1] x', 'warning'],
    ['4 error code ENOENT', 'error', 'npm'], ['2 silly config', 'trace', 'npm'], ['3 http fetch GET 200', 'info', 'npm'], ['0 verbose cli', 'trace', 'npm'], ['1 warn old', 'warning', 'npm'],
    // Ordinary text
    ['4 error messages', undefined], ['INF is infinity', undefined], ['x = INF', undefined], ['the call may fail: Bob is out', undefined], ['fail: try again', undefined], ['I! am here', undefined],
    ['a\tinfo\tb', undefined], ['Log: Bob', undefined], ['[system] x', undefined], ['http://example.com', undefined], ['timing is everything', undefined], ['see [core:errors]', undefined], ['Note: buy milk', undefined], ['an error CS1002 was seen', undefined],
  ];
  for (const [line, level, type] of table) { assert.equal(findLevel(line, type)?.level, level, line); }
});

test('a level is coloured exactly where it stands', () => {
  const table: [string, string, string?][] = [
    ['[Wed Mar 04 17:06:07 2026] [core:error] x', 'error'], ['2026-03-04T17:06:07Z I! x', 'I'], ['2026-03-04T17:06:07.123456789Z E0304 17:06:07.123456 1 a.go:1] x', 'E'], ['1:M 04 Mar 2026 17:06:07.123 # x', '#'],
    [SAMPLES.cmtrace[1], '3'], [SAMPLES.envoy[0], '503'], ['4 error code', 'error', 'npm'], ['[ info] x', 'info'], ['[17:06:07 INF] x', 'INF'],
  ];
  for (const [line, word, type] of table) {
    const found = findLevel(line, type)!;
    assert.equal(line.slice(found.start, found.end), word, line);
  }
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

/** Starts of real formats that go on for ever. */
const HOSTILE = [
  '{"a":' + '} '.repeat(5000), 'a=b '.repeat(5000), 'level='.repeat(5000), 'a='.repeat(5000), '2026-03-04 17:06:07 ' + 'a.'.repeat(5000), '2026-03-04T17:06:07Z ' + 'a '.repeat(5000), '2026-03-04 17:06:07 [' + '['.repeat(9000),
  '[' + ' '.repeat(9000), '[2026-03-04T17:06:07.123Z] "' + 'a'.repeat(9000), 'https 2026-03-04T17:06:07Z app/' + 'a '.repeat(5000), '17:06:07 '.repeat(2000), '17:06:07 INF'.repeat(2000), ']LOG]!><time="'.repeat(1000),
  '2026-03-04 17:06:07 UTC [1] ' + 'a '.repeat(5000), 'a.go:1: 2026-03-04 17:06:07 ' + 'm='.repeat(5000), '\n'.repeat(9000), ': error A1'.repeat(1500), '*'.repeat(9000), '1'.repeat(9000) + ':', 'Install: '.repeat(1500),
  'type=a msg=audit('.repeat(800), 'info: ' + 'a.'.repeat(5000) + '[', 'time: '.repeat(2000), '"s":"I","c'.repeat(1000), ' '.repeat(8) + '2026-03-04T17:06:07.'.repeat(500),
];

test('stays quick on odd long input', () => {
  const lines = ['a'.repeat(300_000), 'A'.repeat(300_000), 'a.'.repeat(150_000), 'Error'.repeat(60_000), '"'.repeat(300_000), "' ".repeat(150_000), '1'.repeat(300_000), 'ab:'.repeat(100_000), '1.'.repeat(150_000), ' '.repeat(300_000), 'http://'.repeat(40_000), ...HOSTILE];
  for (const line of lines) {
    const start = performance.now();
    findParts(line.slice(0, 5000));
    findLevel(line.slice(0, 5000));
    recognise([line]);
    recognise(Array(60).fill(line) as string[]);
    findDates(line.slice(0, 5000));
    const took = performance.now() - start;
    assert.ok(took < 200, `${line.slice(0, 10)} took ${took.toFixed(0)} ms`);
  }
});

test('notes with a few dated lines are not a log', () => {
  const dated = ['2026-03-04 17:06:07 called the shop', '2026-03-05 09:00:00 they called back', '2026-03-06 10:30:00 fixed'];
  assert.equal(looksLikeLog(dated), true);
  assert.equal(looksLikeLog([...dated, 'Bring milk', 'Bring eggs', 'Ask about the door', 'Pay the bill']), false);
});
