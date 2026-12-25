import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { keptNotesOf, notesAreShown, plainNoteOf } from '../note/testing.ts'
import { eventually, type Outcome } from '../testing/scratch.ts'
import type { Scenario } from './standInIde.ts'
import { ideIsOpen, leftInTemporary, type StandInIde } from './testing.ts'

/** Runs dw code on lines 3 to 5 of Rule.php with an IDE that does as the scenario says. */
async function markIn(scenario: Scenario): Promise<Outcome & { ide: StandInIde }> {
  const { scratch, ide } = ideIsOpen(scenario)
  return { ...(await scratch.dw('code', `${ide.rule}:3-5`, '--in', 'w-21')), ide }
}

const LEFT_ALONE =
  'dw: dw code ended before it was done, with lines selected in w-21 and the keyboard maybe in its editor: a key typed there replaces them. Say so on the bar (dw say), and run dw code again once the user is ready\n'
const MOVED_OUT =
  'dw: dw code ended before it was done: lines may still be selected in w-21; the keyboard was moved out of the editor\n'

// Value: protects=the editor's selection while another dw code opens a file
//   fails_when=the second command can switch files between two keys; no_claim=the editor's response to a key
test('a second dw code cannot open another file between selection keys and succeeds after the first finishes', async () => {
  // Arrange: the first command stands still after its first key
  const { scratch, ide } = ideIsOpen()
  const other = path.join(path.dirname(ide.rule), 'Other.php')
  writeFileSync(other, readFileSync(ide.rule))
  ide.change({ holdAt: 'key 1' })
  const first = scratch.start(['code', `${ide.rule}:3-5`, '--in', 'w-21'])
  await ide.isHeld()
  // Act
  const openOther = ['code', `${other}:7`, '--in', 'w-21']
  const meanwhile = await scratch.start(openOther, { env: { DW_LOCK_WAIT: '0' } }).done
  ide.goOn()
  const { status } = await first.done
  const after = await scratch.dw(...openOther)
  // Assert
  expect(meanwhile.status).toBe(1)
  expect(meanwhile.output).toContain('being changed by another dw')
  expect([status, after.status]).toEqual([0, 0])
  expect(ide.opened()).toEqual([`${ide.rule}:3`, `${other}:7`])
})

// Value: protects=a line without a range puts the caret there and selects nothing
//   fails_when=the line is selected, or the keyboard leaves the editor
test('dw code opens a line without selecting text or moving the keyboard out of the editor', async () => {
  // Arrange
  const { scratch, ide } = ideIsOpen()
  // Act
  const { status, stdout } = await scratch.dw('code', `${ide.rule}:3`, '--in', 'w-21')
  // Assert
  expect([status, stdout]).toEqual([0, `opened: ${ide.rule} L3\n`])
  expect(ide.opened()).toEqual([`${ide.rule}:3`])
  expect(ide.state()).toMatchObject({ keys: 0, keyboard: 'editor' })
})

// Value: protects=issue 76: dw code <file>:3-5 opens the file at line 3 with the IDE's launcher, waits for the title, sends
//   shift+down three times, reads the selection back, gives the keyboard to the Project tool window without a click, and
//   prints the rectangle with the IDE's 46 pt toolbar added; the file is left as it was
//   fails_when=the lines are counted otherwise (the off-by-one of 2026-12-15), the keyboard stays in the editor, another
//   program runs after a key; no_claim=a real JetBrains IDE (tried in CI, docs/development/pitfalls.md)
test('dw code opens the file at the line, selects the lines key by key, reads them back, moves the keyboard out and prints their rectangle', async () => {
  // Arrange
  const { scratch, ide } = ideIsOpen()
  const before = readFileSync(ide.rule, 'utf8')
  // Act
  const { status, stdout } = await scratch.dw('code', `${ide.rule}:3-5`, '--in', 'w-21')
  // Assert
  expect([status, stdout]).toEqual([0, `marked: ${ide.rule} L3-5 at 100,200,600,106\n`])
  expect(ide.opened()).toEqual([`${ide.rule}:3`])
  expect(ide.state()).toMatchObject({ keys: 3, keyboard: 'tool' })
  const sent = scratch.calls('agent-desktop').filter(([command]) => command !== 'list-windows')
  expect(sent).toEqual([1, 2, 3].map(() => ['press', 'shift+down', '--window-id', 'w-21']))
  // The IDE is asked about the window that dw named by its title
  const asked = ide.calls().filter((call) => call[1]?.startsWith('--'))
  expect(new Set(asked.map((call) => call.slice(2).join(' ')))).toEqual(
    new Set([`${ide.state().pids['w-21']} project – ${ide.rule}`]),
  )
  expect(readFileSync(ide.rule, 'utf8')).toBe(before)
})

