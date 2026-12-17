// Self-update for a copy installed from a GitHub marketplace. Claude Code pulls
// plugin updates only when it starts, and /reload-plugins re-reads the copy
// already installed, so a chat that runs for days never sees a release. Open
// chats ask GitHub for the plugin's version on the default branch (once per
// half hour per machine, shared through $.store); when it is newer, one chat
// installs it with `claude plugin update` and each chat then reloads its
// plugins at its next idle moment, once per version.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'
import type { Upgrade } from '../types'

export const upgrade = atom({ plugin: 'todo', key: 'upgrade' } as const, { running: '', note: '', reloadedFor: '' } as Upgrade, { shape: 'upgrade-2' })

export const CHECK_MS = 30 * 60_000
const INSTALL_MS = 10 * 60_000
const RETRY_MS = 6 * 60 * 60_000
const KEY = 'selfUpdate'

type Seen = { latest?: string; checkedAt?: number; installing?: number; failed?: string; failedAt?: number }
export type Install = { plugins: string; marketplace: string; plugin: string }

/** a is a later version than b (major.minor.patch; anything after is ignored). */
export function newer(a: string, b: string): boolean {
  const p = (v: string) => (v.match(/\d+/g) ?? []).slice(0, 3).map(Number)
  const x = p(a)
  const y = p(b)
  for (let k = 0; k < 3; k++) if ((x[k] ?? 0) !== (y[k] ?? 0)) return (x[k] ?? 0) > (y[k] ?? 0)
  return false
}

/**
 * A copy Claude Code installed from a marketplace repository runs from
 * <plugins>/cache/<marketplace>/<plugin>/<version>; a folder marketplace's
 * plugin runs from the folder itself, which is left alone.
 */
export function installOf(root: string): Install | undefined {
  const m = /^(.+)\/cache\/([^/]+)\/([^/]+)\/[^/]+\/?$/.exec(root)
  return m ? { plugins: m[1]!, marketplace: m[2]!, plugin: m[3]! } : undefined
}

async function json($: EngineInterface, path: string): Promise<any> {
  try {
    return JSON.parse(await $.fs.read(path))
  } catch {
    return undefined
  }
}

/**
 * The raw URL of the plugin's manifest on GitHub, from the marketplace's
 * source in known_marketplaces.json and the plugin's entry in its
 * marketplace.json; undefined for any other source.
 */
export function rawManifestUrl(src: any, entry: any): string | undefined {
  let repo: string | undefined
  if (src?.source === 'github' && typeof src.repo === 'string') repo = src.repo
  else if (src?.source === 'git' && typeof src.url === 'string') repo = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(src.url)?.[1]
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return undefined
  if (entry && typeof entry.source !== 'string') return undefined
  const ref = typeof src.ref === 'string' && src.ref ? src.ref : 'HEAD'
  const sub = typeof entry?.source === 'string' ? entry.source.replace(/^\.\/?/, '').replace(/\/$/, '') : ''
  return `https://raw.githubusercontent.com/${repo}/${ref}/${sub ? `${sub}/` : ''}.claude-plugin/plugin.json`
}

async function manifestUrl($: EngineInterface, i: Install): Promise<string | undefined> {
  const src = (await json($, `${i.plugins}/known_marketplaces.json`))?.[i.marketplace]?.source
  const entries = (await json($, `${i.plugins}/marketplaces/${i.marketplace}/.claude-plugin/marketplace.json`))?.plugins
  return rawManifestUrl(src, Array.isArray(entries) ? entries.find((p: any) => p?.name === i.plugin) : undefined)
}

async function installedVersion($: EngineInterface, i: Install): Promise<string> {
  const rows = (await json($, `${i.plugins}/installed_plugins.json`))?.plugins?.[`${i.plugin}@${i.marketplace}`]
  const row = Array.isArray(rows) ? (rows.find((r: any) => r?.scope === 'user') ?? rows[0]) : undefined
  return typeof row?.version === 'string' ? row.version : ''
}

async function seen($: EngineInterface): Promise<Seen> {
  return ((await $.store.get(KEY)) ?? {}) as Seen
}

async function note($: EngineInterface, patch: Seen) {
  await $.store.set(KEY, { ...(await seen($)), ...patch })
}

export type Step = 'none' | 'install' | 'wait' | 'reload' | 'stuck'

/**
 * What a pass does: nothing (up to date), install the latest, wait (another
 * chat is installing it, a failed install is resting, or this chat is busy),
 * reload this chat's plugins, or say once that a reload left it on the old copy.
 */
