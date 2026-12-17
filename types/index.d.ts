/**
 * claude: Claude's own work; user: what the person must do; waiting: what
 * Claude waits for that arrives by itself (CI, a test run, a review); external:
 * a blocker a human has to chase up (a system down, permissions). Any other
 * value is a custom section the chat defined in `Db.sections`.
 */
export type Section = string

/** A section a chat added for itself. */
export type SectionDef = { id: string; title: string; description?: string }

/**
 * approval: needs the person's OK; choice: the person picks one of `options`;
 * action: only the person can do it; wait: something on its way; blocker: needs
 * chasing; note: an entry in a custom section.
 */
export type Kind = 'task' | 'approval' | 'choice' | 'action' | 'wait' | 'blocker' | 'note'

export type Status = 'todo' | 'doing' | 'waiting' | 'blocked' | 'done' | 'dropped'

export type CheckState = 'todo' | 'pass' | 'fail'

export type Criterion = { text: string; state: CheckState; evidence?: string }

export type Ref = { label: string; url?: string; path?: string }

export type Actor = 'claude' | 'user' | 'external'

export type LogEntry = { at: string; by: Actor; text: string }

/** declined: the person pressed Won't do; the item is dropped and what waits on it stays red until Claude replans. */
export type Decision = 'approved' | 'chosen' | 'discuss' | 'declined'

export type Item = {
  /** `T<n>`, never reused; the person types it as `#T3`. */
  id: string
  section: Section
  kind: Kind
  title: string
  status: Status
  detail?: string
  /** For an approval: the exact text or action being approved; for a choice: the question and what each option means. */
  body?: string
  why?: string
  criteria?: Criterion[]
  refs?: Ref[]
  /** Ids of items (any section) this one waits on. */
  blockedBy?: string[]
  /** The person or system it waits on. */
  who?: string
  parent?: string
  /** What Claude is on right now, for a doing task. */
  progress?: string
  decision?: Decision
  /** For a choice: the short button labels the person picks from. */
  options?: string[]
  /** For a choice: the option the person picked. */
  choice?: string
  /** For an approval: the kind of action Yes, always pre-approves, as Claude worded it (else the title). */
  always?: string
  /** The pre-approval (P<n>) the person granted with Yes, always on this item. */
  granted?: string
  /** A change Claude has not been told about yet. */
  unseen?: string
  /** Start a turn when an external writer's change is seen. */
  wake?: boolean
  log?: LogEntry[]
  created: string
  updated: string
}

export type Db = {
  version: 1
  session: string
  title: string
  goal: string
  cwd: string
  nextId: number
  rev: number
  updated: string
  /** Custom sections, drawn after the standard ones in this order. */
  sections: SectionDef[]
  items: Item[]
}

/** One rule of the person's guidance for using the list. */
export type Rule = { id: string; text: string; added: string; from: string }

/** A kind of action the person pre-approved with Yes, always: every chat may do it without asking. */
export type Standing = { id: string; text: string; added: string; from: string; item?: string }

/** Shared by every chat: the person's rules for the list, the sections all chats have, and their pre-approvals. */
export type Guidance = {
  version: 1
  rev: number
  updated: string
  nextId: number
  rules: Rule[]
  sections: SectionDef[]
  /** `P<n>`, granted only by the person's press of Yes, always. */
  approvals: Standing[]
  nextApproval: number
}

/** user: a reminder for the person; claude: work Claude should pick up later. */
export type InboxFor = 'user' | 'claude'

/** The chat (or script) an Inbox item came from. */
export type Origin = {
  /** The chat's session id; empty for scripts. */
  session: string
  /** The chat's list title, else the start of its first message, else its folder. */
  title: string
  cwd?: string
  /** The start of the chat's first message, so the person can recognise it. */
  started?: string
}

/** One item of the Inbox every chat shares. */
export type InboxItem = {
  /** `I<n>`, never reused; the person types it as `#I3`. */
  id: string
  title: string
  for: InboxFor
  status: 'todo' | 'done' | 'dropped'
  detail?: string
  /** When it is due, as given: a date (2026-12-05) or words (Friday, next week). */
  due?: string
  /** One short label to group items by (work, jobs): lowercase letters, digits and dashes. */
  tag?: string
  refs?: Ref[]
  from: Origin
  /** A scheduled Claude run the person approved; `snapshot` is the item as approved. */
  run?: {
    approved?: string
    by?: string
    snapshot?: { title: string; detail: string; due: string; for: string; cwd: string; chat: string }
    at?: string
    state?: 'approved' | 'scheduled' | 'running' | 'done' | 'failed' | 'refused'
    job?: string
    output?: string
  }
  log?: LogEntry[]
  created: string
  updated: string
}

/** The Inbox: one file shared by every chat, `<dataDir>/shared/inbox.json`. */
export type Inbox = {
  version: 1
  rev: number
  updated: string
  /** Who wrote it last, so a writer can tell its write landed. */
  writer: string
  nextId: number
  items: InboxItem[]
}

export type Board = {
  path: string
  session: string
  db: Db | null
  mtimeMs: number
  error: string
}

export type View = {
  selected: string | null
  discussing: string | null
  editing?: string | null
  folded: string[]
  compact: boolean
  /** The person closed the pane; the band stands in for it. */
  hidden: boolean
  /** The pane was opened but the surface has not placed it. */
  unplaced: boolean
}

/** Keys of the to-do instructions this chat's Claude was given: the protocol and the guidance rules. */
export interface Told {
  protocol: string
  guidance: string
}

/** Self-update, for this chat: the version it runs, what is under way (shown in the pane), and the version it last reloaded its plugins for, so it reloads once per version. */
export interface Upgrade {
  running: string
  note: string
  reloadedFor: string
}

declare module 'claude-code' {
  interface PluginState {
    todo: {
      told: Shaped<Told>
      upgrade: Shaped<Upgrade>
      board: Shaped<Board>
      view: Shaped<View>
      guidance: Shaped<Guidance>
      inbox: Shaped<Inbox>
    }
  }
}
