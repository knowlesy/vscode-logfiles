// Makes file:line references near the lines on screen clickable. They only ever open in an editor.

import { open, stat } from 'node:fs/promises';
import * as vscode from 'vscode';
import { CleanLine } from './ansi';
import { SCHEME } from './combinedAddress';
import { LogFiles } from './logFiles';
import { Mask } from './mask';
import { candidates, findPaths, PathRef } from './paths';
import { overlapsAny } from './spans';

const DELAY_MS = 300;
const MARGIN = 100;
const MAX_CHARS = 5000;
/** How long an answer about a file is trusted. */
const CACHE_MS = 10_000;
const SELECTOR: vscode.DocumentSelector = [{ scheme: 'file' }, { scheme: 'untitled' }, { scheme: SCHEME }];

export class Links implements vscode.Disposable, vscode.DocumentLinkProvider {
  private registration = vscode.languages.registerDocumentLinkProvider(SELECTOR, this);
  private readonly listeners: vscode.Disposable[];
  private cache = new Map<string, Promise<boolean>>();
  private cachedAt = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly logs: LogFiles, private readonly mask: Mask) {
    this.listeners = [
      vscode.window.onDidChangeTextEditorVisibleRanges(e => { if (logs.isLog(e.textEditor.document)) { this.refreshSoon(); } }),
      logs.onDidChange(() => this.refreshSoon()),
      mask.onDidChange(() => this.refreshSoon()),
    ];
  }

  /** VS Code asks for links once per document and has no way to say "ask again" but a new provider. */
  refreshSoon(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.registration.dispose();
      this.registration = vscode.languages.registerDocumentLinkProvider(SELECTOR, this);
    }, DELAY_MS);
  }

  async provideDocumentLinks(document: vscode.TextDocument, token: vscode.CancellationToken): Promise<vscode.DocumentLink[]> {
    if (!this.logs.isLog(document)) { return []; }
    if (Date.now() - this.cachedAt > CACHE_MS) {
      this.cache.clear();
      this.cachedAt = Date.now();
    }
    const folders = (vscode.workspace.workspaceFolders ?? []).filter(f => f.uri.scheme === 'file').map(f => f.uri.fsPath);
    const links: Promise<vscode.DocumentLink | undefined>[] = [];
    for (const [line, editor] of linesOnScreen(document)) {
      const hidden = this.mask.hiddenOn(editor, line);
      const clean = new CleanLine(document.lineAt(line).text.slice(0, MAX_CHARS));
      for (const ref of findPaths(clean.text)) {
        const span = clean.toRaw(ref);
        if (!overlapsAny(span, hidden)) { links.push(this.link(new vscode.Range(line, span.start, line, span.end), ref, folders)); }
      }
    }
    const found = await Promise.all(links);
    return token.isCancellationRequested ? [] : found.filter(l => l !== undefined);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.listeners.forEach(l => l.dispose());
    this.registration.dispose();
  }

  private async link(range: vscode.Range, ref: PathRef, folders: string[]): Promise<vscode.DocumentLink | undefined> {
    for (const path of candidates(ref.path, folders)) {
      let usable = this.cache.get(path);
      if (!usable) {
        usable = isTextFile(path);
        this.cache.set(path, usable);
      }
      if (await usable) {
        const place = `L${Math.max(1, ref.line)}${ref.column ? `,${ref.column}` : ''}`;
        return new vscode.DocumentLink(range, vscode.Uri.file(path).with({ fragment: place }));
      }
    }
    return undefined;
  }
}

function linesOnScreen(document: vscode.TextDocument): Map<number, vscode.TextEditor> {
  const lines = new Map<number, vscode.TextEditor>();
  for (const editor of vscode.window.visibleTextEditors.filter(e => e.document === document)) {
    for (const { start, end } of editor.visibleRanges) {
      for (let line = Math.max(0, start.line - MARGIN); line <= Math.min(document.lineCount - 1, end.line + MARGIN); line++) { lines.set(line, editor); }
    }
  }
  return lines;
}

/** A regular file with no NUL character near its start. */
async function isTextFile(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) { return false; }
    const file = await open(path, 'r');
    try {
      const { bytesRead, buffer } = await file.read(Buffer.alloc(1024), 0, 1024, 0);
      return !buffer.subarray(0, bytesRead).includes(0);
    } finally {
      await file.close();
    }
  } catch {
    return false;
  }
}
