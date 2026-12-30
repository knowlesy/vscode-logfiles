// Highlights the line that an arrow went to, until the user does something in the file.

import * as vscode from 'vscode';
import { Settings } from './settings';

const arrow = (color: string): vscode.Uri => vscode.Uri.parse(`data:image/svg+xml;base64,${Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="${color}" d="M3 3l10 5-10 5z"/></svg>`).toString('base64')}`);

/** The user's own colour, or the theme colour of this name. */
const color = (own: string | undefined, name: string): string | vscode.ThemeColor =>
  own?.startsWith('#') ? own : new vscode.ThemeColor(own ?? `simpleLogViewer.${name}`);

const lineType = (colors: Settings['colors']): vscode.TextEditorDecorationType => vscode.window.createTextEditorDecorationType({
  isWholeLine: true,
  backgroundColor: color(colors.arrivedLineBackground, 'arrivedLineBackground'),
  borderColor: color(colors.arrivedLineBorder, 'arrivedLineBorder'), borderStyle: 'solid', borderWidth: '2px 0',
  gutterIconSize: 'contain',
  dark: { gutterIconPath: arrow('#ffffff') }, light: { gutterIconPath: arrow('#1f1f1f') },
});

export class Landing implements vscode.Disposable {
  private type: vscode.TextEditorDecorationType;
  private at: { editor: vscode.TextEditor; line: number } | undefined;
  private readonly moved = new vscode.EventEmitter<vscode.TextEditor>();
  /** Fires for an editor whose highlighted line came or went. */
  readonly onDidMove = this.moved.event;
  /** Lines this went to, while VS Code still has to report the move. */
  private coming: number[] = [];
  private readonly listeners = [
    vscode.window.onDidChangeTextEditorSelection(e => this.onSelection(e)),
    // A file that reloads as it grows has no unsaved edits. Typing makes them. VS Code may say so in a second event, without changes.
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      if (document.isDirty && document === this.at?.editor.document) { this.clear(); }
    }),
    vscode.window.onDidChangeVisibleTextEditors(() => this.showAgain()),
  ];

  constructor(private colors: Settings['colors']) { this.type = lineType(colors); }

  /** Takes new colours. */
  use(colors: Settings['colors']): void {
    if (JSON.stringify(colors) === JSON.stringify(this.colors)) { return; }
    this.colors = colors;
    this.type.dispose();
    this.type = lineType(colors);
    this.draw();
  }

  /** Moves the cursor to a line and highlights it. */
  go(editor: vscode.TextEditor, line: number): void {
    const place = new vscode.Position(line, 0);
    this.clear();
    this.at = { editor, line };
    if (!editor.selection.isEmpty || !editor.selection.active.isEqual(place)) { this.coming.push(line); }
    editor.selection = new vscode.Selection(place, place);
    editor.revealRange(new vscode.Range(place, place), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    this.draw();
  }

  dispose(): void { [...this.listeners, this.type, this.moved].forEach(d => d.dispose()); }

  /** The highlighted line in an editor. */
  lineIn(editor: vscode.TextEditor): number | undefined { return this.at?.editor === editor ? this.at.line : undefined; }

  private draw(): void {
    if (!this.at) { return; }
    this.at.editor.setDecorations(this.type, [new vscode.Range(this.at.line, 0, this.at.line, 0)]);
    this.moved.fire(this.at.editor);
  }

  /** Takes the highlight off the line. */
  clear(): void {
    const { at } = this;
    if (!at) { return; }
    this.at = undefined;
    at.editor.setDecorations(this.type, []);
    this.moved.fire(at.editor);
  }

  private onSelection({ textEditor, selections, kind }: vscode.TextEditorSelectionChangeEvent): void {
    if (textEditor !== this.at?.editor) {
      // In a tab that comes back, the cursor is put in place after the editor appears.
      this.showAgain();
      return;
    }
    const { active, isEmpty } = selections[0];
    const atStart = selections.length === 1 && isEmpty && active.character === 0;
    if (atStart && kind !== vscode.TextEditorSelectionChangeKind.Mouse && kind !== vscode.TextEditorSelectionChangeKind.Keyboard) {
      const own = this.coming.indexOf(active.line);
      this.coming.splice(0, own + 1);
      if (own >= 0 || active.line === this.at.line) { return; }
    }
    this.clear();
  }

  /** VS Code drops the highlight when another tab comes in front. */
  private showAgain(): void {
    const { at } = this, editors = vscode.window.visibleTextEditors;
    if (!at || editors.includes(at.editor)) { return; }
    const editor = editors.find(e => e.document === at.editor.document && e.selection.active.line === at.line);
    if (!editor) { return; }
    this.coming = [];
    this.at = { editor, line: at.line };
    this.draw();
  }
}
