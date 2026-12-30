# Simple Log Viewer

Colours log files, shows their dates in one format, follows them as they grow, and hides secrets while you share your screen.

![A log file with coloured levels, dates in ISO format and an error with its stack trace](images/screenshots/log.png)

It never changes your files. It only changes how they look in the editor.

## Features

- **Knows 40 kinds of log,** such as syslog, JSON lines, web servers, Kubernetes, Helm, Terraform, Octopus Deploy, PowerShell and VS Code, and any log with ISO dates.
- **Log Counts:** see how many errors, warnings and other levels a log has, and jump from one to the next.
- **Marks in the scroll bar** show where the errors are in the whole file.
- **Highlight a level:** click it in **Log Counts** and every line of that level is highlighted in the file.
- **Colours** levels, dates, exceptions, stack traces, numbers, quoted text, GUIDs, links and IP addresses, plus your own patterns. There are ready-made colours for colour blindness.
- **One date format:** dates are shown as ISO 8601, or the format you choose. Point at a date to see how it is written.
- **Tail mode** keeps the end of a growing file in view.
- **Terminal colours:** colour codes are shown as colours, and the codes are hidden.
- **Links:** `src/orders.js:4:11` opens that file at that line.
- **Hide things while you share your screen:** one tick covers passwords, tokens, keys and email addresses, in logs, code, settings or any other text file. Click one to show it. You can also have things hidden all the time.

## Use it

Open a log file. **Log Counts** opens on the right, with **Log Options** below it: hide for sharing, tail mode, the kind of log, the date format and the time covered by the selected lines. The status bar gets one item, the secrets button (an eye). The other log items are added only if you ask for them.

Files named like a log (`.log`, `.log.1`, `.out`, `.err`, `syslog`) are treated as logs. So are plain text files whose first lines clearly are one. For anything else, run **Choose Log Type**.

| To | Do this |
| --- | --- |
| Choose the kind of log, or say it isn't one | **Choose Log Type**, or click **Log type** in **Log Options**. You can type a product, such as Ansible. |
| Change how dates look | Click **Date format** in **Log Options**, or run **Choose Date Format**. Pick one or type your own. |
| Switch between standard dates and dates as written | **Toggle Standard Dates** |
| Get a copy with the dates really changed | **Open Copy with Standard Dates** opens a new unsaved tab, named such as `app (standard dates).log`. Saving it puts it beside the original |
| Follow a growing file | **Toggle Tail Mode**. Scroll up to pause, and to the bottom to go on. |
| See how much time some lines cover | Select them. **Log Options** shows it. |
| Go to an error or fatal line | The arrows at the top right of the log, or **Next Error** (Ctrl+', or Cmd+' on a Mac) and **Previous Error** (add Shift). The line you land on is highlighted until you click, move or type, or click a level in **Log Counts**. |
| See how many lines each level has | **Show Log Counts** |
| Highlight all lines of a level | Click its row in **Log Counts**. Click it again to clear. Only one thing is highlighted at a time. |
| Have the log options in a pane | **Show Log Options** |
| Open a file named in the log | Ctrl+click it, or Cmd+click on a Mac |
| Hide secrets and emails before you share your screen | Click the eye in the status bar, tick **Hide for sharing** in **Log Options**, or run **Toggle Hide While Sharing** |
| Show or hide one value | Click it, or run **Show or Hide Value at Cursor** |
| Hide everything you have shown | **Hide All Shown Values Again** |

All commands are in the Command Palette under **Simple Log Viewer**.

## Log Counts

This pane opens on the right when a log is in front, and goes away when it isn't:

![The Log Counts pane beside a log, with a count for each level and arrows on the Error row](images/screenshots/counts.png)

- Click a row to highlight every line of that level in the file. Click it again to clear it, or click another row to switch. The scroll bar and the minimap stay as they are.
- The arrows on a row go to the next and previous line of that level.
- Only one thing is highlighted at a time, in one file. Clicking a level clears the line an arrow landed on. An arrow that lands on a line of another level clears the level's highlight. Stepping through the highlighted level keeps it.
- The arrows at the top go through the log one entry at a time, whatever its level. They skip stack traces.
- **Show Log Counts** opens the pane, also in a file that isn't a log.
- If another pane was open there, such as chat, it comes back when you leave the log.

