import type { Dw } from '../dw.ts'
import { isFile, readText } from '../os/files.ts'
import { rulesFile, rulesList } from '../rules/list.ts'

/** The most characters of the private notes: each walkthrough adds to them, and every start hands them over whole (issue 267). */
const LONGEST_NOTES = 20_000

/**
 * The doctor's lines about the rule files.
 *
 * One of the plugin's own that is gone gets a ✗. One outside it, the private notes or the agent-desktop skill, is only
 * said: the agent is told when the rules are handed over. So are private notes that grew too long.
 */
export function ruleLines(dw: Dw): string[] {
  if (!isFile(rulesFile(dw))) return [`✗ the list of rule files is missing: ${rulesFile(dw)}`]
  const rules = rulesList(dw)
  const lines: string[] = []
  let missing = 0
  for (const { name, file } of rules) {
    // Characters, not bytes: a Japanese one has three
    const length = name === 'notes' ? [...(readText(file) ?? '')].length : 0
    if (length > LONGEST_NOTES) {
      lines.push(
        `• ${file} has ${length} characters, more than ${LONGEST_NOTES}, and every start hands it to the agent whole: ask the user which entries can go`,
      )
    }
    if (isFile(file)) continue
    missing++
    lines.push(
      file.startsWith(`${dw.paths.plugin}/`)
        ? `✗ rule file '${name}' is missing: ${file}`
        : `• rule file '${name}' is missing: ${file} (the agent is told so when the rules are handed over)`,
    )
  }
  if (missing === 0)
    lines.push(`✓ rule files (${rules.length} of scripts/rules: the plugin hands them to the agent)`)
  return lines
}
