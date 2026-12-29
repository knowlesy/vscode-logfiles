// The items in the bottom bar.

import * as vscode from 'vscode';
import { LogState, LogStates } from './logState';

/** VS Code's own items have priorities up to 100.8. Close numbers above that keep these together, in this order from the left. */
const FIRST = 101.5, GAP = 0.1;

export class StatusBar implements vscode.Disposable {
  private readonly secrets = item('secrets', 'Hide Secrets', 0, 'simpleLogViewer.toggleHideSecrets');
  private readonly tail = item('tail', 'Log Tail', 1, 'simpleLogViewer.toggleTail');
  private readonly span = item('span', 'Log Time Span', 2);
  private readonly dates = item('dates', 'Log Dates', 3, 'simpleLogViewer.chooseDateFormat');
  private readonly type = item('type', 'Log Type', 4, 'simpleLogViewer.chooseLogType');
  /** Stands in for all the others. */
  private readonly button = item('options', 'Log Options', 5, 'simpleLogViewer.showOptions');
  private readonly listener: vscode.Disposable;

  constructor(states: LogStates, private readonly oneButton: () => boolean) {
    this.button.text = '$(list-selection) Click to open pane';
    this.button.tooltip = 'Open the log options in the Explorer.';
    this.listener = states.onDidChange(state => this.show(state));
  }

  dispose(): void { [this.listener, this.secrets, this.tail, this.span, this.dates, this.type, this.button].forEach(d => d.dispose()); }

  private show({ secrets, tail, span, dates, type }: LogState): void {
    const one = this.oneButton();
    const { on, tooBig } = secrets;
    // While hiding is on, this always shows, so that nobody has to guess.
    put(this.secrets, on || (secrets.offered && !(one && type)), `$(${tooBig ? 'warning' : on ? 'eye-closed' : 'eye'}) ${secrets.text}`, secrets.tooltip);
    this.secrets.backgroundColor = on ? new vscode.ThemeColor(tooBig ? 'statusBarItem.errorBackground' : 'statusBarItem.warningBackground') : undefined;
    put(this.tail, tail && !one, `$(${!tail?.on || tail.running ? 'arrow-down' : 'debug-pause'}) Tail ${tail?.text}`, tail?.tooltip);
    put(this.span, span && !one, `$(watch) ${span?.text}`, span?.tooltip);
    put(this.dates, dates && !one, `$(calendar) ${dates?.text}`, dates?.tooltip);
    put(this.type, type && !one, `$(output) Log: ${type?.text}`, type?.tooltip);
    if (type && one) { this.button.show(); } else { this.button.hide(); }
  }
}

function put(shown: vscode.StatusBarItem, visible: unknown, text: string, tooltip: string | undefined): void {
  if (!visible) { shown.hide(); return; }
  shown.text = text;
  shown.tooltip = tooltip;
  shown.show();
}

function item(id: string, name: string, place: number, command?: string): vscode.StatusBarItem {
  const made = vscode.window.createStatusBarItem(`simpleLogViewer.${id}`, vscode.StatusBarAlignment.Right, FIRST - place * GAP);
  made.name = name;
  made.command = command;
  return made;
}
