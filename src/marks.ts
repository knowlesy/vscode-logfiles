// Marks the lines of the chosen levels in the scroll bar, for the whole file.

import * as vscode from 'vscode';
import { Level, LEVELS } from './levels';
import { LevelIndex } from './levelIndex';
import { LogFiles } from './logFiles';
import { levelColor } from './palettes';
import { Settings } from './settings';

/** A scroll bar has fewer dots than this from top to bottom, so more marks for a level could not be seen. */
const MAX_MARKS = 2000;
const DELAY_MS = 200;

export class Marks implements vscode.Disposable {
  private types = new Map<Level, vscode.TextEditorDecorationType>();
  private timer: NodeJS.Timeout | undefined;
  private readonly marked = new WeakSet<vscode.TextEditor>();
  private readonly listeners: vscode.Disposable[];

  constructor(private settings: Settings, private readonly logs: LogFiles, private readonly index: LevelIndex) {
    this.makeTypes();
    this.listeners = [
      vscode.window.onDidChangeVisibleTextEditors(() => this.markSoon()),
      logs.onDidChange(() => this.markSoon()),
      index.onDidChange(() => this.markSoon()),
    ];
    this.markSoon();
  }

  use(settings: Settings): void {
    this.settings = settings;
    this.clearTypes();
    this.makeTypes();
    this.markSoon();
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.listeners.forEach(l => l.dispose());
    this.clearTypes();
  }

  private markSoon(): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      if (this.types.size) { vscode.window.visibleTextEditors.forEach(e => this.mark(e)); }
    }, DELAY_MS);
  }

  private mark(editor: vscode.TextEditor): void {
    const isLog = this.logs.isLog(editor.document);
    if (!isLog && !this.marked.has(editor)) { return; }
    if (isLog) { this.marked.add(editor); } else { this.marked.delete(editor); }
    const lines = isLog ? this.index.of(editor.document).spread(MAX_MARKS) : undefined;
    for (const [level, type] of this.types) { editor.setDecorations(type, (lines?.[level] ?? []).map(line => new vscode.Range(line, 0, line, 0))); }
  }

  /** Made from the least serious level to the worst. VS Code draws later ones on top. */
  private makeTypes(): void {
    const { marks, colors, palette } = this.settings;
    for (const level of LEVELS.filter(l => marks.includes(l))) {
      const color = levelColor(level, palette, colors[level]);
      this.types.set(level, vscode.window.createTextEditorDecorationType({
        overviewRulerColor: color.startsWith('#') ? color : new vscode.ThemeColor(color),
        overviewRulerLane: level === 'error' || level === 'fatal' ? vscode.OverviewRulerLane.Full : vscode.OverviewRulerLane.Right,
      }));
    }
  }

  private clearTypes(): void {
    this.types.forEach(t => t.dispose());
    this.types.clear();
  }
}
