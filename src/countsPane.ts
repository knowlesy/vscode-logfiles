// How many lines of each level the log in front has, in a pane in the side bar on the right.

import * as vscode from 'vscode';
import { ClosedPane } from './closedPane';
import { Combined, isCombined } from './combined';
import { isLogRow, LogRow, logRows, logsNode } from './combinedRows';
import { isLevel } from './levels';
import { frontEditor } from './frontEditor';
import { Level } from './levels';
import { LevelIndex } from './levelIndex';
import { levelIcon } from './levelIcons';
import { LogFiles } from './logFiles';
import { LogState, LogStates } from './logState';
import { Marks } from './marks';
import { optionRows, runTicked } from './optionsView';
import { levelColor } from './palettes';
import { Settings } from './settings';
import { SideBar } from './sideBar';

const VIEW = 'simpleLogViewer.counts';
/** In the order they are shown. The first three always show, even at zero. */
const ROWS: [Level, string][] = [['error', 'Error'], ['warning', 'Warning'], ['info', 'Info'], ['fatal', 'Fatal'], ['debug', 'Debug'], ['trace', 'Trace']];
const ALWAYS = 3;
const DELAY_MS = 100;

export class CountsPane implements vscode.TreeDataProvider<vscode.TreeItem>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<vscode.TreeItem | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<vscode.TreeItem>;
  private readonly bar: SideBar;
  private readonly listeners: vscode.Disposable[];
  private readonly closed: ClosedPane;
  private items: vscode.TreeItem[] = [];
  /** While a combined tab is in front: the Logs row and the logs under it. */
  private logList: vscode.TreeItem | undefined;
  private logRows: LogRow[] = [];
  /** The rows as VS Code has them, by their IDs. */
  private drawn = new Map<string, vscode.TreeItem>();
  /** Holds the log options, for people who want them here too. */
  private readonly options = new vscode.TreeItem('Log Options', vscode.TreeItemCollapsibleState.Expanded);
  private optionState: LogState | undefined;
  /** Part of each row's ID. A new one makes VS Code forget which row was clicked. */
  private round = 0;
  private timer: NodeJS.Timeout | undefined;
  private work: Promise<void> = Promise.resolve();
  /** The pane is being opened or closed here, and not by the user. */
  private moving = false;
  /** The document whose lines are counted now. */
  private shown: vscode.TextDocument | undefined;
  /** A file that isn't a log, but whose counts were asked for. */
  private asked: vscode.TextDocument | undefined;

  constructor(
    private readonly logs: LogFiles, private readonly index: LevelIndex, private readonly marks: Marks, states: LogStates,
    state: vscode.Memento, workspaceState: vscode.Memento, private readonly settings: () => Settings, private readonly combined: Combined,
  ) {
    this.view = vscode.window.createTreeView(VIEW, { treeDataProvider: this });
    this.bar = new SideBar(this.view, workspaceState);
    this.closed = new ClosedPane(state, () => settings().afterClosing);
    this.options.id = 'options';
    this.listeners = [
      vscode.window.onDidChangeActiveTextEditor(() => this.updateSoon()),
      logs.onDidChange(() => this.updateSoon()),
      index.onDidChange(document => { if (document === this.shown) { this.updateSoon(); } }),
      marks.onDidPick(() => this.updateSoon()),
      this.view.onDidChangeVisibility(({ visible }) => this.onVisibility(visible)),
      this.view.onDidChangeCheckboxState(event => this.onTick(event)),
      combined.onDidChange(() => this.updateSoon()),
      states.onDidChange(state => this.showOptions(state)),
    ];
    this.updateSoon();
  }

  getTreeItem(item: vscode.TreeItem): vscode.TreeItem { return item; }
  getParent(item: vscode.TreeItem): vscode.TreeItem | undefined { return isLogRow(item) ? this.logList : undefined; }
  getChildren(item?: vscode.TreeItem): vscode.TreeItem[] {
    if (item) { return item === this.logList ? this.logRows : item === this.options && this.optionState ? optionRows(this.optionState) : []; }
    const top = this.logList ? [...this.items, this.logList] : this.items;
    return this.settings().optionsInCountsPane && this.items.length ? [...top, this.options] : top;
  }

  updateSoon(): void { this.timer ??= setTimeout(() => void this.update(), DELAY_MS); }

  /** Opens the pane for the file in front, even if it isn't a log or the pane was closed before. */
  async open(document: vscode.TextDocument): Promise<void> {
    this.asked = document;
    await this.closed.open(document.uri.toString());
    await this.update();
    if (!this.view.visible && this.items.length) { await this.view.reveal(this.items[0], { select: false, focus: false }); }
  }

  dispose(): void {
    clearTimeout(this.timer);
    [...this.listeners, this.view, this.changed].forEach(d => d.dispose());
  }

  private showOptions(state: LogState): void {
    // Moving the cursor changes nothing here, most of the time.
    if (JSON.stringify(state) === JSON.stringify(this.optionState)) { return; }
    // The Logs row says whether Tail is on.
    if (this.logList && state.tail?.on !== this.optionState?.tail?.on) { this.updateSoon(); }
    this.optionState = state;
    if (this.settings().optionsInCountsPane) { this.changed.fire(this.options); }
  }

  /** Notices when the user closes or opens the pane while a log is in front. */
  private onVisibility(visible: boolean): void {
    if (this.moving || !this.shown) { return; }
    if (!visible) {
      if (this.shown === this.asked) { this.asked = undefined; }
      void this.bar.forget();
    }
    if (visible) { this.selectPicked(); }
    const file = this.shown.uri.toString();
    if (this.logs.isLog(this.shown)) { void (visible ? this.closed.open(file) : this.closed.close(file)); }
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
    this.closed.inFront(document?.uri.toString());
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
    const picked = this.marks.picked(document), clicked = this.clicked;
    if (clicked && clicked !== picked) { this.round++; }
    this.items = ROWS.filter(([level], i) => i < ALWAYS || levels.counts[level] || level === picked)
      .map(([level, name]) => row(level, name, levelIcon(level, levelColor(level, palette, colors[level])), levels.counts[level], level === picked, this.round));
    const view = this.combined.view(document);
    this.logList = isCombined(document) && view ? logsNode(view, this.optionState?.tail?.on === true, this.settings().timeZone === 'utc') : undefined;
    this.logRows = this.logList ? logRows(this.combined, document, picked, this.round, palette) : [];
    void vscode.commands.executeCommand('setContext', 'simpleLogViewer.someLogHidden', this.logRows.length > 0 && this.combined.logsOf(document).some(l => l.hidden));
    // In a combined tab a line that comes and goes above the list would move its tick boxes from under the pointer.
    const counting = levels.done ? undefined : 'Counting...';
    this.view.description = isCombined(document) && counting ? counting : document.uri.path.split('/').pop();
    this.view.message = isCombined(document) ? undefined : counting;
    this.redraw();
    // It can still be open from the file before this one.
    if (this.closed.isClosed(document.uri.toString())) { await this.bar.close(); } else { await this.bar.open(this.items[0]); }
    this.selectPicked();
  }

  /**
   * Draws only the rows that changed, where the list has the same rows as before. While VS Code reads a whole list again
   * it doesn't know its rows, and a tick made just then is lost.
   */
  private redraw(): void {
    const all = [...this.items, ...this.logList ? [this.logList] : [], ...this.logRows];
    const same = all.length === this.drawn.size && all.every(item => this.drawn.has(item.id!));
    if (!same) {
      this.drawn = new Map(all.map(item => [item.id!, item]));
      this.changed.fire(undefined);
      return;
    }
    const kept = <T extends vscode.TreeItem>(item: T): T => this.drawn.get(item.id!) as T;
    for (const item of all) {
      // VS Code writes the user's tick into the row it has, so that row is what is compared.
      const row = kept(item);
      if (JSON.stringify(row) === JSON.stringify(item)) { continue; }
      for (const key of Object.keys(row)) { if (!(key in item)) { delete (row as unknown as Record<string, unknown>)[key]; } }
      Object.assign(row, item);
      this.changed.fire(row);
    }
    this.items = this.items.map(kept);
    this.logList = this.logList && kept(this.logList);
    this.logRows = this.logRows.map(kept);
  }

  /** The level or log whose row VS Code shows as selected. */
  private get clicked(): string | undefined { return this.view.selection.map(pickOf).find(pick => pick !== undefined); }

  /** A tick on a log shows or hides it. A tick on an option does what a click on it does. */
  private onTick(event: vscode.TreeCheckboxChangeEvent<vscode.TreeItem>): void {
    const document = frontEditor()?.document;
    for (const [item, state] of event.items) {
      if (isLogRow(item) && document) { void this.combined.setHidden(document, item.key, state !== vscode.TreeItemCheckboxState.Checked); }
    }
    runTicked({ items: event.items.filter(([item]) => !isLogRow(item)) });
  }

  /** Selects the row of the marked level, so that anyone can see which one is on. */
  private selectPicked(): void {
    const picked = this.shown && this.marks.picked(this.shown);
    const item = [...this.items, ...this.logRows].find(i => pickOf(i) === picked);
    if (picked && item && this.view.visible && this.clicked !== picked) { this.view.reveal(item, { select: true, focus: false }).then(undefined, () => undefined); }
  }

  private async hide(): Promise<void> {
    await this.bar.close();
    if (!this.shown) { return; }
    this.shown = undefined;
    await vscode.commands.executeCommand('setContext', 'simpleLogViewer.showCounts', false);
  }
}

