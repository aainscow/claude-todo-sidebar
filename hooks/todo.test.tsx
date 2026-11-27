import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PANE = {
  plugin: 'todo',
  component: 'Pane',
  requestId: 'todo',
  props: {
    title: 'To-do',
    isFocused: true,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 80 },
    view: {},
  },
} as const

const FILE = '/data/S1.json'

// The engine beneath the plugin: a file system in memory and quiet ui calls.
function world(on: On) {
  const files = new Map<string, { text: string; mtimeMs: number }>()
  const prompts: { text: string; context: readonly string[] }[] = []
  let tick = 1
  const clock = mock.clock(on, { now: Date.parse('2026-11-27T10:00:00Z') })
  mock.store(on)
  mock.env(on, { CLAUDE_TODO_DIR: '/data', HOME: '/home/me' })
  on('session.id', () => ({ value: 'S1' }))
  on('session.cwd', () => ({ value: '/work/proj' }))
  on('fs.stat', (_, e) => {
    const f = files.get(e.path)
    if (!f) throw new Error(`stat ${e.path} failed: ENOENT`)
    return { value: { kind: 'file', size: f.text.length, mtimeMs: f.mtimeMs, isLink: false } }
  })
  on('fs.read', (_, e) => {
    const f = files.get(e.path)
    if (!f) throw new Error('ENOENT')
    return { value: f.text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, { text: e.text, mtimeMs: tick++ })
    return { value: undefined }
  })
  on('fs.list', () => ({ value: [] }))
  on('command.register', () => ({ value: { command: 'todo' } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__todo__${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'todo', title: 'To-do', isShown: true, isFocused: false, isPlaced: true }] }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.notify', () => ({ value: { isSent: true, channel: 'client' } }))
  on('ui.focus', () => ({}))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => {
    prompts.push({ text: e.text, context: e.context ?? [] })
    return { text: e.text, context: e.context, origin: e.origin }
  })
  const db = () => JSON.parse(files.get(FILE)?.text ?? 'null')
  return { files, prompts, clock, db }
}

const text = (r: unknown) => String((r as { result?: unknown }).result ?? JSON.stringify(r))

test('a task is not done until its success criteria pass', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  const added = text(
    await $.tool.call({
      tool: 'mcp__todo__add',
      items: [{ section: 'claude', title: 'Fix the bug', criteria: ['recreate test fails before', 'passes after'] }],
    }),
  )
  expect(added).toContain('Added: T1')

  const refused = text(await $.tool.call({ tool: 'mcp__todo__update', updates: [{ id: 'T1', status: 'done' }] }))
  expect(refused).toContain('T1 not marked done')
  expect(w.db().items[0].status).toBe('todo')

  const ok = text(
    await $.tool.call({
      tool: 'mcp__todo__update',
      updates: [{
        id: 'T1',
        status: 'done',
        check: [{ n: 1, state: 'pass', evidence: 'rc=1 on main' }, { n: 2, state: 'pass', evidence: 'rc=0' }],
      }],
    }),
  )
  expect(ok).not.toContain('Error')
  expect(w.db().items[0].status).toBe('done')
  expect(w.db().items[0].criteria[0].evidence).toBe('rc=1 on main')
})

test('an approval blocks its task in red until the person presses OK, then Claude is told', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'claude', title: 'Push the branch', criteria: ['pushed'] }] })
  await $.tool.call({
    tool: 'mcp__todo__add',
    items: [{ section: 'user', kind: 'approval', title: 'OK to force-push', body: 'git push -f fork wip', blocks: ['T1'] }],
  })
  expect(w.db().items[0].blockedBy).toEqual(['T2'])

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const row = await ui.find({ type: 'Text', text: /T1 Push the branch/ })
    expect(row?.props.color).toBe('error')
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'row:T2' })
  expect((await ui.find({ type: 'Text', text: /git push -f fork wip/ }))?.text).toContain('git push')
  await ui.press({ key: 'ok:T2' })
  await ui.unmount()

  const item = w.db().items[1]
  expect(item.decision).toBe('approved')
  expect(item.status).toBe('done')

  await w.clock.advance(2000)
  expect(w.prompts.length).toBe(1)
  expect(w.prompts[0]?.text).toContain('#T2')
  const told = w.prompts[0]?.text ?? ''
  expect(told).toContain('approved (OK)')
  expect(told).toContain('T1 no longer blocked')
  expect(w.db().items[1].unseen).toBeUndefined()
})

test('discuss sends the comment with the item, and a revised body asks again', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__todo__add',
    items: [{ section: 'user', kind: 'approval', title: 'Post the PR comment', body: 'LGTM' }],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'row:T1' })
  await ui.press({ key: 'disc:T1' })
  await ui.input({ key: 'say:T1', text: 'say why it is safe' })
  await ui.unmount()
  expect(w.db().items[0].decision).toBe('discuss')

  await w.clock.advance(2000)
  const told = w.prompts[0]?.text ?? ''
  expect(told).toContain('say why it is safe')

  await $.tool.call({ tool: 'mcp__todo__update', updates: [{ id: 'T1', body: 'LGTM: the lock is held across the call' }] })
  expect(w.db().items[0].decision).toBeUndefined()
  expect(w.db().items[0].status).toBe('todo')
})

test('a #T reference in a prompt carries the item', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__todo__add',
    items: [{ section: 'external', title: 'CI on PR 74028', who: 'Jenkins', refs: ['https://github.com/ceph/ceph/pull/74028'] }],
  })
  await $.prompt.submit({ text: 'what about #t1?', wait: false, origin: { kind: 'composer' } })
  const told = w.prompts.at(-1)?.context.join('\n') ?? ''
  expect(told).toContain('CI on PR 74028')
  expect(told).toContain('ceph/ceph#74028')
})

test('a change written by another process reaches Claude', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'external', title: 'nightly test run', who: 'CI lab' }] })
  const db = w.db()
  db.items[0].status = 'done'
  db.rev += 1
  w.files.set(FILE, { text: JSON.stringify(db), mtimeMs: 999 })
  await w.clock.advance(3500)
  const listed = text(await $.tool.call({ tool: 'mcp__todo__list' }))
  expect(listed).toContain('changed outside the chat: waiting -> done')
})

test('the update result names items it finished and the list title it set', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  const titled = text(await $.tool.call({ tool: 'mcp__todo__update', title: 'Demo', goal: 'ship it' }))
  expect(titled).toContain('List: "Demo", goal: ship it')
  await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'claude', title: 'Small step', criteria: ['done'] }] })
  const done = text(
    await $.tool.call({ tool: 'mcp__todo__update', updates: [{ id: 'T1', status: 'done', check: [{ n: 1, state: 'pass', evidence: 'ok' }] }] }),
  )
  expect(done).toContain('T1 [claude/task done] Small step')
})
