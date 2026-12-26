// Keeps the end of a growing file in view.

import * as vscode from 'vscode';
import { Tail } from './tail';

const LINES_SHOWN = 10;

export class Tailer implements vscode.Disposable {
  private readonly tails = new Map<string, Tail>();
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly listeners: vscode.Disposable[];
  readonly onDidChange = this.changed.event;

  constructor() {
    this.listeners = [
      vscode.workspace.onDidChangeTextDocument(e => {
        const tail = this.of(e.document);
        if (!tail) { return; }
        if (e.contentChanges.length && !e.document.isDirty && tail.onChange(e.document.lineCount)) { showEnd(e.document); }
        this.changed.fire();
      }),
      vscode.window.onDidChangeTextEditorVisibleRanges(({ textEditor, visibleRanges }) => {
        const tail = this.of(textEditor.document);
        if (!tail || !visibleRanges.length) { return; }
        const before = tail.paused;
        tail.onScroll(visibleRanges[0].start.line, visibleRanges[visibleRanges.length - 1].end.line, textEditor.document.lineCount);
        if (tail.paused !== before) { this.changed.fire(); }
      }),
      vscode.workspace.onDidCloseTextDocument(d => this.tails.delete(d.uri.toString())),
    ];
  }

  /** The tail of a document, or undefined if tail mode is off for it. */
  of(document: vscode.TextDocument): Tail | undefined { return this.tails.get(document.uri.toString()); }

  toggle(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    if (!this.tails.delete(key)) {
      const tail = new Tail();
      tail.onChange(document.lineCount);
      this.tails.set(key, tail);
      showEnd(document);
    }
    this.changed.fire();
  }

  dispose(): void {
    this.listeners.forEach(l => l.dispose());
    this.changed.dispose();
  }
}

/** Shows the last lines, and not only the last one, which could be alone at the top after the file was replaced. */
function showEnd(document: vscode.TextDocument): void {
  const last = document.lineCount - 1;
  for (const editor of vscode.window.visibleTextEditors) {
    if (editor.document === document) { editor.revealRange(new vscode.Range(Math.max(0, last - LINES_SHOWN), 0, last, 0)); }
  }
}
