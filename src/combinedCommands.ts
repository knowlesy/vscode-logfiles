// What a person does with combined tabs: makes one, adds and removes logs, sets zones, copies, and goes to the original
// line. It also keeps the same line at the top of the screen when a tab is built again.

import * as vscode from 'vscode';
import { SCHEME } from './combinedAddress';
import { Combined, isCombined, newestFile, Rebuilt, View } from './combined';
import { LogRow } from './combinedRows';
import { openCopy } from './commands';
import { frontEditor } from './frontEditor';
import { Landing } from './landing';
import { LogFiles } from './logFiles';
import { Marks } from './marks';
import { Mask } from './mask';
import { Settings } from './settings';
import { SecretFinder } from './secrets';
import { Tailer } from './tailer';
import { allZones, computerZone, readMinutes, ZoneChoice, zoneName } from './zones';

const NAME = 'Simple Log Viewer';
const CHOOSE = 'Choose files...';
/** Zones that people use a lot. The others can be searched for. */
const USUAL = ['UTC', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Sydney'];
/** Lines from the top of the screen that are looked for again after a change. */
const PLACE_LINES = 500;
const SETTLE_MS = 100;

export function combinedCommands(
  combined: Combined, logs: LogFiles, mask: Mask, marks: Marks, landing: Landing, tailer: Tailer, settings: () => Settings,
): vscode.Disposable[] {
  const command = (id: string, run: (...args: never[]) => unknown): vscode.Disposable => vscode.commands.registerCommand(`simpleLogViewer.${id}`, run);
  const front = (): vscode.TextDocument | undefined => {
    const document = frontEditor()?.document;
    return document && isCombined(document) ? document : undefined;
  };
  /** A command for the combined tab in front. */
  const onTab = (id: string, run: (document: vscode.TextDocument, row: LogRow) => unknown): vscode.Disposable => command(id, (row: LogRow) => {
    const document = front();
    return document ? run(document, row) : vscode.window.showInformationMessage('Open a combined tab first. Run "Combine Logs..." to make one.');
  });

  async function combine(uris: readonly vscode.Uri[]): Promise<void> {
    const files: vscode.Uri[] = [];
    for (const uri of uris) {
      const stat = await vscode.workspace.fs.stat(uri).then(s => s, () => undefined);
      // A pipe or a device could be read for ever.
      if (uri.scheme === 'untitled' || (stat && stat.type & vscode.FileType.File)) { files.push(uri); }
    }
    if (files.length < 2) {
      void vscode.window.showInformationMessage(`${NAME}: select two or more log files to combine.`);
      return;
    }
    await combined.create(files);
  }

  /** The logs that are open, ticked or not, and a way to choose other files. Undefined if nothing was chosen. */
  async function pick(there: readonly string[], ticked: boolean, title: string): Promise<vscode.Uri[] | undefined> {
    const items: (vscode.QuickPickItem & { uri?: vscode.Uri })[] = openLogs(logs).filter(uri => !there.includes(uri.toString())).map(uri => ({
      label: plain(uri.path.split('/').pop() ?? ''), description: plain(vscode.workspace.asRelativePath(uri)), picked: ticked, uri,
    }));
    items.push({ label: CHOOSE, picked: false });
    // With no log open there is nothing to tick, so the box to choose files comes straight up.
    const chosen = items.length === 1 ? items
      : await vscode.window.showQuickPick(items, { title, canPickMany: true, placeHolder: 'Tick the logs, then press Enter' });
    if (!chosen) { return undefined; }
    const uris = chosen.flatMap(c => (c.uri ? [c.uri] : []));
    if (chosen.some(c => !c.uri)) {
      const more = await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: 'Combine', title });
      uris.push(...more ?? []);
    }
    return uris;
  }

  async function setZone(document: vscode.TextDocument, row: LogRow): Promise<void> {
    const log = combined.logsOf(document).find(l => l.key === row?.key);
    if (!log) { return; }
    const computer = computerZone();
    type Item = vscode.QuickPickItem & { choice?: ZoneChoice; ask?: 'all' | 'fixed' | 'back' };
    const view = combined.view(document), index = view?.logs.findIndex(l => l.key === log.key) ?? -1;
    const assumes = index >= 0 && view!.build.times[index].assumes;
    const items: Item[] = [
      { label: assumes ? `As before (${zoneName({ zone: computer })} assumed)` : 'What the log says', ask: 'back' },
      { label: computer, description: "this computer's zone", choice: { zone: computer } },
      ...USUAL.filter(z => z !== computer).map(zone => ({ label: zone, choice: { zone } })),
      { label: 'All zones...', ask: 'all' }, { label: 'Fixed difference from UTC...', ask: 'fixed' },
    ];
    const picked = await vscode.window.showQuickPick(items, { title: `Time zone of ${log.name}`, placeHolder: 'The zone that its times were written in' });
    if (!picked) { return; }
    let choice = picked.choice;
    if (picked.ask === 'all') {
      const zone = await vscode.window.showQuickPick(allZones(), { title: `Time zone of ${log.name}`, placeHolder: 'Type a city' });
      choice = zone ? { zone } : undefined;
    } else if (picked.ask === 'fixed') {
      const text = await vscode.window.showInputBox({
        title: `Difference from UTC of ${log.name}`, placeHolder: '+05:30', prompt: 'Hours and minutes ahead of UTC, such as +1, -05:00 or +0530',
        validateInput: value => (readMinutes(value) === undefined ? 'Write it like +1, -05:00 or +0530.' : undefined),
      });
      const minutes = text === undefined ? undefined : readMinutes(text);
      choice = minutes === undefined ? undefined : { minutes };
    }
    if (choice || picked.ask === 'back') { await combined.setZone(document, log.key, choice); }
  }

  async function openOriginal(address?: string, line?: number): Promise<void> {
    const editor = frontEditor();
    const document = address === undefined ? front() : vscode.workspace.textDocuments.find(d => d.uri.toString() === address);
    const at = line ?? editor?.selection.active.line;
    const found = document && at !== undefined ? combined.entryAt(document, at) : undefined;
    if (!found) { return; }
    try {
      const file = vscode.Uri.parse(found.log.files[found.file] ?? found.log.files[0]);
      if (!await isFile(file)) { throw new Error(); }
      const original = await vscode.workspace.openTextDocument(file);
      const shown = await vscode.window.showTextDocument(original, { preview: false });
      const place = Math.min(found.line - 1, original.lineCount - 1);
      landing.go(shown, place);
    } catch {
      void vscode.window.showWarningMessage(`${NAME}: that file couldn't be opened.`);
    }
  }

  /** The selected lines, or the line with the cursor, as they would be copied. */
  async function textToCopy(): Promise<string | undefined> {
    const editor = frontEditor();
    if (!editor || !isCombined(editor.document)) { return undefined; }
    // Two cursors or selections on one line give it once.
    const wanted = new Set<number>();
    for (const { start, end, isEmpty } of editor.selections) {
      const last = !isEmpty && end.character === 0 && end.line > start.line ? end.line - 1 : end.line;
      for (let line = start.line; line <= last; line++) { wanted.add(line); }
    }
    return combined.textOfLines(editor.document, [...wanted].sort((a, b) => a - b), mask.reader(), settings().timeZone === 'utc');
  }

  async function copy(): Promise<void> {
    const text = await textToCopy();
    if (text === undefined) {
      void vscode.window.showWarningMessage(`${NAME}: nothing was copied. The tab may be changing, or the selection is too large.`);
      return;
    }
    await vscode.env.clipboard.writeText(text);
  }

  // The same line stays at the top of the screen after a change.
  let places: { editor: vscode.TextEditor; top: number; lines: string[] }[] = [];
  const nameOf = (view: View, at: number): string => `${view.logs[view.build.lines[at].log].key} ${view.build.lines[at].line}`;
  const willChange = ({ document, from }: Rebuilt): void => {
    mask.coverFrom(document, from);
    if (from === undefined) { return; }
    for (const editor of vscode.window.visibleTextEditors) { if (editor.document === document) { landing.clear(); } }
    const view = combined.view(document);
    const following = tailer.of(document);
    if (!view || (following && !following.paused)) { return; }
    places = vscode.window.visibleTextEditors.filter(e => e.document === document && e.visibleRanges.length).map(editor => {
      const top = editor.visibleRanges[0].start.line;
      const lines = Array.from({ length: Math.max(0, Math.min(PLACE_LINES, view.build.lines.length - top)) }, (_, i) => nameOf(view, top + i));
      return { editor, top, lines };
    });
  };
  const didChange = ({ document }: vscode.TextDocumentChangeEvent): void => {
    if (!places.length || !isCombined(document)) { return; }
    const view = combined.view(document);
    if (!view) { return; }
    const wanted = places.filter(p => p.editor.document === document);
    places = places.filter(p => p.editor.document !== document);
    for (const { editor, lines } of wanted) {
      const order = new Map(lines.map((name, i) => [name, i]));
      let best = lines.length, found = -1;
      for (let at = 0; at < view.build.lines.length && best > 0; at++) {
        const i = order.get(nameOf(view, at));
        if (i !== undefined && i < best) { [best, found] = [i, at]; }
      }
      if (found >= 0) { putOnTop(editor, found); }
    }
  };
  /** A highlighted log that is no longer shown has nothing to highlight. */
  const dropPick = (document: vscode.TextDocument | undefined): void => {
    if (!document) { return; }
    const picked = marks.picked(document);
    if (picked?.startsWith('log:') && !combined.logsOf(document).some(l => `log:${l.key}` === picked && !l.hidden)) { marks.clear(document); }
  };

  return [
    combined.onWillChange(willChange),
    combined.onDidChange(dropPick),
    vscode.workspace.onDidChangeTextDocument(didChange),
    command('combineSelected', (clicked?: vscode.Uri, selected?: vscode.Uri[]) => combine(selected ?? (clicked ? [clicked] : []))),
    command('combineLogs', async () => {
      const chosen = await pick([], true, 'Combine Logs');
      if (chosen) { await combine(chosen); }
    }),
    onTab('addLog', async document => {
      const chosen = await pick(combined.logsOf(document).flatMap(l => l.files), false, 'Add Log');
      if (chosen?.length) { await combined.add(document, chosen); }
    }),
    onTab('refreshCombined', document => combined.refresh(document)),
    onTab('setLogZone', setZone),
    onTab('showOnlyLog', (document, row) => combined.showOnly(document, row.key)),
    onTab('showAllLogs', document => combined.showAll(document)),
    onTab('openLogFile', async (document, row) => {
      const log = combined.logsOf(document).find(l => l.key === row?.key);
      if (!log) { return; }
      try {
        const file = vscode.Uri.parse(newestFile(log));
        if (!await isFile(file)) { throw new Error(); }
        await vscode.window.showTextDocument(file, { preview: false });
      } catch {
        void vscode.window.showWarningMessage(`${NAME}: that file couldn't be opened.`);
      }
    }),
    onTab('removeLog', (document, row) => {
      if (combined.logsOf(document).length < 2) { return vscode.window.showInformationMessage(`${NAME}: this is the only log in the tab. Close the tab instead.`); }
      return combined.remove(document, row.key);
    }),
    command('highlightLog', (key: string) => {
      const document = front();
      if (!document) { return; }
      landing.clear();
      marks.toggle(document, `log:${key}`);
    }),
    command('openOriginalLine', (address?: unknown, line?: unknown) =>
      openOriginal(typeof address === 'string' && address.startsWith(`${SCHEME}:`) ? address : undefined, typeof line === 'number' ? line : undefined)),
    command('copyWithNames', copy),
    // Not in any menu. It gives what Copy with Log Names would copy, so that it can be checked without the clipboard.
    command('textToCopy', textToCopy),
  ];
}

