import path from 'node:path'

import type { Dw } from '../dw.ts'
import { hourMinute } from '../os/clock.ts'
import { isFile, readJson, readText } from '../os/files.ts'

/** One rule file of a walkthrough. */
export interface RuleFile {
  name: string
  file: string
}

/** The last hand-over of the rules, as a Bridge wrote it into bridge/rules.json. */
export interface HandOver {
  session: string
  state: string
  /** In ms since 1970 */
  at: number
  why: string
  files: number
  missing: string[]
  /** The plugin's folder that handed them over; undefined for a version from before issue 223 */
  root: unknown
}

/** The file that lists the rule files. */
export function rulesFile(dw: Dw): string {
  return path.join(dw.paths.plugin, 'scripts/rules')
}

/** The rule files in the order hooks/rules.ts hands them to the agent. */
export function rulesList(dw: Dw): RuleFile[] {
  const files: RuleFile[] = []
  for (const line of (readText(rulesFile(dw)) ?? '').split('\n')) {
    // A "#" begins a comment, at the start of a line or after a file
    const [name, file] = line
      .split('#', 1)[0]!
      .trim()
      .split(/[ \t]+/)
    if (!name || !file) continue
    files.push({ name, file: placeOf(dw, file) })
  }
  return files
}

function placeOf(dw: Dw, file: string): string {
  if (file.startsWith('~/')) return path.join(dw.env['HOME'] ?? '', file.slice(2))
  return path.isAbsolute(file) ? file : path.join(dw.paths.plugin, file)
}

/** The last hand-over, undefined when no Bridge has recorded one. */
export function lastHandOver(dw: Dw): HandOver | undefined {
  const value = readJson(path.join(dw.paths.bridge, 'rules.json'))
  if (typeof value !== 'object' || value === null) return undefined
  const { session, state, at, why, files, missing, root } = value as Record<string, unknown>
  if (typeof session !== 'string' || session === '') return undefined
  return {
    session,
    state: typeof state === 'string' ? state : '?',
    at: typeof at === 'number' ? at : 0,
    why: typeof why === 'string' ? why : '?',
    files: Array.isArray(files) ? files.length : 0,
    missing: Array.isArray(missing) ? missing.map(String) : [],
    root,
  }
}

/**
 * The line of dw start about the rules: who gives them to the agent, and when.
 *
 * Rules that the folder of another version than the Bridge's handed over do not count: the Bridge hands its own over
 * (issue 223). This `dw`'s folder says nothing, as the agent can still call an older version's after /reload-plugins.
 *
 * @param connected - A Bridge of this session answers.
 */
export function rulesLine(dw: Dw, connected: boolean, session: string): string {
  if (!isFile(rulesFile(dw)))
    return `rules:    the list of rule files is missing (${rulesFile(dw)}): dw doctor`
  const list = rulesList(dw)
  const names = list.map((rule) => rule.name).join(', ')
  if (!connected) {
    return `rules:    no bridge in this session, so nothing hands you the rules: before you act, run 'dw rules <name>' for each of: ${names}`
  }
  const state = readJson(path.join(dw.paths.bridge, 'state.json')) as
    { rules?: unknown; root?: unknown } | null | undefined
  // A Bridge from before this feature answers without handing rules over
  if (state?.rules !== true) {
    return `rules:    this session's bridge was loaded before the plugin handed the rules over, so nothing hands them to you: ask the user to run /reload-plugins and run dw go again, or run 'dw rules <name>' for each of: ${names}`
  }
  const last = lastHandOver(dw)
  const mine = last !== undefined && session !== '' && last.session === session
  if (mine && last.state === 'in force' && (last.root ?? null) === (state.root ?? null)) {
    return `rules:    in your conversation since ${hourMinute(last.at)} (${list.length} files): the plugin handed them to you`
  }
  return `rules:    the plugin hands them to you with its next message (${list.length} files): start nothing that acts in this call`
}
