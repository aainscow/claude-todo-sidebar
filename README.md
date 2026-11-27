# todo: a to-do sidebar the agent keeps

A Claude Code plugin that gives every chat the same to-do sidebar, kept by Claude and stored in a small per-chat JSON file (not in the transcript). It has three sections:

1. **Claude**: Claude's own tasks. Each task has success criteria (checked off with evidence), refs to designs, plans, PRs, trackers and files, a "now" progress line, subtasks and a log.
2. **You**: what Claude needs from you. **Approvals** show the exact text or action. You press **OK**, or press **Discuss** and type a comment. **Actions** are things only you can do, which you mark **Done**.
3. **External blockers**: CI, reviewers, other teams and long jobs, grouped by who they wait on. You can mark one **Resolved**.

Anything blocked is drawn in red, and so is the "waits on ..." line under it. A task can't be marked done while any of its criteria hasn't passed, unless Claude forces it with a note saying why. A `doing` task that hasn't been updated for 30 minutes is marked *stale*.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install todo --marketplace aainscow/claude-todo-sidebar
```

Answer `y` to add the marketplace, then pick the user scope so every chat loads it. From a shell, use `claude plugin install todo --marketplace aainscow/claude-todo-sidebar`. In the desktop app, click + next to the prompt box, then Plugins, Add marketplace with `aainscow/claude-todo-sidebar`, then Add plugin.

## Using it

| | Mouse | Keyboard |
|---|---|---|
| Show or hide the sidebar | the pane's close mark; the **To-do** button in the band above the prompt | `/todo` (toggles), `/todo hide`; `t` on the band |
| Focus the sidebar | click it | `ctrl+x tab` (Esc gives the keys back) |
| Collapse the whole pane to a summary | `[–]` / `[+]` | `c`, or `/todo compact` |
| Fold a section | click its heading | `1` Claude, `2` You, `3` External, `4` Done, `5` Other chats |
| Move between items, open one | click a row | `n` / `p`, Enter |
| OK, Discuss, Copy, Done/Resolved, Reopen | the buttons under an open item | `o`, `d`, `y`, `x`, `r` |

* When the pane is closed, or the terminal is too narrow for it, a one-line band above the prompt shows what Claude is doing, how many items wait on you, and how many are blocked.
* When you press OK, Done or Resolved, or send a Discuss comment, Claude is told at once: a turn is queued until Claude is idle. Your changes also reach Claude with your next prompt and in every to-do tool result.
* Typing `#T3` in a prompt hands Claude that item's full detail.
* **Other chats** lists the other chats that have items waiting on you or blocked. Pressing one copies its `claude --resume` command.
* New approvals raise a toast and a desktop notification.

## For Claude

The mod adds a short system-prompt section (the protocol) and four tools. The tools read and write single items, so Claude never reads the whole file:

* `mcp__todo__list`: an overview, one line per item.
* `mcp__todo__get`: the full detail of the items it names.
* `mcp__todo__add`: adds items, with `blocks` to link a new approval or blocker to the tasks that wait on it.
* `mcp__todo__update`: changes status, progress, notes, criteria checks with evidence, blockers and refs, and the list's title and goal.

## Data

The data is one file per chat: `$CLAUDE_TODO_DIR/<session-id>.json`. Without that variable it goes in the `dataDir` option, which defaults to `~/.claude/todo`. `/todo path` prints this chat's file.

Scripts and background jobs can update the file with `bin/todo.py`. It does `chats`, `list`, `get`, `set T9 status=done note=...` and `add external "title" who=...`, and `--wake` starts a Claude turn. The pane re-reads the file within 3 seconds, and Claude is told what changed.

## Options

These are set in the plugin's config:

* `dataDir`: where the files go.
* `autoSubmit` (default on): tell Claude at once when you answer in the pane.
* `notify` (default on): a desktop notification for new approvals.
* `staleMinutes` (default 30).
