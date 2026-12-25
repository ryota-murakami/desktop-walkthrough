import { linkSync, renameSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { firstLine, isFile, readJson, readText, remove, works } from '../os/files.ts'
import { rulesLine } from '../rules/list.ts'

/** Which walkthrough and which session a file of dw go is for. Files hold it in one line, parts split by a blank. */
interface Addressed {
  generation: string
  /** When dw go wrote it, in seconds since 1970; only in go-checks. */
  began: string
  session: string
}

/** dw go's checks have written their report by then, or something ended them. */
const REPORT_DUE_S = 30

/**
 * Says, once and in the session that ran dw go, what its background work found or left undone.
 *
 * Three files of dw go wait for it: go-notice (warnings), go-checks (no report came), go-rules (nobody answered for the
 * Bridge). Each is read where it is first, so a command of another session leaves it alone, then taken by rename, so two
 * commands never say it twice (issues 171, 174, 193, 194, 210). Called by the dispatcher before every command that does
 * not start a walkthrough.
 *
 * @param command - dw end and dw clear end the walkthrough: no rule is left to hand over then, and the look for the
 *   Bridge would hold them up for 2 s.
 */
export async function goNotice(dw: Dw, command: string): Promise<void> {
  warnings(dw)
  reportOverdue(dw)
  if (command !== 'end' && command !== 'clear') await rulesOverdue(dw)
}

const generationNow = (dw: Dw): string => firstLine(path.join(dw.paths.bridge, 'watch.gen'))

function warnings(dw: Dw): void {
  const file = path.join(dw.paths.home, 'go-notice')
  if (!isFile(file)) return
  const isMine = (text: string): boolean => {
    const { generation, session } = addressed(text, 2)
    return session === dw.session || generation === '' || generation !== generationNow(dw)
  }
  // Of this session, or of an earlier walkthrough (it goes): taken, and judged again by what was taken
  if (!isMine(readText(file) ?? '')) return
  const taken = take(dw, file)
  if (taken === undefined) return
  const { generation, session } = addressed(taken.text, 2)
  if (generation !== '' && generation === generationNow(dw)) {
    if (session === dw.session) {
      for (const warning of taken.text.split('\n').slice(1)) {
        if (warning !== '') dw.err(`⚠ from dw go: ${warning}. Fix: run dw doctor.\n`)
      }
    } else taken.putBack()
  }
  taken.drop()
}

function reportOverdue(dw: Dw): void {
  const { home } = dw.paths
  const file = path.join(home, 'go-checks')
  if (!isFile(file)) return
  const reported = (): boolean => isFile(path.join(home, 'go-report'))
  const isDue = (began: string): boolean =>
    /^[0-9]+$/.test(began) && Math.floor(dw.now() / 1000) - Number(began) < REPORT_DUE_S
  const seen = addressed(readText(file) ?? '', 3)
  if (seen.generation !== '' && seen.generation === generationNow(dw)) {
    if (reported() || seen.session !== dw.session || isDue(seen.began)) return
  }
  const taken = take(dw, file)
  if (taken === undefined) return
  const { generation, began, session } = addressed(taken.text, 3)
  if (generation !== '' && generation === generationNow(dw) && !reported() && /^[0-9]+$/.test(began)) {
    if (isDue(began) || session !== dw.session) taken.putBack()
    else {
      dw.err(
        '⚠ from dw go: the doctor, windows and IDE checks wrote no report within 30 s. Fix: run dw doctor.\n',
      )
    }
  }
  taken.drop()
}

async function rulesOverdue(dw: Dw): Promise<void> {
  const file = path.join(dw.paths.home, 'go-rules')
  if (!isFile(file)) return
  const taken = take(dw, file)
  if (taken === undefined) return
  const { generation, session } = addressed(taken.text, 2)
  const current = generation !== '' && generation === generationNow(dw) && session !== ''
  if (current && session !== dw.session) taken.putBack()
  taken.drop()
  if (!current || session !== dw.session) return
  const answer = await waitForBridge(dw, session)
  // A dw go or dw end during the wait: this walkthrough is no longer the one to speak of
  if (generation !== generationNow(dw) || answer === 'rules') return
  dw.err(`⚠ from dw go: ${rulesLine(dw, answer !== undefined, session).replace(/^rules: {4}/, '')}\n`)
}

function addressed(text: string, parts: 2 | 3): Addressed {
  const words = text
    .split('\n', 1)[0]!
    .trim()
    .split(/[ \t]+/)
  const [generation = '', began = ''] = words
  return parts === 2
    ? { generation, began: '', session: words.slice(1).join(' ') }
    : { generation, began, session: words.slice(2).join(' ') }
}

/** Takes a file by rename: exactly one command gets it. `putBack` leaves a newer file of that name in place. */
function take(dw: Dw, file: string): { text: string; putBack: () => void; drop: () => void } | undefined {
  const claimed = path.join(dw.paths.home, `.${path.basename(file)}.${process.pid}`)
  if (!works(() => renameSync(file, claimed))) return undefined
  return {
    text: readText(claimed) ?? '',
    putBack: () => void works(() => linkSync(claimed, file)),
    drop: () => void works(() => remove(claimed)),
  }
}

/**
 * Whether the Bridge of a session answers within 2 s: `rules` when it also hands the rules over, undefined for no answer.
 *
 * The Bridge writes bridge/state.json on its 600 ms tick once the HUD's heartbeat is there. Called by dw go when nothing
 * names the session yet, and by the look for go-rules (issue 174).
 */
export async function waitForBridge(dw: Dw, session: string): Promise<'rules' | 'connected' | undefined> {
  const file = path.join(dw.paths.bridge, 'state.json')
  const end = dw.now() + 2000
  while (true) {
    const state = readJson(file)
    if (typeof state === 'object' && state !== null && 'sessionId' in state && state.sessionId === session) {
      return 'rules' in state && state.rules === true ? 'rules' : 'connected'
    }
    if (dw.now() >= end) return undefined
    await dw.sleep(50)
  }
}
