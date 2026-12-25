import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { match } from 'ts-pattern'

import { runDebug } from '../debug/program.ts'
import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { buildHud } from '../hud/program.ts'
import { keycast } from '../narration/status.ts'
import { isFile } from '../os/files.ts'
import { objectOf } from '../os/json.ts'
import { stoppable } from '../os/stoppable.ts'
import { demonstrationShown } from '../session/demonstration.ts'
import { yieldToUser } from '../session/gate.ts'
import { stopOn } from '../session/state.ts'
import { answerOf, desktop } from '../windows/desktop.ts'
import { isFocused, requireFocus } from '../windows/focus.ts'
import { listWindows, type DesktopWindow } from '../windows/list.ts'
import { fitWindow } from '../windows/place.ts'
import {
  areasWith,
  editorMayHaveKeyboard,
  editorState,
  keyboardIsOut,
  selectedLines,
  selectionsBrief,
  type EditorState,
  type EditorWindow,
} from './editor.ts'
import { openInIde, projectOf, titleShows } from './ide.ts'
import { digestOf, type LinesToMark } from './prepare.ts'

/*
 * dw code: marks the lines a Note is about, in a JetBrains IDE (issue 76).
 *
 * Why it exists: an answer named lines the reader could not find in the editor. dw code opens the file at the first line
 * with the IDE's launcher, selects the lines with shift+down through dw press's own look at the focus, reads the selection
 * back, moves the keyboard out of the editor, so that the user's next key cannot change the file, and gives the rectangle
 * that dw note --anchor takes. Every step is read back; one that does not hold fails the command.
 */

/** Points the IDE's floating toolbar (Ask AI, Extract, Surround) takes under a selection: the anchor covers it. */
const TOOLBAR = 46
/** Points the rectangle may move between its two readings. More means that a tool window which opened moved the editor. */
const MOVED = 2

/** The lines that were marked. */
export interface MarkedLines {
  /** `X,Y,W,H`: the lines and the IDE's toolbar under them */
  rect: string
  /** The IDE read the selection back */
  checked: boolean
}

const windowOf = async (dw: Dw, id: string): Promise<DesktopWindow | undefined> =>
  (await listWindows(dw, { short: true, of: id }))?.find((one) => one.id === id)

/**
 * Opens the file at its first line and looks that the window shows it. Gives the window's title.
 *
 * dw code with a single line stops here: only a range, a pasted text or a Note needs the selection. From here on the IDE is
 * asked about this window by its title.
 */
export async function openLines(dw: Dw, lines: LinesToMark): Promise<string> {
  const { file, window, ide } = lines
  yieldToUser(dw)
  await requireFocus(dw, ['--in', window])
  yieldToUser(dw)
  if (!(await openInIde(dw, ide, file, lines.from))) {
    die(`the IDE's launcher (${ide.launcher}) did not open ${file} within 15 s: nothing was selected`)
  }
  let title = ''
  for (let look = 0; look < 40; look++) {
    title = (await windowOf(dw, window))?.title ?? ''
    if (titleShows(dw, title, file)) break
    yieldToUser(dw)
    await dw.sleep(200)
  }
  yieldToUser(dw)
  if (!titleShows(dw, title, file)) {
    die(`the IDE opened another file: its window's title is "${title}", not ${file}: nothing was selected`)
  }
  await fitWindow(dw, window)
  return title
}

/**
 * Opens the file, selects its lines, reads them back and moves the keyboard out of the editor.
 *
 * From the first key until the keyboard is known to be out of the editor, a way out leaves lines selected that the user's
 * next key would replace: `leftSelected` then moves the keyboard out and says so. Called by dw code and dw note --code
 * under the Notes' lock.
 */
