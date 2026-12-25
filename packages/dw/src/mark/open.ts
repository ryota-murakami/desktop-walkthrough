import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { yieldToUser } from '../session/gate.ts'
import { requireFocus } from '../windows/focus.ts'
import { listWindows, type DesktopWindow } from '../windows/list.ts'
import { fitWindow } from '../windows/place.ts'
import { editorMayHaveKeyboard, editorState, type EditorWindow } from './editor.ts'
import { openInIde, titleShows } from './ide.ts'
import type { LinesToMark } from './prepare.ts'

/** The window of the IDE as agent-desktop lists it now. */
export const windowOf = async (dw: Dw, id: string): Promise<DesktopWindow | undefined> =>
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
 * Waits until the editor has the keyboard, 8 s at most. An IDE that has it elsewhere (a search field, a dialog) gets no key.
 *
 * An IDE that has just opened its first editor answers slowly, and a key sent meanwhile timed out (CI, 2026-12-15). One
 * that answers nothing is not waited for.
 */
export async function waitForEditor(dw: Dw, lines: LinesToMark, editor: EditorWindow): Promise<void> {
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
