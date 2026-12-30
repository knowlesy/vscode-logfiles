// Shows a view in the side bar on the right, and leaves the bar as it was afterwards.

import * as vscode from 'vscode';

/** More panes than this in the side bar are not searched. */
const MAX_PANES = 8;
/** Long enough for VS Code to say that a view came on screen. */
const SETTLE_MS = 15;
const OWNED = 'countsOpenedBar';
/** Before 1.106, VS Code puts the view in the Explorer instead. Then the bar on the right is not ours to open or close. */
const [major, minor] = vscode.version.split('.').map(Number);
const HAS_PLACE = major > 1 || minor >= 106;

const run = (command: string): Thenable<unknown> => vscode.commands.executeCommand(command);
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, SETTLE_MS));

/**
 * VS Code doesn't tell extensions what is in the side bar. But its "next view" command does nothing while the bar is
 * closed, and otherwise reaches this view after some steps. The same number of steps back leads to what was there.
 */
export class SideBar {
  /** Steps from what was in the bar to this view. Zero means that the bar was closed. */
  private steps = 0;

  constructor(private readonly view: vscode.TreeView<vscode.TreeItem>, private readonly state: vscode.Memento) {}

  /** Whether the bar was left open for this view when VS Code last closed. */
  get wasOpened(): boolean { return this.state.get(OWNED, false); }

  async open(first: vscode.TreeItem): Promise<void> {
    if (this.view.visible || !HAS_PLACE) { return; }
    this.steps = 0;
    if (!this.wasOpened) {
      for (let step = 1; step <= MAX_PANES && !this.steps; step++) {
        await run('workbench.action.nextAuxiliaryBarView');
        await settle();
        if (this.view.visible) { this.steps = step; }
      }
    }
    // A step takes the keyboard. Opening the view like this doesn't.
    if (this.steps) { await run('workbench.action.focusActiveEditorGroup'); } else { await this.view.reveal(first, { select: false, focus: false }); }
    await this.state.update(OWNED, !this.steps);
  }

  /** Puts back what was in the bar, or closes it. If the user has moved on to another pane, that stays. */
  async close(): Promise<void> {
    if (!HAS_PLACE) { return; }
    if (this.view.visible || this.wasOpened) {
      if (!this.steps) { await run('workbench.action.closeAuxiliaryBar'); }
      for (let step = 0; step < this.steps; step++) { await run('workbench.action.previousAuxiliaryBarView'); }
      if (this.steps) { await run('workbench.action.focusActiveEditorGroup'); }
    }
    await this.forget();
  }

  /** The user closed the bar, or chose another pane. */
  async forget(): Promise<void> {
    this.steps = 0;
    if (this.wasOpened) { await this.state.update(OWNED, false); }
  }
}
