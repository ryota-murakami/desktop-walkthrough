import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { buildHud } from '../hud/program.ts'
import { stoppable } from '../os/stoppable.ts'
import { keyboardOut, leftSelected, type TwoLooks } from './keyboard.ts'
import { openLines, waitForEditor } from './open.ts'
import { digestOf, type LinesToMark } from './prepare.ts'
import { stillRectangle } from './rectangle.ts'
import { selectLines } from './select.ts'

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

/** The lines that were marked. */
export interface MarkedLines {
  /** `X,Y,W,H`: the lines and the IDE's toolbar under them */
  rect: string
  /** The IDE read the selection back */
  checked: boolean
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
