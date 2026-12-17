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
function world(on: On, store: Record<string, unknown> = {}, turns = 0) {
  const files = new Map<string, { text: string; mtimeMs: number }>()
  const prompts: { text: string; context: readonly string[] }[] = []
  let tick = 1
  const clock = mock.clock(on, { now: Date.parse('2026-11-27T10:00:00Z') })
  on('store.get', (_, e) => ({ value: store[e.key] }))
  on('store.set', (_, e) => {
    store[e.key] = e.value
    return { value: undefined }
  })
  mock.env(on, { CLAUDE_TODO_DIR: '/data', HOME: '/home/me' })
  on('session.id', () => ({ value: 'S1' }))
  on('session.cwd', () => ({ value: '/work/proj' }))
  on('session.turns', () => ({ value: turns }))
  on('fs.stat', (_, e) => {
    const f = files.get(e.path)
    if (!f) throw new Error(`stat ${e.path} failed: ENOENT`)
    return { value: { kind: 'file', size: f.text.length, mtimeMs: f.mtimeMs, isLink: false } }
  })
  on('fs.read', (_, e) => {
    if (e.path.endsWith('/.claude-plugin/plugin.json')) return { value: JSON.stringify({ name: 'todo', version: '9.8.7' }) }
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
  expect((await ui.find({ key: 'body:T2' }))?.props.value).toBe('git push -f fork wip')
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
    items: [{ section: 'waiting', title: 'CI on PR 74028', who: 'Jenkins', refs: ['https://github.com/ceph/ceph/pull/74028'] }],
  })
  await $.prompt.submit({ text: 'what about #t1?', wait: false, origin: { kind: 'composer' } })
  const told = w.prompts.at(-1)?.context.join('\n') ?? ''
  expect(told).toContain('CI on PR 74028')
  expect(told).toContain('ceph/ceph#74028')
})

test('a change written by another process reaches Claude', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'waiting', title: 'nightly test run', who: 'CI lab' }] })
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

const COMPOSE = {
  model: 'm',
  promptModel: 'm',
  surfaces: ['terminal'],
  tools: [],
  outputStyle: null,
  traits: [],
} as const

type Composer = { prompt: { compose: (a: typeof COMPOSE) => Promise<{ sections: readonly { id: string; text: string }[] }> } }

async function protocol($: Composer) {
  const r = await $.prompt.compose(COMPOSE)
  return r.sections.find(x => x.id === 'todo:protocol')?.text ?? ''
}

test('waiting, external blockers and custom sections each have their place', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__todo__add',
    items: [
      { section: 'waiting', title: 'make check on PR 1', who: 'Jenkins' },
      { section: 'external', title: 'VPN down', who: 'IT helpdesk' },
    ],
  })
  const [wait, vpn] = w.db().items
  expect([wait.kind, wait.status]).toEqual(['wait', 'waiting'])
  expect([vpn.kind, vpn.status]).toEqual(['blocker', 'blocked'])

  const refused = text(await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'followups', title: 'tell Bob' }] }))
  expect(refused).toContain('no section "followups"')

  const made = text(await $.tool.call({ tool: 'mcp__todo__update', sections: [{ id: 'followups', title: 'Follow-ups' }] }))
  expect(made).toContain('followups ("Follow-ups")')
  expect(text(await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'followups', title: 'tell Bob' }] }))).toContain('Added: T3')
  expect(text(await $.tool.call({ tool: 'mcp__todo__update', sections: [{ id: 'followups', remove: true }] }))).toContain('still holds T3')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Waiting for/ }))?.text).toContain('Waiting for')
    expect((await ui.find({ type: 'Text', text: /Follow-ups/ }))?.text).toContain('Follow-ups')
    expect((await ui.find({ type: 'Text', text: /T2 VPN down/ }))?.props.color).toBe('error')
    expect((await ui.find({ type: 'Text', text: /T1 make check/ }))?.props.color).toBe('suggestion')
    await ui.unmount()
  }
})

