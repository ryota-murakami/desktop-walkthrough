import { rmSync } from 'node:fs'

import { expect, test } from 'vitest'

import { contained } from '../exit.ts'
import type { RunResult } from '../os/run.ts'
import { hudProgram } from '../hud/program.ts'
import type { Outcome, Scratch } from '../testing/scratch.ts'
import { press } from './press.ts'
import { actions, demonstration, list, user, walkthrough } from './standIns.ts'

const CHROME = { id: 'w-42', app_name: 'Google Chrome', visible: true, bounds: { height: 800 } }
const FOCUSED = list({ ...CHROME, is_focused: true })

// Value: protects=a user who begins to type while dw looks at the focus gets no key into their message
//   fails_when=the key goes out, or is drawn, after the look alone
test('dw press yields after its look at the focus without writing keycast or sending the key (exit 75)', async () => {
  // Arrange
  const { scratch } = demonstration()
  scratch.program('agent-desktop', `[ "$1" != list-windows ] || { ${user.types}; echo '${FOCUSED}'; }`)
  // Act
  const { status } = await scratch.dw('press', 'cmd+k', '--in', 'Google Chrome')
  // Assert
  expect(status).toBe(75)
  expect([scratch.read('keycast'), actions(scratch)]).toEqual([undefined, []])
})

// seam=the function outside a demonstration, where the gate waits; the user begins again in its last half second
test('gate yields after its 0.5 s pause when typing resumes before dw press acts (exit 75)', async () => {
  // Arrange
  const { scratch } = walkthrough()
  scratch.write('typing', '')
  let calls = 0
  const { dw } = scratch.call({
    sleep: (ms) => {
      if (ms === 200) rmSync(scratch.at('typing'))
      if (ms === 500) scratch.write('typing', '')
      return Promise.resolve()
    },
    run: (): Promise<RunResult> => {
      calls++
      return Promise.resolve({ status: 0, stdout: FOCUSED, stderr: '', ended: undefined })
    },
  })
  // Act
  const status = await contained(() => press(dw, ['cmd+k', '--in', 'Google Chrome']), dw.err)
  // Assert
  expect([status, calls, scratch.read('keycast')]).toEqual([75, 0, undefined])
})

/** The HUD's program with --release-modifiers. It and agent-desktop note their calls in one file, so the order shows. */
function withHudProgram(status = 0): Scratch {
  const { scratch } = demonstration()
  scratch.placeHud(
    `if [ "$1" = --release-modifiers ]; then
  echo "StatusHUD $*" >> "$DW_HOME/order"
  [ ${status} = 0 ] || echo "StatusHUD --release-modifiers: Shift stays set (stand-in)" >&2
  exit ${status}
fi`,
  )
  return scratch
}

/** agent-desktop where the target has the focus, which answers every action with ok and ends with STATUS. */
function answersOk(scratch: Scratch, target = 'TextEdit', status = 0): void {
  scratch.program(
    'agent-desktop',
    `if [ "$1" = list-windows ]; then echo '${list({ ...CHROME, app_name: target, is_focused: true })}'; exit 0; fi
echo "ad $*" >> "$DW_HOME/order"; echo '{"ok":true}'; exit ${status}`,
  )
}

const order = (scratch: Scratch): string[] => scratch.read('order')?.trimEnd().split('\n') ?? []

// Value: protects=issue 77: agent-desktop's press leaves no modifier set, so a release after it would only cost a process a
//   key; a press keeps its answer
//   fails_when=a release runs after presses again, or the answer changes; no_claim=what agent-desktop posts
test("dw press and dw ad press send the key and start no other program, and keep the press's answer", async () => {
  // Arrange
  const [app, window, ad] = [withHudProgram(), withHudProgram(), withHudProgram()]
  answersOk(app)
  answersOk(window)
  answersOk(ad, 'TextEdit', 3)
  // Act
  const pressed = await app.dw('press', 'shift+down', '--in', 'TextEdit')
  const windowPress = await window.dw('press', 'cmd+c', '--in', 'w-42')
  const adPress = await ad.dw('ad', 'press', 'cmd+shift+z', '--app', 'TextEdit')
  // Assert
  expect([pressed.status, pressed.output, order(app)]).toEqual([
    0,
    '{"ok":true,"error":null}\n',
    ['ad press shift+down --app TextEdit'],
  ])
  expect([windowPress.status, windowPress.output, order(window)]).toEqual([
    0,
    '{"ok":true,"error":null}\n',
    ['ad press cmd+c --window-id w-42'],
  ])
  expect([adPress.status, order(ad)]).toEqual([3, ['ad press cmd+shift+z --app TextEdit']])
})

