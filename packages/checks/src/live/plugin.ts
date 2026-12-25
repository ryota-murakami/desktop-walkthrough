import { chmodSync, cpSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { ROOT } from '../lib/root.ts'

/**
 * Makes a scratch copy of the plugin for a live check: the real Bridge (hooks/ without its tests), a stand-in for
 * scripts/dw, and an empty folder for the rule files. The list of them (scripts/rules) is the caller's to write.
 *
 * A live check asks a real, headless Claude Code session: it can act on nothing, as nothing else of dw is here.
 *
 * @param dw - The stand-in, whose `start` makes the session the owner of a walkthrough, as dw start records it: no HUD is
 *   built, nothing is drawn.
 */
export function makePlugin(plugin: string, dw: string): void {
  for (const folder of ['.claude-plugin', 'hooks', 'packages/protocol', 'scripts', 'rules-files']) {
    mkdirSync(path.join(plugin, folder), { recursive: true })
  }
  const hooks = readdirSync(path.join(ROOT, 'hooks')).filter(
    (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
  )
  const files = ['.claude-plugin/plugin.json', 'hooks/hooks.json', ...hooks.map((name) => `hooks/${name}`)]
  for (const file of files) cpSync(path.join(ROOT, file), path.join(plugin, file))
  cpSync(path.join(ROOT, 'packages/protocol/src'), path.join(plugin, 'packages/protocol/src'), {
    recursive: true,
  })
  writeFileSync(path.join(plugin, 'scripts/dw'), dw)
  chmodSync(path.join(plugin, 'scripts/dw'), 0o755)
}

/** A HUD that is alive for the Bridge: its heartbeat file, kept young until the function it gives is called. */
export function beat(state: string): () => void {
  const write = (): void => writeFileSync(path.join(state, 'hud.alive'), `${Math.floor(Date.now() / 1000)}\n`)
  write()
  const timer = setInterval(write, 1000)
  return () => clearInterval(timer)
}

/** The arguments that a headless session of both checks has: this plugin alone, and the Bash tool for its dw alone. */
export function sessionArguments(plugin: string, model: string, id: string): string[] {
  // No settings of the user's
  const loaded = ['--setting-sources', '', '--plugin-dir', plugin]
  // The session can read no file, whatever it tries
  const allowed = ['--tools', 'Bash', '--allowedTools', `Bash(${plugin}/scripts/dw:*)`]
  const output = ['--output-format', 'stream-json', '--verbose', '--no-session-persistence']
  return ['--model', model, ...loaded, ...allowed, '--session-id', id, ...output]
}

/** The checks of a run: a line for each thing looked at, and how many were not as they should be. */
export class Findings {
  failures = 0
  readonly say: (line: string) => void

  constructor(say: (line: string) => void) {
    this.say = say
  }

  held(what: string): void {
    this.say(`  ✓ ${what}`)
  }

  failed(what: string): void {
    this.say(`  ✗ ${what}`)
    this.failures++
  }

  /** Says the one sentence or the other. */
  check(holds: boolean, what: string, found: () => string): void {
    if (holds) this.held(what)
    else this.failed(found())
  }
}
