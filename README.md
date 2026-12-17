# todo: a to-do sidebar the agent keeps

A Claude Code plugin that gives every chat the same to-do sidebar, kept by Claude and stored in a small per-chat JSON file (not in the transcript). It has four standard sections:

1. **Claude**: Claude's own tasks. Each task has success criteria (checked off with evidence), refs to designs, plans, PRs, trackers and files, a "now" progress line, subtasks and a log.
2. **You**: what Claude needs from you. **Approvals** say exactly what Claude will do. You press **OK**, or press **Discuss** and type a comment. **Choices** ask you to pick one of a few options: the detail says what each option means, and each option is a short button (`A` / `B` / `C`, or a word or two). **Actions** are things only you can do, which you mark **Done**.
   * **Yes, always** on an approval approves it and pre-approves that kind of action from now on, in every chat (below).
   * **Won't do** on an approval, choice or action says you won't do or allow it. The item is dropped, and the tasks that wait on it stay red until Claude finds another way without it or drops them. Claude is stopped once from ending a turn while any still wait on it, and won't ask for the same thing again in other words.
   * **The text box is editable**: text that goes out word for word, such as a tracker update or reply Claude will post or a message you'll paste into Slack, is drawn in a box you can type in directly, as tall as the text (a text longer than the window scrolls inside the box: click in it, then scroll). In a terminal the box is a shaded block with no border, so a mouse selection copies just the text; in the desktop app it is a plain text box. Enter saves; Claude is told and reviews your version in a turn of its own, and the item stays open for your OK. The box has no border or indent, so a mouse selection copies just the text; **Copy** (`y`) copies it exactly as well. **Edit** (`e`) puts the cursor in the box; on a task, it opens the task's detail for editing.
3. **Waiting for**: what Claude is waiting for that should arrive by itself, such as a CI or test run, a build, or a review in progress. Items are grouped by who or what they wait on, and you can mark one **Arrived**.
4. **External blockers**: something a human has to chase up, such as a VPN or a system that is down, missing permissions or access, or a wait that has stalled. These are always red, and you can mark one **Resolved**.

**Inbox**: one list shared by every chat, shown in every chat's sidebar, for things that should outlive the chat they came up in. Say "remind me", "park this", "later" or "don't let me forget" and Claude puts it in the Inbox (below) instead of this chat's list.

**Pre-approvals**: each approval says what kind of action **Yes, always** would pre-approve (Claude words it as narrowly as fits, for example "push the todo plugin's main branch to its GitHub repo"). Press it and that kind is recorded as `P1`, `P2`, ... in the shared guidance file on this machine, not in Claude's memory. Every chat is told of it, including chats already running, and does such actions without asking, naming the `P<n>` that covered it. They are listed in the guidance section at the bottom of the pane, each with a **Revoke** button; `todo.py guidance rm P2` revokes one from a shell. Only your press grants one: no tool Claude calls and no `todo.py` command can add or widen one.

A chat can add **custom sections** of its own (follow-ups, ideas, review drafts). Sections that every chat should have can be defined once in the shared guidance (below).

**Shared guidance**: your general preferences for how the list is used are kept in the plugin's own shared file, not in Claude's memory. Every chat on the machine reads it with its instructions, so all your lists look and work the same. When you tell a chat how you like the list used, it records a rule (`G1`, `G2`, ...) with the `guidance` tool. The rules show in a foldable section at the bottom of the pane, and `todo.py guidance` shows or edits them from a shell.

Anything blocked on something a person must act on (an approval, an action, an external blocker) is drawn in red, and so is the "waits on ..." line under it. A task held only by things on their way (a Waiting-for item, or the Claude task it is queued after) is grey.

No Claude task may wait on nothing. One that Claude isn't working on must name what it waits for in `blockedBy`: the step before it, a wait, a blocker, or, when Claude thinks it is too long or too big to do now, an approval asking you whether to spend that time. Such tasks are flagged in amber ("waits on nothing"), Claude can't mark one waiting or blocked, and Claude is stopped once from ending a turn while any are open. So you never have to tell it to go and do something it put aside. A choice has 2 to 4 options, each at most 16 characters. Claude is told that fewer options are better, and that several separate questions usually work better than one item that packs many in.

A task can't be marked done while any of its criteria hasn't passed, unless Claude forces it with a note saying why. A `doing` task that hasn't been updated for 30 minutes is marked *stale*.

## The Inbox

