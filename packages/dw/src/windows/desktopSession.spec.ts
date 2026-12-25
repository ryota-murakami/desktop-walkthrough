import { spawnSync } from 'node:child_process'

import { expect, onTestFinished, test } from 'vitest'

import { isAlive, signalAll } from '../os/process.ts'
import { eventually, makeScratch, type Outcome, type Scratch } from '../testing/scratch.ts'
import { debuggerProgram, readyToStart } from '../testing/walkthrough.ts'

const NOT_IN_TIME = "agent-desktop's session start did not finish within 1 s"
const SHOWS = '(agent-desktop session list shows it)'
const FIX = 'Fix: run dw doctor.'

/** How the session start of one test behaves. */
interface Hangs {
  /** It makes a session before it hangs, with an id of this form: `run-%d-%d-0` holds the time and the process */
  makes?: string
  /** It prints that session's id first */
  prints?: boolean
  /** It ends at TERM, instead of noting each one and going on */
  hearsTerm?: boolean
  /** The list of sessions hangs too */
  listHangs?: boolean
  /** The list takes this many seconds */
  listTakes?: number
  /** An older session is open whose process had the same id */
  olderOfSamePid?: boolean
  /** No session can be ended */
  endFails?: boolean
}

/** A session of a later start, which is another walkthrough's. */
const OTHERS = 'run-9999999999999-999999-0'

/**
 * A Mac on which agent-desktop's session start hangs. The program that hangs is a child of agent-desktop's own process, and
 * its sessions are files in `sessions/`: `open` or `ended`.
 */
function hangingStart(how: Hangs = {}): Scratch {
  const scratch = makeScratch()
  readyToStart(scratch)
  debuggerProgram(scratch, ':')
  scratch.env['DW_AD_SESSION_LIMIT'] = '1'
  scratch.write(`sessions/${OTHERS}`, 'open')
  scratch.program(
    'agent-desktop',
    `cd "$DW_HOME"
case "$1 $2" in
  "session start")
    perl -e '
      my ($form, $prints, $older, $hears) = @ARGV;
      open(my $f, ">", "hangs.part"); print $f $$; close $f; rename "hangs.part", "hangs.pid";
      $SIG{TERM} = sub { open(my $t, ">>", "terms"); print $t "TERM\\n"; close $t; exit 0 if $hears };
      if ($form ne "") {
        my $id = sprintf($form, time * 1000 + 999, $$);
        for my $one ($id, $older ? "run-1000-$$-0" : ()) { open(my $s, ">", "sessions/$one"); print $s "open"; close $s }
        if ($prints) { $| = 1; print "{\\"data\\":{\\"session_id\\":\\"$id\\"}}\\n" }
        open(my $m, ">", "made"); close $m;
      }
      sleep 1 while 1' '${how.makes ?? ''}' '${how.prints ? 1 : ''}' '${how.olderOfSamePid ? 1 : ''}' '${how.hearsTerm ? 1 : ''}' ;;
  "session list")
    : > listing
    ${how.listHangs ? 'exec sleep 60' : `sleep ${how.listTakes ?? 0}`}
    all=""
    for one in sessions/*; do
      ended=1; [ "$(cat "$one")" = ended ] || ended=null
      all="$all\${all:+,}{\\"name\\":\\"desktop-walkthrough\\",\\"session_id\\":\\"\${one#sessions/}\\",\\"ended_at\\":$ended}"
    done
    echo "{\\"data\\":{\\"sessions\\":[$all]}}" ;;
  "session end")
    echo "end $AGENT_DESKTOP_SESSION" >> ends
    ${how.endFails ? 'exit 1' : 'printf ended > "sessions/$AGENT_DESKTOP_SESSION"'} ;;
  "cursor-overlay disable") echo "overlay off $AGENT_DESKTOP_SESSION" >> ends ;;
  *) echo '{"ok":true,"data":[]}' ;;
esac`,
  )
  onTestFinished(() => signalAll([Number(scratch.read('hangs.pid') ?? 0)], 'SIGKILL'))
  return scratch
}

const sessionLine = ({ stdout }: Outcome): string | undefined =>
  stdout.split('\n').find((line) => line.startsWith('session:'))
const isHanging = (scratch: Scratch): boolean => isAlive(scratch.read('hangs.pid')!)

