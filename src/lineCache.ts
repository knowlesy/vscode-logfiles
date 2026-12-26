// Remembers a result for each line of text, up to a total size.

const MAX_CHARS = 20_000_000;

export class LineCache<T> {
  private readonly results = new Map<string, T>();
  private chars = 0;

  constructor(private readonly maxChars = MAX_CHARS) {}

  get(line: string): T | undefined { return this.results.get(line); }

  /** When full, it forgets everything and starts again. */
  set(line: string, result: T): void {
    this.chars += line.length + 100;
    if (this.chars > this.maxChars) {
      this.results.clear();
      this.chars = line.length + 100;
    }
    this.results.set(line, result);
  }
}
