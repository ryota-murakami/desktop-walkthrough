import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { hudProgram } from '../hud/program.ts'
import { resumePoint } from '../record/resume.ts'
import { timingLines } from '../session/timing.ts'
import { eventually, makeScratch, SESSION, type Scratch, standWhile } from '../testing/scratch.ts'
import { debuggerProgram, go, readyToStart, type Around } from '../testing/walkthrough.ts'
import { timeRestoredPage } from './behind.ts'

/** The names of scripts/rules, in its order. */
export const RULES =
  'skill, this-mac, notes, pitfalls, hud, explainer-markup, records, handout, debug, agent-desktop, agent-desktop-macos'

function ready(around: Around = {}): Scratch {
  const scratch = makeScratch()
  readyToStart(scratch, around)
  return scratch
}

/** The words before the colon of each line that has some, in order. */
const labels = (output: string): string[] =>
  output.split('\n').flatMap((line) => /^([a-z]+):/.exec(line)?.slice(1) ?? [])
const lineOf = (output: string, label: string): string | undefined =>
  output.split('\n').find((line) => line.startsWith(`${label}:`))

// Value: protects=issue 80: the time the user waited counts whole: the tools, the build and the libraries come before the log
//   of a new or a resumed Record can be opened
//   fails_when=the log begins with the start behind them; no_claim=how fast a real start is
test.each(['new', 'resumed'])(
  'dw timing includes the checks before dw go opens a %s Record',
  async (record) => {
    // Arrange: a compiler that takes its time
    const scratch = ready()
    if (record === 'resumed')
      scratch.writeAt(path.join(scratch.records, 'timed/journal.md'), '# 記録：timed\n')
    const { file } = hudProgram(scratch.call().dw)!
    scratch.write('next-program', readFileSync(file, 'utf8'))
    rmSync(`${file}.sources`)
    scratch.program('swiftc', 'sleep 0.6; cp "$DW_HOME/next-program" "${!#}"; chmod +x "${!#}"')
    // Act
    const { output } = await go(scratch, 'timed')
    const { stdout } = await scratch.dw('timing', '--tsv')
    // Assert
    expect(output).toContain(record === 'new' ? 'new:      no pages restored' : 'resumed:  0 page(s)')
    const [label, whole, commands, rest, dwAndHud] = stdout.split('\n')[0]!.split('\t')
    expect([label, rest]).toEqual(['hud', '0'])
    expect([commands, dwAndHud]).toEqual([whole, whole])
    expect(Number(whole)).toBeGreaterThanOrEqual(600)
  },
)

const ASKS = '💬 チャットで質問しています。ターミナルで答えてください'

// Value: protects=issue 261: the user sees the HUD before the agent asks how to explain, and is sent to that question; a Record
//   whose question was closed asks again, one that was begun does not
//   fails_when=the HUD says nothing of the question, the line stays after the answer, every start sends the user to a question
//   that never comes, or --ask becomes a part of the Record's name; no_claim=when the agent asks (skill-eval: start-order)
test('dw go --ask starts a Record with a bar that sends the user to the question in the chat, until the next dw step', async () => {
  // Arrange
  const scratch = ready()
  const bar = (): string | undefined => scratch.read('status.txt')?.trimEnd()
  const start = async (...args: string[]): Promise<unknown> => {
    const { status } = await scratch.dw('go', ...args)
    return status === 0 ? bar() : status
  }
  // Act
  const asked = [await start('asked', '--ask'), scratch.read('bridge/after-question')]
  const closed = await start('asked', '--ask')
  await scratch.dw('step', '調べる')
  const stepped = bar()
  const begun = await start('asked', '--ask')
  const plain = await start('plain')
  const refused = [await start('other', '--what'), await start('--ask')]
  // Assert
  expect(asked).toEqual([ASKS, `${ASKS}\n準備中…\n`])
  expect([closed, stepped, begun, plain]).toEqual([ASKS, '【調べる】 調べる', '準備中…', '準備中…'])
  expect(refused).toEqual([2, 2])
  expect(readdirSync(scratch.records)).toEqual(['asked', 'plain'])
})

