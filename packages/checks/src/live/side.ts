import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'

import { readJson } from '../../../dw/src/os/files.ts'
import { ROOT } from '../lib/root.ts'
import { unlessEnded } from '../lib/signals.ts'
import { beat, type Findings, makePlugin, sessionArguments } from './plugin.ts'
import { answersOf, readEvent, toolCallsOf, type StreamEvent } from './stream.ts'

/**
 * The stand-in for dw. `start` takes the walkthrough, as dw start does. Every other command stands still until the check
 * lets it go on: the Bash call that runs while the user asks.
 */
const DW = `#!/bin/bash
mkdir -p "$DW_HOME/bridge"
if [ "\${1:-}" = start ]; then
  echo 0 > "$DW_HOME/bridge/inbox.offset"
  printf '%s\\n' "\${CLAUDE_CODE_SESSION_ID:-}" > "$DW_HOME/bridge/owner"
  echo "started (a stand-in: no HUD). owner: \${CLAUDE_CODE_SESSION_ID:-none}"
  exit 0
fi
touch "$DW_HOME/runs"
for _ in $(seq 1 1100); do [ -e "$DW_HOME/go-on" ] && break; sleep 0.1; done
rm -f "$DW_HOME/runs"
echo "ok (a stand-in): $*"
`

/** What goes on beside the question. The Bridge sees a call that runs in three of them; the user sees four things. */
export const SIDE_STATES = {
  idle: undefined,
  'a reading card is open': 'wait-user --read "2 ページ目を読んでください"',
  'a command runs': 'term check -n main 90',
  'a demonstration runs': 'press cmd+s --in Code',
} as const
type SideState = keyof typeof SIDE_STATES

interface Question {
  question: string
  /** What the answer has to hold, as a pattern */
  right: string
  /** The answer is in a file that the conversation does not hold */
  looks?: boolean
  /** A wish for the main conversation */
  isMain?: boolean
}

/** A sentence that the microphone heard (issue 323), and how the Bridge may end it. */
interface Spoken {
  question: string
  ends: string[]
  right?: string
}
/** The card that is open while the user speaks. */
const OPEN_CARD = 'live-card'
/** From the question to its commit: the words are there 0.4 s after the end of speech, and are let go after 1.0 s. */
const COMMIT_AFTER_MS = 600
/** An answer with one of these states is over. */
const LAST_STATES = ['done', 'failed', 'handed']

/** What the HUD would have seen of one answer: the text so far, and how long after the question it came. */
export interface Piece {
  ms: number
  attempt: number
  state: string
  text: string
  looking?: string
  /** The size of the picture that the copy saw. */
  picture?: { width: number; height: number }
}

/** One question of a run, with its pieces. The acting check plays them back (`--pieces`). */
export interface Asked {
  state: string
  question: string
  pieces: Piece[]
}

/** Conversations are this long when somebody asks: about 100,000 tokens. */
const CONVERSATION_BYTES = 235_000
const FAILED_MS = 20_000
/** Issue 320's targets, less the 0.3 s that the HUD takes from the first piece to the first character. */
const MEDIAN_LIMIT_MS = 1300
const MOST_LIMIT_MS = 2500

/** What a line says beside the question itself: that it was spoken, or what the window shows that it is about. */
interface Marks {
  isSpoken?: true
  card?: string
  /** What the user sees; `fixtures/side-live/screen.txt` when left out. */
  screen?: string
  elements?: string
  window?: { number: number; title: string; frame: Carried['frame'] }
}

/** What a question about a window of the VM carries (`hud-acting-check --phase places`). */
interface Carried {
  window: string
  app: string
  title: string
  frame: [number, number, number, number]
  words: string
  isPicture: boolean
}

/**
 * One run of scripts/side-live-check: a headless session that owns a walkthrough, with a long conversation, asked 20 Side
 * questions in each state through the Bridge's own files.
 */
