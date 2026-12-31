// Turns a file's bytes into lines, the way VS Code does, or says why it can't.

/** Text from UTF-8 or UTF-16, with or without a byte order mark. Undefined if it isn't text. */
export function decode(bytes: Uint8Array): string | undefined {
  let encoding = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) { encoding = 'utf-16le'; }
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) { encoding = 'utf-16be'; }
  else {
    // UTF-16 without a mark has a NUL in every other place.
    const head = bytes.subarray(0, 400);
    const nuls = [0, 1].map(side => head.filter((b, i) => i % 2 === side && b === 0).length);
    if (nuls[1] > head.length / 5 && nuls[0] === 0) { encoding = 'utf-16le'; }
    else if (nuls[0] > head.length / 5 && nuls[1] === 0) { encoding = 'utf-16be'; }
  }
  const text = new TextDecoder(encoding).decode(bytes);
  return text.includes('\0') ? undefined : text;
}

/** A lone carriage return ends a line in VS Code too. One line break at the very end adds no line. */
export function splitLines(text: string): string[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') { lines.pop(); }
  return lines;
}