const JAPANESE = `echo '"Bundle ID" = "com.apple.inputmethod.Kotoeri.RomajiTyping";'`

// Value: protects=the agent knows before its first key that keys sent one by one go through an input method (a file path was
//   typed as garbled Japanese); fails_when=dw go ends before that line; no_claim=what the agent does with it (skill-eval)
test('dw go says that an input method is active, and says nothing of it under a keyboard layout', async () => {
  // Arrange
  const [japanese, layout] = [ready(), ready()]
  japanese.program('defaults', JAPANESE)
  layout.program('defaults', `echo '"KeyboardLayout Name" = ABC;'`)
  // Act
  const outcomes = await Promise.all([japanese, layout].map((scratch) => scratch.dw('go', 'ime')))
  // Assert
  expect(outcomes.map(({ status }) => status)).toEqual([0, 0])
  expect(outcomes.map(({ output }) => lineOf(output, 'ime'))).toEqual([
    'ime:      an input method is active: enter text by ref (type / set-value) or clipboard, never key by key',
    undefined,
  ])
})

// Value: protects=issue 181: no other dw waits for the look at the input method, and the lines keep their order
//   fails_when=the look comes while dw go holds bridge.lock; seam=a defaults that tries the lock without waiting
test('dw go reads the input method once bridge.lock is free, and prints its lines in the same order', async () => {
  // Arrange: no session of agent-desktop comes about, so its line is there too
  const scratch = ready()
  scratch.program('agent-desktop', 'exit 1')
  scratch.program(
    'defaults',
    `perl -MFcntl=:flock -e 'open(my $f, "+<", $ARGV[0]) or exit 2; print flock($f, LOCK_EX | LOCK_NB) ? "free" : "held"' \\
  "$DW_HOME/bridge/bridge.lock" >> "$DW_HOME/lock"
${JAPANESE}`,
  )
  // Act
  const { status, stdout } = await scratch.dw('go', 'ime-after')
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('lock')).toBe('free')
  expect(labels(stdout)).toEqual([
    'hud',
    'record',
    'new',
    'owner',
    'surfaces',
    'session',
    'rules',
    'ime',
    'checks',
  ])
})

/** Shell text of a HUD beside which a Bridge of SESSION answers SECONDS after its start. */
const bridgeAfter = (seconds: number): string =>
  `( sleep ${seconds}; echo '{"sessionId":"${SESSION}","rules":true}' > "$1/bridge/state.json" ) &`

const COMING =
  'rules:    the plugin hands them to you with its next message (11 files): start nothing that acts in this call'
const NONE = `rules:    no bridge in this session, so nothing hands you the rules: before you act, run 'dw rules <name>' for each of: ${RULES}`

// Value: protects=issue 174: a Bridge that works is not called missing because the last 50 loads in mod.log are others', and
//   without one dw go goes on after 2 s; a dw go outside Claude Code waits for none
//   fails_when=dw go looks once, and has the agent read every rule file that the Bridge hands over too, or it waits longer than
//   three ticks of the Bridge; no_claim=the real Bridge's tick (hooks/register.ts)
test('dw go waits up to 2 s for the Bridge when neither state.json nor mod.log names the session, takes a Bridge that answers within them for connected, and waits for none with no session id', async () => {
  // Arrange
  const [late, none, outside] = [
    ready({ bridge: 'none', hud: bridgeAfter(0.6) }),
    ready({ bridge: 'none' }),
    ready({ bridge: 'none' }),
  ]
  outside.env['CLAUDE_CODE_SESSION_ID'] = undefined
  const timed = async (scratch: Scratch): Promise<{ status: number; rules?: string; took: number }> => {
    const { status, stdout } = await scratch.dw('go', 'bridge')
    // From the HUD's first heartbeat to the mark that dw go writes last
    const hud = timingLines(scratch.at('timing')).find(({ event }) => event === 'dw.hud')!.at
    return { status, rules: lineOf(stdout, 'rules')!, took: statSync(scratch.at('go-checks')).mtimeMs - hud }
  }
  // Act
  const [one, two, three] = await Promise.all([late, none, outside].map(timed))
  // Assert
  expect([one!.status, two!.status, three!.status]).toEqual([0, 0, 0])
  expect([one!.rules, two!.rules, three!.rules]).toEqual([COMING, NONE, NONE])
  expect(two!.took).toBeGreaterThanOrEqual(2000)
  expect(one!.took).toBeLessThan(two!.took)
  expect(three!.took).toBeLessThan(2000)
})

