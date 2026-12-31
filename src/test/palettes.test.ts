// Checks by calculation that the level colours can be read and told apart, also with colour blindness.

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Level, LEVELS } from '../levels';
import { LOG_COLOURS, levelColor, levelStyle, logColor, Palette, PALETTES } from '../palettes';

type Triple = [number, number, number];
type Theme = 'dark' | 'light' | 'highContrast' | 'highContrastLight';
const manifest = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as {
  contributes: { colors: { id: string; defaults: Record<Theme, string> }[] };
};
/** The editor's background in VS Code's own themes, and the contrast that WCAG 2.1 asks for (AA, and AAA for high contrast). */
const THEMES: Record<Theme, [string, number]> = {
  dark: ['#1f1f1f', 4.5], light: ['#ffffff', 4.5], highContrast: ['#000000', 7], highContrastLight: ['#ffffff', 7],
};
/** How people with no red, green or blue cones see colours: Machado, Oliveira and Fernandes (2009), as used in Chromium. */
const EYES = {
  usual: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  noRed: [[0.152, 1.053, -0.205], [0.115, 0.786, 0.099], [-0.004, -0.048, 1.052]],
  noGreen: [[0.367, 0.861, -0.228], [0.28, 0.673, 0.047], [-0.012, 0.043, 0.969]],
  noBlue: [[1.256, -0.077, -0.179], [-0.078, 0.931, 0.148], [0.005, 0.691, 0.304]],
  noColour: [[0.213, 0.715, 0.072], [0.213, 0.715, 0.072], [0.213, 0.715, 0.072]],
};
/** Who a palette is for, and how different its colours must at least look to them (CIEDE2000). */
const PROMISES: Record<Palette, [(keyof typeof EYES)[], number]> = {
  standard: [['usual'], 12], redGreen: [['usual', 'noRed', 'noGreen'], 8], blueYellow: [['usual', 'noBlue'], 12], brightness: [Object.keys(EYES) as (keyof typeof EYES)[], 4],
};

const light = (hex: string): Triple => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as Triple;
const luminance = (hex: string): number => light(hex).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a: string, b: string): number => {
  const [dark, bright] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (bright + 0.05) / (dark + 0.05);
};

function lab(hex: string, eyes: keyof typeof EYES): Triple {
  const seen = EYES[eyes].map(row => Math.min(1, Math.max(0, row.reduce((sum, m, i) => sum + m * light(hex)[i], 0))));
  const [x, y, z] = [[0.4124564, 0.3575761, 0.1804375, 0.95047], [0.2126729, 0.7151522, 0.072175, 1], [0.0193339, 0.119192, 0.9503041, 1.08883]]
    .map(([r, g, b, white]) => (r * seen[0] + g * seen[1] + b * seen[2]) / white)
    .map(t => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116));
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** CIEDE2000: 1 is about the smallest difference that people see. */
function difference([l1, a1, b1]: Triple, [l2, a2, b2]: Triple): number {
  const rad = Math.PI / 180, pull = (c: number): number => Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7));
  const g = 1.5 - 0.5 * pull((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2);
  const c1 = Math.hypot(a1 * g, b1), c2 = Math.hypot(a2 * g, b2);
  const hue = (a: number, b: number): number => (a || b ? (Math.atan2(b, a) / rad + 360) % 360 : 0);
  const h1 = hue(a1 * g, b1), h2 = hue(a2 * g, b2), grey = c1 * c2 === 0;
  const turn = grey ? 0 : ((h2 - h1 + 540) % 360) - 180;
  const h = grey ? h1 + h2 : (Math.abs(h1 - h2) <= 180 ? h1 + h2 : h1 + h2 + (h1 + h2 < 360 ? 360 : -360)) / 2;
  const l = (l1 + l2) / 2 - 50, c = (c1 + c2) / 2;
  const t = 1 - 0.17 * Math.cos((h - 30) * rad) + 0.24 * Math.cos(2 * h * rad) + 0.32 * Math.cos((3 * h + 6) * rad) - 0.2 * Math.cos((4 * h - 63) * rad);
  const dl = (l2 - l1) / (1 + (0.015 * l * l) / Math.sqrt(20 + l * l));
  const dc = (c2 - c1) / (1 + 0.045 * c);
  const dh = (2 * Math.sqrt(c1 * c2) * Math.sin((turn / 2) * rad)) / (1 + 0.015 * c * t);
  return Math.sqrt(dl * dl + dc * dc + dh * dh - 2 * pull(c) * Math.sin(60 * Math.exp(-(((h - 275) / 25) ** 2)) * rad) * dc * dh);
}

const colorOf = (palette: Palette, level: Level, theme: Theme): string => {
  const id = levelColor(level, palette, undefined);
  const found = manifest.contributes.colors.find(c => c.id === id);
  assert.ok(found, `${id} is missing from package.json`);
  return found.defaults[theme];
};

test('the colour difference matches published examples', () => {
  // From the test data of Sharma, Wu and Dalal (2005), which has 34 pairs.
  const pairs: [Triple, Triple, number][] = [
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425], [[50, 2.5, 0], [73, 25, -18], 27.1492], [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
  ];
  pairs.forEach(([a, b, expected]) => assert.ok(Math.abs(difference(a, b) - expected) < 0.0001));
});

