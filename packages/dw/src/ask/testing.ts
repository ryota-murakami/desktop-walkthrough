import { chmodSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { StandInHud } from '../testing/hud.ts'
import { eventually, makeScratch, type Running, type Scratch, type StartOptions } from '../testing/scratch.ts'

/** ask.json as the HUD reads it. */
export interface DialogJson {
  id: string
  text: string
  ok: string
  no: string
  buttons: string[]
  line: string
  anchor: number[] | null
  read?: boolean
  grants?: string
  page?: boolean
  code?: string
}

/** A dw ask or a dw wait-user whose Dialog is on the HUD. */
export interface Asking extends Running {
  dialog: DialogJson
}

/** A walkthrough of the test's session with a HUD that shows Dialogs and presses nothing. */
export function dialogWalkthrough(): { scratch: Scratch; hud: StandInHud } {
  const scratch = makeScratch()
  scratch.own()
  return { scratch, hud: scratch.hud() }
}

/** The Dialog on the HUD; undefined while there is none. */
export function dialogOf(scratch: Scratch): DialogJson | undefined {
  const text = scratch.read('ask.json')
  return text ? (JSON.parse(text) as DialogJson) : undefined
}

/** Starts `dw` and waits until its own Dialog is on the HUD and it is the waiter of it. */
export async function asking(scratch: Scratch, args: string[], options: StartOptions = {}): Promise<Asking> {
  const before = scratch.read('bridge/ask-started')
  const running = scratch.start(args, options)
  let hasEnded = false
  void running.done.then(() => (hasEnded = true))
  const dialog = await eventually(() => {
    if (hasEnded) throw new Error(`dw ${args.join(' ')} ended without a Dialog: ${running.output()}`)
    const waits = scratch.read('ask-waiter') === `${running.pid} ${dialogOf(scratch)?.id}`
    // The last thing dw writes before it begins to look for the answer
    const began =
      scratch.env['CLAUDE_CODE_SESSION_ID'] === undefined || scratch.read('bridge/ask-started') !== before
    return waits && began && dialogOf(scratch)
  })
  return { ...running, dialog }
}

/** A Next dialog without a limit whose 次へ runs STEP. */
export const arm = (scratch: Scratch, step: string[], options?: StartOptions): Promise<Asking> =>
  asking(scratch, ['wait-user', '--next', '--no-anchor', '--until-answered', '--then', ...step], options)

/** Arms STEP on the Next dialog that is open. */
export const armAgain = (scratch: Scratch, step: string[], options?: StartOptions): Promise<Asking> =>
  asking(scratch, ['wait-user', '--wait', '--until-answered', '--then', ...step], options)

/** What dw says first once 次へ was pressed. */
export const YES = '✅ 次へ: the user answered yes / finished\n'

/** The words of a step that can run, by its kind. Its file is made beside the state folder. */
export function stepOf(scratch: Scratch, kind: 'note' | 'explain' | 'pause'): string[] {
  if (kind === 'note') return ['note', 'one; two']
  const file = path.join(scratch.folder, `${kind}.md`)
  if (kind === 'explain') return ['explain', scratch.writeAt(file, '# 次のページ\n\n本文\n')]
  const meaning = scratch.writeAt(file, 'この行で注文を保存します。\n')
  return ['pause', 'cart', '--at', 'src/store.ts:42', '--title', '保存', '--meaning', meaning]
}

/**
 * The user presses the first answer of the Dialog, or the second one: the HUD leaves the answer for the waiter and takes the
 * Dialog away.
 */
export function press(scratch: Scratch, { id }: { id: string }, answer: 'ok' | 'no' = 'ok'): void {
  scratch.write(`ask-answer.${id}`, `${id} ${answer}\n`)
  rmSync(scratch.at('ask.json'), { force: true })
}

/**
 * The user presses the first answer and the HUD crashes: the answer is on file, and nobody has it. The question is where the
 * crash left it: on ask.json, where the HUD held it for the press, or gone.
 */
export function pressAndCrash(
  scratch: Scratch,
  hud: StandInHud,
  { id }: { id: string },
  question: 'open' | 'held' | 'gone',
): void {
  scratch.write(`ask-answer.${id}.pressed`, `${id} ok`)
  if (question === 'held') holdDialog(scratch)
  if (question === 'gone') rmSync(scratch.at('ask.json'))
  // Last: from here on dw takes the answer, and what is left of the question
  hud.stop()
}

/** The user sends a message: a line of the Mirror's inbox. Gives the inbox's size. */
export function send(scratch: Scratch, text = '質問です'): number {
  const inbox = `${scratch.read('bridge/inbox.jsonl') ?? ''}${JSON.stringify({ text })}\n`
  scratch.write('bridge/inbox.jsonl', inbox)
  return Buffer.byteLength(inbox)
}

/** The Bridge says that it handed the messages up to OFFSET to the session. */
export function acknowledge(scratch: Scratch, offset: number, more: Record<string, unknown> = {}): void {
  scratch.write(
    'bridge/ack',
    JSON.stringify({ kind: 'inbox', at: Date.now(), startOffset: 0, offset, ...more }),
  )
}

/**
 * Puts a stand-in in the place of the `dw` that runs a prepared step. It notes the words of its command in `received`, one
 * a line, and then runs BODY. The `dw` that the test starts is the real one.
 */
export function stepIs(scratch: Scratch, body = ''): void {
  const text = `#!/bin/bash\nprintf '%s\\n' "$@" > "$DW_HOME/received"\n${body}\n`
  programInPlaceOfStep(scratch, text)
}

/** The same with a whole program: a step in another language. */
export function programInPlaceOfStep(scratch: Scratch, text: string): void {
  const scripts = path.join(scratch.pluginWith({ 'scripts/dw': text }), 'scripts')
  chmodSync(path.join(scripts, 'dw'), 0o755)
  // The folder of a file given holds it alone: scripts/tools and the others go beside it
  for (const name of readdirSync(path.join(scratch.plugin, 'scripts'))) {
    if (name !== 'dw') symlinkSync(path.join(scratch.plugin, 'scripts', name), path.join(scripts, name))
  }
}

/** The words of the step that ran, `undefined` when none did. */
export const received = (scratch: Scratch): string[] | undefined =>
  scratch.read('received')?.replace(/\n$/, '').split('\n')

/** Writes a file of the state folder without a rename, so that a link or a pipe at its place stays. */
export const put = (scratch: Scratch, name: string, text: string): void =>
  writeFileSync(scratch.at(name), text)

/** Takes the Dialog away for the length of one call and puts it back, as a press on another Dialog does. */
export function holdDialog(scratch: Scratch): () => void {
  renameSync(scratch.at('ask.json'), scratch.at('.ask-pressed.json'))
  return () => renameSync(scratch.at('.ask-pressed.json'), scratch.at('ask.json'))
}
