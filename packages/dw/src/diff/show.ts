import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { contained, die } from '../exit.ts'
import { showPage } from '../explain/show.ts'
import { ensureHud } from '../hud/launch.ts'
import { isFile, replaceFile, works } from '../os/files.ts'
import { underLock } from '../os/lock.ts'
import { journal } from '../record/store.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { offLine, refuseWhenOff, SURFACE_OFF, surfaceOn } from '../session/surfaces.ts'
import { diffMarkdown, diffPage, type DiffPage } from './page.ts'
import { diffFile, diffLock, isPace, readDiff, shownCount, type DiffRecord } from './store.ts'

/**
 * `dw diff show <n> [--pace <seconds>]`: adds the Diff page of action N to the Explainer, and waits until its last file is
 * out.
 *
 * The page goes by its own clock, so the action's files count from the moment it is on screen, also when Stop or a message
 * ends the wait.
 */
export async function showDiff(dw: Dw, args: string[]): Promise<number> {
  const { n, pace } = showDialog(args)
  refuseWhenOff(dw, 'dw diff show', 'explainer')
  const file = diffFile(dw)
  if (!isFile(file)) die('dw diff show: this walkthrough has no pull request yet: run dw diff open first')
  const diff = readDiff(file)
  if (!diff) die(`dw diff show: ${file} cannot be read: run dw diff open again`)
  const { length } = diff.steps
  if (n > length) die(`dw diff show: there are ${length} actions, no ${n}`)
  await gate(dw)
  if (!(await ensureHud(dw))) return 3
  const page = diffPage(diff, n, dw.now(), pace)
  if (!page)
    die(`dw diff show: the page of action ${n} could not be made from ${file}: run dw diff open again`)
  const explained = await explainPage(dw, page)
  // 3: the page is written and the HUD did not confirm it. Any other failure leaves the count as it was
  if (explained !== 0 && explained !== 3) return explained
  const counted = await underLock(dw, diffLock(dw), {}, () => countShown(file, n))
  if (!counted) return 1
  journal(dw, `dw diff show: action ${n}/${length} ${page.title}`)
  dw.out(`diff: action ${n}/${length}, ${shownCount(counted)}\n`)
  return explained === 0 ? waitForFiles(dw, n, page) : explained
}

function showDialog(args: readonly string[]): { n: number; pace: number | undefined } {
  let n = ''
  let pace = ''
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '--pace') pace = args[++at] || die('--pace needs seconds')
    else if (word.startsWith('-')) die(`dw diff show: unknown option ${word}`)
    else if (n !== '') die('dw diff show: one action at a time')
    else n = word
  }
  if (!/^[1-9][0-9]{0,3}$/.test(n))
    die('usage: dw diff show <number of the action, from 1> [--pace <seconds>]')
  if (pace !== '' && !isPace(pace)) die('dw diff show: --pace takes 0.5 to 30 seconds')
  return { n: Number(n), pace: pace === '' ? undefined : Number(pace) }
}

/**
 * Shows the page as dw explain does, which gives it its number, its place in the Record and its confirmation. Gives the
 * status of dw explain.
 */
async function explainPage(dw: Dw, page: DiffPage): Promise<number> {
  const folder = mkdtempSync(path.join(tmpdir(), 'dw-diff.'))
  const drop = (): void => rmSync(folder, { recursive: true, force: true })
  const forget = dw.onExit(drop)
  try {
    const file = path.join(folder, 'page.md')
    writeFileSync(file, diffMarkdown(page))
    // The code of the page's links gets half the usual time: no command renews the demonstration while it is read, and the
    // HUD ends one after 30 s. The page is dw's own text: no name in it is reported as one without a link
    const budget = { ...dw, env: { ...dw.env, DW_CODE_BUDGET: dw.env['DW_CODE_BUDGET'] || '10' } }
    const request = { source: file, title: page.title, byDw: true }
    return await contained(async () => (await showPage(budget, request)).status, dw.err)
  } finally {
    drop()
    forget()
  }
}

/** Counts the action's files as shown. Read again under the lock: another call may have counted since. */
function countShown(file: string, n: number): DiffRecord {
  const diff = readDiff(file)
  const files = diff?.steps[n - 1]?.files.map((one) => one.path) ?? []
  const counted = diff && { ...diff, shown: [...new Set([...diff.shown, ...files])] }
  if (!counted || !works(() => replaceFile(file, `${JSON.stringify(counted, null, 2)}\n`)))
    die(`dw diff show: the page is shown, but ${file} could not be written: its files are not counted`)
  return counted
}

/**
 * Waits until the page's last file is out. Stop, typing and a message end the wait, with their status, and so does the
 * Explainer's switch.
 *
 * It looks once also when the files are out already: Stop or a message may have come while the page was made.
 */
async function waitForFiles(dw: Dw, n: number, page: DiffPage): Promise<number> {
  const until = Math.ceil(page.startedAt + page.files.length * page.pace * 1000)
  while (true) {
    // The page is there: the advice to run the command again would show it twice
    const status = await contained(
      () => {
        yieldToUser(dw)
        return 0
      },
      (said) => dw.err(said.replaceAll('run this command again', 'go on with the next action')),
    )
    if (status !== 0) {
      dw.err(`dw diff show: action ${n} is on screen and its files are counted: do not show it again\n`)
      return status
    }
    if (!surfaceOn(dw, 'explainer')) {
      const kept = `the page of action ${n} is kept and its files are counted`
      dw.err(`${offLine(dw, 'dw diff show', ['explainer'], kept)}\n`)
      return SURFACE_OFF
    }
    if (dw.now() >= until) return 0
    await dw.sleep(200)
  }
}
