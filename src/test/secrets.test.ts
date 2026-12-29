import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { PatternRunner } from '../patterns';
import { looksRandom, MAX_LINE, SecretFinder } from '../secrets';

// Every password, token and key in this file is made up. Ones with a known shape are built from parts, so that
// secret scanners don't take them for real keys.
const key = (...parts: string[]): string => parts.join('');
const fill = (length: number, from = 'aB3dE5gH7jK9mN2pQ4'): string => Array.from({ length }, (_, i) => from[(i * 7 + 3) % from.length]).join('');

/** The text with each hidden stretch shown as #. */
function masked(text: string, options = { secrets: true, emails: false, ips: false }, patterns: PatternRunner[] = []): string {
  const lines = text.split('\n');
  const { spans } = new SecretFinder(options, patterns).find(lines);
  return lines.map((line, i) => {
    let out = '', from = 0;
    for (const { start, end } of spans[i]) {
      out += line.slice(from, start) + '#';
      from = end;
    }
    return out + line.slice(from);
  }).join('\n');
}
const cases = (table: [string, string][]): void => { for (const [input, expected] of table) { assert.equal(masked(input), expected, input); } };
const untouched = (lines: string[]): void => cases(lines.map(l => [l, l]));

test('hides the value beside a secret name', () => cases([
  ['DB_PASSWORD=Sunny-Fake-1', 'DB_PASSWORD=#'],
  ['dbPassword: "Sunny-Fake-1"', 'dbPassword: "#"'],
  ['password=x', 'password=#'],
  ['pwd=fake', 'pwd=#'],
  ['PASSWORD_PROD=fake1234', 'PASSWORD_PROD=#'],
  ['"api_key_eu_west": "fake1234"', '"api_key_eu_west": "#"'],
  ['passwordHash=fake1234', 'passwordHash=#'],
  ['clientsecret=fake1234', 'clientsecret=#'],
  ['x-functions-key: fake1234', 'x-functions-key: #'],
  ['API key: fake 1234', 'API key: #'],
  ['connection string = Host=db;Pass=fake', 'connection string = #;Pass=#'],
  [':password => "fake"', ':password => "#"'],
  ['token := `fake`', 'token := `#`'],
  ['"token": 123456', '"token": #'],
  ['AccountName=shop;AccountKey=fake1234==;Suffix=x', 'AccountName=shop;AccountKey=#;Suffix=x'],
  ['Server=db;User Id=sa;Password=fa;ke1;Database=shop', 'Server=db;User Id=sa;Password=#;Database=shop'],
]));

test('hides the whole of a value', () => cases([
  ['password: correct horse battery', 'password: #'],
  ['10:00:01 INFO password: correct horse battery', '10:00:01 INFO password: #'],
  ['password = "ab,cd;ef gh<ij>"', 'password = "#"'],
  ['"password": "with \\"escaped\\" quote", "user": "bob"', '"password": "#", "user": "bob"'],
  ['{\\"password\\":\\"fake1234\\",\\"user\\":\\"bob\\"}', '{\\"password\\":\\"#\\",\\"user\\":\\"bob\\"}'],
  ['{"msg":"login token=fake1234","user":"bob"}', '{"msg":"login token=#","user":"bob"}'],
  ['password="no closing quote', 'password="#'],
  ['password=ab12,cd34', 'password=#'],
  ['"tokens": ["fake1", "fake2"], "user": "bob"', '"tokens": #, "user": "bob"'],
]));

test('stops at the next field', () => cases([
  ['password=fake1234,user=bob', 'password=#,user=bob'],
  ['password: fake1234, user: bob', 'password: #, user: bob'],
  ['?token=fake1234&page=2', '?token=#&page=2'],
  ['token=fake1234 accepted', 'token=# accepted'],
]));

test('leaves empty values, settings about secrets and prose alone', () => untouched([
  'password: ""', 'reset the password or token', 'token_count: 5000', 'PASSWORD_MIN_LENGTH=1200', 'TOKEN_URL=https://host.test/a',
  'max_tokens=4096', 'primary_key: id', 'monkey: banana', 'the bearer of good news', 'user=bob level=info status=200', 'sk_buff', 'task-force-one',
]));

