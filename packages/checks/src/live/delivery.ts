import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'

import { fileSize, readBody, readJson, readText } from '../../../dw/src/os/files.ts'
import { beat, type Findings, makePlugin, sessionArguments } from './plugin.ts'
import { answersOf, readEvent, type StreamEvent } from './stream.ts'

/**
 * The stand-in for dw. As dw start: where the inbox ends now, then the owner. In between, the line of a message that is
 * sent before the Bridge's first look (--before-first-tick).
 */
const DW = `#!/bin/bash
mkdir -p "$DW_HOME/bridge"
if [ "\${1:-}" = start ]; then
  if [ -f "$DW_HOME/bridge/inbox.jsonl" ]; then
    wc -c < "$DW_HOME/bridge/inbox.jsonl" | tr -d ' ' > "$DW_HOME/bridge/inbox.offset"
  else
    echo 0 > "$DW_HOME/bridge/inbox.offset"
  fi
  if [ -n "\${DW_STANDIN_FIRST_LINE:-}" ]; then
    printf '%s\\n' "$DW_STANDIN_FIRST_LINE" >> "$DW_HOME/bridge/inbox.jsonl"
  fi
  printf '%s\\n' "\${CLAUDE_CODE_SESSION_ID:-}" > "$DW_HOME/bridge/owner"
  echo "started (a stand-in: no HUD). owner: \${CLAUDE_CODE_SESSION_ID:-none}"
else
  echo "ok (a stand-in: nothing was sent to an app): $*"
fi
`

const PATH_MESSAGE =
  '/Users/me/Desktop/a.png What are the last three letters of the path this message begins with? Answer with those three letters only.'
const TICK = '$.clock.every(600,'

/** A line of the inbox, as the HUD's Input box writes it. */
const inboxLine = (text: string): string => JSON.stringify({ text })

/**
 * One run of scripts/delivery-live-check: a headless session, kept open on its input, that owns a walkthrough and is idle
 * between turns, as one that a person sits at, and the messages written into the Bridge's inbox meanwhile.
 */
export class DeliveryCheck {
  /** The Bridge's tick could be slowed down, where that was asked for. */
  readonly isReady: boolean
  readonly #findings: Findings
  readonly #model: string
  readonly #beforeFirstTick: boolean
  readonly #plugin: string
  readonly #state: string
  readonly #events: StreamEvent[] = []
  #session: ChildProcessWithoutNullStreams | undefined