/** What became of the sessions that this start made, and of the other's: their ids as `<id>` and `<other>`. */
function sessionsOf(scratch: Scratch): Record<string, string> {
  const { stdout } = spawnSync(
    '/bin/bash',
    ['-c', 'cd "$0/sessions"; for f in *; do echo "$f $(cat "$f")"; done', scratch.state],
    {
      encoding: 'utf8',
    },
  )
  return Object.fromEntries(
    stdout
      .trimEnd()
      .split('\n')
      .map((line) => named(line).split(' ') as [string, string]),
  )
}

/** A text with `<other>`, `<older>` and `<id>` for the ids of sessions. */
const named = (text: string): string =>
  text
    .replaceAll(OTHERS, '<other>')
    .replace(/run-1000-[0-9]+-0/g, '<older>')
    .replace(/(?:run|session)-[0-9]{5,}-[0-9]+(?:-0)?/g, '<id>')

const endsOf = (scratch: Scratch): string => named(scratch.read('ends') ?? '')

// Value: protects=issue 191: an agent-desktop that never answers holds up no dw go, and with it no dw end and no dw step
//   fails_when=the start waits without a limit, ends a shell alone and leaves the program, or keeps bridge.lock; or a dw go that
//   is ended leaves its start running
//   seam=a session start that notes each TERM and goes on; no_claim=a process that leads a group of its own, as the real
//   session's does, and a KILL of dw
test('dw go ends a session start that never answers at its limit, TERM then KILL, says so on its session line and lets bridge.lock go; ended meanwhile, it passes the TERM on', async () => {
  // Arrange
  const [late, ended] = [hangingStart(), hangingStart()]
  ended.env['DW_AD_SESSION_LIMIT'] = '10'
  // Act: the limit
  const going = await late.dw('go', 'never-answers')
  // Act: the tool that runs dw go ends it, with its process group
  const cut = ended.start(['go', 'never-answers'], { ownGroup: true })
  await eventually(() => ended.read('hangs.pid') !== undefined)
  await new Promise((resolve) => setTimeout(resolve, 200))
  process.kill(-cut.pid, 'SIGTERM')
  const { status } = await cut.done
  await eventually(() => !isHanging(ended))
  // Assert
  expect([going.status, sessionLine(going)]).toEqual([
    0,
    `session:  agent-desktop did not start within 1 s. ${FIX}`,
  ])
  expect([late.read('terms'), isHanging(late), late.isHeld('bridge/bridge.lock')]).toEqual([
    'TERM\n',
    false,
    false,
  ])
  expect([status, ended.read('terms')]).toEqual([143, 'TERM\n'])
}, 60_000)

/** Runs dw go, and gives its line, the sessions and what was ended; for a printed id, what dw end then ends. */
async function goesWith(how: Hangs): Promise<unknown[]> {
  const scratch = hangingStart(how)
  const going = await scratch.dw('go', 'past-limit')
  const found = [going.status, named(sessionLine(going)!), sessionsOf(scratch), endsOf(scratch)]
  if (how.prints) {
    scratch.write('ends', '')
    await scratch.dw('end')
    found.push(endsOf(scratch))
  }
  return found
}

// Value: protects=issue 208: no cursor overlay stays on the screen that dw end knows no id of, and no other walkthrough loses
//   its own
//   fails_when=the session that the start made stays open without a word, one of another start is ended (also one whose process
//   id macOS gave again), one is ended that names no process, a printed id is lost for dw end, or the look for the others has
//   no limit; no_claim=how a real agent-desktop hangs (its start took 0.5 s in the VM)
test("a session start past its limit ends the session it made (another start's stays open, also one of the same pid), and dw go says the start did not finish in time, naming the id a start printed first, or that a session may still be open: its id names no process, its end failed, or the list hangs too", async () => {
  // Act
  const makes = 'run-%d-%d-0'
  const rows = await Promise.all([
    goesWith({ makes }),
    goesWith({ makes, prints: true }),
    goesWith({ makes: 'session-%d-%d' }),
    goesWith({ makes, listHangs: true }),
    goesWith({ makes, olderOfSamePid: true }),
    goesWith({ makes, endFails: true }),
    goesWith({ makes, prints: true, listHangs: true }),
  ])
  // Assert
  const wasEnded = `session:  agent-desktop did not start within 1 s (the session it made was ended). ${FIX}`
  const mayBeOpen = `session:  agent-desktop did not start within 1 s, and a session it made may still be open ${SHOWS}. ${FIX}`
  const [own, off] = [{ '<id>': 'ended', '<other>': 'open' }, 'overlay off <id>\nend <id>\n']
  const stays = { '<id>': 'open', '<other>': 'open' }
  expect(rows).toEqual([
    [0, wasEnded, own, off],
    [0, `session:  <id>, but ${NOT_IN_TIME}: dw end ends it. ${FIX}`, stays, '', off],
    [0, mayBeOpen, stays, ''],
    [0, mayBeOpen, stays, ''],
    [0, wasEnded, { ...own, '<older>': 'open' }, off],
    [0, mayBeOpen, stays, off],
    [
      0,
      `session:  <id>, but ${NOT_IN_TIME}: dw end ends it, and another session it made may still be open ${SHOWS}. ${FIX}`,
      stays,
      '',
      off,
    ],
  ])
}, 90_000)

