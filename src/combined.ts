// The combined tabs: reads the files, keeps each tab's text in step with them, and answers what is on each line.
// A tab is a read-only file of our own, so VS Code changes only what differs when it is built again.

import { realpath } from 'node:fs/promises';
import * as vscode from 'vscode';
import { addressParts, fileName, Kept, keptLogs, readChoice, SCHEME } from './combinedAddress';
import { Build, combine, copiedLine, inFile, MAX_BYTES, MAX_LINES, Member, showTime } from './combine';
import { coverWhatWouldShow, readWindow } from './combinedSecrets';
import { DayOrder, guessOrder } from './dates';
import { Entry, findEntries, Found } from './entries';
import { columns, looseNumber, nameLogs, padColumns, rotationKey, rotationNumber } from './logNames';
import { LogType, recognise } from './logTypes';
import { decode, splitLines } from './sources';
import { SecretFinder } from './secrets';
import { Settings } from './settings';
import { merge, Span } from './spans';
import { computerZone, ZoneChoice } from './zones';

const NAME = 'Simple Log Viewer';
const FORGOTTEN = 'Run Combine Logs again to build this tab.';
const UNREAD = 'These logs were not read. Click Refresh in Log Counts, or run Combine Logs again.';
/** How often a tab with Tail on looks at its files. */
const LOOK_MS = 1000;
/** New text that hasn't arrived by now was not needed. */
const SETTLE_MS = 2000;
/** Work longer than this shows a progress message. */
const PROGRESS_MS = 1000;
const TURN_MS = 30;
const COPY_STEP = 4000;
const MAX_COPY_CHARS = 20_000_000;
const MAX_REMEMBERED = 20, MAX_ZONES = 200;

export const isCombined = (document: vscode.TextDocument): boolean => document.uri.scheme === SCHEME;

export interface Log extends Member {
  /** The address of its newest file when it was added. Stays the same from then on. */
  key: string;
  /** The addresses of its files, oldest first. */
  files: string[];
  type: LogType;
  /** Files of a rotated log that couldn't be read. */
  skipped: number;
}

/** What one text of a tab was built from. */
export interface View { build: Build; logs: readonly Log[] }

interface Tab {
  id: string;
  uri: vscode.Uri;
  logs: Log[];
  /** The newest first. The one before is kept until the editor has the new text. */
  views: View[];
  mtime: number;
  /** What the files looked like when they were read. */
  seen: string;
  /** The first line of each file when it was last read, which tells where a rotated file went. */
  heads: Map<string, string>;
  /** What to read, for a tab that couldn't be read after a reload. */
  wanted?: Kept[];
  /** The document's version when new text was sent that may not have arrived. */
  sent?: number;
}

/** One file, read. */
interface Read { lines: string[]; found: Found; bytes: number; stamp: string }

class TooLarge extends Error {}
class Cancelled extends Error {}

export interface Rebuilt {
  document: vscode.TextDocument;
  /** The first line that is about to change, or undefined if the text stays the same. */
  from?: number;
}