test('hides headers, options and spoken passwords', () => cases([
  ['Authorization: Bearer fakeToken.123', 'Authorization: #'],
  ['got Bearer abcdef here', 'got Bearer # here'],
  ['bearer fakeToken123', 'bearer #'],
  ['Cookie: sid=fake; theme=dark', 'Cookie: #'],
  ["curl -H 'Authorization: Basic Ym9iOmZha2U=' https://host.test", "curl -H 'Authorization: #"],
  ['curl -u bob:fake1234 https://host.test', 'curl -u # https://host.test'],
  ['login --password fake1234 --user bob', 'login --password # --user bob'],
  ['the password is fake1234', 'the password is #'],
  ['machine host.test login bob password fake', 'machine host.test login bob password #'],
  ['password\tfake\tbob', 'password\t#\tbob'],
  ['enable password 7 fake99', 'enable password #'],
  ['Token fake99', 'Token #'],
]));

test('hides credentials in links, and every database link', () => cases([
  ['ftp://bob:fake1234@files.test/x now', 'ftp://# now'],
  ['postgres://db.test/shop?sslmode=on', 'postgres://#'],
  ['redis://:fake@cache:6379', 'redis://#'],
  [key('https://', fill(20), '@git.test/a.git'), 'https://#'],
  [key('https://hooks.slack.com/services/', 'T000/B000/fake'), 'https://hooks.slack.com/services/#'],
  ['https://host.test:8443/@scope/pkg', 'https://host.test:8443/@scope/pkg'],
]));

test('hides keys with a known shape', () => {
  const known = [
    key('AK', 'IA', 'FAKEFAKEFAKEFAKE'), key('gh', 'p_', fill(36)), key('github', '_pat_', fill(30)), key('xo', 'xb-', '1234-', fill(20)),
    key('sk', '-', fill(24)), key('sk', '_live_', fill(24)), key('whsec', '_', fill(32)), key('gl', 'pat-', fill(20)), key('AI', 'za', fill(35)),
    key('GOCSPX', '-', fill(28)), key('S', 'G.', fill(22), '.', fill(43)), key('hv', 's.', fill(30)), key('npm', '_', fill(36)),
    key('918273645', ':A', fill(34)), key('ey', 'J', fill(20), '.', fill(20), '.', fill(20)), key('ey', 'J', fill(20)),
  ];
  for (const secret of known) {
    assert.equal(masked(`use ${secret} here`), 'use # here', secret);
    assert.equal(masked(`(${secret})`), '(#)', secret);
  }
});

test('hides long random text, but not words, paths, names and GUIDs', () => {
  cases([[`id ${fill(40)} seen`, 'id # seen'], [`trace ${fill(32, '0a1b2c3d4e5f6789')}`, 'trace #']]);
  untouched([
    '550e8400-e29b-41d4-a716-446655440000', '/usr/local/lib/python3/site-packages/requests/adapters.py', 'payments-api-7d9f8b6c5d-x2x9q',
    'org.springframework.beans.factory.UnsatisfiedDependencyException', 'glorious-new-feature-branch-name', '20261226214100000000000000000001',
    'com/example/shop/checkout/OrderServiceImplementationFactory', '========================================',
  ]);
});

test('nearly every random 40-character key is noticed', () => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let seed = 7, missed = 0;
  const next = (): number => { seed = (seed * 48271) % 2147483647; return seed; };
  for (let n = 0; n < 5000; n++) {
    if (!looksRandom(Array.from({ length: 40 }, () => alphabet[next() % 64]).join(''))) { missed++; }
  }
  assert.ok(missed < 25, `missed ${missed} of 5000`);
});

test('hides XML values and name and value pairs', () => cases([
  ['<password>fake 1234</password>', '<password>#</password>'],
  ['<token><![CDATA[fake<1234]]></token>', '<token>#</token>'],
  ['<entry key="db.password">fake1234</entry>', '<entry key="db.password">#</entry>'],
  ['<add key="DbPassword" value="fake1234" />', '<add key="DbPassword" value="#" />'],
  ['- name: DB_PASSWORD\n  value: fake1234', '- name: DB_PASSWORD\n  value: #'],
  ['value: fake1234\nname: DB_PASSWORD', 'value: #\nname: DB_PASSWORD'],
  ['- name: DB_HOST\n  value: main', '- name: DB_HOST\n  value: main'],
]));

const BEGIN = key('-----BEGIN RSA ', 'PRIVATE KEY-----'), END = key('-----END RSA ', 'PRIVATE KEY-----');

