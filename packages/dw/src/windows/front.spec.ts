import { rmSync, writeFileSync } from 'node:fs'

import { expect, test } from 'vitest'

import { contained } from '../exit.ts'
import type { RunResult } from '../os/run.ts'
import { eventually, makeScratch, type Scratch } from '../testing/scratch.ts'
import { front } from './command.ts'
import { actions, demonstration, list, user } from './standIns.ts'

const FOCUS = '--headed focus-window --window-id w-42'
const CLICK = 'click @e7 --timeout-ms 1000'
const LAUNCH = ['launch TextEdit', '--headed launch TextEdit --activate --timeout 1000']

/** How the target of dw front comes to the front. */
interface Coming {
  /** Once that many calls took the focus */
  acts: number
  /** And that many looks after them did not see it yet */
  looks?: number
  /** TextEdit has no icon in the Dock. It has one otherwise, @e7; an element without a name is @e1 */
  noIcon?: boolean
  /** A click on an icon fails */
  noClick?: boolean
  /** No list names the window until it comes. Another one of TextEdit's is there */
  unlisted?: boolean
}

const TEXTEDIT = { id: 'w-42', app_name: 'TextEdit', visible: true, bounds: { height: 500 } }
const other = (app: string): string =>
  list({ ...TEXTEDIT, is_focused: false }, { ...TEXTEDIT, id: 'w-7', app_name: app, is_focused: true })
const DOCK = '{"data":[{"name":"","ref_id":"@e1"},{"name":"TextEdit","ref_id":"@e7"}]}'

const listBefore = (coming: Coming): string =>
  coming.unlisted ? list({ ...TEXTEDIT, id: 'w-7', is_focused: true }) : other('Terminal')
const LIST_AFTER = list({ ...TEXTEDIT, is_focused: true })

/** agent-desktop over windows that come to the front as COMING says. It takes the focus with --headed alone, as 1.4.0 does. */
function desktopWhere(scratch: Scratch, coming: Coming): void {
  scratch.program(
    'agent-desktop',
    `cd "$DW_HOME"
headed=; [ "$1" != --headed ] || { headed=1; shift; }
acts() { grep -c '' acts 2>/dev/null || :; }
case "$1" in
  focus-window|launch|click)
    case "$headed $*" in
      " focus-window"*|" launch"*--activate*) echo '{"ok":false,"error":{"code":"POLICY_DENIED"}}'; exit 1 ;;
    esac
    echo "$*" >> acts; rm -f looks; echo '{"ok":true}'
    [ "$1" != click ] || [ -z "${coming.noClick ? 1 : ''}" ] ;;
  snapshot) echo '${coming.noIcon ? '{"data":[]}' : DOCK}' ;;
  list-windows)
    if [ "$(acts)" -ge ${coming.acts} ] 2>/dev/null || [ ${coming.acts} = 0 ]; then
      echo >> looks
      [ "$(grep -c '' looks)" -le ${coming.looks ?? 0} ] || { echo '${LIST_AFTER}'; exit 0; }
    fi
    echo '${listBefore(coming)}' ;;
esac`,
  )
}

const WAYS: [string, Coming, string[], string[]][] = [
  // It comes at the second retry. No list names it, so only the name given tells its app
  [
    'a window on another desktop',
    { acts: 4, unlisted: true },
    ['w-42', 'TextEdit'],
    [FOCUS, CLICK, FOCUS, FOCUS],
  ],
  // At the first retry
  ['a window on another desktop, whose app it looks up,', { acts: 3 }, ['w-42'], [FOCUS, CLICK, FOCUS]],
  // Value: protects=a window that the first try brings gets no Dock click and no retry
  //   fails_when=the click or the retries run although the window is in front
  //   no_claim=what a needless Dock click does on a real desktop
  ['a window on this desktop', { acts: 1 }, ['w-42', 'TextEdit'], [FOCUS]],
  // Value: protects=dw front clicks nothing in the Dock for a window whose app it cannot tell, and still tries again
  //   fails_when=the empty name matches a Dock element without a name, or another window's app is taken for it
  ['a window whose app it cannot tell', { acts: 2, unlisted: true }, ['w-42'], [FOCUS, FOCUS]],
  // Value: protects=a window is tried again when its app's Dock icon cannot be clicked
  //   fails_when=a failed click ends the window's way; no_claim=that a retry can reach another desktop without the click
  [
    "a window whose app's Dock icon cannot be clicked",
    { acts: 3, noClick: true },
    ['w-42', 'TextEdit'],
    [FOCUS, CLICK, FOCUS],
  ],
  // It takes a moment to come
  ['an app in the Dock', { acts: 1, looks: 1 }, ['TextEdit'], [CLICK]],
  // Value: protects=dw front on the app in front takes the focus from nobody
  //   fails_when=the Dock click or the launch runs although the app is in front
  ['an app already in front', { acts: 0 }, ['TextEdit'], []],
  ['an app it has to launch', { acts: 2, looks: 1, noIcon: true }, ['TextEdit'], LAUNCH],
  // Value: protects=an app whose Dock icon cannot be clicked is launched
  //   fails_when=the click's status is lost; no_claim=when agent-desktop refuses a click
  [
    'an app whose Dock icon cannot be clicked',
    { acts: 3, looks: 1, noClick: true },
    ['TextEdit'],
    [CLICK, ...LAUNCH],
  ],
]

