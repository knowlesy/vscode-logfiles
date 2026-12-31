// What the log items say about the file in front. The status bar and the lists of log options show this.

import * as vscode from 'vscode';
import { CleanLine } from './ansi';
import { formatDate, PRESETS } from './dateFormat';
import { DateReading, findDates, LogDate } from './dates';
import type { Combined } from './combined';
import { SCHEME } from './combinedAddress';
import { frontEditor } from './frontEditor';
import { buttonWords, Hiding, list } from './hiding';
import { LogFiles } from './logFiles';
import { LOG_TYPES } from './logTypes';
import { Mask } from './mask';
import { Painter } from './painter';
import { Tailer } from './tailer';
import { describeTime, timeBetween } from './timeSpan';

const DELAY_MS = 60;
/** Lines read from each end of the selection to find a date. */
const MAX_SEARCH = 500;

export interface Shown { text: string; tooltip: string }
export interface LogState {
  /** A text file is in front. */
  file: boolean;
  /** `offered` is false where the button should stay away while hiding is off. */
  secrets: Shown & {
    /** The screen sharing button is on. */
    on: boolean;
    /** Something is hidden, by the button or by the settings. */
    hiding: boolean;
    /** What is hidden, in words. */
    what: string;
    tooBig: boolean;
    offered: boolean;
  };
  /** The rest is only there for a log. */
  tail?: Shown & { on: boolean; running: boolean };
  type?: Shown;
  dates?: Shown;
  /** Only while lines with dates are selected. */
  span?: Shown;
}

