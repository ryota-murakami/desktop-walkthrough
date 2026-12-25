import type { Line } from '../lib/files.ts'
import { dwInBash } from './dwInBash.ts'
import { dwInTypeScript } from './dwInTypeScript.ts'

/** What the checks read out of the source of `dw`, in one of its languages. A part that is not there gives nothing. */
export interface DwSource {
  /** What a problem calls it. */
  name: string
  /** Its lines outside comments. */
  linesOfCode: (root: string) => Line[]
  /** Every HANDOUT_ code it raises. */
  handoutCodes: (root: string) => string[]
  /** What it holds of the Handout's contract; undefined for a value it takes from elsewhere. */
  handoutContract: (root: string) => HandoutContract
  /** The lines `dw` writes on the Status bar. */
  statusLines: (root: string) => StatusLines
}

/** The values that `dw`, the renderer and the builder have to agree on. */
export interface HandoutContract {
  pageLimitMs?: number
  runLimitMs?: number
  /** The first bytes of every Handout. */
  head?: string
}

export interface StatusLines {
  /** The template each call names: its row in hud/NavigationRules.swift. */
  templates: string[]
  problems: string[]
}

/** `dw` in each of its languages. The bash one goes with the bash file: this entry and dwInBash.ts (issue 310). */
export const DW_SOURCES: readonly DwSource[] = [dwInTypeScript, dwInBash]