test.each(WAYS)('dw front brings %s to the front', async (_way, coming, args, wanted) => {
  // Arrange
  const { scratch } = demonstration()
  desktopWhere(scratch, coming)
  // Act
  const { status, output } = await scratch.dw('front', ...args)
  // Assert
  expect([status, output]).toEqual([0, 'front: w-42 TextEdit\n'])
  expect(actions(scratch)).toEqual(wanted)
})

const answer = (stdout: string, status = 0): Promise<RunResult> =>
  Promise.resolve({ status, stdout, stderr: '', ended: undefined })

/** What the user does at one moment of dw front. */
type Doing = 'types' | 'stops' | 'types briefly' | 'types and quits the HUD'

/**
 * dw front in this process, with every call of a program and every pause as one moment in which the user may do something:
 * from outside, a moment between two calls cannot be hit. No time passes in the pauses.
 *
 * It runs outside a demonstration, where the gate waits for a user who types, as before issue 93.
 *
 * @param at - The moment, counted from 1; 0 is before the first call.
 */
async function frontWhile(
  coming: Coming,
  args: string[],
  doing?: Doing,
  at = 0,
): Promise<{ status: number; printed: string; moments: string[]; acts: string[]; marked: boolean }> {
  const scratch = makeScratch()
  scratch.write('hud.pid', String(process.pid))
  scratch.write('bridge/stop', 'off')
  const moments: string[] = []
  const acts: string[] = []
  let looks = 0
  const moment = (name: string): void => {
    moments.push(name)
    if (moments.length === at) act()
  }
  const act = (): void => {
    if (doing === 'stops') writeFileSync(scratch.at('bridge/stop'), 'on\n')
    else if (doing !== undefined) writeFileSync(scratch.at('typing'), '')
    if (doing === 'types and quits the HUD') rmSync(scratch.at('hud.pid'))
  }
  // The pauses move the clock, as the limit of the gate goes by it
  let paused = 0
  const began = Date.now()
  const { dw, printed } = scratch.call({
    now: () => began + paused,
    sleep: (ms) => {
      paused += ms
      // The gate looks every 0.2 s, and leaves half a second to a user who has just finished
      if (ms === 200 || ms === 500) {
        if (doing === 'types briefly') rmSync(scratch.at('typing'), { force: true })
      } else moment('pause')
      return Promise.resolve()
    },
    run: (_program, [...words]) => {
      const call = words.join(' ')
      const [name] = words.filter((word) => word !== '--headed')
      if (name === 'list-windows') {
        moment('list-windows')
        const isThere = acts.length >= coming.acts && looks++ >= (coming.looks ?? 0)
        return answer(isThere ? LIST_AFTER : listBefore(coming))
      }
      if (name === 'snapshot') {
        moment('snapshot')
        return answer(coming.noIcon ? '{"data":[]}' : DOCK)
      }
      if (!['focus-window', 'launch', 'click'].includes(name!)) return answer('', 1)
      acts.push(call)
      looks = 0
      moment(call)
      return answer('{"ok":true}', name === 'click' && coming.noClick ? 1 : 0)
    },
  })
  dw.call.demonstration = ''
  if (at === 0) act()
  const status = await contained(() => front(dw, args), dw.err)
  const marked = scratch.read('activity-action') !== undefined
  return { status, printed: printed(), moments, acts, marked }
}

