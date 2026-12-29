import * as vscode from 'vscode';
import { goToError, openConvertedCopy } from './commands';
import { chooseDateFormat, FORMAT_NAMES } from './dateMenu';
import { Links } from './links';
import { LogFiles } from './logFiles';
import { LOG_TYPES, LogType } from './logTypes';
import { Mask } from './mask';
import { guardMinimap, minimapShowsLetters } from './minimap';
import { Painter } from './painter';
import { readSettings, Settings } from './settings';
import { findDate, StatusBar } from './statusBar';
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
  const painter = new Painter(settings, logs, mask, position => void vscode.window.showWarningMessage(
    `${NAME}: pattern ${position} in simpleLogViewer.customHighlights took too long and is switched off.`));
  const tailer = new Tailer();
  const links = new Links(logs, mask);
  const status = new StatusBar(logs, mask, painter, tailer,
    () => FORMAT_NAMES[config().get('dateFormat', 'iso')] ?? FORMAT_NAMES.iso, () => settings.secretsButtonInAllFiles);

  let minimapWarned = false, minimapWork: Promise<void> = Promise.resolve();
  function checkMinimap(): void {
    if (!mask.on || minimapWarned || !minimapShowsLetters()) { return; }
    minimapWarned = true;
    void vscode.window.showWarningMessage(
      `${NAME}: this folder's or language's settings keep letters in the minimap, so hidden values may be readable there. Set editor.minimap.renderCharacters to false in them.`);
  }

  function setHiding(on: boolean): void {
    mask.use(on, settings);
    status.update();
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
      label: LOG_TYPES[type], description: type === current ? 'now' : '', run: () => logs.choose(editor.document, type),
    }));
    const picked = await vscode.window.showQuickPick([
      { label: 'Detect automatically', description: '', run: () => logs.detectAgain(editor.document) }, ...types,
      { label: 'Not a log', description: current ? '' : 'now', run: () => logs.choose(editor.document, undefined) },
    ], { title: 'Choose Log Type' });
    picked?.run();
  }

  function showDates(standard: boolean): void {
    painter.standardDates = standard;
    painter.paintAll();
    status.update();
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
    const editor = vscode.window.activeTextEditor;
    if (!editor) { return vscode.window.showInformationMessage('Open a text file first.'); }
    if (logOnly && !logs.isLog(editor.document)) {
      return vscode.window.showInformationMessage('This file is not treated as a log. Run "Choose Log Type" to change that.');
    }
    return run(editor);
  });

  context.subscriptions.push(
    mask, logs, painter, tailer, links, status,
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
      status.update();
      reportProblems();
    }),
    vscode.window.onDidChangeActiveTextEditor(checkMinimap),
    inEditor('chooseLogType', chooseLogType, false),
    inEditor('toggleStandardDates', () => showDates(!painter.standardDates)),
    inEditor('chooseDateFormat', pickDateFormat),
    inEditor('openConvertedCopy', ({ document }) => openConvertedCopy(document, logs.dateReading(document), settings)),
    inEditor('toggleTail', ({ document }) => tailer.toggle(document)),
    inEditor('nextError', editor => goToError(editor, 1)),
    inEditor('previousError', editor => goToError(editor, -1)),
    command('toggleHideSecrets', toggleHideSecrets),
    inEditor('toggleValueAtCursor', editor => {
      if (!mask.toggleAtCursor(editor)) { vscode.window.setStatusBarMessage('No hidden value at the cursor', 3000); }
    }, false),
    command('hideShownValues', () => mask.hideAll()),
  );
  if (mask.on || context.globalState.get('minimapBefore')) { setHiding(mask.on); }
  reportProblems();
}
