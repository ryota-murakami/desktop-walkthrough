import { existsSync, rmSync, statSync } from 'node:fs'

import { expect, test } from 'vitest'

import { eventually, makeScratch, SESSION, type Scratch } from '../testing/scratch.ts'
import { goNotice } from './notices.ts'

const DOCTOR = '✗ clipboard helper unavailable (same postinstall fix)'
const NO_REPORT =
  '⚠ from dw go: the doctor, windows and IDE checks wrote no report within 30 s. Fix: run dw doctor.\n'

/** The walkthrough generation-1 of the session SESSION. */
function walkthrough(): Scratch {
  const scratch = makeScratch()
  scratch.own()
  return scratch
}

/** What a command that only reads says on standard error in a session; '' is a command outside Claude Code. */
const says = async (scratch: Scratch, session = SESSION): Promise<string> =>
  (await scratch.start(['effort'], { env: { CLAUDE_CODE_SESSION_ID: session || undefined } }).done).stderr

// Value: protects=issue 210: the session that ran dw go finds its warning at any moment
//   fails_when=another session's command takes the file by rename before it reads whose it is: the owner's command in that
//   moment finds nothing; seam=the file's own time of change, which a rename moves
test('a command of another session leaves go-notice where it is, and the session that ran dw go says the warning', async () => {
  // Arrange
  const scratch = walkthrough()
  const file = scratch.write('go-notice', `generation-1 ${SESSION}\n✗ dw doctor did not finish within 15 s\n`)
  const changed = (): bigint => statSync(file, { bigint: true }).ctimeNs
  const before = changed()
  // Act
  const other = await says(scratch, 'session-other')
  const after = changed()
  const own = await says(scratch)
  // Assert
  expect([other, after]).toEqual(['', before])
  expect(own).toBe('⚠ from dw go: ✗ dw doctor did not finish within 15 s. Fix: run dw doctor.\n')
})

// Value: protects=issue 174: a command says nothing of a walkthrough that ended while it looked for the Bridge
//   fails_when=the generation is read before the wait alone: the word is of a walkthrough that is over, or goes by the Bridge
//   of the next one; no_claim=a real dw go that races a command
test("a dw go during the next command's wait for the Bridge leaves the earlier walkthrough without a word", async () => {
  // Arrange
  const scratch = walkthrough()
  scratch.write('go-rules', `generation-1 ${SESSION}\n`)
  // Act: the command has taken the file and waits
  const command = scratch.start(['effort'])
  await eventually(() => !existsSync(scratch.at('go-rules')))
  scratch.write('bridge/watch.gen', 'generation-2\n')
  const { status, stderr } = await command.done
  // Assert
  expect([status, stderr]).toEqual([0, ''])
  expect(existsSync(scratch.at('go-rules'))).toBe(false)
})

const secondsAgo = (seconds: number): number => Math.floor(Date.now() / 1000) - seconds

// Value: protects=issues 171 and 193: the agent hears that the checks behind dw go were ended before they wrote their report,
//   and a dw go that comes between a command's look and its rename keeps its own file
//   fails_when=nobody looks for the report, or the word comes before 30 s, twice, of an earlier walkthrough, or in a command
//   that uses it up in another session; seam=files as dw go writes them, and the function for the dw go in between
//   no_claim=why real checks end early
test("dw go's next command in the walkthrough's session says once, 30 s after dw go, that its checks wrote no report, and nothing before, after a report, of another walkthrough or in another session, nor of a dw go that came between its look and its rename", async () => {
  // Arrange
  const scratch = walkthrough()
  const wrote = (generation: string, seconds: number): void =>
    void scratch.write('go-checks', `${generation} ${secondsAgo(seconds)} ${SESSION}\n`)
  const isLeft = (): boolean => existsSync(scratch.at('go-checks'))
  // Act: before 30 s, then after them in a command of no session, of another one, and twice in the walkthrough's
  wrote('generation-1', 15)
  const early = [await says(scratch), isLeft()]
  wrote('generation-1', 31)
  const elsewhere = [await says(scratch, ''), await says(scratch, 'session-other'), isLeft()]
  const own = [await says(scratch), await says(scratch), isLeft()]
  // Act: the report came; then the file is of an earlier walkthrough
  wrote('generation-1', 40)
  scratch.write('go-report', 'windows: 1\n')
  const reported = await says(scratch)
  rmSync(scratch.at('go-report'))
  wrote('generation-0', 40)
  const earlier = [await says(scratch), isLeft()]
  // Act: another session's dw go writes its file once this command has read the one that is due
  wrote('generation-1', 40)
  const next = `generation-2 ${secondsAgo(0)} session-next\n`
  let looks = 0
  const { dw, printed } = scratch.call({
    now: () => {
      if (looks++ === 0) {
        scratch.write('bridge/watch.gen', 'generation-2\n')
        scratch.write('go-checks', next)
      }
      return Date.now()
    },
  })
  await goNotice(dw, 'say')
  // Assert
  expect(early).toEqual(['', true])
  expect(elsewhere).toEqual(['', '', true])
  expect(own).toEqual([NO_REPORT, '', false])
  expect([reported, earlier]).toEqual(['', ['', false]])
  expect([looks > 0, printed(), scratch.read('go-checks')]).toEqual([true, '', next])
})

// Value: protects=issue 194: the warnings reach the agent, and not a Terminal's standard error
//   fails_when=any command takes them, the session's own puts them back, or a warning of an earlier walkthrough is said
//   seam=files as the checks write them; no_claim=what dw doctor finds
test("the warnings of the checks behind dw go wait for the session that ran it: another session and a command of none leave them, the session says them once, and an earlier walkthrough's go without a word", async () => {
  // Arrange
  const scratch = walkthrough()
  const isLeft = (): boolean => existsSync(scratch.at('go-notice'))
  scratch.write('go-notice', `generation-1 ${SESSION}\n${DOCTOR}\n`)
  // Act
  const elsewhere = [await says(scratch, ''), await says(scratch, 'session-other'), isLeft()]
  const own = [await says(scratch), await says(scratch), isLeft()]
  scratch.write('go-notice', `generation-0 ${SESSION}\n✗ a warning of an earlier walkthrough\n`)
  const earlier = [await says(scratch), isLeft()]
  // Assert
  expect(elsewhere).toEqual(['', '', true])
  expect(own).toEqual([`⚠ from dw go: ${DOCTOR}. Fix: run dw doctor.\n`, '', false])
  expect(earlier).toEqual(['', false])
})

// Value: protects=issue 174: dw end and dw clear make no look at the Bridge: it takes up to 2 s
//   fails_when=the look comes before every command; why_new=the cases of dw end in src/lifecycle/go.spec.ts measure real time
test('the notices before dw end and dw clear wait for no Bridge and leave go-rules to the end', async () => {
  // Arrange
  const scratch = walkthrough()
  const pauses: number[] = []
  const { dw, printed } = scratch.call({ sleep: async (ms) => void pauses.push(ms) })
  scratch.write('go-rules', `generation-1 ${SESSION}\n`)
  // Act
  for (const command of ['end', 'clear']) await goNotice(dw, command)
  // Assert
  expect([pauses, printed(), existsSync(scratch.at('go-rules'))]).toEqual([[], '', true])
})
