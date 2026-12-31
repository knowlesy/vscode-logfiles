// Knows the level of every line in the logs that are on show, and keeps up as they grow.

import * as vscode from 'vscode';
import { CleanLine } from './ansi';
import { findLevel, Level } from './levels';
import { LineLevels } from './lineLevels';
import { LogFiles } from './logFiles';
import { LogType } from './logTypes';

/** Only this much of a line is searched for a level. */
const MAX_CHARS = 2000;
/** Lines read between looks at the clock. */
const STEP = 200;
/** How long to read before other extensions get a turn. */
const TURN_MS = 10;
/** How often to report while a large file is being read. */
const REPORT_MS = 300;

/** Levels can depend on the kind of log. */
interface Known { levels: LineLevels; type: LogType | undefined }

export class LevelIndex implements vscode.Disposable {
  private readonly known = new Map<vscode.TextDocument, Known>();
  private readonly reading = new Set<vscode.TextDocument>();
  private readonly changed = new vscode.EventEmitter<vscode.TextDocument>();
  /** Fires when more of a document has been read. */
  readonly onDidChange = this.changed.event;
  private readonly listeners: vscode.Disposable[];

  /** `typeAt` gives the kind of log for one line, where a document holds several. */
  constructor(private readonly logs: LogFiles, private readonly typeAt: (document: vscode.TextDocument, line: number) => LogType | undefined = () => undefined) {
    this.listeners = [
      vscode.workspace.onDidChangeTextDocument(e => this.onEdit(e)),
      vscode.workspace.onDidCloseTextDocument(d => this.known.delete(d)),
    ];
  }

  /** The levels found so far. Asking for them starts the reading. */
  of(document: vscode.TextDocument): LineLevels {
    const known = this.known.get(document);
    if (known && known.levels.lineCount === document.lineCount && known.type === this.logs.typeOf(document)) { return known.levels; }
    const { levels } = this.start(document);
    void this.read(document);
    return levels;
  }

  /** The level of a line, read now if it hasn't been. */
  at(document: vscode.TextDocument, line: number): Level | undefined {
    const level = this.of(document).at(line);
    return level === null ? this.find(document, line) : level;
  }

  dispose(): void {
    this.known.clear();
    [...this.listeners, this.changed].forEach(d => d.dispose());
  }

  private start(document: vscode.TextDocument): Known {
    const known = { levels: new LineLevels(document.lineCount), type: this.logs.typeOf(document) };
    this.known.set(document, known);
    return known;
  }

  private find(document: vscode.TextDocument, line: number, type = this.logs.typeOf(document)): Level | undefined {
    return findLevel(new CleanLine(document.lineAt(line).text.slice(0, MAX_CHARS)).text, this.typeAt(document, line) ?? type)?.level;
  }

  private onEdit({ document, contentChanges }: vscode.TextDocumentChangeEvent): void {
    const levels = this.known.get(document)?.levels;
    if (!levels || !contentChanges.length) { return; }
    for (const { range, text } of contentChanges) {
      levels.replace(range.start.line, range.end.line - range.start.line + 1, text.split('\n').length);
    }
    void this.read(document);
  }

  private async read(document: vscode.TextDocument): Promise<void> {
    if (this.reading.has(document)) { return; }
    this.reading.add(document);
    let reported = Date.now();
    for (let known = this.known.get(document); known && !known.levels.done; known = this.known.get(document)) {
      // An edit that wasn't understood. Start again.
      if (known.levels.lineCount !== document.lineCount) { known = this.start(document); }
      const { levels, type } = known;
      const end = Date.now() + TURN_MS;
      while (!levels.done && Date.now() < end) { levels.read(line => this.find(document, line, type), STEP); }
      if (!levels.done && Date.now() - reported > REPORT_MS) {
        reported = Date.now();
        this.changed.fire(document);
      }
      await new Promise(resolve => setImmediate(resolve));
    }
    this.reading.delete(document);
    if (this.known.has(document)) { this.changed.fire(document); }
  }
}
