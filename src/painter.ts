// Colours the lines on screen in open logs, and shows their dates in the standard format.

import * as vscode from 'vscode';
import type { Combined, View } from './combined';
import { SCHEME } from './combinedAddress';
import { AnsiStyle, CleanLine, hasAnsi, readAnsi } from './ansi';
import { formatDate } from './dateFormat';
import { Doubt, findDates } from './dates';
import { findParts, KINDS } from './highlight';
import { isLevel } from './levels';
import { LogFiles } from './logFiles';
import { Mask } from './mask';
import { levelColor, LevelStyle, levelStyle } from './palettes';
import { PatternRunner } from './patterns';
import { HighlightPattern, Settings } from './settings';
import { overlaps, overlapsAny, Span } from './spans';

const DELAY_MS = 30;
/** Lines painted above and below the ones on screen. */
const MARGIN = 40;
/** Only this much of a line is coloured. */
const MAX_CHARS = 5000;
/** Only this much of a line is read by the user's patterns. */
const MAX_PATTERN_CHARS = 2000;
/** Lines above the window that are read for a terminal colour that is still switched on. */
const ANSI_LOOK_BACK = 200;
const MAX_ANSI_STYLES = 200;

/** Can't be seen and takes no room in a fixed-width font. Dates that are shown another way get this. */
const COLLAPSED: vscode.DecorationRenderOptions = { opacity: '0', letterSpacing: '-1ch' };
/**
 * The same for terminal codes, whose first character can be wider than the font. The extra style is not part of
 * VS Code's documented options. If it ever stops working, the others still hide the code and leave a small gap.
 * It can't be `display: none`: VS Code couldn't measure where the code is, so it wouldn't draw backgrounds beside it.
 */
const REMOVED: vscode.DecorationRenderOptions = { ...COLLAPSED, textDecoration: 'none; font-size: 0;' };
const ANSI_NAMES = ['Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White'];
const DOUBTS: Record<Doubt, string> = {
  order: 'This date could be read as day/month or month/day, so it is shown as written. Set simpleLogViewer.dateOrder to choose.',
  year: 'This date has no year, so it is shown as written. Turn on simpleLogViewer.guessYear to work the year out from the file.',
  zone: "This date has a time zone that can't be read safely, so it is shown as written.",
};

export class Painter implements vscode.Disposable {
  /** Whether dates are shown in the standard format in this window. */
  standardDates: boolean;
  private types = new Map<string, vscode.TextEditorDecorationType>();
  private readonly ansiTypes = new Map<string, vscode.TextEditorDecorationType>();
  private runners: { runner: PatternRunner; key: string }[] = [];
  private readonly painted = new WeakSet<vscode.TextEditor>();
  private readonly timers = new Map<vscode.TextEditor, NodeJS.Timeout>();
  private readonly listeners: vscode.Disposable[];
  private combined: Combined | undefined;

  constructor(
    private settings: Settings, private readonly logs: LogFiles, private readonly mask: Mask,
    private readonly onPatternFailure: (position: number) => void,
  ) {
    this.standardDates = settings.standardDates;
    this.makeTypes();
    this.listeners = [
      vscode.window.onDidChangeVisibleTextEditors(editors => {
        for (const editor of this.timers.keys()) {
          if (!editors.includes(editor)) { this.cancel(editor); }
        }
        editors.forEach(e => this.paint(e));
      }),
      vscode.window.onDidChangeTextEditorVisibleRanges(e => this.paintSoon(e.textEditor)),
      vscode.workspace.onDidChangeTextDocument(e => this.editorsOf(e.document).forEach(editor => this.paintSoon(editor))),
      logs.onDidChange(() => this.paintAll()),
      mask.onDidChange(() => this.paintAll()),
    ];
  }

  /** Where to ask what is on the lines of a combined tab. */
  knows(combined: Combined): void { this.combined = combined; }

  use(settings: Settings): void {
    if (settings.standardDates !== this.settings.standardDates) { this.standardDates = settings.standardDates; }
    this.settings = settings;
    this.clearTypes();
    this.makeTypes();
    this.paintAll();
  }

  paintAll(): void { vscode.window.visibleTextEditors.forEach(e => this.paint(e)); }

  dispose(): void {
    [...this.timers.keys()].forEach(e => this.cancel(e));
    this.listeners.forEach(l => l.dispose());
    this.clearTypes();
  }

  private editorsOf(document: vscode.TextDocument): vscode.TextEditor[] {
    return vscode.window.visibleTextEditors.filter(e => e.document === document);
  }

  private paintSoon(editor: vscode.TextEditor): void {
    if (this.timers.has(editor)) { return; }
    this.timers.set(editor, setTimeout(() => this.paint(editor), DELAY_MS));
  }