/** agent-desktop 1.4.1's refusal of a key: what it says, by which check, and whether the key may have gone out. */
const refusal = (
  message: string,
  details: Record<string, string> = {},
  code = 'ACTION_FAILED',
  delivery = 'not_delivered',
): string => JSON.stringify({ ok: false, error: { code, message, details, disposition: { delivery } } })

// Its answers while a Chrome that has just started names no element with the keyboard: to a window id, and to an app
const NO_WINDOW_FOCUS = refusal('The named window does not hold keyboard focus; no key was sent', {
  check: 'window_active',
  cause: 'exact_window_focus_unconfirmed',
})
const NO_APP_FOCUS = refusal('Application has no verified focused element for keyboard delivery', {
  check: 'process_focus',
})
const SENT = '{"ok":true}'

/** What a dw press left, whose keys agent-desktop answered one by one. */
interface Pressed extends Outcome {
  scratch: Scratch
  /** The calls of agent-desktop that did something */
  calls: string[]
  /** How many keys the HUD was asked to draw */
  drawn: number
}

/**
 * dw press COMBO --in TARGET, where agent-desktop answers each key with the next of ANSWERS.
 *
 * @param whileRead - What happens while dw has the page read between two keys, as shell text.
 */
async function pressAnswered(
  answers: string[],
  combo: string,
  target: string,
  whileRead = ':',
): Promise<Pressed> {
  const { scratch } = demonstration()
  scratch.write('answers', answers.map((answer) => `${answer}\n`).join(''))
  scratch.write('focus', FOCUSED)
  scratch.program(
    'agent-desktop',
    `cd "$DW_HOME"
case "$1" in
  list-windows) cat focus ;;
  press)
    [ ! -e keycast ] || echo "drawn before it went out" >> drawn-early
    sed -n 1p answers; sed -i "" 1d answers; exit 1 ;;
  find) ${whileRead} ;;
esac`,
  )
  const outcome = await scratch.dw('press', combo, '--in', target)
  expect(scratch.read('drawn-early')).toBeUndefined()
  const drawn = scratch.read('keycast')?.trimEnd().split('\n').length ?? 0
  return { ...outcome, scratch, calls: actions(scratch), drawn }
}

const READ = 'find --window-id w-42 --role button --name dw'

// Value: protects=issue 257: the first key to a Chrome that has just started arrives: reading the page once wakes the
//   element with the keyboard, and dw sends the key once more; the key is drawn once, and as it goes out
//   fails_when=dw press gives up at the first refusal (18 of 18 keys in the VM), sends the key again without the read, or
//   draws it twice or 3 s too early; no_claim=that the read wakes Chrome (tried in the VM)
test('dw press reads the page once and sends the key again when the browser had no element with the keyboard yet', async () => {
  // Act
  const window = await pressAnswered([NO_WINDOW_FOCUS, SENT], 'escape', 'w-42')
  const app = await pressAnswered([NO_APP_FOCUS, SENT], 'return', 'Google Chrome')
  // Assert
  expect([window.status, window.output, window.drawn]).toEqual([0, '{"ok":true,"error":null}\n', 1])
  expect(window.calls).toEqual(['press escape --window-id w-42', READ, 'press escape --window-id w-42'])
  expect([app.status, app.output, app.drawn]).toEqual([0, '{"ok":true,"error":null}\n', 1])
  expect(app.calls).toEqual(['press return --app Google Chrome', READ, 'press return --window-id w-42'])
})

