// Marks the lines of some levels in the scroll bar, for the whole file: those in the settings, and one the user clicked.

import * as vscode from 'vscode';
import { BAD, Level, LEVELS } from './levels';
import { LevelIndex } from './levelIndex';
import { LogFiles } from './logFiles';
import { levelColor } from './palettes';
import { Settings } from './settings';

/** A scroll bar has fewer dots than this from top to bottom, so more marks for a level could not be seen. */
const MAX_MARKS = 2000;
const DELAY_MS = 200;

export class Marks implements vscode.Disposable {
  private types = new Map<Level, vscode.TextEditorDecorationType>();
  /** For the level that was clicked. These go across the whole scroll bar. */
  private wideTypes = new Map<Level, vscode.TextEditorDecorationType>();
  private readonly picks = new WeakMap<vscode.TextDocument, Level>();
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

  /** The level the user clicked for this file. */
  picked(document: vscode.TextDocument): Level | undefined { return this.picks.get(document); }

  /** Marks a level too, instead of the one before, or stops if it is that one. */
  toggle(document: vscode.TextDocument, level: Level): void {
    if (this.picks.get(document) === level) { this.picks.delete(document); } else { this.picks.set(document, level); }
    vscode.window.visibleTextEditors.filter(e => e.document === document).forEach(e => this.mark(e));
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.listeners.forEach(l => l.dispose());
    this.clearTypes();
  }

  private markSoon(): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      vscode.window.visibleTextEditors.forEach(e => this.mark(e));
    }, DELAY_MS);
  }

  private mark(editor: vscode.TextEditor): void {
    const pick = this.picks.get(editor.document);
    // The counts can also be asked for in a file that isn't a log.
    const wanted = this.logs.isLog(editor.document) ? this.settings.marks : [];
    const any = pick !== undefined || wanted.length > 0;
    if (!any && !this.marked.has(editor)) { return; }
    if (any) { this.marked.add(editor); } else { this.marked.delete(editor); }
    const lines = any ? this.index.of(editor.document).spread(MAX_MARKS) : undefined;
    const draw = (type: vscode.TextEditorDecorationType, level: Level, on: boolean): void =>
      editor.setDecorations(type, on && lines ? lines[level].map(line => new vscode.Range(line, 0, line, 0)) : []);
    for (const [level, type] of this.wideTypes) { draw(type, level, level === pick); }
    for (const [level, type] of this.types) { draw(type, level, wanted.includes(level)); }
  }

  /** Made from the least serious level to the worst, after the wide ones. VS Code draws later ones on top. */
  private makeTypes(): void {
    const { colors, palette } = this.settings;
    const { Full, Right } = vscode.OverviewRulerLane;
    const make = (level: Level, overviewRulerLane: vscode.OverviewRulerLane): vscode.TextEditorDecorationType => {
      const color = levelColor(level, palette, colors[level]);
      return vscode.window.createTextEditorDecorationType({ overviewRulerColor: color.startsWith('#') ? color : new vscode.ThemeColor(color), overviewRulerLane });
    };
    for (const level of LEVELS) { this.wideTypes.set(level, make(level, Full)); }
    for (const level of LEVELS) { this.types.set(level, make(level, BAD.includes(level) ? Full : Right)); }
  }

  private clearTypes(): void {
    [...this.types.values(), ...this.wideTypes.values()].forEach(t => t.dispose());
    this.types.clear();
    this.wideTypes.clear();
  }
}
