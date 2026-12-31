// Knows which open documents are logs, and what kind.

import * as vscode from 'vscode';
import { CleanLine } from './ansi';
import { SCHEME } from './combinedAddress';
import { DateReading, DayOrder, guessOrder } from './dates';
import { LogType, looksLikeLog, recognise, SAMPLE_LINES } from './logTypes';
import { Settings } from './settings';

/** Lines read to work out whether days or months come first. */
const ORDER_LINES = 1000;
/** Panels and boxes that VS Code also treats as documents. */
const NOT_FILES = ['output', 'comment', 'vscode-scm', 'search-editor'];

interface Known {
  type: LogType | undefined;
  /** Lines the file had when it was read. A short file is read again as it grows. */
  typeLines: number;
  order?: DayOrder;
  orderLines: number;
  lastChange?: Date;
}

export class LogFiles implements vscode.Disposable {
  private readonly known = new Map<string, Known>();
  private readonly chosen = new Map<string, LogType | undefined>();
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly listeners: vscode.Disposable[];
  /** Fires when a document may have become a log, stopped being one, or its dates can be read better. */
  readonly onDidChange = this.changed.event;

  constructor(private settings: Settings) {
    this.listeners = [
      vscode.workspace.onDidCloseTextDocument(d => {
        this.known.delete(d.uri.toString());
        this.chosen.delete(d.uri.toString());
      }),
      vscode.workspace.onDidChangeTextDocument(e => {
        const known = this.known.get(e.document.uri.toString());
        if (known?.lastChange && e.contentChanges.length) { known.lastChange = new Date(); }
      }),
    ];
  }

  use(settings: Settings): void {
    this.settings = settings;
    this.known.clear();
    this.changed.fire();
  }

  /** Sets a document's type by hand. Undefined means it isn't a log. */
  choose(document: vscode.TextDocument, type: LogType | undefined): void {
    this.chosen.set(document.uri.toString(), type);
    this.changed.fire();
  }

  detectAgain(document: vscode.TextDocument): void {
    this.chosen.delete(document.uri.toString());
    this.known.delete(document.uri.toString());
    this.changed.fire();
  }

  isLog(document: vscode.TextDocument): boolean { return this.typeOf(document) !== undefined; }

  /** The kind of log a document is, or undefined if it isn't one. */
  typeOf(document: vscode.TextDocument): LogType | undefined {
    // A combined tab is a log. Each of its lines keeps the kind of the log it is from.
    if (document.uri.scheme === SCHEME) { return 'plain'; }
    const key = document.uri.toString();
    if (this.chosen.has(key)) { return this.chosen.get(key); }
    const known = this.read(document);
    if (known.typeLines < Math.min(SAMPLE_LINES, document.lineCount)) {
      known.typeLines = document.lineCount;
      known.type = this.detect(document);
    }
    return known.type;
  }

  /** Whether a file's name alone says it is a log. */
  hasLogName(uri: vscode.Uri): boolean {
    return this.settings.filePatterns.some(p => matches(p, uri));
  }

  /** What is needed to read this document's dates. */
  dateReading(document: vscode.TextDocument): DateReading {
    // Each log of a combined tab is read on its own, when it is built.
    if (document.uri.scheme === SCHEME) { return {}; }
    const known = this.read(document);
    const { dateOrder, guessYear } = this.settings;
    if (!known.order && known.orderLines < Math.min(ORDER_LINES, document.lineCount)) {
      known.orderLines = document.lineCount;
      known.order = guessOrder(firstLines(document, ORDER_LINES));
    }
    if (guessYear && !known.lastChange) {
      known.lastChange = new Date();
      vscode.workspace.fs.stat(document.uri).then(stat => {
        known.lastChange = new Date(stat.mtime);
        this.changed.fire();
      }, () => undefined);
    }
    return { order: dateOrder === 'auto' ? known.order : dateOrder, lastChange: guessYear ? known.lastChange : undefined };
  }

  dispose(): void {
    this.listeners.forEach(l => l.dispose());
    this.changed.dispose();
  }

  private read(document: vscode.TextDocument): Known {
    const key = document.uri.toString();
    let known = this.known.get(key);
    if (!known) {
      known = { type: undefined, typeLines: 0, orderLines: 0 };
      this.known.set(key, known);
    }
    return known;
  }

  private detect(document: vscode.TextDocument): LogType | undefined {
    if (NOT_FILES.includes(document.uri.scheme)) { return undefined; }
    const named = document.languageId === 'log' || this.hasLogName(document.uri);
    if (!named && document.languageId !== 'plaintext') { return undefined; }
    const lines = firstLines(document, SAMPLE_LINES);
    return named || looksLikeLog(lines) ? recognise(lines).type : undefined;
  }
}

function firstLines(document: vscode.TextDocument, count: number): string[] {
  return Array.from({ length: Math.min(count, document.lineCount) }, (_, i) => new CleanLine(document.lineAt(i).text.slice(0, 1000)).text);
}

function matches(pattern: string, uri: vscode.Uri): boolean {
  const glob = pattern.includes('/') ? pattern : `**/${pattern}`;
  const document = { uri, languageId: '', fileName: uri.fsPath } as vscode.TextDocument;
  return vscode.languages.match({ pattern: glob }, document) > 0;
}
