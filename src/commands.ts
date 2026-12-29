// Commands that work through a whole file: going to the next line of a level, and the copy with standard dates.

import * as vscode from 'vscode';
import { CleanLine } from './ansi';
import { formatDate } from './dateFormat';
import { DateReading, findDates } from './dates';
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
export async function goToLevel(editor: vscode.TextEditor, index: LevelIndex, wanted: readonly Level[], step: 1 | -1, round = false): Promise<boolean> {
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
      goToLine(editor, line);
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
export async function goToEntry(editor: vscode.TextEditor, index: LevelIndex, step: 1 | -1): Promise<void> {
  if (await goToLevel(editor, index, LEVELS, step, true)) { return; }
  const { lineCount } = editor.document;
  goToLine(editor, (editor.selection.active.line + step + lineCount) % lineCount);
}

function goToLine(editor: vscode.TextEditor, line: number): void {
  const at = new vscode.Position(line, 0);
  editor.selection = new vscode.Selection(at, at);
  editor.revealRange(new vscode.Range(at, at), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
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
