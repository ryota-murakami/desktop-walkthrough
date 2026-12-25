import type { Dw } from '../dw.ts'
import { Exit } from '../exit.ts'

/** The codes that `dw` itself stops an export with. The renderer and the builder have more (references/handout.md). */
export type HandoutCode =
  'HANDOUT_EMPTY' | 'HANDOUT_RECORD' | 'HANDOUT_VENDOR' | 'HANDOUT_RENDERER' | 'HANDOUT_OUT_EXISTS'

/** Ends the export with one line on standard output: the code, and what to do about it. */
export function stopExport(dw: Dw, code: HandoutCode, what: string): never {
  dw.out(`handout: ${code} ${what}\n`)
  throw new Exit(1)
}

/** A text without control characters: a record's name, a path or a message that quotes a page goes to the terminal. */
export const printable = (text: string): string => text.replace(/\p{Cc}/gu, '')
