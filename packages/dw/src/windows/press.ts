import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { keycast, markAction } from '../narration/status.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { withInput } from '../session/inputLock.ts'
import { answerOf, desktop, desktopFor } from './desktop.ts'
import { requireFocus } from './focus.ts'

/** What agent-desktop says of a key it was asked to send. */
interface KeyAnswer {
  ok: boolean
  /** `not_delivered`, `delivery_uncertain`…; undefined when it does not say */
  delivery: unknown
  message: string | undefined
  code: unknown
  /** Which of its checks refused the key, and why */
  check: unknown
  cause: unknown
}

/** The checks by which agent-desktop refuses a key because it cannot see where the keyboard is. */
const FOCUS_CHECKS = new Set<unknown>(['window_active', 'process_focus'])

/**
 * `dw press <combo> --in <w-ID|App>`: sends one key to the window or app that has the focus.
 *
 * It ends with 1 and the reason when the key did not go out: until issue 257 it ended with 0, and the agent went on as if
 * the key had arrived. A Chrome that has just started names no element with the keyboard, and agent-desktop then sends
 * nothing: the page is read once, which wakes that, and the key is sent again.
 */
export async function press(dw: Dw, [combo = '', ...focus]: string[]): Promise<number> {
  if (combo === '') die('usage: dw press <combo> --in <w-ID|App>')
  await gate(dw)
  const window = await requireFocus(dw, focus)
  let target = focus[1]!
  // After the look at the focus: a key that is not sent is never drawn either
  yieldToUser(dw)
  markAction(dw)
  const send = async (to: '--window-id' | '--app'): Promise<KeyAnswer | undefined> =>
    keyAnswer(
      (
        await withInput(
          dw,
          () => desktop(dw, ['press', combo, to, target], { finishes: true }),
          () => requireFocus(dw, ['--in', target]),
        )
      ).stdout,
    )
  let answer = await send(target.startsWith('w-') ? '--window-id' : '--app')
  if (answer && hasNoKeyboardYet(answer)) {
    // From here on the window that had the keyboard, not any window of the app: the user may go to another one meanwhile
    target = window.id
    // Reading a page wakes the browser's accessibility: 2.3 s in the VM. Nothing went out, so no key comes twice
    await desktopFor(dw, 5000, ['find', '--window-id', target, '--role', 'button', '--name', 'dw'])
    yieldToUser(dw)
    await requireFocus(dw, ['--in', target])
    yieldToUser(dw)
    answer = await send('--window-id')
  }
  // Shown once it went out, beside what it does: the display holds a key for 2.5 s, and the read above can take longer
  if (answer?.ok || answer?.delivery !== 'not_delivered') keycast(dw, combo)
  if (answer) dw.out(`${JSON.stringify({ ok: answer.ok, error: answer.code ?? null })}\n`)
  if (answer?.ok) return 0
  if (answer?.delivery !== 'not_delivered') {
    const reason = answer?.message ?? 'agent-desktop gave no answer'
    die(`the key may have arrived or not (${reason}). Look at the window before you press again`)
  }
  die(`the key did not go out (${answer.message ?? ''})${nextStep(answer, target)}`)
}

/**
 * Whether agent-desktop could not see where the keyboard is, and sent nothing. A shortcut to an app in the background is
 * refused too: no read of the page changes that.
 */
function hasNoKeyboardYet({ delivery, check, cause }: KeyAnswer): boolean {
  return delivery === 'not_delivered' && FOCUS_CHECKS.has(check) && cause !== 'background_chord'
}

function nextStep({ check, code }: KeyAnswer, target: string): string {
  if (FOCUS_CHECKS.has(check))
    return `. Run dw front "${target}", click where the key belongs, then press again`
  return code === 'AMBIGUOUS_TARGET' ? '. Name the window by its id (dw windows)' : ''
}

function keyAnswer(stdout: string): KeyAnswer | undefined {
  const answer = answerOf(stdout)
  if (!answer) return undefined
  const error = part(answer, 'error')
  const details = part(error, 'details')
  return {
    ok: answer['ok'] === true,
    delivery: part(error, 'disposition')['delivery'],
    message: typeof error['message'] === 'string' ? error['message'] : undefined,
    code: error['code'],
    check: details['check'],
    cause: details['cause'],
  }
}

/** An object inside an answer; an empty one when it is not there. */
function part(value: Record<string, unknown>, name: string): Record<string, unknown> {
  const found = value[name]
  return typeof found === 'object' && found !== null ? (found as Record<string, unknown>) : {}
}