// Value: protects=a user who types, or has pressed Stop, keeps the focus at every moment of dw front, before its first call
//   and after its last step too, and is never answered with success or failure
//   fails_when=a step no longer gives way, or the gate stands where dw front should end
//   seam=the calls and the pauses of dw front in this process; no_claim=what is in front on a real Mac meanwhile
test.each(WAYS)(
  'dw front on %s ends, and takes the focus no more, once the user types (exit 75) or presses stop (exit 130), whenever that is',
  async (_way, coming, args) => {
    // Arrange: the calls and pauses it makes when nobody does anything
    const undisturbed = await frontWhile(coming, args)
    const wrong: string[] = []
    for (const doing of ['types', 'stops', 'types briefly'] as const) {
      for (let at = 0; at <= undisturbed.moments.length; at++) {
        // The gate is still to come: it waits until they are done, and all the steps follow
        const waits = doing === 'types briefly' && at === 0
        const before = undisturbed.moments.slice(0, at).filter((one) => undisturbed.acts.includes(one))
        const wanted = {
          status: waits ? 0 : doing === 'stops' ? 130 : 75,
          acts: waits ? undisturbed.acts : before,
        }
        // Act
        const { status, acts } = await frontWhile(coming, args, doing, at)
        // Assert, after the loops
        if (status !== wanted.status || acts.join() !== wanted.acts.join())
          wrong.push(`${doing} at moment ${at}: exit ${status}, ${acts.join('; ')}`)
      }
    }
    expect(undisturbed.status).toBe(0)
    expect(wrong).toEqual([])
  },
)

const NEVER: Coming = { acts: 99 }

// Value: protects=dw front exits with 1 and names what is in front instead when the target does not come there
//   fails_when=the last look at the focus is dropped, or its failure no longer ends dw front with 1
//   no_claim=how long dw front tries
test.each([['TextEdit'], ['w-42']])(
  'dw front fails when %s does not come to the front, and says what is there instead',
  async (target) => {
    // Act
    const { status, printed } = await frontWhile(NEVER, [target])
    // Assert
    expect([status, printed]).toEqual([
      1,
      `dw: could not bring ${target} to the front (focused: w-7 Terminal)\n`,
    ])
  },
)

// Value: protects=dw front gives way before its last try as before its first one
//   fails_when=it gives way in the first retries only; no_claim=how many tries it makes
test('dw front gives way before its last try too', async () => {
  // Arrange
  const undisturbed = await frontWhile(NEVER, ['w-42'])
  // The pauses of 0.4 s alone: a look at the focus pauses too, after the last try
  const lastTry = undisturbed.moments.lastIndexOf(FOCUS)
  // Act: the user types in the pause before it
  const { status, acts } = await frontWhile(NEVER, ['w-42'], 'types', lastTry)
  // Assert
  expect(undisturbed.moments[lastTry - 1]).toBe('pause')
  expect(status).toBe(75)
  expect([...acts, FOCUS]).toEqual(undisturbed.acts)
})

test('dw front waits a second pause for an app without taking focus again', async () => {
  // Arrange: each pause has two looks
  const { scratch } = demonstration()
  desktopWhere(scratch, { acts: 1, looks: 2 })
  // Act
  const { status, output } = await scratch.dw('front', 'TextEdit')
  // Assert
  expect([status, output]).toEqual([0, 'front: w-42 TextEdit\n'])
  expect(actions(scratch)).toEqual([CLICK])
})

/** dw front on an app that never comes, with DOING in the first pause after the click: its status and what came after. */
async function frontUntilFirstPause(doing: Doing): Promise<{ status: number; later: string[] }> {
  const { moments } = await frontWhile(NEVER, ['TextEdit'])
  const firstPause = moments.indexOf('pause', moments.indexOf(CLICK)) + 1
  const { status, moments: made } = await frontWhile(NEVER, ['TextEdit'], doing, firstPause)
  return { status, later: made.slice(firstPause) }
}

// Value: protects=dw front stops waiting for an app as soon as the user types or stops
//   fails_when=it looks on ten times and gives way at the end only, or lets the gate wait and looks on
test('dw front stops waiting for an app when the user begins to type', async () => {
  // Act
  const left = await frontUntilFirstPause('types briefly')
  // Assert
  expect(left).toEqual({ status: 75, later: [] })
})

test('dw front stops waiting for an app when the user presses stop (exit 130)', async () => {
  // Act
  const left = await frontUntilFirstPause('stops')
  // Assert
  expect(left).toEqual({ status: 130, later: [] })
})

