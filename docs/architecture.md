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
  index --> counts[countsPane.ts, sideBar.ts<br>closedPane.ts<br>Log Counts]
  index --> marks[marks.ts, highlighted.ts<br>scroll bar, level lines]
  index --> lines[lineLevels.ts, levels.ts]
  index --> landing[landing.ts<br>line after an arrow]
  events --> icon[activityBar.ts, iconTick.ts<br>filesView.ts]
  events --> combined[combined.ts, combinedCommands.ts<br>combinedDraw.ts, combinedRows.ts<br>combined tabs]
  combined --> order[entries.ts, combine.ts<br>zones.ts, logNames.ts<br>sources.ts, combinedAddress.ts]
  mask --> perlog[combinedSecrets.ts]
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
- **Whole documents, line by line.** `SecretFinder` keeps the result for each line's text. Private keys, quoted values and XML elements need the lines around them, so the mask passes 400 more on each side. An indented list or block can start any distance up, so `blockBefore` looks back for it, reading only the lines that are indented less than the ones below them.
- **Terminal codes and zero-width characters** are taken out before a line is read. The words inside a code, such as a link's address, are read on their own.

## What is hidden, and the button

`hiding.ts` adds the ticks of **When you share your screen** to those of **Hide all the time** while the button is on, words what the button says, and decides whether it is in the status bar. That depends on `secretsButton` and not on `statusBar`, and the warning about a file that isn't covered shows either way.

`sharing.ts` keeps whether the button is on. VS Code has no event for this, so each window looks five times a second. It saves the process ID of VS Code with it, which every window of one run shares and a restart changes. It is kept in the extension's memory, which remote windows share, and in a file in the default profile's storage, which other profiles can reach. In a remote window the process ID can't be known, so it stays on until it is switched off.

## Levels

`levelIndex.ts` reads every line of a log once, a few milliseconds at a time, and keeps one byte for each line in `lineLevels.ts`. When a file grows, only its new lines are read. The counts, the arrows and the marks all use it. A long file gets at most 2,000 marks for each level, which is more than a scroll bar has room for.

A click on a row in **Log Counts** highlights the lines of that level in the file. Only the lines near the screen are drawn, so a large file costs no more than a small one, and the scroll bar is left alone. `marks.ts` keeps one choice for the whole window, and `highlighted.ts` says when it goes, so only one thing is highlighted: a click on a level clears the landed line, and an arrow that lands on another level, or in another file, clears the level. VS Code has no event for a second click on a selected row, so the rows get new IDs when the choice is cleared.

The colours of the palettes are theme colours in `package.json`, so they suit the theme. `palettes.test.ts` works out their contrast, and how different they look to people who are colour blind.

## The side bar on the right

VS Code doesn't tell extensions what is open there. But its "next view" command does nothing while the side bar is closed. So `sideBar.ts` steps until **Log Counts** is on screen, and takes the same number of steps back when the log is no longer in front. If the side bar was closed, it closes it again.

`closedPane.ts` remembers that the user closed it. VS Code only says that the view is no longer visible, and not why. So entering Zen Mode looks the same as closing it.

## The icon in the Activity Bar

Switching the status bar from on to off turns the icon on. `iconTick.ts` decides when, and `activityBar.ts` remembers that it was done, so an icon that the user turned off stays off. It writes to the settings where the status bar was turned off. When VS Code starts, it never writes to a folder's settings.

`filesView.ts` lists files itself, because VS Code's Explorer can't be shown in another pane. It reads one folder at a time, when it is opened.

## Log types

`logTypes.ts` counts how many of the first 60 lines fit each kind of log. Types that fit almost anything with a date need more than twice as many lines to win. A few files are known by their title, such as `#Fields:` or a PowerShell transcript, because the rest can be anything. `levels.ts` looks for a level only in places where a log writes one, so ordinary text isn't counted.

## Dates

`dates.ts` turns text into a `LogDate`, with a `doubt` when it could mean two things. `dateFormat.ts` turns a `LogDate` into text, and `dateMenu.ts` is the list of formats that opens from the status bar. On screen, the written date is squeezed to no width and the new one is drawn before it.

## The user's patterns

A regular expression can run for minutes on the wrong text. `patterns.ts` runs each one in a Node `vm` context with a time limit, which can stop it part way.

## File links

VS Code asks for links once per document, not per screen. To cover only the lines on screen, `links.ts` registers its provider again after a scroll. That is the only way to make VS Code ask again.

## Combined logs

A combined tab is a read-only file of our own (`FileSystemProvider`), not a text document provider, so that VS Code changes only what differs when it is built again. Its text is the logs' own lines, merged. The name and time are drawn before the first column, and a line's own time at the start is squeezed to no width.

- **Entries** (`entries.ts`): a log's time counts only where its dated lines usually write it (the commonest way, and others with a fair share), or under its JSON or logfmt key. Everything else belongs to the entry above. A few more ways of writing a date are read here than in `dates.ts`, which ordinary logs use.
- **Order** (`combine.ts`): the files are merged by time and no file is reordered. Up to five stamps far ahead of those after them are placed by the entry before. A chosen zone applies only where the log doesn't settle it.
- **Secrets** (`combinedSecrets.ts`): each log is read on its own lines and the result is carried to where those lines stand, so another log's line can't end a block or close a quote early. A block owns a set of lines, not a range. Before the text changes, the mask covers from a line before the first that will differ, and keeps that cover until the newest text is there.
- **A copy that stays open** is checked against its own reading, column by column and one kind of hiding at a time: what a log hides and the copy would not is `***`.
- **A tab's text and what is known about it** can differ for a moment. `combined.ts` only answers for the text that the editor has; if neither the newest nor the one before matches, everything is covered.
- **Tail** looks at the files once a second, which also works outside the open folder.
- **After a reload** the tab is built from what was remembered for the ID in its address, and from nothing else. Only ordinary files are read.
- **The list's rows** are redrawn one at a time, as VS Code loses a tick made while it reads the whole list again.

