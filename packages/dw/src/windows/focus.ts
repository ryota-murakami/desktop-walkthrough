import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { hudProgramThere, knowsMode } from '../hud/program.ts'
import { yieldToUser } from '../session/gate.ts'
import { withInput } from '../session/inputLock.ts'
import { answerOf, desktop, desktopFor } from './desktop.ts'
import { listWindows, type DesktopWindow } from './list.ts'

/**
 * The window that has the focus when it is the target, a window id or an app's name; undefined when it is not.
 *
 * On the desktop the user sees: an app keeps its focused window when the user goes to an empty desktop, and a key would
 * then go where nobody looks. The list can miss a window while an app is busy, so it is asked twice. Called before every
 * key and click.
 */
export async function focusedWindow(dw: Dw, target: string): Promise<DesktopWindow | undefined> {
  for (let look = 0; look < 2; look++) {
    const windows = await listWindows(dw, { of: target })
    const found = windows?.find(
      ({ id, app, focused, visible }) => focused && visible !== false && (id === target || app === target),
    )
    if (found) return found
    await dw.sleep(300)
  }
  return undefined
}

/** Whether the target has the focus (`focusedWindow`). */
export async function isFocused(dw: Dw, target: string): Promise<boolean> {
  return (await focusedWindow(dw, target)) !== undefined
}

/** What has the focus, in words for a message: `w-12 Safari`, `none ` when nothing has, '' without a list of windows. */
export async function focusedBrief(dw: Dw): Promise<string> {
  const windows = await listWindows(dw)
  if (!windows) return ''
  const found = windows.find(({ focused }) => focused)
  return `${found?.id ?? 'none'} ${found?.app ?? ''}`
}

/** Whether a window is open but not where the user looks: on another desktop, or in the Dock. */
export async function isOnAnotherDesktop(dw: Dw, id: string): Promise<boolean> {
  return (await listWindows(dw, { of: id }))?.some((one) => one.id === id && one.visible === false) ?? false
}

/** Clicks an app's icon in the Dock, as a person goes to an app on another desktop. False without such an icon. */
async function clickDock(dw: Dw, app: string): Promise<boolean> {
  const { stdout } = await desktop(dw, ['snapshot', '--surface', 'dock', '-i', '--compact'], {
    stderr: 'ignore',
  })
  const ref = refNamed(answerOf(stdout), app)
  if (ref === undefined) return false
  // Finding the icon took time of its own
  yieldToUser(dw)
  const click = await withInput(dw, () =>
    desktop(dw, ['click', ref, '--timeout-ms', '1000'], { stdout: 'ignore', stderr: 'ignore' }),
  )
  return click.status === 0
}