/** How a dw code on its way is ended. */
const interruptions = {
  typing: ({ hud }: ReturnType<typeof ideIsOpen>) => hud.typing(true),
  stop: ({ scratch }: ReturnType<typeof ideIsOpen>) => scratch.write('bridge/stop', 'on\n'),
  window: ({ ide }: ReturnType<typeof ideIsOpen>) => ide.change({ front: 'w-30' }),
  term: (_open: ReturnType<typeof ideIsOpen>, pid: number) => process.kill(pid, 'SIGTERM'),
}

// Value: protects=issue 262: the lines dw code compares the selection with, and the picture of the IDE's window it takes when
//   the IDE answers nothing, do not stay on the disk, however it ends: before the first key and after it, by typing, by Stop,
//   by another window that comes to the front, and by a signal; and it says what it left selected
//   fails_when=a way out forgets the file (40 lay in the temporary folder on 2026-12-24), or says nothing of the selection
//   no_claim=a command ended with KILL
test("dw code leaves none of the user's lines on the disk, whatever ends it, and says what it left selected", async () => {
  // Arrange: before the first key the keyboard is in a search field; after it the program that sends key 2 waits
  const ways = [
    { when: 'search-field', how: 'typing', status: 75, said: false },
    { when: 'search-field', how: 'stop', status: 130, said: false },
    { when: 'key 2', how: 'typing', status: 75, said: true },
    { when: 'key 2', how: 'stop', status: 130, said: true },
    { when: 'key 2', how: 'window', status: 1, said: true },
    { when: 'key 2', how: 'term', status: 143, said: true },
    { when: 'picture', how: 'term', status: 143, said: false },
  ] as const
  // Act
  const ended = await Promise.all(
    ways.map(async ({ when, how }) => {
      const scenario = { 'search-field': 'search-field', 'key 2': 'usual', picture: 'silent' } as const
      const open = ideIsOpen(scenario[when])
      open.ide.change({ holdAt: when })
      const marking = open.scratch.start(['code', `${open.ide.rule}:3-5`, '--in', 'w-21'])
      if (when === 'search-field')
        await eventually(() => open.ide.calls().some((call) => call[1] === '--editor-state'))
      else await open.ide.isHeld()
      interruptions[how](open, marking.pid)
      open.ide.goOn()
      const { status, output } = await marking.done
      const said = output.includes('dw code ended before it was done')
      return { when, how, status, said, left: leftInTemporary(open.scratch) }
    }),
  )
  // Assert
  expect(ended).toEqual(ways.map((way) => ({ ...way, left: [] })))
})

// Value: protects=issue 76: --match finds pasted lines whatever their line ends, with the first line the end of a line and
//   the last one the start of one
//   fails_when=Windows line ends, a byte order mark or a partial first or last line make pasted code unfound
//   no_claim=what the Mirror's paste holds
test('dw code --match finds pasted lines with Windows line ends, a BOM, blank lines around them and partial first and last lines', async () => {
  // Arrange
  const { scratch, ide } = ideIsOpen()
  const paste = path.join(scratch.folder, 'paste.txt')
  writeFileSync(
    paste,
    "\uFEFF\r\n  'account_status', 'active')\r\n->whereNull('deleted_at')  \r\n)->valid\r\n\r\n\r\n",
  )
  // Act
  const { status, stdout } = await scratch.dw('code', ide.rule, '--match', paste, '--in', 'w-21')
  // Assert
  expect([status, stdout]).toEqual([0, `marked: ${ide.rule} L3-5 at 100,200,600,106\n`])
  expect(ide.state().keys).toBe(3)
})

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