/** A walkthrough that dw go started in a session of which only a line in mod.log is left. */
async function afterStaleLine(name: string): Promise<{ scratch: Scratch; rules: string | undefined }> {
  const scratch = ready({ bridge: 'none' })
  scratch.write('bridge/mod.log', `2026-12-18T01:02:54.251Z ${SESSION}\n`)
  const { stdout } = await go(scratch, name)
  return { scratch, rules: lineOf(stdout, 'rules') }
}

/** What the next command of a session says of what dw go left. */
const nextSays = async (scratch: Scratch, session = SESSION): Promise<string> =>
  (await scratch.start(['effort'], { env: { CLAUDE_CODE_SESSION_ID: session } }).done).stderr

// Value: protects=issue 174: a line of mod.log outlives its session's hooks: dw go goes by it without a wait, and the next
//   command looks whether a Bridge answered, says once that none did, and counts that wait as its own
//   fails_when=the agent waits for rules that never come, the word comes twice, for a Bridge that answers or in another
//   session, or dw timing gives the 2 s to the agent; no_claim=what the agent does with the word
test("a mod.log line alone keeps dw go's line with no wait, and the next command says once, in its own time, that no Bridge answered", async () => {
  // Arrange
  const [{ scratch, rules }, live] = await Promise.all([afterStaleLine('stale'), afterStaleLine('live')])
  const state = (text: string): string => live.scratch.write('bridge/state.json', text)
  const leave = (line: string): string => live.scratch.write('go-rules', `${line}\n`)
  const isLeft = (): boolean => existsSync(live.scratch.at('go-rules'))
  const generation = live.scratch.read('bridge/watch.gen')!.trim()
  // Act: no Bridge answers
  const next = await nextSays(scratch)
  const [began, ended] = timingLines(scratch.at('timing')).slice(-2)
  const after = await nextSays(scratch)
  // Act: one answers; one from before the rules were handed over; then a file of another session and of another walkthrough
  state(`{"sessionId":"${SESSION}","rules":true}`)
  const answered = [await nextSays(live.scratch), isLeft()]
  state(`{"sessionId":"${SESSION}"}`)
  leave(`${generation} ${SESSION}`)
  const old = await nextSays(live.scratch)
  leave(`${generation} session-other`)
  const others = [await nextSays(live.scratch), isLeft()]
  leave(`gen-earlier ${SESSION}`)
  const earlier = [await nextSays(live.scratch), isLeft()]
  // Assert
  expect(rules).toBe(
    'rules:    bridge loaded: wait for the rules before acting, unless this conversation has them already',
  )
  expect([next, after]).toEqual([`⚠ from dw go: ${NONE.replace('rules:    ', '')}\n`, ''])
  expect([began!.event, ended!.event]).toEqual(['dw.in', 'dw.out'])
  expect(ended!.at - began!.at).toBeGreaterThanOrEqual(2000)
  expect(answered).toEqual(['', false])
  expect(old).toBe(
    `⚠ from dw go: this session's bridge was loaded before the plugin handed the rules over, so nothing hands them to you: ask the user to run /reload-plugins and run dw go again, or run 'dw rules <name>' for each of: ${RULES}\n`,
  )
  expect([others, earlier]).toEqual([
    ['', true],
    ['', false],
  ])
})

// Value: protects=issue 174: the end of a walkthrough does not wait 2 s for the Bridge, and says nothing of rules that nobody
//   needs any more; fails_when=the look comes before dw end and dw clear too; no_claim=what either closes on a real screen
test.each(['end', 'clear'])(
  "dw %s after a dw go with only a mod.log line ends without the next command's wait for the Bridge and its word about the rules",
  async (command) => {
    // Arrange
    const { scratch } = await afterStaleLine(`stale-${command}`)
    // Act
    const { status, stderr } = await scratch.dw(command)
    // Assert: the look would have waited the 2 s inside the command's own time
    expect([status, stderr]).toEqual([0, ''])
    expect(existsSync(scratch.at('go-rules'))).toBe(false)
    const kept = path.join(scratch.records, `stale-${command}/timing`)
    const [last] = timingLines(path.join(kept, readdirSync(kept)[0]!)).slice(-1)
    const ended = statSync(path.join(scratch.records, `stale-${command}/journal.md`)).mtimeMs
    expect(last!.event).toBe('dw.in')
    expect(ended - last!.at).toBeLessThan(2000)
  },
)

