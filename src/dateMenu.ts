// The list that opens from the date item in the status bar.

import * as vscode from 'vscode';
import { checkFormat, formatDate, PRESETS } from './dateFormat';
import { LogDate } from './dates';
import { Settings } from './settings';

export const FORMAT_NAMES: Record<string, string> = {
  iso: 'ISO 8601', isoWithSpace: 'ISO with a space', dayMonthYear: 'Day Month Year', monthDayYear: 'Month Day, Year', custom: 'Custom format',
};

/** Used when the file has no date that can be read. */
const EXAMPLE: LogDate = { start: 0, end: 0, year: 2026, month: 3, day: 4, hour: 17, minute: 6, second: 7, fraction: '250', offset: 0 };

/** Lets the user pick a format, type one, or see dates as written. The choice is saved. Undefined if nothing was picked, else whether dates are in a format. */
export async function chooseDateFormat(settings: Settings, standardDates: boolean, date: LogDate = EXAMPLE): Promise<boolean | undefined> {
  const config = vscode.workspace.getConfiguration('simpleLogViewer');
  const current = standardDates ? config.get('dateFormat', 'iso') : undefined;
  const custom = config.get('customDateFormat', '');
  const show = (pattern: string): string => formatDate(date, pattern, settings.timeZone);
  const item = (id: string | undefined, label: string, example: string): vscode.QuickPickItem & { id?: string } =>
    ({ id, label, description: id === current ? `${example} (now)` : example });

  const picked = await vscode.window.showQuickPick([
    ...Object.keys(PRESETS).map(id => item(id, FORMAT_NAMES[id], show(PRESETS[id]))),
    item('custom', 'Type your own...', checkFormat(custom) ? '' : show(custom)),
    item(undefined, 'As written', 'dates are left as they are in the file'),
  ], { title: 'Choose Date Format', placeHolder: 'How dates look on screen. The file is not changed.' });
  if (!picked) { return undefined; }

  if (picked.id === 'custom') {
    const typed = await vscode.window.showInputBox({
      title: 'Type a Date Format', value: custom,
      prompt: 'YYYY, MM or MMM, DD, HH (24-hour) or hh and A (AM or PM), mm, ss, SSS, F (fraction as written), Z (time zone). Put other words in [square brackets].',
      // A space keeps VS Code from turning [text](command:...) into a link. A folder's settings may come from someone else.
      validateInput: text => checkFormat(text) ?? { message: `Looks like: ${show(text).replace(/\]\(/g, '] (')}`, severity: vscode.InputBoxValidationSeverity.Info },
    });
    if (typed === undefined) { return undefined; }
    await saveSetting('customDateFormat', typed);
  }
  if (picked.id) { await saveSetting('dateFormat', picked.id); }
  await saveSetting('standardDates', picked.id !== undefined);
  return picked.id !== undefined;
}

/** Saves for the user, or for the workspace when it has its own value, which would otherwise win. */
export async function saveSetting(name: string, value: unknown): Promise<void> {
  const config = vscode.workspace.getConfiguration('simpleLogViewer');
  if (config.get(name) === value) { return; }
  const own = config.inspect(name)?.workspaceValue !== undefined;
  await config.update(name, value, own ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global);
}
