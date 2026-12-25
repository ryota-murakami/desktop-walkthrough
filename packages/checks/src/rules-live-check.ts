import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { onPath } from './gui/check.ts'
import { ending } from './gui/ending.ts'
import { complain, print } from './gui/print.ts'
import { start, UsageError } from './lib/command.ts'
import { cleaningUp, endedBySignals } from './lib/signals.ts'
import { Findings } from './live/plugin.ts'
import { handOver, holdBeforeTheRules } from './live/rules.ts'

const USAGE = `rules-live-check — a real Claude Code session is handed the rules of a walkthrough by the plugin (issue 101).

Why it exists: the hooks' tests prove that the Bridge appends the rules message; only a real session proves that
the model then has it, whole. A headless session (claude -p) loads a scratch copy of this plugin's Bridge, runs
one command that makes it the owner of a walkthrough (a stand-in for dw start: no HUD is built, nothing is drawn),
and is asked for three random words this script wrote into the rule files: in the middle of the first, in the
middle of a middle one, at the end of the last. It can read no file, so it has the words only when the whole
message reached it. A second kind of run, with a list of one short file, shows what the message costs in time.

Then the hold, on five more sessions: a command that acts runs only once the model was sent the rules. The
stand-in for dw writes each call into a log and acts on nothing, so the log says which calls ran:
  1. dw start with an action in one call is refused, and neither runs
  2. the owner's first command that acts is refused once, the rules arrive, and the command then runs
  3. a session that owns no walkthrough is neither refused nor handed anything
  4. dw say and dw end run before the rules were sent
  5. the usual order (dw start in a call of its own, then a command that acts): nothing is refused

Asks a model (the session's own account), so it is run by hand: scripts/check does not run it.

Usage: scripts/rules-live-check [--model MODEL] [--runs N] [--no-hold] [--keep]
  --model MODEL   the session's model (default: sonnet)
  --runs N        how many sessions of each kind for the hand-over (default: 1); the times are printed for each
  --no-hold       the hand-over alone, without the five sessions of the hold
  --keep          keep the scratch folder (its path is printed) to read the sessions' output
Exit: 0 every session did what its line above says; 1 otherwise; 2 usage.
`

/** What the arguments ask for. */
interface Asked {
  model: string
  runs: number
  hold: boolean
  keep: boolean
}

function read(args: string[]): Asked {
  const asked: Asked = { model: 'sonnet', runs: 1, hold: true, keep: false }
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '--model') asked.model = args[++at] || refuse("--model takes a model's name")
    else if (word === '--runs') {
      // 0 in any spelling (00) runs no session, and a run of none would say that every session passed
      const runs = args[++at] ?? ''
      asked.runs =
        /^[0-9]+$/.test(runs) && Number(runs) >= 1 ? Number(runs) : refuse('--runs takes a number from 1')
    } else if (word === '--no-hold') asked.hold = false
    else if (word === '--keep') asked.keep = true
    else refuse(`unknown argument: ${word}`)
  }
  return asked
}

function refuse(why: string): never {
  throw new UsageError(why)
}

async function rulesLiveCheck(args: string[]): Promise<number> {
  const asked = read(args)
  if (onPath('claude') === undefined) {
    complain('rules-live-check: claude is required')
    return 1
  }
  // Outside the repository: a headless session may not write under .claude/, and the plugin's copy is no part of it
  const scratch = mkdtempSync(path.join(tmpdir(), 'dw-rules-live.'))
  const leave = (): void => {
    if (asked.keep) print(`kept: ${scratch}`)
    else rmSync(scratch, { recursive: true, force: true })
  }
  return cleaningUp(leave, () => askSessions(asked, scratch))
}

async function askSessions({ model, runs, hold }: Asked, scratch: string): Promise<number> {
  const findings = new Findings(print)
  print(`== the rules reach a real session (model ${model}, ${runs} session(s) of each kind)`)
  for (let run = 1; run <= runs; run++) await handOver(findings, scratch, model, run)
  if (hold) await holdBeforeTheRules(findings, scratch, model)
  if (findings.failures > 0) {
    print(`rules-live-check: ${findings.failures} check(s) failed`)
    return 1
  }
  print(
    `rules-live-check: every session was handed the rules${hold ? ', and no command acted before them' : ''}`,
  )
  return 0
}

await start({ name: 'rules-live-check', usage: USAGE, run: ending(endedBySignals(rulesLiveCheck)) })
