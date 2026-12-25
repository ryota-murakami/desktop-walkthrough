import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'

import { ROOT } from '../lib/root.ts'
import { whyNotCounted } from './samples.ts'
import type { RunResult, Stage } from './stage.ts'
import type { Supervised } from './supervise.ts'

/** A step that did not come. The run's log says which. */
class Missed extends Error {}

/** A page that did not render, as dw explain says it. The text itself, unread, holds `page $n`. */
const NOT_RENDERED = /explainer: page [0-9]+ written, but the panel did not confirm it rendered/

/** When an event of the timing log came, in ms. */
const eventsOf = (log: string, event: string): number[] =>
  log
    .split('\n')
    .map((line) => line.split('\t'))
    .filter((fields) => fields[1] === event)
    .map((fields) => Number(fields[0]))

/**
 * One walkthrough with a real session of Claude Code as the agent. The measurements of a run that did not count come too,
 * with status 1: they say how far it got.
 */
export async function sessionRun(stage: Stage, name: string): Promise<RunResult> {
  stage.log = path.join(stage.out, `${name}.log`)
  writeFileSync(stage.log, '')
  const session = new BenchSession(stage, path.join(stage.out, `${name}-stream.tsv`))
  try {
    await session.walkthrough()
  } catch (error) {
    if (!(error instanceof Missed)) throw error
    stage.note(error.message)
    await session.end()
    stage.saveTiming(name)
    // The caller shows the stages it got to. A failed run stays out of the percentiles
    let tsv: string | undefined
    if (stage.turnsHoldTheSkill()) {
      tsv = await stage.measure()
      if (tsv === undefined) stage.note('could not read partial timings')
    }
    await stage.endHud()
    return { status: 1, tsv: tsv ?? '' }
  }
  // Ended before dw end, and seen gone: a session that is still starting a command cannot bring a HUD back
  await session.end()
  stage.saveTiming(name)
  const { why, tsv } = await countedSamples(stage)
  if (why !== undefined) stage.note(why)
  const ended = await stage.endHud()
  return why === undefined && ended ? { status: 0, tsv } : { status: 1, tsv: '' }
}

/** The measurements of a whole run, and why they do not count. */
async function countedSamples(stage: Stage): Promise<{ why: string | undefined; tsv: string }> {
  if (!stage.turnsHoldTheSkill()) return { why: 'the log holds no prompt skill', tsv: '' }
  const tsv = await stage.measure()
  if (tsv === undefined) return { why: 'dw timing --tsv failed', tsv: '' }
  const why = whyNotCounted(tsv, stage.options.playground)
  return { why: why === undefined ? undefined : `${why}: ${tsv.replaceAll('\n', ' ')}`, tsv }
}

/** A headless session that is given the bench's request, and the bench's steps in its walkthrough. */
class BenchSession {
  readonly #stage: Stage
  /** Its output, each line behind the time it came at. */
  readonly #stream: string
  readonly #claude: Supervised
  /** The card that was pressed last. */
  #pressed = ''