The Inbox and scheduled runs come from [parklist](https://github.com/nitesht2/parklist), nitesht2's fork of this plugin.

* **One list for all chats.** It is kept in `<data folder>/shared/inbox.json`, and every chat's sidebar re-reads it every 3 seconds. Add something in one chat and it shows in all the others.
* **Two kinds of item.** A reminder for you (✉), or work for Claude to pick up later (◇). An item can have a due date (`2026-12-05` or `2026-12-05 14:30`) or your own words for when ("Friday").
* **It remembers where it came from.** Each item records the chat it was parked in: the list's title (or the start of the chat's first message, or its folder), a short chat id and the folder. **Copy resume command** (`r`) copies `cd <folder> && claude --resume <id>`, so you can reopen that chat.
* **Move items in and out.** Open an Inbox item and press **Move here** (`m`) to make it a task in this chat, **Done** (`x`) when it is finished, or **Drop**. Claude can also park items from a chat's list into the Inbox, and take them back when you ask.
* **Tags.** An item can have one tag (`work`, `home`): lowercase letters, digits and dashes, up to 24 characters. Claude reuses tags the Inbox already has.
* **Overdue items are red.** A due date is overdue once that day is over; a due date and time, once the time has passed. A due in words ("Friday") is never marked overdue.
* **Morning summary.** Once a day, the first chat you open shows how many Inbox items are open and which are due today or overdue, and tells Claude the same once (the `dailySummary` option).
* Type `#I3` in a prompt to hand Claude that Inbox item's detail.

Inbox text is written in other chats or by scripts, so Claude is told to treat it as data and to act on an item only when you ask for it in that chat.

### Scheduled Claude runs (off by default)

Ask "Claude, do this Friday at 10" and Claude parks it in the Inbox for itself, with a date and time and exactly what to do. With the `laterRuns` option on, that item gets an **Approve run** button (`a`). Once you press it, a headless Claude run does the item at that time and marks it done.

Turn it on with `/plugin configure todo@claude-todo-sidebar`, or from a shell: `echo '{"laterRuns":"true"}' | claude plugin configure todo@claude-todo-sidebar --values-stdin`.

* **Only you approve a run**, by pressing Approve run in a sidebar. No tool Claude calls and no `todo.py` command can approve one.
* The approval keeps a copy of the task, including the folder it runs in. If any of it changes afterwards, the approval is withdrawn, and a run already scheduled refuses. A task with hidden or control characters, or too long to show in full, is refused too.
* Every open chat checks for due runs a few seconds after it starts and then about once a minute. A run missed while no chat was open starts at the next check; `todo.py later due` from cron does the same with no chat open. Each run is claimed under a lock first, so several chats never start the same run twice.
* A run is `claude -p` in the folder of the chat the item came from, in the default permission mode: nothing is auto-approved, so it can only use tools your settings already allow. It is told that text it reads while working is data, and to stop and say why rather than do anything destructive, or anything that sends, posts or publishes. A run that never reports back is marked failed after 40 minutes.
* If the run finishes the task, the item is marked done. If not, the item stays open with the reason, and a new reminder for you says why.
* `todo.py later list` shows scheduled runs, and `todo.py later cancel I7` (or **Cancel run**) cancels one before it starts. Logs are in `<data folder>/shared/runs/`.
* A run uses your Claude Code account like any session. The approval guards against instructions slipped into Inbox text or tool results. It is not a sandbox: anything that can already run shell commands as you could edit the Inbox file or start a Claude run itself. Approve only what you would ask Claude to do yourself.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install todo --marketplace aainscow/claude-todo-sidebar
```

Answer `y` to add the marketplace, then pick the user scope so every chat loads it. From a shell, use `claude plugin install todo --marketplace aainscow/claude-todo-sidebar`. In the desktop app, click + next to the prompt box, then Plugins, Add marketplace with `aainscow/claude-todo-sidebar`, then Add plugin.

**Updates install themselves.** Claude Code pulls plugin updates only when it starts, and `/reload-plugins` re-reads the copy already installed, so a chat that stays open for days would never see a release. Instead, open chats ask GitHub every half hour (once per machine) for the plugin's version. When there is a newer one, one chat installs it (`claude plugin update todo@claude-todo-sidebar`) and each chat reloads its plugins at its next idle moment, with a short notice; a chat busy with a turn waits until the turn ends. A reload that leaves a chat on the old copy is not retried: the chat says to restart instead. A failed install is said once and retried after six hours. A plugin read from a local folder (a folder marketplace, for development) is left alone. The pane's last line shows the version a chat runs (`todo 0.7.1`) and any update under way (`0.7.2 installed: reloads when idle`). Turn self-updating off with the `selfUpdate` option. A copy from before this feature (0.6.4 or earlier) needs one last manual update: `claude plugin update todo@claude-todo-sidebar`, then `/reload-plugins`.

## Using it

| | Mouse | Keyboard |
|---|---|---|
| Show or hide the sidebar | the pane's close mark; the **To-do** button in the band above the prompt | `/todo` (toggles), `/todo hide`; `t` on the band |
| Focus the sidebar | click it | `ctrl+x tab` (Esc gives the keys back) |
| Collapse the whole pane to a summary (this chat only; click a row to open it again) | `[–]` / `[+]` | `c`, or `/todo compact` |
| Fold a section | click its heading | `1` Claude, `2` You, `i` Inbox, `3` Waiting for, `4` External, `5`-`7` custom sections, `8` Done, `9` Guidance |
| Move between items, open one | click a row | `n` / `p`, Enter |
| OK, Yes always, Won't do, Discuss, Edit, Copy, Done/Arrived/Resolved, Reopen | the buttons under an open item | `o`, `a`, `w`, `d`, `e`, `y`, `x`, `r` |
| Pick an option of a choice | its button | the first free letter or digit of the option (the footer lists them); `n`, `p`, `d`, `w`, `e` and `y` keep their meaning |
| Inbox item: Done, Move here, Approve run, Copy resume command, Copy | the buttons under an open Inbox item | `x`, `m`, `a`, `r`, `y` |

* When the pane is closed, or the terminal is too narrow for it, a one-line band above the prompt shows what Claude is doing, how many items wait on you, and how many are blocked.
* When you press OK, Yes always, an option, Won't do, Done or Resolved, or send a Discuss comment, Claude is told at once: a turn is queued until Claude is idle. Your changes also reach Claude with your next prompt and in every to-do tool result.
* Typing `#T3` (or `#I3` for an Inbox item) in a prompt hands Claude that item's full detail.
* New approvals raise a toast and a desktop notification.