// Value: protects=a target that did not come while the user typed is no failure of dw front, and Stop ends it as a stop
//   fails_when=it gives way before success only, so the user's moment ends as exit 1
test.each([
  ['TextEdit', 75, 'types'],
  ['TextEdit', 130, 'stops'],
  ['w-42', 75, 'types'],
  ['w-42', 130, 'stops'],
] as const)(
  'dw front on %s, which never comes, ends with %i when the user %s during its last look',
  async (target, wanted, doing) => {
    // Arrange
    const { moments } = await frontWhile(NEVER, [target])
    // Act
    const { status } = await frontWhile(NEVER, [target], doing, moments.length)
    // Assert
    expect(status).toBe(wanted)
  },
)

// Value: protects=issue 244: a key sent to a window that has the focus on a desktop the user has left goes where nobody looks
//   fails_when=the focus alone decides; seam=agent-desktop's list as it was in the VM on an empty desktop
test('a focused window on a desktop the user has left does not count as in front', async () => {
  // Arrange
  const { scratch } = demonstration()
  const listsIt = (visible: boolean): void =>
    scratch.program(
      'agent-desktop',
      `case "$1" in list-windows) echo '${list({ ...TEXTEDIT, is_focused: true, visible })}' ;; *) echo '{"ok":true}' ;; esac`,
    )
  // Act
  listsIt(false)
  const unseen = await scratch.dw('press', 'return', '--in', 'w-42')
  listsIt(true)
  const seen = await scratch.dw('press', 'return', '--in', 'w-42')
  // Assert
  expect(unseen.status).toBe(1)
  expect(unseen.output).toContain('refused: w-42 is not focused')
  expect([seen.status, seen.output]).toEqual([0, '{"ok":true,"error":null}\n'])
})

const TYPES =
  "✍️ the user has begun to type a message in the HUD, so this ends here: do nothing else; run 'dw gate' to wait for them, read their message (if they sent one), then run this command again\n"
const STOPPED = '⏹ stopped by the user: do not continue, wait for their message\n'

/** dw front, with DOING run by agent-desktop's first call. */
async function frontInterrupted(doing: string): Promise<{ status: number; output: string; acts: string[] }> {
  const { scratch } = demonstration()
  scratch.program('agent-desktop', `${doing}\n[ "$1" != list-windows ] || echo '${other('Terminal')}'`)
  const { status, output } = await scratch.dw('front', 'w-42', 'TextEdit')
  return { status, output, acts: actions(scratch) }
}

// Value: protects=the agent is told why dw front ended, and what to do before it goes on
//   fails_when=the line goes, or sends the agent on without the user's message
test('dw front says why it ends when the user begins to type, and what to do next (exit 75)', async () => {
  // Act
  const { status, output } = await frontInterrupted(user.types)
  // Assert
  expect([status, output]).toEqual([75, TYPES])
})

test('dw front prioritizes stop over typing when both are active (exit 130)', async () => {
  // Act
  const { status, output } = await frontInterrupted(`${user.stops}\n${user.types}`)
  // Assert
  expect([status, output]).toEqual([130, STOPPED])
})

test('dw front still honors stop when the HUD is gone (exit 130)', async () => {
  // Act
  const { status, output } = await frontInterrupted(`${user.stops}\nrm -f "$DW_HOME/hud.pid"`)
  // Assert
  expect([status, output]).toEqual([130, STOPPED])
})

test('dw front ends with 75 when the user sends a message between two looks', async () => {
  // Act: the message comes while the first call gives the window the focus
  const { status, output, acts } = await frontInterrupted(user.sends)
  // Assert
  expect(status).toBe(75)
  expect(output).toContain('the user sent a message in the HUD')
  expect(acts).toEqual([FOCUS])
})

test('dw front waits for a user who types when it starts, marks activity-action, then goes on', async () => {
  // Act
  const { status, printed, marked } = await frontWhile({ acts: 1 }, ['w-42'], 'types briefly', 0)
  // Assert
  expect([status, printed]).toEqual([
    0,
    '✍️ the user is typing a message in the HUD: waiting\n▶ resumed\nfront: w-42 TextEdit\n',
  ])
  expect(marked).toBe(true)
})

