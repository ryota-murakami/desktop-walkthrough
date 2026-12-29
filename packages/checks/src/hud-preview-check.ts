import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { GuiCheck } from './gui/check.ts'
import { ending } from './gui/ending.ts'
import { buildPages, keepTree, writeCode } from './gui/previewFixture.ts'
import { print } from './gui/print.ts'
import { start, UsageError } from './lib/command.ts'
import { ROOT } from './lib/root.ts'
import { endedBySignals } from './lib/signals.ts'

const USAGE = `hud-preview-check — the real HUD on a scratch state folder, with code links to rest on, read from inside its own process.

Why it exists: the Code preview shows only while a reader's pointer rests on a link of an
explainer page. Whether what the page reports really reaches the panels (when a preview shows,
where, with which rows, when it goes, what a pin changes) could only be seen by reading a page
with the pointer. This script builds two fixture pages with dw's own explain, writes the
code their links point at as dw keeps it (explain/code/), builds every hud/*.swift but
hud/main.swift with dw's own flags and hud-tests/preview against it (scripts/hud-library), and becomes that program:
the real HUD, whose pointer and clock the check holds. The W assertions read the HUD's own objects
and the previews' own pages; they need no permission.
It shows a second status bar, the Explainer and code previews for about a minute. It never
touches the HUD the user is watching: its state folder is a scratch one, it registers no shortcut
a person presses (the scratch HUD's Command-C, which a selection the check makes may take, is moved
to Control-Option-Command-F19), it opens no link and starts no editor of the user's (W70 makes, starts
and ends a stand-in), it says nothing to VoiceOver, and its copy cases write a pasteboard of its own,
never the clipboard. The user's own pointer plays no part: moving the mouse or clicking in another app
does not change the result (a click on the check's own panels does). scripts/hud-cases <id> says what a
case covers, and docs/development/code-preview.md, "Checks for the code preview", what each S and N asks of whoever reads it.

Usage: scripts/hud-preview-check [--captures] [--keep]
         --captures    also save a picture of the previews' windows into the scratch folder, and
                       keep the folder. Screen Recording must be allowed for the terminal; no
                       assertion reads the pictures
         --keep        keep the scratch folder after a pass too. A run that fails after its build
                       always keeps it and prints its path; a build that fails (S2) prints the
                       compiler's errors instead and leaves no folder
       scripts/hud-preview-check -h | --help   this text

Exit: 0 every assertion held
      1 an assertion or a setup step (S1 to S5) failed
      2 an unknown argument
      3 not checked, and nothing failed: N0, no screen session (as over ssh); N2, WebKit lays out
        no page for this process (it does only for the user logged in at the screen); N3, the
        libraries that render an explainer page are not there and could not be fetched; N5,
        another GUI check held this desktop for DW_GUI_LOCK_WAIT seconds (600; packages/checks/src/gui/lock.ts)
`

/**
 * Quiet and off the keyboard: no Mirror, no sound, no effects, and no system-wide shortcut (a registered hot key is taken
 * from every other app, the HUD the user is watching included). The Explainer shows, in its default frame: no
 * explain-frame is written.
 */
const SETTINGS = {
  'ask.notify': 0,
  'ask.sound': 0,
  'explain.visible': 1,
  'feedback.effects': 0,
  'feedback.sound': 0,
  'hud.toggleKey': 0,
  'keycast.show': 0,
  'mirror.summonKey': 0,
  'mirror.visible': 0,
  'note.on': 1,
  'side.askKey': 0,
  'stop.hotkey': 0,
}

const PAGES = [
  { number: 1, title: 'コードプレビューの確認', markdown: 'fixtures/code-preview/page-1.md' },
  { number: 2, title: '縦に長いページ', markdown: 'fixtures/code-preview/page-2.md' },
  { number: 3, title: 'デバッガー風の値', markdown: 'fixtures/code-preview/page-3.md' },
]

async function previewCheck(args: string[]): Promise<number> {
  const other = args.find((word) => word !== '--captures' && word !== '--keep')
  if (other !== undefined) {
    throw new UsageError(`unknown argument: ${other} (it takes --captures, --keep and -h)`)
  }
  process.env['DW_TOOLS'] = path.join(ROOT, 'scripts/test-tools')
  const check = new GuiCheck('hud-preview-check')
  check.needTheScreen()
  const lock = await check.lock()
  check.needSwiftc()
  const scratch = check.scratchFolder()
  await check.build(scratch, [{ name: 'preview', program: path.join(scratch, check.name) }])
  const missing = await buildPages(scratch, PAGES)
  if (missing === undefined) {
    print(
      `  ✗ S5 fixture: dw explain could not build the pages of fixtures/code-preview, expected three pages and explain/code.html in ${scratch}`,
    )
    print(`hud-preview-check: kept ${scratch}`)
    return check.failed()
  }
  if (missing.length > 0) {
    rmSync(scratch, { recursive: true, force: true })
    check.notChecked(
      `N3, the libraries that render an explainer page are not as dw pins them and could not be fetched (${missing.join(' ')}): run it with a network connection, or after any walkthrough has shown a page. Nothing was checked`,
    )
  }
  writeCode(scratch, 'every answer')
  const broken = await keepTree(scratch)
  if (broken !== undefined) {
    print(
      `  ✗ S5 fixture: dw note did not keep the two files of acme/tree, expected both from the clone in ${scratch}/repos (git installed?): ${broken}`,
    )
    print(`hud-preview-check: kept ${scratch}`)
    return check.failed()
  }
  writeFileSync(path.join(scratch, 'settings.json'), `${JSON.stringify(SETTINGS, undefined, 2)}\n`)
  print(
    'hud-preview-check: shows a second status bar, the Explainer and code previews for about a minute; the Mac stays usable',
  )
  return check.become(lock, scratch, { run: 'HUD_PREVIEW_CHECK_RUN', flags: args, log: 'preview.log' })
}

await start({ name: 'hud-preview-check', usage: USAGE, run: ending(endedBySignals(previewCheck)) })
