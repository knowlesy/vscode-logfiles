// The files of the open folders, in the pane behind the Activity Bar icon. VS Code's own Explorer can't be shown twice.

import * as vscode from 'vscode';

const VIEW = 'simpleLogViewer.files';
const DELAY_MS = 200;
/** Files looked at before other extensions get a turn. */
const STEP = 500;
/** With more changed folders than this, everything is read again. */
const MAX_FOLDERS = 30;

interface Entry { uri: vscode.Uri; folder: boolean; name: string }

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const parentOf = (uri: vscode.Uri): vscode.Uri => vscode.Uri.joinPath(uri, '..');

export class FilesView implements vscode.TreeDataProvider<Entry>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<Entry | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<Entry>;
  private readonly listeners: vscode.Disposable[];
  /** Everything that was read, by its address. VS Code needs the same object each time. */
  private readonly entries = new Map<string, Entry>();
  /** Only while the view is on screen. */
  private watcher: vscode.Disposable | undefined;
  private readonly stale = new Set<string>();
  private timer: NodeJS.Timeout | undefined;

  constructor() {
    this.view = vscode.window.createTreeView(VIEW, { treeDataProvider: this, showCollapseAll: true });
    this.listeners = [
      this.view.onDidChangeVisibility(({ visible }) => { if (visible) { this.watch(); this.refresh(); } else { this.rest(); } }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.refresh()),
      vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('files.exclude')) { this.refresh(); } }),
      vscode.window.tabGroups.onDidChangeTabs(() => this.revealFront()),
      vscode.window.tabGroups.onDidChangeTabGroups(() => this.revealFront()),
    ];
    this.showMessage();
  }

  getTreeItem({ uri, folder, name }: Entry): vscode.TreeItem {
    const { Collapsed, Expanded, None } = vscode.TreeItemCollapsibleState;
    const item = new vscode.TreeItem(uri, !folder ? None : this.isRoot(uri) ? Expanded : Collapsed);
    item.id = uri.toString();
    item.label = name;
    item.iconPath = folder ? vscode.ThemeIcon.Folder : vscode.ThemeIcon.File;
    if (!folder) { item.command = { command: 'vscode.open', title: 'Open', arguments: [uri] }; }
    return item;
  }

  getParent({ uri }: Entry): Entry | undefined {
    if (this.isRoot(uri)) { return undefined; }
    const parent = parentOf(uri);
    // With one folder open, its files are the top of the list.
    return this.isRoot(parent) && !this.manyFolders ? undefined : this.entry(parent, true);
  }

  async getChildren(entry?: Entry): Promise<Entry[]> {
    if (entry) { return this.read(entry.uri); }
    const folders = vscode.workspace.workspaceFolders ?? [];
    return folders.length === 1 ? this.read(folders[0].uri) : folders.map(f => this.entry(f.uri, true, f.name));
  }

  dispose(): void {
    this.rest();
    [...this.listeners, this.view, this.changed].forEach(d => d.dispose());
  }

  private get manyFolders(): boolean { return (vscode.workspace.workspaceFolders?.length ?? 0) > 1; }

  private isRoot(uri: vscode.Uri): boolean { return !!vscode.workspace.workspaceFolders?.some(f => f.uri.toString() === uri.toString()); }

  private entry(uri: vscode.Uri, folder: boolean, name = uri.path.split('/').pop() ?? ''): Entry {
    const key = uri.toString(), known = this.entries.get(key);
    if (known?.folder === folder) { return known; }
    const made = { uri, folder, name };
    this.entries.set(key, made);
    return made;
  }

  /** What is in a folder, without what files.exclude hides. Folders come first. */
  private async read(folder: vscode.Uri): Promise<Entry[]> {
    let found: [string, vscode.FileType][];
    try { found = await vscode.workspace.fs.readDirectory(folder); } catch { return []; }
    const hidden = excluder(folder, new Set(found.map(([name]) => name)));
    const list: Entry[] = [];
    for (const [i, [name, type]] of found.entries()) {
      const uri = vscode.Uri.joinPath(folder, name);
      // A link to a folder has both types.
      if (!hidden(uri, name)) { list.push(this.entry(uri, (type & vscode.FileType.Directory) !== 0)); }
      if (i % STEP === STEP - 1) { await new Promise(resolve => setImmediate(resolve)); }
    }
    return list.sort((a, b) => Number(b.folder) - Number(a.folder) || byName.compare(a.name, b.name));
  }

  private refresh(): void {
    this.showMessage();
    this.entries.clear();
    this.changed.fire(undefined);
    this.revealFront();
  }

  private showMessage(): void { this.view.message = vscode.workspace.workspaceFolders?.length ? undefined : 'Open a folder to see its files.'; }

  /** New and deleted files only. A log that grows changes nothing here. */
  private watch(): void {
    this.rest();
    const watcher = vscode.workspace.createFileSystemWatcher('**', false, true, false);
    const soon = (uri: vscode.Uri): void => {
      this.stale.add(parentOf(uri).toString());
      this.timer ??= setTimeout(() => this.refreshStale(), DELAY_MS);
    };
    watcher.onDidCreate(soon);
    watcher.onDidDelete(soon);
    this.watcher = watcher;
  }

  private rest(): void {
    this.watcher?.dispose();
    this.watcher = undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.stale.clear();
  }

  private refreshStale(): void {
    const folders = [...this.stale];
    this.timer = undefined;
    this.stale.clear();
    const isTop = (key: string): boolean => !this.manyFolders && this.isRoot(vscode.Uri.parse(key));
    if (folders.length > MAX_FOLDERS || folders.some(isTop)) { this.changed.fire(undefined); return; }
    for (const key of folders) {
      const entry = this.entries.get(key);
      if (entry) { this.changed.fire(entry); }
    }
  }

  /** Selects the file in front. Only while the view is on screen, since this would open it otherwise. */
  private revealFront(): void {
    const { uri } = (vscode.window.tabGroups.activeTabGroup.activeTab?.input ?? {}) as { uri?: vscode.Uri };
    if (!uri || !this.view.visible || !vscode.workspace.getWorkspaceFolder(uri) || this.isHidden(uri)) { return; }
    this.view.reveal(this.entry(uri, false), { select: true, focus: false }).then(undefined, () => undefined);
  }

  /** Whether files.exclude hides a file or a folder above it. */
  private isHidden(uri: vscode.Uri): boolean {
    for (let at = uri; !this.isRoot(at); at = parentOf(at)) {
      if (excluder(parentOf(at), new Set())(at, at.path.split('/').pop() ?? '')) { return true; }
      if (at.path === parentOf(at).path) { return true; }
    }
    return false;
  }
}

/** Tells whether files.exclude hides something in a folder. A rule can ask for a file with a similar name beside it. */
function excluder(folder: vscode.Uri, names: ReadonlySet<string>): (uri: vscode.Uri, name: string) => boolean {
  const root = vscode.workspace.getWorkspaceFolder(folder);
  const rules = Object.entries(vscode.workspace.getConfiguration('files', folder).get<Record<string, boolean | { when?: string }>>('exclude') ?? {})
    .filter(([, on]) => on)
    .map(([glob, on]) => ({ filter: { pattern: root ? new vscode.RelativePattern(root, glob) : glob }, when: typeof on === 'object' ? on.when : undefined }));
  return (uri, name) => rules.some(({ filter, when }) =>
    (when === undefined || names.has(when.replace('$(basename)', name.replace(/\.[^.]*$/, ''))))
    && vscode.languages.match(filter, { uri, languageId: '', fileName: uri.fsPath } as vscode.TextDocument) > 0);
}