/** A command that waits at the gate for a user who types, with a HUD and nothing else. */
function waitsAtTheGate(): { scratch: Scratch; hud: ReturnType<Scratch['hud']> } {
  const scratch = makeScratch()
  const hud = scratch.hud()
  hud.typing(true)
  return { scratch, hud }
}

test('gate stops with 130 and leaves no activity-action stamp when stop is pressed mid-typing-wait', async () => {
  // Arrange
  const { scratch } = waitsAtTheGate()
  const waiting = scratch.start(['keycast', 'cmd+v'])
  await eventually(() => waiting.output().includes('waiting'))
  // Act
  scratch.write('bridge/stop', 'on\n')
  const { status, output } = await waiting.done
  // Assert
  expect(status).toBe(130)
  expect(output).toContain('⏹ stopped by the user')
  expect(scratch.read('activity-action')).toBeUndefined()
})

test('gate resumes and succeeds when the HUD exits mid-typing-wait', async () => {
  // Arrange
  const { scratch, hud } = waitsAtTheGate()
  const waiting = scratch.start(['keycast', 'cmd+v'])
  await eventually(() => waiting.output().includes('waiting'))
  // Act
  hud.stop()
  const { status } = await waiting.done
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('activity-action')).toBeDefined()
})

test('gate exits 75 with its limit line and no activity-action stamp when typing outlasts DW_GATE_WAIT', async () => {
  // Arrange
  const { scratch } = waitsAtTheGate()
  // Act
  const { status, output } = await scratch.start(['keycast', 'cmd+v'], { env: { DW_GATE_WAIT: '1' } }).done
  // Assert
  expect(status).toBe(75)
  expect(output).toContain('still typing after 1s')
  expect(scratch.read('activity-action')).toBeUndefined()
})

// Value: protects=the focus stays with a user who begins again, or presses Stop, in the half second after they were done
//   fails_when=the first step no longer gives way because the gate was just asked; no_claim=how long that pause is
test.each([
  ['types-anew', 75, 'typing', ''],
  ['types-stops-late', 130, 'bridge/stop', 'on\n'],
])(
  'dw front sees what the user does right after the gate let it through (%s: exit %i)',
  async (_moment, wanted, file, text) => {
    // Arrange: the user is done at the gate's first look
    const scratch = makeScratch()
    scratch.write('hud.pid', String(process.pid))
    scratch.write('typing', '')
    const calls: string[] = []
    const { dw } = scratch.call({
      sleep: (ms) => {
        if (ms === 200) rmSync(scratch.at('typing'))
        if (ms === 500) scratch.write(file, text)
        return Promise.resolve()
      },
      run: (_program, args) => {
        calls.push(args.join(' '))
        return Promise.resolve({ status: 1, stdout: '', stderr: '', ended: undefined })
      },
    })
    // Act
    const status = await contained(() => front(dw, ['w-42', 'TextEdit']), dw.err)
    // Assert
    expect([status, calls]).toEqual([wanted, []])
    expect(scratch.read('activity-action')).toBeUndefined()
  },
)

// Value: protects=a typing flag that a HUD which is gone has left does not end dw front
//   fails_when=it no longer asks whether the HUD lives; no_claim=how a gone HUD is told from a live one
test('dw front does not give way to the draft of a HUD that is gone', async () => {
  // Act
  const { status, printed } = await frontWhile({ acts: 1 }, ['w-42'], 'types and quits the HUD', 1)
  // Assert
  expect([status, printed]).toEqual([0, 'front: w-42 TextEdit\n'])
})

// Value: protects=a window on another desktop comes also when agent-desktop ends a list with an error it has written whole
//   fails_when=the app's name is lost with that list, so no try clicks the Dock; seam=only the look for the name fails
test('dw front takes the app of a window from a list that agent-desktop ended with an error', async () => {
  // Arrange: the lists are whole and fail until the click on the Dock
  const { scratch } = demonstration()
  scratch.program(
    'agent-desktop',
    `cd "$DW_HOME"
case "$*" in
  snapshot*) echo '${DOCK}' ;;
  *click*) touch came; echo '{"ok":true}' ;;
  list-windows*) if [ -e came ]; then echo '${LIST_AFTER}'; else echo '${other('Terminal')}'; exit 1; fi ;;
  *) echo '{"ok":true}' ;;
esac`,
  )
  // Act
  const { status } = await scratch.dw('front', 'w-42')
  // Assert
  expect(status).toBe(0)
  expect(actions(scratch)).toContain(CLICK)
})
