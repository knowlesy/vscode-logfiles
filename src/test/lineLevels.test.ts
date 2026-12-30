import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { findLevel, Level, LEVELS } from '../levels';
import { LineLevels } from '../lineLevels';

const reader = (lines: string[]) => (line: number): Level | undefined => findLevel(lines[line])?.level;
const ZERO = Object.fromEntries(LEVELS.map(l => [l, 0]));

test('counts the lines of each level', () => {
  const lines = ['INFO a', 'ERROR b', '    at c (d.js:1:2)', 'INFO d', 'FATAL e', ''];
  const levels = new LineLevels(lines.length);
  assert.deepEqual([levels.done, levels.at(0)], [false, null]);
  levels.read(reader(lines), 100);
  assert.deepEqual(levels.counts, { ...ZERO, info: 2, error: 1, fatal: 1 });
  assert.deepEqual([levels.done, levels.at(1), levels.at(2)], [true, 'error', undefined]);
});

test('reads a large file in steps', () => {
  const lines = Array.from({ length: 25 }, (_, i) => (i % 5 ? 'x' : 'WARN x'));
  const levels = new LineLevels(lines.length);
  levels.read(reader(lines), 10);
  assert.deepEqual([levels.done, levels.counts.warning, levels.at(9), levels.at(10)], [false, 2, undefined, null]);
  levels.read(reader(lines), 10);
  levels.read(reader(lines), 10);
  assert.deepEqual([levels.done, levels.counts.warning], [true, 5]);
});

test('a growing file only has its new lines read', () => {
  const lines = ['INFO a', 'INFO b', ''];
  const levels = new LineLevels(lines.length);
  levels.read(reader(lines), 100);
  lines.splice(2, 1, 'ERROR c', 'INFO d', '');
  levels.replace(2, 1, 3);
  const read: number[] = [];
  levels.read(line => { read.push(line); return reader(lines)(line); }, 100);
  assert.deepEqual(read, [2, 3, 4]);
  assert.deepEqual(levels.counts, { ...ZERO, info: 3, error: 1 });
});

test('stays right through many edits, even while it is still reading', () => {
  let seed = 7;
  const random = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
  const words = ['INFO', 'ERROR', 'WARN', 'DEBUG', 'text', ''];
  const lines = Array.from({ length: 50 }, () => words[random(6)]);
  const levels = new LineLevels(lines.length);
  for (let i = 0; i < 2000; i++) {
    const first = random(lines.length), removed = 1 + random(Math.min(5, lines.length - first)), added = 1 + random(5);
    lines.splice(first, removed, ...Array.from({ length: added }, () => words[random(6)]));
    levels.replace(first, removed, added);
    levels.read(reader(lines), random(8));
    if (i % 50) { continue; }
    levels.read(reader(lines), lines.length);
    const fresh = new LineLevels(lines.length);
    fresh.read(reader(lines), lines.length);
    assert.equal(levels.done, true);
    assert.deepEqual(levels.counts, fresh.counts);
    lines.forEach((_, line) => assert.equal(levels.at(line), fresh.at(line)));
  }
});

test('marks in a long file are thinned out evenly, for each level', () => {
  const lines = Array.from({ length: 10000 }, (_, i) => (i === 4321 ? 'FATAL x' : i % 2 ? 'ERROR x' : 'text'));
  const levels = new LineLevels(lines.length);
  levels.read(reader(lines), lines.length);
  const { error, fatal, info } = levels.spread(100);
  assert.deepEqual([error.length, error[0], error[1], fatal, info], [100, 1, 101, [4321], []]);
  assert.equal(levels.spread(20000).error.length, 4999);
});
