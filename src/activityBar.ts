// Turns on the icon in the Activity Bar when the user turns the log items in the status bar off.

import * as vscode from 'vscode';
import { shouldTick } from './iconTick';

// A new name, so that what was saved while the status bar was on by default isn't taken for a choice of the user's.
const HANDLED = 'statusBarWas';

export class ActivityBar {
  private work: Promise<void>;

  constructor(private readonly userState: vscode.Memento & { setKeysForSync(keys: readonly string[]): void }, private readonly workspaceState: vscode.Memento) {
    // Else a second computer would turn the icon on again after the user turned it off.
    userState.setKeysForSync([HANDLED]);
    this.work = this.check(undefined);
  }

  /** Call this when settings change. One at a time, so that the change made here isn't taken for the user's. */
  onChange(iconChanged: boolean): void { this.work = this.work.then(() => this.check(iconChanged)); }

  private async check(iconChanged: boolean | undefined): Promise<void> {
    const config = vscode.workspace.getConfiguration('simpleLogViewer');
    const statusBar = config.inspect('statusBar'), activityBar = config.inspect('activityBar');
    const { Global, Workspace } = vscode.ConfigurationTarget;
    // VS Code may drop a value that is picked and is the default, so an unset one counts as the default, off.
    const user = statusBar?.globalValue ?? 'off';
    await this.tick(Global, this.userState, user, { statusBar: user, activityBar: activityBar?.globalValue }, iconChanged);
    await this.tick(Workspace, this.workspaceState, statusBar?.workspaceValue ?? user,
      { statusBar: statusBar?.workspaceValue, activityBar: activityBar?.workspaceValue }, iconChanged);
  }

  private async tick(target: vscode.ConfigurationTarget, state: vscode.Memento, now: unknown, choices: { statusBar: unknown; activityBar: unknown }, iconChanged: boolean | undefined): Promise<void> {
    const handled = state.get(HANDLED);
    if (now === handled) { return; }
    await state.update(HANDLED, now);
    // Opening a folder must not change the settings file in it.
    if (iconChanged === undefined && target === vscode.ConfigurationTarget.Workspace) { return; }
    if (!shouldTick(choices, handled, iconChanged)) { return; }
    try {
      await vscode.workspace.getConfiguration('simpleLogViewer').update('activityBar', true, target);
    } catch {
      void vscode.window.showWarningMessage('Simple Log Viewer: your settings couldn\'t be saved, so the icon isn\'t in the Activity Bar. Turn on simpleLogViewer.activityBar to see it.');
    }
  }
}