test('guidance written in one chat reaches every chat, with its shared sections', async ($, on) => {
  const w = world(on)
  on('prompt.compose', () => ({ sections: [] }))
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  expect(await protocol($)).not.toContain('guidance for the to-do list')

  const saved = text(await $.tool.call({ tool: 'mcp__todo__guidance', add: ['Name the person on anything that waits on a human.'] }))
  expect(saved).toContain('G1: Name the person')
  expect(await protocol($)).toContain('G1: Name the person on anything that waits on a human.')

  // Another chat adds a rule and a shared section to the same file.
  const g = JSON.parse(w.files.get('/data/shared/guidance.json')!.text)
  g.rules.push({ id: 'G2', text: 'Keep review drafts in reviews.', added: '', from: 'other chat' })
  g.sections.push({ id: 'reviews', title: 'Review drafts' })
  g.nextId = 3
  w.files.set('/data/shared/guidance.json', { text: JSON.stringify(g), mtimeMs: 5000 })
  await w.clock.advance(3500)

  const now = await protocol($)
  expect(now).toContain('G2: Keep review drafts in reviews.')
  expect(now).toContain('reviews ("Review drafts")')
  expect(text(await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'reviews', title: 'PR 9 draft' }] }))).toContain('Added: T1')
  expect(text(await $.tool.call({ tool: 'mcp__todo__update', sections: [{ id: 'reviews', title: 'Mine' }] }))).toContain('shared by all chats')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /Review drafts/ }))?.text).toContain('Review drafts')
  expect((await ui.find({ type: 'Text', text: /Your guidance and pre-approvals \(all chats\)/ }))?.text).toContain('Your guidance')
  await ui.unmount()

  const reworded = text(await $.tool.call({ tool: 'mcp__todo__guidance', replace: [{ id: 'G2', text: 'Review drafts go in reviews.' }] }))
  expect(reworded).toContain('G2: Review drafts go in reviews.')

  expect(text(await $.tool.call({ tool: 'mcp__todo__guidance', remove: ['G1'] }))).not.toContain('G1:')
})

test('a file written before sections existed still loads', async ($, on) => {
  const w = world(on)
  w.files.set(FILE, {
    text: JSON.stringify({
      version: 1, session: 'S1', title: 'old', goal: '', cwd: '/w', nextId: 3, rev: 4, updated: '',
      items: [
        { id: 'T1', section: 'claude', kind: 'task', title: 'old task', status: 'doing', created: '', updated: '' },
        { id: 'T2', section: 'external', kind: 'blocker', title: 'old CI wait', status: 'waiting', created: '', updated: '' },
      ],
    }),
    mtimeMs: 7,
  })
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  const listed = text(await $.tool.call({ tool: 'mcp__todo__list' }))
  expect(listed).toContain('T1 [claude/task doing] old task')
  expect(listed).toContain('T2 [external/blocker waiting] old CI wait')
  expect(text(await $.tool.call({ tool: 'mcp__todo__update', updates: [{ id: 'T2', section: 'waiting' }] }))).toContain('T2 [waiting/wait waiting]')
})

test('a task held only by waits is grey; an approval or a stalled wait makes it red', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__todo__add',
    items: [
      { section: 'waiting', title: 'CI run', who: 'Jenkins' },
      { section: 'claude', title: 'Merge after CI', criteria: ['merged'], blockedBy: ['T1'] },
      { section: 'user', kind: 'approval', title: 'OK the merge', body: 'merge it' },
    ],
  })
  const color = async (re: RegExp) => {
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const c = (await ui.find({ type: 'Text', text: re }))?.props.color
    await ui.unmount()
    return c
  }
  expect(await color(/T2 Merge after CI/)).toBe('inactive')
  const listed = text(await $.tool.call({ tool: 'mcp__todo__list' }))
  expect(listed).toContain('waiting for T1')
  expect(listed).toContain('0 blocked')

  await $.tool.call({ tool: 'mcp__todo__update', updates: [{ id: 'T2', addBlockedBy: ['T3'] }] })
  expect(await color(/T2 Merge after CI/)).toBe('error')

  await $.tool.call({ tool: 'mcp__todo__update', updates: [{ id: 'T2', removeBlockedBy: ['T3'] }, { id: 'T1', status: 'blocked' }] })
  expect(await color(/T2 Merge after CI/)).toBe('error')
  expect(w.db().items[1].blockedBy).toEqual(['T1'])
})

