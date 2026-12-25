import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * The one stand-in for the HUD: it writes the files the HUD writes, in their form, and answers what `dw` asks through
 * files. The process of the test is its process, so `kill -0` finds it.
 *
 * Its looks come every 20 ms, where the HUD's come every 250 ms: a test waits less. A test switches off what the HUD
 * should not do in it. The real HUD is checked in the VM.
 */
export class StandInHud {
  readonly pid = process.pid
  /** It shows a demonstration that was asked for. */
  showsDemonstrations = true
  /** It shows a Caption. */
  showsCaptions = true
  readonly #state: string
  readonly #timer: NodeJS.Timeout
  readonly #more: (() => void)[] = []

  constructor(state: string) {
    this.#state = state
    this.#write('hud.pid', String(this.pid))
    this.#look()
    this.#timer = setInterval(() => this.#look(), 20)
  }

  /** The HUD's process ends: its files go as they do when it quits. */
  stop(): void {
    clearInterval(this.#timer)
    for (const name of ['hud.pid', 'hud.alive']) rmSync(path.join(this.#state, name), { force: true })
  }

  /**
   * Adds something this HUD does at each of its looks: a page it draws, a Note it shows, a card it answers. The helper of
   * a folder under src/ that needs it keeps it there.
   */
  also(look: () => void): this {
    this.#more.push(look)
    return this
  }

  /** The user types in the Input box, or has stopped typing. */
  typing(on: boolean): void {
    if (on) this.#write('typing', '')
    else rmSync(path.join(this.#state, 'typing'), { force: true })
  }

  /**
   * The user said yes to a demonstration, and its screen is arranged: the state in which a command may act.
   *
   * @param turn - The turn of the agent, `none` while the Bridge wrote no state.json.
   */
  approve(turn = 'none'): string {
    const generation = this.#read('bridge/watch.gen')?.trim() ?? ''
    const inbox = this.#read('bridge/inbox.jsonl')
    const request = `${this.pid}/${generation}/${turn}/${Buffer.byteLength(inbox ?? '')}/act-1`
    this.#write('bridge/demonstration', request)
    this.#write('bridge/demonstration-shown', request)
    this.#write('bridge/demonstration-ready', `${request}\n`)
    return request
  }

  #look(): void {
    this.#write('hud.alive', `${Math.floor(Date.now() / 1000)} ${this.pid}`)
    const request = this.#read('bridge/demonstration')
    if (request === undefined) rmSync(path.join(this.#state, 'bridge/demonstration-shown'), { force: true })
    else if (this.showsDemonstrations) this.#write('bridge/demonstration-shown', request)
    const caption = this.#read('bridge/caption.json')
    if (caption !== undefined && this.showsCaptions) {
      this.#write('bridge/caption-shown', String((JSON.parse(caption) as { id: string }).id))
    }
    for (const look of this.#more) look()
  }

  #read(name: string): string | undefined {
    const file = path.join(this.#state, name)
    try {
      return existsSync(file) ? readFileSync(file, 'utf8') : undefined
    } catch {
      return undefined
    }
  }

  #write(name: string, text: string): void {
    // By rename, as the HUD does: dw must not read an empty file in the middle of a write
    const part = path.join(this.#state, '.stand-in-hud')
    try {
      writeFileSync(part, text)
      renameSync(part, path.join(this.#state, name))
    } catch {
      // The folder of the test is on its way out
    }
  }
}