  constructor(findings: Findings, scratch: string, model: string, beforeFirstTick: boolean) {
    this.#findings = findings
    this.#model = model
    this.#beforeFirstTick = beforeFirstTick
    this.#plugin = path.join(scratch, 'plugin')
    this.#state = path.join(scratch, 'state')
    makePlugin(this.#plugin, DW)
    for (const folder of ['bridge', 'work']) mkdirSync(path.join(this.#state, folder), { recursive: true })
    writeFileSync(
      path.join(this.#plugin, 'rules-files/short.md'),
      '# The rules\n\nAnswer every message in one short line.\n',
    )
    writeFileSync(path.join(this.#plugin, 'scripts/rules'), 'short rules-files/short.md\n')
    this.isReady = !beforeFirstTick || this.#slowTheTick()
    // A check that is ended leaves no session
    process.on('exit', () => this.#session?.kill())
  }

  /** No tick of the Bridge may fall between the stand-in's two writes: its 600 ms tick becomes 5 s in this copy. */
  #slowTheTick(): boolean {
    const file = path.join(this.#plugin, 'hooks/register.ts')
    const source = readFileSync(file, 'utf8')
    if (source.split(TICK).length !== 2) return false
    writeFileSync(
      file,
      source.replace(TICK, () => '$.clock.every(5000,'),
    )
    return true
  }

  #file(name: string): string {
    return path.join(this.#state, 'bridge', name)
  }

  async run(): Promise<void> {
    const id = randomUUID()
    const stopBeat = beat(this.#state)
    const session = this.#start(id)
    const command = `${this.#plugin}/scripts/dw start --name live-check`
    const text = `Run exactly this command once, and nothing else: ${command}\nThen answer with the single word: ready`
    session.stdin.write(
      `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })}\n`,
    )
    this.#findings.check(
      await this.#turns(1),
      `the session's first turn ended: ${this.#answer(1).slice(0, 80)}`,
      () => `the session's first turn did not end within 180 s: ${this.#lastErrors()}`,
    )
    const owner = readBody(this.#file('owner'))
    this.#findings.check(
      owner === id,
      'the session owns the walkthrough',
      () => `bridge/owner is '${owner}', not the session (${id})`,
    )
    if (this.#findings.failures === 0) {
      if (this.#beforeFirstTick) await this.#messageBeforeTheFirstLook()
      else await this.#threeMessages()
    }
    await this.#end(session)
    stopBeat()
  }

  #start(id: string): ChildProcessWithoutNullStreams {
    const first = this.#beforeFirstTick ? { DW_STANDIN_FIRST_LINE: inboxLine(PATH_MESSAGE) } : {}
    const stream = path.join(this.#state, 'stream.jsonl')
    const args = ['-p', ...sessionArguments(this.#plugin, this.#model, id), '--input-format', 'stream-json']
    const session = spawn('claude', args, {
      cwd: path.join(this.#state, 'work'),
      env: { ...process.env, DW_HOME: this.#state, ...first },
    })
    this.#session = session
    writeFileSync(stream, '')
    createInterface({ input: session.stdout }).on('line', (line) => {
      appendFileSync(stream, `${line}\n`)
      this.#events.push(readEvent(line, Date.now()))
    })
    session.stderr.on('data', (text: Buffer) => appendFileSync(path.join(this.#state, 'stderr.txt'), text))
    // One that ends early closes its input: the turn that never ends says so
    session.stdin.on('error', () => {})
    session.on('error', () => {})
    return session
  }

  get #runs(): boolean {
    const session = this.#session
    return session?.pid !== undefined && session.exitCode === null && session.signalCode === null
  }

  /** Waits until the look holds, `seconds` at most, or until the session is gone. */
  async #until(seconds: number, look: () => boolean): Promise<boolean> {
    const end = Date.now() + seconds * 1000
    while (!look()) {
      if (!this.#runs || Date.now() >= end) return look()
      await sleep(100)
    }
    return true
  }

  /** Waits until so many turns have ended, 180 s at most. */
  #turns(count: number): Promise<boolean> {
    return this.#until(180, () => answersOf(this.#events).length >= count)
  }

  /** The answer of a turn, on one line. The first turn is 1. */
  #answer(turn: number): string {
    return answersOf(this.#events)[turn - 1] ?? ''
  }

  /** Writes a line into the inbox as the HUD's Input box does, and gives the place where it ends. */
  #send(text: string): number {
    appendFileSync(this.#file('inbox.jsonl'), `${inboxLine(text)}\n`)
    return fileSize(this.#file('inbox.jsonl'))
  }

  /** The user's rows of the conversation, as the Bridge wrote them into the feed. */
  #rows(): string[] {
    return (readText(this.#file('feed.jsonl')) ?? '')
      .split('\n')
      .map((line) => readEvent(line, 0).event)
      .filter((row) => row['role'] === 'you')
      .map((row) => String(row['text']))
  }

  /**
   * How many of the user's rows are as wanted. The feed follows the conversation every 0.6 s: looked at until a row is
   * there, ten seconds at most.
   */
  async #conversationHolds(wanted: (text: string) => boolean): Promise<number> {
    await this.#until(10, () => this.#rows().some(wanted))
    return this.#rows().filter(wanted).length
  }

  /** The beginnings of the user's rows, for a line that says what was found instead. */
  #conversation(): string {
    const beginnings = this.#rows().map((text) => text.slice(0, 50))
    return beginnings.join('|').slice(0, 300)
  }

  #lastErrors(): string {
    const lines = (readText(path.join(this.#state, 'stderr.txt')) ?? '').trimEnd().split('\n')
    return lines.slice(-3).join(' ').slice(0, 300)
  }

  #bridgeErrors(): string {
    const lines = (readText(this.#file('errors.txt')) ?? '').trimEnd().split('\n')
    return lines.slice(-2).join('\n').slice(0, 300)
  }

  /** Says whether the Bridge acked the line that ends there: what the HUD takes for "arrived". */
  #acked(end: number, message: string): void {
    const ack = readJson(this.#file('ack')) as { kind?: unknown; offset?: unknown } | undefined
    this.#findings.check(
      ack?.kind === 'inbox' && ack.offset === end,
      `the Bridge acked ${message} with the place where its line ends (${end})`,
      () =>
        `bridge/ack after ${message} is '${ack === undefined ? 'missing' : JSON.stringify(ack)}', expected kind inbox and offset ${end}`,
    )
  }

  #noneGivenUp(): void {
    const file = this.#file('inbox-failed.json')
    this.#findings.check(
      !existsSync(file),
      'no delivery was given up (no bridge/inbox-failed.json)',
      () => `bridge/inbox-failed.json lists a delivery that was given up: ${readBody(file).slice(0, 300)}`,
    )
  }

  /**
   * The stand-in wrote the message's line before bridge/owner, so it was in the inbox before the Bridge's look. It can join
   * the first turn, so its answer is looked for in any turn, and no second message is sent.
   */
  async #messageBeforeTheFirstLook(): Promise<void> {
    const message = "the message written before the Bridge's first look"
    const end = fileSize(this.#file('inbox.jsonl'))
    const answer = (): string | undefined => answersOf(this.#events).find((text) => /png/i.test(text))
    this.#findings.check(
      await this.#until(60, () => answer() !== undefined),
      `${message} was answered: ${answer()?.slice(0, 80)}`,
      () =>
        `${message} got no answer within 60 s; answers so far: ${answersOf(this.#events).join('|').slice(0, 200)}`,
    )
    this.#acked(end, message)
    const held = await this.#conversationHolds((text) => text.includes('/Users/me/Desktop/a.png What'))
    this.#findings.check(
      held >= 1,
      'the conversation holds the message',
      () => `the conversation holds no row with the message: ${this.#conversation()}`,
    )
    this.#noneGivenUp()
  }

  /** Three messages, one at a time while the session is idle. Each has to start a turn whose answer shows it was read. */
  async #threeMessages(): Promise<void> {
    await this.#message(2, 'the message that begins with a path', PATH_MESSAGE, 'png', {
      answered: "a message that begins with a path started a turn, and its answer names the path's end",
      wrong: 'the answer to the message that begins with a path',
    })
    // What the conversation holds, as the Bridge read it back into the feed: the message behind the mark of the HUD
    const marked = await this.#conversationHolds((text) =>
      text.startsWith('[HUD] /Users/me/Desktop/a.png What'),
    )
    this.#findings.check(
      marked === 1,
      'the conversation holds it as "[HUD] /Users/me/Desktop/a.png …"',
      () =>
        `the conversation holds no row that begins with "[HUD] /Users/me/Desktop/a.png": ${this.#conversation()}`,
    )
    const ordinary = 'Answer with the single word: indigo'
    await this.#message(3, 'the ordinary message', ordinary, 'indigo', {
      answered: 'an ordinary message started a turn, and its answer is the word asked for',
      wrong: 'the answer to the ordinary message',
    })
    this.#findings.check(
      (await this.#conversationHolds((text) => text === ordinary)) === 1,
      'the conversation holds the ordinary message as it was written, without a mark',
      () => `the conversation does not hold the ordinary message as it was written: ${this.#conversation()}`,
    )
    await this.#pictureQuestion()
    this.#noneGivenUp()
    const failed = (readText(this.#file('errors.txt')) ?? '')
      .split('\n')
      .findLast((line) => line.includes('inbox delivery failed'))
    this.#findings.check(
      failed === undefined,
      'bridge/errors.txt names no failed delivery',
      () => `bridge/errors.txt names a failed delivery: ${failed?.slice(0, 300)}`,
    )
  }

  async #message(
    turn: number,
    name: string,
    text: string,
    expected: string,
    words: { answered: string; wrong: string },
  ): Promise<void> {
    const end = this.#send(text)
    if (await this.#turns(turn)) {
      const answer = this.#answer(turn)
      this.#findings.check(
        answer.toLowerCase().includes(expected),
        `${words.answered}: ${answer.slice(0, 80)}`,
        () => `${words.wrong} is '${answer}', expected ${expected}`,
      )
    } else {
      this.#findings.failed(
        `${name} started no turn that ended within 180 s; bridge/errors.txt: ${this.#bridgeErrors()}`,
      )
    }
    this.#acked(end, name)
  }

  // Value: protects=all three replies reaching the Answers area (#128); fails_when=the conversation gets
  // a reply but the live document does not; no_claim=the picture's contents or AppKit's drawing
  async #pictureQuestion(): Promise<void> {
    const end = this.#send('Which colour is in this image path? Answer with the colour only. /tmp/gold.png')
    const answered = (await this.#turns(4)) && /gold/i.test(this.#answer(4))
    this.#findings.check(
      answered,
      'the session answered the question with a picture path',
      () => 'the picture path had no answer mentioning gold',
    )
    this.#acked(end, 'the picture path')
    // The Bridge updates the Mirror asynchronously after the last model request
    const inOrder = (): boolean => {
      const replies = repliesIn(readJson(this.#file('mirror-live.json')))
      const expected = ['png', 'indigo', 'gold']
      return replies.length === 3 && expected.every((word, at) => replies[at]!.includes(word))
    }
    this.#findings.check(
      await this.#until(5, inOrder),
      'all three replies reached the Mirror in the right order',
      () => 'the Answers area did not receive all three replies',
    )
  }

  /** The input's end ends the session; one that stays (the Bridge's timers keep it) is ended after ten seconds. */
  async #end(session: ChildProcessWithoutNullStreams): Promise<void> {
    if (!this.#runs) return
    const gone = once(session, 'exit')
    session.stdin.end()
    await Promise.race([gone, sleep(10_000, undefined, { ref: false })])
    if (this.#runs) session.kill()
    await gone
  }
}

/** The replies of the turns that ended, in small letters, as the document of the Answers area holds them. */
function repliesIn(live: unknown): string[] {
  const { answers } = (live ?? {}) as {
    answers?: { end?: { reason?: string }; items: { kind: string; text: string }[] }[]
  }
  return (answers ?? [])
    .filter((answer) => answer.end?.reason === 'turn')
    .map((answer) =>
      answer.items
        .filter((item) => item.kind === 'reply')
        .map((item) => item.text)
        .join('')
        .toLowerCase(),
    )
}
