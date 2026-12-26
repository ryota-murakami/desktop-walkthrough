import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { keycast } from '../narration/status.ts'
import { objectOf } from '../os/json.ts'
import { yieldToUser } from '../session/gate.ts'
import { withInput } from '../session/inputLock.ts'
import { answerOf, desktop } from '../windows/desktop.ts'
import { requireFocus } from '../windows/focus.ts'
import { areasWith, editorState, selectedLines, selectionsBrief, type EditorWindow } from './editor.ts'
import { moveKeyboardOut } from './keyboard.ts'
import type { LinesToMark } from './prepare.ts'

/** Selects the lines key by key and moves the keyboard out. Gives whether the IDE read the selection back. */
export async function selectLines(dw: Dw, lines: LinesToMark, editor: EditorWindow): Promise<boolean> {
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
    const args = ['press', 'shift+down', '--window-id', window]
    const { stdout } = await withInput(
      dw,
      () => desktop(dw, args, { stderr: 'ignore', finishes: true }),
      () => requireFocus(dw, ['--in', window]),
    )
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
