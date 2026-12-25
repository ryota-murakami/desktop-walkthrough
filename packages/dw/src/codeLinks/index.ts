import type { Dw } from '../dw.ts'

/*
 * A stand-in for the code-links lane, by the contract of the port: it reads no code and finds no link, so that a page is
 * shown without one. The lane's own file takes its place.
 */

/** One --local pair: the file of this Mac that a link opens. */
export interface LocalPair {
  key: string
  file: string
}

/** A code link of a text. */
export interface CodeLink {
  key: string
}

/** What `readCode` reads. */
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

export function localPair(_dw: Dw, url: string | undefined, file: string | undefined): LocalPair {
  return { key: url ?? '', file: file ?? '' }
}

export function codeLinks(_markdown: string): CodeLink[] {
  return []
}

export function codePreviewsOn(_dw: Dw): boolean {
  return true
}

export function codeGeneration(_dw: Dw): string {
  return ''
}

export function codeDeadline(dw: Dw): number {
  return dw.now() + 20_000
}

export function readCode(_dw: Dw, _read: ReadCode): Promise<string> {
  return Promise.resolve('')
}

export function clearCode(_dw: Dw): Promise<void> {
  return Promise.resolve()
}