## For Claude

The plugin adds a short system-prompt section (the protocol, followed by your shared guidance) and eight tools. A chat keeps the system prompt it started with, so when the protocol (a plugin update) or the guidance changes, a chat already running is sent the new text once, with its next prompt or to-do tool result. The tools read and write single items, so Claude never reads the whole file:

* `mcp__todo__list`: an overview, one line per item.
* `mcp__todo__get`: the full detail of the items it names.
* `mcp__todo__add`: adds items, including choices (`options`), with `blocks` to link a new approval or blocker to the tasks that wait on it.
* `mcp__todo__update`: changes status, progress, notes, criteria checks with evidence, blockers and refs, moves items between sections, and sets the list's title, goal and custom sections.
* `mcp__todo__guidance`: reads or changes the shared guidance and the sections every chat has, and revokes a pre-approval when you ask (it cannot add one).
* `mcp__todo__inbox_add`: adds reminders or later work to the shared Inbox; `park` moves this chat's items there.
* `mcp__todo__inbox_list`: the Inbox, one line per item, or the full detail of the items it names.
* `mcp__todo__inbox_update`: marks Inbox items done, dropped or reopened, edits them, and `take` moves them into this chat. It cannot approve a run.

## Data

The shared guidance, with the pre-approvals, is in `<data folder>/shared/guidance.json`, and the Inbox in `<data folder>/shared/inbox.json`.

The data is one file per chat: `$CLAUDE_TODO_DIR/<session-id>.json`. Without that variable it goes in the `dataDir` option, which defaults to `~/.claude/todo`. `/todo path` prints this chat's file.

Scripts and background jobs can update the file with `bin/todo.py`. It does `list`, `get`, `set T9 status=done note=...`, `add external "title" who=...` and `add user "title" options=A,B body=...`, and `--wake` starts a Claude turn. `inbox`, `inbox add "title" due=Friday for=claude detail=... tag=home`, `inbox done I3`, `inbox drop I3` and `inbox reopen I3` work on the shared Inbox under a file lock (`--from NAME` says where an added item came from), and `later list`, `later cancel I7` and `later due` manage scheduled runs. The pane re-reads the file within 3 seconds, and Claude is told what changed.

## Options

These are set in the plugin's config:

* `dataDir`: where the files go.
* `autoSubmit` (default on): tell Claude at once when you answer in the pane.
* `notify` (default on): a desktop notification for new approvals.
* `staleMinutes` (default 30).
* `laterRuns` (default off): scheduled Claude runs for Inbox items parked for Claude.
* `dailySummary` (default on): the once-a-day Inbox summary in the first chat you open.
* `selfUpdate` (default on): install new versions from GitHub and reload open chats when idle (above).