// Value: protects=issue 208: dw start has a report of its own beside dw go's
//   fails_when=a start that its limit ended is called a failed one, or a failed one leaves its line empty
test("dw start's own session line says that agent-desktop did not start within the limit, or that its start failed", async () => {
  // Arrange
  const [hangs, fails] = [hangingStart(), makeScratch()]
  readyToStart(fails)
  fails.program('agent-desktop', 'exit 1')
  // Act
  const outcomes = await Promise.all([hangs, fails].map((scratch) => scratch.dw('start', '--name', 'line')))
  // Assert
  expect(outcomes.map((one) => [one.status, sessionLine(one)])).toEqual([
    [0, `session:  agent-desktop did not start within 1 s. ${FIX}`],
    [0, 'session:  none (agent-desktop session start failed)'],
  ])
})

// Value: protects=issue 208: every real start has the 10 s
//   fails_when=a limit that is not set, or is no number of them, counts as none, and each start is ended at once
test('with no DW_AD_SESSION_LIMIT the session start has its 10 s and gives the id of a start that answers', async () => {
  // Arrange: an answer that takes longer than the shortest limit
  const slow = (limit?: string): Scratch => {
    const scratch = makeScratch()
    readyToStart(scratch)
    scratch.env['DW_AD_SESSION_LIMIT'] = limit
    scratch.program(
      'agent-desktop',
      `case "$1 $2" in "session start") sleep 1.5; echo '{"data":{"session_id":"run-1-2-0"}}' ;; *) echo '{"ok":true,"data":[]}' ;; esac`,
    )
    return scratch
  }
  // Act
  const outcomes = await Promise.all(
    [slow(), slow('11'), slow('soon')].map((scratch) => scratch.dw('start', '--name', 'usual')),
  )
  // Assert
  for (const outcome of outcomes) expect(sessionLine(outcome)).toBe('session:  run-1-2-0')
})

// Value: protects=issues 208 and 210: a dw go that is ended leaves no session behind: its overlay would stay on the screen, and
//   dw end has no id
//   fails_when=the processes of the start are ended and their session is not, also when the start was past its limit already and
//   its sessions were being listed; no_claim=a KILL of dw
test("a TERM to dw while agent-desktop's session starts ends the start's group at once, and the session it had made", async () => {
  // Arrange
  const cutOff = async (how: Hangs, limit: string, moment: string): Promise<unknown[]> => {
    const scratch = hangingStart({ makes: 'run-%d-%d-0', hearsTerm: true, ...how })
    scratch.env['DW_AD_SESSION_LIMIT'] = limit
    // Act
    const going = scratch.start(['go', 'cut-off'], { ownGroup: true })
    await eventually(() => scratch.read(moment) !== undefined)
    process.kill(-going.pid, 'SIGTERM')
    const { status } = await going.done
    await eventually(() => sessionsOf(scratch)['<id>'] === 'ended', 10_000)
    return [status, isHanging(scratch), sessionsOf(scratch)]
  }
  const rows = await Promise.all([cutOff({}, '10', 'made'), cutOff({ listTakes: 1 }, '1', 'listing')])
  // Assert
  expect(rows).toEqual([
    [143, false, { '<id>': 'ended', '<other>': 'open' }],
    [143, false, { '<id>': 'ended', '<other>': 'open' }],
  ])
}, 60_000)