export function step(o: { running: string; latest?: string; installed: string; seen: Seen; now: number; reloadedFor: string; idle: boolean }): Step {
  if (!o.latest || !newer(o.latest, o.running)) return 'none'
  if (newer(o.latest, o.installed)) {
    if (o.seen.installing && o.now - o.seen.installing < INSTALL_MS) return 'wait'
    if (o.seen.failed === o.latest && o.now - (o.seen.failedAt ?? 0) < RETRY_MS) return 'wait'
    return 'install'
  }
  if (o.reloadedFor === o.latest) return 'stuck'
  return o.idle ? 'reload' : 'wait'
}

export const checkDue = (seen: Seen, now: number) => !seen.checkedAt || now - seen.checkedAt >= CHECK_MS

/** The version this chat runs, for the pane; any install reads it, a folder one too. */
export async function showVersion($: EngineInterface) {
  const running = String((await json($, `${$.plugin.root}/.claude-plugin/plugin.json`))?.version ?? '')
  await update($, upgrade, u => ({ ...u, running }))
}

async function shown($: EngineInterface, note: string) {
  if ((await read($, upgrade)).note !== note) await update($, upgrade, u => ({ ...u, note }))
}

/** The pane's version line: `todo 0.7.1`, and what self-update is doing. */
export async function versionLine($: EngineInterface): Promise<string> {
  const u = await read($, upgrade)
  return u.running ? `todo ${u.running}${u.note ? ` · ${u.note}` : ''}` : ''
}

let reloadWhenIdle = false
let stuckSaid = false
export const reloadPending = () => reloadWhenIdle

/**
 * One pass: learn the latest version (at most every CHECK_MS on the machine),
 * install it if no chat has, and reload this chat's plugins when it is idle.
 * `say` shows a line to the person.
 */
export async function selfUpdate($: EngineInterface, say: (text: string) => void): Promise<void> {
  const root = $.plugin.root
  const i = installOf(root)
  if (!i) return
  const running = String((await json($, `${root}/.claude-plugin/plugin.json`))?.version ?? '')
  if (!running) return
  const now = await $.clock.now()
  if (checkDue(await seen($), now)) {
    const url = await manifestUrl($, i)
    if (!url) return
    const r = await $.http.fetch(url, { timeoutMs: 20_000 }).catch(() => undefined)
    let latest = ''
    try {
      latest = r?.ok ? String(JSON.parse(r.text)?.version ?? '') : ''
    } catch {}
    await note($, { checkedAt: now, ...(latest ? { latest } : {}) })
  }
  const state = async () => {
    const s = await seen($)
    const idle = ((await $.session.info().catch(() => undefined))?.state?.status ?? 'idle') === 'idle'
    return { running, latest: s.latest, installed: await installedVersion($, i), seen: s, now, reloadedFor: (await read($, upgrade)).reloadedFor, idle }
  }
  let o = await state()
  let what = step(o)
  if (what === 'install') {
    await shown($, `installing ${o.latest}`)
    await note($, { installing: now })
    // The running binary, unless an update of Claude Code has removed it since.
    const exec = await $.env.get('CLAUDE_CODE_EXECPATH')
    const bin = exec && (await $.fs.stat(exec).then(() => true, () => false)) ? exec : 'claude'
    let err = ''
    for (const argv of [
      [bin, 'plugin', 'marketplace', 'update', i.marketplace],
      [bin, 'plugin', 'update', `${i.plugin}@${i.marketplace}`],
    ]) {
      const r = await $.process.run(argv, { timeoutMs: 180_000 }).catch(e => ({ exitCode: -1, stdout: '', stderr: String(e) }))
      if (r.exitCode !== 0) err = (r.stderr || r.stdout).trim().split('\n').pop() ?? ''
    }
    await note($, { installing: 0 })
    o = await state()
    if (o.latest && newer(o.latest, o.installed)) {
      await note($, { failed: o.latest, failedAt: now })
      await shown($, `${o.latest} failed to install`)
      say(`todo ${o.latest} is out, but installing it failed${err ? ` (${err})` : ''}: run claude plugin update ${i.plugin}@${i.marketplace}`)
      return
    }
    what = step(o)
  }
  reloadWhenIdle = what === 'wait' && !o.idle && !!o.latest && !newer(o.latest, o.installed)
  await shown(
    $,
    what === 'none'
      ? ''
      : what === 'stuck'
        ? `${o.latest} installed: restart Claude Code to use it`
        : reloadWhenIdle || what === 'reload'
          ? `${o.latest} installed: reloads when idle`
          : o.seen.failed === o.latest
            ? `${o.latest} failed to install`
            : `${o.latest} being installed`,
  )
  if (what === 'stuck' && !stuckSaid) {
    stuckSaid = true
    say(`todo ${o.latest} is installed, but this chat still runs ${running}: restart Claude Code to use it`)
  }
  if (what !== 'reload' || !o.latest) return
  await update($, upgrade, () => ({ reloadedFor: o.latest ?? '' }))
  say(`todo ${o.latest} installed: reloading plugins`)
  await $.command.run({ command: 'reload-plugins' })
}
