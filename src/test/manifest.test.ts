// Checks package.json against the code, where a slip would only show in a window.

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLOSE_CHOICES } from '../closedPane';
import { LEVELS } from '../levels';
import { PALETTES } from '../palettes';

const root = join(__dirname, '../..');
const { contributes } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  contributes: {
    commands: { command: string; title: string; category?: string }[]; keybindings: { command: string }[]; menus: Record<string, { command: string; when?: string }[]>;
    configuration: { properties: Record<string, { default: unknown; enum?: string[] }> }[];
  };
};
const setting = (name: string): { default: unknown; enum?: string[] } => Object.assign({}, ...contributes.configuration.map(c => c.properties))[`simpleLogViewer.${name}`];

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
  assert.deepEqual([setting('statusBar').enum, setting('statusBar').default], [['on', 'off'], 'on']);
  assert.deepEqual(setting('scrollBarMarks').default, Object.fromEntries([...LEVELS].reverse().map(l => [l, l === 'error' || l === 'fatal'])));
  assert.deepEqual(setting('palette').enum, [...PALETTES]);
});