export class Combined implements vscode.FileSystemProvider, vscode.Disposable {
  private readonly tabs = new Map<string, Tab>();
  private readonly loading = new Map<string, Promise<Tab>>();
  private readonly reads = new Map<string, Read>();
  private readonly matched = new WeakMap<vscode.TextDocument, { version: number; newest: View; view: View | undefined }>();
  private readonly files = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.files.event;
  private readonly changing = new vscode.EventEmitter<Rebuilt>();
  /** Fires before a tab's text is replaced, so that what is hidden can be covered first. */
  readonly onWillChange = this.changing.event;
  private readonly changed = new vscode.EventEmitter<vscode.TextDocument | undefined>();
  /** Fires when names, zones, ticks or lines have changed. */
  readonly onDidChange = this.changed.event;
  private timer: NodeJS.Timeout | undefined;
  private looking = false;
  private readonly closing: vscode.Disposable;
  private work: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly state: vscode.Memento, private readonly zones: vscode.Memento, private readonly settings: () => Settings,
    private readonly tailing: (document: vscode.TextDocument) => boolean,
  ) {
    this.timer = setInterval(() => void this.look(), LOOK_MS);
    this.closing = vscode.workspace.onDidCloseTextDocument(document => {
      if (isCombined(document)) { setTimeout(() => this.forget(document.uri), LOOK_MS); }
    });
  }

  /** Lets go of a closed tab and of the files that no other tab holds. */
  private forget(uri: vscode.Uri): void {
    if (vscode.workspace.textDocuments.some(d => d.uri.toString() === uri.toString())) { return; }
    this.tabs.delete(uri.authority);
    const used = new Set([...this.tabs.values()].flatMap(t => t.logs.flatMap(l => l.files)));
    for (const file of this.reads.keys()) {
      if (!used.has(file)) { this.reads.delete(file); }
    }
  }

  dispose(): void {
    clearInterval(this.timer);
    this.closing.dispose();
    this.files.dispose();
    this.changing.dispose();
    this.changed.dispose();
  }

  /** What is on each line of this document, or undefined if that isn't known for the text it has now. */
  view(document: vscode.TextDocument): View | undefined {
    if (!isCombined(document)) { return undefined; }
    const tab = this.tabs.get(document.uri.authority);
    if (!tab) { return undefined; }
    const known = this.matched.get(document);
    if (known && known.version === document.version && known.newest === tab.views[0]) { return known.view; }
    const text = document.getText();
    const view = tab.views.find(v => v.build.text === text);
    this.matched.set(document, { version: document.version, newest: tab.views[0], view });
    return view;
  }

  /** Whether the document has the newest text that was built for it. */
  isNewest(document: vscode.TextDocument): boolean {
    const tab = this.tabs.get(document.uri.authority);
    return tab !== undefined && this.view(document) === tab.views[0] && tab.sent !== document.version;
  }

  logsOf(document: vscode.TextDocument): readonly Log[] { return this.tabs.get(document.uri.authority)?.logs ?? []; }

  logAt(document: vscode.TextDocument, line: number): Log | undefined {
    const view = this.view(document);
    return view && view.build.lines[line] && view.logs[view.build.lines[line].log];
  }

  /** The entry a line belongs to, and the time it was read as. */
  entryAt(document: vscode.TextDocument, line: number): { log: Log; entry: Entry; instant: number; file: number; line: number } | undefined {
    const view = this.view(document);
    const at = view?.build.lines[line];
    if (!view || !at) { return undefined; }
    const log = view.logs[at.log];
    let low = 0, high = log.entries.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (log.entries[middle].line <= at.line) { low = middle; } else { high = middle - 1; }
    }
    const entry = log.entries[low];
    return entry && { log, entry, instant: view.build.times[at.log].instants[low], ...inFile(log.starts, at.line) };
  }

  // Opening and building.

  /** Opens a new tab with these files. Says why not, if it can't. */
  async create(uris: readonly vscode.Uri[]): Promise<vscode.TextEditor | undefined> {
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const files = await this.different(uris, []);
    if (files.length < 2) {
      void vscode.window.showInformationMessage(`${NAME}: select two or more log files to combine.`);
      return undefined;
    }
    // The first number that no open tab has. A closed tab's document can stay around, so tabs are asked.
    const open = new Set(vscode.window.tabGroups.all.flatMap(g => g.tabs).map(t => (t.input as { uri?: vscode.Uri } | undefined)?.uri).filter(u => u?.scheme === SCHEME).map(u => u!.path));
    let number = 1;
    while (open.has(`/${fileName(number)}`)) { number++; }
    const uri = vscode.Uri.from(addressParts(id, number));
    const tab: Tab = { id, uri, logs: [], views: [], mtime: Date.now(), seen: '', heads: new Map() };
    const logs = group(files).map(found => ({ files: found }) as Kept);
    if (!await this.build(tab, logs)) { return undefined; }
    this.tabs.set(id, tab);
    await this.remember(tab);
    let document = await vscode.workspace.openTextDocument(uri);
    if (document.languageId !== 'log') { document = await vscode.languages.setTextDocumentLanguage(document, 'log'); }
    const editor = await vscode.window.showTextDocument(document, { preview: false });
    this.changed.fire(document);
    return editor;
  }

  /** The addresses that are of different files, also through symbolic links. */
  private async different(uris: readonly vscode.Uri[], there: readonly string[]): Promise<string[]> {
    const real = async (uri: vscode.Uri): Promise<string> => (uri.scheme === 'file' ? realpath(uri.fsPath).catch(() => uri.fsPath) : uri.toString());
    const seen = new Set(await Promise.all(there.map(f => real(vscode.Uri.parse(f)))));
    const out: string[] = [];
    for (const uri of uris) {
      const path = await real(uri);
      if (!seen.has(path) && uri.scheme !== SCHEME) { out.push(uri.toString()); }
      seen.add(path);
    }
    return out;
  }

  /**
   * Reads the files and puts the lines in order, showing progress when that takes a while. False if it was cancelled or
   * is too large, and then the tab is left as it was.
   */
  private async build(tab: Tab, kept: readonly Kept[]): Promise<boolean> {
    const source = new vscode.CancellationTokenSource();
    const task = this.read(tab, kept, source.token);
    let done = false;
    const slow = setTimeout(() => {
      if (done) { return; }
      void vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Combining logs', cancellable: true }, (_progress, token) => {
        token.onCancellationRequested(() => source.cancel());
        return task.then(() => undefined, () => undefined);
      });
    }, PROGRESS_MS);
    try {
      await task;
      return true;
    } catch (error) {
      if (error instanceof TooLarge) { void vscode.window.showErrorMessage(`${NAME}: ${error.message}`); }
      else if (!(error instanceof Cancelled)) { void vscode.window.showErrorMessage(`${NAME}: the logs couldn't be combined.`); }
      return false;
    } finally {
      done = true;
      clearTimeout(slow);
    }
  }

  private async read(tab: Tab, kept: readonly Kept[], token: vscode.CancellationToken): Promise<void> {
    let turn = Date.now();
    const pause = async (): Promise<boolean> => {
      if (Date.now() - turn > TURN_MS) {
        await new Promise(resolve => setImmediate(resolve));
        turn = Date.now();
      }
      return !token.isCancellationRequested;
    };
    kept = await this.apart(kept, pause);
    const stamps = await Promise.all(kept.map(k => Promise.all(k.files.map(f => this.stamp(vscode.Uri.parse(f))))));
    const size = stamps.flat().reduce((sum, s) => sum + s.bytes, 0);
    if (size > MAX_BYTES) { throw new TooLarge(`these logs are ${(size / 1_000_000).toFixed(1)} MB together. The limit for combining is ${MAX_BYTES / 1_000_000} MB.`); }

    const logs: Log[] = [];
    let total = 0;
    for (const [n, one] of kept.entries()) {
      const parts: { uri: string; read?: Read; why?: string }[] = [];
      for (const [f, uri] of one.files.entries()) {
        if (!await pause()) { throw new Cancelled(); }
        const read = await this.linesOf(vscode.Uri.parse(uri), stamps[n][f], pause);
        if (!read) { throw new Cancelled(); }
        parts.push(typeof read === 'string' ? { uri, why: read } : { uri, read });
        if (typeof read !== 'string') { tab.heads.set(uri, read.lines[0] ?? ''); }
      }
      // A file without times of its own, such as the rest of a stack trace cut off by rotation, keeps its lines.
      const dated = parts.some(p => p.read && !p.read.found.leftOut);
      const readable = dated ? oldestFirst(parts.filter(p => p.read)) : [];
      const lines: string[] = [], entries: Entry[] = [], starts: number[] = [];
      let guessedYear = false;
      for (const { read } of readable) {
        const start = lines.length;
        starts.push(start);
        for (const line of read!.lines) { lines.push(line); }
        for (const entry of read!.found.entries) { entries.push({ ...entry, line: entry.line + start }); }
        guessedYear ||= read!.found.guessedYear;
      }
      total += lines.length;
      if (total > MAX_LINES) { throw new TooLarge(`these logs have more than ${MAX_LINES.toLocaleString('en-GB')} lines together, which is the limit for combining.`); }
      const bad = parts[0];
      const uri = vscode.Uri.parse(readable[readable.length - 1]?.uri ?? one.files[one.files.length - 1]);
      logs.push({
        // Stays the same when the files of a rotated log change places.
        key: [...one.files].sort()[0], files: readable.length ? [...readable.map(p => p.uri), ...parts.filter(p => !readable.includes(p)).map(p => p.uri)] : one.files,
        lines, entries, starts, guessedYear,
        leftOut: dated ? undefined : bad.why ?? bad.read!.found.leftOut,
        unread: readable.some(p => p.read!.found.unread),
        orderSet: readable.find(p => p.read!.found.orderSet)?.read!.found.orderSet,
        skipped: parts.length - readable.length,
        type: recognise(lines.slice(0, 200)).type,
        name: one.name ?? '', colour: one.colour ?? -1, hidden: one.hidden === true,
        choice: one.choice ?? readChoice(this.zones.get<Record<string, unknown>>('combineZones', {})[uri.toString()]),
      });
    }
    this.name(logs);
    tab.logs = logs;
    tab.wanted = undefined;
    tab.seen = seenAs(kept.flatMap((k, n) => k.files.map((file, f) => `${file} ${stamps[n][f].stamp}`)));
    this.order(tab);
  }

  /** Files such as web.1 and web.2 whose times overlap are two logs that ran side by side, not one that was rotated. */
  private async apart(kept: readonly Kept[], pause: () => Promise<boolean>): Promise<Kept[]> {
    const out: Kept[] = [];
    for (const one of kept) {
      if (one.files.length < 2 || !one.files.some(f => looseNumber(vscode.Uri.parse(f).path))) { out.push(one); continue; }
      const times: [number, number][] = [];
      for (const file of one.files) {
        const uri = vscode.Uri.parse(file), stamp = await this.stamp(uri);
        if (stamp.bytes > MAX_BYTES) { continue; }
        const read = await this.linesOf(uri, stamp, pause);
        if (!read) { throw new Cancelled(); }
        if (typeof read !== 'string' && read.found.entries.length) {
          const all = read.found.entries.map(wallOf);
          times.push([all.reduce((a, b) => Math.min(a, b)), all.reduce((a, b) => Math.max(a, b))]);
        }
      }
      times.sort((a, b) => a[0] - b[0]);
      const overlap = times.some((t, i) => i > 0 && t[0] < times[i - 1][1]);
      // The name and colour it had were for the files together.
      // The one with the lowest number is listed first.
      out.push(...overlap ? [...one.files].reverse().map(file => ({ files: [file], choice: one.choice })) : [one]);
    }
    return out;
  }

  /** Gives new logs their names and colours. Those given before stay. */
  private name(logs: Log[]): void {
    const paths = logs.map(l => vscode.Uri.parse(newestFile(l)).path);
    const names = nameLogs(paths, logs.map(l => l.name || undefined));
    const used = new Array<number>(8).fill(0);
    logs.forEach(l => { if (l.colour >= 0) { used[l.colour]++; } });
    logs.forEach((log, i) => {
      log.name = names[i];
      if (log.colour < 0) {
        log.colour = used.indexOf(Math.min(...used));
        used[log.colour]++;
      }
    });
  }

  private order(tab: Tab): void {
    const logs = tab.logs.map(l => ({ ...l }));
    tab.views = [{ build: combine(logs, computerZone()), logs }, ...tab.views.slice(0, 1)];
  }

  /** How large a file is, and something that differs once it has changed. */
  private async stamp(uri: vscode.Uri): Promise<{ bytes: number; stamp: string; mtime: number }> {
    const open = openDocument(uri);
    const stat = await vscode.workspace.fs.stat(uri).then(s => s, () => undefined);
    // A pipe or a device could be read for ever. Only a file, or a link to one, is read.
    if (!open && stat && !(stat.type & vscode.FileType.File)) { return { bytes: 0, stamp: 'not a file', mtime: 0 }; }
    if (open) { return { bytes: stat?.size ?? open.getText().length, stamp: `${open.version} ${stat?.mtime} ${stat?.size}`, mtime: stat?.mtime ?? Date.now() }; }
    return { bytes: stat?.size ?? 0, stamp: stat ? `${stat.mtime} ${stat.size}` : 'gone', mtime: stat?.mtime ?? 0 };
  }

  /** The text of a file that is open here, or else of the file itself. A string says why it can't be had. */
  private async linesOf(uri: vscode.Uri, { bytes, stamp, mtime }: { bytes: number; stamp: string; mtime: number }, pause: () => Promise<boolean>): Promise<Read | string | undefined> {
    const key = uri.toString(), known = this.reads.get(key);
    const order = this.settings().dateOrder;
    const wanted = `${stamp} ${order}`;
    if (known?.stamp === wanted) { return known; }
    this.reads.delete(key);
    const open = openDocument(uri);
    let text: string | undefined;
    if (open) { text = open.getText(); }
    else if (stamp === 'gone') { return 'the file is gone'; }
    else if (stamp === 'not a file') { return 'not an ordinary file'; }
    else {
      try { text = decode(await vscode.workspace.fs.readFile(uri)); }
      catch { return "it can't be read"; }
    }
    if (text === undefined || text.includes('\0')) { return 'not a text file'; }
    const lines = splitLines(text);
    if (lines.length > MAX_LINES) { throw new TooLarge(`one of these logs has more than ${MAX_LINES.toLocaleString('en-GB')} lines, which is the limit for combining.`); }
    const found = await findEntries(lines, new Date(mtime), order === 'auto' ? guessOrder(lines.slice(0, 1000)) : order as DayOrder, pause);
    if (!found) { return undefined; }
    const read = { lines, found, bytes, stamp: wanted };
    this.reads.set(key, read);
    return read;
  }

  // Changing a tab.

  /** Builds a tab again and puts the new text on screen. */
  private update(document: vscode.TextDocument, change: (logs: Log[]) => Kept[] | undefined, reread: boolean): Promise<void> {
    const run = async (): Promise<void> => {
      const tab = this.tabs.get(document.uri.authority);
      if (!tab) { return; }
      const before = tab.views[0];
      const kept = change(tab.logs);
      if (kept || reread) {
        if (!await this.build(tab, kept ?? tab.logs.map(keep))) { return; }
      } else {
        this.order(tab);
      }
      await this.remember(tab);
      this.show(tab, document, before);
    };
    const result = this.work.then(run, run);
    this.work = result.catch(() => undefined);
    return result;
  }

  private show(tab: Tab, document: vscode.TextDocument, before: View | undefined): void {
    const next = tab.views[0];
    const text = document.getText(), same = !before || before.build.text === next.build.text;
    // Text that was sent before may still be on its way, even when the tab already shows what is wanted now.
    if (same && text === next.build.text) {
      this.changing.fire({ document });
      this.changed.fire(document);
      return;
    }
    // The view on screen is kept until the new text arrives.
    tab.views = before ? [next, before] : [next];
    const from = Math.min(...[text, before?.build.text ?? text].filter(t => t !== next.build.text).map(t => firstDifference(t, next.build.text)));
    tab.sent = document.version;
    this.changing.fire({ document, from });
    tab.mtime = Math.max(Date.now(), tab.mtime + 1);
    this.files.fire([{ type: vscode.FileChangeType.Changed, uri: tab.uri }]);
    this.changed.fire(document);
    // VS Code can fold two changes into none. Then nothing arrives, and the cover is let go.
    const sent = tab.sent;
    setTimeout(() => {
      if (tab.sent === sent && document.getText() === tab.views[0]?.build.text) {
        tab.sent = undefined;
        this.changing.fire({ document });
      }
    }, SETTLE_MS);
  }

  async refresh(document: vscode.TextDocument): Promise<void> {
    const tab = this.tabs.get(document.uri.authority);
    const found = tab && await this.rotated(tab);
    await this.update(document, logs => {
      if (tab?.wanted) { return tab.wanted; }
      return found?.size ? logs.map(l => ({ ...keep(l), files: [...l.files, ...found.get(l.key) ?? []] })) : undefined;
    }, true);
  }

  /** For each log, the files that its own have been renamed to since they were read: rotation, while the tab is open. */
  private async rotated(tab: Tab): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>(), taken = new Set(tab.logs.flatMap(l => l.files));
    for (const log of tab.logs) {
      for (const file of log.files) {
        const was = tab.heads.get(file);
        if (!was) { continue; }
        const uri = vscode.Uri.parse(file);
        if (await this.head(uri) === was) { continue; }
        const folder = vscode.Uri.joinPath(uri, '..');
        const names = await vscode.workspace.fs.readDirectory(folder).then(list => list, () => []);
        for (const [name] of names) {
          const other = vscode.Uri.joinPath(folder, name);
          if (taken.has(other.toString()) || rotationKey(other.path) !== rotationKey(uri.path) || await this.head(other) !== was) { continue; }
          taken.add(other.toString());
          out.set(log.key, [...out.get(log.key) ?? [], other.toString()]);
          break;
        }
      }
    }
    return out;
  }

  /** The first line of a file as it is now. */
  private async head(uri: vscode.Uri): Promise<string | undefined> {
    const stamp = await this.stamp(uri);
    if (stamp.stamp === 'gone' || stamp.stamp === 'not a file' || stamp.bytes > MAX_BYTES) { return undefined; }
    const open = openDocument(uri);
    if (open) { return splitLines(open.getText())[0]; }
    const text = await vscode.workspace.fs.readFile(uri).then(decode, () => undefined);
    return text === undefined ? undefined : splitLines(text)[0];
  }

  private edit(document: vscode.TextDocument, key: string, change: (log: Log, all: Log[]) => void): Promise<void> {
    return this.update(document, logs => {
      const log = logs.find(l => l.key === key);
      if (log) { change(log, logs); }
      return undefined;
    }, false);
  }

  setHidden(document: vscode.TextDocument, key: string, hidden: boolean): Promise<void> {
    // The list shows the tick at once, also while an earlier change is still being built.
    const now = this.logsOf(document).find(l => l.key === key);
    if (now) { now.hidden = hidden; }
    return this.edit(document, key, log => { log.hidden = hidden; });
  }

  showOnly(document: vscode.TextDocument, key: string): Promise<void> {
    return this.edit(document, key, (log, all) => all.forEach(l => { l.hidden = l !== log; }));
  }

  /** Undefined goes back to what the log says, or to what is assumed. */
  async setZone(document: vscode.TextDocument, key: string, choice: ZoneChoice | undefined): Promise<void> {
    const log = this.logsOf(document).find(l => l.key === key);
    if (!log) { return; }
    const files = new Set(log.files);
    const known = this.zones.get<Record<string, unknown>>('combineZones', {});
    const entries = [...Object.entries(known).filter(([file]) => !files.has(file)), ...(choice ? log.files.map(file => [file, choice] as const) : [])];
    await this.zones.update('combineZones', Object.fromEntries(entries.slice(-MAX_ZONES)));
    // Every open tab that holds one of these files, so that no two of them disagree.
    const open = vscode.workspace.textDocuments.filter(d => isCombined(d) && !d.isClosed);
    for (const other of open) {
      if (!this.logsOf(other).some(l => l.files.some(f => files.has(f)))) { continue; }
      await this.update(other, logs => {
        logs.filter(l => l.files.some(f => files.has(f))).forEach(l => { l.choice = choice; });
        return undefined;
      }, false);
    }
  }

  showAll(document: vscode.TextDocument): Promise<void> {
    return this.update(document, logs => {
      logs.forEach(l => { l.hidden = false; });
      return undefined;
    }, false);
  }

  /** A change of settings that changes how files are read. */
  async reread(): Promise<void> {
    for (const document of vscode.workspace.textDocuments.filter(d => isCombined(d) && !d.isClosed)) { await this.refresh(document); }
  }

  remove(document: vscode.TextDocument, key: string): Promise<void> {
    return this.update(document, logs => logs.filter(l => l.key !== key).map(keep), false);
  }

  async add(document: vscode.TextDocument, uris: readonly vscode.Uri[]): Promise<void> {
    const files = await this.different(uris, this.logsOf(document).flatMap(l => l.files));
    if (!files.length) {
      void vscode.window.showInformationMessage(`${NAME}: those logs are in the combined tab already.`);
      return;
    }
    await this.update(document, logs => {
      const kept = logs.map(keep);
      for (const found of group(files)) {
        // A rotated file of a log that is here already joins it.
        const same = kept.find(k => rotationKey(vscode.Uri.parse(k.files[0]).path) === rotationKey(vscode.Uri.parse(found[0]).path));
        if (same) { same.files.push(...found); } else { kept.push({ files: found }); }
      }
      return kept;
    }, false);
  }

  /** Tabs with Tail on follow their files. Looking is sure where watching files outside the folder is not. */
  private async look(): Promise<void> {
    if (this.looking) { return; }
    this.looking = true;
    try {
      await this.follow();
    } finally {
      this.looking = false;
    }
  }

  private async follow(): Promise<void> {
    for (const document of vscode.workspace.textDocuments) {
      const tab = isCombined(document) ? this.tabs.get(document.uri.authority) : undefined;
      if (!tab || !this.tailing(document)) { continue; }
      const seen = seenAs(await Promise.all(tab.logs.flatMap(l => l.files).map(async f => `${f} ${(await this.stamp(vscode.Uri.parse(f))).stamp}`)));
      if (seen !== tab.seen && !tab.wanted) {
        await this.refresh(document);
        // Also when that didn't work, so that the same message doesn't come back every second.
        tab.seen = seen;
      }
    }
  }

  private async remember(tab: Tab): Promise<void> {
    const ids = [tab.id, ...this.state.get<string[]>('combined', []).filter(id => id !== tab.id)];
    for (const old of ids.slice(MAX_REMEMBERED)) { await this.state.update(`combined:${old}`, undefined); }
    await this.state.update('combined', ids.slice(0, MAX_REMEMBERED));
    await this.state.update(`combined:${tab.id}`, tab.logs.map(keep));
  }

  // What the tab's menu and the pointer do.

  /**
   * The lines as they are copied for others: name, time in the column's zone, and the line. What is hidden on screen is
   * ***, also where a click shows it.
   */
  textOf(
    document: vscode.TextDocument, first: number, last: number, finder: SecretFinder | undefined, utc: boolean, staysOpen?: readonly SecretFinder[],
  ): Promise<string | undefined> {
    const end = Math.min(last, document.lineCount - 1);
    return this.textOfLines(document, Array.from({ length: Math.max(0, end - first + 1) }, (_, i) => first + i), finder, utc, staysOpen);
  }

  /** The same for lines that are in order and each named once. All get one width. */
  async textOfLines(
    document: vscode.TextDocument, wanted: readonly number[], finder: SecretFinder | undefined, utc: boolean, staysOpen?: readonly SecretFinder[],
  ): Promise<string | undefined> {
    const view = this.view(document);
    if (!view) { return undefined; }
    const { lines, times } = view.build;
    const names = view.logs.map((l, i) => l.name + (times[i].doubtful ? '?' : ''));
    const wide = Math.max(0, ...names.map(columns));
    const computer = computerZone(), { datePattern } = this.settings();
    const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve));
    const copied: { text: string; moved: (Span | undefined)[]; kinds: number[] }[] = [], stamps: string[] = [];
    const chosen = wanted.filter(at => at < lines.length);
    let width = 0, length = 0;
    for (let n = 0; n < chosen.length;) {
      // Lines that follow one another are read together.
      let end = n + 1;
      while (end < chosen.length && chosen[end] === chosen[end - 1] + 1 && end - n < COPY_STEP) { end++; }
      const window = { first: chosen[n], last: chosen[end - 1] };
      const hidden = finder ? readWindow(finder, lines, view.logs, window).spans : undefined;
      // For a copy that stays on screen: what each kind of hiding covers in the logs themselves.
      const kinds = (staysOpen ?? []).map(f => readWindow(f, lines, view.logs, window).spans);
      for (; n < end; n++) {
        const at = chosen[n], { log, line } = lines[at];
        const source = view.logs[log];
        const own = lines[at].entry === undefined ? undefined : source.entries[lines[at].entry!];
        // The first line copied says when, also when its entry started above.
        const found = n === 0 && !own ? this.entryAt(document, at) : undefined;
        const entry = own ?? (found && found.entry.line < line ? found.entry : undefined);
        const instant = own ? times[log].instants[lines[at].entry!] : found?.instant;
        const time = entry && instant !== undefined ? showTime(instant, entry.date.fraction, utc, computer, datePattern) : '';
        width = Math.max(width, time.length);
        stamps.push(time);
        const tracked: Span[] = [], kindOf: number[] = [];
        kinds.forEach((spans, kind) => (spans.get(at) ?? []).forEach(span => { tracked.push(span); kindOf.push(kind); }));
        const one = copiedLine(source.lines[line], hidden?.get(at) ?? [], own?.collapse, tracked);
        length += one.text.length;
        copied.push({ ...one, kinds: kindOf });
      }
      if (length > MAX_COPY_CHARS) { return undefined; }
      await turn();
    }
    const whole: string[] = [], values: Span[][][] = (staysOpen ?? []).map(() => []);
    copied.forEach(({ text, moved, kinds }, i) => {
      const prefix = `${padColumns(names[lines[chosen[i]].log], wide)}  ${stamps[i].padEnd(width)}  `;
      const line = (prefix + text).trimEnd();
      whole.push(line);
      for (const kind of values) { kind.push([]); }
      moved.forEach((span, n) => {
        if (span) { values[kinds[n]][i].push({ start: prefix.length + span.start, end: Math.min(line.length, prefix.length + span.end) }); }
      });
    });
    if (staysOpen) { await coverWhatWouldShow(whole, values, staysOpen, turn); }
    return whole.join('\n');
  }

  /** What a tooltip may say of the time as written: nothing that overlaps what is hidden. */
  writtenTime(document: vscode.TextDocument, line: number, finder: SecretFinder | undefined): string | undefined {
    const view = this.view(document), found = this.entryAt(document, line);
    if (!view || !found) { return undefined; }
    const { log, entry } = found;
    // A Configuration Manager entry has its time on its last line, not its first.
    let own = entry.line;
    while (own + 1 < log.lines.length && !log.lines[own].includes(entry.written)) { own++; }
    const raw = log.lines[own];
    if (!raw.includes(entry.written)) { return entry.line === own ? undefined : entry.written; }
    if (finder) {
      const at = view.build.lines.findIndex(l => view.logs[l.log].key === log.key && l.line === own);
      if (at < 0) { return undefined; }
      const spans: Span[] = merge(readWindow(finder, view.build.lines, view.logs, { first: at, last: at }).spans.get(at) ?? []);
      let shown = raw;
      for (const s of [...spans].reverse()) { shown = shown.slice(0, s.start) + shown.slice(s.end); }
      if (!shown.includes(entry.written)) { return undefined; }
    }
    return entry.written;
  }

  // The file system of the combined tabs. Only reading works.

  watch(): vscode.Disposable { return new vscode.Disposable(() => undefined); }

  async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    const tab = await this.restore(uri);
    return { type: vscode.FileType.File, ctime: 0, mtime: tab.mtime, size: Buffer.byteLength(tab.views[0]?.build.text ?? '') + 3 };
  }

  async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    const tab = await this.restore(uri);
    // The mark says that this is UTF-8, whatever the user's files.encoding says.
    return Buffer.from(`\uFEFF${tab.views[0]?.build.text ?? ''}`, 'utf8');
  }

  /** A tab that comes back after a reload is built again from what was remembered, or else from its address. */
  private restore(uri: vscode.Uri): Promise<Tab> {
    const id = uri.authority;
    const known = this.tabs.get(id);
    if (known) { return Promise.resolve(known); }
    let loading = this.loading.get(id);
    if (!loading) {
      loading = (async () => {
        const tab: Tab = { id, uri, logs: [], views: [], mtime: Date.now(), seen: '', heads: new Map() };
        const kept = keptLogs(this.state.get(`combined:${id}`));
        // A tab is built only from what this extension remembered, never from what an address names.
        const message = (text: string): View => ({ build: { lines: [], text, times: [] }, logs: [] });
        if (!kept.length) { tab.views = [message(FORGOTTEN)]; }
        else if (!await this.build(tab, kept)) {
          // Never blank: the tab says what to do, and Refresh reads the same files.
          tab.views = [message(UNREAD)];
          tab.wanted = kept;
        }
        this.tabs.set(id, tab);
        this.loading.delete(id);
        return tab;
      })();
      this.loading.set(id, loading);
    }
    return loading;
  }

  readDirectory(): [string, vscode.FileType][] { return []; }
  createDirectory(): void { throw vscode.FileSystemError.NoPermissions(); }
  writeFile(): void { throw vscode.FileSystemError.NoPermissions(); }
  delete(): void { throw vscode.FileSystemError.NoPermissions(); }
  rename(): void { throw vscode.FileSystemError.NoPermissions(); }
}

