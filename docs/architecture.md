# How it works

The extension draws over open editors with VS Code decorations. It never edits a document, writes to a file or uses the network.

```mermaid
flowchart LR
  events[VS Code events:<br>open, scroll, edit, settings] --> mask[mask.ts<br>covers secrets]
  events --> painter[painter.ts<br>colours and dates]
  events --> tailer[tailer.ts<br>tail mode]
  events --> links[links.ts<br>file links]
  events --> status[statusBar.ts]
  mask --> secrets[secrets.ts<br>secretNames.ts]
  mask --> window[scanWindow.ts<br>reveal.ts]
  painter --> text[highlight.ts, levels.ts<br>dates.ts, dateFormat.ts<br>ansi.ts, patterns.ts]
  painter -- what is hidden? --> mask
  links -- what is hidden? --> mask
  links --> paths[paths.ts]
  painter --> logs[logFiles.ts<br>logTypes.ts]
  links --> logs
  status --> logs
  tailer --> tail[tail.ts]
```

Files on the right of the arrows hold the logic. Except for `logFiles.ts`, they don't import `vscode`, so `node --test` can run them without a window. `extension.ts` connects everything and `settings.ts` checks every setting.

## Hiding secrets

- **Cover first.** Lines that haven't been read are covered whole. The mask reads the lines on screen with a wide margin, then covers only the secrets in them. Scrolling therefore meets lines that are already read or still covered.
- **The end of the file** always has a cover that stretches over text added there, so a followed file can't show a new secret before it is read.
- **No delay.** The mask runs inside the event. Everything else waits a few hundredths of a second and asks the mask what is hidden, so dates, links and hovers never repeat a hidden value.
- **Two locks on the text.** Hidden text is both transparent and at zero opacity, so another decoration that changes one of them doesn't show it.
- **Unknown means hidden.** A pattern that runs out of time, a line that is too long, or a changed document that hasn't been read again all count as hidden.
- **Whole documents, line by line.** `SecretFinder` keeps the result for each line's text. Private keys and indented blocks need the lines around them, so the mask passes 400 more on each side.

## Dates

`dates.ts` turns text into a `LogDate`, with a `doubt` when it could mean two things. `dateFormat.ts` turns a `LogDate` into text, and `dateMenu.ts` is the list of formats that opens from the status bar. On screen, the written date is squeezed to no width and the new one is drawn before it.

## The user's patterns

A regular expression can run for minutes on the wrong text. `patterns.ts` runs each one in a Node `vm` context with a time limit, which can stop it part way.

## File links

VS Code asks for links once per document, not per screen. To cover only the lines on screen, `links.ts` registers its provider again after a scroll. That is the only way to make VS Code ask again.