export async function markLines(dw: Dw, lines: LinesToMark): Promise<MarkedLines> {
  const program = await buildHud(dw)
  if (!program) die("the HUD's program could not be built: dw code reads the selection back with it")
  const work = stoppable(dw)
  const title = await openLines(work.dw, lines)
  const editor = { hud: program.file, pid: lines.pid, title }
  await waitForEditor(work.dw, lines, editor)
  // Once, by whichever comes first: a signal that ends the call, or an end of the work itself
  let ending: Promise<void> | undefined
  const leave = (status: number): Promise<void> =>
    (ending ??= work.stop().then(() => leftSelected(dw, lines, editor, status)))
  const forget = dw.onExit(leave)
  let read: TwoLooks | undefined
  try {
    const checked = await selectLines(work.dw, lines, editor)
    await work.dw.sleep(300)
    if (checked) read = await keyboardOut(work.dw, lines, editor)
  } catch (error) {
    // The reason first, then what is left
    if (error instanceof Exit && error.message !== '') dw.err(`${error.message}\n`)
    await leave(error instanceof Exit ? error.status : 1)
    throw error instanceof Exit ? new Exit(error.status) : error
  } finally {
    forget()
  }
  const [x, y, width, height] = await stillRectangle(dw, lines, editor, read)
  if (digestOf(lines.file) !== lines.digest) {
    die(`${lines.file} changed while dw code ran: look at it in the IDE (Edit → Undo) before you go on`)
  }
  return { rect: [x, y, width, height + TOOLBAR].join(','), checked: read !== undefined }
}

/**
 * Waits until the editor has the keyboard, 8 s at most. An IDE that has it elsewhere (a search field, a dialog) gets no key.
 *
 * An IDE that has just opened its first editor answers slowly, and a key sent meanwhile timed out (CI, 2026-12-15). One
 * that answers nothing is not waited for.
 */
async function waitForEditor(dw: Dw, lines: LinesToMark, editor: EditorWindow): Promise<void> {
  await dw.sleep(400)
  let state = await editorState(dw, editor)
  for (let look = 1; look < 20 && !(state && editorMayHaveKeyboard(state)); look++) {
    yieldToUser(dw)
    await dw.sleep(400)
    state = await editorState(dw, editor)
  }
  if (state && !editorMayHaveKeyboard(state)) {
    die(
      `the editor of ${lines.file} did not take the keyboard within 8 s (it is in a ${state.focusedRole}): no key was sent; close what is open over the editor, then run the command again`,
    )
  }
}

/** Selects the lines key by key and moves the keyboard out. Gives whether the IDE read the selection back. */
async function selectLines(dw: Dw, lines: LinesToMark, editor: EditorWindow): Promise<boolean> {
  const { from, to, window, file } = lines
  const count = to - from + 1
  for (let key = 1; key <= count; key++) await selectNextLine(dw, window, editor, key, count)
  // The editor scrolls with an animation when the selection runs past its view
  await dw.sleep(1500)
  const state = await editorState(dw, editor)
  // Its title changed under the keys: another file came up
  if (state?.windowGone) {
    die(
      `the window "${editor.title}" of ${window} is gone or shows another file now: look at the editor, then run the command again`,
    )
  }
  const answered = state?.answered === true
  // Only the editor with the keyboard counts: in a split the other pane may still hold the same lines from before
  const area = areasWith(state, lines.text, from).find(
    ({ focused, bounds }) => focused && bounds.length === 4,
  )
  if (answered && !area) {
    die(
      `the selection in ${window} reads back as ${selectionsBrief(state)}, not lines ${from}-${to} of ${file}: look at the editor, then run the command again`,
    )
  }
  yieldToUser(dw)
  const moved = await moveKeyboardOut(dw, lines, editor)
  if (moved.kind === 'interrupted') throw new Exit(moved.status)
  if (moved.kind === 'failed') {
    die(
      `the keyboard could not be moved out of the editor (no MCP server answered ActivateProjectToolWindow, and the Project tool window did not take the keyboard): a key the user types would replace the selected lines of ${file}; open the Project tool window, then run the command again`,
    )
  }
  return answered
}

/**
 * Sends one shift+down. A key counts only when agent-desktop says that it was sent.
 *
 * One that was not sent is sent again, twice at most, and only when the IDE shows that the selection still holds the lines
 * before it: a key that may have gone out is never sent twice.
 */