export class LogStates implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<LogState>();
  readonly onDidChange = this.changed.event;
  private readonly listeners: vscode.Disposable[];
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly logs: LogFiles, private readonly mask: Mask, private readonly painter: Painter, private readonly tailer: Tailer,
    private readonly dateFormatName: () => string, private readonly buttonInAllFiles: () => boolean,
    private readonly hidden: () => Hiding,
  ) {
    const soon = (): void => { this.timer ??= setTimeout(() => this.update(), DELAY_MS); };
    this.listeners = [
      vscode.window.onDidChangeActiveTextEditor(soon), vscode.window.onDidChangeVisibleTextEditors(soon), vscode.window.tabGroups.onDidChangeTabs(soon), vscode.window.tabGroups.onDidChangeTabGroups(soon),
      vscode.window.onDidChangeTextEditorSelection(soon), vscode.workspace.onDidChangeTextDocument(soon), logs.onDidChange(soon), tailer.onDidChange(soon),
    ];
  }

  private combined: Combined | undefined;

  /** Where to ask for the times of the lines of a combined tab. */
  knows(combined: Combined): void { this.combined = combined; }

  update(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const state = this.read(frontEditor());
    void vscode.commands.executeCommand('setContext', 'simpleLogViewer.isLog', state.type !== undefined);
    this.changed.fire(state);
  }

  dispose(): void {
    clearTimeout(this.timer);
    [...this.listeners, this.changed].forEach(d => d.dispose());
  }

  private read(editor: vscode.TextEditor | undefined): LogState {
    const type = editor && this.logs.typeOf(editor.document);
    const secrets = this.secrets(type !== undefined || (editor !== undefined && this.buttonInAllFiles()));
    if (!editor || !type) { return { file: editor !== undefined, secrets }; }
    return {
      file: true, secrets, tail: this.tail(editor.document), span: this.span(editor),
      type: editor.document.uri.scheme === SCHEME
        ? { text: "each log's own", tooltip: 'Each log in this tab keeps its own kind.' }
        : { text: LOG_TYPES[type], tooltip: 'Kind of log. Click to choose another.' },
      dates: this.painter.standardDates
        ? { text: this.dateFormatName(), tooltip: 'Dates are shown in this format. The file is not changed. Click to choose another format, or your own.' }
        : { text: 'as written', tooltip: 'Dates are shown as written. Click to choose a format.' },
    };
  }

  /** A file VS Code keeps from extensions gets a warning. */
  private secrets(offered: boolean): LogState['secrets'] {
    const hidden = this.hidden();
    const tooBig = this.mask.on && fileOnScreenIsOutOfReach();
    return { on: hidden.sharing, hiding: this.mask.on, what: list(hidden.now), tooBig, offered, ...buttonWords(hidden, tooBig) };
  }

  private tail(document: vscode.TextDocument): LogState['tail'] {
    const tail = this.tailer.of(document);
    const state = !tail ? 'off' : document.isDirty ? 'stopped, unsaved edits' : tail.paused ? 'paused' : 'on';
    return {
      on: tail !== undefined, running: state === 'on', text: state,
      tooltip: !tail ? 'Click to keep the end of this file in view as it grows.'
        : document.isDirty ? 'VS Code does not reload a file with unsaved edits. Save or undo them to go on.'
          : tail.paused ? 'Scroll to the bottom to go on. Click to turn tail mode off.' : 'The end of this file stays in view. Scroll up to pause, or click to turn it off.',
    };
  }

  private span({ document, selections }: vscode.TextEditor): Shown | undefined {
    if (selections.length !== 1 || selections[0].isEmpty) { return undefined; }
    const { start, end } = selections[0];
    // A selection that ends at the start of a line doesn't include that line.
    const last = end.character === 0 && end.line > start.line ? end.line - 1 : end.line;
    const show = (d: LogDate): string => formatDate(d, PRESETS.isoWithSpace, 'asWritten');
    if (document.uri.scheme === SCHEME) {
      const from = this.combined?.entryAt(document, start.line), to = this.combined?.entryAt(document, last);
      if (!from || !to || from.instant === to.instant) { return undefined; }
      const utc = (instant: number): LogDate => {
        const at = new Date(instant);
        return {
          start: 0, end: 0, offset: 0, fraction: '', year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate(),
          hour: at.getUTCHours(), minute: at.getUTCMinutes(), second: at.getUTCSeconds(),
        };
      };
      const [a, b] = [from.instant, to.instant].sort((x, y) => x - y).map(utc);
      return { text: describeTime(timeBetween(a, b)!), tooltip: `Time covered by the selected lines, from ${show(a)} to ${show(b)}` };
    }
    const reading = this.logs.dateReading(document);
    const from = findDate(document, start.line, last, 1, reading), to = findDate(document, last, start.line, -1, reading);
    const time = from && to && from.line !== to.line ? timeBetween(from.date, to.date) : undefined;
    if (!from || !to || time === undefined) { return undefined; }
    return { text: describeTime(time), tooltip: `Time covered by the selected lines, from ${show(from.date)} to ${show(to.date)}` };
  }
}

/** The first date that can be read, going from one line towards another. */
export function findDate(document: vscode.TextDocument, from: number, to: number, step: 1 | -1, reading: DateReading): { line: number; date: LogDate } | undefined {
  for (let line = from, n = 0; n < MAX_SEARCH && (to - line) * step >= 0; line += step, n++) {
    const date = findDates(new CleanLine(document.lineAt(line).text.slice(0, 1000)).text, reading).find(d => !d.doubt);
    if (date) { return { line, date }; }
  }
  return undefined;
}

/** A tab on screen is a text file, but VS Code gave extensions no editor for it. */
function fileOnScreenIsOutOfReach(): boolean {
  const reached = new Set(vscode.window.visibleTextEditors.map(e => e.document.uri.toString()));
  return vscode.window.tabGroups.all.some(({ activeTab }) => {
    const input = activeTab?.input;
    // An inline diff has no editor for its old side, so only the new side is looked at.
    const uri = input instanceof vscode.TabInputText ? input.uri : input instanceof vscode.TabInputTextDiff ? input.modified : undefined;
    return uri !== undefined && !reached.has(uri.toString());
  });
}
