import path from 'node:path'

import { match } from 'ts-pattern'

import { runDebug } from '../debug/program.ts'
import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { isFile } from '../os/files.ts'
import { demonstrationShown } from '../session/demonstration.ts'
import { withInput } from '../session/inputLock.ts'
import { stopOn } from '../session/state.ts'
import { isFocused } from '../windows/focus.ts'
import { editorState, keyboardIsOut, type EditorState, type EditorWindow } from './editor.ts'
import { projectOf } from './ide.ts'
import type { LinesToMark } from './prepare.ts'

/** How a move of the keyboard out of the editor ended. */
export type MovedOut =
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
export async function moveKeyboardOut(dw: Dw, lines: LinesToMark, editor: EditorWindow): Promise<MovedOut> {
  try {
    return await moveOut(dw, lines, editor)
  } catch (error) {
    // Stop, or a message, right before an act: what is left selected has to be said all the same
    if (error instanceof Exit && (error.status === 75 || error.status === 130))
      return { kind: 'interrupted', status: error.status }
    throw error
  }
}

async function moveOut(dw: Dw, lines: LinesToMark, editor: EditorWindow): Promise<MovedOut> {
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
    const { status } = await withInput(dw, () => runDebug(dw, action, { stdout: 'ignore', stderr: 'ignore' }))
    if (status === 0) return { kind: 'out' }
    if (status === 75 || status === 130) return { kind: 'interrupted', status }
    // Only while the same demonstration still has the keyboard
    const meanwhile = taken()
    if (meanwhile) return meanwhile
  }
  const args = ['--focus-project', String(editor.pid), editor.title]
  const { status } = await withInput(dw, () =>
    dw.run(editor.hud, args, { stderr: 'ignore', stdout: 'ignore' }),
  )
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
export async function leftSelected(
  dw: Dw,
  lines: LinesToMark,
  editor: EditorWindow,
  status: number,
): Promise<void> {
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

/** What the IDE said at two looks, 0.6 s apart, once the keyboard was moved out. */
export type TwoLooks = readonly [EditorState | undefined, EditorState | undefined]

/**
 * Looks twice that the keyboard is out of every editor: the IDE may give it back a moment later. Gives what the IDE said.
 *
 * An IDE that answers nothing cannot say where its keyboard is, and is not asked: that it was moved is all there is.
 */
export async function keyboardOut(dw: Dw, lines: LinesToMark, editor: EditorWindow): Promise<TwoLooks> {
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
