/** claude: Claude's own work; user: what the person must do; external: blockers outside both. */
export type Section = 'claude' | 'user' | 'external'

/** approval: needs the person's OK; action: only the person can do it; blocker: external. */
export type Kind = 'task' | 'approval' | 'action' | 'blocker'

export type Status = 'todo' | 'doing' | 'waiting' | 'blocked' | 'done' | 'dropped'

export type CheckState = 'todo' | 'pass' | 'fail'

export type Criterion = { text: string; state: CheckState; evidence?: string }

export type Ref = { label: string; url?: string; path?: string }

export type Actor = 'claude' | 'user' | 'external'

export type LogEntry = { at: string; by: Actor; text: string }

export type Decision = 'approved' | 'discuss'

export type Item = {
  /** `T<n>`, never reused; the person types it as `#T3`. */
  id: string
  section: Section
  kind: Kind
  title: string
  status: Status
  detail?: string
  /** For an approval: the exact text or action being approved. */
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
  items: Item[]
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
  folded: string[]
  compact: boolean
  /** The person closed the pane; the band stands in for it. */
  hidden: boolean
  /** The pane was opened but the surface has not placed it. */
  unplaced: boolean
}

export type OtherChat = {
  session: string
  title: string
  cwd: string
  updated: string
  mine: { id: string; title: string; kind: Kind }[]
  blocked: number
  doing: string
}

declare module 'claude-code' {
  interface PluginState {
    todo: {
      board: Shaped<Board>
      view: Shaped<View>
      others: Shaped<OtherChat[]>
    }
  }
}
