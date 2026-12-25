import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { readWord, replaceFile, works } from '../os/files.ts'

const LEVELS = ['low', 'medium', 'high', 'session']
const USAGE = 'usage: dw effort [low|medium|high|session]\n'

/**
 * How hard the agent thinks during a walkthrough. The Bridge reads the same file at each model step and takes another
 * word, or no file, as medium too (`walkthroughEffort` in hooks/mirror.ts). Called by dw effort and by dw start's report.
 */
export function effortSetting(dw: Dw): string {
  const word = readWord(path.join(dw.paths.home, 'agent-effort'))
  return LEVELS.includes(word) ? word : 'medium'
}

/**
 * `dw effort [low|medium|high|session]`: sets it when a word is given, then prints the setting in force (issue 80).
 *
 * Any other argument ends with 2 and writes nothing.
 */
export function effort(dw: Dw, args: string[]): number {
  const [level = ''] = args
  if (args.length > 1 || (level !== '' && !LEVELS.includes(level))) {
    dw.err(USAGE)
    return 2
  }
  const file = path.join(dw.paths.home, 'agent-effort')
  if (level !== '' && !works(() => replaceFile(file, `${level}\n`))) {
    die(`the effort was not changed (${file} could not be written)`)
  }
  dw.out(`effort: ${effortSetting(dw)}\n`)
  return 0
}