test('hides private keys, over many lines, on one line and cut short', () => {
  cases([
    [`${BEGIN}\nfakefake\nfake==\n${END}\nnext: line`, `${BEGIN}\n#\n#\n${END}\nnext: line`],
    [`10:00 INFO ${BEGIN}\n10:00 INFO fakefake\n${END}`, `10:00 INFO ${BEGIN}\n#\n${END}`],
    [`key ${BEGIN}\\nfakefake\\n${END} end`, `key ${BEGIN}#${END} end`],
    [`${BEGIN}\nfakefake\nfake==\n10:00 INFO next line`, `${BEGIN}\n#\n#\n10:00 INFO next line`],
  ]);
  const { blocks } = new SecretFinder({ secrets: true, emails: false, ips: false }).find([BEGIN, 'fake', 'fake', END]);
  assert.deepEqual(blocks, [{ first: 1, last: 3 }]);
});

test('hides everything indented under a secret name', () => cases([
  ['password: |\n  fake one\n\n  fake two\nuser: bob', 'password: #\n  #\n\n  #\nuser: bob'],
  ['password: !vault |\n  fake\nnext: 1', 'password: #\n  #\nnext: 1'],
  ['"secret": {\n  "a": "fake"\n},\n"b": 1', '"secret": #\n  #\n},\n"b": 1'],
]));

test('terminal codes around or inside a secret do not save it', () => {
  const line = '\x1b[36mtoken\x1b[0m=\x1b[33mfa\x1b[1mke\x1b[0m';
  const [[span]] = new SecretFinder({ secrets: true, emails: false, ips: false }).find([line]).spans;
  assert.ok(span.start <= line.indexOf('fa') && span.end >= line.indexOf('ke') + 2);
  assert.equal(masked('pass\x1b[1mword=fake'), 'pass\x1b[1mword=#');
});

test('emails and IP addresses are hidden only when asked', () => {
  const line = 'bob@example.com from 192.0.2.7 and 2001:db8::1 at 12:34:56 v1.2.3';
  assert.equal(masked(line), line);
  assert.equal(masked(line, { secrets: true, emails: true, ips: false }), '# from 192.0.2.7 and 2001:db8::1 at 12:34:56 v1.2.3');
  assert.equal(masked(line, { secrets: true, emails: false, ips: true }), 'bob@example.com from # and # at 12:34:56 v1.2.3');
});

test("the user's own patterns hide too, and one that never ends hides everything", () => {
  const options = { secrets: true, emails: false, ips: false };
  assert.equal(masked('order CUST-12 sent', options, [new PatternRunner({ source: 'CUST-\\d+', ignoreCase: false, position: 1 }, MAX_LINE)]), 'order # sent');
  const slow = new PatternRunner({ source: '^(a+)+$', ignoreCase: false, position: 1 }, MAX_LINE);
  assert.equal(masked(`${'a'.repeat(40)}b\nplain`, options, [slow]), '#\n#');
  assert.equal(slow.broken, true);
});

test('hides the part of a long line that is not read', () => {
  const start = 'x '.repeat(MAX_LINE / 2);
  assert.equal(masked(start), start);
  assert.equal(masked(`${start}password`), `${start}#`);
});

test('stays quick on odd long input', () => {
  const lines: [string, string][] = [
    ['one letter', 'a'.repeat(300_000)], ['dots', 'a.'.repeat(150_000)], ['colons', 'ab:'.repeat(100_000)], ['separators', ', '.repeat(150_000)],
    ['quotes', '"'.repeat(300_000)], ['backslashes', '\\'.repeat(300_000)], ['secret names', 'token: '.repeat(40_000)], ['open tags', '<password '.repeat(30_000)],
    ['open data', '<a><![CDATA['.repeat(25_000)], ['links', 'a://'.repeat(75_000)], ['brackets', 'token: ['.repeat(30_000)], ['spaces', ' '.repeat(300_000)],
    ['key starts', BEGIN.repeat(9000)], ['quoted fields', '"token": "a\\'.repeat(25_000)],
  ];
  for (const [name, line] of lines) {
    const start = performance.now();
    new SecretFinder({ secrets: true, emails: true, ips: true }).find([line]);
    const took = performance.now() - start;
    assert.ok(took < 300, `${name} took ${took.toFixed(0)} ms`);
  }
});

test('reads a full window of log lines quickly', () => {
  const lines = Array.from({ length: 4000 }, (_, i) => `2026-03-04 17:06:07.${i} INFO [worker-${i}] user=bob${i} token=fake${i} from 192.0.2.7 took ${i}ms`);
  const finder = new SecretFinder({ secrets: true, emails: true, ips: true });
  const time = (): number => { const start = performance.now(); finder.find(lines); return performance.now() - start; };
  const first = time(), again = time();
  assert.ok(first < 600, `first ${first.toFixed(0)} ms`);
  assert.ok(again < 100, `again ${again.toFixed(0)} ms`);
});