// Value: protects=issue 257: a key that did not go out ends dw press with 1 and agent-desktop's reason, and is not drawn; one
//   that may have gone out is never sent a second time: the agent looks first
//   fails_when=a failed press ends with 0, a refusal that no read can change is tried again, or a key is typed twice
//   no_claim=which failures agent-desktop calls uncertain
test('a dw press whose key did not go out ends with 1 and the reason, and a key that may have gone out is not sent again', async () => {
  // Act
  const refusedTwice = await pressAnswered([NO_WINDOW_FOCUS, NO_WINDOW_FOCUS], 'cmd+s', 'w-42')
  const notInFront = await pressAnswered(
    [
      refusal(
        'The target application is not frontmost, so the s chord would not reach its menu shortcuts and no key was sent',
        { check: 'process_focus', cause: 'background_chord' },
      ),
    ],
    'cmd+s',
    'Google Chrome',
  )
  const uncertain = await pressAnswered(
    [refusal('Key delivery did not finish', {}, 'TIMEOUT', 'delivery_uncertain')],
    'return',
    'w-42',
  )
  const unanswered = await pressAnswered([], 'return', 'w-42')
  // Bringing the window to the front helps no key that there is not (/qa, 2026-12-24)
  const noSuchKey = await pressAnswered([refusal("Unknown key: 'f13'", {}, 'INVALID_ARGS')], 'f13', 'w-42')
  const twoOfOneName = await pressAnswered(
    [refusal("Multiple application instances matched 'Google Chrome'", {}, 'AMBIGUOUS_TARGET')],
    'return',
    'Google Chrome',
  )
  // Assert
  const left = [refusedTwice, notInFront, uncertain, unanswered, noSuchKey, twoOfOneName].map(
    ({ status, calls, drawn, stdout, stderr }) => ({ status, calls, drawn, stdout, stderr }),
  )
  expect(left).toEqual([
    {
      status: 1,
      calls: ['press cmd+s --window-id w-42', READ, 'press cmd+s --window-id w-42'],
      drawn: 0,
      stdout: '{"ok":false,"error":"ACTION_FAILED"}\n',
      stderr:
        'dw: the key did not go out (The named window does not hold keyboard focus; no key was sent). Run dw front "w-42", click where the key belongs, then press again\n',
    },
    {
      status: 1,
      calls: ['press cmd+s --app Google Chrome'],
      drawn: 0,
      stdout: '{"ok":false,"error":"ACTION_FAILED"}\n',
      stderr:
        'dw: the key did not go out (The target application is not frontmost, so the s chord would not reach its menu shortcuts and no key was sent). Run dw front "Google Chrome", click where the key belongs, then press again\n',
    },
    {
      status: 1,
      calls: ['press return --window-id w-42'],
      drawn: 1,
      stdout: '{"ok":false,"error":"TIMEOUT"}\n',
      stderr:
        'dw: the key may have arrived or not (Key delivery did not finish). Look at the window before you press again\n',
    },
    {
      status: 1,
      calls: ['press return --window-id w-42'],
      drawn: 1,
      stdout: '',
      stderr:
        'dw: the key may have arrived or not (agent-desktop gave no answer). Look at the window before you press again\n',
    },
    {
      status: 1,
      calls: ['press f13 --window-id w-42'],
      drawn: 0,
      stdout: '{"ok":false,"error":"INVALID_ARGS"}\n',
      stderr: "dw: the key did not go out (Unknown key: 'f13')\n",
    },
    {
      status: 1,
      calls: ['press return --app Google Chrome'],
      drawn: 0,
      stdout: '{"ok":false,"error":"AMBIGUOUS_TARGET"}\n',
      stderr:
        "dw: the key did not go out (Multiple application instances matched 'Google Chrome'). Name the window by its id (dw windows)\n",
    },
  ])
})

const presses = ({ calls }: Pressed): number => calls.filter((call) => call.startsWith('press')).length
const focusGoesTo = (id: string, app: string): string =>
  `echo '${list({ ...CHROME, id, app_name: app, is_focused: true })}' > focus`

// Value: protects=issue 257: between the two keys the user comes first: typing (75), Stop (130) and another window that took
//   the focus (1) end dw press, also when it is another window of the app that --in names
//   fails_when=the second key trusts the look at the focus from before the read, which takes seconds
test('dw press sends no second key after the user typed, pressed Stop or went to another window meanwhile', async () => {
  // Act
  const answers = [NO_WINDOW_FOCUS, SENT]
  const typed = await pressAnswered(answers, 'escape', 'w-42', user.types)
  const stopped = await pressAnswered(answers, 'escape', 'w-42', user.stops)
  const another = await pressAnswered(answers, 'escape', 'w-42', focusGoesTo('w-9', 'TextEdit'))
  const sibling = await pressAnswered(
    [NO_APP_FOCUS, SENT],
    'return',
    'Google Chrome',
    focusGoesTo('w-43', 'Google Chrome'),
  )
  // Assert
  expect([typed, stopped, another, sibling].map((one) => [one.status, presses(one)])).toEqual([
    [75, 1],
    [130, 1],
    [1, 1],
    [1, 1],
  ])
  expect(sibling.output).toBe(
    'dw: refused: w-42 is not focused (focused: w-43 Google Chrome). Run: dw front w-42\n',
  )
})

