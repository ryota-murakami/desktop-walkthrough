import type { Dw } from '../dw.ts'
import { objectOf, textIn } from '../os/json.ts'

/** A text area of the IDE's window. */
export interface TextArea {
  /** What is selected in it */
  text: string
  /** The first line of the selection */
  line: number | undefined
  /** The selection's rectangle on the screen: x, y, width, height */
  bounds: readonly number[]
  /** It has the keyboard */
  focused: boolean
}

/** What the IDE says of a window through accessibility, from `StatusHUD --editor-state`. */
export interface EditorState {
  /** The IDE answered. One that does not is worked without reading back */
  answered: boolean
  /** The role of what has the keyboard, '' when the IDE names nothing */
  focusedRole: string
  /** The IDE lists windows, and the one that was asked about is not among them */
  windowGone: boolean
  areas: TextArea[]
}

/** The window that dw asks the IDE about: by its title, as another window of the same IDE may come to the front. */
export interface EditorWindow {
  /** The HUD's program, whose windowless modes ask the IDE */
  hud: string
  pid: number
  title: string
}

const TEXT_AREA = 'AXTextArea'

/** Asks the IDE about its editors. Undefined when the program gave no answer that can be read. */
export async function editorState(
  dw: Dw,
  { hud, pid, title }: EditorWindow,
): Promise<EditorState | undefined> {
  const { stdout } = await dw.run(hud, ['--editor-state', String(pid), title], { stderr: 'ignore' })
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    return undefined
  }
  const state = objectOf(value)
  if (!state) return undefined
  const { windows, areas } = state
  return {
    answered: state['answered'] === true,
    focusedRole: textIn(state['focusedRole']),
    windowGone: typeof windows === 'number' && windows > 0 && !('window' in state),
    areas: Array.isArray(areas) ? areas.flatMap((area) => areaOf(area) ?? []) : [],
  }
}

function areaOf(value: unknown): TextArea | undefined {
  const area = objectOf(value)
  if (!area) return undefined
  const { text, line, bounds, focused } = area
  return {
    text: textIn(text),
    line: typeof line === 'number' ? line : undefined,
    bounds: Array.isArray(bounds) ? bounds.filter((one) => typeof one === 'number') : [],
    focused: focused === true,
  }
}

/** Whether a key may go out: an editor has the keyboard, or the IDE does not say who has it. */
export function editorMayHaveKeyboard(state: EditorState): boolean {
  return state.focusedRole === TEXT_AREA || state.focusedRole === ''
}

/** Whether the IDE says that the keyboard is out of every editor. A state that names no focused element proves nothing. */
export function keyboardIsOut(state: EditorState | undefined): boolean {
  if (!state || state.focusedRole === '' || state.focusedRole === TEXT_AREA) return false
  return !state.areas.some(({ focused }) => focused)
}

/** How many lines the editor with the keyboard has selected (its line ends); undefined when the IDE does not answer. */
export function selectedLines(state: EditorState | undefined): number | undefined {
  if (!state?.answered) return undefined
  return (state.areas.find(({ focused }) => focused)?.text ?? '').split('\n').length - 1
}

const withoutLastBreaks = (text: string): string => text.replace(/\n+$/, '')

/** The editors that have these lines selected, beginning at the line. */
export function areasWith(state: EditorState | undefined, lines: string, from: number): TextArea[] {
  const want = withoutLastBreaks(lines)
  return state?.areas.filter(({ text, line }) => withoutLastBreaks(text) === want && line === from) ?? []
}

/**
 * What the IDE's editors have selected, for a message: the line, how many characters, and whether it has the keyboard.
 * Never the text: another pane may have a secret selected.
 */
export function selectionsBrief(state: EditorState): string {
  return JSON.stringify(
    state.areas.map(({ text, line, focused }) => ({
      line: line ?? null,
      characters: [...text].length,
      focused,
    })),
  )
}