  private cancel(editor: vscode.TextEditor): void {
    clearTimeout(this.timers.get(editor));
    this.timers.delete(editor);
  }

  private paint(editor: vscode.TextEditor): void {
    this.cancel(editor);
    const { document } = editor;
    const isLog = this.logs.isLog(document);
    if (!isLog && !this.painted.has(editor)) { return; }

    const drawing = new Map<string, vscode.DecorationOptions[]>();
    if (isLog) {
      const reading = this.logs.dateReading(document);
      for (const { start, end } of editor.visibleRanges) {
        this.paintLines(editor, Math.max(0, start.line - MARGIN), Math.min(document.lineCount - 1, end.line + MARGIN), reading, drawing);
      }
      this.painted.add(editor);
    } else {
      this.painted.delete(editor);
    }
    for (const [key, type] of [...this.types, ...this.ansiTypes]) { editor.setDecorations(type, drawing.get(key) ?? []); }
  }

  private paintLines(
    editor: vscode.TextEditor, first: number, last: number, reading: ReturnType<LogFiles['dateReading']>, drawing: Map<string, vscode.DecorationOptions[]>,
  ): void {
    const lines = Array.from({ length: last - first + 1 }, (_, i) => editor.document.lineAt(first + i).text.slice(0, MAX_CHARS));
    const clean = lines.map(l => new CleanLine(l));
    const texts = clean.map(l => l.text);
    const own = this.runners.map(({ runner }) => this.runPattern(runner, texts));
    const type = this.logs.typeOf(editor.document);
    const view = this.combined?.view(editor.document);
    let style = this.styleBefore(editor.document, first);
    /** In a combined tab, the terminal style that each log has left on. */
    const styles = new Map<number, AnsiStyle>();

    lines.forEach((raw, i) => {
      const line = first + i;
      const hidden = this.mask.hiddenOn(editor, line);
      const add = (key: string, span: Span, more?: Partial<vscode.DecorationOptions>): void => {
        if (span.end <= span.start || overlapsAny(span, hidden)) { return; }
        const list = drawing.get(key) ?? [];
        list.push({ range: new vscode.Range(line, span.start, line, span.end), ...more });
        drawing.set(key, list);
      };

      const from = view?.build.lines[line];
      if (from) { style = styles.get(from.log) ?? this.styleInLog(view!, from.log, from.line); }
      const ansi = readAnsi(raw, style);
      style = ansi.end;
      if (from) { styles.set(from.log, style); }
      // In a combined tab the column shows the time, so the line's own is squeezed away, and other dates are left alone.
      const own_entry = from?.entry === undefined ? undefined : view!.logs[from.log].entries[from.entry];
      if (this.standardDates && own_entry?.collapse) { add('collapsed', own_entry.collapse); }
      ansi.codes.forEach(code => add('code', code));
      ansi.styled.forEach(part => add(this.ansiKey(part.style), part));

      const taken: Span[] = [...ansi.styled];
      for (const date of editor.document.uri.scheme === SCHEME ? [] : findDates(texts[i], reading)) {
        const span = clean[i].toRaw(date);
        const written = texts[i].slice(date.start, date.end);
        if (date.doubt) {
          if (this.standardDates) { add('hoverOnly', span, { hoverMessage: DOUBTS[date.doubt] }); }
          continue;
        }
        const shown = this.standardDates ? formatDate(date, this.settings.datePattern, this.settings.timeZone) : written;
        if (shown === written) { continue; }
        taken.push(span);
        add('date shown', span, { hoverMessage: this.dateHover(written, date.offset === undefined), renderOptions: { before: { contentText: shown } } });
      }
      own.forEach((found, n) => {
        for (const span of found[i].map(s => clean[i].toRaw(s))) {
          add(this.runners[n].key, span);
          taken.push(span);
        }
      });
      if (this.settings.highlight) {
        for (const part of findParts(texts[i], from ? view!.logs[from.log].type : type)) {
          const span = clean[i].toRaw(part);
          for (const free of without(span, taken)) { add(part.kind, free); }
        }
      }
    });
  }

  private dateHover(written: string, noZone: boolean): vscode.MarkdownString {
    const hover = new vscode.MarkdownString('As written in the file: ').appendText(written);
    if (noZone && this.settings.timeZone !== 'asWritten') { hover.appendMarkdown('\n\nIt has no time zone, so the time is not shifted.'); }
    return hover;
  }

  private runPattern(runner: PatternRunner, texts: string[]): Span[][] {
    const wasBroken = runner.broken;
    const found = runner.match(texts);
    if (runner.broken && !wasBroken) { this.onPatternFailure(runner.pattern.position); }
    return found;
  }

