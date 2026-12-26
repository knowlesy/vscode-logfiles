// The minimap ignores hidden text, so while secrets are hidden it shows blocks instead of small letters.
// That is a VS Code setting: the user's own value is kept and put back afterwards.

import * as vscode from 'vscode';

const SECTION = 'editor.minimap', NAME = 'renderCharacters', SAVED = 'minimapBefore';

export async function guardMinimap(memory: vscode.Memento, on: boolean): Promise<void> {
  const config = vscode.workspace.getConfiguration(SECTION);
  const mine = config.inspect<boolean>(NAME)?.globalValue;
  const saved = memory.get<{ value: boolean | null }>(SAVED);
  if (on && mine !== false) {
    await memory.update(SAVED, { value: mine ?? null });
    await config.update(NAME, false, vscode.ConfigurationTarget.Global);
  } else if (!on && saved) {
    await memory.update(SAVED, undefined);
    await config.update(NAME, saved.value ?? undefined, vscode.ConfigurationTarget.Global);
  }
}

/** Whether a folder's or a language's own settings still put letters in a minimap on screen. */
export function minimapShowsLetters(): boolean {
  return vscode.window.visibleTextEditors.some(e => {
    const config = vscode.workspace.getConfiguration(SECTION, e.document);
    return config.get('enabled', true) && config.get(NAME, true);
  });
}
