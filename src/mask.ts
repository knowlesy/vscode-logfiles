// Hides secrets on screen. Lines that haven't been read yet are covered whole, so scrolling can't show a secret first.

import * as vscode from 'vscode';
import { SCHEME } from './combinedAddress';
import { Block, readWindow } from './combinedSecrets';
import type { Combined, View } from './combined';
import { any, Ticks } from './hiding';
import { Pattern, PatternRunner } from './patterns';
import { Revealed } from './reveal';
import { CONTEXT_LINES, Lines, linesToRead } from './scanWindow';
import { MAX_LINE, SecretFinder } from './secrets';
import { Span } from './spans';

/** Long enough to tell a click from the start of a drag or a double-click. */
const CLICK_MS = 200;
/** Far past the end of any file. VS Code cuts it back to the real end, including lines added a moment ago. */
const BEYOND = 2 ** 30;

/** What was found for one editor. */
interface Reading {
  version: number;
  windows: Lines[];
  values: Map<number, Span[]>;
  blocks: (Block | { first: number; last: number; lines?: undefined })[];
  /** In a combined tab, what was on each line. Undefined there if that isn't known, and then all is covered. */
  view?: View;
}

export class Mask implements vscode.Disposable {
  on = false;
  private finder = new SecretFinder({ secrets: false, emails: false, ips: false });
  private patterns: PatternRunner[] = [];
  private readonly readings = new Map<vscode.TextEditor, Reading>();
  private readonly drawn = new WeakSet<vscode.TextEditor>();
  private readonly shown = new Map<string, Revealed>();
  private readonly hidden = vscode.window.createTextEditorDecorationType({
    opacity: '0',
    color: 'transparent',
    backgroundColor: new vscode.ThemeColor('simpleLogViewer.hiddenBackground'),
    border: '1px solid',
    borderColor: new vscode.ThemeColor('simpleLogViewer.hiddenBorder'),
    rangeBehavior: vscode.DecorationRangeBehavior.OpenOpen,
  });
  private readonly cover = vscode.window.createTextEditorDecorationType({
    opacity: '0', color: 'transparent', rangeBehavior: vscode.DecorationRangeBehavior.OpenOpen,
  });
  private readonly hover = new vscode.MarkdownString('Hidden by Simple Log Viewer. Click to show this value, and click again to hide it.');
  private readonly changed = new vscode.EventEmitter<void>();
  /** Fires after a click or a command shows or hides values. */
  readonly onDidChange = this.changed.event;
  private readonly listeners: vscode.Disposable[];
  private clickTimer: NodeJS.Timeout | undefined;
  private combined: Combined | undefined;
  /** Combined tabs whose newest text isn't there yet, with the first line that will change. */
  private readonly changing = new WeakMap<vscode.TextDocument, number>();

  /** `onPatternFailure` is told once about each of the user's patterns that took too long, by its place in the list. */
  constructor(private readonly onPatternFailure: (position: number) => void) {
    this.listeners = [
      vscode.window.onDidChangeVisibleTextEditors(editors => this.onEditors(editors)),
      vscode.window.onDidChangeTextEditorVisibleRanges(e => this.update(e.textEditor)),
      vscode.workspace.onDidChangeTextDocument(e => this.onEdit(e)),
      vscode.workspace.onDidCloseTextDocument(d => this.shown.delete(d.uri.toString())),
      vscode.window.onDidChangeTextEditorSelection(e => this.onSelection(e)),
    ];
  }

  /** Where to ask what is on the lines of a combined tab. */
  knows(combined: Combined): void { this.combined = combined; }

  /** What finds the hidden things now, or undefined while nothing is hidden. */
  reader(): SecretFinder | undefined { return this.on ? this.finder : undefined; }

  /**
   * One finder for each kind of thing that can be hidden, for a copy that may be hidden later. Secrets, emails and the
   * user's patterns count whether ticked now or not. IP addresses only if ticked, or every one in the copy could go.
   */
  everything(ticks: Ticks, patterns: readonly Pattern[]): SecretFinder[] {
    const none = { secrets: false, emails: false, ips: false };
    return [
      new SecretFinder({ ...none, secrets: true }), new SecretFinder({ ...none, emails: true }),
      ...(ticks.ipAddresses ? [new SecretFinder({ ...none, ips: true })] : []),
      ...(patterns.length ? [new SecretFinder(none, patterns.map(p => new PatternRunner(p, MAX_LINE)))] : []),
    ];
  }

  /**
   * A combined tab is about to get new text: cover it from the first line that changes, before the change arrives.
   * Without such a line only what is on each line has changed. Either way, values shown by a click are hidden again.
   */
  coverFrom(document: vscode.TextDocument, from: number | undefined): void {
    this.shown.delete(document.uri.toString());
    if (!this.on) { return; }
    const editors = vscode.window.visibleTextEditors.filter(e => e.document === document);
    // After two changes in a row the cover starts at the earlier of their lines.
    if (from !== undefined) { this.changing.set(document, Math.min(from, this.changing.get(document) ?? from)); }
    for (const editor of editors) {
      if (from === undefined) {
        this.readings.delete(editor);
        this.update(editor);
      } else {
        const reading = this.readings.get(editor);
        editor.setDecorations(this.cover, [...coverRanges(document, reading?.windows ?? []), coveredFrom(this.changing.get(document)!)]);
      }
    }
    this.changed.fire();
  }