  /** The terminal style that the earlier lines of one log left on. Other logs have no say. */
  private styleInLog(view: View, log: number, line: number): AnsiStyle {
    let style: AnsiStyle = {};
    const { lines } = view.logs[log];
    for (let i = Math.max(0, line - ANSI_LOOK_BACK); i < line; i++) {
      if (hasAnsi(lines[i])) { style = readAnsi(lines[i].slice(0, MAX_CHARS), style).end; }
    }
    return style;
  }

  /** The terminal style that earlier lines left on. */
  private styleBefore(document: vscode.TextDocument, line: number): AnsiStyle {
    let style: AnsiStyle = {};
    for (let i = Math.max(0, line - ANSI_LOOK_BACK); i < line; i++) {
      const { text } = document.lineAt(i);
      if (hasAnsi(text)) { style = readAnsi(text.slice(0, MAX_CHARS), style).end; }
    }
    return style;
  }

  private ansiKey(style: AnsiStyle): string {
    const key = `ansi ${JSON.stringify(Object.entries(style).sort())}`;
    if (!this.ansiTypes.has(key) && this.ansiTypes.size < MAX_ANSI_STYLES) {
      this.ansiTypes.set(key, vscode.window.createTextEditorDecorationType(ansiOptions(style)));
    }
    return key;
  }

  private makeTypes(): void {
    const make = (key: string, options: vscode.DecorationRenderOptions): void => {
      this.types.set(key, vscode.window.createTextEditorDecorationType(options));
    };
    for (const kind of KINDS) {
      const { colors, palette } = this.settings;
      make(kind, isLevel(kind)
        ? levelOptions(toColor(levelColor(kind, palette, colors[kind])), levelStyle(kind, palette))
        : { color: toColor(colors[kind]) ?? new vscode.ThemeColor(`simpleLogViewer.${kind}`) });
    }
    make('hoverOnly', {});
    make('code', REMOVED);
    make('collapsed', COLLAPSED);
    make('date shown', { ...COLLAPSED, before: { color: toColor(this.settings.colors.date) ?? new vscode.ThemeColor('simpleLogViewer.date') } });
    this.runners = this.settings.customHighlights.map((pattern, i) => {
      make(`own ${i}`, patternOptions(pattern));
      return { runner: new PatternRunner(pattern, MAX_PATTERN_CHARS), key: `own ${i}` };
    });
  }

  private clearTypes(): void {
    [...this.types.values(), ...this.ansiTypes.values()].forEach(t => t.dispose());
    this.types.clear();
    this.ansiTypes.clear();
  }
}

const toColor = (value: string | undefined): string | vscode.ThemeColor | undefined =>
  value === undefined || value.startsWith('#') ? value : new vscode.ThemeColor(value);

function levelOptions(color: string | vscode.ThemeColor | undefined, { bold, italic, underline, block }: LevelStyle): vscode.DecorationRenderOptions {
  return {
    color: block ? new vscode.ThemeColor('editor.background') : color,
    backgroundColor: block ? color : undefined,
    fontWeight: bold ? 'bold' : undefined,
    fontStyle: italic ? 'italic' : undefined,
    textDecoration: underline && `underline ${underline}`,
  };
}

function patternOptions({ style, color }: HighlightPattern): vscode.DecorationRenderOptions {
  return {
    color: toColor(color),
    fontWeight: style === 'bold' ? 'bold' : undefined,
    fontStyle: style === 'italic' ? 'italic' : undefined,
    textDecoration: style === 'underline' ? 'underline' : style === 'strikethrough' ? 'line-through' : undefined,
  };
}

function ansiOptions(style: AnsiStyle): vscode.DecorationRenderOptions {
  const named = (value: string | undefined): string | vscode.ThemeColor | undefined => {
    if (value === undefined || value.startsWith('#')) { return value; }
    const n = Number(value);
    return new vscode.ThemeColor(`terminal.ansi${n > 7 ? 'Bright' : ''}${ANSI_NAMES[n % 8]}`);
  };
  const fg = named(style.fg), bg = named(style.bg);
  const lines = [style.underline && 'underline', style.strike && 'line-through'].filter(Boolean).join(' ');
  return {
    color: style.inverse ? bg ?? new vscode.ThemeColor('editor.background') : fg ?? new vscode.ThemeColor('editor.foreground'),
    backgroundColor: style.inverse ? fg ?? new vscode.ThemeColor('editor.foreground') : bg,
    fontWeight: style.bold ? 'bold' : undefined,
    fontStyle: style.italic ? 'italic' : undefined,
    opacity: style.dim ? '0.7' : undefined,
    textDecoration: lines || undefined,
  };
}

/** The parts of a span that none of the others touch. */
function without(span: Span, others: readonly Span[]): Span[] {
  let left = [span];
  for (const other of others) {
    left = left.flatMap(s => (overlaps(s, other)
      ? [{ start: s.start, end: other.start }, { start: other.end, end: s.end }].filter(p => p.end > p.start)
      : [s]));
  }
  return left;
}