for (const palette of PALETTES) {
  for (const theme of Object.keys(THEMES) as Theme[]) {
    test(`${palette} colours are readable and different on ${theme}`, () => {
      const [background, needed] = THEMES[theme], [eyes, apart] = PROMISES[palette];
      LEVELS.forEach((level, i) => {
        const color = colorOf(palette, level, theme);
        assert.ok(contrast(color, background) >= needed, `${level} ${color}: contrast ${contrast(color, background).toFixed(2)}`);
        for (const other of LEVELS.slice(0, i)) {
          for (const eye of eyes) {
            const found = difference(lab(color, eye), lab(colorOf(palette, other, theme), eye));
            assert.ok(found >= apart, `${level} and ${other} with ${eye}: ${found.toFixed(1)}`);
          }
        }
      });
    });
  }
}

test('everything can be read on the line that an arrow went to', () => {
  const colors = manifest.contributes.colors, line = colors.find(c => c.id === 'simpleLogViewer.arrivedLineBackground')!, border = colors.find(c => c.id === 'simpleLogViewer.arrivedLineBorder')!;
  for (const theme of Object.keys(THEMES) as Theme[]) {
    const background = line.defaults[theme], [editor] = THEMES[theme];
    for (const { id, defaults } of colors.filter(c => !/hidden|arrivedLine|levelLine/.test(c.id))) {
      const found = contrast(defaults[theme], background);
      // A few light colours only just reach 4.5 on white. They may lose a twentieth of that.
      assert.ok(found >= Math.min(4.5, 0.95 * contrast(defaults[theme], editor)), `${id} on ${theme}: ${found.toFixed(2)}`);
    }
    // The line stands out too. WCAG asks for 3 to 1 for things that aren't text.
    assert.ok(contrast(border.defaults[theme], editor) >= 3, `border on ${theme}`);
    assert.ok(difference(lab(background, 'usual'), lab(editor, 'usual')) >= 8, `background on ${theme}`);
  }
});

test('without hue, each level still has a look of its own', () => {
  assert.equal(new Set(LEVELS.map(level => JSON.stringify(levelStyle(level, 'brightness')))).size, LEVELS.length);
});

test("the user's own colour wins over the palette", () => {
  assert.equal(levelColor('error', 'redGreen', '#ff0000'), '#ff0000');
  assert.equal(levelColor('error', 'redGreen', undefined), 'simpleLogViewer.redGreen.error');
  assert.equal(levelColor('error', 'standard', undefined), 'simpleLogViewer.error');
});

test('everything can be read on a highlighted level line, which differs from the line an arrow went to', () => {
  const colors = manifest.contributes.colors, of = (name: string) => colors.find(c => c.id === `simpleLogViewer.${name}`)!.defaults;
  for (const theme of Object.keys(THEMES) as Theme[]) {
    const background = of('levelLineBackground')[theme], [editor] = THEMES[theme];
    for (const { id, defaults } of colors.filter(c => !/hidden|arrivedLine|levelLine/.test(c.id))) {
      const found = contrast(defaults[theme], background);
      assert.ok(found >= Math.min(4.5, 0.95 * contrast(defaults[theme], editor)), `${id} on ${theme}: ${found.toFixed(2)}`);
    }
    assert.ok(contrast(of('levelLineBorder')[theme], editor) >= 3, `bar on ${theme}`);
    for (const other of [editor, of('arrivedLineBackground')[theme]]) {
      assert.ok(difference(lab(background, 'usual'), lab(other, 'usual')) >= 8, `${theme} against ${other}`);
    }
  }
});

/** Eight colours can't be as far apart as six. The name is always there too, so colour is never the only sign. */
const NAMES_APART: Record<Palette, number> = { standard: 12, redGreen: 8, blueYellow: 10, brightness: 2 };

for (const palette of PALETTES) {
  for (const theme of Object.keys(THEMES) as Theme[]) {
    test(`${palette} log name colours are readable, different, and unlike errors and warnings on ${theme}`, () => {
      const [background, needed] = THEMES[theme], [eyes] = PROMISES[palette];
      const found = Array.from({ length: LOG_COLOURS }, (_, n) => manifest.contributes.colors.find(c => c.id === logColor(n, palette))!.defaults[theme]);
      found.forEach((color, i) => {
        assert.ok(contrast(color, background) >= needed, `log ${i + 1} ${color}: contrast ${contrast(color, background).toFixed(2)}`);
        for (const other of found.slice(0, i)) {
          for (const eye of eyes) {
            const apart = difference(lab(color, eye), lab(other, eye));
            assert.ok(apart >= NAMES_APART[palette], `log ${i + 1} ${color} and ${other} with ${eye}: ${apart.toFixed(1)}`);
          }
        }
        if (palette === 'brightness') { return; }
        for (const level of ['error', 'warning'] as const) {
          assert.ok(difference(lab(color, 'usual'), lab(colorOf(palette, level, theme), 'usual')) >= 19, `log ${i + 1} ${color} looks like ${level}`);
        }
      });
    });
  }
}