test('a Claude task cannot wait on nothing, and Claude is stopped once from leaving one', async ($, on) => {
  const w = world(on)
  on('classic.Stop', () => ({}))
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'claude', title: 'Write the big refactor', criteria: ['done'] }] })

  const refused = text(await $.tool.call({ tool: 'mcp__todo__update', updates: [{ id: 'T1', status: 'waiting' }] }))
  expect(refused).toContain('T1 not set waiting: it names nothing it waits for')
  expect(w.db().items[0].status).toBe('todo')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /waits on nothing/ }))?.props.color).toBe('warning')
  await ui.unmount()

  const stop = await $.classic.Stop({ stop_hook_active: false })
  expect(stop.block).toContain('T1 Write the big refactor')
  expect((await $.classic.Stop({ stop_hook_active: true })).block).toBeUndefined()

  const asked = text(await $.tool.call({
    tool: 'mcp__todo__add',
    items: [{ section: 'user', kind: 'approval', title: 'Spend ~3h on the refactor now?', body: '3 hours, touches 40 files', blocks: ['T1'] }],
  }))
  expect(asked).not.toContain('wait on nothing')
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()
  expect(text(await $.tool.call({ tool: 'mcp__todo__update', updates: [{ id: 'T1', status: 'waiting' }] }))).not.toContain('Error')
})

test('a task queued after another is grey, red when the chain reaches a person, and a cycle is red', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__todo__add',
    items: [
      { section: 'claude', title: 'Step one', status: 'doing', criteria: ['a'] },
      { section: 'claude', title: 'Step two', criteria: ['b'], blockedBy: ['T1'] },
      { section: 'claude', title: 'Loop A', criteria: ['c'], blockedBy: ['T4'] },
      { section: 'claude', title: 'Loop B', criteria: ['d'], blockedBy: ['T3'] },
    ],
  })
  const color = async (re: RegExp) => {
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const c = (await ui.find({ type: 'Text', text: re }))?.props.color
    await ui.unmount()
    return c
  }
  expect(await color(/T2 Step two/)).toBe('inactive')
  expect(await color(/T3 Loop A/)).toBe('error')
  expect(await color(/T4 Loop B/)).toBe('error')

  await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'user', kind: 'approval', title: 'OK step one', body: 'x', blocks: ['T1'] }] })
  expect(await color(/T1 Step one/)).toBe('error')
  expect(await color(/T2 Step two/)).toBe('error')
})

test('a choice shows a few short options as buttons, and the pick reaches Claude', async ($, on) => {
  const w = world(on)
  on('prompt.compose', () => ({ sections: [] }))
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  expect(await protocol($)).toContain('Fewer options are better')
  expect(await protocol($)).toContain('one question per item')

  const add = async (item: Record<string, unknown>) => text(await $.tool.call({ tool: 'mcp__todo__add', items: [item] }))
  expect(await add({ section: 'user', title: 'Pick', options: ['A', 'B', 'C', 'D', 'E'] })).toContain('at most 4, and fewer is better')
  expect(await add({ section: 'user', title: 'Pick', options: ['Rebase onto main and force-push', 'Merge'] })).toContain('longer than 16 characters')
  expect(await add({ section: 'user', title: 'Pick', options: ['A'] })).toContain('at least 2 options')
  expect(await add({ section: 'claude', title: 'Pick', options: ['A', 'B'] })).toContain('options are for a choice in the user section')
  expect(await add({ section: 'user', kind: 'choice', title: 'Pick' })).toContain('a choice needs options')

  await add({ section: 'claude', title: 'Fix the flake', criteria: ['fixed'] })
  const added = await add({
    section: 'user',
    title: 'Which fix for the flake?',
    detail: 'A: revert 1234. B: raise the timeout. C: skip the test.',
    options: ['A', 'B', 'C'],
    blocks: ['T1'],
  })
  expect(added).toContain('Added: T2')
  expect(added).toContain('awaiting a choice] Which fix for the flake? — options: A | B | C')
  expect([w.db().items[1].kind, w.db().items[1].options]).toEqual(['choice', ['A', 'B', 'C']])

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /T1 Fix the flake/ }))?.props.color).toBe('error')
  await ui.press({ key: 'row:T2' })
  expect((await ui.find({ type: 'Text', text: /A: revert 1234/ }))?.text).toContain('C: skip the test')
  expect(await ui.find({ key: 'body:T2' })).toBeUndefined() // a question is no text to post: no edit box
  expect(await ui.find({ key: 'ok:T2' })).toBeUndefined()
  expect((await ui.find({ key: 'opt:T2:2' }))?.props.hotkey).toBe('c')
  expect((await ui.find({ key: 'compact' }))?.props.hotkey).toBeUndefined()
  await ui.press({ key: 'opt:T2:1' })
  await ui.unmount()
  expect([w.db().items[1].status, w.db().items[1].decision, w.db().items[1].choice]).toEqual(['done', 'chosen', 'B'])

  await w.clock.advance(2000)
  const told = w.prompts[0]?.text ?? ''
  expect(told).toContain('#T2 Which fix for the flake?: the person chose "B"')
  expect(told).toContain('T1 no longer blocked')

  const got = text(await $.tool.call({ tool: 'mcp__todo__get', ids: ['T2'] }))
  expect(got).toContain('decision: chosen "B"')
  expect(got).toContain('options (buttons): A | B | C')

  await $.tool.call({ tool: 'mcp__todo__update', updates: [{ id: 'T2', options: ['A', 'B'] }] })
  expect([w.db().items[1].status, w.db().items[1].choice]).toEqual(['todo', undefined])
  expect(text(await $.tool.call({ tool: 'mcp__todo__get', ids: ['T2'] }))).toContain('options changed; asks again')
})