  constructor(stage: Stage, stream: string) {
    this.#stage = stage
    this.#stream = stream
    writeFileSync(stream, '')
    const { model, effort, firstSeconds, readSeconds, laterSeconds } = stage.options
    const plugin = ['--setting-sources', '', '--plugin-dir', ROOT]
    const allowed = ['--permission-mode', 'bypassPermissions', '--session-id', randomUUID()]
    const streams = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']
    const args = ['-p', '--model', model, ...plugin, ...allowed, ...streams]
    this.#claude = stage.start(stage.tools.CLAUDE_BIN, args, {
      seconds: firstSeconds + readSeconds + laterSeconds * 4 + 120,
      env: { CLAUDE_CODE_EFFORT_LEVEL: effort },
      keep: true,
    })
    const output = this.#claude.stdout
    if (output) {
      createInterface({ input: output }).on('line', (line) =>
        appendFileSync(stream, `${Date.now()}\t${line}\n`),
      )
    }
    // Its input stays open: the session waits for more, as one that a person sits at
    this.#claude.stdin?.on('error', () => {})
    const text = readFileSync(path.join(ROOT, 'fixtures/bench/request.txt'), 'utf8').trimEnd()
    const request = { type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }
    this.#claude.stdin?.write(`${JSON.stringify(request)}\n`)
  }

  /** Ends the session with everything it started, and sees it gone. */
  end(): Promise<void> {
    return this.#claude.end()
  }

  /** The bench's steps: two 次へ, a question in the Mirror, and its answer. Throws a `Missed` for a step that did not come. */
  async walkthrough(): Promise<void> {
    const { hand } = this.#stage
    const { firstSeconds, laterSeconds, readSeconds, playground } = this.#stage.options
    if (this.#claude.pid === undefined) throw new Missed('the session did not start')
    const newCard = (reading: boolean) => (): boolean => {
      const card = hand.card()
      return card !== undefined && card.id !== this.#pressed && (card.read || !reading)
    }
    await this.#wait(firstSeconds, `the first card did not open within ${firstSeconds}s`, newCard(true))
    // The card that is open after the reading is the one this press belongs to
    await sleep(readSeconds * 1000)
    this.#pressed = hand.card()?.id ?? ''
    if (playground) {
      if (!(await hand.pressPlayground())) throw new Missed('the Playground press could not be made')
      const again = `the card was not waited for again within ${laterSeconds}s after Playground`
      await this.#wait(laterSeconds, again, () => hand.cardWaitsAgain(this.#pressed))
    }
    await this.#pressNext()
    await this.#wait(laterSeconds, `the second card did not open within ${laterSeconds}s`, newCard(true))
    this.#pressed = hand.card()?.id ?? ''
    await this.#pressNext()
    await this.#wait(laterSeconds, `the third card did not open within ${laterSeconds}s`, newCard(false))
    await sleep(5000)
    if (!(await hand.putQuestion())) throw new Missed('the Input box did not take the question')
    await this.#wait(5, 'the question did not leave the Mirror', () => hand.questionLeft())
    const answered = `the answer did not begin within ${laterSeconds}s`
    await this.#wait(laterSeconds, answered, () => this.#afterQuestion('reply.first'))
    await this.#wait(60, 'the turn did not end within 60s', () => this.#afterQuestion('turn.end'))
  }

  /** Whether a turn wrote the event after the last question left the Mirror. */
  #afterQuestion(event: string): boolean {
    const sent = eventsOf(this.#stage.hand.timing('hud.tsv') ?? '', 'mirror.sent').at(-1)
    if (sent === undefined) return false
    return this.#stage.turnFiles().some((turn) => eventsOf(turn, event).some((at) => at >= sent))
  }

  /** Waits until the look holds, `seconds` at most. */
  async #wait(seconds: number, missed: string, look: () => boolean): Promise<void> {
    const end = Date.now() + seconds * 1000
    while (!look()) {
      if (NOT_RENDERED.test(readFileSync(this.#stream, 'utf8'))) {
        throw new Missed("a dw explain ended with status 3: the page did not render within dw explain's wait")
      }
      if (!this.#claude.runs()) throw new Missed('the session ended by itself')
      if (Date.now() >= end) throw new Missed(`step limit: ${missed}`)
      await sleep(200)
    }
  }

  /** Presses 次へ, and waits up to 5 s for the card's answer file or the HUD's line of the press. */
  async #pressNext(): Promise<void> {
    const { hand, state } = this.#stage
    const id = hand.card()?.id
    if (id === undefined) throw new Missed('the press had no card')
    const presses = (): number => eventsOf(hand.timing('hud.tsv') ?? '', 'card.press').length
    const before = presses()
    if (!(await hand.pressNext())) throw new Missed('the press could not be made')
    const end = Date.now() + 5000
    while (!existsSync(path.join(state, `ask-answer.${id}`)) && presses() <= before) {
      if (Date.now() >= end) throw new Missed('the press was not taken within 5 s')
      await sleep(100)
    }
  }
}