const wallOf = ({ date }: Entry): number => Date.UTC(date.year, date.month - 1, date.day, date.hour, date.minute, date.second);

/** The files of a rotated log, by the first time in each. One without times goes after the one that rotation put before it. */
function oldestFirst<T extends { uri: string; read?: Read }>(parts: readonly T[]): T[] {
  const byNumber = [...parts].sort((a, b) => rotationNumber(b.uri) - rotationNumber(a.uri) || a.uri.localeCompare(b.uri));
  const first = byNumber.map(p => (p.read!.found.entries.length ? wallOf(p.read!.found.entries[0]) : undefined));
  let before = first.find(t => t !== undefined)!;
  const keys = new Map(byNumber.map((p, i) => [p, before = first[i] ?? before]));
  return byNumber.sort((a, b) => keys.get(a)! - keys.get(b)!);
}

/** The same for the same files with the same content, in any order. */
const seenAs = (stamps: string[]): string => stamps.sort().join('\n');

/** The files that could be read come first, oldest first, so the newest of them isn't always the last. */
export const newestFile = ({ files, starts }: Log): string => files[(starts.length || files.length) - 1];

const keep = ({ files, name, colour, choice, hidden }: Log): Kept => ({ files: [...files], name: name || undefined, colour: colour < 0 ? undefined : colour, choice, hidden });

/** The files of each log: those of one rotated log stay together. */
function group(files: readonly string[]): string[][] {
  const logs = new Map<string, string[]>();
  for (const file of files) {
    const key = rotationKey(vscode.Uri.parse(file).path);
    logs.set(key, [...logs.get(key) ?? [], file]);
  }
  // The newest file gives the name, so it goes last.
  return [...logs.values()].map(list => list.sort((a, b) => rotationNumber(b) - rotationNumber(a) || a.localeCompare(b)));
}

const openDocument = (uri: vscode.Uri): vscode.TextDocument | undefined =>
  vscode.workspace.textDocuments.find(d => !d.isClosed && d.uri.toString() === uri.toString());

function firstDifference(before: string, after: string): number {
  let line = 0;
  const end = Math.min(before.length, after.length);
  let i = 0;
  while (i < end && before[i] === after[i]) {
    if (before[i] === '\n') { line++; }
    i++;
  }
  // Text added after the last line is covered by the mask already.
  return i === before.length && after[i] === '\n' ? line + 1 : line;
}
