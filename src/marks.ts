// Marks the levels in the settings in the scroll bar, for the whole file, and highlights in the file the lines of a level
// that the user clicked. A click never changes the scroll bar or the minimap.

import * as vscode from 'vscode';
import { afterArrow, afterClick, Clicked, Pick } from './highlighted';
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
  /** The level that was clicked, and in which file. There is one for the whole window. */
  private pick: Clicked<vscode.TextDocument> | undefined;
  private readonly picking = new vscode.EventEmitter<void>();
  /** Fires when the clicked level changes. */
  readonly onDidPick = this.picking.event;
  private timer: NodeJS.Timeout | undefined;
  private readonly marked = new WeakSet<vscode.TextEditor>();
  private readonly listeners: vscode.Disposable[];

  /** `logAt` names the log that a line of a combined tab is from. */
  constructor(
    private settings: Settings, private readonly logs: LogFiles, private readonly index: LevelIndex, private readonly landing: Landing,
    private readonly logAt: (document: vscode.TextDocument, line: number) => Pick | undefined = () => undefined,
  ) {
    this.makeTypes();
    this.listeners = [
      vscode.window.onDidChangeVisibleTextEditors(() => this.markSoon()),
      // The line that an arrow went to keeps its own colour. One that isn't of the clicked level ends that highlight.
      landing.onDidMove(editor => {
        const line = landing.lineIn(editor);
        if (line !== undefined && this.pick) { this.set(afterArrow(this.pick, editor.document, this.index.at(editor.document, line))); }
        this.highlight(editor);
      }),
      vscode.workspace.onDidCloseTextDocument(document => this.clear(document)),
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

  /** The level the user clicked, if it was in this file. */
  picked(document: vscode.TextDocument): Pick | undefined { return this.pick?.document === document ? this.pick.level : undefined; }

  /** Highlights a level, instead of any other, or stops if it is that one. */
  toggle(document: vscode.TextDocument, level: Pick): void { this.set(afterClick(this.pick, document, level)); }

  /** Stops highlighting in a file. */
  clear(document: vscode.TextDocument): void {
    if (this.pick?.document === document) { this.set(undefined); }
  }

  private set(pick: Clicked<vscode.TextDocument> | undefined): void {
    const before = this.pick;
    if (pick === before) { return; }
    this.pick = pick;
    vscode.window.visibleTextEditors.filter(e => e.document === before?.document || e.document === pick?.document).forEach(e => this.highlight(e));
    this.picking.fire();
  }

  /** The lines on screen changed without the text changing. */
  again(): void { this.markSoon(); }

  dispose(): void {
    clearTimeout(this.timer);
    this.listeners.forEach(l => l.dispose());
    this.clearTypes();
    this.lineType.dispose();
    this.picking.dispose();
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
    const pick = this.picked(document);
    const ranges: vscode.Range[] = [];
    if (pick) {
      for (const { start, end } of editor.visibleRanges) {
        for (let line = Math.max(0, start.line - MARGIN); line <= Math.min(document.lineCount - 1, end.line + MARGIN); line++) {
          const own: Pick | undefined = pick.startsWith('log:') ? this.logAt(document, line) : this.index.at(document, line);
          if (line !== this.landing.lineIn(editor) && own === pick) { ranges.push(new vscode.Range(line, 0, line, 0)); }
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
