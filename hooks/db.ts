import type {
  Actor,
  CheckState,
  Criterion,
  Db,
  Item,
  Kind,
  Ref,
  Section,
  Status,
} from '../types'

export const SECTIONS: readonly Section[] = ['claude', 'user', 'external']
export const KINDS: readonly Kind[] = ['task', 'approval', 'action', 'blocker']
export const STATUSES: readonly Status[] = ['todo', 'doing', 'waiting', 'blocked', 'done', 'dropped']
export const CHECKS: readonly CheckState[] = ['todo', 'pass', 'fail']
const LOG_KEEP = 40

const DEFAULT_KIND: Record<Section, Kind> = { claude: 'task', user: 'approval', external: 'blocker' }
const DEFAULT_STATUS: Record<Section, Status> = { claude: 'todo', user: 'todo', external: 'waiting' }

type Input = Record<string, unknown>

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const oneOf = <T>(list: readonly T[], v: unknown): T | undefined =>
  list.includes(v as T) ? (v as T) : undefined
const strs = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined
const ids = (v: unknown): string[] | undefined =>
  strs(v)?.map(id => id.trim().replace(/^#/, '').toUpperCase())

export function emptyDb(session: string, cwd: string, now: string): Db {
  const base = cwd.replace(/\/+$/, '').split('/').pop() || cwd
  return { version: 1, session, title: base, goal: '', cwd, nextId: 1, rev: 0, updated: now, items: [] }
}

/** Accepts a parsed file of any age; anything unusable becomes empty. */
export function normalize(raw: unknown, session: string, cwd: string, now: string): Db {
  const db = emptyDb(session, cwd, now)
  if (!raw || typeof raw !== 'object') return db
  const r = raw as Input
  const items = Array.isArray(r.items)
    ? (r.items as Item[]).filter(i => i && typeof i.id === 'string' && typeof i.title === 'string')
    : []
  const top = Math.max(0, ...items.map(i => Number(i.id.slice(1)) || 0))
  return {
    ...db,
    title: str(r.title) ?? db.title,
    goal: str(r.goal) ?? '',
    cwd: str(r.cwd) ?? cwd,
    nextId: Math.max(Number(r.nextId) || 1, top + 1),
    rev: Number(r.rev) || 0,
    updated: str(r.updated) ?? now,
    items: items.map(i => ({
      ...i,
      section: oneOf(SECTIONS, i.section) ?? 'claude',
      kind: oneOf(KINDS, i.kind) ?? DEFAULT_KIND[oneOf(SECTIONS, i.section) ?? 'claude'],
      status: oneOf(STATUSES, i.status) ?? 'todo',
    })),
  }
}

export const isOpen = (i: Item) => i.status !== 'done' && i.status !== 'dropped'

export function find(items: readonly Item[], id: string): Item | undefined {
  return items.find(i => i.id === id)
}

export function openBlockers(item: Item, items: readonly Item[]): Item[] {
  return (item.blockedBy ?? [])
    .map(id => find(items, id))
    .filter((b): b is Item => b !== undefined && isOpen(b))
}

/** Blocked, as the pane draws it in red: said so, or waiting on an open item. */
export function isBlocked(item: Item, items: readonly Item[]): boolean {
  if (!isOpen(item)) return false
  return item.status === 'blocked' || openBlockers(item, items).length > 0
}

export function blocks(item: Item, items: readonly Item[]): Item[] {
  return items.filter(o => isOpen(o) && (o.blockedBy ?? []).includes(item.id))
}

export function criteriaCount(item: Item): { pass: number; fail: number; total: number } {
  const list = item.criteria ?? []
  return {
    pass: list.filter(c => c.state === 'pass').length,
    fail: list.filter(c => c.state === 'fail').length,
    total: list.length,
  }
}

export function ago(iso: string | undefined, nowMs: number): string {
  if (!iso) return ''
  const s = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.round(s / 60)}m`
  if (s < 86400) return `${Math.round(s / 3600)}h`
  return `${Math.round(s / 86400)}d`
}

export function refOf(v: unknown): Ref | undefined {
  if (typeof v === 'string') {
    const s = v.trim()
    if (s === '') return undefined
    if (/^https?:\/\//.test(s)) return { label: shortUrl(s), url: s }
    return { label: s, path: s }
  }
  if (v && typeof v === 'object') {
    const r = v as Input
    const url = str(r.url)
    const path = str(r.path)
    const label = str(r.label) ?? (url ? shortUrl(url) : path)
    if (!label) return undefined
    const ref: Ref = { label }
    if (url) ref.url = url
    if (path) ref.path = path
    return ref
  }
  return undefined
}

function shortUrl(url: string): string {
  const gh = url.match(/github\.com\/([^/]+\/[^/]+)\/(pull|issues)\/(\d+)/)
  if (gh) return `${gh[1]}#${gh[3]}`
  const tr = url.match(/tracker\.ceph\.com\/issues\/(\d+)/)
  if (tr) return `tracker ${tr[1]}`
  return url.replace(/^https?:\/\//, '').slice(0, 60)
}

const statusWord = (i: Item, items: readonly Item[]): string => {
  if (i.section === 'user' && i.kind === 'approval' && isOpen(i)) {
    return i.decision === 'discuss' ? 'discussing' : 'awaiting OK'
  }
  if (isBlocked(i, items) && i.status !== 'blocked') return `${i.status}, blocked`
  return i.status
}

/** One line per item, for the model's overview. */
export function line(i: Item, items: readonly Item[]): string {
  const c = criteriaCount(i)
  const parts = [`${i.id} [${i.section}/${i.kind} ${statusWord(i, items)}] ${i.title}`]
  if (c.total) parts.push(`criteria ${c.pass}/${c.total}${c.fail ? ` (${c.fail} fail)` : ''}`)
  const by = openBlockers(i, items)
  if (by.length) parts.push(`blocked by ${by.map(b => b.id).join(',')}`)
  if (i.who) parts.push(`who: ${i.who}`)
  if (i.parent) parts.push(`under ${i.parent}`)
  if (i.progress && isOpen(i)) parts.push(`now: ${i.progress}`)
  return parts.join(' — ')
}

const MARK: Record<CheckState, string> = { pass: '[x]', fail: '[FAIL]', todo: '[ ]' }

/** Everything about one item, for the model. */
export function describe(i: Item, items: readonly Item[]): string {
  const out = [line(i, items)]
  if (i.detail) out.push(`detail: ${i.detail}`)
  if (i.body) out.push(`body (what is being approved):\n${i.body}`)
  if (i.why) out.push(`why: ${i.why}`)
  if (i.decision) out.push(`decision: ${i.decision}`)
  if (i.criteria?.length) {
    out.push('criteria:')
    i.criteria.forEach((c, n) =>
      out.push(`  ${n + 1}. ${MARK[c.state]} ${c.text}${c.evidence ? ` — evidence: ${c.evidence}` : ''}`),
    )
  }
  if (i.refs?.length) {
    out.push('refs: ' + i.refs.map(r => `${r.label}${r.url && r.url !== r.label ? ` <${r.url}>` : ''}${r.path && r.path !== r.label ? ` (${r.path})` : ''}`).join('; '))
  }
  const by = openBlockers(i, items)
  if (by.length) out.push('waits on: ' + by.map(b => `${b.id} ${b.title}`).join('; '))
  const holds = blocks(i, items)
  if (holds.length) out.push('holds up: ' + holds.map(b => `${b.id} ${b.title}`).join('; '))
  const kids = items.filter(o => o.parent === i.id)
  if (kids.length) out.push('subtasks: ' + kids.map(k => `${k.id} ${k.status}`).join(', '))
  if (i.log?.length) {
    out.push('log (newest last):')
    for (const l of i.log.slice(-10)) out.push(`  ${l.at.slice(5, 16).replace('T', ' ')} ${l.by}: ${l.text}`)
  }
  out.push(`created ${i.created}, updated ${i.updated}`)
  return out.join('\n')
}

const RANK: Record<Status, number> = { doing: 0, blocked: 1, waiting: 2, todo: 3, done: 4, dropped: 5 }

export function sorted(items: readonly Item[]): Item[] {
  return [...items].sort(
    (a, b) => RANK[a.status] - RANK[b.status] || Number(a.id.slice(1)) - Number(b.id.slice(1)),
  )
}

export function counts(db: Db) {
  const open = db.items.filter(isOpen)
  return {
    doing: open.filter(i => i.section === 'claude' && i.status === 'doing').length,
    claude: open.filter(i => i.section === 'claude').length,
    user: open.filter(i => i.section === 'user' && !(i.kind === 'approval' && i.decision === 'discuss')).length,
    discussing: open.filter(i => i.section === 'user' && i.decision === 'discuss').length,
    external: open.filter(i => i.section === 'external').length,
    blocked: open.filter(i => isBlocked(i, db.items)).length,
    done: db.items.length - open.length,
  }
}

export function overview(
  db: Db,
  opts: { section?: Section; includeDone?: boolean; path?: string },
): string {
  const n = counts(db)
  const head = [
    `To-do "${db.title}"${db.goal ? ` — goal: ${db.goal}` : ''}`,
    `${n.claude} claude (${n.doing} doing), ${n.user} waiting on the person, ${n.external} external, ${n.blocked} blocked, ${n.done} done/dropped` +
      (opts.path ? ` — file ${opts.path}` : ''),
  ]
  const shown = sorted(db.items).filter(
    i => (opts.includeDone || isOpen(i)) && (!opts.section || i.section === opts.section),
  )
  const body = SECTIONS.filter(s => !opts.section || s === opts.section).flatMap(s => {
    const mine = shown.filter(i => i.section === s)
    return mine.length ? [`${s}:`, ...mine.map(i => '  ' + line(i, db.items))] : []
  })
  return [...head, ...(body.length ? body : ['(no items)'])].join('\n')
}

function stamp(i: Item, now: string, by: Actor, text: string) {
  i.log = [...(i.log ?? []), { at: now, by, text }].slice(-LOG_KEEP)
}

function clone(db: Db): Db {
  return JSON.parse(JSON.stringify(db)) as Db
}

function criteriaOf(v: unknown): Criterion[] | undefined {
  return strs(v)?.filter(t => t.trim() !== '').map(text => ({ text, state: 'todo' as const }))
}

export type Outcome = { db: Db; touched: string[]; warnings: string[]; errors: string[] }

export function addItems(src: Db, inputs: readonly Input[], now: string): Outcome {
  const db = clone(src)
  const out: Outcome = { db, touched: [], warnings: [], errors: [] }
  const pending: { item: Item; blocks: string[] }[] = []
  for (const input of inputs) {
    const section = oneOf(SECTIONS, input.section)
    const title = str(input.title)?.trim()
    if (!section || !title) {
      out.errors.push(`item ${JSON.stringify(input.title ?? '?')}: needs section (claude, user, external) and title`)
      continue
    }
    const item: Item = {
      id: `T${db.nextId++}`,
      section,
      kind: oneOf(KINDS, input.kind) ?? DEFAULT_KIND[section],
      title,
      status: oneOf(STATUSES, input.status) ?? DEFAULT_STATUS[section],
      created: now,
      updated: now,
    }
    for (const f of ['detail', 'body', 'why', 'who', 'progress'] as const) {
      const v = str(input[f])
      if (v) item[f] = v
    }
    const parent = ids([input.parent])?.[0]
    if (parent) item.parent = parent
    const crit = criteriaOf(input.criteria)
    if (crit?.length) item.criteria = crit
    const refs = Array.isArray(input.refs) ? input.refs.map(refOf).filter((r): r is Ref => !!r) : []
    if (refs.length) item.refs = refs
    const by = ids(input.blockedBy)
    if (by?.length) item.blockedBy = by
    stamp(item, now, 'claude', 'added')
    pending.push({ item, blocks: ids(input.blocks) ?? [] })
    db.items.push(item)
    out.touched.push(item.id)
  }
  for (const { item, blocks: held } of pending) {
    for (const id of [...(item.blockedBy ?? []), ...(item.parent ? [item.parent] : [])]) {
      if (!find(db.items, id)) out.warnings.push(`${item.id}: no item ${id}`)
    }
    for (const id of held) {
      const t = find(db.items, id)
      if (!t) {
        out.warnings.push(`${item.id} blocks ${id}: no such item`)
        continue
      }
      t.blockedBy = [...new Set([...(t.blockedBy ?? []), item.id])]
      t.updated = now
      stamp(t, now, 'claude', `waits on ${item.id}`)
    }
    out.warnings.push(...lint(item, db.items))
  }
  return finish(src, out, now)
}

function lint(i: Item, items: readonly Item[]): string[] {
  const w: string[] = []
  if (!isOpen(i)) return w
  if (i.section === 'claude' && !i.criteria?.length) {
    w.push(`${i.id} has no success criteria: add some (addCriteria) so done can be checked`)
  }
  if (i.section === 'user' && i.kind === 'approval' && !i.body) {
    w.push(`${i.id} is an approval with no body: put the exact text or action being approved in body`)
  }
  if (i.section === 'external' && !i.who) w.push(`${i.id} names nobody: set who (person or system)`)
  if (i.section === 'claude' && i.status === 'doing') {
    const by = openBlockers(i, items)
    if (by.length) w.push(`${i.id} is doing but waits on open ${by.map(b => b.id).join(', ')}`)
    const others = items.filter(o => o !== i && o.section === 'claude' && o.status === 'doing')
    if (others.length) w.push(`also doing: ${others.map(o => o.id).join(', ')} (keep one doing at a time)`)
  }
  return w
}

function finish(src: Db, out: Outcome, now: string): Outcome {
  if (out.touched.length || out.db.title !== src.title || out.db.goal !== src.goal) {
    out.db.rev = src.rev + 1
    out.db.updated = now
  }
  return out
}

export function updateItems(src: Db, inputs: readonly Input[], top: Input, now: string): Outcome {
  const db = clone(src)
  const out: Outcome = { db, touched: [], warnings: [], errors: [] }
  const title = str(top.title)
  const goal = str(top.goal)
  if (title !== undefined) db.title = title
  if (goal !== undefined) db.goal = goal
  for (const input of inputs) {
    const id = ids([input.id])?.[0]
    const i = id ? find(db.items, id) : undefined
    if (!id || !i) {
      out.errors.push(`no item ${String(input.id)}`)
      continue
    }
    if (input.remove === true) {
      db.items = db.items.filter(o => o.id !== id)
      for (const o of db.items) {
        if (o.blockedBy?.includes(id)) o.blockedBy = o.blockedBy.filter(b => b !== id)
      }
      out.touched.push(id)
      continue
    }
    const notes: string[] = []
    const before = i.status
    for (const f of ['title', 'detail', 'why', 'who', 'progress'] as const) {
      const v = str(input[f])
      if (v === undefined) continue
      if (v === '') delete i[f]
      else i[f] = v
    }
    const body = str(input.body)
    if (body !== undefined && body !== i.body) {
      i.body = body || undefined
      if (i.kind === 'approval' && i.decision) {
        delete i.decision
        if (!isOpen(i)) i.status = 'todo'
        notes.push('revised; asks for the OK again')
      }
    }
    const section = oneOf(SECTIONS, input.section)
    if (section) i.section = section
    const kind = oneOf(KINDS, input.kind)
    if (kind) i.kind = kind
    if (input.parent !== undefined) {
      const p = ids([input.parent])?.[0]
      if (p) i.parent = p
      else delete i.parent
    }
    const by = ids(input.blockedBy)
    if (by) i.blockedBy = by
    const add = ids(input.addBlockedBy) ?? []
    const drop = ids(input.removeBlockedBy) ?? []
    if (add.length || drop.length) {
      i.blockedBy = [...new Set([...(i.blockedBy ?? []), ...add])].filter(b => !drop.includes(b))
    }
    for (const b of [...(by ?? []), ...add]) {
      if (!find(db.items, b)) out.warnings.push(`${id}: no item ${b}`)
    }
    if (i.blockedBy && !i.blockedBy.length) delete i.blockedBy
    const crit = criteriaOf(input.criteria)
    if (crit) i.criteria = crit
    const more = criteriaOf(input.addCriteria)
    if (more?.length) i.criteria = [...(i.criteria ?? []), ...more]
    if (Array.isArray(input.check)) {
      for (const raw of input.check as Input[]) {
        const n = Number(raw?.n)
        const c = i.criteria?.[n - 1]
        const state = oneOf(CHECKS, raw?.state)
        if (!c || !state) {
          out.errors.push(`${id}: check needs n (1..${i.criteria?.length ?? 0}) and state (pass, fail, todo)`)
          continue
        }
        c.state = state
        const ev = str(raw.evidence)
        if (ev) c.evidence = ev
        if (state === 'pass' && !c.evidence) out.warnings.push(`${id} criterion ${n} passed with no evidence`)
        notes.push(`criterion ${n} ${state}${ev ? `: ${ev}` : ''}`)
      }
    }
    const refs = Array.isArray(input.refs) ? input.refs.map(refOf).filter((r): r is Ref => !!r) : undefined
    if (refs) i.refs = refs
    const addRefs = Array.isArray(input.addRefs) ? input.addRefs.map(refOf).filter((r): r is Ref => !!r) : []
    if (addRefs.length) i.refs = [...(i.refs ?? []), ...addRefs]
    const status = oneOf(STATUSES, input.status)
    if (status) {
      const c = criteriaCount(i)
      const unmet = (i.criteria ?? []).map((cr, n) => ({ cr, n: n + 1 })).filter(x => x.cr.state !== 'pass')
      const note = str(input.note)
      if (status === 'done' && i.section === 'claude' && unmet.length && input.force !== true) {
        out.errors.push(
          `${id} not marked done: criteria ${unmet.map(x => `${x.n} (${x.cr.text})`).join(', ')} not pass. ` +
            `Check them with evidence first, or pass force: true with a note saying why it is done anyway.`,
        )
      } else if (status === 'done' && input.force === true && unmet.length && !note) {
        out.errors.push(`${id}: force needs a note saying why it is done with ${unmet.length} criteria unmet`)
      } else {
        i.status = status
        if (status === 'done' && i.section === 'claude' && c.total === 0) {
          out.warnings.push(`${id} done with no success criteria`)
        }
        if (status === 'done' && unmet.length) notes.push(`done with ${unmet.length} criteria unmet (forced)`)
        if (i.kind === 'approval' && status === 'todo') delete i.decision
      }
    }
    if (i.status !== before) notes.push(`${before} -> ${i.status}`)
    if (!isOpen(i)) delete i.progress
    const note = str(input.note)
    if (note) notes.push(note)
    if (notes.length || Object.keys(input).length > 1) {
      i.updated = now
      if (notes.length) stamp(i, now, 'claude', notes.join('; '))
      out.touched.push(id)
    }
    out.warnings.push(...lint(i, db.items))
  }
  return finish(src, out, now)
}

export type UserAct = 'approve' | 'discuss' | 'done' | 'resolve' | 'reopen'

/** What the person did in the pane, recorded for Claude to hear of. */
export function userAct(src: Db, id: string, act: UserAct, now: string, text = ''): Db {
  const db = clone(src)
  const i = find(db.items, id)
  if (!i) return src
  let note = ''
  if (act === 'approve') {
    i.decision = 'approved'
    i.status = 'done'
    note = 'approved (OK)'
  } else if (act === 'discuss') {
    if (i.kind === 'approval' && isOpen(i)) i.decision = 'discuss'
    note = `wants to discuss: ${text}`
  } else if (act === 'done') {
    i.status = 'done'
    note = 'marked it done'
  } else if (act === 'resolve') {
    i.status = 'done'
    note = 'says this blocker is resolved'
  } else {
    i.status = i.section === 'external' ? 'waiting' : 'todo'
    delete i.decision
    note = 'reopened it'
  }
  stamp(i, now, 'user', note)
  i.updated = now
  i.unseen = [i.unseen, `the person ${note}`].filter(Boolean).join('; ')
  db.rev = src.rev + 1
  db.updated = now
  return db
}

/** The changes Claude has not heard of, and the db with them marked heard. */
export function takeUnseen(src: Db): { db: Db; notes: string[] } {
  const marked = src.items.filter(i => i.unseen)
  if (!marked.length) return { db: src, notes: [] }
  const db = clone(src)
  const notes = marked.map(i => {
    const freed = isOpen(i)
      ? []
      : db.items.filter(
          o => isOpen(o) && (o.blockedBy ?? []).includes(i.id) && openBlockers(o, db.items).length === 0,
        )
    const unblocks = freed.length ? ` (${freed.map(f => f.id).join(', ')} no longer blocked)` : ''
    return `#${i.id} ${i.title}: ${i.unseen}${unblocks}`
  })
  for (const i of db.items) {
    delete i.unseen
    delete i.wake
  }
  return { db, notes }
}

/** Marks what an outside writer changed since `old`, for Claude to hear of. */
export function markExternal(old: Db | null, fresh: Db): { db: Db; wake: string[] } {
  if (!old) return { db: fresh, wake: [] }
  const db = clone(fresh)
  const wake: string[] = []
  for (const i of db.items) {
    const was = find(old.items, i.id)
    if (i.unseen && (!was || was.unseen !== i.unseen) && i.wake) wake.push(i.id)
    if (!was || was.status === i.status || i.unseen) continue
    i.unseen = `changed outside the chat: ${was.status} -> ${i.status}`
    if (i.wake) wake.push(i.id)
  }
  return { db, wake }
}