/** What marks.ts would call the highlight of a row. */
const pickOf = (item: vscode.TreeItem): string | undefined =>
  isLogRow(item) ? item.pick : item.contextValue && isLevel(item.contextValue) ? item.contextValue : undefined;

function row(level: Level, name: string, icon: vscode.TreeItem['iconPath'], count: number, marked: boolean, round: number): vscode.TreeItem {
  const item = new vscode.TreeItem(name), shown = count.toLocaleString();
  item.id = `${level} ${round}`;
  item.description = marked ? `${shown}, highlighted` : shown;
  item.iconPath = icon;
  const lines = count ? `${shown} ${name.toLowerCase()} ${count === 1 ? 'line' : 'lines'}` : `No ${name.toLowerCase()} lines`;
  item.tooltip = marked ? `${lines}. Highlighted in the file. Click to clear the highlight.`
    : count ? `${lines}. Click to highlight ${count === 1 ? 'it' : 'them'} in the file.` : `${lines}.`;
  item.accessibilityInformation = { label: `${name}: ${item.description}` };
  if (count || marked) {
    // Rows with lines to go to get their own buttons, which package.json picks by this value.
    item.contextValue = level;
    item.command = { command: `simpleLogViewer.mark.${level}`, title: 'Highlight in the File' };
  }
  return item;
}
