import { accessSync, constants, existsSync, statSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import path from 'node:path'

/** What this machine has for the steps of scripts/check. */
export interface Machine {
  macos: boolean
  /** WebKit lays out only for the user logged in at the screen: not in CI, and not for another user over ssh. */
  atScreen: boolean
  /** The npm packages of the workspace are installed. */
  installed: boolean
  cores: number
  /** Whether a program of that name is on PATH. */
  has: (program: string) => boolean
}

export function thisMachine(root: string): Machine {
  const macos = process.platform === 'darwin'
  return {
    macos,
    atScreen: macos && statSync('/dev/console').uid === process.getuid?.(),
    installed: existsSync(path.join(root, 'node_modules')),
    cores: availableParallelism(),
    has: (program) =>
      (process.env['PATH'] ?? '').split(':').some((folder) => isProgram(path.join(folder || '.', program))),
  }
}

function isProgram(file: string): boolean {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}