/** The user acts as the read of the page begins, which goes on for 3 s and then says so in a file. */
const longRead = (doing: string): string => `${doing}; sleep 3; touch read-whole`

// Value: protects=Stop and typing end dw press while it has the page read (/qa, 2026-12-24: 4 s after the click)
//   fails_when=dw waits for agent-desktop to its end or to the limit
//   seam=a read of 3 s that then says so in a file, so no clock is read; no_claim=how fast Stop is on the real HUD
test('Stop and typing end dw press while it has the page read, not after it', async () => {
  // Act
  const [typed, stopped] = await Promise.all(
    [user.types, user.stops].map((doing) =>
      pressAnswered([NO_WINDOW_FOCUS, SENT], 'escape', 'w-42', longRead(doing)),
    ),
  )
  // Assert
  expect([typed!.status, presses(typed!), typed!.scratch.read('read-whole')]).toEqual([75, 1, undefined])
  expect([stopped!.status, presses(stopped!), stopped!.scratch.read('read-whole')]).toEqual([
    130,
    1,
    undefined,
  ])
})

const RELEASE = 'StatusHUD --release-modifiers'
const notReleased = (program: string, why: string): string =>
  `dw: the modifiers of the action just sent were not released: ${program} ${why} (dw go builds it anew); a Shift or Command it left set changes every click and key until then\n`

// Value: protects=issue 77: an action that names modifiers is followed by the release, also when it failed, and so is a
//   batch, which may hold such an action; any other action costs no release; agent-desktop's status stays the command's
//   fails_when=Shift or Command stays set for the whole Mac after such a click, or every dw ad runs the program
//   no_claim=that the system takes the releases (P9)
test('dw ad releases the modifiers after an action that names them and after a batch, also when it failed, and not after another action', async () => {
  // Arrange
  const cases: [string[], number][] = [
    [['--headed', 'mouse-click', '--xy', '300,300', '--modifiers', 'shift'], 0],
    [['click', '@e3', '--modifiers=cmd'], 2],
    [['batch', '[{"command":"press","args":{"combo":"return"}}]'], 0],
    [['click', '@e3'], 0],
  ]
  // Act
  const left = await Promise.all(
    cases.map(async ([args, answered]) => {
      const scratch = withHudProgram()
      answersOk(scratch, 'TextEdit', answered)
      const { status } = await scratch.dw('ad', ...args)
      return [status, ...order(scratch)]
    }),
  )
  // Assert
  expect(left).toEqual([
    [0, 'ad --headed mouse-click --xy 300,300 --modifiers shift', RELEASE],
    [2, 'ad click @e3 --modifiers=cmd', RELEASE],
    [0, 'ad batch [{"command":"press","args":{"combo":"return"}}]', RELEASE],
    [0, 'ad click @e3'],
  ])
})

// Value: protects=issue 77: a release that did not take is said in the program's words; a program from before the mode is
//   never started with it (it would start a second HUD on the real state folder), and dw says so
//   fails_when=a failed release passes in silence, or an old StatusHUD is run; no_claim=the real program's words (U305)
test("a release that did not take is said in the program's words, an old or missing StatusHUD is not run and dw says so", async () => {
  // Arrange
  const [failing, old, missing] = [withHudProgram(1), demonstration().scratch, demonstration().scratch]
  const oldProgram = old.placeHud()
  const place = hudProgram(missing.call().dw)!.file
  const clicks = [failing, old, missing].map((scratch) => {
    answersOk(scratch)
    return scratch.dw('ad', 'click', '@e3', '--modifiers', 'shift')
  })
  // Act
  const left = await Promise.all(clicks)
  // Assert
  expect(left.map(({ status, stdout, stderr }) => [status, stdout, stderr])).toEqual([
    [0, '{"ok":true}\n', 'StatusHUD --release-modifiers: Shift stays set (stand-in)\n'],
    [0, '{"ok":true}\n', notReleased(oldProgram, 'was built before --release-modifiers')],
    [0, '{"ok":true}\n', notReleased(place, 'is missing')],
  ])
  expect(old.hudStarts()).toEqual([])
})

