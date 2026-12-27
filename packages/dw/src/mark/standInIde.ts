import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/*
 * The programs that dw code meets, as one stand-in: agent-desktop, `open`, the windowless modes of the HUD's program and
 * `screencapture`. Node runs this file for each of them: `node standInIde.ts <folder> <program> <arguments>`.
 *
 * What an IDE would show lies in <folder>/state.json (IdeState): the launcher opens a file at a line, each shift+down
 * selects one line more, and the HUD's program reads the selection from there as the IDE's accessibility would. A test
 * changes the state meanwhile, and reads it at the end.
 */

/** What the IDE and the Mac do otherwise than usual. */
export type Scenario =
  | 'usual'
  /** The IDE answers nothing to accessibility */
  | 'silent'
  /** The keyboard is in a search field */
  | 'search-field'
  /** The editor holds another selection than the lines */
  | 'wrong-text'
  /** The pane with the keyboard holds other text, and the one beside it the lines */
  | 'split'
  /** Both panes hold the lines */
  | 'both-panes'
  /** The second reading after the keyboard left the editor lies 4 points further right: a tool window opened */
  | 'moves'
  /** The IDE names no focused element once the keyboard was moved */
  | 'no-role'
  /** The Project tool window does not take the keyboard */
  | 'no-way-out'
  /** The IDE gives the keyboard back to the editor */
  | 'focus-stays'
  /** The launcher opens another file */
  | 'other-file'
  /** The window shows a file whose name only holds this one's */
  | 'longer-name'
  /** The file changes as it is opened */
  | 'changes-file'
  /** agent-desktop refuses the second key */
  | 'refuses-2'
  /** The first key times out once before it is sent */
  | 'timeout-once-1'
  /** The second key goes out, and the answer says that it timed out */
  | 'taken-timeout-2'

/** The IDE as it is now. */
export interface IdeState {
  scenario: Scenario
  /** The window in front */
  front: string
  /** Of the IDE's windows */
  title: string
  /** The process of each window's app */
  pids: Record<string, number>
  /** The file that the editor shows, the line of its caret and the shift+down keys since */
  file: string
  caret: number
  keys: number
  keyboard: 'editor' | 'tool'
  /** The program that waits after its work until the test lets it go on, such as `key 2` or `picture` */
  holdAt: string
  /** The process of the tests: a program that waits ends with it */
  tests: number
}

const [folder = '', program = '', ...args] = process.argv.slice(2)
const file = path.join(folder, 'state.json')
const state = JSON.parse(readFileSync(file, 'utf8')) as IdeState

function change(over: Partial<IdeState>): void {
  // Read again: the test may have changed it meanwhile
  const now = { ...(JSON.parse(readFileSync(file, 'utf8')) as IdeState), ...over }
  writeFileSync(`${file}.part`, JSON.stringify(now))
  renameSync(`${file}.part`, file)
}

/** One time only: the first call of that name gives true. */
function isFirst(name: string): boolean {
  const mark = path.join(folder, name)
  if (existsSync(mark)) return false
  writeFileSync(mark, '')
  return true
}

/** Tells the test that this program is where it was to wait, and waits for the test's word, no longer than the tests run. */
function hold(at: string): void {
  if (state.holdAt !== at) return
  writeFileSync(path.join(folder, 'held'), '')
  // The signal 0 throws, and so ends the program, once the process of the tests is gone
  while (process.kill(state.tests, 0) && !existsSync(path.join(folder, 'go-on')))
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
}

const print = (value: unknown): void => void process.stdout.write(`${JSON.stringify(value)}\n`)

function listWindows(): void {
  const window = (id: string, app: string, title: string): object => ({
    id,
    pid: state.pids[id],
    app_name: app,
    title,
    is_focused: state.front === id,
    visible: true,
    bounds: { x: 0, y: 25, width: 1200, height: 800 },
  })
  print({
    ok: true,
    data: [
      window('w-21', 'Stand-in IDE', state.title),
      window('w-22', 'PhpStorm', state.title),
      window('w-30', 'TextEdit', 'memo.txt'),
    ],
  })
}

function pressKey(): void {
  const key = state.keys + 1
  const refused = (code: string): void => print({ ok: false, error: { code } })
  if (state.scenario === 'refuses-2' && key === 2) return refused('WINDOW_NOT_FOUND')
  if (state.scenario === 'timeout-once-1' && key === 1 && isFirst('timed-out')) return refused('TIMEOUT')
  change({ keys: key })
  hold(`key ${key}`)
  if (state.scenario === 'taken-timeout-2' && key === 2) refused('TIMEOUT')
  else print({ ok: true, data: {} })
}

/** `open -W -g -n -a <launcher> --args --line <n> --column 0 <file>`. */
function openFile(): void {
  const opened = args.at(-1) ?? ''
  const shown = {
    'other-file': path.join(path.dirname(opened), 'Other.php'),
    'longer-name': 'Rule.php.bak',
  }
  const { scenario } = state
  const title = scenario === 'other-file' || scenario === 'longer-name' ? shown[scenario] : opened
  if (scenario === 'changes-file') appendFileSync(opened, '// changed\n')
  change({
    title: `project – ${title}`,
    file: opened,
    caret: Number(args[args.indexOf('--line') + 1]),
    keys: 0,
    keyboard: 'editor',
  })
}

function editorState(): void {
  const { scenario, keys, caret, keyboard } = state
  if (scenario === 'silent') return print({ trusted: true, answered: false, areas: [], windows: 0 })
  const lines =
    keys === 0
      ? []
      : readFileSync(state.file, 'utf8')
          .split(/\r?\n/)
          .slice(caret - 1, caret - 1 + keys)
  const selected = lines.map((line) => `${line}\n`).join('')
  const isOther = scenario === 'wrong-text' || (scenario === 'split' && keys > 0)
  const text = isOther ? 'SECRET-in-another-pane' : selected
  const x = scenario === 'moves' && keyboard === 'tool' && !isFirst('read-once') ? 104 : 100
  const beside = { text: selected, line: caret, bounds: [700, 200, 600, 60], focused: false }
  const own = { text, line: caret, bounds: [x, 200.4, 600, keys * 20], focused: keyboard === 'editor' }
  const role =
    scenario === 'search-field' ? 'AXTextField' : keyboard === 'editor' ? 'AXTextArea' : 'AXOutline'
  print({
    trusted: true,
    answered: true,
    window: 'the window dw named',
    windows: 1,
    ...(scenario === 'no-role' && keyboard === 'tool' ? {} : { focusedRole: role }),
    areas: [
      ...((scenario === 'split' || scenario === 'both-panes') && keys > 0 ? [beside] : []),
      ...(text === '' ? [] : [own]),
    ],
  })
}

function moveKeyboard(): void {
  if (state.scenario === 'no-way-out') process.exitCode = 1
  else if (state.scenario !== 'focus-stays') change({ keyboard: 'tool' })
}

appendFileSync(path.join(folder, 'calls.jsonl'), `${JSON.stringify([program, ...args])}\n`)
if (program === 'agent-desktop' && args[0] === 'list-windows') listWindows()
else if (program === 'agent-desktop' && args[0] === 'press') pressKey()
else if (program === 'open') openFile()
else if (program === 'screencapture') {
  writeFileSync(args.at(-1) ?? '', 'picture')
  hold('picture')
} else if (args[0] === '--editor-state') editorState()
else if (args[0] === '--focus-project') moveKeyboard()
else if (args[0] === '--selection-band') process.stdout.write('100,200,600,60\n')
else process.exitCode = 2