`simpleLogViewer.afterClosing` says what happens after you close the pane:

| Choice | Effect |
| --- | --- |
| `reopen` | It comes back the next time you go to a log, including the one you closed it on |
| `perFile` | It stays closed for that file, and opens for others. The last 100 files are remembered. |
| `stayClosed` | It stays closed until you run **Show Log Counts** |

To never open it, turn off `simpleLogViewer.countsPane`.

## Log Options

The options are below the counts:

![Log Counts with the Error lines highlighted and Log Options below the counts](images/screenshots/counts-options.png)

To have the counts alone, turn off `simpleLogViewer.optionsInCountsPane`.

**Log Counts** only opens by itself for logs. In another file, click the eye in the status bar, or run **Toggle Hide While Sharing** from the Command Palette.

You can also have the options in a pane of their own with your files. Turn on `simpleLogViewer.activityBar` for an icon in the Activity Bar, or run **Show Log Options**:

![The Simple Log Viewer pane with files above Log Options](images/screenshots/options.png)

- The files are those of the open folders, without what `files.exclude` hides. Click one to open it. To rename, move or delete files, use the Explorer.
- The secrets button is at the bottom of the window from the start. Turn `simpleLogViewer.statusBar` to `on` for the other log items there. Switching it from `on` back to `off` turns the Activity Bar icon on. Turn off `simpleLogViewer.activityBar` if you don't want it. It stays off.

## Colours

Each level has one colour, in the text, in **Log Counts** and in the scroll bar. `simpleLogViewer.palette` has four sets:

| Palette | For |
| --- | --- |
| `standard` | Green, blue, yellow and red |
| `redGreen` | People who find red and green hard to tell apart (protanopia and deuteranopia) |
| `blueYellow` | People who find blue and yellow hard to tell apart (tritanopia) |
| `brightness` | Shades of grey. Each level also has its own look, such as bold, underlined or a solid block. |

