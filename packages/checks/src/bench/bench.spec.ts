import {
  appendFileSync,
  chmodSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { describe, expect, onTestFinished, test, type TestContext } from 'vitest'

import { createDw } from '../../../dw/src/dw.ts'
import { builtHud } from '../../../dw/src/hud/program.ts'
import { HUD_SWIFTC_FLAGS, swiftSourcesDigest } from '../../../dw/src/hud/sources.ts'
import { ROOT } from '../lib/root.ts'
import {
  eventually,
  holdLock,
  isThere,
  linesIn,
  needTheScreen,
  runScript,
  startProgram,
} from '../testing/scripts.ts'
import { program, runIn, tree, write } from '../testing/tree.ts'
import { eachRun } from './bench.ts'
import { Hand, QUESTION, type Fingers } from './hand.ts'
import { copyHudPrograms } from './hudCopy.ts'
import { hundredths, whyNotCounted, type RunSamples } from './samples.ts'
import { commandTable, sessionTable } from './tables.ts'

const MARK = 'home/.config/desktop-walkthrough/screen-checks-here'
const huds = (): string => runIn('/', 'pgrep', ['-x', 'StatusHUD']).stdout
const bench = (args: string[], env: Record<string, string>) => runScript('dw-bench', args, { env })

/** The state folder of a bench whose reading card is open and waited for by the process 4242. */
function cardIsOpen(fingers?: (state: string) => Fingers) {
  const root = tree({
    'ask.json': '{"id":"card-7","text":"読んでください","read":true}\n',
    'ask-waiter': '4242 card-7',
  })
  const read = (name: string) => readFileSync(path.join(root, name), 'utf8')
  return { root, read, hand: new Hand(root, fingers?.(root)) }
}

/**
 * A bench whose session never answers: a claude that writes the timing log of a walkthrough whose bar was shown after 2 s
 * and then sleeps, on a marked Mac, with a limit of 3 s for the first card. No HUD is started: nothing of it calls dw go.
 */
async function neverAnswers(context: TestContext) {
  await needTheScreen(context)
  const root = tree({ [MARK]: '' })
  program(root, 'bin/claude', [
    '#!/bin/bash',
    `echo $$ > "${root}/claude.pid"`,
    '# The session may read the unexpanded diagnostic from scripts/dw before showing a page',
    `echo 'echo "explainer: page $n written, but the panel did not confirm it rendered (HUD closed?)"'`,
    'mkdir -p "$DW_HOME/timing" && cd "$DW_HOME/timing" || exit 1',
    'printf d1ad5422 > walkthrough',
    String.raw`printf '1797340000000\tprompt\tskill\n1797340000100\tturn.start\t\n' > turn-d1ad5422-1797340000000-1.tsv`,
    String.raw`printf '1797340001000\tdw.start\t\n' > dw.tsv`,
    String.raw`printf '1797340002000\thud.shown\t\n' > hud.tsv`,
    'sleep 60',
  ])
  program(root, 'bin/agent-desktop', ['#!/bin/bash', 'exit 0'])
  const before = huds()
  const args = ['--session', '--runs', '1', '--press', 'file', '--model', 'test', '--effort', 'low']
  const ended = await runScript('dw-bench', [...args, '--out', `${root}/out`], {
    env: {
      DW_HOME: undefined,
      DW_CONFIG: undefined,
      HOME: `${root}/home`,
      PATH: `${root}/bin:${process.env['PATH']}`,
      DW_TOOLS: `${ROOT}/scripts/test-tools`,
      DW_GUI_LOCK_FILE: `${root}/gui.lock`,
      DW_BENCH_NO_WARMUP: '1',
      DW_BENCH_FIRST_S: '3',
      DW_BENCH_LATER_S: '3',
    },
  })
  expect(huds()).toBe(before)
  const kept = (name: string) => readFileSync(`${root}/out/${name}`, 'utf8')
  return { root, kept, ...ended }
}

describe.runIf(process.platform === 'darwin')('scripts/dw-bench', () => {
  // Value: protects=issue 80: scripts/dw-bench --session where the mark is missing ends with 2 and starts nothing (no
  //   session, no results folder)
  //   fails_when=the bench starts claude, or makes its output folder, on a machine that has not said the screen checks may
  //   run here
  //   seam=an empty HOME, and a claude first on PATH that notes a start; no_claim=a real session
  test('session mode without the marker file ends with 2 and starts nothing', async () => {
    // Arrange
    const root = tree({ 'home/.kept': '' })
    program(root, 'bin/claude', ['#!/bin/bash', `echo started > "${root}/started"`])
    const env = { HOME: `${root}/home`, PATH: `${root}/bin:${process.env['PATH']}` }
    // Act
    const { status, output } = await bench(
      ['--session', '--runs', '1', '--press', 'file', '--out', `${root}/out`],
      env,
    )
    // Assert
    expect([status, output]).toEqual([
      2,
      `dw-bench: not run: session mode runs only where ${root}/${MARK} exists\n`,
    ])
    expect([existsSync(`${root}/started`), existsSync(`${root}/out`)]).toEqual([false, false])
  })

  // Value: protects=issue 80: --pause cannot drive the live screen or launch a session
  //   fails_when=the mark is bypassed or the options can be combined; no_claim=the VM latency
  test('an idle Pause needs a marked VM and never launches Claude', async () => {
    // Arrange
    const root = tree({ 'home/.kept': '' })
    const env = { HOME: `${root}/home` }
    // Act
    const unmarked = await bench(['--pause', '--out', `${root}/out`], env)
    const combined = await bench(['--pause', '--session', '--out', `${root}/out`], env)
    // Assert
    expect(unmarked).toEqual({
      status: 2,
      output: `dw-bench: not run: an idle Pause needs ${root}/${MARK}\n`,
    })
    expect(combined).toEqual({
      status: 2,
      output: 'dw-bench: not run: cannot combine --session and --pause\n',
    })
    expect(existsSync(`${root}/out`)).toBe(false)
  })

  // Value: protects=issue 80 (acceptance 7): scripts/dw-bench --session --playground measures 次へ after a Playground press:
  //   --playground without --session ends with 2 and makes no output folder; the bench's press writes, with --press file, the
  //   HUD's whole message into the inbox and the HUD's mark for the card, and with --press click asks the press helper for
  //   Playground and waits for the HUD's mark; the card counts as waited for again only once a new live waiter names it
  //   fails_when=the option is missing or taken without a session, the press skips or shortens the message (the agent is not
  //   told to wait and to look at the state again) or skips the mark (the run then measures a 次へ with no Playground before
  //   it), or 次へ is pressed before the agent armed the card again
  //   seam=a stand-in for the press helper; no_claim=a real session's run (the VM, with a model)
  test('dw-bench --playground needs a session, presses Playground as the HUD does, and waits until the card is armed again', async () => {
    // Arrange: the message's second line is the HUD's own, read from its source
    const rules = readFileSync(path.join(ROOT, 'hud/HIGRules.swift'), 'utf8')
    const line = /^ *static let playgroundPressLine = "(.*)"$/m.exec(rules)?.[1]
    const out = path.join(tree(), 'out')
    // Act and assert: without a session
    const refused = await bench(['--playground', '--runs', '1', '--out', out], {})
    expect(refused.status).toBe(2)
    expect(refused.output).toContain('--playground needs --session')
    expect(existsSync(out)).toBe(false)
    // Act and assert: --press file
    const { root, read, hand } = cardIsOpen()
    expect(await hand.pressPlayground()).toBe(true)
    expect(JSON.parse(read('bridge/inbox.jsonl'))).toEqual({
      at: expect.any(Number) as number,
      card: true,
      text: `[HUD] フィードバック「Playground」（確認「❓ 読んでください」は開いたままです）\n${line}`,
    })
    expect(read('ask-playground')).toMatch(/^card-7 [0-9]+$/)
    // Act and assert: the card waited for again
    expect(hand.cardWaitsAgain('card-7')).toBe(false)
    write(root, { 'ask-waiter': `${process.pid} card-7` })
    expect(hand.cardWaitsAgain('card-7')).toBe(true)
    write(root, { 'ask-waiter': `${process.pid} card-8` })
    expect(hand.cardWaitsAgain('card-7')).toBe(false)
    // Act and assert: --press click, the click making the HUD's mark a moment later
    const pressed: string[] = []
    const clicked = cardIsOpen((state) => ({
      press: (label) => {
        pressed.push(label)
        setTimeout(() => write(state, { 'ask-playground': 'card-7 1797340000' }), 100)
        return Promise.resolve(true)
      },
      type: () => Promise.resolve(false),
    }))
    expect(await clicked.hand.pressPlayground()).toBe(true)
    expect(pressed).toEqual(['Playground'])
    expect(existsSync(path.join(clicked.root, 'bridge/inbox.jsonl'))).toBe(false)
  })

  // Value: protects=both tables of dw-bench, with and without a session, take the lines that dw timing prints as they are
  //   fails_when=dw timing gets another field (issue 261 added one) and the bench calls every measurement of a run unreadable
  //   why_new=the tables below read lines written by hand; seam=dw's own timing on a log with a question in the chat
  //   no_claim=a real run
  test('both tables of dw-bench take the lines dw timing prints', () => {
    // Arrange: 2 s to the bar, and 16 s to the page, 9 s of them the user's over the question
    const root = tree({
      'timing/walkthrough': 'd1ad5422',
      'timing/turn-d1ad5422-1-1.tsv':
        '1797340000000\tprompt\tskill\n1797340004000\tquestion.asked\t\n1797340013000\tquestion.answered\t\n',
      'timing/hud.tsv': '1797340002000\thud.shown\t\n',
      'timing/dw.tsv': '1797340016000\tdw.page\tfront\n',
    })
    const env = { DW_HOME: root, DW_CONFIG: `${root}/config`, DW_TOOLS: `${ROOT}/scripts/test-tools` }
    // Act
    const { stdout: tsv } = runIn(root, `${ROOT}/scripts/dw`, ['timing', '--tsv'], env)
    const measured = [{ run: 'run-1', tsv }]
    const asked = { runs: 1, model: 'opus', effort: 'max', press: 'click', playground: false } as const
    const tables = [
      sessionTable(measured, { ...asked, pages: () => '' }).lines,
      commandTable(measured, { runs: 1, press: 'click', pause: false }).lines,
    ]
    // Assert
    for (const table of tables) {
      expect(table).toContain('      samples: 2.00')
      expect(table).toContain('      samples: 7.00')
      expect(table.join('\n')).not.toContain('no measurement')
    }
  })

  // Value: protects=issue 80: two sessions that choose the same name both start a new Record
  //   fails_when=dw go finds an earlier run's journal and restores its pages as the first page
  //   seam=dw's own list of Records, in the folder that each run gets; no_claim=rendering or model latency
  test('two benchmark sessions that choose the same name both start a new record', async () => {
    // Arrange
    const root = tree()
    const found: string[] = []
    // Act
    await eachRun({ mode: 'session', runs: 2 }, root, (name, config) => {
      const env = { DW_HOME: `${root}/state`, DW_CONFIG: config, DW_TOOLS: `${ROOT}/scripts/test-tools` }
      const { stdout, stderr } = runIn(root, `${ROOT}/scripts/dw`, ['records'], env)
      found.push(`${name}: ${/\bdemo\b/.test(stdout + stderr) ? 'resumed' : 'started'}`)
      write(config, { 'walkthroughs/demo/journal.md': '# 記録：demo\n' })
      return Promise.resolve()
    })
    // Assert
    expect(found).toEqual(['run-1: started', 'run-2: started'])
  })

  // Value: protects=issue 178: scripts/dw-bench copies the machine's HUD program into its own state folder so that its dw
  //   takes it when the program's digest is this checkout's, and builds again when the digest is missing or another
  //   checkout's
  //   fails_when=the copy leaves the digest behind (every bench run builds the HUD, about 30 s), or writes one of its own, so
  //   the bench's dw takes a program built from other sources; or the program's time becomes younger than its digest's
  //   seam=scratch state folders with a stand-in program, then dw's own look at the bench's folder
  //   no_claim=a build that runs while the bench copies
  test("scripts/dw-bench takes the machine's HUD program when its digest is this checkout's, and builds again when the digest is missing or another checkout's", () => {
    // Arrange
    const digest = swiftSourcesDigest(path.join(ROOT, 'hud'), HUD_SWIFTC_FLAGS)!
    const place = `bin/${digest.slice(0, 12)}/StatusHUD`
    const taken = (change: (machine: string) => void): boolean => {
      const machine = tree({ [place]: '#!/bin/sh\n', [`${place}.sources`]: `${digest}\n` })
      chmodSync(path.join(machine, place), 0o755)
      change(machine)
      const state = tree()
      copyHudPrograms(machine, state)
      return builtHud(createDw({ ...process.env, DW_HOME: state, DW_SKILL_DIR: ROOT })) !== undefined
    }
    // Act and assert
    expect(taken(() => {})).toBe(true)
    expect(taken((machine) => rmSync(path.join(machine, `${place}.sources`)))).toBe(false)
    expect(
      taken((machine) =>
        renameSync(path.join(machine, path.dirname(place)), path.join(machine, 'bin/0123456789ab')),
      ),
    ).toBe(false)
    expect(taken((machine) => write(machine, { [`${place}.sources`]: 'another checkout\n' }))).toBe(false)
  })

  // Value: protects=issue 80: each session waits for its own question to leave the Mirror
  //   fails_when=an old question or an incomplete send starts the wait for a reply
  //   seam=the bench's two input modes with a stand-in for the click; no_claim=keyboard delivery
  test('each benchmark session waits for a new Prompt and its mirror.sent before waiting for a reply', async () => {
    // Arrange: the inbox stays across sessions, as dw start keeps it
    const root = tree()
    const at = (name: string) => path.join(root, name)
    const sent = '2010\tmirror.sent\t\n'
    // A successful press helper says only that it posted the events
    const posts: Fingers = { press: () => Promise.resolve(true), type: () => Promise.resolve(true) }
    // Act and assert: the first session, --press file
    const first = new Hand(root, undefined)
    expect(await first.putQuestion()).toBe(true)
    expect(first.questionLeft()).toBe(true)
    // Act and assert: the second one, --press click
    writeFileSync(at('timing/hud.tsv'), '2000\thud.shown\t\n')
    const second = new Hand(root, posts)
    expect(await second.putQuestion()).toBe(true)
    expect(second.questionLeft(), 'the earlier question').toBe(false)
    appendFileSync(at('timing/hud.tsv'), sent)
    expect(second.questionLeft(), 'the earlier question with a new mirror.sent').toBe(false)
    const question = JSON.stringify({ text: QUESTION })
    const ofCard = JSON.stringify({ text: QUESTION, card: true })
    appendFileSync(at('bridge/inbox.jsonl'), `${ofCard}\n${question}`)
    expect(second.questionLeft(), "a card's line and one that is not whole").toBe(false)
    writeFileSync(at('timing/hud.tsv'), '2000\thud.shown\t\n')
    appendFileSync(at('bridge/inbox.jsonl'), '\n')
    expect(second.questionLeft(), 'the question without its mirror.sent').toBe(false)
    appendFileSync(at('timing/hud.tsv'), sent)
    expect(second.questionLeft()).toBe(true)
  })

  // Value: protects=issue 80: a session that never answers is ended with its group when the first card's limit is hit, no HUD
  //   of the bench is left, and the bench ends with 1
  //   fails_when=the stand-in is still running after the bench, a StatusHUD the bench started is still running, or the bench
  //   does not name the step whose limit was hit; no_claim=a real session's table (the bench in the VM)
  test('a session that never answers is ended when its step limit is hit, and no HUD of the bench is left', async (context) => {
    // Act
    const { root, kept, status } = await neverAnswers(context)
    // Assert
    expect(status).toBe(1)
    expect(kept('run-1.log')).toContain('the first card did not open within 3s')
    const [pid] = linesIn(`${root}/claude.pid`)
    expect(runIn('/', 'ps', ['-p', pid!]).status).toBe(1)
  })

  // Value: protects=issue 80: a failed run still records how far it got: dw's events and the turn's two events (the Prompt
  //   and the turn's start), in the kept log
  //   fails_when=the end discards the first turn's timing log, or keeps dw's file without the turn's
  //   no_claim=a successful run's samples
  test("dw-bench keeps the partial timing log when a session times out, the turn's two events too", async (context) => {
    // Act
    const { kept } = await neverAnswers(context)
    // Assert
    expect(kept('run-1-timing/dw.tsv')).toContain('dw.start')
    expect(kept('run-1-timing/turn-d1ad5422-1797340000000-1.tsv')).toBe(
      '1797340000000\tprompt\tskill\n1797340000100\tturn.start\t\n',
    )
  })

  // Value: protects=issue 80: a failed run shows the stages it reached but contributes no complete samples
  //   fails_when=an empty table claims zero dw time or a partial run goes into the percentiles; no_claim=VM latency
  test('a timeout after the bar shows its latency without a false dw + HUD pass', async (context) => {
    // Act
    const { kept, output } = await neverAnswers(context)
    // Assert
    expect(output).toContain('  run 1 incomplete (excluded from percentiles)\n    hud 2.00 s ')
    expect(output).toContain('dw + HUD: not measured (no complete runs)\n')
    expect(kept('bench.tsv')).toBe('')
  })

  // Value: protects=a bench that is ended with Ctrl-C ends its session with everything it started, takes its state away and
  //   keeps its results
  //   fails_when=a session goes on out of sight and brings a HUD back; why_new=above the bench ends by itself
  //   no_claim=a HUD that runs (the VM)
  test('dw-bench that is ended leaves no session and no state folder', async (context) => {
    // Arrange
    await needTheScreen(context)
    const root = tree({ [MARK]: '', 'tmp/.kept': '' })
    program(root, 'bin/claude', ['#!/bin/bash', `sleep 300 & echo "$$ $!" > "${root}/claude.pids"`, 'wait'])
    program(root, 'bin/agent-desktop', ['#!/bin/bash', 'exit 0'])
    const running = startProgram(
      `${ROOT}/scripts/dw-bench`,
      ['--session', '--runs', '1', '--press', 'file', '--out', `${root}/out`],
      {
        env: {
          DW_HOME: undefined,
          HOME: `${root}/home`,
          TMPDIR: `${root}/tmp`,
          PATH: `${root}/bin:${process.env['PATH']}`,
          DW_TOOLS: `${ROOT}/scripts/test-tools`,
          DW_GUI_LOCK_FILE: `${root}/gui.lock`,
          DW_BENCH_NO_WARMUP: '1',
        },
      },
    )
    const pids = await eventually(() => linesIn(`${root}/claude.pids`)[0]?.split(' '))
    // Act
    process.kill(running.pid, 'SIGINT')
    const { status } = await running.ended
    // Assert
    expect(status).toBe(130)
    expect(pids.map((pid) => runIn('/', 'ps', ['-p', pid]).status)).toEqual([1, 1])
    expect(runIn(`${root}/tmp`, '/bin/ls', []).stdout).not.toContain('dw-bench-state')
    expect(existsSync(`${root}/out/run-1.log`)).toBe(true)
  })

  // Value: protects=pull request 312's review: a bench that is ended while it still builds its press helper ends the
  //   compiler, frees the desktop and takes its state away, and says nothing of a build that failed
  //   fails_when=the bench ends alone: swiftc goes on with the desktop's lock, so the next GUI check waits for it, and the
  //   state folder stays; why_new=above the bench is past its set-up; no_claim=a compiler that ignores TERM
  test('dw-bench that is ended during its set-up leaves no compiler, no held desktop and no state folder', async (context) => {
    // Arrange
    await needTheScreen(context)
    const root = tree({ 'home/.kept': '', 'tmp/.kept': '' })
    program(root, 'bin/swiftc', ['#!/bin/bash', `sleep 300 & echo "$$ $!" > "${root}/swiftc.pids"`, 'wait'])
    program(root, 'bin/agent-desktop', ['#!/bin/bash', 'exit 0'])
    const args = ['--press', 'click', '--runs', '1', '--out', `${root}/out`]
    const running = startProgram(`${ROOT}/scripts/dw-bench`, args, {
      env: {
        DW_HOME: undefined,
        HOME: `${root}/home`,
        TMPDIR: `${root}/tmp`,
        PATH: `${root}/bin:${process.env['PATH']}`,
        DW_TOOLS: `${ROOT}/scripts/test-tools`,
        DW_GUI_LOCK_FILE: `${root}/gui.lock`,
      },
    })
    const pids = await eventually(() => linesIn(`${root}/swiftc.pids`)[0]?.split(' ').map(Number))
    onTestFinished(() => pids.filter(isThere).forEach((pid) => process.kill(pid, 'SIGKILL')))
    // Act
    process.kill(running.pid, 'SIGTERM')
    const { status, output } = await running.ended
    // Assert
    expect([status, output]).toEqual([143, ''])
    expect(pids.filter(isThere)).toEqual([])
    expect(runIn(`${root}/tmp`, '/bin/ls', []).stdout).not.toContain('dw-bench-state')
    await holdLock(`${root}/gui.lock`)
  })
})

/** Why a session run with these samples of 次へ does not count. */
const why = (playground: boolean, ...presses: string[]) =>
  whyNotCounted(
    ['hud', 'first-page', ...presses, 'question'].map((row) => `${row}\t1\n`).join(''),
    playground,
  )

// Value: protects=issue 80 (acceptance 7): a session run of dw-bench counts only with one hud, one first-page, one question
//   and two 次へ, and with --playground only when the first 次へ, the one after Playground, was prepared. A run that does not
//   count names its reason; the second 次へ may be either row, as without --playground
//   fails_when=the bench takes one sample of each 次へ row in any order: a page after Playground that waited for the model
//   passes for the second 次へ, whose 10 s it may well keep; or a second 次へ that was not prepared stops the bench, and its
//   other runs are lost; no_claim=a real session's run
test('a session run of dw-bench counts with two 次へ, and with --playground only when the first one, after Playground, was prepared; else it names the reason', () => {
  // Arrange
  const few = 'dw timing --tsv did not have one hud, one first-page, one question and two next samples'
  // Act and assert
  expect(why(true, 'next', 'next-prepared')).toBe('the first 次へ, after Playground, was not prepared')
  expect(why(true, 'next-prepared', 'next')).toBeUndefined()
  expect(why(true, 'next-prepared', 'next-prepared')).toBeUndefined()
  expect(why(true, 'next-prepared')).toBe(few)
  expect(why(false, 'next', 'next-prepared')).toBeUndefined()
  expect(why(false, 'next-prepared', 'next')).toBeUndefined()
  expect(why(false, 'next-prepared', 'next-prepared')).toBeUndefined()
  expect(why(false, 'next-prepared')).toBe(few)
})

/** A line of dw timing --tsv whose whole time dw took, as one command. */
const line = (row: string, ms: number): string => `${row}\t${ms}\t${ms}\t0\t${ms}\t0\t0\t0\t0\n`

/** Two session runs in which every 次へ was prepared: the one after Playground comes first. A third run did not count. */
const TWO_RUNS: RunSamples[] = [
  {
    run: 'run-1',
    tsv:
      line('hud', 1000) +
      line('first-page', 900) +
      line('next-prepared', 540) +
      line('next-prepared', 360) +
      line('question', 800),
  },
  {
    run: 'run-2',
    tsv:
      line('hud', 1000) +
      line('first-page', 900) +
      line('next-prepared', 420) +
      line('next-prepared', 700) +
      line('question', 800),
  },
]
const PAGES: Record<string, string> = {
  'run-1': '1\tdw.page\tfront\n2\tdw.page\tfront problem\n3\tdw.page\tfront\n',
  'run-2': '1\tdw.page\tfront\n2\tdw.note\tplain\n3\tdw.page\tfront problem\n',
  // Run 3 failed before its page: the log is an earlier bench's
  'run-3': '1\tdw.page\tfront problem\n',
}
const table = (playground: boolean) =>
  sessionTable(TWO_RUNS, {
    runs: 3,
    model: 'opus',
    effort: 'max',
    press: 'click',
    playground,
    pages: (run) => PAGES[run] ?? '',
  })

// Value: protects=issue 80 (acceptance 7): the table tells the 次へ after Playground from the other prepared ones: its samples
//   stand on a line of their own, in the order of the runs. Without --playground there is no such line. The row "not
//   prepared" has no sample when every 次へ was prepared, which is no failure
//   fails_when=the samples after Playground are mixed with the others (nobody can read from the table what a Playground press
//   costs), another run's or the second 次へ's sample stands on the line, or the empty row fails the bench
test('the table of dw-bench --session --playground gives the samples of the 次へ after Playground on a line of their own', () => {
  // Act
  const after = table(true)
  const plain = table(false)
  // Assert
  expect([after.kept, plain.kept]).toEqual([true, true])
  const samples = '      samples: 0.36 0.42 0.54 0.70'
  expect(after.lines[after.lines.indexOf(samples) + 1]).toBe(
    '      the first 次へ of each run, after Playground: 0.54 0.42',
  )
  expect(after.lines.filter((one) => one.includes('after Playground'))).toHaveLength(1)
  expect(after.lines).toContain(
    '  0         -         -   10 s      not measured  次へ → the next page, not prepared (every 次へ was prepared)',
  )
  expect(plain.lines).toContain(samples)
  expect(plain.lines.join('\n')).not.toContain('after Playground')
})

// Value: protects=issue 80: the table says how many of the pages came up with a problem: such a page ends its wait, so
//   without the line a run of wrong pages would read as a good one
//   fails_when=the pages with a problem are not counted, a run's are left out, or a run that did not count adds the log that
//   an earlier bench left in the same results folder; no_claim=which problem a page had (the run's log)
test('the table of a dw-bench session says how many pages came up with a problem', () => {
  // Act and assert
  expect(table(false).lines).toContain('pages that came up with a problem: 2 of 5')
})

// Value: protects=a wait over its limit, a run without a row, and a line that is no measurement each fail the bench, named
//   fails_when=a slow walkthrough passes, or a run that measured nothing
//   why_new=every row of the tables above keeps its limit
test('a table of dw-bench fails for a row over its limit, one that a run did not measure and a line that is no measurement', () => {
  // Arrange
  const asked = { runs: 2, press: 'file', pause: false } as const
  const slow = [
    { run: 'run-1', tsv: line('hud', 1000) + line('first-page', 900) + line('next-prepared', 540) },
    { run: 'run-2', tsv: line('hud', 5001) + line('first-page', 900) + 'next-prepared\t10\n' },
  ]
  // Act
  const { kept, lines } = commandTable(slow, asked)
  // Assert
  expect(kept).toBe(false)
  expect(lines[1]).toBe(
    '  2    5.00 s    5.00 s         -    5 s  ✗   /desktop-walkthrough → the HUD on screen',
  )
  expect(lines).toContain(
    '  1         -         -         -    3 s  ✗   次へ → the next Note or page, prepared (not measured by run 2)',
  )
  expect(lines.at(-1)).toBe('  ✗ a line that is no measurement: run-2\tnext-prepared\t10')
})

// Value: protects=the figures of two benches can be compared, one from before the port among them
//   fails_when=half a hundredth goes up, and not to the even one as C's printf has it
test.each([
  [125, '0.12'],
  [375, '0.38'],
  [625, '0.62'],
  [875, '0.88'],
  [5001, '5.00'],
  [1105, '1.10'],
])('dw-bench prints %i ms as %s s', (ms, printed) => {
  expect(hundredths(ms)).toBe(printed)
})