// Value: protects=issue 76, finding 13: a key counts only when agent-desktop says ok: true, and the user who begins to type ends
//   the command before the next key. After the refused key the keyboard is moved out and dw says so; after the user began to
//   type their keyboard is left alone, and dw says what a key in the editor would do
//   fails_when=a refused key is taken for sent, keys go on while the user types, a way out after the first key says nothing of
//   the selection it leaves, or the keyboard is taken from a user who types; no_claim=agent-desktop's own answers
test('dw code counts a key only on ok: true and gives way to the user before every key; a way out after the first key says what it leaves', async () => {
  // Arrange
  const { scratch, hud, ide } = ideIsOpen()
  ide.change({ holdAt: 'key 2' })
  // Act
  const refused = await markIn('refuses-2')
  const typed = scratch.start(['code', `${ide.rule}:3-5`, '--in', 'w-21'])
  await ide.isHeld()
  hud.typing(true)
  ide.goOn()
  const { status, stderr } = await typed.done
  // Assert
  expect([refused.status, refused.stderr]).toEqual([
    1,
    `dw: the IDE did not take key 2 of 3 (shift+down: WINDOW_NOT_FOUND): the lines are not all selected; run the command again\n${MOVED_OUT}`,
  ])
  expect([refused.ide.state().keys, refused.ide.focusMoves()]).toEqual([1, 1])
  expect(status).toBe(75)
  expect(stderr).toContain('the user has begun to type a message in the HUD')
  expect(stderr.endsWith(LEFT_ALONE)).toBe(true)
  expect([ide.state().keys, ide.focusMoves()]).toEqual([2, 0])
})

