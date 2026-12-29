// How many lines of each level the log in front has, in a pane in the side bar on the right.

import * as vscode from 'vscode';
import { frontEditor } from './frontEditor';
import { Level } from './levels';
import { LevelIndex } from './levelIndex';
import { levelIcon } from './levelIcons';
import { LogFiles } from './logFiles';
import { levelColor } from './palettes';
import { Settings } from './settings';
import { SideBar } from './sideBar';

const VIEW = 'simpleLogViewer.counts';
/** In the order they are shown. The first three always show, even at zero. */
const ROWS: [Level, string][] = [['error', 'Error'], ['warning', 'Warning'], ['info', 'Info'], ['fatal', 'Fatal'], ['debug', 'Debug'], ['trace', 'Trace']];
const ALWAYS = 3;
const DELAY_MS = 100;
const CLOSED = 'countsClosed';

export class CountsPane implements vscode.TreeDataProvider<vscode.TreeItem>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<vscode.TreeItem>;
  private readonly bar: SideBar;
  private readonly listeners: vscode.Disposable[];
  private items: vscode.TreeItem[] = [];
  private timer: NodeJS.Timeout | undefined;
  private work: Promise<void> = Promise.resolve();
  /** The pane is being opened or closed here, and not by the user. */
  private moving = false;
  /** The document whose lines are counted now. */
  private shown: vscode.TextDocument | undefined;
  /** A file that isn't a log, but whose counts were asked for. */
  private asked: vscode.TextDocument | undefined;

  constructor(
    private readonly logs: LogFiles, private readonly index: LevelIndex, private readonly state: vscode.Memento, workspaceState: vscode.Memento,
    private readonly settings: () => Settings,
  ) {
    this.view = vscode.window.createTreeView(VIEW, { treeDataProvider: this });
    this.bar = new SideBar(this.view, workspaceState);
    this.listeners = [
      vscode.window.onDidChangeActiveTextEditor(() => this.updateSoon()),
      logs.onDidChange(() => this.updateSoon()),
      index.onDidChange(document => { if (document === this.shown) { this.updateSoon(); } }),
      this.view.onDidChangeVisibility(({ visible }) => this.onVisibility(visible)),
    ];
    this.updateSoon();
  }

  getTreeItem(item: vscode.TreeItem): vscode.TreeItem { return item; }
  getParent(): undefined { return undefined; }
  getChildren(item?: vscode.TreeItem): vscode.TreeItem[] { return item ? [] : this.items; }

  updateSoon(): void { this.timer ??= setTimeout(() => void this.update(), DELAY_MS); }

  /** Opens the pane for the file in front, even if it isn't a log or the pane was closed before. */
  async open(document: vscode.TextDocument): Promise<void> {
    this.asked = document;
    await this.state.update(CLOSED, false);
    await this.update();
    if (!this.view.visible && this.items.length) { await this.view.reveal(this.items[0], { select: false, focus: false }); }
  }

  dispose(): void {
    clearTimeout(this.timer);
    [...this.listeners, this.view, this.changed].forEach(d => d.dispose());
  }

  /** Remembers when the user closes the pane while a log is in front, so that it stays closed until they open it. */
  private onVisibility(visible: boolean): void {
    if (this.moving || !this.shown) { return; }
    if (!visible) {
      if (this.shown === this.asked) { this.asked = undefined; }
      void this.bar.forget();
    }
    if (this.logs.isLog(this.shown)) { void this.state.update(CLOSED, !visible); }
  }

  /** One at a time, so that fast switches between files can't mix up opening and closing. */
  private update(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.work = this.work.then(() => this.refresh()).catch(() => undefined);
    return this.work;
  }

  private async refresh(): Promise<void> {
    const document = frontEditor()?.document;
    if (document !== this.asked) { this.asked = undefined; }
    const show = document && (document === this.asked || (this.settings().countsPane && this.logs.isLog(document)));
    this.moving = true;
    try {
      if (show) { await this.show(document); } else { await this.hide(); }
    } finally {
      this.moving = false;
    }
  }

  private async show(document: vscode.TextDocument): Promise<void> {
    if (!this.shown) { await vscode.commands.executeCommand('setContext', 'simpleLogViewer.showCounts', true); }
    this.shown = document;
    const levels = this.index.of(document), { colors, palette } = this.settings();
    this.items = ROWS.filter(([level], i) => i < ALWAYS || levels.counts[level]).map(([level, name]) => row(level, name, levelIcon(level, levelColor(level, palette, colors[level])), levels.counts[level]));
    this.view.description = document.uri.path.split('/').pop();
    this.view.message = levels.done ? undefined : 'Counting...';
    this.changed.fire();
    if (!this.state.get(CLOSED, false)) { await this.bar.open(this.items[0]); }
  }

  private async hide(): Promise<void> {
    await this.bar.close();
    if (!this.shown) { return; }
    this.shown = undefined;
    await vscode.commands.executeCommand('setContext', 'simpleLogViewer.showCounts', false);
  }
}

function row(level: Level, name: string, icon: vscode.TreeItem['iconPath'], count: number): vscode.TreeItem {
  const item = new vscode.TreeItem(name), shown = count.toLocaleString();
  item.id = level;
  item.description = shown;
  item.iconPath = icon;
  item.tooltip = count ? `${shown} ${name.toLowerCase()} ${count === 1 ? 'line' : 'lines'}. Click to go to the next one.` : `No ${name.toLowerCase()} lines.`;
  item.accessibilityInformation = { label: `${name}: ${shown}` };
  if (count) {
    // Rows with lines to go to get their own buttons, which package.json picks by this value.
    item.contextValue = level;
    item.command = { command: `simpleLogViewer.next.${level}`, title: 'Go to the Next One' };
  }
  return item;
}