Your own colours in `simpleLogViewer.colors` always win. `redGreen` and `blueYellow` use [Paul Tol's colours](https://sronpersonalpages.nl/~pault/), some of them darker for high contrast themes. The palettes were checked by calculation, not by people who are colour blind.

## Dates

A date is only changed when it can be read for certain. These are shown as written, and pointing at one says why:

- **`03/04/2026`** could be April or March. Other dates in the same file, such as `25/04/2026`, usually settle it. If none do, set `simpleLogViewer.dateOrder`.
- **`Mar 4 17:06:07`** has no year, which is normal in syslog and Kubernetes logs. Turn on `simpleLogViewer.guessYear` to work it out from when the file was last changed.
- **`17:06:07 CST 2026`** names a time zone that could mean several.

Dates without a time, times without seconds, and years with two digits are left alone. A date that doesn't say its time zone is never shifted to another one.

## Hide while you share your screen

There are two sets of tick boxes in the settings:

| | **Hide all the time** | **When you share your screen** |
| --- | --- | --- |
| When | From the moment a file opens | Only after you switch it on |
| Secrets | off | on |
| Email addresses | off | on |
| IP addresses | off | off |
| Your own patterns | off | on |

Both work in every text file, not only logs. Switch the second set on and off with **Hide for sharing** in **Log Options**, with **Toggle Hide While Sharing** in the Command Palette, or with the secrets button in the status bar. Switching it off never shows anything that is hidden all the time.

The button in the status bar says what is hidden now (these pictures also have `simpleLogViewer.statusBar` on):

![A settings file with its secrets readable, and the Secrets shown button in the status bar](images/screenshots/secrets-shown.png)

![The same file with its secrets covered, beside a log that is covered too](images/screenshots/secrets.png)

While it is on, it covers every window, also one you open or reload afterwards. After you quit VS Code and start it again, it is off. On a Mac, closing the last window doesn't quit VS Code. In a remote window, such as SSH or WSL, VS Code can't tell the extension about a restart, so it can stay on until you switch it off. If you switched it on in a remote window, it can stay on in local windows too.

To remove the button, untick `simpleLogViewer.secretsButton`. Then nothing at the bottom of the window says that hiding is on, so look at **Log Options**, or at the file. To see the button only in logs, turn off `simpleLogViewer.secretsButtonInAllFiles`. While something is hidden it shows everywhere. Both settings come from your user settings, so a folder can't change them.

It covers the values of names such as `password`, `token` and `api_key` (also in a table row such as `| password | x |`, and in a list or block of any length under the name), private keys, connection strings, credentials in links, `Authorization` and `Cookie` headers, JSON Web Tokens, the key formats of common services, and long random-looking text. When it can't be sure, it hides. So hashes and trace IDs are often covered too.

Click a hidden value to show it. In a list or block under one name, that shows the whole list. A value you clicked is covered again when you click it again, edit it, or leave its tab.

**It is a screen cover, not protection.** Please know its limits:

- **It can miss a secret.** It can't know a password that nothing marks as one, such as one in a sentence, in another language, in a picture, or in a short option such as `-p`. An unquoted value with spaces may be covered only in part. A quoted value or an XML element is followed over later lines only if it starts its line and ends within 400 lines. In a table, only the cell next to the name is covered, not the column under a heading. Names of people and card numbers aren't covered.
- **New text can show for a moment.** VS Code draws a file first and asks extensions second, so a secret can be on screen for a moment when you open a file, switch to it, type or paste it. In tests on one Mac that was up to 0.1 seconds for small files and 0.3 seconds for a 9 MB one. When VS Code starts it takes longer. Open your files first, then share your screen. Text you scroll to, and lines added to the end of a file, are covered before they are drawn.
- **Only text editors are covered.** These can still show a secret: the removed lines in a diff's inline view (you get one warning when a diff is open while things are hidden), hovers such as the one over a variable in code, breadcrumbs, the tab and window title of an unsaved file (VS Code names it after its first line), search results, the Find box, peek windows, the outline, suggestions while typing, the terminal, previews, notebook output, file names and other extensions.
- **The text is still there.** Copying, saving and screen readers get the real text. The size of the cover shows how long a value is.
- **Files over 50 MB can't be covered.** VS Code keeps them from extensions. While one is on screen, the status bar warns that things are **NOT hidden in a file on screen**, also when the secrets button and the other status bar items are off.

While anything is hidden, VS Code's own setting `editor.minimap.renderCharacters` is switched off, because small letters in the minimap could be read. Your value is put back afterwards.

## Settings

### Where the log items show

| Setting | Default | Effect |
| --- | --- | --- |
| `simpleLogViewer.statusBar` | `off` | Shows the log items in the status bar |
| `simpleLogViewer.secretsButton` | `true` | Shows the secrets button in the status bar |
| `simpleLogViewer.activityBar` | `false` | Shows an icon in the Activity Bar for your files and **Log Options** |
| `simpleLogViewer.countsPane` | `true` | Shows **Log Counts** beside a log |
| `simpleLogViewer.afterClosing` | `reopen` | What happens after you close **Log Counts** |
| `simpleLogViewer.optionsInCountsPane` | `true` | Shows the log options in **Log Counts** too |

### Logs and colours

| Setting | Default | Effect |
| --- | --- | --- |
| `simpleLogViewer.filePatterns` | `*.log` and similar | File names that are treated as logs |
| `simpleLogViewer.highlight` | `true` | Colours the parts of a log |
| `simpleLogViewer.palette` | `standard` | Ready-made colours for the levels |
| `simpleLogViewer.colors` | `{}` | Your own colours, as hex or a theme colour |
| `simpleLogViewer.customHighlights` | `[]` | Your own patterns to highlight |
| `simpleLogViewer.scrollBarMarks` | error and fatal | Levels that are marked in the scroll bar |

### Dates

| Setting | Default | Effect |
| --- | --- | --- |
| `simpleLogViewer.standardDates` | `true` | Shows dates in the standard format |
| `simpleLogViewer.dateFormat` | `iso` | The standard format: four ready-made ones, or your own |
| `simpleLogViewer.customDateFormat` | `YYYY-MM-DD HH:mm:ss` | Your own format |
| `simpleLogViewer.timeZone` | `asWritten` | Shows dates as written, in local time or in UTC |
| `simpleLogViewer.dateOrder` | `auto` | How to read `03/04/2026` |
| `simpleLogViewer.guessYear` | `false` | Works out a missing year from the file's last change |

### Hide all the time

| Setting | Default | Effect |
| --- | --- | --- |
| `simpleLogViewer.alwaysHide.secrets` | `false` | Hides secrets all the time |
| `simpleLogViewer.alwaysHide.emails` | `false` | Hides email addresses all the time |
| `simpleLogViewer.alwaysHide.ipAddresses` | `false` | Hides IP addresses all the time |
| `simpleLogViewer.alwaysHide.patterns` | `false` | Hides what your patterns match all the time |
| `simpleLogViewer.hidePatterns` | `[]` | Your own patterns to hide, for both sets of boxes |

### When you share your screen

| Setting | Default | Effect |
| --- | --- | --- |
| `simpleLogViewer.hideWhenSharing.secrets` | `true` | Hides secrets while you share your screen |
| `simpleLogViewer.hideWhenSharing.emails` | `true` | Hides email addresses while you share your screen |
| `simpleLogViewer.hideWhenSharing.ipAddresses` | `false` | Hides IP addresses while you share your screen |
| `simpleLogViewer.hideWhenSharing.patterns` | `true` | Hides what your patterns match while you share your screen |
| `simpleLogViewer.secretsButtonInAllFiles` | `true` | Shows the button in every text file, not only in logs |

The settings for what is hidden are only read from your user settings, so a folder can't turn hiding off.

```json
"simpleLogViewer.colors": { "error": "#ff5555", "date": "charts.blue" },
"simpleLogViewer.customHighlights": [
  { "pattern": "order-\\d+", "style": "bold", "color": "charts.purple" }
],
"simpleLogViewer.hidePatterns": [
  { "pattern": "CUST-\\d+" }
]
```

Styles are `normal`, `bold`, `italic`, `underline` and `strikethrough`. Patterns are JavaScript regular expressions. One that takes over a tenth of a second is stopped: a highlight is switched off, and for a hide pattern everything stays covered until you fix it. All colours are also theme colours, named like `simpleLogViewer.error`. The highlight that the arrows leave can be set with `arrivedLineBackground` and `arrivedLineBorder` in `simpleLogViewer.colors`. The lines of a clicked level are the theme colours `simpleLogViewer.levelLineBackground` and `simpleLogViewer.levelLineBorder`.

## Limits

- VS Code doesn't share files over 50 MB with extensions, so nothing here works in them.
- **Log Counts** and the marks read the whole file, a little at a time. A log of 400,000 lines took about 2 seconds on one Mac. Only the first 2,000 characters of a line are searched for a level.
- Colours and dates are only worked out near the screen. While something is hidden, lines you jump to are blank until they have been read.
- The minimap can't show these colours. The marks are in the scroll bar beside it.
- **Log Counts** needs VS Code 1.106 or later to open on the right by itself.
- VS Code doesn't tell extensions about Zen Mode, so entering it counts as closing **Log Counts**. With `reopen` it comes back when you go to another log, also inside Zen Mode. With the other two choices it can stay closed afterwards. **Show Log Counts** brings it back.
- Only the first 5,000 characters of a line are coloured. The first 10,000 are checked for secrets, and the rest of that line is hidden.
- A copy with standard dates can have up to 20 million characters.
- Relative paths are looked up in the open folders. Network paths are never opened.
- Tail mode relies on VS Code reloading the file, which it doesn't do while the file has unsaved edits.
- No network use and no telemetry.

## Develop

```bash
npm install
npm test
```

Press **F5** to try it on the files in `examples`. There is a made-up log for most of the kinds it knows. `npm run package` builds the `.vsix`. [How it works](docs/architecture.md) has a map of the code.

## Licence

[MIT](LICENSE)
