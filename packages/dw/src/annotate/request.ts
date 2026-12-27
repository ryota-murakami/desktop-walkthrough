import { randomInt } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { remove, replaceFile, works } from '../os/files.ts'
import { fieldsOf, readObject, textOf } from '../os/json.ts'
import { hudAlive } from '../session/state.ts'

/** The picture that `@x…,…` counts in: its size in pixels, and where its window is in points. */
export interface AnnotationShot {
  width: number
  height: number
  frame: [number, number, number, number]
}

/** What the HUD is asked to show (`AnnotateRequest` in hud/Annotation.swift). */
export interface AnnotateRequest {
  /** The script; '' takes away what is out. */
  text: string
  /** The window that names are looked for in: its number, as in `w-<number>`. */
  window?: number | undefined
  shot?: AnnotationShot | undefined
  /** The demonstration it runs in: without one the HUD scrolls no other app. */
  demonstration?: string | undefined
}

/** One target that was not shown, and why. */
export interface MissingTarget {
  line: string
  why: string
  near: string[]
}

/** How far the HUD is with a request (`AnnotateReceipt` in hud/Annotation.swift). */
export interface AnnotateReceipt {
  drawn: number
  written: number
  missing: MissingTarget[]
  state: string
  why: string
}

const requestFolder = (dw: Dw): string => path.join(dw.paths.bridge, 'annotate')
const receiptFile = (dw: Dw, id: string): string => path.join(dw.paths.bridge, 'annotate-shown', `${id}.json`)

/**
 * Hands a request to the HUD, in a file of its own: two callers never write over each other. Gives its id, or undefined
 * when the file could not be written.
 */
export function askHud(dw: Dw, request: AnnotateRequest): string | undefined {
  const id = `${process.pid}-${randomInt(1_000_000)}`
  const file = path.join(requestFolder(dw), `${dw.now()}-${id}.json`)
  const written = works(() => {
    mkdirSync(requestFolder(dw), { recursive: true })
    replaceFile(file, `${JSON.stringify({ v: 1, id, ...request })}\n`)
  })
  return written ? id : undefined
}

/** Gives a request up: what is written stays, the rest does not come. */
export function cancelRequest(dw: Dw, id: string): void {
  works(() => replaceFile(path.join(requestFolder(dw), `${id}.cancel`), ''))
}

/** The receipt of a request; undefined until the HUD took it. */
export function readReceipt(dw: Dw, id: string): AnnotateReceipt | undefined {
  const receipt = readObject(receiptFile(dw, id))
  if (!receipt) return undefined
  const missing = Array.isArray(receipt['missing']) ? receipt['missing'].map(fieldsOf) : []
  return {
    drawn: Number(receipt['drawn']) || 0,
    written: Number(receipt['written']) || 0,
    missing: missing.map((one) => ({
      line: textOf(one['line']),
      why: textOf(one['why']),
      near: Array.isArray(one['near']) ? one['near'].map(textOf) : [],
    })),
    state: textOf(receipt['state']),
    why: textOf(receipt['why']),
  }
}

/** Takes a receipt away once it was read to its end. */
export function dropReceipt(dw: Dw, id: string): void {
  works(() => remove(receiptFile(dw, id)))
}

/**
 * Takes what is out off the screen, without a wait.
 *
 * Called where something else begins: dw step, dw act, dw clear. A Side answer that was not read yet stays.
 */
export function clearAnnotations(dw: Dw): void {
  if (hudAlive(dw)) askHud(dw, { text: '' })
}
