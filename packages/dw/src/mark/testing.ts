import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { onTestFinished } from 'vitest'

import { notesAreShown } from '../note/testing.ts'
import type { StandInHud } from '../testing/hud.ts'
import { eventually, type Outcome, type Scratch } from '../testing/scratch.ts'
import type { IdeState, Scenario } from './standInIde.ts'

/** The apps whose windows agent-desktop lists: a JetBrains IDE of the test's own, PhpStorm, and one that is no IDE. */
const APPS = {
  'w-21': { app: 'Stand-in IDE', bundle: 'com.jetbrains.Standin', program: 'standin' },
  'w-22': { app: 'PhpStorm', bundle: 'com.jetbrains.PhpStorm', program: 'phpstorm' },
  'w-30': { app: 'Text Editor', bundle: 'com.apple.TextEdit', program: 'TextEdit' },
} as const

/** The file whose lines are marked: 10 lines, three of which stand there twice in part. */
const RULE = `<?php
    return Rule::exists('users', 'id')
        ->where('account_status', 'active')
        ->whereNull('deleted_at')
    )->validate($userId);

    return Rule::exists('users', 'id')
        ->where('account_status', 'active')
}
`

/**
 * An IDE that is open beside the test, with a project whose file Rule.php dw code marks lines in.
 *
 * Its programs are stand-ins (standInIde.ts). What dw reads of an app itself is real: a process that runs out of the app's
 * folder, and the app's Info.plist.
 */
export class StandInIde {
  readonly folder: string
  readonly rule: string

  constructor(scratch: Scratch, scenario: Scenario = 'usual', front = 'w-21') {
    this.folder = path.join(scratch.folder, 'ide')
    const app = path.join(this.folder, 'project/app')
    mkdirSync(app, { recursive: true })
    mkdirSync(path.join(this.folder, 'project/.idea'))
    this.rule = path.join(app, 'Rule.php')
    writeFileSync(this.rule, RULE)
    const pids = Object.fromEntries(Object.keys(APPS).map((id) => [id, this.#start(id as keyof typeof APPS)]))
    const state: IdeState = {
      scenario,
      front,
      title: `project – ${path.join(app, 'Start.php')}`,
      pids,
      file: '',
      caret: 1,
      keys: 0,
      keyboard: 'editor',
      holdAt: '',
    }
    writeFileSync(path.join(this.folder, 'state.json'), JSON.stringify(state))
    const run = (program: string): string =>
      `exec '${process.execPath}' '${path.join(import.meta.dirname, 'standInIde.ts')}' '${this.folder}' ${program} "$@"`
    for (const program of ['agent-desktop', 'open', 'screencapture']) scratch.program(program, run(program))
    // The bash dw starts open by its path, through perl, which holds it to 15 s
    scratch.program(
      'perl',
      '[ "$4" != /usr/bin/open ] || { shift 4; exec open "$@"; }\nexec /usr/bin/perl "$@"',
    )
    scratch.placeHud(`case "$1" in --*) ${run('StatusHUD')} ;; esac`)
  }

  /** Makes the app's folder and starts a process out of it, as ps names it. */
  #start(id: keyof typeof APPS): number {
    const { app, bundle, program } = APPS[id]
    const contents = path.join(this.folder, `${app}.app/Contents`)
    mkdirSync(path.join(contents, 'MacOS'), { recursive: true })
    writeFileSync(
      path.join(contents, 'Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${bundle}</string><key>CFBundleExecutable</key><string>${program}</string></dict></plist>
`,
    )
    writeFileSync(path.join(contents, 'MacOS', program), '#!/bin/sh\n', { mode: 0o755 })
    const running = path.join(contents, 'MacOS/running')
    symlinkSync('/bin/sleep', running)
    const child = spawn(running, ['600'], { stdio: 'ignore' })
    onTestFinished(() => void child.kill())
    return child.pid!
  }

  /** The IDE as it is now. */
  state(): IdeState {
    return JSON.parse(readFileSync(path.join(this.folder, 'state.json'), 'utf8')) as IdeState
  }

  change(over: Partial<IdeState>): void {
    // By rename: a program of the IDE may read it at this moment
    const file = path.join(this.folder, 'state.json')
    writeFileSync(`${file}.test`, JSON.stringify({ ...this.state(), ...over }))
    renameSync(`${file}.test`, file)
  }

  /** Every call of its programs so far: the program, then the arguments. */
  calls(): string[][] {
    const log = path.join(this.folder, 'calls.jsonl')
    if (!existsSync(log)) return []
    // A line that is being written has no end yet
    const lines = readFileSync(log, 'utf8').split('\n').slice(0, -1)
    return lines.map((line) => JSON.parse(line) as string[])
  }

  /** The files that the launcher was given, each with its line. */
  opened(): string[] {
    return this.calls()
      .filter(([program]) => program === 'open')
      .map((call) => `${call.at(-1)}:${call[call.indexOf('--line') + 1]}`)
  }

  /** Waits until the program that `holdAt` names has done its work. */
  async isHeld(): Promise<void> {
    await eventually(() => existsSync(path.join(this.folder, 'held')), 15_000)
  }

  /** Lets that program go on. */
  goOn(): void {
    writeFileSync(path.join(this.folder, 'go-on'), '')
  }

  /** How often the HUD's program was asked to give the focus to the Project tool window. */
  focusMoves(): number {
    return this.calls().filter((call) => call[1] === '--focus-project').length
  }
}

/** A walkthrough whose demonstration is on, beside an open IDE, with a HUD that shows every Note. */
export function ideIsOpen(
  scenario: Scenario = 'usual',
  front = 'w-21',
): { scratch: Scratch; hud: StandInHud; ide: StandInIde } {
  const { scratch, hud } = notesAreShown()
  const ide = new StandInIde(scratch, scenario, front)
  hud.approve()
  return { scratch, hud, ide }
}

/** What dw code left of the user's in the temporary folder: their lines, or a picture of their window. */
export function leftInTemporary(scratch: Scratch): string[] {
  return readdirSync(path.join(scratch.folder, 'tmp')).filter((name) => name.startsWith('dw-code'))
}

/** Runs dw code on lines 3 to 5 of Rule.php with an IDE that does as the scenario says. */
export async function markIn(scenario: Scenario): Promise<Outcome & { ide: StandInIde }> {
  const { scratch, ide } = ideIsOpen(scenario)
  return { ...(await scratch.dw('code', `${ide.rule}:3-5`, '--in', 'w-21')), ide }
}

/** What dw code says when it ends with lines selected and leaves the keyboard where it is. */
export const LEFT_ALONE =
  'dw: dw code ended before it was done, with lines selected in w-21 and the keyboard maybe in its editor: a key typed there replaces them. Say so on the bar (dw say), and run dw code again once the user is ready\n'
/** The same when it moved the keyboard out of the editor. */
export const MOVED_OUT =
  'dw: dw code ended before it was done: lines may still be selected in w-21; the keyboard was moved out of the editor\n'