test('option hotkeys leave next, prev, discuss and copy alone', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__todo__add',
    items: [{ section: 'user', title: 'Rebase now?', body: 'Rebase PR 9 on main', options: ['Yes', 'No', 'Not now'] }],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'row:T1' })
  const keys = await Promise.all([0, 1, 2].map(async k => (await ui.find({ key: `opt:T1:${k}` }))?.props.hotkey))
  expect(keys).toEqual(['s', 'o', 't'])
  expect((await ui.find({ key: 'next' }))?.props.hotkey).toBe('n')
  expect((await ui.find({ key: 'disc:T1' }))?.props.hotkey).toBe('d')
  await ui.unmount()
})

// The boxes from the top of a drawn tree down to the element keyed `key`.
function boxesAbove(tree: unknown, key: string): Record<string, unknown>[] | undefined {
  const node = tree as { type?: string; props?: Record<string, unknown>; children?: unknown[] }
  if (!node || typeof node !== 'object') return undefined
  if (node.props?.key === key) return []
  for (const kid of node.children ?? []) {
    const below = boxesAbove(kid, key)
    if (below) return node.type === 'Box' ? [node.props ?? {}, ...below] : below
  }
  return undefined
}

test('the Discuss field is not in an indented box, which a narrow pane draws as one cut-off line', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'user', kind: 'approval', title: 'Post it', body: 'LGTM' }] })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, bodyColumns: 64 } })
  await ui.press({ key: 'row:T1' })
  await ui.press({ key: 'disc:T1' })
  const boxes = boxesAbove(await ui.drawn(), 'say:T1')
  expect(boxes?.length).toBeGreaterThan(0)
  for (const b of boxes ?? []) {
    expect([b.paddingLeft, b.paddingX, b.padding, b.marginLeft, b.marginX, b.margin].filter(x => x)).toEqual([])
  }
  await ui.unmount()
})

