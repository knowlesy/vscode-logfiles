import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AnsiStyle, CleanLine, readAnsi } from '../ansi';

const E = '\x1b';
const styleOf = (codes: string): AnsiStyle => readAnsi(`${E}[${codes}mx`).styled[0]?.style;

test('finds codes and the text they colour', () => {
  const line = `a ${E}[31mred${E}[0m b`;
  const { codes, styled, end } = readAnsi(line);
  assert.deepEqual(codes.map(c => line.slice(c.start, c.end)), [`${E}[31m`, `${E}[0m`]);
  assert.deepEqual(styled.map(s => [line.slice(s.start, s.end), s.style]), [['red', { fg: '1' }]]);
  assert.deepEqual(end, {});
});

test('reads every kind of colour and style', () => {
  assert.deepEqual(styleOf('1;4;92;41'), { bold: true, underline: true, fg: '10', bg: '1' });
  assert.deepEqual(styleOf('38;5;208'), { fg: '#ff8700' });
  assert.deepEqual(styleOf('38;5;9'), { fg: '9' });
  assert.deepEqual(styleOf('38;5;244'), { fg: '#808080' });
  assert.deepEqual(styleOf('48;2;1;2;255;3'), { bg: '#0102ff', italic: true });
  assert.deepEqual(styleOf('38;5;999'), undefined);
  assert.deepEqual(styleOf('38;2;300;0;0'), undefined);
  assert.equal(styleOf(''), undefined);
});

test('a style goes on over the next lines until it is reset', () => {
  const { end } = readAnsi(`${E}[33mstart`);
  assert.deepEqual(readAnsi('middle', end).styled, [{ start: 0, end: 6, style: { fg: '3' } }]);
  assert.deepEqual(readAnsi(`${E}[39mx`, end).styled, []);
});

test('hides cursor codes, titles and links, but not an unfinished one', () => {
  const line = `${E}[2K${E}]0;title\x07${E}]8;;https://host.test${E}\\text`;
  const { codes } = readAnsi(line);
  assert.equal(line.slice(codes[codes.length - 1].end), 'text');
  assert.deepEqual(readAnsi(`${E}]0;no end`).codes, []);
  assert.deepEqual(readAnsi(`${E}[`).codes, []);
});

test('reads a line without its codes and maps columns back', () => {
  const raw = `${E}[1mER${E}[31mROR${E}[0m end`;
  const line = new CleanLine(raw);
  assert.equal(line.text, 'ERROR end');
  const { start, end } = line.toRaw({ start: 0, end: 5 });
  assert.equal(raw.slice(start, end), `ER${E}[31mROR`);
  assert.deepEqual(new CleanLine('plain').toRaw({ start: 1, end: 2 }), { start: 1, end: 2 });
});
