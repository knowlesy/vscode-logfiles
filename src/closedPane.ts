// Remembers that the user closed the counts pane, in the way they chose.

/** The default comes first. */
export const CLOSE_CHOICES = ['reopen', 'perFile', 'stayClosed'] as const;
export type CloseChoice = (typeof CLOSE_CHOICES)[number];
/** The part of VS Code's storage that is used here. */
export interface Store { get<T>(key: string, fallback: T): T; update(key: string, value: unknown): PromiseLike<void> }

const ALL = 'countsClosed', FILES = 'countsClosedFiles';
/** The files closed longest ago are forgotten first. */
export const MAX_FILES = 100;

export class ClosedPane {
  /** The file it was closed on. It stays closed for as long as the user stays there, whatever they chose. */
  private here: string | undefined;

  constructor(private readonly store: Store, private readonly choice: () => CloseChoice) {}

  /** Says which file is in front, by its address. */
  inFront(file: string | undefined): void { if (file !== this.here) { this.here = undefined; } }

  isClosed(file: string): boolean {
    const choice = this.choice();
    return file === this.here || (choice === 'perFile' ? this.files.includes(file) : choice === 'stayClosed' && this.store.get(ALL, false));
  }

  async close(file: string): Promise<void> {
    this.here = file;
    const choice = this.choice();
    if (choice === 'stayClosed') { await this.store.update(ALL, true); }
    // A file that was never saved has no address of its own to remember.
    if (choice === 'perFile' && !file.startsWith('untitled:')) {
      await this.store.update(FILES, [file, ...this.files.filter(f => f !== file)].slice(0, MAX_FILES));
    }
  }

  async open(file: string): Promise<void> {
    this.here = undefined;
    if (this.store.get(ALL, false)) { await this.store.update(ALL, false); }
    if (this.files.includes(file)) { await this.store.update(FILES, this.files.filter(f => f !== file)); }
  }

  private get files(): string[] { return this.store.get<string[]>(FILES, []); }
}
