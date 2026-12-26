import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { buildHud, knowsMode } from '../hud/program.ts'
import { markAction } from '../narration/status.ts'
import { remove, touch, works } from '../os/files.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { withInput } from '../session/inputLock.ts'
import { answerOf, desktop } from './desktop.ts'
import { requireFocus } from './focus.ts'
import { isWindowId } from './list.ts'
import { isSameWindow, shotPoint, shownWindow, type ShotPoint } from './shot.ts'

/** What dw click-xy was asked for. */
interface Click {
  x: number
  y: number
  target: string
  /** The picture of dw shot that the point is measured on; '' for a point of the screen */
  shot: string
  /** The name the element there has to have; '' to click whatever is there */
  expected: string
}

const USAGE = 'usage: dw click-xy [--shot <file>] X,Y --in <window> [--expect <name>]'

/**
 * `dw click-xy [--shot <png>] X,Y --in <w-ID|App> [--expect <name>]`: clicks a point after a look at the focus, the window
 * and the element there.
 *
 * The Mirror and the Notes float above every app, so they are off the screen while it clicks (the file mirror-suspend).
 */
export async function clickXy(dw: Dw, args: string[]): Promise<number> {
  const click = clickOf(args)
  await gate(dw)
  await requireFocus(dw, ['--in', click.target])
  // A first build takes seconds: the Mirror stays until the program is there
  const hud = click.expected === '' ? '' : await elementProgram(dw)
  yieldToUser(dw)
  markAction(dw)
  const suspend = path.join(dw.paths.home, 'mirror-suspend')
  const resume = (): void => void works(() => remove(suspend))
  const forget = dw.onExit(resume)
  if (!works(() => touch(suspend))) die('could not suspend the Mirror')
  try {
    await dw.sleep(450)
    yieldToUser(dw)
    const find = () => (click.shot === '' ? onScreen(dw, click, hud) : onShot(dw, click, hud))
    const { x, y } = await find()
    return await clickAt(dw, { x, y }, async () => {
      const again = await find()
      if (again.x !== x || again.y !== y) die('the window moved while the user asked something: click again')
    })
  } finally {
    resume()
    forget()
  }
}

function clickOf(args: readonly string[]): Click {
  let point = ''
  const options = { '--shot': '', '--expect': '', '--in': '' }
  const needs = {
    '--shot': '--shot needs the PNG from dw shot',
    '--expect': '--expect needs an element name',
    '--in': '--in needs a window',
  }
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '--shot' || word === '--expect' || word === '--in') {
      options[word] = args[++at] || die(needs[word])
    } else if (point === '') point = word
    else die(`unexpected argument: ${word}`)
  }
  const [, x, y] = /^(-?[0-9]+),(-?[0-9]+)$/.exec(point) ?? []
  if (x === undefined || y === undefined) die(USAGE)
  const { '--shot': shot, '--expect': expected, '--in': target } = options
  if (shot !== '' && !isWindowId(target)) die('--shot needs --in <w-ID> from dw shot')
  return { x: Number(x), y: Number(y), target, shot, expected }
}

/** The HUD's program for the look at the element. One built before that mode would start a second HUD. */
async function elementProgram(dw: Dw): Promise<string> {
  const program = await buildHud(dw)
  if (!program) die('could not build the HUD for the Accessibility check')
  if (!knowsMode(program.file, '--element-at'))
    die('the HUD has no --element-at mode: rebuild it before clicking')
  return program.file
}

/** The point to click for a pixel of a shot. The window is looked at again after the element, which can take seconds. */
async function onShot(dw: Dw, click: Click, hud: string): Promise<ShotPoint> {
  const point = await shotPoint(dw, click.shot, click.target, click)
  if (click.expected === '') return point
  await expectElement(dw, hud, point, click.expected)
  const again = await shotPoint(dw, click.shot, click.target, click)
  if (!isSameWindow(point.window, again.window)) {
    yieldToUser(dw)
    die('the window changed during the Accessibility check: take another shot')
  }
  return point
}

/** The point to click for a point of the screen: the same window has the focus, at the same place, after the look. */
async function onScreen(dw: Dw, click: Click, hud: string): Promise<{ x: number; y: number }> {
  if (click.expected === '') {
    await requireFocus(dw, ['--in', click.target])
    return click
  }
  const focused = async (): Promise<ShotPoint['window']> => {
    const window = await shownWindow(dw, click.target, 'focused')
    if (window) return window
    yieldToUser(dw)
    die(`refused: ${click.target} is not focused`)
  }
  const window = await focused()
  await expectElement(dw, hud, { window, x: click.x, y: click.y }, click.expected)
  if (!isSameWindow(window, await focused())) {
    yieldToUser(dw)
    die('the window changed during the Accessibility check: check the screen point again')
  }
  return click
}

/**
 * Ends the command unless the element at the point has the name, in this very window: a panel can cover it with another
 * element of the same name.
 */
async function expectElement(
  dw: Dw,
  hud: string,
  { window, x, y }: ShotPoint,
  expected: string,
): Promise<void> {
  const args = ['--element-at', String(x), String(y), window.id, String(window.pid)]
  const { status, stdout } = await dw.run(hud, args)
  // The Input box can take the focus while the app answers, also when the look itself failed
  yieldToUser(dw)
  const at = `${x},${y}`
  if (status === 2) {
    die(`refused: Accessibility could not confirm ${window.id} at ${at}. Check for a covering window`)
  }
  const name = stdout.replace(/\n+$/, '')
  if (status !== 0 || name === '')
    die(`no accessible name at ${at}: check the target and Accessibility permission`)
  if (name !== expected) die(`refused: expected '${expected}' at ${at}, found '${name}'`)
}

/** Clicks and prints agent-desktop's answer, a refusal too. Gives the status of the command. */
async function clickAt(
  dw: Dw,
  { x, y }: { x: number; y: number },
  look: () => Promise<void>,
): Promise<number> {
  const args = ['--headed', 'mouse-click', '--xy', `${x},${y}`]
  const { status, stdout } = await withInput(dw, () => desktop(dw, args, { finishes: true }), look)
  // The app gets the click before the Mirror comes back over it
  await dw.sleep(300)
  const answer = answerOf(stdout)
  if (!answer) die('could not read the click result')
  const { ok, error } = answer
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null
  dw.out(`${JSON.stringify({ ok: ok ?? null, error: code })}\n`)
  if (status !== 0) return status
  return ok === true ? 0 : 1
}