/** Open Copy with Standard Dates, in a combined tab: all of it, with names and times, in an unsaved tab. */
export async function openCombinedCopy(combined: Combined, document: vscode.TextDocument, mask: Mask, everything: readonly SecretFinder[], utc: boolean): Promise<void> {
  const text = await combined.textOf(document, 0, document.lineCount - 1, mask.reader(), utc, everything);
  if (text === undefined) {
    void vscode.window.showWarningMessage(`${NAME}: these logs are too large to copy.`);
    return;
  }
  await openCopy(document, text);
}

function putOnTop(editor: vscode.TextEditor, line: number): void {
  const reveal = (at: number): void => editor.revealRange(new vscode.Range(at, 0, at, 0), vscode.TextEditorRevealType.AtTop);
  reveal(line);
  // VS Code can leave lines above for headings that stick to the top. Then it is asked again, allowing for them.
  setTimeout(() => {
    const now = editor.visibleRanges[0]?.start.line;
    if (now !== undefined && now !== line) { reveal(Math.max(0, Math.min(editor.document.lineCount - 1, 2 * line - now))); }
  }, SETTLE_MS);
}

/** Opening a pipe or a device could go on for ever. */
const isFile = (uri: vscode.Uri): PromiseLike<boolean> =>
  uri.scheme === 'untitled' ? Promise.resolve(true) : vscode.workspace.fs.stat(uri).then(s => (s.type & vscode.FileType.File) !== 0, () => false);

/** VS Code draws $(name) in a list as an icon, also when it is part of a file's name. */
const plain = (text: string): string => text.replace(/\$\(/g, '$\u200B(');

/** Files open in tabs that are logs, without the combined ones. */
function openLogs(logs: LogFiles): vscode.Uri[] {
  const found = new Map<string, vscode.Uri>();
  for (const { input } of vscode.window.tabGroups.all.flatMap(g => g.tabs)) {
    if (!(input instanceof vscode.TabInputText) || input.uri.scheme === SCHEME) { continue; }
    const document = vscode.workspace.textDocuments.find(d => d.uri.toString() === input.uri.toString());
    if (document ? logs.isLog(document) : logs.hasLogName(input.uri) || /\.log(\.\d+)?$/i.test(input.uri.path)) { found.set(input.uri.toString(), input.uri); }
  }
  return [...found.values()];
}
