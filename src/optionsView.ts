// The log options as a list, for people who want them out of the status bar.

import * as vscode from 'vscode';
import { LogState, LogStates } from './logState';

const VIEW = 'simpleLogViewer.options';
/** How often, and for how long, to look for the view after it is switched on. */
const LOOK_MS = 50, MAX_LOOKS = 20;

export class OptionsView implements vscode.TreeDataProvider<vscode.TreeItem>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<vscode.TreeItem>;
  private readonly listeners: vscode.Disposable[];
  private items: vscode.TreeItem[] = [];
  private drawn = '';

  constructor(states: LogStates) {
    this.view = vscode.window.createTreeView(VIEW, { treeDataProvider: this });
    this.listeners = [
      states.onDidChange(state => this.show(state)),
      this.view.onDidChangeCheckboxState(runTicked),
    ];
  }

  getTreeItem(item: vscode.TreeItem): vscode.TreeItem { return item; }
  getChildren(item?: vscode.TreeItem): vscode.TreeItem[] { return item ? [] : this.items; }

  /** Brings the view on screen. It may have been switched on only just now. */
  async open(): Promise<void> {
    for (let look = 0; look < MAX_LOOKS && !this.view.visible; look++) {
      await vscode.commands.executeCommand(`${VIEW}.focus`);
      await new Promise(resolve => setTimeout(resolve, LOOK_MS));
    }
  }

  dispose(): void { [...this.listeners, this.view, this.changed].forEach(d => d.dispose()); }

  private show(state: LogState): void {
    // Moving the cursor changes nothing here, most of the time.
    const drawn = JSON.stringify(state);
    if (drawn === this.drawn) { return; }
    this.drawn = drawn;
    this.items = state.file ? optionRows(state) : [];
    this.view.message = state.file ? undefined : 'Open a text file to see its options.';
    this.changed.fire();
  }
}

/** What the user ticked or unticked does the same as a click on its name. */
export function runTicked({ items }: vscode.TreeCheckboxChangeEvent<vscode.TreeItem>): void {
  for (const [{ command }] of items) { if (command) { void vscode.commands.executeCommand(command.command); } }
}

export function optionRows({ secrets, tail, type, dates, span }: LogState): vscode.TreeItem[] {
  const list = [
    tick('Hide for sharing', secrets.on, secrets.tooBig ? 'NOT hidden in a file on screen' : secrets.what && `hidden: ${secrets.what}`, secrets.tooltip, 'toggleHideSecrets'),
    // A combined tab has no kind of its own to choose.
    row('Log type', type?.text ?? 'Not a log', type?.tooltip ?? 'Click to choose a kind of log.', type?.text === "each log's own" ? undefined : 'chooseLogType'),
  ];
  if (tail && dates) {
    list.splice(1, 0, tick('Tail', tail.on, tail.on && !tail.running ? tail.text : '', tail.tooltip, 'toggleTail'));
    list.push(row('Date format', dates.text, dates.tooltip, 'chooseDateFormat'), row('Time covered', span?.text ?? 'select some lines', span?.tooltip ?? 'Select lines with dates to see how much time they cover.'));
  }
  return list;
}

function row(name: string, value: string, tooltip: string, command?: string): vscode.TreeItem {
  const item = new vscode.TreeItem(name);
  item.id = name;
  item.description = value;
  item.tooltip = tooltip;
  if (command) { item.command = { command: `simpleLogViewer.${command}`, title: name }; }
  return item;
}

function tick(name: string, on: boolean, value: string, tooltip: string, command: string): vscode.TreeItem {
  const item = row(name, value, tooltip, command);
  item.checkboxState = { state: on ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked, tooltip };
  return item;
}
