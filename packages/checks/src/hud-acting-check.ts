import { writeFileSync } from 'node:fs'
import path from 'node:path'

import { isFile } from '../../dw/src/os/files.ts'
import { GuiCheck } from './gui/check.ts'
import { ending } from './gui/ending.ts'
import { print } from './gui/print.ts'
import { start, UsageError } from './lib/command.ts'
import { endedBySignals } from './lib/signals.ts'

const USAGE = `hud-acting-check — the real HUD, made to act on a scratch state folder, read from inside its own process.

Why it exists: the screen border and the acting label ("Claude using Mac") show only while a
walkthrough acts, and whether the state files really reach them, in every state and form, could
only be seen by running a walkthrough and looking. This script builds every hud/*.swift but
hud/main.swift with dw's own flags and hud-tests/acting against it (scripts/hud-library), and becomes that program: the
real HUD, driven through the files a session writes, with its clock and its voice held by the
check. The W assertions read the HUD's own objects (no permission needed); the R assertions look
at captures of the HUD's own windows, taken by window number, so nothing else of the screen is in
them.
It builds for about 25 s (measured in the macOS VM), then shows a second status bar for about five minutes
(207 to 267 s with the build, measured there on 2026-12-17, with 145 cases) and the screen border for part of that
time; towards the end come thirty-four short launches of a HUD of its own (the first-launch cases), a bar for about
a second each. It never touches the HUD the user is watching: its state folder is a scratch one, it registers no
system-wide shortcut and it says nothing to VoiceOver. scripts/hud-cases <id>
says what a case covers, and docs/development/acting-ui.md, "Checks for the acting UI", what each S and N asks of whoever reads it.

Usage: scripts/hud-acting-check [--no-screen] [--keep] [--phase navigation | --part 1/2 | --part 2/2]
       scripts/hud-acting-check --phase side --pieces <file> [--keep]
       scripts/hud-acting-check --phase places --in <folder> [--keep]
         --phase navigation   run just the Navigation checks, in their own HUD
         --phase side  play the answers of a real Claude, which scripts/side-live-check --pieces kept with their times,
                       into the real Question field, and measure from Return to the first character drawn
         --phase places  open four windows (fixtures/side-places) and write into the folder what a question about each would
                       carry; once scripts/side-live-check --places <folder> has put a real Claude's answers there, play
                       them and look whether the Guide pointer rests on what was asked for
         --part 1/2, --part 2/2   run the first or the second part of the phases (ActingCheck.parts in
                       hud-tests/acting/Wiring.swift), in a HUD of its own: CI runs the two on a Mac each. Without it
                       both parts run in one HUD, one after the other
         --no-screen   leave out the captures (the R assertions); what is read from the HUD's objects still runs
         --keep        keep the scratch folder after a pass too. A run that fails after S3 (or is not
                       checked) always keeps it and prints its path; a build that fails (S2) prints the
                       compiler's errors instead and leaves no folder, and a folder refused at S3 is left
                       as it is and not named
       scripts/hud-acting-check -h | --help   this text

Exit: 0 every assertion that was asked for held
      1 an assertion or a setup step (S1 to S4) failed
      2 an unknown argument, a part there is not, or --part beside --phase
      3 not checked, and nothing failed: N0, no screen session (as over ssh); N1, the window
        server gives this process no captures (Screen Recording is not allowed for the terminal
        it runs in); or N5, another GUI check held this desktop for DW_GUI_LOCK_WAIT seconds (600;
        packages/checks/src/gui/lock.ts)
`

/**
 * Small, quiet and off the keyboard: no Mirror, no Explainer, no sound, and no system-wide shortcut (a registered hot key
 * is taken from every other app, the HUD the user is watching included). border.width lies far above the slider's top, as
 * in a settings.json edited by hand: W27 reads the first border's line, then sets the width to 2 pt for the rest of the
 * run.
 */
const SETTINGS = {
  'ask.notify': 0,
  'ask.sound': 0,
  'border.width': 64,
  'explain.visible': 0,
  'feedback.sound': 0,
  'hud.toggleKey': 0,
  'keycast.show': 0,
  'mirror.summonKey': 0,
  'mirror.visible': 0,
  'note.on': 1,
  'side.askKey': 0,
  'stop.hotkey': 0,
}

/** What the arguments ask for: the flags of the check's program, and the part when it is one. */
function read(args: string[]): { flags: string[]; part: '1/2' | '2/2' | undefined } {
  const flags: string[] = []
  let part: '1/2' | '2/2' | undefined
  let phase = false
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    switch (word) {
      case '--phase': {
        const asked = args[++at] ?? ''
        if (asked !== 'navigation' && asked !== 'side' && asked !== 'places') {
          throw new UsageError(`--phase takes navigation, side or places, not "${asked}"`)
        }
        phase = true
        if (asked === 'navigation') flags.push('--navigation')
        else if (asked === 'places') {
          if (args[at + 1] !== '--in' || !args[at + 2]) {
            throw new UsageError('--phase places takes --in <folder> right behind it')
          }
          flags.push(`--places=${path.resolve(args[at + 2]!)}`)
          at += 2
        } else if (args[at + 1] !== '--pieces' || !isFile(args[at + 2] ?? '')) {
          throw new UsageError('--phase side takes --pieces <file> right behind it')
        } else {
          flags.push(`--side=${path.resolve(args[at + 2]!)}`)
          at += 2
        }
        break
      }
      case '--part': {
        const asked = args[++at] ?? ''
        if (asked !== '1/2' && asked !== '2/2') {
          throw new UsageError(`--part takes 1/2 or 2/2, not "${asked}"`)
        }
        part = asked
        break
      }
      case '--no-screen':
      case '--keep':
        flags.push(word)
        break
      default:
        throw new UsageError(
          `unknown argument: ${word} (it takes --phase navigation, --phase side, --phase places, --part, --no-screen, --keep and -h)`,
        )
    }
  }
  if (part && phase) throw new UsageError('--part and --phase each say what to run: give one of them')
  if (part) flags.push(`--part=${part.slice(0, 1)}`)
  return { flags, part }
}

async function actingCheck(args: string[]): Promise<number> {
  const { flags, part } = read(args)
  const check = new GuiCheck('hud-acting-check')
  const lock = await check.lock()
  check.needSwiftc()
  const scratch = check.scratchFolder()
  await check.build(scratch, [{ name: 'acting', program: path.join(scratch, check.name) }])
  writeFileSync(path.join(scratch, 'settings.json'), `${JSON.stringify(SETTINGS, undefined, 2)}\n`)
  print(
    part
      ? `hud-acting-check: part ${part} of its phases: shows a second status bar for about two minutes; the Mac stays usable`
      : 'hud-acting-check: shows a second status bar for about five minutes, the screen border for part of that time, and towards the end thirty-four short launches of a HUD of its own; the Mac stays usable',
  )
  return check.become(lock, scratch, { run: 'HUD_ACTING_CHECK_RUN', flags, log: 'acting.log' })
}

await start({ name: 'hud-acting-check', usage: USAGE, run: ending(endedBySignals(actingCheck)) })
