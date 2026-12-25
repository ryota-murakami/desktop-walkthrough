import type { Dw } from './dw.ts'
import type { DemonstrationNeed } from './session/demonstration.ts'
import type { Access } from './session/owner.ts'
import { ensureHud } from './hud/launch.ts'
import { die } from './exit.ts'
import { effort } from './session/effort.ts'
import { explain } from './explain/command.ts'
import { gate } from './session/gate.ts'
import { keycast, markAction } from './narration/status.ts'
import { record } from './record/command.ts'
import { records } from './record/records.ts'
import { rules } from './rules/command.ts'
import { say } from './narration/say.ts'
import { step } from './narration/step.ts'
import { timing } from './timing/command.ts'

/** One command of `dw`: what it does, and what the dispatcher has to know before it runs. */
export interface Command {
  run: (dw: Dw, args: string[]) => Promise<number> | number
  /** What a session that does not own the walkthrough may do with it. `changes` when left out: denied by default. */
  access?: (args: string[]) => Access
  /** What it does with the demonstration that is on. `none` when left out. */
  demonstration?: (dw: Dw, args: string[]) => Promise<DemonstrationNeed> | DemonstrationNeed
}

const reads = (): Access => 'reads'

/** Every command that runs in TypeScript, by the word the agent types. scripts/dw names the same ones in its list. */
export const COMMANDS: Record<string, Command> = {
  effort: { run: effort, access: (args) => (args.length === 0 ? 'reads' : 'changes') },
  explain: {
    run: explain,
    access: (args) => (args.length === 1 && args[0] === '--progress' ? 'reads' : 'changes'),
  },
  gate: { run: gateCommand, demonstration: () => 'ends' },
  keycast: { run: keycastCommand },
  record: { run: record, access: (args) => (args.length === 0 ? 'reads' : 'changes') },
  records: { run: records, access: reads },
  rules: { run: rules, access: reads },
  say: { run: say, demonstration: (_dw, args) => (args[0] === '--near' ? 'acts' : 'none') },
  step: { run: step },
  timing: { run: timing, access: reads },
}

/** `dw gate`: only the Stop and typing check. Called by the agent before it acts by another way than `dw`. */
async function gateCommand(dw: Dw): Promise<number> {
  await gate(dw)
  return 0
}

/** `dw keycast "<combo>"`: draws a combination that was sent by another way than dw press. */
async function keycastCommand(dw: Dw, [combo = '']: string[]): Promise<number> {
  if (combo === '') die('usage: dw keycast "<combo>" (cmd+v, shift+down, escape)')
  await gate(dw)
  if (!(await ensureHud(dw))) return 3
  markAction(dw)
  keycast(dw, combo)
  return 0
}
