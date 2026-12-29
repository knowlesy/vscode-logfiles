# How it works

The extension draws over open editors with VS Code decorations. It never edits a document, writes to a file or uses the network.

```mermaid
flowchart LR
  events[VS Code events:<br>open, scroll, edit, settings] --> mask[mask.ts<br>covers secrets]
  events --> painter[painter.ts<br>colours and dates]
  events --> tailer[tailer.ts<br>tail mode]
  events --> links[links.ts<br>file links]
  events --> states[logState.ts] --> status[statusBar.ts<br>optionsView.ts]
  events --> index[levelIndex.ts<br>level of every line]
  index --> counts[countsPane.ts, sideBar.ts<br>Log Counts]
  index --> marks[marks.ts<br>scroll bar]
  index --> lines[lineLevels.ts, levels.ts]
  mask --> secrets[secrets.ts<br>secretNames.ts]
  mask --> window[scanWindow.ts<br>reveal.ts]
  painter --> text[highlight.ts, palettes.ts<br>dates.ts, dateFormat.ts<br>ansi.ts, patterns.ts]
  painter -- what is hidden? --> mask
  links -- what is hidden? --> mask
  links --> paths[paths.ts]
  painter --> logs[logFiles.ts<br>logTypes.ts]
  links --> logs
  states --> logs
  index --> logs
  tailer --> tail[tail.ts]
```

The logic is in files that don't import `vscode`, such as `levels.ts`, `lineLevels.ts`, `logTypes.ts` and `dates.ts`, so `node --test` can run it without a window. `extension.ts` connects everything and `settings.ts` checks every setting.

## Hiding secrets

- **Cover first.** Lines that haven't been read are covered whole. The mask reads the lines on screen with a wide margin, then covers only the secrets in them. Scrolling therefore meets lines that are already read or still covered.
- **The end of the file** always has a cover that stretches over text added there, so a followed file can't show a new secret before it is read.
- **No delay.** The mask runs inside the event. Everything else waits a few hundredths of a second and asks the mask what is hidden, so dates, links and hovers never repeat a hidden value.
- **Two locks on the text.** Hidden text is both transparent and at zero opacity, so another decoration that changes one of them doesn't show it.
- **Unknown means hidden.** A pattern that runs out of time, a line that is too long, or a changed document that hasn't been read again all count as hidden.
- **Whole documents, line by line.** `SecretFinder` keeps the result for each line's text. Private keys and indented blocks need the lines around them, so the mask passes 400 more on each side.

## Levels

`levelIndex.ts` reads every line of a log once, a few milliseconds at a time, and keeps one byte for each line in `lineLevels.ts`. When a file grows, only its new lines are read. The counts, the arrows and the marks all use it. A long file gets at most 2,000 marks for each level, which is more than a scroll bar has room for.

The colours of the palettes are theme colours in `package.json`, so they suit the theme. `palettes.test.ts` works out their contrast, and how different they look to people who are colour blind.

## The side bar on the right

VS Code doesn't tell extensions what is open there. But its "next view" command does nothing while the side bar is closed. So `sideBar.ts` steps until **Log Counts** is on screen, and takes the same number of steps back when the log is no longer in front. If the side bar was closed, it closes it again.

## Log types

`logTypes.ts` counts how many of the first 60 lines fit each kind of log. Types that fit almost anything with a date need more than twice as many lines to win. A few files are known by their title, such as `#Fields:` or a PowerShell transcript, because the rest can be anything. `levels.ts` looks for a level only in places where a log writes one, so ordinary text isn't counted.

## Dates

`dates.ts` turns text into a `LogDate`, with a `doubt` when it could mean two things. `dateFormat.ts` turns a `LogDate` into text, and `dateMenu.ts` is the list of formats that opens from the status bar. On screen, the written date is squeezed to no width and the new one is drawn before it.

## The user's patterns

A regular expression can run for minutes on the wrong text. `patterns.ts` runs each one in a Node `vm` context with a time limit, which can stop it part way.

## File links

VS Code asks for links once per document, not per screen. To cover only the lines on screen, `links.ts` registers its provider again after a scroll. That is the only way to make VS Code ask again.
