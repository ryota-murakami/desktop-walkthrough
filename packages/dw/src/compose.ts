import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import path from 'node:path'

import { COMMANDS } from './commands.ts'
import type { Dw } from './dw.ts'
import { contained } from './exit.ts'

/**
 * Runs another command of `dw` as a part of this one and gives its status; what it prints goes where this one's goes.
 *
 * A command that is in TypeScript runs in this process, as a function call: this call's demonstration, gate and locks hold
 * for it. One that is still in bash runs as a program of its own. Called by the commands that are made of others: dw act
 * shows the Explainer, a Pause is a page and a Note.
 *
 * @param options.quiet - Its standard output goes nowhere. What it complains about still reaches the agent.
 */
export async function runCommand(
  dw: Dw,
  name: string,
  args: string[],
  options: { quiet?: boolean } = {},
): Promise<number> {
  const command = COMMANDS[name]
  if (command) {
    const part = options.quiet ? { ...dw, out: () => {} } : dw
    return contained(() => command.run(part, args), dw.err)
  }
  const program = path.join(dw.paths.plugin, 'scripts/dw')
  const stdout = options.quiet ? 'ignore' : 'inherit'
  const { status } = await dw.run(program, [name, ...args], { stdout })
  return status
}

/**
 * Starts a command of `dw` that goes on after this call has ended, in a process group of its own.
 *
 * It holds no stream of the caller: who reads this call's output, a hook of Claude Code for one, is not kept waiting.
 * Called by dw build --background, and by dw go for its checks.
 *
 * @param log - The file that takes what it prints; left out, nothing is kept.
 */
export function startBehind(dw: Dw, args: readonly string[], log?: string): void {
  const output = log === undefined ? 'ignore' : openSync(log, 'w')
  const child = spawn(path.join(dw.paths.plugin, 'scripts/dw'), args, {
    detached: true,
    stdio: ['ignore', output, output],
    env: dw.env as NodeJS.ProcessEnv,
  })
  if (typeof output === 'number') closeSync(output)
  // Without a program there is nothing to wait for: what it had to do stays undone, and its report never comes
  child.on('error', () => {})
  child.unref()
}
