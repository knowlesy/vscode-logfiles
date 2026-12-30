// Decides when a followed file scrolls to its end. It pauses when the user scrolls up and goes on at the bottom.

export class Tail {
  private top = 0;
  private lines = 0;
  paused = false;

  /** The view moved. `top` and `bottom` are the first and last lines on screen, `lines` the number in the file. */
  onScroll(top: number, bottom: number, lines: number): void {
    if (bottom >= lines - 1) {
      this.paused = false;
    } else if (top < this.top && lines >= this.lines) {
      this.paused = true;
    }
    this.top = top;
    this.lines = lines;
  }

  /** The file changed. Says whether to scroll to the end. A shorter file was cut or replaced, so it starts again. */
  onChange(lines: number): boolean {
    if (lines < this.lines) {
      this.paused = false;
      this.top = 0;
    }
    this.lines = lines;
    return !this.paused;
  }
}
