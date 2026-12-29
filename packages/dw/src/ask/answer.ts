import { renameSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { readingBrief } from '../explain/reading.ts'
import { firstLine, isFile, partOf, readWord, remove, works, writes } from '../os/files.ts'
import { journal } from '../record/store.ts'
import { surfaceOn, tellSurfaces } from '../session/surfaces.ts'
import type { DialogKind } from './arguments.ts'

/** The Dialog that a wait is for. */
export interface OpenDialog {
  id: string
  kind: DialogKind
  /** The labels of the two answers. A Next dialog has no second one: '' */
  ok: string
  no: string
  /** A Next dialog */
  next: boolean
  /** The HUD switches the banner on at the first answer, until the walkthrough ends (dw ask --banner) */
  grantsBanner?: boolean
}

/** The file that the HUD leaves the answer to a Dialog in: `<id> ok` or `<id> no`. */
export const answerFile = (dw: Dw, dialog: string): string => path.join(dw.paths.home, `ask-answer.${dialog}`)

/**
 * Takes the answer to a Dialog; undefined while there is none.
 *
 * By rename, as the HUD takes one back whose waiter looks gone: exactly one of the two has it, and an answer is never
 * delivered twice (issue 71). Called at every look of a wait, and once more after `releaseWaiter`.
 */
export function takeAnswer(dw: Dw, dialog: OpenDialog): 'ok' | 'no' | undefined {
  const file = answerFile(dw, dialog.id)
  const taken = path.join(dw.paths.home, `.ask-answer.${dialog.id}.${process.pid}`)
  if (!isFile(file) || !works(() => renameSync(file, taken))) return undefined
  const words = firstLine(taken).split(' ')
  const isYes = words.at(-1) === 'ok'
  if (words[0] === dialog.id) writeReceipt(dw, dialog, isYes, taken)
  works(() => remove(taken))
  if (words[0] !== dialog.id) return undefined
  return isYes ? 'ok' : 'no'
}

/**
 * Has the bar say which answer was given, while it still shows this Dialog: bridge/answered.json, dated as the press, so that
 * newer narration wins (`navigationReceipt` in hud/Pending.swift).
 */
function writeReceipt(dw: Dw, { id, ok, no, next }: OpenDialog, isYes: boolean, taken: string): void {
  if (readWord(path.join(dw.paths.bridge, 'status-card')) !== id) return
  const receipt = { id, label: isYes ? ok : no, paused: !isYes && next }
  const file = path.join(dw.paths.bridge, 'answered.json')
  const part = partOf(file)
  const isWritten = works(() => {
    writeFileSync(part, `${JSON.stringify(receipt, null, 2)}\n`)
    const { atime, mtime } = statSync(taken)
    utimesSync(part, atime, mtime)
    renameSync(part, file)
  })
  if (!isWritten) works(() => remove(part))
}

/**
 * Prints a line about an answer. One that standard output does not take is said on standard error, and the command goes on:
 * the answer is used up by then, and an error's status 1 would read as the user's no.
 */
const say = (dw: Dw, text: string): void => void writes('standard output', dw.err, () => dw.out(text))

/** Tells the agent that the user said yes, or has finished. */
export function sayYes(dw: Dw, { kind, ok, grantsBanner = false }: OpenDialog): void {
  journal(dw, `  → 「${ok}」`)
  if (grantsBanner) return sayBannerIsOn(dw, ok)
  say(dw, `✅ ${ok}: the user answered yes / finished\n`)
  // After a hand-over the agent learns how much of the page was marked as read
  const brief = kind === 'wait-user' ? readingBrief(dw) : ''
  if (brief !== '') say(dw, `${brief}\n`)
}

/** Tells the agent that the user said no, and what that asks of it. */
export function sayNo(dw: Dw, { kind, no, next }: OpenDialog): void {
  journal(dw, `  → 「${no}」`)
  if (next && no !== '') {
    // A Next dialog that an earlier HUD left has 中断
    say(
      dw,
      `⏸ ${no}: the user paused the reading: ask nothing. Say it on the bar and wait for their message\n`,
    )
  } else if (kind === 'ask') {
    // Of two answers the second one is as good as the first (使わない): nothing went wrong
    say(dw, `▶ ${no}: the user's second answer (1). Go on by it; ask nothing more about it\n`)
  } else say(dw, `❌ ${no}: the user declined / could not do it: ask on the HUD what happened\n`)
}

/** Tells the agent what 出す changed. The HUD moved its switch before it wrote the answer. */
function sayBannerIsOn(dw: Dw, ok: string): void {
  tellSurfaces(dw)
  say(
    dw,
    surfaceOn(dw, 'banner')
      ? `✅ ${ok}: 説明バナー is ON until this walkthrough ends. Put a Note beside the lines you explain (dw note … --code), and keep writing with dw annotate\n`
      : `✅ ${ok}: the user wants 説明バナー, but the HUD did not switch it on: ask them to switch it in the settings (説明)\n`,
  )
}
