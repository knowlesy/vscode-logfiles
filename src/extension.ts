import * as vscode from 'vscode';
import { ActivityBar } from './activityBar';
import { Combined, isCombined } from './combined';
import { SCHEME } from './combinedAddress';
import { combinedCommands, openCombinedCopy } from './combinedCommands';
import { CombinedDraw } from './combinedDraw';
import { LogType } from './logTypes';
import { goToEntry, goToLevel, openConvertedCopy } from './commands';
import { CountsPane } from './countsPane';
import { chooseDateFormat, FORMAT_NAMES, saveSetting } from './dateMenu';
import { FilesView } from './filesView';
import { frontEditor } from './frontEditor';
import { any, Hiding, hiding, nothingToShare, Ticks } from './hiding';
import { Landing } from './landing';
import { LevelIndex } from './levelIndex';
import { BAD, LEVELS } from './levels';
import { Links } from './links';
import { LogFiles } from './logFiles';
import { findDate, LogStates } from './logState';
import { LOG_TYPES, SEEN_IN } from './logTypes';
import { Marks } from './marks';
import { Mask } from './mask';
import { guardMinimap, minimapShowsLetters } from './minimap';
import { OptionsView } from './optionsView';
import { Painter } from './painter';
import { readSettings, Settings } from './settings';
import { sharedFile, Sharing } from './sharing';
import { StatusBar } from './statusBar';
import { Tailer } from './tailer';

const NAME = 'Simple Log Viewer';
/** How often to look whether the screen sharing button was pressed in another window. */
const LOOK_MS = 200;

