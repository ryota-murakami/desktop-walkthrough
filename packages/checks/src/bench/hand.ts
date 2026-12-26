import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { fileSize, readJson, readText } from '../../../dw/src/os/files.ts'

/** The question that a session is asked through the Mirror. */
export const QUESTION = 'Note の高さを測るのは HUD のどの関数ですか？ 1 行で答えてください。'

/** The card that is open (ask.json). */
interface Card {
  id: string
  /** A reading card: 次へ goes on. */
  read: boolean
  text: string
  icon: string
}

/** What presses a real button of the HUD and types into its Input box. False when it did not. */
export interface Fingers {
  press: (label: string) => Promise<boolean>
  type: (text: string) => Promise<boolean>
}

/**
 * The user's hand of the bench, on the state folder of its walkthrough.
 *
 * With `--press click` it makes a real click on a button of the HUD, found through accessibility, and the HUD writes the
 * press with its own time. With `--press file` it writes what the HUD would write at that press.
 */
export class Hand {
  readonly #state: string
  /** None with --press file. */
  readonly #fingers: Fingers | undefined
  /** Where the inbox ended before the question: sessions share an inbox and ask the same one. */
  #questionFrom = 0

  constructor(state: string, fingers: Fingers | undefined) {
    this.#state = state
    this.#fingers = fingers
  }

  #at(...names: string[]): string {
    return path.join(this.#state, ...names)
  }

  /** The card that is open, or undefined. */
  card(): Card | undefined {
    const card = readJson(this.#at('ask.json'))
    if (typeof card !== 'object' || card === null || !('id' in card) || !card.id) return undefined
    const { read, text, icon } = card as Partial<Record<string, unknown>>
    return { id: String(card.id), read: read === true, text: String(text ?? ''), icon: String(icon ?? '❓') }
  }

  /** Looks for the button until 4 s have passed: a card is drawn a moment after its file is there. */
  async #click(fingers: Fingers, label: string): Promise<boolean> {
    const end = Date.now() + 4000
    while (!(await fingers.press(label))) {
      if (Date.now() >= end) return false
      await sleep(200)
    }
    return true
  }

  /** Presses 次へ on the open card. False when there is none, or its button was not found. */
  async pressNext(): Promise<boolean> {
    const card = this.card()
    if (!card) return false
    if (this.#fingers) return this.#click(this.#fingers, '次へ')
    this.#noteTiming(`card.press\tok read`)
    this.#replace(`ask-answer.${card.id}`, `${card.id} ok\n`)
    return true
  }

  /** Asks the question through the Input box, or writes it as the HUD writes it. False when the box did not take it. */
  async putQuestion(): Promise<boolean> {
    // Only bytes appended after this point can count
    this.#questionFrom = fileSize(this.#at('bridge/inbox.jsonl'))
    if (this.#fingers) return this.#fingers.type(QUESTION)
    this.#noteTiming('mirror.sent\t')
    mkdirSync(this.#at('bridge'), { recursive: true })
    appendFileSync(this.#at('bridge/inbox.jsonl'), `${JSON.stringify({ text: QUESTION })}\n`)
    return true
  }

  /** Whether the question left the Mirror: this run's send time and the whole Prompt are there. */
  questionLeft(): boolean {
    const inbox = this.#at('bridge/inbox.jsonl')
    if (!existsSync(inbox) || !(this.timing('hud.tsv') ?? '').includes('\tmirror.sent\t')) return false
    const added = readFileSync(inbox).subarray(this.#questionFrom).toString('utf8')
    // The Bridge reads only lines that end in a newline. A Prompt card can append a line too
    return added
      .split('\n')
      .slice(0, -1)
      .some((line) => {
        try {
          const message = JSON.parse(line) as { card?: unknown; text?: unknown }
          return message.card !== true && message.text === QUESTION
        } catch {
          return false
        }
      })
  }

  /** A file of the timing log. */
  timing(name: string): string | undefined {
    return readText(this.#at('timing', name))
  }

  #noteTiming(event: string): void {
    mkdirSync(this.#at('timing'), { recursive: true })
    appendFileSync(this.#at('timing/hud.tsv'), `${Date.now()}\t${event}\n`)
  }

  /** Writes a file of the state folder by rename, as the HUD does. */
  #replace(name: string, text: string): void {
    const part = this.#at('.bench-part')
    writeFileSync(part, text)
    renameSync(part, this.#at(name))
  }
}