async function selectNextLine(
  dw: Dw,
  window: string,
  editor: EditorWindow,
  key: number,
  count: number,
): Promise<void> {
  for (let tries = 0; ; tries++) {
    yieldToUser(dw)
    await requireFocus(dw, ['--in', window])
    yieldToUser(dw)
    keycast(dw, 'shift+down')
    const { stdout } = await desktop(dw, ['press', 'shift+down', '--window-id', window], {
      stderr: 'ignore',
      finishes: true,
    })
    const answer = answerOf(stdout)
    if (answer?.['ok'] === true) return
    // agent-desktop may give up on a key that is already on its way: the selection is read once the IDE had time for it
    await dw.sleep(500)
    if (tries < 2 && selectedLines(await editorState(dw, editor)) === key - 1) continue
    die(
      `the IDE did not take key ${key} of ${count} (shift+down: ${reasonOf(answer?.['error'])}): the lines are not all selected; run the command again`,
    )
  }
}

function reasonOf(error: unknown): string {
  const code = objectOf(error)?.['code'] ?? error
  if (code === undefined || code === null || code === false) return 'no answer'
  return typeof code === 'string' ? code : JSON.stringify(code)
}

/** What the IDE said at two looks, 0.6 s apart, once the keyboard was moved out. */
type TwoLooks = readonly [EditorState | undefined, EditorState | undefined]

/**
 * Looks twice that the keyboard is out of every editor: the IDE may give it back a moment later. Gives what the IDE said.
 *
 * An IDE that answers nothing cannot say where its keyboard is, and is not asked: that it was moved is all there is.
 */
async function keyboardOut(dw: Dw, lines: LinesToMark, editor: EditorWindow): Promise<TwoLooks> {
  const first = await editorState(dw, editor)
  await dw.sleep(600)
  const second = await editorState(dw, editor)
  if (!keyboardIsOut(first) || !keyboardIsOut(second)) {
    die(
      `the keyboard is still in an editor of ${lines.window}, or the IDE does not say where it is: a key the user types would replace the selected lines of ${lines.file}; nothing more was done`,
    )
  }
  return [first, second]
}

type Rectangle = readonly [number, number, number, number]

/**
 * The rectangle of the selected lines, from two readings 0.6 s apart. Ends the command when it moved or cannot be read.
 *
 * @param read - What the IDE said twice; undefined for an IDE that answers nothing.
 */
async function stillRectangle(
  dw: Dw,
  lines: LinesToMark,
  editor: EditorWindow,
  read: TwoLooks | undefined,
): Promise<Rectangle> {
  let first: Rectangle | undefined
  let second: Rectangle | undefined
  if (read) {
    if (areasWith(read[1], lines.text, lines.from).length !== 1) {
      die(
        `the same lines are selected in more than one editor of ${lines.window} (a split?): which one the Note belongs beside is not known; close the other editor, then run the command again`,
      )
    }
    ;[first, second] = read.map((state) => selectedRectangle(state, lines))
  } else {
    first = await bandRectangle(dw, lines, editor)
    await dw.sleep(600)
    second = await bandRectangle(dw, lines, editor)
  }
  if (!first || !second) {
    die(
      `the selection's rectangle could not be read in ${lines.window} (the IDE did not answer, and no selection's blue was found in a capture of the window)`,
    )
  }
  const { length } = first.filter((value, at) => Math.abs(value - second[at]!) > MOVED)
  if (length > 0) {
    die(
      `the selection's rectangle moved between two readings (${first.join(',')}, then ${second.join(',')}): a tool window that opened shifted the editor; run the command again`,
    )
  }
  return second
}

function selectedRectangle(state: EditorState | undefined, lines: LinesToMark): Rectangle | undefined {
  const area = areasWith(state, lines.text, lines.from).find(({ bounds }) => bounds.length === 4)
  return area && rectangleOf(area.bounds)
}

function rectangleOf(values: readonly number[]): Rectangle | undefined {
  const [x, y, width, height] = values.map(Math.round)
  return values.length === 4 ? [x!, y!, width!, height!] : undefined
}

