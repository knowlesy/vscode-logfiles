// Draws each log's name and the time in front of the lines of a combined tab, and says more when pointed at. None of it
// is part of the text.

import * as vscode from 'vscode';
import { SCHEME } from './combinedAddress';
import { showTime, inFile } from './combine';
import { Combined, isCombined, View } from './combined';
import { Mask } from './mask';
import { logColor } from './palettes';
import { Settings } from './settings';
import { columns, padColumns } from './logNames';
import { computerZone, offsetAt } from './zones';

const MARGIN = 100;
/** Spaces that a drawing keeps. */
const pad = (text: string, width: number): string => padColumns(text, width).replace(/ /g, '\u00a0');

export class CombinedDraw implements vscode.Disposable, vscode.HoverProvider {
  // Both are drawn before the first column, so VS Code's own boxes around a word don't take them in. The one made first
  // is drawn first.
  private readonly names = this.makeType();
  private readonly stamps = this.makeType();
  private readonly drawn = new WeakSet<vscode.TextEditor>();
  private widths = new WeakMap<View, { name: number; time: number; key: string }>();
  private readonly listeners: vscode.Disposable[];

  constructor(private readonly combined: Combined, private readonly mask: Mask, private readonly settings: () => Settings) {
    this.listeners = [
      vscode.window.onDidChangeVisibleTextEditors(() => this.paintAll()),
      vscode.window.onDidChangeTextEditorVisibleRanges(e => this.paint(e.textEditor)),
      vscode.workspace.onDidChangeTextDocument(e => { if (isCombined(e.document)) { this.paintAll(); } }),
      combined.onDidChange(() => this.paintAll()),
      vscode.languages.registerHoverProvider({ scheme: SCHEME }, this),
    ];
  }

  /** After a change of settings. */
  use(): void {
    this.widths = new WeakMap();
    this.paintAll();
  }

  paintAll(): void { vscode.window.visibleTextEditors.forEach(e => this.paint(e)); }

  dispose(): void { [...this.listeners, this.names, this.stamps].forEach(d => d.dispose()); }

  private makeType(): vscode.TextEditorDecorationType {
    return vscode.window.createTextEditorDecorationType({ rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed });
  }

  private paint(editor: vscode.TextEditor): void {
    const { document } = editor;
    if (!isCombined(document)) {
      if (this.drawn.delete(editor)) {
        editor.setDecorations(this.names, []);
        editor.setDecorations(this.stamps, []);
      }
      return;
    }
    const view = this.combined.view(document);
    const names: vscode.DecorationOptions[] = [], stamps: vscode.DecorationOptions[] = [];
    if (view) {
      const { datePattern, timeZone, palette, colors } = this.settings();
      const utc = timeZone === 'utc', computer = computerZone();
      const widths = this.measure(view, datePattern, utc, computer);
      const { lines, times } = view.build;
      const dateColor = colors.date?.startsWith('#') ? colors.date : new vscode.ThemeColor(colors.date ?? 'simpleLogViewer.date');
      for (const { start, end } of editor.visibleRanges) {
        for (let at = Math.max(0, start.line - MARGIN); at <= Math.min(lines.length - 1, end.line + MARGIN); at++) {
          const { log, entry } = lines[at];
          const source = view.logs[log];
          const time = entry === undefined ? '' : showTime(times[log].instants[entry], source.entries[entry].date.fraction, utc, computer, datePattern);
          const range = new vscode.Range(at, 0, at, 0);
          names.push({
            range,
            renderOptions: { before: {
              contentText: pad(source.name + (times[log].doubtful ? '?' : ''), widths.name + 2), width: `${widths.name + 2}ch`,
              color: new vscode.ThemeColor(logColor(source.colour, palette)),
            } },
          });
          stamps.push({ range, renderOptions: { before: { contentText: pad(time, widths.time + 2), width: `${widths.time + 2}ch`, color: dateColor } } });
        }
      }
      this.drawn.add(editor);
    }
    editor.setDecorations(this.names, names);
    editor.setDecorations(this.stamps, stamps);
  }

  /** The widest name, and the widest time the column can hold, so that what follows lines up. */
  private measure(view: View, pattern: string, utc: boolean, computer: string): { name: number; time: number } {
    const key = `${pattern} ${utc}`;
    let known = this.widths.get(view);
    if (known?.key !== key) {
      const { times } = view.build;
      const name = Math.max(0, ...view.logs.map((l, i) => (l.hidden || l.leftOut ? 0 : columns(l.name) + (times[i].doubtful ? 1 : 0))));
      let time = 0;
      const seen = new Set<string>();
      view.logs.forEach((log, i) => {
        if (log.hidden || log.leftOut) { return; }
        log.entries.forEach((entry, n) => {
          const at = times[i].instants[n];
          // The length of the fraction, the difference from UTC (Z is shorter than +01:00) and the day change how wide a time is.
          const shape = `${Math.min(3, entry.date.fraction.length)} ${utc ? 0 : offsetAt(computer, at)} ${Math.floor(at / 86_400_000)}`;
          if (seen.has(shape)) { return; }
          seen.add(shape);
          time = Math.max(time, showTime(at, entry.date.fraction, utc, computer, pattern).length);
        });
      });
      this.widths.set(view, known = { name, time, key });
    }
    return known;
  }

  /** Over the name or the time: which file the line is from, what was written, and what was assumed. */
  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const view = this.combined.view(document), found = this.combined.entryAt(document, position.line);
    if (!view || !found || position.character !== 0) { return undefined; }
    const { log } = found;
    const uri = vscode.Uri.parse(log.files[found.file] ?? log.files[0]);
    const written = this.combined.writtenTime(document, position.line, this.mask.reader());
    const words = view.build.times[view.build.lines[position.line].log].words;
    const hover = new vscode.MarkdownString();
    hover.appendText(`${log.name}: line ${found.line} of ${uri.scheme === 'file' ? uri.fsPath : uri.toString()}\n`);
    const first = inFile(log.starts, found.entry.line);
    const elsewhere = first.line === found.line && first.file === found.file ? '' : ` (on line ${first.line})`;
    hover.appendText(written === undefined ? 'Time as written: hidden\n' : `Time as written: ${written}${elsewhere}\n`);
    hover.appendText(`${words.charAt(0).toUpperCase()}${words.slice(1)}.\n`);
    const args = encodeURIComponent(JSON.stringify([document.uri.toString(), position.line]));
    hover.appendMarkdown(`[Open Original Line](command:simpleLogViewer.openOriginalLine?${args})`);
    hover.isTrusted = { enabledCommands: ['simpleLogViewer.openOriginalLine'] };
    return new vscode.Hover(hover, new vscode.Range(position.line, 0, position.line, 0));
  }
}
