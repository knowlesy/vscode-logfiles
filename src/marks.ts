// Marks the levels in the settings in the scroll bar, for the whole file, and highlights in the file the lines of a level
// that the user clicked. A click never changes the scroll bar or the minimap.

import * as vscode from 'vscode';
import { Landing } from './landing';
import { BAD, Level, LEVELS } from './levels';
import { LevelIndex } from './levelIndex';
import { LogFiles } from './logFiles';
import { levelColor } from './palettes';
import { Settings } from './settings';

/** A scroll bar has fewer dots than this from top to bottom, so more marks for a level could not be seen. */
const MAX_MARKS = 2000;
const DELAY_MS = 200;
/** Lines highlighted above and below the ones on screen, so that scrolling meets lines that are ready. */
const MARGIN = 200;

export class Marks implements vscode.Disposable {
  private types = new Map<Level, vscode.TextEditorDecorationType>();
  /** For the lines of the level that was clicked. */
  private readonly lineType = vscode.window.createTextEditorDecorationType({
    isWholeLine: true, backgroundColor: new vscode.ThemeColor('simpleLogViewer.levelLineBackground'),
    // A pale background is all that light themes leave readable, so lines above and below make it plain. A bar at the
    // start of the line would cover part of the first letter.
    borderColor: new vscode.ThemeColor('simpleLogViewer.levelLineBorder'), borderStyle: 'solid', borderWidth: '1px 0',
  });
  private readonly picks = new WeakMap<vscode.TextDocument, Level>();
  private timer: NodeJS.Timeout | undefined;
  private readonly marked = new WeakSet<vscode.TextEditor>();
  private readonly listeners: vscode.Disposable[];

  constructor(private settings: Settings, private readonly logs: LogFiles, private readonly index: LevelIndex, private readonly landing: Landing) {
    this.makeTypes();
    this.listeners = [
      vscode.window.onDidChangeVisibleTextEditors(() => this.markSoon()),
      // The line that an arrow went to keeps its own colour.
      landing.onDidMove(editor => this.highlight(editor)),
      logs.onDidChange(() => this.markSoon()),
      index.onDidChange(() => this.markSoon()),
      vscode.window.onDidChangeTextEditorVisibleRanges(e => this.highlight(e.textEditor)),
      vscode.workspace.onDidChangeTextDocument(() => this.markSoon()),
    ];
    this.markSoon();
  }

  use(settings: Settings): void {
    this.settings = settings;
    this.clearTypes();
    this.makeTypes();
    this.markSoon();
  }

  /** The level the user clicked for this file. */
  picked(document: vscode.TextDocument): Level | undefined { return this.picks.get(document); }

  /** Highlights a level, instead of the one before, or stops if it is that one. */
  toggle(document: vscode.TextDocument, level: Level): void {
    if (this.picks.get(document) === level) { this.picks.delete(document); } else { this.picks.set(document, level); }
    vscode.window.visibleTextEditors.filter(e => e.document === document).forEach(e => this.highlight(e));
  }

  /** Stops highlighting in a file. */
  clear(document: vscode.TextDocument): void {
    const pick = this.picks.get(document);
    if (pick) { this.toggle(document, pick); }
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.listeners.forEach(l => l.dispose());
    this.clearTypes();
    this.lineType.dispose();
  }

  private markSoon(): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      vscode.window.visibleTextEditors.forEach(e => {
        this.mark(e);
        this.highlight(e);
      });
    }, DELAY_MS);
  }

  private highlight(editor: vscode.TextEditor): void {
    const { document } = editor;
    const pick = this.picks.get(document);
    const ranges: vscode.Range[] = [];
    if (pick) {
      for (const { start, end } of editor.visibleRanges) {
        for (let line = Math.max(0, start.line - MARGIN); line <= Math.min(document.lineCount - 1, end.line + MARGIN); line++) {
          if (line !== this.landing.lineIn(editor) && this.index.at(document, line) === pick) { ranges.push(new vscode.Range(line, 0, line, 0)); }
        }
      }
    }
    editor.setDecorations(this.lineType, ranges);
  }

  private mark(editor: vscode.TextEditor): void {
    // The counts can also be asked for in a file that isn't a log.
    const wanted = this.logs.isLog(editor.document) ? this.settings.marks : [];
    const any = wanted.length > 0;
    if (!any && !this.marked.has(editor)) { return; }
    if (any) { this.marked.add(editor); } else { this.marked.delete(editor); }
    const lines = any ? this.index.of(editor.document).spread(MAX_MARKS) : undefined;
    for (const [level, type] of this.types) {
      editor.setDecorations(type, lines && wanted.includes(level) ? lines[level].map(line => new vscode.Range(line, 0, line, 0)) : []);
    }
  }

  /** Made from the least serious level to the worst. VS Code draws later ones on top. */
  private makeTypes(): void {
    const { colors, palette } = this.settings;
    const { Full, Right } = vscode.OverviewRulerLane;
    for (const level of LEVELS) {
      const color = levelColor(level, palette, colors[level]);
      this.types.set(level, vscode.window.createTextEditorDecorationType({
        overviewRulerColor: color.startsWith('#') ? color : new vscode.ThemeColor(color), overviewRulerLane: BAD.includes(level) ? Full : Right,
      }));
    }
  }

  private clearTypes(): void {
    this.types.forEach(t => t.dispose());
    this.types.clear();
  }
}