/** From the selection's blue band in a capture of the window, for an IDE that answers nothing. */
async function bandRectangle(
  dw: Dw,
  { window: id }: LinesToMark,
  { hud }: EditorWindow,
): Promise<Rectangle | undefined> {
  const frame = (await windowOf(dw, id))?.frame
  // The picture is the user's screen: it goes however the call ends (issue 262)
  const folder = mkdtempSync(path.join(tmpdir(), 'dw-code.'))
  const drop = (): void => rmSync(folder, { recursive: true, force: true })
  const forget = dw.onExit(drop)
  try {
    const png = path.join(folder, 'window.png')
    const quiet = { stdout: 'ignore', stderr: 'ignore' } as const
    const taken = await dw.run('screencapture', ['-x', '-o', '-l', id.slice('w-'.length), png], quiet)
    if (taken.status !== 0 || !frame) return undefined
    const place = [frame.x, frame.y, frame.width].map(String)
    const band = await dw.run(hud, ['--selection-band', png, ...place], { stderr: 'ignore' })
    const values = band.stdout.trim().split(',').map(Number)
    return band.status === 0 && values.every(Number.isFinite) ? rectangleOf(values) : undefined
  } finally {
    drop()
    forget()
  }
}

/** How a move of the keyboard out of the editor ended. */
type MovedOut =
  | { kind: 'out' }
  | { kind: 'failed' }
  /** Stop (130), or the demonstration was taken back (75): no other way is tried after it */
  | { kind: 'interrupted'; status: 75 | 130 }

/**
 * Moves the keyboard out of the editor: with the IDE's own ActivateProjectToolWindow over its MCP server (PhpStorm and
 * WebStorm), else by giving the focus to the Project tool window through accessibility.
 *
 * Both are addressed to the IDE. A click could land on a surface of the HUD that lies over the tool window, an answer of a
 * Prompt card among them.
 */
async function moveKeyboardOut(dw: Dw, lines: LinesToMark, editor: EditorWindow): Promise<MovedOut> {
  const taken = (): MovedOut | undefined =>
    dw.call.demonstration !== '' && !demonstrationShown(dw)
      ? { kind: 'interrupted', status: stopOn(dw) ? 130 : 75 }
      : undefined
  const before = taken()
  if (before) return before
  const ide = { 'com.jetbrains.PhpStorm': 'phpstorm', 'com.jetbrains.WebStorm': 'webstorm' }[lines.ide.bundle]
  const project = projectOf(lines.file)
  if (ide !== undefined && project !== undefined) {
    const action = ['ide-action', '--ide', ide, '--project', project, 'ActivateProjectToolWindow']
    const { status } = await runDebug(dw, action, { stdout: 'ignore', stderr: 'ignore' })
    if (status === 0) return { kind: 'out' }
    if (status === 75 || status === 130) return { kind: 'interrupted', status }
    // Only while the same demonstration still has the keyboard
    const meanwhile = taken()
    if (meanwhile) return meanwhile
  }
  const args = ['--focus-project', String(editor.pid), editor.title]
  const { status } = await dw.run(editor.hud, args, { stderr: 'ignore', stdout: 'ignore' })
  return { kind: status === 0 ? 'out' : 'failed' }
}

/**
 * What a dw code that ends early leaves behind: lines selected in an editor that may still have the keyboard.
 *
 * It moves the keyboard out, unless the user stopped, began to type or has another window in front: their keyboard is not
 * taken from them. It says what the agent has to tell the user.
 *
 * @param status - What the command ends with.
 */
async function leftSelected(dw: Dw, lines: LinesToMark, editor: EditorWindow, status: number): Promise<void> {
  const users = status === 75 || status === 130 || stopOn(dw) || isFile(path.join(dw.paths.home, 'typing'))
  const out =
    !users &&
    (await isFocused(dw, lines.window)) &&
    match(await moveKeyboardOut(dw, lines, editor))
      .with({ kind: 'out' }, () => true)
      .with({ kind: 'failed' }, { kind: 'interrupted' }, () => false)
      .exhaustive()
  dw.err(
    out
      ? `dw: dw code ended before it was done: lines may still be selected in ${lines.window}; the keyboard was moved out of the editor\n`
      : `dw: dw code ended before it was done, with lines selected in ${lines.window} and the keyboard maybe in its editor: a key typed there replaces them. Say so on the bar (dw say), and run dw code again once the user is ready\n`,
  )
}
