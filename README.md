# todo: a to-do sidebar the agent keeps

A Claude Code plugin that gives every chat the same to-do sidebar, kept by Claude and stored in a small per-chat JSON file (not in the transcript). It has four standard sections:

1. **Claude**: Claude's own tasks. Each task has success criteria (checked off with evidence), refs to designs, plans, PRs, trackers and files, a "now" progress line, subtasks and a log.
2. **You**: what Claude needs from you. **Approvals** show the exact text or action. You press **OK**, or press **Discuss** and type a comment. **Choices** ask you to pick one of a few options: the body says what each option means, and each option is a short button (`A` / `B` / `C`, or a word or two). **Actions** are things only you can do, which you mark **Done**.
3. **Waiting for**: what Claude is waiting for that should arrive by itself, such as a CI or test run, a build, or a review in progress. Items are grouped by who or what they wait on, and you can mark one **Arrived**.
4. **External blockers**: something a human has to chase up, such as a VPN or a system that is down, missing permissions or access, or a wait that has stalled. These are always red, and you can mark one **Resolved**.

A chat can add **custom sections** of its own (follow-ups, ideas, review drafts). Sections that every chat should have can be defined once in the shared guidance (below).

**Shared guidance**: your general preferences for how the list is used are kept in the plugin's own shared file, not in Claude's memory. Every chat on the machine reads it with its instructions, so all your lists look and work the same. When you tell a chat how you like the list used, it records a rule (`G1`, `G2`, ...) with the `guidance` tool. The rules show in a foldable section at the bottom of the pane, and `todo.py guidance` shows or edits them from a shell.

Anything blocked on something a person must act on (an approval, an action, an external blocker) is drawn in red, and so is the "waits on ..." line under it. A task held only by things on their way (a Waiting-for item, or the Claude task it is queued after) is grey.

No Claude task may wait on nothing. One that Claude isn't working on must name what it waits for in `blockedBy`: the step before it, a wait, a blocker, or, when Claude thinks it is too long or too big to do now, an approval asking you whether to spend that time. Such tasks are flagged in amber ("waits on nothing"), Claude can't mark one waiting or blocked, and Claude is stopped once from ending a turn while any are open. So you never have to tell it to go and do something it put aside. A choice has 2 to 4 options, each at most 16 characters. Claude is told that fewer options are better, and that several separate questions usually work better than one item that packs many in.

A task can't be marked done while any of its criteria hasn't passed, unless Claude forces it with a note saying why. A `doing` task that hasn't been updated for 30 minutes is marked *stale*.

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
| Fold a section | click its heading | `1` Claude, `2` You, `3` Waiting for, `4` External, `5`-`7` custom sections, `8` Done, `9` Guidance |
| Move between items, open one | click a row | `n` / `p`, Enter |
| OK, Discuss, Copy, Done/Arrived/Resolved, Reopen | the buttons under an open item | `o`, `d`, `y`, `x`, `r` |
| Pick an option of a choice | its button | the first free letter or digit of the option (the footer lists them); `n`, `p`, `d` and `y` keep their meaning |

* When the pane is closed, or the terminal is too narrow for it, a one-line band above the prompt shows what Claude is doing, how many items wait on you, and how many are blocked.
* When you press OK, an option, Done or Resolved, or send a Discuss comment, Claude is told at once: a turn is queued until Claude is idle. Your changes also reach Claude with your next prompt and in every to-do tool result.
* Typing `#T3` in a prompt hands Claude that item's full detail.
* New approvals raise a toast and a desktop notification.

## For Claude

The plugin adds a short system-prompt section (the protocol, followed by your shared guidance) and five tools. The tools read and write single items, so Claude never reads the whole file:

* `mcp__todo__list`: an overview, one line per item.
* `mcp__todo__get`: the full detail of the items it names.
* `mcp__todo__add`: adds items, including choices (`options`), with `blocks` to link a new approval or blocker to the tasks that wait on it.
* `mcp__todo__update`: changes status, progress, notes, criteria checks with evidence, blockers and refs, moves items between sections, and sets the list's title, goal and custom sections.
* `mcp__todo__guidance`: reads or changes the shared guidance and the sections every chat has.

## Data

The shared guidance is in `<data folder>/shared/guidance.json`.

The data is one file per chat: `$CLAUDE_TODO_DIR/<session-id>.json`. Without that variable it goes in the `dataDir` option, which defaults to `~/.claude/todo`. `/todo path` prints this chat's file.

Scripts and background jobs can update the file with `bin/todo.py`. It does `list`, `get`, `set T9 status=done note=...`, `add external "title" who=...` and `add user "title" options=A,B body=...`, and `--wake` starts a Claude turn. The pane re-reads the file within 3 seconds, and Claude is told what changed.

## Options

These are set in the plugin's config:

* `dataDir`: where the files go.
* `autoSubmit` (default on): tell Claude at once when you answer in the pane.
* `notify` (default on): a desktop notification for new approvals.
* `staleMinutes` (default 30).