  /** Takes what to hide from now on. Values shown by a click are hidden again. */
  use(hide: Ticks, patterns: readonly Pattern[]): void {
    this.on = any(hide);
    this.patterns = hide.patterns ? patterns.map(p => new PatternRunner(p, MAX_LINE)) : [];
    this.finder = new SecretFinder({ secrets: hide.secrets, emails: hide.emails, ips: hide.ipAddresses }, this.patterns);
    this.hideAll();
  }

  /** Hides every value that was shown by a click. */
  hideAll(): void {
    this.shown.clear();
    this.readings.clear();
    vscode.window.visibleTextEditors.forEach(e => this.update(e));
    this.changed.fire();
  }

  /** What is hidden on a line now. A line that hasn't been read counts as hidden whole. */
  hiddenOn(editor: vscode.TextEditor, line: number): Span[] {
    if (!this.on) { return []; }
    const reading = this.readings.get(editor);
    const values = reading?.version === editor.document.version ? reading.values.get(line) : undefined;
    if (!reading || !values) { return [{ start: 0, end: Number.MAX_SAFE_INTEGER }]; }
    return values.filter(v => !this.isShown(editor.document, reading, line, v));
  }

  /** Shows or hides the value at the cursor. False if there is none. */
  toggleAtCursor(editor: vscode.TextEditor): boolean {
    const { active } = editor.selection;
    return this.toggle(editor, active, (v, column) => v.start <= column && column <= v.end);
  }

  dispose(): void {
    clearTimeout(this.clickTimer);
    this.listeners.forEach(l => l.dispose());
    this.hidden.dispose();
    this.cover.dispose();
    this.changed.dispose();
  }

  private onEditors(editors: readonly vscode.TextEditor[]): void {
    for (const editor of this.readings.keys()) {
      if (!editors.includes(editor)) { this.readings.delete(editor); }
    }
    // A value shown in a tab is hidden again once no editor shows that file.
    const open = new Set(editors.map(e => e.document.uri.toString()));
    for (const uri of this.shown.keys()) {
      if (!open.has(uri)) { this.shown.delete(uri); }
    }
    editors.forEach(e => this.update(e));
  }

  private onEdit({ document, contentChanges }: vscode.TextDocumentChangeEvent): void {
    if (!this.on || !contentChanges.length) { return; }
    // A tab built again hides what was shown.
    if (document.uri.scheme === SCHEME) { this.shown.delete(document.uri.toString()); }
    const shown = this.shown.get(document.uri.toString());
    for (const c of contentChanges) { shown?.onChange({ offset: c.rangeOffset, removed: c.rangeLength, added: c.text.length }); }
    this.updateAll(document);
  }

  private updateAll(document: vscode.TextDocument): void {
    vscode.window.visibleTextEditors.filter(e => e.document === document).forEach(e => this.update(e));
  }

  private update(editor: vscode.TextEditor): void {
    const { document } = editor;
    if (!this.on) {
      if (this.drawn.delete(editor)) {
        editor.setDecorations(this.hidden, []);
        editor.setDecorations(this.cover, []);
      }
      return;
    }
    const before = this.readings.get(editor);
    const visible = editor.visibleRanges.map(r => ({ first: r.start.line, last: r.end.line }));
    const view = this.combined?.view(document);
    const covered = before?.version === document.version && before.view === view && visible.length > 0
      && visible.every(v => before.windows.some(w => (w.first === 0 || w.first <= v.first - 200) && (w.last >= document.lineCount - 1 || w.last >= v.last + 200)));
    if (covered) { return; }
    this.readings.set(editor, this.read(document, visible, view));
    this.draw(editor);
  }

  private read(document: vscode.TextDocument, visible: Lines[], view: View | undefined): Reading {
    const combined = document.uri.scheme === SCHEME;
    // A combined tab whose lines aren't known stays covered.
    if (combined && !view) { return { version: document.version, windows: [], values: new Map(), blocks: [] }; }
    const windows = linesToRead(visible, document.lineCount, line => document.lineAt(line).text.length);
    const values: Reading['values'] = new Map(), blocks: Reading['blocks'] = [];
    const working = this.patterns.filter(p => !p.broken);
    for (const { first, last } of windows) {
      if (view) {
        // Each log is read by itself, never with the lines of the others around.
        const found = readWindow(this.finder, view.build.lines, view.logs, { first, last });
        for (let line = first; line <= last; line++) { values.set(line, found.spans.get(line) ?? []); }
        blocks.push(...found.blocks);
        continue;
      }
      const from = Math.max(0, first - CONTEXT_LINES), to = Math.min(document.lineCount - 1, last + CONTEXT_LINES);
      const lines = Array.from({ length: to - from + 1 }, (_, i) => document.lineAt(from + i).text);
      const open = this.finder.blockBefore(line => document.lineAt(line).text, document.lineCount, from);
      const found = this.finder.find(lines, open);
      for (let line = first; line <= last; line++) { values.set(line, found.spans[line - from]); }
      blocks.push(...found.blocks.map(b => ({ first: Math.max(first, b.first + from), last: Math.min(last, b.last + from) })));
    }
    working.filter(p => p.broken).forEach(p => this.onPatternFailure(p.pattern.position));
    return { version: document.version, windows, values, blocks, view };
  }

