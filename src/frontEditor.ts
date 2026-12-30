import * as vscode from 'vscode';

/** The editor of the tab in front. VS Code's active editor can also be a box inside a panel, such as Output. */
export function frontEditor(): vscode.TextEditor | undefined {
  const active = vscode.window.activeTextEditor;
  if (!active || active.viewColumn !== undefined) { return active; }
  const { activeTab, viewColumn } = vscode.window.tabGroups.activeTabGroup;
  const input = activeTab?.input;
  if (!(input instanceof vscode.TabInputText)) { return undefined; }
  const uri = input.uri.toString();
  // Editors past the third column have no column number either.
  return active.document.uri.toString() === uri ? active
    : vscode.window.visibleTextEditors.find(e => e.document.uri.toString() === uri && e.viewColumn === viewColumn);
}
