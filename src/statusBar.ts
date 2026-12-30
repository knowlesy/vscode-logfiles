// The items in the bottom bar.

import * as vscode from 'vscode';
import { buttonShows } from './hiding';
import { LogState, LogStates } from './logState';

/** VS Code's own items have priorities up to 100.8. Close numbers above that keep these together, in this order from the left. */
const FIRST = 101.5, GAP = 0.1;

export class StatusBar implements vscode.Disposable {
  private readonly secrets = item('secrets', 'Hide While Sharing', 0, 'simpleLogViewer.toggleHideSecrets');
  private readonly tail = item('tail', 'Log Tail', 1, 'simpleLogViewer.toggleTail');
  private readonly span = item('span', 'Log Time Span', 2);
  private readonly dates = item('dates', 'Log Dates', 3, 'simpleLogViewer.chooseDateFormat');
  private readonly type = item('type', 'Log Type', 4, 'simpleLogViewer.chooseLogType');
  private readonly listener: vscode.Disposable;

  /** `wanted` is for the log items, and `button` for the secrets button, which has a setting of its own. */
  constructor(states: LogStates, private readonly wanted: () => boolean, private readonly button: () => boolean) {
    this.listener = states.onDidChange(state => this.show(state));
  }

  dispose(): void { [this.listener, this.secrets, this.tail, this.span, this.dates, this.type].forEach(d => d.dispose()); }

  private show({ secrets, tail, span, dates, type }: LogState): void {
    const all = this.wanted();
    const { on, hiding, tooBig } = secrets;
    put(this.secrets, buttonShows(this.button(), secrets), `$(${tooBig ? 'warning' : hiding ? 'eye-closed' : 'eye'}) ${secrets.text}`, secrets.tooltip);
    const background = tooBig ? 'statusBarItem.errorBackground' : on ? 'statusBarItem.warningBackground' : undefined;
    this.secrets.backgroundColor = background ? new vscode.ThemeColor(background) : undefined;
    put(this.tail, all && tail, `$(${!tail?.on || tail.running ? 'arrow-down' : 'debug-pause'}) Tail ${tail?.text}`, tail?.tooltip);
    put(this.span, all && span, `$(watch) ${span?.text}`, span?.tooltip);
    put(this.dates, all && dates, `$(calendar) ${dates?.text}`, dates?.tooltip);
    put(this.type, all && type, `$(output) Log: ${type?.text}`, type?.tooltip);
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
