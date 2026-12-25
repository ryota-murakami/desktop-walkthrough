import type { Dw } from './dw.ts'
import type { DemonstrationNeed } from './session/demonstration.ts'
import type { Access } from './session/owner.ts'
import { ensureHud } from './hud/launch.ts'
import { die } from './exit.ts'
import { effort } from './session/effort.ts'
import { gate } from './session/gate.ts'
import { keycast, markAction } from './narration/status.ts'
import { records } from './record/records.ts'
import { rules } from './rules/command.ts'
import { say } from './narration/say.ts'
import { step } from './narration/step.ts'
import { term, termDemonstration } from './term/command.ts'
import { timing } from './timing/command.ts'
import { ad, adDemonstration } from './windows/ad.ts'
import { clickXy } from './windows/click.ts'
import { front, layout, stage, windows } from './windows/command.ts'
import { focusChat } from './windows/focusChat.ts'
import { press } from './windows/press.ts'
import { shot } from './windows/shot.ts'

/** One command of `dw`: what it does, and what the dispatcher has to know before it runs. */
export interface Command {
  run: (dw: Dw, args: string[]) => Promise<number> | number
  /** What a session that does not own the walkthrough may do with it. `changes` when left out: denied by default. */
  access?: (args: string[]) => Access
  /** What it does with the demonstration that is on. `none` when left out. */
  demonstration?: (dw: Dw, args: string[]) => Promise<DemonstrationNeed> | DemonstrationNeed
}

const reads = (): Access => 'reads'
const acts = (): DemonstrationNeed => 'acts'

/** Every command that runs in TypeScript, by the word the agent types. scripts/dw names the same ones in its list. */
export const COMMANDS: Record<string, Command> = {
  ad: { run: ad, demonstration: adDemonstration },
  'click-xy': { run: clickXy, demonstration: acts },
  effort: { run: effort, access: (args) => (args.length === 0 ? 'reads' : 'changes') },
  'focus-chat': { run: focusChat, demonstration: acts },
  front: { run: front, demonstration: acts },
  gate: { run: gateCommand, demonstration: () => 'ends' },
  keycast: { run: keycastCommand },
  layout: { run: layout, demonstration: acts },
  press: { run: press, demonstration: acts },
  records: { run: records, access: reads },
  rules: { run: rules, access: reads },
  say: { run: say, demonstration: (_dw, args) => (args[0] === '--near' ? 'acts' : 'none') },
  shot: { run: shot, access: reads },
  stage: { run: stage, demonstration: acts },
  step: { run: step },
  term: { run: term, demonstration: termDemonstration },
  timing: { run: timing, access: reads },
  windows: { run: windows, access: reads },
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
  return keycast(dw, combo) ? 0 : 1
}
