import { readIn } from '../lib/files.ts'

/** Swift keeps a text of at most 15 bytes in the instructions themselves, and in no place where a search finds it. */
const LONGEST_HIDDEN = 15
/** A mode the HUD's program takes: a case of runEditorModeIfAsked, or a comparison in main.swift. */
const MODE = /(?:\bcase|\.first ==) "(--[a-z-]+)"/g

/**
 * Finds a windowless mode of the HUD's program that `dw` could not find in it.
 *
 * Why: `dw` asks a program for a mode only when the mode's name stands in the file (`knowsMode` in packages/dw), as an older
 * HUD would take it for a state folder and start. A short name is there only as a part of a longer text: `--microphone`
 * worked by hand, and `dw doctor` said nothing about the microphone (issue 323).
 */
export function hudModesFound(root: string): string[] {
  const sources = ['hud/main.swift', 'hud/EditorState.swift'].map((file) => readIn(root, file) ?? '')
  const usage = sources.join('\n').match(/"usage: StatusHUD [^"]*"/)?.[0] ?? ''
  const modes = sources.flatMap((text) => [...text.matchAll(MODE)].map(([, mode = '']) => mode))
  if (modes.length === 0) return ['no mode of the HUD found in hud/main.swift and hud/EditorState.swift']
  const hidden = modes.filter((mode) => mode.length <= LONGEST_HIDDEN && !usage.includes(`StatusHUD ${mode}`))
  if (hidden.length === 0) return []
  return [
    ...hidden,
    'dw does not find a mode this short in the built HUD: name it in the usage text of hud/EditorState.swift',
  ]
}