// Value: protects=issue 80: dw go takes one folder under walkthroughs/ alone, and refuses before it builds or ends anything
//   fails_when=../x or a/b names a folder elsewhere; no_claim=what a Record holds
test('dw go refuses a slash, a dot name, a control character, an empty name and a second word before any build', async () => {
  // Arrange
  const scratch = ready()
  rmSync(path.dirname(hudProgram(scratch.call().dw)!.file), { recursive: true })
  // Act
  const outcomes = []
  for (const names of [['a/b'], ['.'], ['..'], ['tab\tname'], [''], ['two', 'words']])
    outcomes.push(await scratch.dw('go', ...names))
  // Assert
  for (const outcome of outcomes) {
    expect(outcome).toMatchObject({
      status: 2,
      stdout: '',
      stderr: `usage: dw go <record name> [--ask] (one folder under ${scratch.records})\n`,
    })
  }
  expect([scratch.calls('swiftc'), scratch.calls('agent-desktop')]).toEqual([[], []])
  expect(readdirSync(scratch.records)).toEqual([])
})

// Value: protects=issue 80: the user sees the first page while the IDE is still being asked, and the agent hears of a problem
//   once; fails_when=the IDE holds the launch up, a new Record resumes another one, or an old warning comes again
//   seam=an IDE that answers when the test says so, and a HUD that looks for its page as it starts
//   no_claim=how fast WebKit draws
test('dw go creates and restores the record before a 5 s IDE check ends, and tells the agent of a problem once', async () => {
  // Arrange
  const scratch = ready({
    hud: `grep -q '"buildId":"[[:alnum:]-]' "$1/explain/pages/001.html" 2>/dev/null && touch "$1/page-at-launch"`,
  })
  debuggerProgram(
    scratch,
    `${standWhile('[ ! -e "$DW_HOME/ide-answers" ]')}; echo "• PhpStorm debugger: not reachable"`,
  )
  // Act: a new Record
  const first = await scratch.dw('go', 'demo')
  const record = path.join(scratch.records, 'demo')
  const isMade = existsSync(path.join(record, 'journal.md'))
  // Act: the same Record with a page, a resume point and an earlier message in the inbox
  scratch.writeAt(path.join(record, 'pages/01-Back.md'), '# Back\n')
  scratch.write('bridge/inbox.jsonl', 'question\n')
  appendFileSync(
    path.join(record, 'README.md'),
    '\n## Resume\nPrevious step\n## Resume\n次は実行\n## Cleanup\nNot part of Resume\n',
  )
  const second = await scratch.dw('go', 'demo')
  const early = [existsSync(scratch.at('go-report')), existsSync(scratch.at('page-at-launch'))]
  scratch.write('ide-answers', '')
  const report = await eventually(() => scratch.read('go-report'), 20_000)
  const notice = await nextSays(scratch)
  const again = await nextSays(scratch)
  // Assert
  expect([first.status, isMade, second.status]).toEqual([0, true, 0])
  expect(early).toEqual([false, true])
  expect(second.stdout).toContain('resumed:  1 page(s) back in the explainer')
  expect(second.stdout.split('\n')).toContain('resume:   次は実行')
  expect(scratch.read('bridge/inbox.offset')).toBe('9\n')
  expect(report.split('\n').slice(0, 2)).toEqual(['windows: 0', '• PhpStorm debugger: not reachable'])
  expect(notice).toContain('⚠ from dw go: ✗ agent-desktop is the Node launcher')
  expect(again).toBe('')
}, 60_000)

