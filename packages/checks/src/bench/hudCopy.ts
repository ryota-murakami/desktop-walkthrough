import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, statSync, utimesSync } from 'node:fs'
import path from 'node:path'

import { isFile, isProgram } from '../../../dw/src/os/files.ts'

/**
 * Copies the HUD's programs of a state folder, one folder per version of its sources (issue 260), into the bench's, with
 * their digests: the bench's dw takes the one of this checkout (issue 178), and a run measures the walkthrough, not a
 * build.
 *
 * A digest is copied before its program: a build that runs meanwhile then leaves no digest, or a program newer than it, and
 * the bench's dw builds again.
 */
export function copyHudPrograms(from: string, to: string): void {
  const bin = path.join(from, 'bin')
  if (!existsSync(bin)) return
  for (const version of readdirSync(bin)) {
    const program = path.join(bin, version, 'StatusHUD')
    if (!isProgram(program) || !isFile(`${program}.sources`)) continue
    const folder = path.join(to, 'bin', version)
    mkdirSync(folder, { recursive: true })
    for (const file of [`${program}.sources`, program]) keepTime(file, path.join(folder, path.basename(file)))
  }
}

/** Copies the libraries of the Explainer's pages: the machine's own when they are there, so nothing is downloaded. */
export function copyLibraries(from: string, to: string): void {
  const libraries = path.join(from, 'explain/vendor')
  if (!existsSync(libraries)) return
  cpSync(libraries, path.join(to, 'explain/vendor'), { recursive: true, preserveTimestamps: true })
}

/** `cp -p`: dw takes a program for built only when it is no newer than its digest. */
function keepTime(from: string, to: string): void {
  copyFileSync(from, to)
  const { atime, mtime } = statSync(from)
  utimesSync(to, atime, mtime)
}
