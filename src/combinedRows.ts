// The list of logs in the Log Counts pane, shown while a combined tab is in front.

import * as vscode from 'vscode';
import { columnZone, shortReason, Times } from './combine';
import { Combined, Log, View } from './combined';
import { logColor, Palette } from './palettes';
import { computerZone } from './zones';

export interface LogRow extends vscode.TreeItem {
  key: string;
  /** What marks.ts calls this log's highlight. */
  pick: `log:${string}`;
}

export const isLogRow = (item: vscode.TreeItem): item is LogRow => 'pick' in item;

export function logsNode(view: View, tail: boolean, utc: boolean): vscode.TreeItem {
  const node = new vscode.TreeItem('Logs', vscode.TreeItemCollapsibleState.Expanded);
  node.id = 'combinedLogs';
  node.description = columnZone(utc, computerZone());
  node.contextValue = tail ? 'combinedLogsTail' : 'combinedLogs';
  node.tooltip = `${view.logs.length} logs, with their times in ${node.description}.${tail ? ' Tail keeps it up to date.' : ' Click Refresh to read the files again.'}`;
  return node;
}

export function logRows(combined: Combined, document: vscode.TextDocument, picked: string | undefined, round: number, palette: Palette): LogRow[] {
  const view = combined.view(document);
  const logs = combined.logsOf(document);
  return logs.map(log => {
    // The text on screen may be one change behind what is known about the logs.
    const index = view?.logs.findIndex(l => l.key === log.key) ?? -1;
    const times = index >= 0 ? view!.build.times[index] : undefined;
    return row(log, times, picked === `log:${log.key}`, round, palette);
  });
}

function row(log: Log, times: Times | undefined, marked: boolean, round: number, palette: Palette): LogRow {
  const { short = '', words = '', warn = false, changeable = false } = times ?? {};
  const item = new vscode.TreeItem(log.name) as LogRow;
  item.id = `log ${round} ${log.key}`;
  item.key = log.key;
  item.pick = `log:${log.key}`;
  const paths = log.files.map(f => { const u = vscode.Uri.parse(f); return u.scheme === 'file' ? u.fsPath : u.toString(); }).join('\n');
  const count = `${log.lines.length.toLocaleString()} ${log.lines.length === 1 ? 'line' : 'lines'}`;
  if (log.leftOut) {
    item.description = `left out: ${shortReason(log.leftOut)}`;
    item.iconPath = new vscode.ThemeIcon('info');
    item.contextValue = 'combinedLogOut';
    item.tooltip = `${paths}\nLeft out: ${log.leftOut}.`;
  } else {
    item.description = log.hidden ? 'hidden' : marked ? `${short}, highlighted` : short;
    item.iconPath = new vscode.ThemeIcon(warn ? 'warning' : 'circle-filled', new vscode.ThemeColor(warn ? 'list.warningForeground' : logColor(log.colour, palette)));
    // Set Time Zone is only on rows where it would change something.
    item.contextValue = `combinedLog${log.hidden ? 'Hidden' : 'Shown'}${changeable ? 'Zone' : ''}`;
    item.checkboxState = log.hidden ? vscode.TreeItemCheckboxState.Unchecked : vscode.TreeItemCheckboxState.Checked;
    const skipped = log.skipped ? `\n${log.skipped} of its files left out, as they couldn't be read.` : '';
    item.tooltip = `${paths}\n${count}. Times: ${words}.${skipped}${log.hidden ? '\nHidden.' : marked ? '\nHighlighted. Click to clear.' : '\nClick to highlight its lines.'}`;
    if (!log.hidden) { item.command = { command: 'simpleLogViewer.highlightLog', title: 'Highlight in the File', arguments: [log.key] }; }
  }
  item.accessibilityInformation = { label: `${log.name}: ${item.description}` };
  return item;
}