/** agent-desktop where Google Chrome's w-1 has the focus and its w-2 has not. */
function twoWindowsOfOneApp(scratch: Scratch): void {
  const windows = list(
    { ...CHROME, id: 'w-1', is_focused: true },
    { ...CHROME, id: 'w-2', is_focused: false },
  )
  scratch.program(
    'agent-desktop',
    `if [ "$1" = list-windows ]; then echo '${windows}'; else echo '{"ok":true}'; fi`,
  )
}

// Value: protects=a key or a click meant for one window never goes to another one of the same app (a comment was posted from
//   the browser window of the wrong account)
//   fails_when=the look at the focus is dropped, or goes by the app of the window that --in names
//   no_claim=which account a window is signed in as
test('dw press and dw click-xy refuse a window while another window of the same app is focused, name that one, and send nothing', async () => {
  // Arrange
  const [refused, sent] = [demonstration().scratch, demonstration().scratch]
  twoWindowsOfOneApp(refused)
  twoWindowsOfOneApp(sent)
  // Act
  const key = await refused.dw('press', 'cmd+return', '--in', 'w-2')
  const click = await refused.dw('click-xy', '640,480', '--in', 'w-2')
  const toTheFocused = await sent.dw('press', 'cmd+return', '--in', 'w-1')
  // Assert
  const words = 'dw: refused: w-2 is not focused (focused: w-1 Google Chrome). Run: dw front w-2\n'
  expect([key.status, key.output, click.status, click.output]).toEqual([1, words, 1, words])
  expect([actions(refused), refused.read('mirror-suspend')]).toEqual([[], undefined])
  expect([toTheFocused.status, toTheFocused.output]).toEqual([0, '{"ok":true,"error":null}\n'])
  expect(actions(sent)).toEqual(['press cmd+return --window-id w-1'])
})

// Value: protects=issue 165: the Terminal tab of this Claude Code's process comes to the front, and the card goes
//   fails_when=dw chooses another tty, or leaves the old question over the chat; seam=ps and osascript have stand-ins
test("dw focus-chat selects the Terminal tab by the Claude Code process's tty and retires the Prompt card", async () => {
  // Arrange
  const { scratch } = demonstration()
  scratch.write('ask.json', '{"id":"previous"}')
  scratch.program('ps', `[ "$*" != "-o tty= -p ${process.pid}" ] || echo ' ttys023 '`)
  scratch.program('osascript', 'cat > /dev/null; [ "$*" != "- /dev/ttys023" ] || echo 802')
  // Act
  const { status, output } = await scratch.dw('focus-chat')
  // Assert
  expect([status, output]).toEqual([0, 'chat in front: Terminal window 802 (ttys023)\n'])
  expect(scratch.read('ask.json')).toBeUndefined()
  expect(scratch.read('status.txt')).toBe('💬 チャットで質問しています。ターミナルで答えてください\n')
  expect(scratch.read('bridge/after-question')).toBe(
    '💬 チャットで質問しています。ターミナルで答えてください\n準備中…\n',
  )
})

// Value: protects=an unanswered card when Claude Code has no tty of the Terminal
//   fails_when=dw takes the card away, or guesses a chat window from an old window id
test('dw focus-chat keeps the Prompt card when it cannot find a Terminal tty', async () => {
  // Arrange
  const { scratch } = demonstration()
  scratch.write('ask.json', '{"id":"keep"}')
  scratch.write('chat_window', '99999')
  scratch.program('ps', "echo '??'")
  // Act
  const { status, output } = await scratch.dw('focus-chat')
  // Assert
  expect([status, output]).toEqual([1, 'dw: cannot tell which terminal runs the chat\n'])
  expect(scratch.read('ask.json')).toBe('{"id":"keep"}')
  expect(scratch.calls('osascript')).toEqual([])
})

test('dw focus-chat honors gate when stop is on (exit 130)', async () => {
  // Arrange
  const { scratch } = demonstration()
  scratch.write('bridge/stop', 'on\n')
  // Act
  const { status } = await scratch.dw('focus-chat')
  // Assert
  expect([status, scratch.calls('osascript')]).toEqual([130, []])
})