export function activate(context: vscode.ExtensionContext): void {
  const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('simpleLogViewer');
  const load = (): Settings => readSettings(name => config().get(name));
  let settings = load();

  // The mask comes first, so that it hears of every change before anything else draws.
  const mask = new Mask(position => void vscode.window.showErrorMessage(
    `${NAME}: pattern ${position} in simpleLogViewer.hidePatterns took too long, so all text stays hidden while your patterns are in use. Change it to put this right.`));
  // VS Code's own process is the same for all its windows, and new after a restart.
  const local = vscode.env.remoteName === undefined;
  const sharing = new Sharing(context.globalState, local ? sharedFile(context.globalStorageUri.fsPath) : undefined, local ? process.env.VSCODE_PID : undefined);
  let buttonOn = sharing.on;
  const hidden = (): Hiding => hiding(settings, buttonOn);
  mask.use(hidden().now, settings.hidePatterns);
  void sharing.tidy().then(undefined, () => undefined);
  const logs = new LogFiles(settings);
  const tailer = new Tailer();
  const combined = new Combined(context.workspaceState, context.globalState, () => settings, document => tailer.of(document) !== undefined);
  mask.knows(combined);
  const typeAt = (document: vscode.TextDocument, line: number): LogType | undefined => combined.logAt(document, line)?.type;
  const index = new LevelIndex(logs, typeAt);
  const painter = new Painter(settings, logs, mask, position => void vscode.window.showWarningMessage(
    `${NAME}: pattern ${position} in simpleLogViewer.customHighlights took too long and is switched off.`));
  painter.knows(combined);
  const links = new Links(logs, mask);
  const states = new LogStates(logs, mask, painter, tailer,
    () => FORMAT_NAMES[config().get('dateFormat', 'iso')] ?? FORMAT_NAMES.iso, () => settings.secretsButtonInAllFiles, hidden);
  states.knows(combined);
  const status = new StatusBar(states, () => settings.statusBar, () => settings.secretsButton);
  const options = new OptionsView(states), files = new FilesView();
  const landing = new Landing(settings.colors), marks = new Marks(settings, logs, index, landing, (document, line) => {
    const log = combined.logAt(document, line);
    return log && `log:${log.key}`;
  });
  const counts = new CountsPane(logs, index, marks, states, context.globalState, context.workspaceState, () => settings, combined);
  const draw = new CombinedDraw(combined, mask, () => settings);
  const activityBar = new ActivityBar(context.globalState, context.workspaceState);
  states.update();

  let diffWarned = false;
  /** VS Code shows the removed lines of an inline diff where extensions can't cover them. Said once each time hiding is on. */
  function checkDiff(): void {
    if (!mask.on) { diffWarned = false; return; }
    if (diffWarned || !vscode.window.tabGroups.all.some(g => g.tabs.some(t => t.input instanceof vscode.TabInputTextDiff))) { return; }
    diffWarned = true;
    void vscode.window.showWarningMessage(`${NAME}: removed lines in a diff's inline view are not hidden, so they can still show secrets.`);
  }

  let minimapWarned = false, minimapWork: Promise<void> = Promise.resolve();
  function checkMinimap(): void {
    // Another window may have just switched hiding off and put the minimap back.
    look();
    if (!mask.on || minimapWarned || !minimapShowsLetters()) { return; }
    minimapWarned = true;
    void vscode.window.showWarningMessage(
      `${NAME}: this folder's or language's settings keep letters in the minimap, so hidden values may be readable there. Set editor.minimap.renderCharacters to false in them.`);
  }

  function applyHiding(): void {
    mask.use(hidden().now, settings.hidePatterns);
    states.update();
    checkDiff();
    minimapWarned = false;
    // One at a time, so that fast toggles can't save the wrong value as the user's own.
    minimapWork = minimapWork.then(() => guardMinimap(context.globalState, mask.on)).then(checkMinimap, () => {
      if (mask.on) { void vscode.window.showWarningMessage(`${NAME}: the minimap's letters couldn't be switched off, so hidden values may be readable there.`); }
    });
  }

  function reportProblems(): void {
    if (settings.problems.length) { void vscode.window.showWarningMessage(`${NAME} settings: ${settings.problems.join(' ')}`); }
  }

  function look(): void {
    if (sharing.on === buttonOn) { return; }
    buttonOn = !buttonOn;
    applyHiding();
  }

  async function toggleSharing(): Promise<void> {
    look();
    let on = !hidden().sharing;
    if (on && !any(hidden().share)) {
      void vscode.window.showInformationMessage(`${NAME}: ${nothingToShare(settings)}`);
      on = false;
    }
    if (on === buttonOn) { return; }
    buttonOn = on;
    const saved = sharing.set(on);
    applyHiding();
    try {
      await saved;
    } catch {
      void vscode.window.showWarningMessage(`${NAME}: this couldn't be saved, so hiding for screen sharing changed in this window only.`);
    }
  }

  async function chooseLogType(editor: vscode.TextEditor): Promise<void> {
    if (isCombined(editor.document)) {
      void vscode.window.showInformationMessage('Each log in a combined tab keeps its own kind.');
      return;
    }
    const current = logs.typeOf(editor.document);
    const types = (Object.keys(LOG_TYPES) as LogType[]).map(type => ({
      label: LOG_TYPES[type], description: type === current ? 'now' : '', detail: SEEN_IN[type], run: () => logs.choose(editor.document, type),
    }));
    const picked = await vscode.window.showQuickPick([
      { label: 'Detect automatically', description: '', run: () => logs.detectAgain(editor.document) }, ...types,
      { label: 'Not a log', description: current ? '' : 'now', run: () => logs.choose(editor.document, undefined) },
    ], { title: 'Choose Log Type', matchOnDetail: true });
    picked?.run();
    // Nothing on screen could clear a level's highlight in a file that isn't a log.
    if (picked && !logs.isLog(editor.document)) { marks.clear(editor.document); }
  }

  function showDates(standard: boolean): void {
    painter.standardDates = standard;
    painter.paintAll();
    states.update();
  }

  async function pickDateFormat({ document, visibleRanges }: vscode.TextEditor): Promise<void> {
    const example = findDate(document, visibleRanges[0]?.start.line ?? 0, document.lineCount - 1, 1, logs.dateReading(document));
    try {
      const standard = await chooseDateFormat(settings, painter.standardDates, example?.date);
      if (standard !== undefined) { showDates(standard); }
    } catch {
      void vscode.window.showWarningMessage(`${NAME}: your settings couldn't be saved, so the date format is not changed.`);
    }
  }

  const command = (id: string, run: () => unknown): vscode.Disposable => vscode.commands.registerCommand(`simpleLogViewer.${id}`, run);
  /** A command for the file in front. If that isn't a text file, or isn't a log when it has to be, it says so. */
  const inEditor = (id: string, run: (editor: vscode.TextEditor) => unknown, logOnly = true): vscode.Disposable => command(id, () => {
    const editor = frontEditor();
    if (!editor) { return vscode.window.showInformationMessage('Open a text file first.'); }
    if (logOnly && !logs.isLog(editor.document)) {
      return vscode.window.showInformationMessage('This file is not treated as a log. Run "Choose Log Type" to change that.');
    }
    return run(editor);
  });

  async function showCounts({ document }: vscode.TextEditor): Promise<void> {
    if (!settings.countsPane) { await saveSetting('countsPane', true); }
    await counts.open(document);
  }

  async function showOptions(): Promise<void> {
    await saveSetting('activityBar', true);
    await options.open();
  }

  async function nextError(editor: vscode.TextEditor, step: 1 | -1): Promise<void> {
    if (!await goToLevel(editor, index, landing, BAD, step)) { vscode.window.setStatusBarMessage(`No more errors ${step > 0 ? 'below' : 'above'}`, 3000); }
  }

  /** A button in the counts pane. It gives the keyboard back to the file. */
  const inPane = (id: string, run: (editor: vscode.TextEditor) => unknown): vscode.Disposable => command(id, async () => {
    const editor = frontEditor();
    if (!editor) { return; }
    await run(editor);
    await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
  });

  context.subscriptions.push(
    mask, logs, index, painter, tailer, links, states, status, options, files, marks, landing, counts, combined, draw,
    vscode.workspace.registerFileSystemProvider(SCHEME, combined, { isCaseSensitive: true, isReadonly: true }),
    ...combinedCommands(combined, logs, mask, marks, landing, tailer, () => settings),
    combined.onDidChange(() => {
      painter.paintAll();
      marks.again();
      links.refreshSoon();
      states.update();
    }),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('editor.minimap')) { checkMinimap(); }
      if (!e.affectsConfiguration('simpleLogViewer')) { return; }
      const before = settings;
      settings = load();
      logs.use(settings);
      painter.use(settings);
      if ((['alwaysHide', 'hideWhenSharing', 'hidePatterns'] as const).some(k => JSON.stringify(before[k]) !== JSON.stringify(settings[k]))) { applyHiding(); }
      states.update();
      marks.use(settings);
      landing.use(settings.colors);
      counts.updateSoon();
      draw.use();
      if (before.dateOrder !== settings.dateOrder) { void combined.reread(); }
      activityBar.onChange(e.affectsConfiguration('simpleLogViewer.activityBar'));
      reportProblems();
    }),
    vscode.window.onDidChangeActiveTextEditor(checkMinimap),
    vscode.window.tabGroups.onDidChangeTabs(checkDiff),
    inEditor('chooseLogType', chooseLogType, false),
    inEditor('toggleStandardDates', () => showDates(!painter.standardDates)),
    inEditor('chooseDateFormat', pickDateFormat),
    inEditor('openConvertedCopy', ({ document }) => (isCombined(document)
      ? openCombinedCopy(combined, document, mask, mask.everything(everyTick(settings), settings.hidePatterns), settings.timeZone === 'utc')
      : openConvertedCopy(document, logs.dateReading(document), settings))),
    inEditor('toggleTail', ({ document }) => tailer.toggle(document)),
    inEditor('nextError', editor => nextError(editor, 1)),
    inEditor('previousError', editor => nextError(editor, -1)),
    inEditor('showCounts', showCounts, false),
    command('showOptions', showOptions),
    inPane('nextEntry', editor => goToEntry(editor, index, landing, 1)),
    inPane('previousEntry', editor => goToEntry(editor, index, landing, -1)),
    ...LEVELS.flatMap(level => [
      inPane(`next.${level}`, editor => goToLevel(editor, index, landing, [level], 1, true)),
      inPane(`previous.${level}`, editor => goToLevel(editor, index, landing, [level], -1, true)),
      inPane(`mark.${level}`, ({ document }) => {
        landing.clear();
        marks.toggle(document, level);
      }),
    ]),
    command('toggleHideSecrets', toggleSharing),
    inEditor('toggleValueAtCursor', editor => {
      if (!mask.toggleAtCursor(vscode.window.activeTextEditor ?? editor)) { vscode.window.setStatusBarMessage('No hidden value at the cursor', 3000); }
    }, false),
    command('hideShownValues', () => mask.hideAll()),
  );
  const looking = setInterval(look, LOOK_MS);
  context.subscriptions.push({ dispose: () => clearInterval(looking) }, vscode.window.onDidChangeWindowState(look));
  // Files that were open before the extension started.
  painter.paintAll();
  if (mask.on || context.globalState.get('minimapBefore')) { applyHiding(); }
  reportProblems();
}

/** What either set of ticks hides. */
const everyTick = ({ alwaysHide: a, hideWhenSharing: b }: Settings): Ticks => ({
  secrets: a.secrets || b.secrets, emails: a.emails || b.emails, ipAddresses: a.ipAddresses || b.ipAddresses, patterns: a.patterns || b.patterns,
});
