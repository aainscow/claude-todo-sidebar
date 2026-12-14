import type { Guidance, Rule, SectionDef, Standing } from '../types'
import { badSectionId } from './db'

type Input = Record<string, unknown>

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const objs = (v: unknown): Input[] =>
  Array.isArray(v) ? (v.filter(x => x && typeof x === 'object') as Input[]) : []
const ruleId = (v: unknown) => String(v ?? '').trim().replace(/^#/, '').toUpperCase()

export function emptyGuidance(): Guidance {
  return { version: 1, rev: 0, updated: '', nextId: 1, rules: [], sections: [], approvals: [], nextApproval: 1 }
}

export function normalizeGuidance(raw: unknown): Guidance {
  const g = emptyGuidance()
  if (!raw || typeof raw !== 'object') return g
  const r = raw as Input
  const rules = (Array.isArray(r.rules) ? (r.rules as Rule[]) : []).filter(
    x => x && typeof x.id === 'string' && typeof x.text === 'string',
  )
  const sections = (Array.isArray(r.sections) ? (r.sections as SectionDef[]) : []).filter(
    x => x && typeof x.id === 'string' && !badSectionId(x.id) && typeof x.title === 'string',
  )
  const approvals = (Array.isArray(r.approvals) ? (r.approvals as Standing[]) : []).filter(
    x => x && typeof x.id === 'string' && /^P\d+$/.test(x.id) && typeof x.text === 'string',
  )
  const top = Math.max(0, ...rules.map(x => Number(x.id.slice(1)) || 0))
  const topP = Math.max(0, ...approvals.map(x => Number(x.id.slice(1)) || 0))
  return {
    version: 1,
    rev: Number(r.rev) || 0,
    updated: str(r.updated) ?? '',
    nextId: Math.max(Number(r.nextId) || 1, top + 1),
    rules,
    sections,
    approvals,
    nextApproval: Math.max(Number(r.nextApproval) || 1, topP + 1),
  }
}

/** Applies a change to the guidance: add, replace and remove rules, and shared sections. */
export function applyGuidance(
  src: Guidance,
  input: Input,
  now: string,
  from: string,
): { g: Guidance; errors: string[]; changed: boolean } {
  const g: Guidance = JSON.parse(JSON.stringify(src))
  const errors: string[] = []
  const add = Array.isArray(input.add) ? input.add.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : []
  for (const text of add) {
    g.rules.push({ id: `G${g.nextId++}`, text: text.trim(), added: now, from })
  }
  for (const r of objs(input.replace)) {
    const id = ruleId(r.id)
    const text = str(r.text)?.trim()
    const at = g.rules.findIndex(x => x.id === id)
    if (at < 0 || !text) {
      errors.push(`replace needs an existing id and text (got ${JSON.stringify(r.id)})`)
      continue
    }
    g.rules[at] = { ...g.rules[at]!, text, added: now, from }
  }
  const remove = Array.isArray(input.remove) ? input.remove.map(ruleId) : []
  for (const id of remove) {
    if (!g.rules.some(x => x.id === id) && !g.approvals.some(x => x.id === id)) {
      errors.push(id.startsWith('P') ? `no pre-approval ${id}` : `no rule ${id}`)
    }
  }
  g.rules = g.rules.filter(x => !remove.includes(x.id))
  g.approvals = g.approvals.filter(x => !remove.includes(x.id))
  for (const s of objs(input.sections)) {
    const id = str(s.id)?.trim().toLowerCase() ?? ''
    const bad = badSectionId(id)
    if (bad) {
      errors.push(bad)
      continue
    }
    const at = g.sections.findIndex(x => x.id === id)
    if (s.remove === true) {
      if (at < 0) errors.push(`no shared section ${id}`)
      else g.sections.splice(at, 1)
      continue
    }
    const title = str(s.title)?.trim()
    const description = str(s.description)
    if (at < 0) {
      if (!title) {
        errors.push(`new shared section ${id} needs a title`)
        continue
      }
      g.sections.push({ id, title, ...(description ? { description } : {}) })
    } else {
      const cur = g.sections[at]!
      const keep = description === undefined ? cur.description : description || undefined
      g.sections[at] = { id, title: title || cur.title, ...(keep ? { description: keep } : {}) }
    }
  }
  const changed =
    JSON.stringify(g.rules) !== JSON.stringify(src.rules) ||
    JSON.stringify(g.sections) !== JSON.stringify(src.sections) ||
    JSON.stringify(g.approvals) !== JSON.stringify(src.approvals)
  if (changed) {
    g.rev = src.rev + 1
    g.updated = now
  }
  return { g, errors, changed }
}

/**
 * Records a kind of action the person pre-approved by pressing Yes, always.
 * Only the pane calls this: no tool input reaches it.
 */
export function grantApproval(src: Guidance, text: string, now: string, from: string, item?: string): { g: Guidance; id: string } {
  const g: Guidance = JSON.parse(JSON.stringify(src))
  const id = `P${g.nextApproval++}`
  g.approvals.push({ id, text: text.trim(), added: now, from, ...(item ? { item } : {}) })
  g.rev = src.rev + 1
  g.updated = now
  return { g, id }
}

/** The pre-approvals as the model reads them; empty when there are none. */
export function approvalsText(approvals: readonly Standing[]): string {
  if (!approvals.length) return ''
  return [
    '## Actions the person pre-approved',
    'They pressed Yes, always on these in the pane, so in every chat you may do an action of one of these kinds ' +
      'without adding an approval; say in a note or your reply which P<n> covered it. If you are not sure an action ' +
      'falls under one, ask as usual. Only the person grants these: never add or widen one. When they ask, revoke ' +
      'one with mcp__todo__guidance remove.',
    ...approvals.map(a => `- ${a.id}: ${a.text}`),
  ].join('\n')
}

/** The guidance as the model reads it, in every chat's system prompt and in tool results. */
export function guidanceText(g: Guidance): string {
  const out: string[] = []
  if (g.rules.length || g.sections.length) {
    out.push(
      "## The person's guidance for the to-do list",
      'Shared by all of their chats, so every list looks and works the same; change it with mcp__todo__guidance. Follow it:',
      ...g.rules.map(r => `- ${r.id}: ${r.text}`),
    )
  }
  if (g.sections.length) {
    out.push(
      'Sections every chat has (use them where they fit): ' +
        g.sections.map(s => `${s.id} ("${s.title}"${s.description ? `: ${s.description}` : ''})`).join('; '),
    )
  }
  const pre = approvalsText(g.approvals)
  if (pre) out.push(...(out.length ? [''] : []), pre)
  return out.join('\n')
}