test('Yes, always approves and records a pre-approval every chat reads; only the person grants one, and Revoke ends it', async ($, on) => {
  const w = world(on)
  on('prompt.compose', () => ({ sections: [] }))
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  expect(await protocol($)).toContain('set always to a short general description')
  await $.tool.call({
    tool: 'mcp__todo__add',
    items: [
      { section: 'claude', title: 'Ship 0.5.0', criteria: ['pushed'] },
      { section: 'user', kind: 'approval', title: 'OK to push 0.5.0', body: 'git push origin main', always: "push the todo plugin's main branch to its GitHub repo", blocks: ['T1'] },
    ],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'row:T2' })
  expect((await ui.find({ key: 'always:T2' }))?.props.hotkey).toBe('a')
  expect((await ui.find({ type: 'Text', text: /Yes, always also pre-approves/ }))?.text).toContain("push the todo plugin's main branch")
  await ui.press({ key: 'always:T2' })
  await ui.unmount()

  const item = w.db().items[1]
  expect([item.status, item.decision, item.granted]).toEqual(['done', 'approved', 'P1'])
  const g = JSON.parse(w.files.get('/data/shared/guidance.json')!.text)
  expect(g.approvals).toEqual([expect.objectContaining({ id: 'P1', text: "push the todo plugin's main branch to its GitHub repo" })])
  await w.clock.advance(2000)
  const told = w.prompts[0]?.text ?? ''
  expect(told).toContain("pre-approved actions of this kind in every chat from now on as P1")
  expect(told).toContain('T1 no longer blocked')
  expect(await protocol($)).toContain("- P1: push the todo plugin's main branch to its GitHub repo")

  // No tool input adds or widens one.
  const tried = text(await $.tool.call({ tool: 'mcp__todo__guidance', replace: [{ id: 'P1', text: 'push anything anywhere' }], approvals: [{ id: 'P2', text: 'delete branches' }] }))
  expect(tried).toContain('Error')
  expect(JSON.parse(w.files.get('/data/shared/guidance.json')!.text).approvals.map((a: { text: string }) => a.text)).toEqual([
    "push the todo plugin's main branch to its GitHub repo",
  ])

  // Another chat grants P2: this chat hears of it with its next to-do call, once.
  const g2 = JSON.parse(w.files.get('/data/shared/guidance.json')!.text)
  g2.approvals.push({ id: 'P2', text: 'post (claude response) replies on my own PRs', added: '', from: 'other chat' })
  g2.nextApproval = 3
  w.files.set('/data/shared/guidance.json', { text: JSON.stringify(g2), mtimeMs: 9000 })
  await w.clock.advance(3500)
  const heard = text(await $.tool.call({ tool: 'mcp__todo__list' }))
  expect(heard).toContain('these are the ones in force now')
  expect(heard).toContain('- P2: post (claude response) replies on my own PRs')
  expect(text(await $.tool.call({ tool: 'mcp__todo__list' }))).not.toContain('in force now')

  // Revoke in the pane.
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.press({ key: 'fold:guidance' })
  expect((await pane.find({ type: 'Text', text: /P1 push the todo plugin/ }))?.text).toContain('P1')
  await pane.press({ key: 'revoke:P1' })
  await pane.unmount()
  expect(JSON.parse(w.files.get('/data/shared/guidance.json')!.text).approvals.map((a: { id: string }) => a.id)).toEqual(['P2'])
  const after = text(await $.tool.call({ tool: 'mcp__todo__list' }))
  expect(after).toContain('any other you were told of is revoked')
  expect(after).not.toContain('- P1:')
})

test("Won't do drops the item, and what waits on it stays red until Claude replans", async ($, on) => {
  const w = world(on)
  on('classic.Stop', () => ({}))
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__todo__add',
    items: [
      { section: 'claude', title: 'Post the release note', criteria: ['posted'] },
      { section: 'user', kind: 'approval', title: 'OK to post on the list', body: 'the note', blocks: ['T1'] },
      { section: 'user', kind: 'action', title: 'Rotate the token' },
      { section: 'user', kind: 'choice', title: 'Which branch?', body: 'Which?', options: ['Wip', 'Main'] },
    ],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const id of ['T3', 'T4']) {
    await ui.press({ key: `row:${id}` })
    expect((await ui.find({ key: `no:${id}` }))?.props.hotkey).toBe('w')
  }
  expect((await ui.find({ key: 'opt:T4:0' }))?.props.hotkey).toBe('i') // w stays Won't do
  await ui.press({ key: 'row:T2' })
  await ui.press({ key: 'no:T2' })
  expect((await ui.find({ type: 'Text', text: /T1 Post the release note/ }))?.props.color).toBe('error')
  await ui.unmount()

  const t2 = w.db().items[1]
  expect([t2.status, t2.decision]).toEqual(['dropped', 'declined'])
  await w.clock.advance(2000)
  const told = w.prompts[0]?.text ?? ''
  expect(told).toContain("won't do this")
  expect(told).toContain('Find another way')
  expect(told).toContain('T1 still name it')
  expect(told).not.toContain('no longer blocked')
  expect(text(await $.tool.call({ tool: 'mcp__todo__list' }))).toContain("blocked by T2 (won't do)")

  const stop = await $.classic.Stop({ stop_hook_active: false })
  expect(stop.block).toContain("These still wait on something the person won't do")
  expect(stop.block).toContain('T1 Post the release note (waits on T2)')

  // Claude finds another way: T1 no longer names T2.
  await $.tool.call({ tool: 'mcp__todo__update', updates: [{ id: 'T1', removeBlockedBy: ['T2'], status: 'doing', note: 'link it from the README instead' }] })
  expect((await $.classic.Stop({ stop_hook_active: false })).block ?? '').not.toContain("won't do")

  // Reopened, it asks again.
  const again = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await again.press({ key: 'fold:done' })
  await again.press({ key: 're:T2' }) // T2 is still the open item
  await again.unmount()
  expect([w.db().items[1].status, w.db().items[1].decision]).toEqual(['todo', undefined])
})

