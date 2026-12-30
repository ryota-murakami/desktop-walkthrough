import path from 'node:path'

import { act } from './act/command.ts'
import { annotate } from './annotate/command.ts'
import { ask, waitUser } from './ask/command.ts'
import { debug, debugAccess, debugDemonstration } from './debug/command.ts'
import { pause } from './debug/pause.ts'
import { diff } from './diff/command.ts'
import type { Dw } from './dw.ts'
import type { DemonstrationNeed } from './session/demonstration.ts'
import type { Access } from './session/owner.ts'
import { stopGate } from './session/stop.ts'
import { refuseWhenOff } from './session/surfaces.ts'
import { doctor } from './doctor/command.ts'
import { ensureHud } from './hud/launch.ts'
import { die } from './exit.ts'
import { effort } from './session/effort.ts'
import { explain } from './explain/command.ts'
import { gate } from './session/gate.ts'
import { build } from './lifecycle/build.ts'
import { clear, clearNeeds, end, endNeeds } from './lifecycle/end.ts'
import { go } from './lifecycle/go.ts'
import { resume } from './lifecycle/resume.ts'
import { start } from './lifecycle/start.ts'
import { handout } from './handout/command.ts'
import { keycast, markAction } from './narration/status.ts'
import { code } from './mark/command.ts'
import { note } from './note/command.ts'
import { opensCode } from './note/options.ts'
import { isFile } from './os/files.ts'
import { record } from './record/command.ts'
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
const endsWalkthrough = (): Access => 'ends'
const acts = (): DemonstrationNeed => 'acts'
const ends = (): DemonstrationNeed => 'ends'

/** Every command, by the word the agent types. */
export const COMMANDS = {
  // It ends the demonstration before itself, once it has looked that the screen can come
  act: { run: act },
  ad: { run: ad, demonstration: adDemonstration },
  // It takes no focus, so it needs no demonstration. Inside one it belongs to it, as a Diff page does
  annotate: {
    run: annotate,
    demonstration: (dw, [option]) => {
      if (option === '--clear' || !isFile(path.join(dw.paths.bridge, 'demonstration'))) return 'none'
      // Switched off it is refused before the demonstration is renewed for it (issue 380), and Stop goes before both
      stopGate(dw)
      refuseWhenOff(dw, 'dw annotate', 'annotation')
      return 'acts'
    },
  },
  build: { run: build },
  clear: { run: clear, access: endsWalkthrough, demonstration: clearNeeds },
  // A wait for the user hands the Mac back
  ask: { run: ask, demonstration: ends },
  'click-xy': { run: clickXy, demonstration: acts },
  code: { run: code, demonstration: () => 'acts' },
  debug: { run: debug, access: debugAccess, demonstration: debugDemonstration },
  diff: {
    run: diff,
    access: ([verb]) => (verb === 'progress' ? 'reads' : 'changes'),
    // A Diff page takes no focus, so it needs no demonstration. Inside one it belongs to it: the wait for its files
    // can outlast the 30 s after which the HUD ends one that no command renews
    demonstration: (dw, [verb]) =>
      verb === 'show' && isFile(path.join(dw.paths.bridge, 'demonstration')) ? 'acts' : 'none',
  },
  doctor: { run: doctor, access: reads },
  effort: { run: effort, access: (args) => (args.length === 0 ? 'reads' : 'changes') },
  end: { run: end, access: endsWalkthrough, demonstration: endNeeds },
  'focus-chat': { run: focusChat, demonstration: acts },
  front: { run: front, demonstration: acts },
  explain: {
    run: explain,
    access: (args) => (args.length === 1 && args[0] === '--progress' ? 'reads' : 'changes'),
  },
  go: { run: go },
  gate: { run: gateCommand, demonstration: ends },
  handout: { run: handout, access: reads },
  keycast: { run: keycastCommand },
  layout: { run: layout, demonstration: acts },
  press: { run: press, demonstration: acts },
  note: {
    run: note,
    access: (args) => (args[0] === '--clear' && args.length <= 2 ? 'ends' : 'changes'),
    demonstration: (dw, args) => {
      if (!opensCode(args)) return 'none'
      // Switched off it is refused here, before the word that it needs a demonstration (issue 354). Read once: a switch that
      // moves meanwhile must not let it act without one
      stopGate(dw)
      refuseWhenOff(dw, 'dw note', 'note')
      return 'acts'
    },
  },
  pause: { run: (dw, args) => pause(dw, args), demonstration: () => 'ends' },
  record: { run: record, access: (args) => (args.length === 0 ? 'reads' : 'changes') },
  records: { run: records, access: reads },
  resume: { run: resume },
  rules: { run: rules, access: reads },
  say: { run: say, demonstration: (_dw, args) => (args[0] === '--near' ? 'acts' : 'none') },
  shot: { run: shot, access: reads },
  stage: { run: stage, demonstration: acts },
  start: { run: start },
  step: { run: step },
  term: { run: term, demonstration: termDemonstration },
  timing: { run: timing, access: reads },
  'wait-user': { run: waitUser, demonstration: ends },
  windows: { run: windows, access: reads },
} satisfies Record<string, Command>

export type CommandName = keyof typeof COMMANDS

/** Whether a word is a command: `constructor`, which every object has, is none. Asked by the dispatcher first of all. */
export const isCommand = (word: string): word is CommandName => Object.hasOwn(COMMANDS, word)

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
