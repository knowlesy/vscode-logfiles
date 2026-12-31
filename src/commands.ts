// Commands that work through a whole file: going to the next line of a level, and the copy with standard dates.

import { homedir } from 'node:os';
import { posix } from 'node:path';
import * as vscode from 'vscode';
import { CleanLine } from './ansi';
import { SCHEME } from './combinedAddress';
import { formatDate } from './dateFormat';
import { DateReading, findDates } from './dates';
import { Landing } from './landing';
import { LevelIndex } from './levelIndex';
import { Level, LEVELS } from './levels';
import { Settings } from './settings';

/** Lines handled before other extensions get a turn. */
const CHUNK = 2000;
const MAX_COPY_CHARS = 20_000_000;

const pause = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

/**
 * Moves the cursor to the next line with one of these levels. A step of -1 goes up. With `round`, it goes on from the
 * other end of the file. False if there is no such line.
 */
export async function goToLevel(editor: vscode.TextEditor, index: LevelIndex, landing: Landing, wanted: readonly Level[], step: 1 | -1, round = false): Promise<boolean> {
  const { document } = editor;
  const { version, lineCount } = document;
  const from = editor.selection.active;
  for (let n = 1; n <= lineCount; n++) {
    let line = from.line + n * step;
    if (line < 0 || line >= lineCount) {
      if (!round) { return false; }
      line = (line + lineCount) % lineCount;
    }
    const level = index.at(document, line);
    if (level && wanted.includes(level)) {
      landing.go(editor, line);
      return true;
    }
    if (n % CHUNK === 0) {
      await pause();
      if (document.version !== version || !editor.selection.active.isEqual(from)) { return true; }
    }
  }
  return false;
}

/** Moves the cursor to the next line that has a level, or to the very next line in a file that has none. */
export async function goToEntry(editor: vscode.TextEditor, index: LevelIndex, landing: Landing, step: 1 | -1): Promise<void> {
  if (await goToLevel(editor, index, landing, LEVELS, step, true)) { return; }
  const { lineCount } = editor.document;
  landing.go(editor, (editor.selection.active.line + step + lineCount) % lineCount);
}

/** Opens a new unsaved tab with the text and its dates rewritten. */
export async function openConvertedCopy(document: vscode.TextDocument, reading: DateReading, settings: Settings): Promise<void> {
  const text = document.getText();
  if (text.length > MAX_COPY_CHARS) {
    void vscode.window.showWarningMessage(`This file is too large to copy. The limit is ${MAX_COPY_CHARS / 1_000_000} million characters.`);
    return;
  }
  const options = { location: vscode.ProgressLocation.Notification, title: 'Converting dates', cancellable: true };
  const content = await vscode.window.withProgress(options, async (_progress, token) => {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      lines[i] = convertDates(lines[i], reading, settings);
      if (i % CHUNK === CHUNK - 1) {
        await pause();
        if (token.isCancellationRequested) { return undefined; }
      }
    }
    return lines.join('\n');
  });
  if (content === undefined) { return; }
  await openCopy(document, content);
}

/** Puts a copy's text in an unsaved tab. */
export async function openCopy(document: vscode.TextDocument, content: string): Promise<void> {
  // VS Code names a new tab after its first line, which may hold a secret. So the copy gets a name of its own.
  let copy = await vscode.workspace.openTextDocument(await unusedName(document.uri));
  const edit = new vscode.WorkspaceEdit();
  edit.insert(copy.uri, new vscode.Position(0, 0), content);
  await vscode.workspace.applyEdit(edit);
  copy = await vscode.languages.setTextDocumentLanguage(copy, document.languageId);
  await vscode.window.showTextDocument(copy, { preview: false });
}

/** A new, unsaved file beside the original, such as `app (standard dates).log`. Saving it writes it there. */
async function unusedName(source: vscode.Uri): Promise<vscode.Uri> {
  const { dir, name, ext } = posix.parse(source.path);
  // A combined tab is in no folder.
  const nowhere = source.scheme === 'untitled' || source.scheme === SCHEME;
  const folder = nowhere
    ? vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(homedir())
    : source.with({ path: dir, query: '', fragment: '' });
  for (let n = 1; ; n++) {
    const file = vscode.Uri.joinPath(folder, `${name} (standard dates${n > 1 ? ` ${n}` : ''})${ext || '.log'}`);
    const uri = vscode.Uri.from({ scheme: 'untitled', path: file.path });
    if (vscode.workspace.textDocuments.some(d => d.uri.path === uri.path)) { continue; }
    try {
      await vscode.workspace.fs.stat(file.with({ scheme: nowhere ? 'file' : source.scheme }));
    } catch {
      return uri;
    }
  }
}

function convertDates(raw: string, reading: DateReading, { datePattern, timeZone }: Settings): string {
  const clean = new CleanLine(raw);
  let out = '', from = 0;
  for (const date of findDates(clean.text, reading)) {
    if (date.doubt) { continue; }
    const { start, end } = clean.toRaw(date);
    out += raw.slice(from, start) + formatDate(date, datePattern, timeZone);
    from = end;
  }
  return out + raw.slice(from);
}
