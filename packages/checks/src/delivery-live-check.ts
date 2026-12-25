import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { onPath } from './gui/check.ts'
import { ending } from './gui/ending.ts'
import { complain, print } from './gui/print.ts'
import { start, UsageError } from './lib/command.ts'
import { cleaningUp, endedBySignals } from './lib/signals.ts'
import { DeliveryCheck } from './live/delivery.ts'
import { Findings } from './live/plugin.ts'

const USAGE = `delivery-live-check — a message written into the Bridge's inbox reaches a real, idle Claude Code session (issue 126).

Why it exists: the hooks' tests prove what the Bridge hands to the engine; only a real session proves that the
engine takes it. A message that began with a file's path was refused by the engine five times and dropped, and no
test had the engine in it. A headless session (claude -p, kept open on its input) loads a scratch copy of this
plugin's Bridge, runs one command that makes it the owner of a walkthrough (a stand-in for dw start: no HUD is
built, nothing is drawn; like dw start it writes bridge/inbox.offset before bridge/owner), and ends its turn.
Then this script writes lines into bridge/inbox.jsonl as the HUD's Input box writes them, one at a time while
the session is idle, without waiting for the Bridge: it starts reading where the stand-in said (issue 105):
  1. a message that begins with a path ("/Users/me/Desktop/a.png …"), which asks for the path's last three letters
  2. an ordinary message, which asks for one word
  3. a question with a picture path, as sent after pasting a picture
Each must start a turn whose answer shows that the model read it, and the Bridge must ack each line with the
place where it ends (what the HUD takes for "arrived"). The conversation must hold the first behind the mark
"[HUD] " and the second as it was written. Nothing may be listed in bridge/inbox-failed.json.

With --before-first-tick the first message is in the inbox before the Bridge can take the walkthrough, as a
message sent in the HUD's first second is (issue 105): the stand-in appends its line before it writes
bridge/owner, and the Bridge's 600 ms tick is slowed to 5 s in the scratch copy. The message may then arrive
while the first turn still runs, so its answer is looked for in any turn, and no second message is sent.

Asks a model (the session's own account), so it is run by hand: scripts/check does not run it.

Usage: scripts/delivery-live-check [--model MODEL] [--before-first-tick] [--keep]
  --model MODEL         the session's model (default: sonnet)
  --before-first-tick   the message is written before the Bridge has taken the walkthrough (see above)
  --keep                keep the scratch folder (its path is printed) to read the session's output
Exit: 0 every message arrived and was answered; 1 otherwise; 2 usage.
`

async function deliveryLiveCheck(args: string[]): Promise<number> {
  let model = 'sonnet'
  let keep = false
  let beforeFirstTick = false
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '--model') model = args[++at] ?? ''
    else if (word === '--keep') keep = true
    else if (word === '--before-first-tick') beforeFirstTick = true
    else throw new UsageError(`unknown argument: ${word}`)
  }
  if (model === '') throw new UsageError("--model takes a model's name")
  if (onPath('claude') === undefined) {
    complain('delivery-live-check: claude is required')
    return 1
  }
  // Outside the repository: a headless session may not write under .claude/, and the plugin's copy is no part of it
  const scratch = mkdtempSync(path.join(tmpdir(), 'dw-delivery-live.'))
  const leave = (): void => {
    if (keep) print(`kept: ${scratch}`)
    else rmSync(scratch, { recursive: true, force: true })
  }
  return cleaningUp(leave, () => sendMessages(scratch, model, beforeFirstTick))
}

async function sendMessages(scratch: string, model: string, beforeFirstTick: boolean): Promise<number> {
  const findings = new Findings(print)
  const check = new DeliveryCheck(findings, scratch, model, beforeFirstTick)
  if (!check.isReady) {
    complain('delivery-live-check: hooks/register.ts has no single $.clock.every(600, to slow down')
    return 1
  }
  print(`== a message from the HUD reaches a real, idle session (model ${model})`)
  await check.run()
  if (findings.failures > 0) {
    print(`delivery-live-check: ${findings.failures} check(s) failed`)
    return 1
  }
  print(
    beforeFirstTick
      ? "delivery-live-check: the message written before the Bridge's first look arrived and was answered"
      : 'delivery-live-check: all three messages arrived and were answered',
  )
  return 0
}

await start({ name: 'delivery-live-check', usage: USAGE, run: ending(endedBySignals(deliveryLiveCheck)) })