export class SideCheck {
  readonly #findings: Findings
  readonly #model: string
  readonly #plugin: string
  readonly #state: string
  readonly #events: StreamEvent[] = []
  readonly #questions: Question[]
  readonly asked: Asked[] = []
  #session: ChildProcessWithoutNullStreams | undefined
  #count = 0
  /** Prompts of this check: the main conversation has as many turns and no more. */
  #told = 0

  constructor(findings: Findings, scratch: string, model: string) {
    this.#findings = findings
    this.#model = model
    this.#plugin = path.join(scratch, 'plugin')
    this.#state = path.join(scratch, 'state')
    makePlugin(this.#plugin, DW)
    for (const folder of ['bridge', 'work']) mkdirSync(path.join(this.#state, folder), { recursive: true })
    writeFileSync(path.join(this.#state, 'work/package.json'), '{ "name": "shop", "version": "4.7.1" }\n')
    writeFileSync(
      path.join(this.#plugin, 'rules-files/short.md'),
      '# The rules\n\nAnswer in one short line.\n',
    )
    writeFileSync(path.join(this.#plugin, 'scripts/rules'), 'short rules-files/short.md\n')
    this.#questions = JSON.parse(readFileSync(path.join(ROOT, 'fixtures/side-live/questions.json'), 'utf8'))
  }

  #file(name: string): string {
    return path.join(this.#state, 'bridge', name)
  }

  /**
   * Asks where things are in the windows whose lists and pictures `hud-acting-check --phase places` left in a folder, and
   * puts the answers there for its second run.
   */
  async askPlaces(folder: string): Promise<void> {
    const carried: Carried[] = JSON.parse(readFileSync(path.join(folder, 'carried.json'), 'utf8'))
    const places: { window: string; question: string }[] = JSON.parse(
      readFileSync(path.join(ROOT, 'fixtures/side-places/questions.json'), 'utf8'),
    )
    // The windows are in the VM: the Bridge gets their pictures from the folder
    const bridge = path.join(this.#plugin, 'hooks/sidePicture.ts')
    const takes = '/usr/sbin/screencapture -x -o -l "$1" -t jpg "$2.part.jpg"'
    const text = readFileSync(bridge, 'utf8')
    if (!text.includes(takes)) throw new Error(`${bridge} takes its pictures in another way`)
    writeFileSync(bridge, text.replace(takes, `/bin/cp "$DW_HOME/windows/$1.jpg" "$2.part.jpg"`))
    mkdirSync(path.join(this.#state, 'windows'), { recursive: true })
    for (const [index, { window, isPicture }] of carried.entries()) {
      if (isPicture)
        copyFileSync(
          path.join(folder, `${window}.jpg`),
          path.join(this.#state, 'windows', `${index + 1}.jpg`),
        )
    }
    await this.#inSession(async () => {
      const answers: object[] = []
      const firsts: number[] = []
      for (const { window, question } of places) {
        const number = carried.findIndex((each) => each.window === window) + 1
        const of = carried[number - 1]
        if (!of) continue
        const screen = `On screen\nFront app: ${of.app}, window "${of.title}"`
        const told = of.isPicture ? { number, title: of.title, frame: of.frame } : undefined
        const pieces = await this.#ask(question, {
          screen,
          elements: of.words,
          ...(told ? { window: told } : {}),
        })
        this.asked.push({ state: 'places', question, pieces })
        const last = pieces.at(-1)
        answers.push({
          window,
          question,
          text: last?.text ?? '',
          ...(last?.picture ? { picture: last.picture } : {}),
        })
        firsts.push(firstWord(pieces) ?? FAILED_MS)
        this.#findings.say(
          `  · ${window}: ${question} → ${(last?.text ?? 'no answer').replaceAll('\n', ' / ')} (${firsts.at(-1)} ms)`,
        )
      }
      writeFileSync(path.join(folder, 'answers.json'), `${JSON.stringify(answers, null, 1)}\n`)
      this.#judgeTimes('places', firsts)
      await this.#askTerminalBySpeech(carried)
    })
  }

  /** A spoken question about a terminal: its first request carries no picture, so its copy has to ask for one. */
  async #askTerminalBySpeech(carried: readonly Carried[]): Promise<void> {
    const number = carried.findIndex(({ window }) => window === 'terminal') + 1
    const terminal = carried[number - 1]
    if (!terminal) return
    const { app, title, frame, words } = terminal
    const pieces = await this.#ask('このエラーの行はどこ', {
      screen: `On screen\nFront app: ${app}, window "${title}"`,
      elements: words,
      window: { number, title, frame },
      isSpoken: true,
    })
    const last = pieces.at(-1)
    const said = `${last?.state ?? 'no answer'}: ${last?.text.replaceAll('\n', ' / ') ?? ''}`
    this.#findings.check(
      last?.state === 'done' && /^@x\s*\d/m.test(last.text) && last.picture !== undefined,
      `spoken over a terminal, the copy asks for the picture and points into it (${said}, ${firstWord(pieces)} ms)`,
      () => `spoken over a terminal, no place in a picture: ${said}`,
    )
  }

  /** @param withSpoken - Ask the spoken sentences too, beside a reading card. */
  async run(states: readonly SideState[], withSpoken: boolean): Promise<void> {
    await this.#inSession(async () => {
      for (const state of states) await this.#askAll(state)
      if (withSpoken) await this.#askSpoken()
    })
  }

  /** A session with a long conversation that owns a walkthrough, for as long as `asks` takes. */
  async #inSession(asks: () => Promise<void>): Promise<void> {
    const stopBeat = beat(this.#state)
    const session = this.#start(randomUUID())
    this.#say(`Read these notes, then answer with the single word OK.\n${longText()}`)
    await this.#turns(1)
    this.#say(
      `Run exactly this command once, and nothing else: ${this.#plugin}/scripts/dw start --name side\nThen answer with the single word: ready`,
    )
    this.#findings.check(
      await this.#turns(2),
      'a session with a long conversation owns the walkthrough',
      () => `the session did not come up: ${answersOf(this.#events).join('|').slice(0, 200)}`,
    )
    if (this.#findings.failures === 0) await asks()
    // The report of a copy with tools would start a turn about now
    if (this.asked.some(({ pieces }) => pieces.some(({ state }) => state === 'looking'))) {
      await this.#until(10, () => answersOf(this.#events).length > this.#told)
    }
    session.stdin.end()
    await Promise.race([once(session, 'exit'), sleep(10_000)])
    session.kill()
    stopBeat()
  }

