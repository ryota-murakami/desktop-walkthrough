import { chmodSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { parseRulesList, rulePath, rulesMessage } from '../../../../hooks/rules.ts'
import { makeScratch, type Scratch } from '../testing/scratch.ts'

/** A home that holds the private notes and no agent-desktop skill. */
function homeWithNotes(): { scratch: Scratch; notes: string } {
  const scratch = makeScratch()
  scratch.env['TZ'] = 'UTC'
  scratch.env['CLAUDE_CODE_SESSION_ID'] = 'sess-rules'
  const notes = scratch.writeAt(path.join(scratch.home, '.config/desktop-walkthrough/notes.md'), '# Notes\n')
  return { scratch, notes }
}

/** The names dw rules lists, `!` behind one that is missing. */
const listed = (output: string): string[] =>
  output
    .split('\n')
    .filter((line) => line.startsWith('  '))
    .map((line) => line.trim().split(/ +/))
    .map(([name, size]) => `${name}${size === 'MISSING' ? '!' : ''}`)

const lastLine = (output: string): string => output.trimEnd().split('\n').at(-1)!

// Value: protects=issue 101: dw rules shows which files the plugin hands to the agent, which are missing and the last
//   hand-over; with a name it prints that file, which a Bridge that cannot hand the rules over asks of the agent
//   fails_when=the list leaves a rule out, a missing file looks present, a file that cannot be read ends with 0 (the agent
//   would go on with no rule), or another session's hand-over is said to be this one's
test("dw rules lists Claude Code's rule files in order with the missing ones and the last hand-over, prints one by name, and exits 2 for an unknown name and 3 for a file that is missing or cannot be read", async () => {
  // Arrange
  const { scratch, notes } = homeWithNotes()
  // Act
  const all = await scratch.dw('rules')
  const one = await scratch.dw('rules', 'notes')
  const unknown = await scratch.dw('rules', 'nope')
  const missing = await scratch.dw('rules', 'agent-desktop')
  chmodSync(notes, 0o000)
  const unreadable = await scratch.dw('rules', 'notes')
  chmodSync(notes, 0o644)
  scratch.write(
    'bridge/rules.json',
    '{"session":"sess-rules","state":"in force","at":1797476642664,"why":"compaction","files":[{"name":"skill","chars":1},{"name":"hud","chars":2}],"missing":["notes"]}\n',
  )
  const handedHere = await scratch.dw('rules')
  const handedElsewhere = await scratch.start(['rules'], { env: { CLAUDE_CODE_SESSION_ID: 'sess-other' } })
    .done
  // Assert
  expect([all.status, listed(all.output), lastLine(all.output)]).toEqual([
    0,
    [
      'skill',
      'this-mac',
      'notes',
      'pitfalls',
      'hud',
      'explainer-markup',
      'records',
      'handout',
      'debug',
      'playground',
      'agent-desktop!',
      'agent-desktop-macos!',
    ],
    'last hand-over: none yet',
  ])
  expect([one.status, one.output]).toEqual([0, '# Notes\n'])
  expect([unknown.status, unknown.output]).toEqual([
    2,
    "dw: rules: no rule file is named 'nope' (dw rules lists them)\n",
  ])
  expect([missing.status, missing.output]).toEqual([
    3,
    `dw: rules: the rule file 'agent-desktop' is missing: ${scratch.home}/.claude/skills/agent-desktop/SKILL.md\n`,
  ])
  expect([unreadable.status, unreadable.output]).toEqual([
    3,
    `dw: rules: the rule file 'notes' cannot be read: ${notes}\n`,
  ])
  expect(lastLine(handedHere.output)).toBe(
    'last hand-over: 2 file(s) to this session at 2026-12-17 03:04 (compaction), in force, missing: notes',
  )
  expect(lastLine(handedElsewhere.output)).toBe(
    'last hand-over: 2 file(s) to another session at 2026-12-17 03:04 (compaction), in force, missing: notes',
  )
})

// Value: protects=dw rules and the Bridge read the same list (#101, #165)
//   fails_when=the two disagree about which files the agent gets, or where ~ points
//   seam=the real list and hooks/rules.ts, with a home that holds the notes alone
test('dw rules and the Claude Code Bridge agree on every rule file in order, including missing files', async () => {
  // Arrange
  const { scratch } = homeWithNotes()
  const list = parseRulesList(readFileSync(path.join(scratch.plugin, 'scripts/rules'), 'utf8'))
  const texts = list.map((file) => {
    const place = rulePath(file, scratch.plugin, scratch.home)
    return { file, text: existsSync(place) ? readFileSync(place, 'utf8') : undefined }
  })
  // Act
  const { output } = await scratch.dw('rules')
  const { files, missing } = rulesMessage(texts, scratch.plugin)
  // Assert
  expect(listed(output).filter((name) => !name.endsWith('!'))).toEqual(files.map(({ name }) => name))
  expect(listed(output).filter((name) => name.endsWith('!'))).toEqual(missing.map((name) => `${name}!`))
  expect(listed(output).map((name) => name.replace('!', ''))).toEqual(list.map(({ name }) => name))
  expect(missing).toContain('agent-desktop')
})
