import * as vscode from 'vscode';
import { ActivityBar } from './activityBar';
import { goToEntry, goToLevel, openConvertedCopy } from './commands';
import { CountsPane } from './countsPane';
import { chooseDateFormat, FORMAT_NAMES, saveSetting } from './dateMenu';
import { FilesView } from './filesView';
import { frontEditor } from './frontEditor';
import { Landing } from './landing';
import { LevelIndex } from './levelIndex';
import { BAD, LEVELS } from './levels';
import { Links } from './links';
import { LogFiles } from './logFiles';
import { findDate, LogStates } from './logState';
import { LOG_TYPES, LogType, SEEN_IN } from './logTypes';
import { Marks } from './marks';
import { Mask } from './mask';
import { guardMinimap, minimapShowsLetters } from './minimap';
import { OptionsView } from './optionsView';
import { Painter } from './painter';
import { readSettings, Settings } from './settings';
import { StatusBar } from './statusBar';
import { Tailer } from './tailer';

const NAME = 'Simple Log Viewer';

export function activate(context: vscode.ExtensionContext): void {
  const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('simpleLogViewer');
  const load = (): Settings => readSettings(name => config().get(name));
  let settings = load();

  // The mask comes first, so that it hears of every change before anything else draws.
  const mask = new Mask(position => void vscode.window.showErrorMessage(
    `${NAME}: pattern ${position} in simpleLogViewer.hidePatterns took too long, so all text stays hidden until you change it.`));
  mask.use(settings.hideSecrets, settings);
  const logs = new LogFiles(settings);
  const index = new LevelIndex(logs);
  const painter = new Painter(settings, logs, mask, position => void vscode.window.showWarningMessage(
    `${NAME}: pattern ${position} in simpleLogViewer.customHighlights took too long and is switched off.`));
  const tailer = new Tailer();
  const links = new Links(logs, mask);
  const states = new LogStates(logs, mask, painter, tailer,
    () => FORMAT_NAMES[config().get('dateFormat', 'iso')] ?? FORMAT_NAMES.iso, () => settings.secretsButtonInAllFiles);
  const status = new StatusBar(states, () => settings.statusBar);
  const options = new OptionsView(states), files = new FilesView();
  const marks = new Marks(settings, logs, index), landing = new Landing();
  const counts = new CountsPane(logs, index, marks, states, context.globalState, context.workspaceState, () => settings);
  const activityBar = new ActivityBar(context.globalState, context.workspaceState);
  states.update();

  let minimapWarned = false, minimapWork: Promise<void> = Promise.resolve();
  function checkMinimap(): void {
    if (!mask.on || minimapWarned || !minimapShowsLetters()) { return; }
    minimapWarned = true;
    void vscode.window.showWarningMessage(
      `${NAME}: this folder's or language's settings keep letters in the minimap, so hidden values may be readable there. Set editor.minimap.renderCharacters to false in them.`);
  }

  function setHiding(on: boolean): void {
    mask.use(on, settings);
    states.update();
    minimapWarned = false;
    // One at a time, so that fast toggles can't save the wrong value as the user's own.
    minimapWork = minimapWork.then(() => guardMinimap(context.globalState, mask.on)).then(checkMinimap, () => {
      if (mask.on) { void vscode.window.showWarningMessage(`${NAME}: the minimap's letters couldn't be switched off, so hidden values may be readable there.`); }
    });
  }

  function reportProblems(): void {
    if (settings.problems.length) { void vscode.window.showWarningMessage(`${NAME} settings: ${settings.problems.join(' ')}`); }
  }

  async function toggleHideSecrets(): Promise<void> {
    const on = !mask.on;
    setHiding(on);
    try {
      await config().update('hideSecrets', on, vscode.ConfigurationTarget.Global);
    } catch {
      void vscode.window.showWarningMessage(`${NAME}: your settings couldn't be saved, so secrets are ${on ? 'hidden' : 'shown'} in this window only.`);
    }
  }

  async function chooseLogType(editor: vscode.TextEditor): Promise<void> {
    const current = logs.typeOf(editor.document);
    const types = (Object.keys(LOG_TYPES) as LogType[]).map(type => ({
      label: LOG_TYPES[type], description: type === current ? 'now' : '', detail: SEEN_IN[type], run: () => logs.choose(editor.document, type),
    }));
    const picked = await vscode.window.showQuickPick([
      { label: 'Detect automatically', description: '', run: () => logs.detectAgain(editor.document) }, ...types,
      { label: 'Not a log', description: current ? '' : 'now', run: () => logs.choose(editor.document, undefined) },
    ], { title: 'Choose Log Type', matchOnDetail: true });
    picked?.run();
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
    mask, logs, index, painter, tailer, links, states, status, options, files, marks, landing, counts,
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('editor.minimap')) { checkMinimap(); }
      if (!e.affectsConfiguration('simpleLogViewer')) { return; }
      const before = settings;
      settings = load();
      logs.use(settings);
      painter.use(settings);
      const changed = (['hideEmails', 'hideIpAddresses', 'hidePatterns'] as const).some(k => JSON.stringify(before[k]) !== JSON.stringify(settings[k]));
      const switched = settings.hideSecrets !== before.hideSecrets && settings.hideSecrets !== mask.on;
      if (switched || changed) { setHiding(switched ? settings.hideSecrets : mask.on); }
      states.update();
      marks.use(settings);
      counts.updateSoon();
      activityBar.onChange(e.affectsConfiguration('simpleLogViewer.activityBar'));
      reportProblems();
    }),
    vscode.window.onDidChangeActiveTextEditor(checkMinimap),
    inEditor('chooseLogType', chooseLogType, false),
    inEditor('toggleStandardDates', () => showDates(!painter.standardDates)),
    inEditor('chooseDateFormat', pickDateFormat),
    inEditor('openConvertedCopy', ({ document }) => openConvertedCopy(document, logs.dateReading(document), settings)),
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
        marks.toggle(document, level);
        counts.updateSoon();
      }),
    ]),
    command('toggleHideSecrets', toggleHideSecrets),
    inEditor('toggleValueAtCursor', editor => {
      if (!mask.toggleAtCursor(vscode.window.activeTextEditor ?? editor)) { vscode.window.setStatusBarMessage('No hidden value at the cursor', 3000); }
    }, false),
    command('hideShownValues', () => mask.hideAll()),
  );
  // Files that were open before the extension started.
  painter.paintAll();
  if (mask.on || context.globalState.get('minimapBefore')) { setHiding(mask.on); }
  reportProblems();
}
