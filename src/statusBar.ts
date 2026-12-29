// The status bar items.

import * as vscode from 'vscode';
import { CleanLine } from './ansi';
import { formatDate, PRESETS } from './dateFormat';
import { DateReading, findDates, LogDate } from './dates';
import { LogFiles } from './logFiles';
import { LOG_TYPES } from './logTypes';
import { Mask } from './mask';
import { Painter } from './painter';
import { Tailer } from './tailer';
import { describeTime, timeBetween } from './timeSpan';

const DELAY_MS = 60;
/** Lines read from each end of the selection to find a date. */
const MAX_SEARCH = 500;

export class StatusBar implements vscode.Disposable {
  private readonly secrets = item('secrets', 'Hide Secrets', 104, 'simpleLogViewer.toggleHideSecrets');
  private readonly type = item('type', 'Log Type', 103, 'simpleLogViewer.chooseLogType');
  private readonly dates = item('dates', 'Log Dates', 102, 'simpleLogViewer.chooseDateFormat');
  private readonly tail = item('tail', 'Log Tail', 101, 'simpleLogViewer.toggleTail');
  private readonly span = item('span', 'Log Time Span', 100);
  private readonly listeners: vscode.Disposable[];
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly logs: LogFiles, private readonly mask: Mask, private readonly painter: Painter, private readonly tailer: Tailer,
    private readonly dateFormatName: () => string, private readonly buttonInAllFiles: () => boolean,
  ) {
    const soon = (): void => this.updateSoon();
    this.listeners = [
      vscode.window.onDidChangeActiveTextEditor(soon), vscode.window.tabGroups.onDidChangeTabs(soon), vscode.window.tabGroups.onDidChangeTabGroups(soon),
      vscode.window.onDidChangeTextEditorSelection(soon), vscode.workspace.onDidChangeTextDocument(soon), logs.onDidChange(soon), tailer.onDidChange(soon),
    ];
    this.update();
  }

  update(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const editor = vscode.window.activeTextEditor;
    const type = editor && this.logs.typeOf(editor.document);
    void vscode.commands.executeCommand('setContext', 'simpleLogViewer.isLog', type !== undefined);
    this.showSecrets(type !== undefined || (editor !== undefined && this.buttonInAllFiles()));
    [this.type, this.dates, this.tail].forEach(i => (type ? i.show() : i.hide()));
    this.span.hide();
    if (!editor || !type) { return; }

    this.type.text = `$(output) Log: ${LOG_TYPES[type]}`;
    this.type.tooltip = 'Kind of log. Click to choose another.';
    this.dates.text = `$(calendar) ${this.painter.standardDates ? this.dateFormatName() : 'as written'}`;
    this.dates.tooltip = this.painter.standardDates
      ? 'Dates are shown in this format. The file is not changed. Click to choose another format, or your own.'
      : 'Dates are shown as written. Click to choose a format.';
    this.showTail(editor.document);
    this.showSpan(editor);
  }

  dispose(): void {
    clearTimeout(this.timer);
    [...this.listeners, this.secrets, this.type, this.dates, this.tail, this.span].forEach(d => d.dispose());
  }

  private updateSoon(): void {
    this.timer ??= setTimeout(() => this.update(), DELAY_MS);
  }

  /** On, it always shows. Off, it shows where it is `offered`. A file VS Code keeps from extensions gets a warning instead. */
  private showSecrets(offered: boolean): void {
    const { on } = this.mask;
    const tooBig = on && activeFileIsOutOfReach();
    this.secrets.text = tooBig ? '$(warning) Secrets NOT hidden here' : on ? '$(eye-closed) Secrets hidden' : '$(eye) Secrets shown';
    this.secrets.tooltip = tooBig
      ? 'VS Code does not let extensions see this file, usually because it is over 50 MB. Nothing in it is hidden.'
      : on ? 'Passwords, tokens and keys are hidden. Click one to show it. Click here to stop hiding.' : 'Click to hide passwords, tokens and keys, for example while you share your screen.';
    this.secrets.backgroundColor = on ? new vscode.ThemeColor(tooBig ? 'statusBarItem.errorBackground' : 'statusBarItem.warningBackground') : undefined;
    if (on || offered) { this.secrets.show(); } else { this.secrets.hide(); }
  }

  private showTail(document: vscode.TextDocument): void {
    const tail = this.tailer.of(document);
    const state = !tail ? 'off' : document.isDirty ? 'stopped, unsaved edits' : tail.paused ? 'paused' : 'on';
    this.tail.text = `$(${!tail || state === 'on' ? 'arrow-down' : 'debug-pause'}) Tail ${state}`;
    this.tail.tooltip = !tail ? 'Click to keep the end of this file in view as it grows.'
      : document.isDirty ? 'VS Code does not reload a file with unsaved edits. Save or undo them to go on.'
        : tail.paused ? 'Scroll to the bottom to go on. Click to turn tail mode off.' : 'The end of this file stays in view. Scroll up to pause, or click to turn it off.';
  }

  private showSpan({ document, selections }: vscode.TextEditor): void {
    if (selections.length !== 1 || selections[0].isEmpty) { return; }
    const { start, end } = selections[0];
    // A selection that ends at the start of a line doesn't include that line.
    const last = end.character === 0 && end.line > start.line ? end.line - 1 : end.line;
    const reading = this.logs.dateReading(document);
    const from = findDate(document, start.line, last, 1, reading), to = findDate(document, last, start.line, -1, reading);
    const time = from && to && from.line !== to.line ? timeBetween(from.date, to.date) : undefined;
    if (!from || !to || time === undefined) { return; }
    const show = (d: LogDate): string => formatDate(d, PRESETS.isoWithSpace, 'asWritten');
    this.span.text = `$(watch) ${describeTime(time)}`;
    this.span.tooltip = `Time covered by the selected lines, from ${show(from.date)} to ${show(to.date)}`;
    this.span.show();
  }
}

function item(id: string, name: string, priority: number, command?: string): vscode.StatusBarItem {
  const made = vscode.window.createStatusBarItem(`simpleLogViewer.${id}`, vscode.StatusBarAlignment.Right, priority);
  made.name = name;
  made.command = command;
  return made;
}

/** The first date that can be read, going from one line towards another. */
export function findDate(document: vscode.TextDocument, from: number, to: number, step: 1 | -1, reading: DateReading): { line: number; date: LogDate } | undefined {
  for (let line = from, n = 0; n < MAX_SEARCH && (to - line) * step >= 0; line += step, n++) {
    const date = findDates(new CleanLine(document.lineAt(line).text.slice(0, 1000)).text, reading).find(d => !d.doubt);
    if (date) { return { line, date }; }
  }
  return undefined;
}

/** The tab in front is a text file, but VS Code gave extensions no editor for it. */
function activeFileIsOutOfReach(): boolean {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  return input instanceof vscode.TabInputText
    && !vscode.window.visibleTextEditors.some(e => e.document.uri.toString() === input.uri.toString());
}
