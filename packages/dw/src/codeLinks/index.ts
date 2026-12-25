import type { Dw } from '../dw.ts'

// The code-links lane owns this file: these stand here until the two come together, and answer that a text has no link.

export interface LocalPair {
  key: string
  file: string
}

export interface CodeLink {
  key: string
}

/** code_local_pair: one --local pair. */
export function localPair(_dw: Dw, url: string | undefined, file: string | undefined): LocalPair {
  return { key: url ?? '', file: file ?? '' }
}

/** code_links: the code links of a text. */
export function codeLinks(_markdown: string): CodeLink[] {
  return []
}

/** explain_code_enabled. */
export function codePreviewsOn(_dw: Dw): boolean {
  return true
}

/** code_gen. */
export function codeGeneration(_dw: Dw): string {
  return ''
}

export interface ReadCode {
  text: number | 'note'
  file: string
  origin?: string
  mode?: 'pairs' | 'shown' | 'names'
  again?: string
  markedFile?: string
  locals?: readonly LocalPair[]
  deadline?: number
  generation?: string
  byDw?: boolean
}

/** explain_code. */
export function readCode(_dw: Dw, _read: ReadCode): Promise<string> {
  return Promise.resolve('')
}
