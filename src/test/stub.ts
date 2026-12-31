// A small stand-in for the parts of 'vscode' that combined.ts and mask.ts use, so that a combined tab can be built and
// read without a window.

import { promises as fs } from 'node:fs';
import { posix } from 'node:path';

class EventEmitter<T> {
  private listeners: ((value: T) => void)[] = [];
  readonly event = (listener: (value: T) => void): { dispose(): void } => {
    this.listeners.push(listener);
    return { dispose: () => undefined };
  };
  fire(value: T): void { this.listeners.forEach(l => l(value)); }
  dispose(): void { this.listeners = []; }
}

interface Address { scheme: string; authority?: string; path?: string; query?: string }

export class Uri {
  readonly scheme: string;
  readonly authority: string;
  readonly path: string;
  readonly query: string;
  constructor(a: Address) { [this.scheme, this.authority, this.path, this.query] = [a.scheme, a.authority ?? '', a.path ?? '', a.query ?? '']; }
  static from(a: Address): Uri { return new Uri(a); }
  static file(path: string): Uri { return new Uri({ scheme: 'file', path }); }
  static parse(text: string): Uri {
    const [, scheme, authority, path] = /^([\w+.-]+):(?:\/\/([^/?#]*))?([^?#]*)/.exec(text)!;
    return new Uri({ scheme, authority, path: decodeURIComponent(path) });
  }
  static joinPath(base: Uri, ...parts: string[]): Uri {
    return new Uri({ scheme: base.scheme, authority: base.authority, path: posix.join(base.path, ...parts) });
  }
  get fsPath(): string { return this.path; }
  toString(): string { return `${this.scheme}://${this.authority}${this.path.split('/').map(encodeURIComponent).join('/')}`; }
}

export class Position {
  constructor(readonly line: number, readonly character: number) {}
  isEqual(o: Position): boolean { return o.line === this.line && o.character === this.character; }
}

export class Range {
  readonly start: Position;
  readonly end: Position;
  constructor(a: number | Position, b: number | Position, c?: number, d?: number) {
    this.start = typeof a === 'number' ? new Position(a, b as number) : a;
    this.end = typeof a === 'number' ? new Position(c!, d!) : b as Position;
  }
}

export class Document {
  version = 1;
  readonly languageId = 'log';
  readonly isClosed = false;
  private lines: string[] = [];
  constructor(readonly uri: Uri, text: string) { this.set(text); }
  set(text: string): void { this.lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/); }
  getText(): string { return this.lines.join('\n'); }
  get lineCount(): number { return this.lines.length; }
  lineAt(line: number): { text: string; range: Range } { return { text: this.lines[line], range: new Range(line, 0, line, this.lines[line].length) }; }
  offsetAt(p: Position): number { return this.lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + Math.min(p.character, this.lines[p.line]?.length ?? 0); }
}

export class Editor {
  visibleRanges: Range[] = [];
  readonly decorations = new Map<object, Range[]>();
  constructor(readonly document: Document) {}
  setDecorations(type: object, ranges: Range[]): void { this.decorations.set(type, ranges); }
}

const nothing = (): { dispose(): void } => ({ dispose: () => undefined });
export const messages: string[] = [];
const say = (message: string): Promise<void> => { messages.push(message); return Promise.resolve(); };

export const window = {
  visibleTextEditors: [] as Editor[],
  /** One tab for each editor that was shown. */
  get tabGroups() { return { all: [{ tabs: this.visibleTextEditors.map(e => ({ input: { uri: e.document.uri } })) }] }; },
  onDidChangeVisibleTextEditors: nothing, onDidChangeTextEditorVisibleRanges: nothing, onDidChangeTextEditorSelection: nothing,
  createTextEditorDecorationType: () => ({ dispose: () => undefined }),
  showTextDocument: (document: Document): Promise<Editor> => {
    const editor = new Editor(document);
    window.visibleTextEditors.push(editor);
    return Promise.resolve(editor);
  },
  showInformationMessage: say, showErrorMessage: say, showWarningMessage: say,
  withProgress: (_options: unknown, run: (a: unknown, b: unknown) => unknown) => run({}, { onCancellationRequested: () => undefined }),
};

interface Provider { readFile(uri: Uri): Promise<Uint8Array> }

export const workspace = {
  textDocuments: [] as Document[],
  provider: undefined as Provider | undefined,
  onDidChangeTextDocument: nothing, onDidCloseTextDocument: nothing,
  fs: {
    stat: async (uri: Uri) => {
      const s = await fs.stat(uri.fsPath);
      return { type: s.isDirectory() ? 2 : s.isFile() ? 1 : 0, size: s.size, mtime: Math.floor(s.mtimeMs) };
    },
    readFile: (uri: Uri): Promise<Uint8Array> => fs.readFile(uri.fsPath),
    readDirectory: async (uri: Uri) => (await fs.readdir(uri.fsPath)).map(name => [name, 1] as [string, number]),
  },
  openTextDocument: async (uri: Uri): Promise<Document> => {
    const document = new Document(uri, Buffer.from(await workspace.provider!.readFile(uri)).toString('utf8'));
    workspace.textDocuments.push(document);
    return document;
  },
};

const stub = {
  Uri, Position, Range, EventEmitter, window, workspace,
  Disposable: class { dispose(): void { /* nothing to let go of */ } },
  CancellationTokenSource: class { readonly token = { isCancellationRequested: false }; cancel(): void { this.token.isCancellationRequested = true; } },
  ThemeColor: class {}, MarkdownString: class {}, DecorationRangeBehavior: {}, ProgressLocation: {},
  FileType: { File: 1, Directory: 2 }, FileChangeType: { Changed: 1 }, FileSystemError: { NoPermissions: () => new Error('no') },
  TextEditorSelectionChangeKind: { Mouse: 2 }, languages: {},
};

/** Makes `require('vscode')` give this. Call before loading anything that imports it. */
export function useStub(): void {
  const module = require('node:module') as { _load(request: string, ...rest: unknown[]): unknown };
  const load = module._load;
  module._load = function (request, ...rest) { return request === 'vscode' ? stub : load.call(this, request, ...rest); };
}