/** The reference of the first element of that name in a snapshot, wherever it lies in it. */
function refNamed(value: unknown, name: string): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  if ('name' in value && value.name === name && 'ref_id' in value && typeof value.ref_id === 'string') {
    return value.ref_id
  }
  for (const part of Object.values(value)) {
    const found = refNamed(part, name)
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * Brings the process of a window to the front with that window, chosen in the process's own Window menu, which goes to its
 * desktop and takes it out of the Dock too. False when the menu does not name it: no entry has its title, or two have.
 *
 * Why first: it takes a tenth of a second, and the Dock knows an app by its name alone, while the user's Chrome beside the
 * demonstration's is a second process of that name (issue 244).
 *
 * @param known - The window's entry of a list just read, which saves reading another.
 */
export async function showWindow(dw: Dw, id: string, known?: DesktopWindow): Promise<boolean> {
  const program = await hudProgramThere(dw)
  if (program === undefined || !knowsMode(program, '--show-window')) return false
  const window = known ?? (await listWindows(dw))?.find((one) => one.id === id)
  if (!window) return false
  yieldToUser(dw)
  const args = ['--show-window', String(window.pid ?? 'null'), window.title]
  return (
    (await withInput(dw, () => dw.run(program, args, { stdout: 'ignore', stderr: 'ignore' }))).status === 0
  )
}

/**
 * Has agent-desktop raise a window and give it the focus, for 1.5 s at most. Whether it came is `isFocused`'s to say.
 *
 * It raises the window at once and then looks for the focus: at a Chrome window it did so for its full 5 s though the
 * window had it, and Stop had to wait (issue 244). `--headed`: it refuses to raise a window without it.
 */
export async function focusById(dw: Dw, id: string): Promise<void> {
  // The step before this one can take seconds: a window that leaves full screen
  yieldToUser(dw)
  await withInput(dw, () => desktopFor(dw, 1500, ['--headed', 'focus-window', '--window-id', id]))
}

/**
 * Gives a window or an app the focus, also from another desktop, from behind a full-screen app and out of the Dock. Ends
 * the command when it does not come. The window keeps its frame.
 *
 * @param app - The app's name in the Dock; looked up when it is needed and left out.
 * @param known - The window's entry of a list just read.
 */
export async function bringToFront(dw: Dw, target: string, app = '', known?: DesktopWindow): Promise<void> {
  const came = target.startsWith('w-')
    ? await windowToFront(dw, target, app, known)
    : (await isFocused(dw, target)) || (await appToFront(dw, target))
  // Asked before the last look at the user: who types or stops meanwhile still gets 75 or 130
  const focused = came ? '' : await focusedBrief(dw)
  yieldToUser(dw)
  if (!came) die(`could not bring ${target} to the front (focused: ${focused})`)
}

async function windowToFront(dw: Dw, id: string, name: string, known?: DesktopWindow): Promise<boolean> {
  // Each step that takes the focus gives way first: the user may have begun to type
  yieldToUser(dw)
  if ((await showWindow(dw, id, known)) && (await isFocused(dw, id))) return true
  yieldToUser(dw)
  await focusById(dw, id)
  if (await isFocused(dw, id)) return true
  // A window on another desktop is not reachable by its id: the Dock switches desktops first
  const windows = name === '' ? await listWindows(dw, { short: true, evenFailed: true }) : undefined
  const app = name || (windows?.find((one) => one.id === id)?.app ?? '')
  if (app !== '') await clickDock(dw, app)
  for (let look = 1; look <= 8; look++) {
    await dw.sleep(400)
    yieldToUser(dw)
    await focusById(dw, id)
    if (await isFocused(dw, id)) return true
    // The app came with a window of another desktop. Its icon goes on to its next desktop
    if (app !== '' && look % 2 === 0 && look < 8 && (await isOnAnotherDesktop(dw, id)))
      await clickDock(dw, app)
  }
  return false
}

async function appToFront(dw: Dw, app: string): Promise<boolean> {
  if (!(await clickDock(dw, app))) {
    const quiet = { stdout: 'ignore', stderr: 'ignore' } as const
    // Starts the process without taking the focus, looks again, then activates it with a short limit
    yieldToUser(dw)
    await withInput(dw, () => desktop(dw, ['launch', app], quiet))
    yieldToUser(dw)
    await withInput(dw, () =>
      desktop(dw, ['--headed', 'launch', app, '--activate', '--timeout', '1000'], quiet),
    )
  }
  for (let look = 0; look < 10; look++) {
    await dw.sleep(400)
    yieldToUser(dw)
    if (await isFocused(dw, app)) return true
  }
  return false
}

/**
 * The window that has the focus, for a command that ends with `--in <w-ID|App>`; ends the command when the target has not
 * got it. Keys and coordinates go to whatever is focused, so the target is always named.
 */
export async function requireFocus(dw: Dw, args: readonly string[]): Promise<DesktopWindow> {
  const [flag, target = ''] = args
  if (flag !== '--in' || target === '') {
    die('missing --in <w-ID|App>: keys and coordinates go to whatever is focused, so name the target')
  }
  const window = await focusedWindow(dw, target)
  if (window) return window
  const focused = await focusedBrief(dw)
  // The Input box may have taken the focus while agent-desktop looked
  yieldToUser(dw)
  die(`refused: ${target} is not focused (focused: ${focused}). Run: dw front ${target}`)
}