test('compact view is per chat, its rows open the full view, and a compact saved by an earlier version is ignored', async ($, on) => {
  // What 0.4.0 and 0.5.0 saved for every chat after one press of c or [–].
  const store: Record<string, unknown> = { prefs: { folded: ['done', 'guidance'], compact: true } }
  world(on, store)
  await $.session.start({ cwd: '/work/proj', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'user', kind: 'approval', title: 'OK to push', body: 'git push' }] })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'row:T1' })
  expect(await ui.find({ key: 'ok:T1' })).toBeTruthy()

  await ui.press({ key: 'fold:claude' })
  await ui.press({ key: 'compact' })
  const prefs = store.prefs as { folded?: string[]; compact?: boolean }
  expect(prefs.folded).toEqual(['done', 'guidance', 'claude'])
  expect(prefs.compact).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /Compact view/ }))?.text).toContain('click a row')
  expect(await ui.find({ key: 'ok:T1' })).toBeUndefined()
  await ui.press({ key: 'g:T1' })
  expect(await ui.find({ key: 'ok:T1' })).toBeTruthy()
  await ui.unmount()
})

test("an open item's text is edited in place, flush left; a saved edit goes to Claude for review and the item stays open", async ($, on) => {
  const w = world(on)
  on('prompt.compose', () => ({ sections: [] }))
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  expect(await protocol($)).toContain('An edit comes to you for review')
  await $.tool.call({
    tool: 'mcp__todo__add',
    items: [
      { section: 'user', kind: 'approval', title: 'OK to post the tracker update', body: 'Fixed in PR 1.' },
      { section: 'claude', title: 'Draft the reply', criteria: ['drafted'], detail: 'Thanks, will do.' },
      { section: 'user', kind: 'choice', title: 'Which?', body: 'Pick', options: ['Edit it', 'Keep'] },
      { section: 'user', kind: 'action', title: 'Send the mail', body: 'Hi all,' },
    ],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'row:T1' })
  expect((await ui.find({ key: 'body:T1' }))?.props.value).toBe('Fixed in PR 1.')
  expect((await ui.find({ key: 'edit:T1' }))?.props.hotkey).toBe('e')
  await ui.press({ key: 'edit:T1' })
  expect(await ui.find({ key: 'text:T1' })).toBeUndefined() // no second field: the box is the field
  await ui.input({ key: 'body:T1', text: 'Fixed in PR 1, backported in PR 2.\nThanks to Bill.' })
  expect((await ui.find({ key: 'body:T1' }))?.props.value).toBe('Fixed in PR 1, backported in PR 2.\nThanks to Bill.')

  await ui.press({ key: 'row:T2' })
  await ui.press({ key: 'edit:T2' })
  expect((await ui.find({ key: 'text:T2' }))?.props.value).toBe('Thanks, will do.')
  await ui.input({ key: 'text:T2', text: 'Thanks, will do.' }) // unchanged: nothing recorded
  await ui.press({ key: 'row:T3' })
  expect((await ui.find({ key: 'opt:T3:0' }))?.props.hotkey).toBe('i') // e stays Edit
  await ui.unmount()

  expect(w.db().items[0].body).toBe('Fixed in PR 1, backported in PR 2.\nThanks to Bill.')
  expect(w.db().items[0].status).toBe('todo')
  expect(w.db().items[1].log).toHaveLength(1)
  await w.clock.advance(3000)
  const told = w.prompts[0]?.text ?? ''
  expect(told).toContain('the person edited the text (Edit); review their version')
  expect(told).toContain('still waits for their answer')
  expect(told).toContain('backported in PR 2.\nThanks to Bill.')
  expect(told).not.toContain('#T2')

  // A done item's text is plain text, not a field.
  await $.tool.call({ tool: 'mcp__todo__update', updates: [{ id: 'T4', status: 'done' }] })
  const after = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await after.press({ key: 'fold:done' })
  await after.press({ key: 'row:T4' })
  expect(await after.find({ key: 'body:T4' })).toBeUndefined()
  expect((await after.find({ type: 'Text', text: /^Hi all,$/ }))?.text).toBe('Hi all,')
  await after.unmount()
})

