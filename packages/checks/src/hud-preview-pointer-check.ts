import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { GuiCheck, liveState } from './gui/check.ts'
import { ending } from './gui/ending.ts'
import { buildPages, showNote, writeCode } from './gui/previewFixture.ts'
import { print } from './gui/print.ts'
import { start, UsageError } from './lib/command.ts'
import { ROOT } from './lib/root.ts'
import { endedBySignals } from './lib/signals.ts'

const USAGE = `hud-preview-pointer-check — the real HUD on a scratch state folder, driven by the real pointer (CGEvent) over an inert backdrop.

Why it exists: scripts/hud-preview-check hands mouse events to a preview's web view in process,
which cannot see window-server event ordering (issue #12: a selection dragged out of a preview and
let go while still moving queued a move that WebKit read with no button held right before the
release). This opt-in check drives the real pointer through CGEvent (.cghidEventTap) over an inert
fullscreen backdrop so stray presses never hit user apps, and refuses to run while a live
walkthrough HUD is active.
It moves the user's pointer, covers every display with a dark inert backdrop and shows a scratch
HUD with code previews for about a minute; it is not run by scripts/check --screen. Run it only
while hands are off the Mac, or inside a macOS VM. The user's clipboard items and pointer position
are saved before the run and restored afterwards.
scripts/hud-cases <id> says what a case covers, and docs/development/code-preview.md, "Checks for the code preview", what each S
and N asks of whoever reads it.
P20 is the case that clicks a code link with the real pointer, in an Explainer page and in a Note, and wants the
editor started: a real click begins with the mouse-down that the HUD hears first. scripts/hud-preview-check clicks
with the page's own click() after calling CodePreviews.mouseDown() itself (W68, W48), so the window server's
mouse-down is no part of it. P21 and P22 click a link that a scroll, a page load or a new Note brought under the
pointer, with no move before the click. In this check the editor launcher and the browser openers only record what they
are asked: no editor starts and no browser opens.

Usage: scripts/hud-preview-pointer-check [--captures] [--keep]
         --captures    also save pictures of the preview's own window (screencapture -l <id>, only
                       while that window is on screen) into the scratch folder, and keep the folder.
                       Screen Recording must be allowed for the terminal; no assertion reads them
         --keep        keep the scratch folder after a pass too. A run that fails after its build
                       always keeps it and prints its path; a build that fails (S2) prints the
                       compiler's errors instead and leaves no folder
       scripts/hud-preview-pointer-check -h | --help   this text

Exit: 0 every assertion held
      1 an assertion, the live-HUD guard (S0), or a setup step (S1 to S5) failed
      2 an unknown argument
      3 not checked, and nothing failed: N0, no screen session (as over ssh); N2, WebKit lays out
        no page for this process (it does only for the user logged in at the screen); N3, the
        libraries that render an explainer page are not there and could not be fetched; N4,
        Accessibility is not allowed for this terminal (needed to post CGEvent input); N5, another
        GUI check held this desktop for DW_GUI_LOCK_WAIT seconds (600; packages/checks/src/gui/lock.ts)
`

/**
 * Quiet and off the global stop and toggle shortcuts. explain.floating keeps the Explainer above the inert backdrop (level
 * normal+1), while Code previews stay at floating level on top.
 */
const SETTINGS = {
  'ask.notify': 0,
  'ask.sound': 0,
  'explain.codePreview': 1,
  'explain.floating': 1,
  'explain.visible': 1,
  'explain.zoom': 1,
  'feedback.effects': 0,
  'feedback.sound': 0,
  'hud.toggleKey': 0,
  'keycast.show': 0,
  'layout.applied': 1,
  'mirror.summonKey': 0,
  'mirror.visible': 0,
  'note.on': 1,
  'side.askKey': 0,
  'stop.hotkey': 0,
}

const PAGES = [
  { number: 1, title: 'コードプレビューの確認', markdown: 'fixtures/code-preview/page-1.md' },
  { number: 2, title: '縦に長いページ', markdown: 'fixtures/code-preview/page-2.md' },
]

async function previewPointerCheck(args: string[]): Promise<number> {
  const other = args.find((word) => word !== '--captures' && word !== '--keep')
  if (other !== undefined) {
    throw new UsageError(`unknown argument: ${other} (it takes --captures, --keep and -h)`)
  }
  process.env['DW_TOOLS'] = path.join(ROOT, 'scripts/test-tools')
  const check = new GuiCheck('hud-preview-pointer-check')
  check.refuseLiveHud('driving the real pointer')
  check.needTheScreen()
  const lock = await check.lock()
  check.refuseAnyHud('driving the real pointer')
  check.needSwiftc()
  const scratch = check.scratchFolder()
  await check.build(scratch, [{ name: 'preview-pointer', program: path.join(scratch, check.name) }])
  const missing = await buildPages(scratch, PAGES)
  // The page of a Note, with its data left for P20 to fill in once for its Note
  if (missing === undefined || !(await showNote(scratch, 'The Note of this check'))) {
    print(
      `  ✗ S5 fixture: dw could not build the pages of fixtures/code-preview and the page of a Note, expected two pages, explain/code.html and explain/note-template.html in ${scratch}`,
    )
    print(`hud-preview-pointer-check: kept ${scratch}`)
    return check.failed()
  }
  if (missing.length > 0) {
    rmSync(scratch, { recursive: true, force: true })
    check.notChecked(
      `N3, the libraries that render an explainer page are not as dw pins them and could not be fetched (${missing.join(' ')}): run it with a network connection, or after any walkthrough has shown a page. Nothing was checked`,
    )
  }
  writeCode(scratch, 'shown')
  writeFileSync(path.join(scratch, 'settings.json'), `${JSON.stringify(SETTINGS, undefined, 2)}\n`)
  print(
    'hud-preview-pointer-check: drives the real pointer over an inert backdrop for about a minute; keep hands off the Mac until it finishes',
  )
  // The backdrop, a program of the check's own, watches this process's pid, and also quits by itself after its timeout
  return check.become(lock, scratch, {
    run: 'HUD_PREVIEW_POINTER_CHECK_RUN',
    flags: args,
    log: 'pointer.log',
    env: { HUD_PREVIEW_POINTER_LIVE_STATE: liveState() },
  })
}

await start({
  name: 'hud-preview-pointer-check',
  usage: USAGE,
  run: ending(endedBySignals(previewPointerCheck)),
})
