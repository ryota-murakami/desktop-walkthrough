import { mkdirSync } from 'node:fs'
import { constants } from 'node:os'
import path from 'node:path'

import { type Command, COMMANDS, isCommand } from './commands.ts'
import type { Dw } from './dw.ts'
import { Exit } from './exit.ts'
import { works } from './os/files.ts'
import { ACT_FORM, checkDemonstration } from './session/demonstration.ts'
import { yieldToUser } from './session/gate.ts'
import { goNotice } from './session/notices.ts'
import { noteOwner, refuseAnotherSession } from './session/owner.ts'
import { panelOf } from './session/panel.ts'
import { stopGate } from './session/stop.ts'
import { sayChangedSurfaces } from './session/surfaces.ts'
import { timingCommandBegin, timingCommandEnd } from './session/timing.ts'
import { USAGE } from './usage.ts'

/** Commands that start a walkthrough, or run outside one: they open a log of their own and take the walkthrough over. */
const STARTS = new Set(['start', 'resume', 'go', 'build'])

/** The internal form with which packages/debug looks at the demonstration again. */
const CHECK_DEMONSTRATION = '--check-demonstration'

/** Signals that end a call. Its clean-up runs first. */
const ENDING_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const

/**
 * Runs one call of `dw` from its arguments to its exit status, clean-up included.
 *
 * The order is that of every command: the owner of the walkthrough, the timing log, what dw go left to say, the
 * demonstration, then the command. Called once, by cli.ts.
 */
export async function runCall(dw: Dw, argv: string[]): Promise<number> {
  const [name = '', ...args] = argv
  let isOver = false
  const signal = new Promise<number>((resolve) => {
    for (const one of ENDING_SIGNALS) {
      // For every one that comes: a second TERM must not cut the clean-up off
      process.on(one, () => {
        // Once the command is over, its clean-up runs and has to come to its end
        dw.call.ending ||= !isOver
        resolve(128 + constants.signals[one])
      })
    }
  })
  dw.onExit(() => timingCommandEnd(dw))
  const status = await Promise.race([dispatch(dw, name, args), signal])
  isOver = true
  // The last thing that was set up goes first. One that fails holds up none of the others
  while (dw.cleanups.length > 0) {
    try {
      await dw.cleanups.pop()?.(status)
    } catch {
      // The status is the command's
    }
  }
  return status
}

async function dispatch(dw: Dw, name: string, args: string[]): Promise<number> {
  try {
    if (name === CHECK_DEMONSTRATION) return checkAgain(dw)
    if (!isCommand(name)) {
      // Before any state is made or a command is logged
      dw.out(USAGE)
      return 2
    }
    const command: Command = COMMANDS[name]
    const { bridge, home } = dw.paths
    for (const folder of [bridge, path.join(home, 'bin'), path.join(home, 'term')]) {
      // A command that only reads goes on without them; one that writes there says itself that it cannot
      works(() => mkdirSync(folder, { recursive: true }))
    }
    if (!STARTS.has(name)) {
      // Before anything below takes its time: another session's dw go in between is then told by dw explain
      dw.call.panelAtBegin = panelOf(dw)
      // A call of a session that does not own the walkthrough ends before anything: no mark in its log, no notice taken
      refuseAnotherSession(dw, name, command.access?.(args) ?? 'changes', armsStep(name, args))
      await noteOwner(dw)
      timingCommandBegin(dw)
      await goNotice(dw, name)
      // An ending walkthrough shows nothing more
      if (name !== 'end' && name !== 'clear') sayChangedSurfaces(dw)
    }
    await checkDemonstration(dw, (await command.demonstration?.(dw, args)) ?? 'none')
    return await command.run(dw, args)
  } catch (error) {
    if (error instanceof Exit) {
      if (error.message !== '') dw.err(`${error.message}\n`)
      return mistake(name, error.status)
    }
    // A file that cannot be written, for one: the agent reads one line, and the clean-up of the call still runs
    dw.err(`dw: ${name} could not go on: ${error instanceof Error ? error.message : String(error)}\n`)
    return mistake(name, 1)
  }
}

/**
 * The status of a call that ended before its answer: 1 of dw ask and dw wait-user is the user's second answer and nothing
 * else, as the agent goes on by it (issue 354). What went wrong before that ends with 2.
 */
const mistake = (name: string, status: number): number =>
  status === 1 && (name === 'ask' || name === 'wait-user') ? 2 : status

/**
 * Looks at the demonstration again for packages/debug, after it waited for the IDE or for Chrome: 0 while the one that dw
 * debug began in is still on, else 75, or 130 for Stop.
 *
 * A newer request is never taken for that one. Outside the timing log: this is a part of the command that goes on.
 */
function checkAgain(dw: Dw): number {
  dw.call.demonstration = dw.env['DW_DEBUG_DEMONSTRATION'] ?? ''
  if (dw.call.demonstration === '') {
    stopGate(dw)
    throw new Exit(75, `dw: outside a demonstration. First run ${ACT_FORM}`)
  }
  yieldToUser(dw)
  return 0
}

/** Whether a Dialog is asked to run a step at 次へ. --ok, --no and --button take a value, which may read like an option. */
function armsStep(name: string, args: string[]): boolean {
  if (name !== 'wait-user') return false
  for (let at = 0; at < args.length; at++) {
    if (args[at] === '--then') return true
    if (['--ok', '--no', '--button'].includes(args[at]!)) at++
  }
  return false
}