// Value: protects=issue 80: the agent gets the resume point whole and on one line, however long the README is
//   fails_when=the cut goes through a Japanese character, or a README that is a link is followed
test('dw go gives a one-line Resume section within 2000 bytes, with whole characters from a plain README', async () => {
  // Arrange: 次, a line break and 800 characters of three bytes
  const scratch = ready()
  const long = path.join(scratch.records, 'long')
  scratch.writeAt(path.join(long, 'journal.md'), '# 記録：long\n')
  scratch.writeAt(path.join(long, 'README.md'), `## Resume\n次\n${'あ'.repeat(800)}`)
  const linked = path.join(scratch.records, 'linked')
  scratch.writeAt(path.join(linked, 'journal.md'), '# 記録：linked\n')
  spawn('/bin/ln', ['-s', path.join(long, 'README.md'), path.join(linked, 'README.md')])
  await eventually(() => existsSync(path.join(linked, 'README.md')))
  // Act
  const { stdout } = await scratch.dw('go', 'long')
  // Assert
  expect(lineOf(stdout, 'resume')).toBe(`resume:   次 ${'あ'.repeat(665)}`)
  expect(Buffer.byteLength(resumePoint(long))).toBe(1999)
  expect(resumePoint(linked)).toBe('')
})

/** The function with a pause that does DOING, for what the HUD writes between two looks. */
async function watchPage(scratch: Scratch, build: string, doing: () => void): Promise<string[]> {
  const programs: string[] = []
  const { dw } = scratch.call({
    sleep: () => Promise.resolve(doing()),
    run: (program) => {
      programs.push(program)
      throw new Error('no program is needed')
    },
  })
  await timeRestoredPage(dw, 'generation-1', build)
  return programs
}

const eventsOf = (scratch: Scratch): string[] =>
  timingLines(scratch.at('timing')).map(({ event, detail }) => `${event} ${detail}`)

// Value: protects=issue 80: the restored page's render counts for this walkthrough, and the look costs nothing
//   fails_when=each look starts a program, or the next walkthrough inherits the render of the page before
//   seam=the function: the HUD's mark comes between two looks; no_claim=how long WebKit takes
test('dw go watches the current restored page without starting tr on every poll', async () => {
  // Arrange
  const [same, replaced] = [makeScratch(), makeScratch()]
  for (const scratch of [same, replaced]) {
    scratch.own()
    scratch.write('timing/pages/other', '')
  }
  // Act
  const programs = [
    ...(await watchPage(same, 'aaaa', () => void same.write('timing/pages/aaaa', ''))),
    ...(await watchPage(replaced, 'bbbb', () => {
      replaced.write('bridge/watch.gen', 'replacement\n')
      replaced.write('timing/pages/bbbb', '')
    })),
  ]
  // Assert
  expect([eventsOf(same), eventsOf(replaced)]).toEqual([['dw.page front'], []])
  expect(programs).toEqual([])
})

// Value: protects=issue 80: a page the user opens later is no first page
//   fails_when=dw goes on looking after the HUD confirmed the build in a closed panel, and counts the later visit
//   no_claim=when WebKit draws
test('dw go stops timing a closed Explainer when WebKit confirms the restored page', async () => {
  // Arrange: the build was handed over and confirmed, without a mark that the user saw it
  const scratch = makeScratch()
  scratch.own()
  scratch.write('timing/pages/cccc.in', '')
  scratch.write('explain/rendered/cccc.json', '{"buildId":"cccc","page":1,"diagrams":1,"errors":[]}\n')
  // Act
  await watchPage(scratch, 'cccc', () => void scratch.write('timing/pages/cccc', ''))
  // Assert
  expect(readdirSync(scratch.at('timing/pages'))).toEqual([])
  expect(scratch.read('timing/dw.tsv')).toBeUndefined()
})

test('a line that begins with # and a full-width space is no heading: the Resume section goes on behind it', () => {
  // Arrange
  const scratch = makeScratch()
  const record = path.join(scratch.records, 'wide')
  scratch.writeAt(path.join(record, 'README.md'), '## Resume\n\n次は 3 章。\n#　注意\n先に DB を戻す。\n')
  // Act
  const point = resumePoint(record)
  // Assert
  expect(point).toBe('次は 3 章。 #　注意 先に DB を戻す。')
})