// Value: protects=issue 76: a key agent-desktop says it did not send (TIMEOUT: the IDE had just opened its first editor, CI on
//   2026-12-15) is sent again when the IDE shows that the selection still holds the lines before it; one whose answer timed
//   out but which the selection shows taken is never sent twice
//   fails_when=a timed-out first key ends the command although nothing went out, or one line too many is selected
//   no_claim=what agent-desktop sends in a real timeout
test('dw code sends a key again only when the IDE shows it was not taken, and never sends one that went out twice', async () => {
  // Act
  const [again, taken] = await Promise.all([markIn('timeout-once-1'), markIn('taken-timeout-2')])
  // Assert
  expect([again.status, again.stdout]).toEqual([0, `marked: ${again.ide.rule} L3-5 at 100,200,600,106\n`])
  expect(again.ide.state().keys).toBe(3)
  expect(taken.status).toBe(1)
  expect(taken.stderr).toContain('did not take key 2 of 3 (shift+down: TIMEOUT)')
  expect(taken.ide.state().keys).toBe(2)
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

/** Starts the stand-in for PhpStorm's MCP server. Gives its address, and the calls that it received. */
async function mcpServer(folder: string): Promise<{ url: string; calls: () => unknown[] }> {
  const fixtures = path.resolve(import.meta.dirname, '../../../../fixtures/debug')
  const at = (name: string): string => path.join(folder, name)
  writeFileSync(at('scene.json'), '{}')
  writeFileSync(at('requests.jsonl'), '')
  const server = spawn(
    process.execPath,
    [
      path.join(fixtures, 'stand-in-ide.mjs'),
      '--tools',
      path.join(fixtures, 'tools-list.json'),
      ...['--scene', at('scene.json'), '--requests', at('requests.jsonl'), '--port-file', at('port')],
    ],
    { stdio: 'ignore' },
  )
  onTestFinished(() => void server.kill())
  const port = await eventually(() => existsSync(at('port')) && readFileSync(at('port'), 'utf8').trim())
  const calls = (): unknown[] =>
    readFileSync(at('requests.jsonl'), 'utf8')
      .split('\n')
      .filter((line) => line.includes('invoke_ide_action'))
      .map((line) => (JSON.parse(line) as { arguments: unknown }).arguments)
  return { url: `http://127.0.0.1:${port}/stream`, calls }
}

// Value: protects=issue 76: where the IDE answers nothing to accessibility, PhpStorm's own ActivateProjectToolWindow moves the
//   keyboard out over its MCP server, in the project's folder, the rectangle comes from the selection's colour, and the line
//   says that the lines were not read back
//   fails_when=an IDE that answers nothing passes as read back, or no way out of the editor is tried
//   no_claim=the real capture
test('dw code in a PhpStorm that answers nothing moves the keyboard out over MCP and says the lines were not read back', async () => {
  // Arrange
  const { scratch, ide } = ideIsOpen('silent', 'w-22')
  const mcp = await mcpServer(ide.folder)
  scratch.env['DW_DEBUG_MCP_URL'] = mcp.url
  // Act
  const { status, stdout } = await scratch.dw('code', `${ide.rule}:3-5`, '--in', 'w-22')
  // Assert
  expect([status, stdout]).toEqual([0, `marked: ${ide.rule} L3-5 at 100,200,600,106 (not read back)\n`])
  expect(mcp.calls()).toEqual([
    expect.objectContaining({ projectPath: path.join(ide.folder, 'project') }) as unknown,
  ])
  expect(ide.focusMoves()).toBe(0)
  expect(leftInTemporary(scratch)).toEqual([])
})

// Value: protects=issue 76: dw note --code marks the lines first and shows the Note with their rectangle as its anchor and the
//   lines in their own label, with whether the IDE read them back (未確認 when it did not)
//   fails_when=the Note is shown without its code marked, claims lines the IDE did not read back, or the reading card beside it
//   is not told which code it is about (issue 238); no_claim=the row's drawing (U315)
test('dw note --code marks the lines first, anchors the Note to them and labels them, with whether the IDE read them back', async () => {
  // Arrange: the project is no git checkout, so the place is the whole path
  const [read, silent] = [ideIsOpen(), ideIsOpen('silent')]
  // Act
  const kept = await read.scratch.dw(
    ...[
      'note',
      '答え',
      '--keep',
      '--title',
      'この 3 行は何？',
      '--code',
      `${read.ide.rule}:3-5`,
      '--in',
      'w-21',
    ],
  )
  const plain = await silent.scratch.dw('note', '説明', '--code', `${silent.ide.rule}:4`, '--in', 'w-21')
  // Assert
  expect([kept.status, plain.status]).toEqual([0, 0])
  expect(keptNotesOf(read.scratch)[0]?.note).toMatchObject({
    anchor: [100, 200, 600, 106],
    lines: 'L3-5',
    linesChecked: true,
    code: `${read.ide.rule}:3-5`,
  })
  expect(plainNoteOf(silent.scratch)).toMatchObject({
    lines: 'L4',
    linesChecked: false,
    code: `${silent.ide.rule}:4`,
  })
  expect(plain.stdout).toContain(`marked: ${silent.ide.rule} L4 at 100,200,600,106 (not read back)\n`)
})

// Value: protects=issue 238: what dw note writes says whether the Note is about code: the place of a step, "-" for a text that
//   holds code, nothing for sentences
//   fails_when=the reading card of a code run has no Playground, or that of a sentence has it
test("dw note says which code its Note is about: a step's place, a text with code, and none for sentences", async () => {
  // Arrange
  const { scratch } = notesAreShown()
  const notes = [
    ['合計を `total()` が返します。', '--step', '合計', '--place', 'Cart.php:7-13'],
    ['ブラウザに戻ります。', '--step', '表示', '--place', 'ブラウザ'],
    ['動かす例です。\n\n```php\necho 1;\n```'],
    ['この画面で商品を選びます。'],
  ]
  // Act
  const about: unknown[] = []
  for (const args of notes) {
    await scratch.dw('note', ...args)
    about.push(plainNoteOf(scratch)?.['code'])
  }
  // Assert
  expect(about).toEqual(['Cart.php:7-13', undefined, '-', undefined])
})
