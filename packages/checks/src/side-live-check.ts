import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { onPath } from './gui/check.ts'
import { ending } from './gui/ending.ts'
import { complain, print } from './gui/print.ts'
import { start, UsageError } from './lib/command.ts'
import { cleaningUp, endedBySignals } from './lib/signals.ts'
import { Findings } from './live/plugin.ts'
import { SIDE_STATES, SideCheck } from './live/side.ts'

const USAGE = `side-live-check — a real Claude answers Side questions, and how soon (issue 320).

Why it exists: the hooks' tests give the Bridge a model of their own. Only a real session shows how soon the first word
comes, that the copy keeps to the format, and that it hands a wish over or looks a file up when it should. A headless
session (claude -p, kept open) with a conversation of about 100,000 tokens loads a scratch copy of this plugin's Bridge and
takes a walkthrough with a stand-in for dw: no HUD, nothing is drawn. The check writes 20 questions
(fixtures/side-live/questions.json) into bridge/side-questions.jsonl as the HUD does, in each of four states: idle, and while
a Bash call runs for a reading card, a command, and a demonstration. It fails when the median of the first words is over
1.3 s or 95 of 100 over 2.5 s, or when more than one of 20 answers is wrong or out of the format.
Last come 20 sentences as the microphone writes them down (fixtures/side-live/spoken.json, issue 323), beside a reading card:
it fails when more than one is taken for something else, or when any but a wish to go on presses 次へ.

Every piece is kept with its time (--pieces). In the VM, scripts/hud-acting-check --phase side --pieces <file> plays them
into the real HUD, which measures from Return to the first character drawn.

Asks a model (the session's own account), so it is run by hand: scripts/check does not run it.

With --places it asks where things are, 20 times, over the lists and pictures that scripts/hud-acting-check --phase places
--in <folder> left in a folder, and puts the answers there: the same command in the VM then scores them.

Usage: scripts/side-live-check [--model MODEL] [--pieces FILE] [--only STATE] [--places FOLDER] [--keep]
  --model MODEL   the session's model (default: opus)
  --pieces FILE   write every piece of every answer to a written question here
  --only STATE    one state alone: idle, card, command or demonstration; or spoken, the spoken sentences alone
  --places FOLDER ask about the windows of this folder, and write answers.json into it
  --keep          keep the scratch folder (its path is printed)
Exit: 0 all of it held; 1 otherwise; 2 usage.
`

const NAMES = {
  idle: 'idle',
  card: 'a reading card is open',
  command: 'a command runs',
  demonstration: 'a demonstration runs',
} as const
const isName = (word: string | undefined): word is keyof typeof NAMES =>
  word !== undefined && Object.hasOwn(NAMES, word)

async function sideLiveCheck(args: string[]): Promise<number> {
  let model = 'opus'
  let keep = false
  let pieces = ''
  let places = ''
  let states = Object.values(NAMES)
  let withSpoken = true
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    const value = args[at + 1]
    if (word === '--keep') keep = true
    else if (word === '--model' && value) model = args[++at]!
    else if (word === '--pieces' && value) pieces = path.resolve(args[++at]!)
    else if (word === '--places' && value) places = path.resolve(args[++at]!)
    else if (word === '--only' && (isName(value) || value === 'spoken')) {
      states = isName(value) ? [NAMES[value]] : []
      withSpoken = value === 'spoken'
      at++
    } else throw new UsageError(`unknown argument, or one without its value: ${word}`)
  }
  if (onPath('claude') === undefined) {
    complain('side-live-check: claude is required')
    return 1
  }
  const scratch = mkdtempSync(path.join(tmpdir(), 'dw-side-live.'))
  const leave = (): void => {
    if (keep) print(`kept: ${scratch}`)
    else rmSync(scratch, { recursive: true, force: true })
  }
  return cleaningUp(leave, async () => {
    const findings = new Findings(print)
    const check = new SideCheck(findings, scratch, model)
    const about =
      places === ''
        ? `in ${states.length} of ${Object.keys(SIDE_STATES).length} states${withSpoken ? ', and spoken ones' : ''}`
        : 'about places in four windows'
    print(`== Side questions to a real session (model ${model}), ${about}`)
    if (places === '') await check.run(states, withSpoken)
    else await check.askPlaces(places)
    check.checkConversation()
    if (pieces !== '') writeFileSync(pieces, `${JSON.stringify(check.asked, null, 1)}\n`)
    print(
      findings.failures === 0
        ? 'side-live-check: all of it held'
        : `side-live-check: ${findings.failures} check(s) failed`,
    )
    return findings.failures === 0 ? 0 : 1
  })
}

await start({ name: 'side-live-check', usage: USAGE, run: ending(endedBySignals(sideLiveCheck)) })
