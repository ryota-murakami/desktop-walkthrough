import { existsSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { ideIsOpen, LEFT_ALONE, markIn, MOVED_OUT, type StandInIde } from './testing.ts'

// Value: protects=issue 76: --match fails for a text that is not in the file, for one that is there twice, with both places,
//   and for one line shorter than eight characters; nothing is opened then
//   fails_when=the first of two places is marked, or a text that is not there marks some other lines
test('dw code --match fails for text that is missing, there twice (with both places) or one short line, and opens nothing', async () => {
  // Arrange
  const { scratch, ide } = ideIsOpen()
  const paste = path.join(scratch.folder, 'paste.txt')
  const match = async (text: string): Promise<[number, string]> => {
    writeFileSync(paste, text)
    const { status, output } = await scratch.dw('code', ide.rule, '--match', paste, '--in', 'w-21')
    return [status, output]
  }
  // Act
  const missing = await match('nothing like this is here\n')
  const twice = await match("return Rule::exists('users', 'id')\n->where('account_status', 'active')\n")
  const short = await match('Rule\n')
  // Assert
  expect(missing).toEqual([1, `dw: the text in ${paste} is not in ${ide.rule}: nothing was marked\n`])
  expect(twice).toEqual([
    1,
    `dw: the text in ${paste} is in ${ide.rule} more than once (L2-3, L7-8): give the lines as <file>:<from>-<to>\n`,
  ])
  expect(short).toEqual([
    1,
    `dw: one pasted line of fewer than 8 characters matches too much: paste more of ${ide.rule}, or give the lines as <file>:<from>-<to>\n`,
  ])
  expect(ide.opened()).toEqual([])
})

// Value: protects=issue 76: a file that changes while dw code runs fails the command
//   fails_when=a change made by a key that reached the editor passes unseen; no_claim=what changed it
test('dw code fails when the file changed meanwhile and names it', async () => {
  // Act
  const { status, stderr, ide } = await markIn('changes-file')
  // Assert
  expect([status, stderr]).toEqual([
    1,
    `dw: ${ide.rule} changed while dw code ran: look at it in the IDE (Edit → Undo) before you go on\n`,
  ])
})

// Value: protects=issue 76: when the keyboard is still in the editor after dw code moved it out, no way out worked, or the IDE
//   names no focused element afterwards, dw code fails and says so: a key the user types would replace the selected lines;
//   and when two editors hold the same lines as their selection the Note's place would be a guess
//   fails_when=the command reports the lines marked while the next key would change the file, takes a state that names no
//   focused element for proof, or anchors the Note beside the other editor
//   no_claim=what the IDE does with --focus-project (tried in CI)
test('dw code fails when the keyboard is still in the editor, could not be moved out, is not named by the IDE, or two editors hold the lines', async () => {
  // Act
  const [stays, stuck, unnamed, both] = await Promise.all([
    markIn('focus-stays'),
    markIn('no-way-out'),
    markIn('no-role'),
    markIn('both-panes'),
  ])
  // Assert
  const stillIn = ({ ide }: { ide: StandInIde }): string =>
    `dw: the keyboard is still in an editor of w-21, or the IDE does not say where it is: a key the user types would replace the selected lines of ${ide.rule}; nothing more was done\n`
  expect([stays.status, stays.stderr]).toEqual([1, `${stillIn(stays)}${MOVED_OUT}`])
  expect([unnamed.status, unnamed.stderr]).toEqual([1, `${stillIn(unnamed)}${MOVED_OUT}`])
  expect(stuck.status).toBe(1)
  expect(stuck.stderr).toContain('dw: the keyboard could not be moved out of the editor')
  expect(stuck.stderr.endsWith(LEFT_ALONE)).toBe(true)
  expect(both.status).toBe(1)
  expect(both.stderr).toContain('the same lines are selected in more than one editor of w-21')
})

// Value: protects=no command runs from the text of a line range: one line of it looks like a range, another holds a command
//   fails_when=the range is checked line by line; no_claim=other arguments of dw
test('dw code runs nothing from a line range that holds a command, and opens nothing', async () => {
  // Arrange
  const { scratch, ide } = ideIsOpen()
  const ran = path.join(scratch.folder, 'ran-from-a-range')
  // Act
  const { status, output } = await scratch.dw('code', `${ide.rule}:3-5\na[$(touch ${ran})]`, '--in', 'w-21')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('dw code takes <file>:<from>[-<to>]')
  expect(existsSync(ran)).toBe(false)
  expect(ide.opened()).toEqual([])
})

// Value: protects=issue 76: no key goes out while the IDE shows a file whose name only holds this one's, or while the
//   keyboard is in another control; fails_when=shift+down reaches Rule.php.bak or a search field
//   no_claim=the titles every IDE shows
test('dw code sends no key into a file of a longer name or a search field', async () => {
  // Act
  const [longer, field] = await Promise.all([markIn('longer-name'), markIn('search-field')])
  // Assert
  expect([longer.status, longer.stderr]).toEqual([
    1,
    `dw: the IDE opened another file: its window's title is "project – Rule.php.bak", not ${longer.ide.rule}: nothing was selected\n`,
  ])
  expect([field.status, field.stderr]).toEqual([
    1,
    `dw: the editor of ${field.ide.rule} did not take the keyboard within 8 s (it is in a AXTextField): no key was sent; close what is open over the editor, then run the command again\n`,
  ])
  expect([longer.ide.state().keys, field.ide.state().keys]).toEqual([0, 0])
})

// Value: protects=issue 76: another file opened, a selection that reads back as other text (also while the pane beside it holds
//   the right lines), and a rectangle that moves between its two readings each fail the command; the message never holds what
//   is selected, which may be a secret
//   fails_when=dw code selects lines of another file, trusts a selection of another pane, prints a selection, or anchors a Note
//   to a rectangle that a tool window moved
test('dw code fails when another file opened, the selection reads back otherwise, or the rectangle moved', async () => {
  // Act
  const [other, wrong, split, moved] = await Promise.all([
    markIn('other-file'),
    markIn('wrong-text'),
    markIn('split'),
    markIn('moves'),
  ])
  // Assert
  expect([other.status, wrong.status, split.status, moved.status]).toEqual([1, 1, 1, 1])
  expect(other.stderr).toMatch(/opened another file: its window's title is "project – .*\/Other\.php"/)
  expect(other.ide.state().keys).toBe(0)
  expect(wrong.stderr).toContain(
    'the selection in w-21 reads back as [{"line":3,"characters":22,"focused":true}], not lines 3-5',
  )
  expect(split.stderr).toMatch(/reads back as .*"characters":22,"focused":true\}\], not lines 3-5/)
  expect(`${wrong.output}${split.output}`).not.toContain('SECRET')
  expect(moved.stderr).toBe(
    "dw: the selection's rectangle moved between two readings (100,200,600,60, then 104,200,600,60): a tool window that opened shifted the editor; run the command again\n",
  )
})

// Value: protects=issue 76: a window of an app that is no JetBrains IDE fails before anything is opened
//   fails_when=dw code sends keys to a text editor's window
test('dw code refuses a window of another app before it opens anything', async () => {
  // Arrange
  const { scratch, ide } = ideIsOpen('usual', 'w-30')
  // Act
  const { status, stderr } = await scratch.dw('code', `${ide.rule}:3-5`, '--in', 'w-30')
  // Assert
  expect([status, stderr]).toEqual([
    1,
    'dw: w-30 is a window of TextEdit, not of a JetBrains IDE: dw code marks lines in a JetBrains IDE (PhpStorm, WebStorm)\n',
  ])
  expect(ide.opened()).toEqual([])
})
