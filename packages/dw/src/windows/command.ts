import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { refuseWhenOff } from '../session/surfaces.ts'
import { markAction } from '../narration/status.ts'
import { bringToFront, focusedBrief } from './focus.ts'
import { listWindows } from './list.ts'
import { fitWindow, tileWindows } from './place.ts'
import { placeStage } from './stage.ts'

/** `dw windows [App]`: one line for each window, its id first. Prints nothing when agent-desktop gives no list. */
export async function windows(dw: Dw, [app = '']: string[]): Promise<number> {
  for (const one of (await listWindows(dw)) ?? []) {
    if (app !== '' && one.app !== app) continue
    const focus = one.focused ? 'FOCUSED' : '-'
    const place = one.visible ? 'visible' : 'other-desktop/hidden'
    dw.out(`${[one.id, one.app, focus, place, [...one.title].slice(0, 70).join('')].join('\t')}\n`)
  }
  return 0
}

/** `dw front <w-ID|App> [App]`: gives a window or an app the focus and fits it under the Status bar. */
export async function front(dw: Dw, [target = '', app = '']: string[]): Promise<number> {
  if (target === '') die('usage: dw front <w-ID|App> [App]')
  await gate(dw)
  markAction(dw)
  await bringToFront(dw, target, app)
  // Asked before the last look at the user: who types or stops meanwhile gets 75 or 130, and no 0
  const focused = await focusedBrief(dw)
  yieldToUser(dw)
  await fitWindow(dw, target, 'focused')
  dw.out(`front: ${focused}\n`)
  return 0
}

/** `dw layout <left w-ID> <right w-ID>`: two windows side by side. */
export async function layout(dw: Dw, [left = '', right = '']: string[]): Promise<number> {
  if (left === '' || right === '') die('usage: dw layout <left w-ID> <right w-ID>')
  await gate(dw)
  const width = await tileWindows(dw, [left, right])
  dw.out(`layout: ${left} | ${right} (${width}pt each)\n`)
  return 0
}

/** `dw stage <w-ID> [PERCENT]`: the app's window on the left, the Explainer on the right. */
export async function stage(dw: Dw, [window = '', asked = '']: string[]): Promise<number> {
  const percent = asked || '42'
  if (window === '' || !/^[0-9]+$/.test(percent)) {
    die('usage: dw stage <w-ID> [explainer width in percent of the screen, default 42]')
  }
  await gate(dw)
  refuseWhenOff(dw, 'dw stage', 'explainer')
  const { app, explainer, bar } = await placeStage(dw, window, Number(percent))
  dw.out(
    `stage: ${window} ${app.width}pt wide on the left | explainer ${explainer.width}pt on the right | ${bar}\n`,
  )
  return 0
}