test("the text box is as tall as its text at the pane's width", async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  const long = ['Hello list,', ...Array.from({ length: 36 }, (_, n) => (n % 3 ? 'short line' : 'x'.repeat(100))), 'Thanks']
  await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'user', kind: 'approval', title: 'OK to mail the list', body: long.join('\n') }] })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' }) // 60 columns
  await ui.press({ key: 'row:T1' })
  // 38 lines, 12 of them two rows wide at 60 columns, and a spare row.
  expect((await ui.find({ key: 'body:T1' }))?.props.rows).toBe(38 + 12 + 1)
  await ui.unmount()
})

test('body is only word-for-word text; what Claude will do is detail, and revising it asks again', async ($, on) => {
  const w = world(on)
  on('prompt.compose', () => ({ sections: [] }))
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  const p = await protocol($)
  expect(p).toContain('body is only for text that goes out word for word')
  expect(p).toContain('saying in detail exactly what you will do')
  await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'user', kind: 'approval', title: 'OK to push', detail: 'git push origin main' }] })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'row:T1' })
  expect(await ui.find({ key: 'body:T1' })).toBeUndefined()
  await ui.press({ key: 'disc:T1' })
  await ui.input({ key: 'say:T1', text: 'push to the fork instead' })
  await ui.press({ key: 'edit:T1' }) // no text to post: Edit opens the detail
  expect((await ui.find({ key: 'text:T1' }))?.props.value).toBe('git push origin main')
  await ui.unmount()
  expect(w.db().items[0].decision).toBe('discuss')
  const r = text(await $.tool.call({ tool: 'mcp__todo__update', updates: [{ id: 'T1', detail: 'git push fork main' }] }))
  expect(r).not.toContain('no detail')
  expect(w.db().items[0].decision).toBeUndefined()
  expect(JSON.stringify(w.db().items[0].log)).toContain('revised; asks again')
})

test('instructions that changed since a chat started reach it once; a new chat is not told again', async ($, on) => {
  const w = world(on, {}, 3) // a chat already under way when this version loaded
  on('prompt.compose', () => ({ sections: [] }))
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  const say = async (t: string) => {
    await $.prompt.submit({ text: t, wait: false, origin: { kind: 'composer' } })
    return w.prompts.at(-1)?.context.join('\n') ?? ''
  }
  const first = await say('hi')
  expect(first).toContain("The to-do pane's instructions changed since this chat started")
  expect(first).toContain('body is only for text that goes out word for word')
  expect(await say('again')).not.toContain('instructions changed')

  const r = text(await $.tool.call({ tool: 'mcp__todo__guidance', add: ['Keep titles short.'] }))
  const next = await say('and now')
  const both = r + next
  expect(both).toContain("The person's to-do guidance changed since this chat started")
  expect(both.split('Keep titles short.').length - 1).toBeGreaterThan(0)
  expect(await say('once more')).not.toContain('guidance changed')
})

test('a new chat is sent no notice of instructions its system prompt already has', async ($, on) => {
  const w = world(on, {}, 0)
  on('prompt.compose', () => ({ sections: [] }))
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  expect(w.prompts.at(-1)?.context.join('\n') ?? '').not.toContain('changed since this chat started')
})

test('the text box is shaded in a terminal, and a plain text box in the apps', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'user', kind: 'approval', title: 'OK to post', detail: 'Post this on PR 9', body: 'Looks good to me.' }] })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    if (surface === 'terminal') await ui.press({ key: 'row:T1' }) // stays selected for the next mount
    expect((await ui.find({ key: 'bb:T1' }))?.props.backgroundColor).toBe(surface === 'terminal' ? 'subtle' : undefined)
    expect((await ui.find({ key: 'body:T1' }))?.props.value).toBe('Looks good to me.')
    await ui.unmount()
  }
})

test("the pane shows the plugin's version", async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__todo__add', items: [{ section: 'claude', title: 'Fix it', criteria: ['fixed'] }] })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^todo \d/ }))?.text).toBe('todo 9.8.7')
    await ui.unmount()
  }
})
