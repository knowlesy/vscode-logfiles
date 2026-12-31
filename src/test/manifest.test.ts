// Checks package.json against the code, where a slip would only show in a window.

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLOSE_CHOICES } from '../closedPane';
import { LEVELS } from '../levels';
import { PALETTES } from '../palettes';
import { readSettings } from '../settings';

const root = join(__dirname, '../..');
const { contributes } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  contributes: {
    commands: { command: string; title: string; category?: string }[]; keybindings: { command: string }[]; menus: Record<string, { command: string; when?: string }[]>;
    configuration: { title: string; order: number; properties: Record<string, { default: unknown; enum?: string[]; scope?: string; order?: number }> }[];
  };
};
const setting = (name: string): { default: unknown; enum?: string[]; scope?: string } => Object.assign({}, ...contributes.configuration.map(c => c.properties))[`simpleLogViewer.${name}`];

test('every command in a menu or shortcut exists', () => {
  const commands = contributes.commands.map(c => c.command);
  for (const { command } of [...contributes.keybindings, ...Object.values(contributes.menus).flat()]) { assert.ok(commands.includes(command), command); }
});

test('commands without a category are kept out of the Command Palette', () => {
  const hidden = contributes.menus.commandPalette.filter(m => m.when === 'false').map(m => m.command);
  assert.deepEqual(contributes.commands.filter(c => !c.category).map(c => c.command).sort(), hidden.sort());
});

test('settings with choices match the code', () => {
  assert.deepEqual([setting('afterClosing').enum, setting('afterClosing').default], [[...CLOSE_CHOICES], CLOSE_CHOICES[0]]);
  assert.deepEqual([setting('statusBar').enum, setting('statusBar').default], [['on', 'off'], 'off']);
  assert.deepEqual(setting('scrollBarMarks').default, Object.fromEntries([...LEVELS].reverse().map(l => [l, l === 'error' || l === 'fatal'])));
  assert.deepEqual(setting('palette').enum, [...PALETTES]);
});

test('a fresh install shows the counts pane with the log options and the secrets button, and nothing else', () => {
  const s = readSettings(() => undefined);
  assert.deepEqual([s.statusBar, s.secretsButton, s.countsPane, s.optionsInCountsPane], [false, true, true, true]);
  assert.deepEqual([setting('secretsButton').default, setting('secretsButton').scope], [true, 'application']);
  assert.deepEqual(['statusBar', 'activityBar', 'countsPane', 'optionsInCountsPane'].map(n => setting(n).default), ['off', false, true, true]);
});

test('the ticks have the defaults the code uses, and a folder cannot change them', () => {
  const { capabilities } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { capabilities: { untrustedWorkspaces: { restrictedConfigurations: string[] } } };
  const s = readSettings(() => undefined);
  const names = [...(['alwaysHide', 'hideWhenSharing'] as const).flatMap(section => Object.entries(s[section]).map(([kind, on]) => {
    assert.equal(setting(`${section}.${kind}`).default, on, `${section}.${kind}`);
    return `${section}.${kind}`;
  })), 'hidePatterns'];
  for (const name of names) {
    assert.equal(setting(name).scope, 'application', name);
    assert.ok(capabilities.untrustedWorkspaces.restrictedConfigurations.includes(`simpleLogViewer.${name}`), name);
  }
});

test('the settings are in groups, in order, and the arrow line colours can be set with the level colours', () => {
  const groups = contributes.configuration;
  assert.deepEqual(groups.map(g => [g.title, g.order]), ['Where the log items show', 'Logs and colours', 'Dates', 'Hide all the time', 'When you share your screen'].map((title, i) => [title, i + 1]));
  for (const { title, properties } of groups) {
    assert.deepEqual(Object.values(properties).map(p => p.order), Object.keys(properties).map((_, i) => i + 1), title);
  }
  assert.deepEqual(Object.keys(groups[0].properties).map(k => k.split('.')[1]), ['statusBar', 'secretsButton', 'activityBar', 'countsPane', 'afterClosing', 'optionsInCountsPane']);
  const colors = setting('colors') as unknown as { properties: object };
  assert.ok('arrivedLineBackground' in colors.properties && 'arrivedLineBorder' in colors.properties);
  assert.deepEqual(readSettings(name => (name === 'colors' ? { arrivedLineBorder: '#ff0000' } : undefined)).colors, { arrivedLineBorder: '#ff0000' });
});

test('Combine Logs is in the Explorer only for what looks like a log or a data file', () => {
  const [byLanguage, byName] = contributes.menus['explorer/context'] as { when: string }[];
  assert.ok(byLanguage.when.endsWith('resourceLangId =~ /^(log|plaintext|json|jsonl)$/'));
  const name = new RegExp(/resourceFilename =~ \/(.*)\/$/.exec(byName.when)![1]);
  assert.deepEqual(['app.log', 'app.log.1', 'syslog.2', 'run.out', 'main.ts', 'photo.png', 'notes.1'].filter(f => name.test(f)), ['app.log', 'app.log.1', 'syslog.2', 'run.out']);
});
