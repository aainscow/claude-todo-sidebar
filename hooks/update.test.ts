import { expect, test } from 'claude-code/testing'

import { CHECK_MS, checkDue, installOf, newer, rawManifestUrl, step } from './update'

const P = '/home/me/.claude/plugins'
const NOW = Date.parse('2026-12-17T10:00:00Z')
const base = { running: '0.6.4', latest: '0.6.5', installed: '0.6.4', seen: {}, now: NOW, reloadedFor: '', idle: true }

test('versions compare by number, and only a copy installed from a repository updates itself', () => {
  expect([newer('0.6.10', '0.6.9'), newer('0.6.4', '0.6.4'), newer('0.6.4', '1.0.0'), newer('1.0.0', '0.9.9')]).toEqual([true, false, false, true])
  expect(installOf(`${P}/cache/claude-todo-sidebar/todo/0.6.4`)).toEqual({ plugins: P, marketplace: 'claude-todo-sidebar', plugin: 'todo' })
  expect(installOf('/work/claude-plugins/todo')).toBeUndefined() // a folder marketplace: left alone
})

test("the version is read from the plugin's manifest on GitHub, for GitHub sources only", () => {
  const raw = 'https://raw.githubusercontent.com/aainscow/claude-todo-sidebar/HEAD/.claude-plugin/plugin.json'
  expect(rawManifestUrl({ source: 'github', repo: 'aainscow/claude-todo-sidebar' }, { name: 'todo', source: './' })).toBe(raw)
  expect(rawManifestUrl({ source: 'git', url: 'https://github.com/aainscow/claude-todo-sidebar.git' }, undefined)).toBe(raw)
  expect(rawManifestUrl({ source: 'github', repo: 'o/r', ref: 'v2' }, { source: './plugins/todo' })).toBe(
    'https://raw.githubusercontent.com/o/r/v2/plugins/todo/.claude-plugin/plugin.json',
  )
  expect(rawManifestUrl({ source: 'directory', path: '/work/claude-plugins/todo' }, undefined)).toBeUndefined()
  expect(rawManifestUrl({ source: 'github', repo: 'o/r' }, { source: { source: 'npm', package: 'x' } })).toBeUndefined()
})

test('GitHub is asked at most once per half hour on the machine', () => {
  expect(checkDue({}, NOW)).toBe(true)
  expect(checkDue({ checkedAt: NOW - CHECK_MS + 1 }, NOW)).toBe(false)
  expect(checkDue({ checkedAt: NOW - CHECK_MS }, NOW)).toBe(true)
})

test('a newer version is installed once, then each chat reloads when idle, once per version', () => {
  expect(step({ ...base, latest: '0.6.4' })).toBe('none')
  expect(step({ ...base, latest: undefined })).toBe('none')
  expect(step(base)).toBe('install')
  expect(step({ ...base, seen: { installing: NOW - 60_000 } })).toBe('wait') // another chat is on it
  expect(step({ ...base, seen: { installing: NOW - 11 * 60_000 } })).toBe('install') // that one died
  expect(step({ ...base, seen: { failed: '0.6.5', failedAt: NOW - 60 * 60_000 } })).toBe('wait')
  expect(step({ ...base, seen: { failed: '0.6.5', failedAt: NOW - 7 * 60 * 60_000 } })).toBe('install')
  expect(step({ ...base, installed: '0.6.5' })).toBe('reload') // another chat installed it
  expect(step({ ...base, installed: '0.6.5', idle: false })).toBe('wait') // reloads once idle
  expect(step({ ...base, installed: '0.6.5', reloadedFor: '0.6.5' })).toBe('stuck') // no reload loop
  expect(step({ ...base, running: '0.6.5', installed: '0.6.5', reloadedFor: '0.6.5' })).toBe('none')
})
