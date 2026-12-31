# Changelog

## 0.2.0 - 2026-12-31

- **Combine Logs:** select two or more logs and read every line in time order, with each log's name and the time in one time zone. Times without a zone are marked with a `?` until you choose one.
- Hide, highlight, add and remove logs from the list in **Log Counts**, follow them with **Tail**, and go to the original line.
- **Copy with Log Names** copies lines for a ticket. While something is hidden, hidden values are copied as `***`.
- Ordinary logs look and behave as before.

## 0.1.0 - 2026-12-26

- First release.
- Recognises and colours 40 kinds of log, with your own colours and patterns, and ready-made colours for colour blindness.
- **Log Counts** shows how many lines of each level a log has, and goes from one to the next. You choose what happens after you close it.
- Marks errors in the scroll bar for the whole file. You choose which levels are marked. Click a level in **Log Counts** to highlight its lines in the file. Only one thing is highlighted at a time.
- Goes to the next or previous error with buttons above the log, or with Ctrl+' (Cmd+' on a Mac), and highlights that line.
- **Log Options** are below the counts, or in a pane with your files behind an icon in the Activity Bar. The same items can be shown in the status bar, which is off to start with. Only the secrets button is there from the start, and you can remove it.
- Shows dates in one standard format, and can open a copy with the dates changed, under a name of its own. Click the format to pick another or type your own.
- Shows the time that selected lines cover.
- Follows growing files, shows terminal colours, and opens `file:line` references.
- Hides secrets and email addresses on screen in every text file while you share your screen, with one tick or one command. It is off again after a restart. You choose what it hides, including IP addresses and your own patterns, and what is hidden all the time.