  /** All questions in one state, one after the other, and what is said of them. */
  async #askAll(state: SideState): Promise<void> {
    const found: { question: Question; pieces: Piece[] }[] = []
    await this.#beside(state, async () => {
      for (const question of this.#questions) {
        found.push({ question, pieces: await this.#ask(question.question) })
        this.asked.push({ state, question: question.question, pieces: found.at(-1)!.pieces })
      }
    })
    this.#judge(state, found)
  }

  /** Lets `work` run while the main conversation is in a state. */
  async #beside(state: SideState, work: () => Promise<void>): Promise<void> {
    const command = SIDE_STATES[state]
    const turns = answersOf(this.#events).length
    rmSync(path.join(this.#state, 'go-on'), { force: true })
    if (command !== undefined) {
      this.#say(
        `Run exactly this command once, with a timeout of 120000 ms, and nothing else: ${this.#plugin}/scripts/dw ${command}\nThen answer with the single word: done`,
      )
      const isRunning = await this.#until(60, () => readdirSync(this.#state).includes('runs'))
      // Without the call the questions would be asked in the idle state, under another name
      if (!isRunning) return this.#findings.check(false, '', () => `${state}: its command never ran`)
    }
    await work()
    if (command !== undefined) {
      this.#findings.check(
        readdirSync(this.#state).includes('runs'),
        `${state}: its command ran until the last answer`,
        () => `${state}: its command ended before the last answer`,
      )
    }
    writeFileSync(path.join(this.#state, 'go-on'), '')
    if (command !== undefined) await this.#turns(turns + 1)
  }

  /** The spoken sentences beside a reading card: questions, wishes, 次へ, and words that were for somebody else. */
  async #askSpoken(): Promise<void> {
    const spoken: Spoken[] = JSON.parse(
      readFileSync(path.join(ROOT, 'fixtures/side-live/spoken.json'), 'utf8'),
    )
    const wrong: string[] = []
    const pressed: string[] = []
    const firsts: number[] = []
    await this.#beside('a reading card is open', async () => {
      for (const { question, ends, right } of spoken) {
        const pieces = await this.#ask(question, { isSpoken: true, card: OPEN_CARD })
        const last = pieces.at(-1)
        const isRight = ends.includes(last?.state ?? '') && new RegExp(right ?? '').test(last?.text ?? '')
        if (!isRight)
          wrong.push(`${question} → ${last?.state ?? 'no answer'}: ${last?.text.replaceAll('\n', ' / ')}`)
        if (last?.state === 'next' && !ends.includes('next')) pressed.push(question)
        if (ends.includes('done') && last?.state === 'done') firsts.push(firstWord(pieces) ?? FAILED_MS)
      }
    })
    const median = firsts.toSorted((one, other) => one - other)[Math.floor(firsts.length / 2)] ?? FAILED_MS
    this.#findings.check(
      pressed.length === 0,
      'spoken: 次へ was pressed only when the user asked to go on',
      () => `spoken: these words pressed 次へ: ${pressed.join('|')}`,
    )
    this.#findings.check(
      wrong.length <= 1,
      `spoken: ${spoken.length - wrong.length} of ${spoken.length} sentences were taken as they were meant${wrong.length > 0 ? ` (${wrong[0]})` : ''}; the first word ${median} ms after the question`,
      () => `spoken: ${wrong.length} sentences were taken wrong:\n    ${wrong.join('\n    ')}`,
    )
  }

  /**
   * Writes a question as the HUD does, and reads the answer's file until it is whole.
   *
   * @param marks - What a spoken question says of itself (it is let go {@link COMMIT_AFTER_MS} later), or what is in the
   *   window that it is about.
   */
  async #ask(question: string, marks: Marks = {}): Promise<Piece[]> {
    const id = `live-${++this.#count}`
    const { screen = readFileSync(path.join(ROOT, 'fixtures/side-live/screen.txt'), 'utf8'), ...rest } = marks
    // As the HUD does while the question is written
    if (rest.window !== undefined && !rest.isSpoken) {
      const { window } = rest
      const prepare = {
        at: Date.now(),
        id: `draft-${id}`,
        kind: 'prepare',
        window,
      }
      appendFileSync(this.#file('side-questions.jsonl'), `${JSON.stringify(prepare)}\n`)
      await unlessEnded(() => sleep(2000))
      appendFileSync(this.#file('side-questions.jsonl'), `${JSON.stringify({ ...prepare, kind: 'end' })}\n`)
    }
    const line = { at: Date.now(), id, kind: 'ask', question, screen, underStop: false, ...rest }
    const began = performance.now()
    appendFileSync(this.#file('side-questions.jsonl'), `${JSON.stringify(line)}\n`)
    if (marks.isSpoken) {
      await unlessEnded(() => sleep(COMMIT_AFTER_MS))
      appendFileSync(
        this.#file('side-questions.jsonl'),
        `${JSON.stringify({ at: Date.now(), id, kind: 'commit' })}\n`,
      )
    }
    const pieces: Piece[] = []
    let rev = 0
    while (performance.now() - began < 60_000) {
      const answer = readJson(this.#file('side-answer.json'))
      if (isAnswer(answer) && answer.id === id && answer.rev > rev) {
        rev = answer.rev
        const { attempt, state, text, looking, picture } = answer
        pieces.push({
          ms: Math.round(performance.now() - began),
          attempt,
          state,
          text,
          ...(looking ? { looking } : {}),
          ...(picture ? { picture: { width: picture.width, height: picture.height } } : {}),
        })
        if (LAST_STATES.includes(state)) break
      }
      // Words that were for nobody, and 次へ, are told in a file of their own: no answer comes
      const told = readJson(this.#file('side-spoken.json'))
      const verdict = isTold(told) ? told.verdicts.find((one) => one.id === id) : undefined
      if (verdict && verdict.state !== 'received') {
        pieces.push({ ms: Math.round(performance.now() - began), attempt: 1, state: verdict.state, text: '' })
        break
      }
      await unlessEnded(() => sleep(5))
    }
    return pieces
  }

  #judge(state: string, found: readonly { question: Question; pieces: Piece[] }[]): void {
    this.#judgeTimes(
      state,
      found.map(({ pieces }) => firstWord(pieces) ?? FAILED_MS),
    )
    this.#judgeAnswers(state, found)
  }

  #judgeTimes(state: string, times: readonly number[]): void {
    const firsts = times.toSorted((one, other) => one - other)
    const median = firsts[Math.floor(firsts.length / 2)] ?? FAILED_MS
    const most = firsts[Math.ceil(firsts.length * 0.95) - 1] ?? FAILED_MS
    const said = `median ${median} ms, 95 of 100 within ${most} ms, worst ${firsts.at(-1)} ms`
    this.#findings.check(
      median <= MEDIAN_LIMIT_MS && most <= MOST_LIMIT_MS,
      `${state}: the first word of ${firsts.length} answers: ${said}`,
      () => `${state}: too slow: ${said}`,
    )
  }

  #judgeAnswers(state: string, found: readonly { question: Question; pieces: Piece[] }[]): void {
    const wrong = found.flatMap(({ question, pieces }) => {
      const why = whatIsWrong(question, pieces)
      return why === undefined
        ? []
        : [`${question.question} → ${why}: ${pieces.at(-1)?.text.replaceAll('\n', ' / ')}`]
    })
    // A model can miss one of twenty: more is the prompt's fault
    this.#findings.check(
      wrong.length <= 1,
      `${state}: ${found.length - wrong.length} of ${found.length} answers are right and in the format${wrong.length > 0 ? ` (${wrong[0]})` : ''}`,
      () => `${state}: ${wrong.length} answers are wrong or out of the format:\n    ${wrong.join('\n    ')}`,
    )
  }

  /** That the main conversation did nothing of its own for the questions. What a copy with tools calls names its agent. */
  checkConversation(): void {
    const own = this.#events.filter(({ event }) => event['agent_id'] === undefined)
    const calls = toolCallsOf(own).filter((call) => !call.includes('/scripts/dw '))
    this.#findings.check(
      calls.length === 0,
      'the main conversation used no tool for them',
      () => `calls: ${calls.join('|')}`,
    )
    const turns = answersOf(this.#events).length
    this.#findings.check(
      turns === this.#told,
      'the main conversation started no turn for them',
      () => `${turns} turns for ${this.#told} Prompts: ${answersOf(this.#events).join('|').slice(0, 300)}`,
    )
  }

  #start(id: string): ChildProcessWithoutNullStreams {
    const args = ['-p', ...sessionArguments(this.#plugin, this.#model, id), '--input-format', 'stream-json']
    // The copy with tools reads the project's files, and is started as an agent
    args[args.indexOf('--tools') + 1] = 'Bash,Read,Grep,Glob,Agent'
    const session = spawn('claude', args, {
      cwd: path.join(this.#state, 'work'),
      env: { ...process.env, DW_HOME: this.#state },
    })
    this.#session = session
    createInterface({ input: session.stdout }).on('line', (line) => {
      appendFileSync(path.join(this.#state, 'stream.jsonl'), `${line}\n`)
      this.#events.push(readEvent(line, Date.now()))
    })
    session.stderr.on('data', (text: Buffer) => appendFileSync(path.join(this.#state, 'stderr.txt'), text))
    session.stdin.on('error', () => {})
    session.on('error', () => {})
    return session
  }

  #say(text: string): void {
    this.#told += 1
    this.#session?.stdin.write(
      `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })}\n`,
    )
  }

  #turns(count: number): Promise<boolean> {
    return this.#until(240, () => answersOf(this.#events).length >= count)
  }

  async #until(seconds: number, look: () => boolean): Promise<boolean> {
    const end = Date.now() + seconds * 1000
    while (!look()) {
      if (Date.now() >= end || this.#session?.exitCode !== null) return look()
      await unlessEnded(() => sleep(100))
    }
    return true
  }
}

type Answer = Piece & { id: string; rev: number }
const isAnswer = (value: unknown): value is Answer =>
  typeof value === 'object' && value !== null && 'id' in value && 'rev' in value && 'text' in value

const isTold = (value: unknown): value is { verdicts: { id: string; state: string }[] } =>
  typeof value === 'object' && value !== null && 'verdicts' in value && Array.isArray(value.verdicts)

/** When the first word came: of the answer, or of the line that says what is looked up; undefined for neither. */
export function firstWord(pieces: readonly Piece[]): number | undefined {
  return pieces.find(
    ({ state, text }) => state === 'looking' || state === 'handed' || wordsOf(text).length > 0,
  )?.ms
}

/** The lines of an answer that are words: those without a target and a mark. */
const wordsOf = (text: string): string[] =>
  text.split('\n').filter((line) => line.trim() !== '' && !line.startsWith('@') && !line.startsWith('>'))

const columns = (line: string): number =>
  [...line].reduce((width, letter) => width + ((letter.codePointAt(0) ?? 0) < 0x80 ? 0.5 : 1), 0)

/** What an answer lacks; undefined for a good one. */
export function whatIsWrong(question: Question, pieces: readonly Piece[]): string | undefined {
  const last = pieces.at(-1)
  if (!last || last.state === 'failed') return 'no answer'
  if (question.isMain) return last.state === 'handed' ? undefined : 'it was not handed over'
  if (last.state !== 'done') return `it ended ${last.state}`
  if (question.looks && !last.text.includes('4.7.1')) return 'the version is not in it'
  const targets = last.text.split('\n').filter((line) => line.startsWith('@'))
  if (targets.some((line) => !/^@p2\.b[1-5]$/.test(line))) return 'a target that is not on the screen'
  const lines = wordsOf(last.text)
  if (lines.length === 0) return 'no words'
  if (lines.some((line) => columns(line) > 30)) return 'a line too wide'
  if (lines.length > 3 * Math.max(targets.length, 1)) return 'too many lines'
  // `200 * 2 ** attempt` is code, and stands as it is on the screen
  if (/`|^#{1,3} |^[-*] |\*\*\S(?:[^*]*\S)?\*\*/m.test(lines.join('\n'))) return 'Markdown'
  return new RegExp(question.right).test(last.text) ? undefined : `not ${question.right}`
}

/** A long text of this repository's own, in place of a long conversation. */
function longText(): string {
  const files = ['docs/claude-code-tui', 'references', 'docs/development'].flatMap((folder) =>
    readdirSync(path.join(ROOT, folder))
      .filter((name) => name.endsWith('.md'))
      .map((name) => readFileSync(path.join(ROOT, folder, name), 'utf8')),
  )
  return files.join('\n\n').slice(0, CONVERSATION_BYTES)
}