  private draw(editor: vscode.TextEditor): void {
    const { document } = editor;
    const reading = this.readings.get(editor)!;
    const ranges: vscode.DecorationOptions[] = [];
    for (const [line, values] of reading.values) {
      for (const v of values) {
        if (!this.isShown(document, reading, line, v)) { ranges.push({ range: new vscode.Range(line, v.start, line, v.end), hoverMessage: this.hover }); }
      }
    }
    editor.setDecorations(this.hidden, ranges);
    const cover = coverRanges(document, reading.windows);
    const coming = this.changing.get(document);
    // Until the newest text is there, its cover stays.
    if (coming !== undefined && this.combined?.isNewest(document)) { this.changing.delete(document); }
    else if (coming !== undefined) { cover.push(coveredFrom(coming)); }
    editor.setDecorations(this.cover, cover);
    this.drawn.add(editor);
  }

  /** The offsets of a whole value. For a line in a block, such as a private key, that is the block. */
  private whole(document: vscode.TextDocument, reading: Reading, line: number, value: Span): Span {
    const block = reading.blocks.find(b => (b.lines ? b.lines.has(line) : b.first <= line && line <= b.last));
    if (!block) { return { start: document.offsetAt(new vscode.Position(line, value.start)), end: document.offsetAt(new vscode.Position(line, value.end)) }; }
    return { start: document.offsetAt(new vscode.Position(block.first, 0)), end: document.offsetAt(new vscode.Position(block.last, BEYOND)) };
  }

  private isShown(document: vscode.TextDocument, reading: Reading, line: number, value: Span): boolean {
    const shown = this.shown.get(document.uri.toString());
    return !!shown?.any && shown.has(this.whole(document, reading, line, value));
  }

  private toggle(editor: vscode.TextEditor, at: vscode.Position, isAt: (value: Span, column: number) => boolean): boolean {
    const { document } = editor;
    const reading = this.readings.get(editor);
    if (!this.on || reading?.version !== document.version) { return false; }
    const value = reading.values.get(at.line)?.find(v => isAt(v, at.character));
    if (!value) { return false; }
    const key = document.uri.toString();
    const shown = this.shown.get(key) ?? new Revealed();
    this.shown.set(key, shown);
    shown.toggle(this.whole(document, reading, at.line, value));
    vscode.window.visibleTextEditors.filter(e => e.document === document && this.readings.has(e)).forEach(e => this.draw(e));
    // VS Code reports a click only when it moves the cursor, so the cursor waits at the end for the next one.
    const end = new vscode.Position(at.line, value.end);
    editor.selection = new vscode.Selection(end, end);
    this.changed.fire();
    return true;
  }

  private onSelection({ textEditor, selections, kind }: vscode.TextEditorSelectionChangeEvent): void {
    if (!this.on) { return; }
    clearTimeout(this.clickTimer);
    const [click] = selections;
    if (kind !== vscode.TextEditorSelectionChangeKind.Mouse || selections.length !== 1 || !click.isEmpty) { return; }
    // In a combined tab a click on a name lands here too, and must not show a value.
    if (textEditor.document.uri.scheme === SCHEME && click.active.character === 0) { return; }
    this.clickTimer = setTimeout(() => {
      if (!textEditor.selection.isEqual(click)) { return; }
      this.toggle(textEditor, click.active, (v, column) => (v.end - v.start === 1 ? column === v.start : v.start < column && column < v.end));
    }, CLICK_MS);
  }
}

/**
 * A cover for all text from a line on, while new text arrives. It starts a line early: VS Code's change can begin at the
 * end of the line before the first one that differs, which would push a cover that starts there past what is put in.
 */
const coveredFrom = (line: number): vscode.Range => new vscode.Range(Math.max(0, line - 1), 0, BEYOND, 0);

/** Everything outside the lines that were read. The last stretch also covers lines that are added at the end later. */
function coverRanges(document: vscode.TextDocument, windows: readonly Lines[]): vscode.Range[] {
  const ranges: vscode.Range[] = [];
  let from = 0;
  for (const { first, last } of windows) {
    if (first > from) { ranges.push(new vscode.Range(from, 0, first - 1, document.lineAt(first - 1).text.length)); }
    from = last + 1;
  }
  // A cover only grows over added text if it starts before it: at the last line break, when the last line is empty.
  const end = document.lineCount - 1;
  const start = from <= end ? new vscode.Position(from, 0)
    : end > 0 && !document.lineAt(end).text ? document.lineAt(end - 1).range.end : document.lineAt(end).range.end;
  ranges.push(new vscode.Range(start, new vscode.Position(BEYOND, 0)));
  return ranges;
}
