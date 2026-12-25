import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

/** A line of a file. */
export interface Line {
  /** The file as the problem names it: its path from the root. */
  file: string
  /** From 1. */
  number: number
  text: string
}

/** A line as grep prints it, for a problem that is the line itself. */
export function lineAsFound({ file, number, text }: Line): string {
  return `${file}:${number}:${text}`
}

/** The lines of a text. The line break at its end begins no line. */
export function linesOf(text: string): string[] {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/** The number of the line that a place of a text stands in, from 1. */
export function lineAt(text: string, place: number): number {
  let line = 1
  for (let at = text.indexOf('\n'); at !== -1 && at < place; at = text.indexOf('\n', at + 1)) line++
  return line
}

/**
 * The text of a file under the root; undefined when it is not there. Throws for one that is there and cannot be read, as a
 * link to a file that is gone: scripts/check names it, because a check that read nothing found nothing out.
 */
export function readIn(root: string, file: string): string | undefined {
  try {
    return readFileSync(path.join(root, file), 'utf8')
  } catch {
    if (!lstatSync(path.join(root, file), { throwIfNoEntry: false })) return undefined
    throw new Error(`${file}: cannot be read`)
  }
}

/** The text of a file that a check is about. Throws when it is not there too: that check would pass with nothing read. */
export function textOf(root: string, file: string): string {
  const text = readIn(root, file)
  if (text === undefined) throw new Error(`${file} is missing: this check reads it`)
  return text
}

/** The files of a folder under the root whose names have the ending, in the order of their names. None without the folder. */
export function filesIn(root: string, folder: string, ending: string): string[] {
  if (!existsSync(path.join(root, folder))) return []
  return readdirSync(path.join(root, folder), { withFileTypes: true })
    .filter((entry) => !entry.isDirectory() && !entry.name.startsWith('.') && entry.name.endsWith(ending))
    .map((entry) => `${folder}/${entry.name}`)
    .toSorted()
}

/** The same for a folder that a check is about. Throws when it holds none: that check would pass with nothing read. */
export function filesOf(root: string, folder: string, ending: string): string[] {
  const files = filesIn(root, folder, ending)
  if (files.length === 0) throw new Error(`${folder}/ holds no ${ending} file: this check reads them`)
  return files
}

/** The files under a folder and its folders, in the order of their paths, without node_modules and dist. */
export function filesUnder(root: string, folder: string, wanted: (file: string) => boolean): string[] {
  if (!existsSync(path.join(root, folder))) return []
  return readdirSync(path.join(root, folder), { withFileTypes: true })
    .flatMap((entry) => {
      const file = `${folder}/${entry.name}`
      if (!entry.isDirectory()) return wanted(file) ? [file] : []
      return entry.name === 'node_modules' || entry.name === 'dist' ? [] : filesUnder(root, file, wanted)
    })
    .toSorted()
}

/** Whether a file is a test: `*.test.ts`, `*.test.tsx`, `*.spec.ts` or `*.spec.tsx`. */
export function isTest(file: string): boolean {
  return /\.(?:test|spec)\.tsx?$/.test(file)
}
