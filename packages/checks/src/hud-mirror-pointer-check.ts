import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { GuiCheck, liveState } from './gui/check.ts'
import { ending } from './gui/ending.ts'
import { print } from './gui/print.ts'
import { start, UsageError } from './lib/command.ts'
import { ROOT } from './lib/root.ts'
import { endedBySignals } from './lib/signals.ts'

const USAGE = `hud-mirror-pointer-check — the real HUD and the Mirror's real page on a scratch state folder, under real clicks and
keys (CGEvent at the HID event tap), with TextEdit in front (issue 77).

Why it exists: the acting check hands the HUD the page's messages in process, which cannot show what a user's click
on the Input box does, nor what a chord that agent-desktop sends leaves in the system's modifier state. This check
clicks the committed page (packages/mirror/dist/index.html) as a hand does, posts a chord the way agent-desktop 1.4.0
posts it, runs StatusHUD --release-modifiers as dw does, presses Esc and Command-Z, leaves a draft, drags the bar, and
clicks a bar that lies over the menu bar (issue 374).
It moves the pointer, types into the scratch HUD and TextEdit, and holds Shift and Command for moments: it is not run
by scripts/check --screen. Run it only in CI (part 2 of the job hud on macOS 26, the job xcode-27 on macOS 27), in a macOS VM, or with
hands off a Mac nobody uses.
scripts/hud-cases <id> says what a case covers. docs/development/acting-ui.md, "Checks for the acting UI", says what S0, N0 and
N5 ask of whoever reads them, and docs/development/code-preview.md, "Checks for the code preview", what N2 and N4 do.

Usage: scripts/hud-mirror-pointer-check [--captures] [--keep]
         --captures    also save pictures of the bar and the Mirror at three moments into the scratch folder
                       (screencapture -l <window>), and keep the folder; no assertion reads them
         --keep        keep the scratch folder after a pass too. A run that fails after its build always keeps it
                       and prints its path; a build that fails (S2) prints the compiler's errors and leaves no folder
       scripts/hud-mirror-pointer-check -h | --help   this text

Exit: 0 every case held
      1 a case, the live-HUD guard (S0) or a setup step (S1, S2, S3, S4) failed
      2 an unknown argument
      3 not checked, and nothing failed: N0, no screen session (as over ssh); N2, WebKit lays out no page for this
        process (it does only for the user logged in at the screen); N4, Accessibility is not allowed for this
        terminal (needed to post events); N5, another GUI check held this desktop for DW_GUI_LOCK_WAIT seconds (600;
        packages/checks/src/gui/lock.ts)
`

/** Quiet, small and off the keyboard's shortcuts; the Mirror shown; Default Layout counted as applied once. */
const SETTINGS = {
  'ask.notify': 0,
  'ask.sound': 0,
  'explain.visible': 0,
  'feedback.effects': 0,
  'feedback.sound': 0,
  'hud.toggleKey': 0,
  'keycast.show': 0,
  'layout.applied': 1,
  'mirror.summonKey': 0,
  'mirror.visible': 1,
  'note.on': 1,
  'sound.volume': 0,
  'side.askKey': 0,
  'stop.hotkey': 0,
}

/** A Transcript of the Session the walkthrough belongs to. */
const TRANSCRIPT = {
  v: 1,
  sessionId: 'mirror-pointer-session',
  dropped: 0,
  rows: [
    { kind: 'prompt', id: 'p1', text: 'run the tests', origin: 'composer' },
    { kind: 'reply', id: 'r1', text: 'Running the tests now.', isFirstOfReply: true },
  ],
}

/** A turn that runs. */
const LIVE = {
  v: 1,
  isBusy: true,
  startedAt: 1795000000000,
  spinner: { word: 'Puzzling', suffix: '…', mode: 'tool-use' },
  responseLength: 5200,
  effort: 'high',
  hint: '⏵⏵ accept edits on · esc to interrupt',
}

async function mirrorPointerCheck(args: string[]): Promise<number> {
  const other = args.find((word) => word !== '--captures' && word !== '--keep')
  if (other !== undefined) {
    throw new UsageError(`unknown argument: ${other} (it takes --captures, --keep and -h)`)
  }
  const check = new GuiCheck('hud-mirror-pointer-check')
  check.refuseLiveHud('posting real clicks and keys')
  check.needTheScreen()
  const lock = await check.lock()
  check.refuseAnyHud('posting real clicks and keys')
  check.needSwiftc()
  const scratch = check.scratchFolder()
  const at = (...names: string[]): string => path.join(scratch, ...names)
  // StatusHUD as dw builds it too: the check runs its --release-modifiers as dw does
  const statusHud = at('bin/StatusHUD')
  mkdirSync(at('bin'))
  await check.build(
    scratch,
    [
      { name: 'mirror-pointer', program: at(check.name) },
      { name: 'StatusHUD', program: statusHud },
    ],
    'the HUD, StatusHUD and the check',
  )
  // The fixture: the committed page, the Transcript and the turn that runs
  mkdirSync(at('bridge'))
  mkdirSync(at('mirror'))
  copyFileSync(path.join(ROOT, 'packages/mirror/dist/index.html'), at('mirror/index.html'))
  writeFileSync(at('bridge/owner'), TRANSCRIPT.sessionId)
  writeFileSync(at('bridge/mirror-transcript.json'), `${JSON.stringify(TRANSCRIPT)}\n`)
  writeFileSync(at('bridge/mirror-live.json'), `${JSON.stringify(LIVE)}\n`)
  writeFileSync(at('bridge/state.json'), '{"busy": true}\n')
  writeFileSync(at('status.txt'), 'The Mirror pointer check is running')
  writeFileSync(at('settings.json'), `${JSON.stringify(SETTINGS, undefined, 2)}\n`)
  print(
    'hud-mirror-pointer-check: clicks and types into a scratch HUD and TextEdit for about two minutes; keep hands off the Mac until it finishes',
  )
  return check.become(lock, scratch, {
    run: 'HUD_MIRROR_POINTER_CHECK_RUN',
    flags: args,
    log: 'pointer.log',
    env: { HUD_MIRROR_POINTER_LIVE_STATE: liveState(), HUD_MIRROR_POINTER_STATUSHUD: statusHud },
  })
}

await start({
  name: 'hud-mirror-pointer-check',
  usage: USAGE,
  run: ending(endedBySignals(mirrorPointerCheck)),
})
