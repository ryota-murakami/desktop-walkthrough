import { readFileSync } from 'node:fs'

import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { dayOf, hourMinute } from '../os/clock.ts'
import { fileSize, isFile, works } from '../os/files.ts'
import { lastHandOver, rulesFile, rulesList } from './list.ts'

/**
 * `dw rules [NAME]`: the rule files with the last hand-over, or the text of one.
 *
 * Why it exists: the Bridge hands the rules over. This is for looking, and for a session without a Bridge, where the line
 * of dw go sends the agent here. Ends with 2 for a name that no rule file has, 3 for a file that cannot be read.
 */
export function rules(dw: Dw, args: string[]): number {
  if (!isFile(rulesFile(dw))) die(`the list of rule files is missing: ${rulesFile(dw)}`)
  const [wanted = ''] = args
  if (wanted !== '') {
    printRule(dw, wanted)
    return 0
  }
  dw.out('The rule files of a walkthrough, in the order the plugin hands them to the agent:\n')
  for (const { name, file } of rulesList(dw)) {
    const size = isFile(file) ? `${String(fileSize(file)).padStart(7)} B ` : 'MISSING   '
    dw.out(`  ${name.padEnd(20)} ${size} ${file}\n`)
  }
  dw.out(`last hand-over: ${handOverWords(dw)}\n`)
  return 0
}

function printRule(dw: Dw, wanted: string): void {
  const rule = rulesList(dw).find(({ name }) => name === wanted)
  if (!rule) throw new Exit(2, `dw: rules: no rule file is named '${wanted}' (dw rules lists them)`)
  if (!isFile(rule.file)) throw new Exit(3, `dw: rules: the rule file '${wanted}' is missing: ${rule.file}`)
  // A file that is there and cannot be read gives the agent that was sent here no rule
  if (!works(() => dw.out(readFileSync(rule.file, 'utf8')))) {
    throw new Exit(3, `dw: rules: the rule file '${wanted}' cannot be read: ${rule.file}`)
  }
}

function handOverWords(dw: Dw): string {
  const last = lastHandOver(dw)
  if (!last) return 'none yet'
  const to = dw.session !== '' && last.session === dw.session ? 'this session' : 'another session'
  const missing = last.missing.length > 0 ? `, missing: ${last.missing.join(', ')}` : ''
  return `${last.files} file(s) to ${to} at ${dayOf(last.at)} ${hourMinute(last.at)} (${last.why}), ${last.state}${missing}`
}
