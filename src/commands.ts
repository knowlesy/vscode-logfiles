// Commands that work through a whole file: next and previous error, and the copy with standard dates.

import * as vscode from 'vscode';
import { CleanLine } from './ansi';
import { formatDate } from './dateFormat';
import { DateReading, findDates } from './dates';
import { findLevel, isBad } from './levels';
import { Settings } from './settings';

/** Lines handled before other extensions get a turn. */
const CHUNK = 2000;
const MAX_COPY_CHARS = 20_000_000;

const pause = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

/** Moves the cursor to the next line with an error or fatal level. A step of -1 goes up. */
export async function goToError(editor: vscode.TextEditor, step: 1 | -1): Promise<void> {
  const { document } = editor;
  const { version } = document;
  const from = editor.selection.active;
  for (let line = from.line + step, n = 1; line >= 0 && line < document.lineCount; line += step, n++) {
    const clean = new CleanLine(document.lineAt(line).text.slice(0, 2000));
    const found = findLevel(clean.text);
    if (found && isBad(found.level)) {
      const at = new vscode.Position(line, clean.toRaw(found).start);
      editor.selection = new vscode.Selection(at, at);
      editor.revealRange(new vscode.Range(at, at), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      return;
    }
    if (n % CHUNK === 0) {
      await pause();
      if (document.version !== version || !editor.selection.active.isEqual(from)) { return; }
    }
  }
  vscode.window.setStatusBarMessage(`No more errors ${step > 0 ? 'below' : 'above'}`, 3000);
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
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content, language: document.languageId }), { preview: false });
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
