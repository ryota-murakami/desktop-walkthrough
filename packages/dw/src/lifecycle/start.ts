import { randomInt } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { clearCode } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { readRestoredCode, restorePanel, restorePictures, type RestoredPanel } from '../explain/restore.ts'
import { launchHud, quitHud, type Launch } from '../hud/launch.ts'
import { buildHud } from '../hud/program.ts'
import { showChatQuestion, writeStatus } from '../narration/status.ts'
import { dayOf, hourMinute } from '../os/clock.ts'
import { isProgram, isThere, isWritable, readBody, remove, replaceFile, works, writes } from '../os/files.ts'
import { holdLock, underLock } from '../os/lock.ts'
import { putAway } from '../playground/away.ts'
import { initRecord } from '../record/init.ts'
import { folderTaken, isRecordName, printableName, recordReady } from '../record/names.ts'
import { savePending } from '../record/pending.ts'
import { isBegun } from '../record/resume.ts'
import { setRecordDir } from '../record/store.ts'
import { publishOffsets } from '../session/bridge.ts'
import { endDemonstration } from '../session/demonstration.ts'
import { ownerPid } from '../session/owner.ts'
import { hudAlive } from '../session/state.ts'
import { timingArchive, timingBegin } from '../session/timing.ts'
import { chatWindow } from '../windows/chatWindow.ts'
import { endDesktopSession, startDesktopSession, type SessionStart } from '../windows/desktopSession.ts'
import { clearShots } from '../windows/shot.ts'
import { BRIDGE_BEFORE_A_START, OF_A_WALKTHROUGH, PANEL_BEFORE_A_START, takeAway } from './leftovers.ts'
import { reportGo, reportInputMethod, reportStart } from './report.ts'

/** What is to be started. */
export interface StartPlan {
  /** The command the agent typed. Messages name it, and dw go leaves to a process behind it what dw start waits for */
  command: 'go' | 'start'
  /** The Record's name; '' for a folder named after the time */
  name: string
  /** The Record whose pages go back into the panel */
  restore?: string
  /** A question in the chat comes next (dw go --ask) */
  asks?: boolean
  /** When the command began, in ms: the timing log starts there */
  began: number
}

/** The walkthrough that a start began, for its report. */
export interface Started {
  /** `<seconds>-<pid>-<random>`: every later command and the Bridge tell one walkthrough from the next by it */
  generation: string
  record: string
  /** Undefined for a new Record */
  restored: RestoredPanel | undefined
  /** The process of Claude Code, '' when it is not known */
  owner: string
  /** The Terminal window Claude Code runs in, '' when it is not known */
  chat: string
  session: SessionStart
  launch: Launch
}

/** How a start ended: its status, and with 0 what came back into the panel. */
export interface StartEnd {
  status: number
  restored?: RestoredPanel | undefined
}

/**
 * `dw start [--name <name>]`: starts a walkthrough and reports everything a start knows. `dw go` is the agent's way.
 *
 * `--pages-of <Record>` names the Record whose pages come back; any other word is passed over.
 */
export async function start(dw: Dw, args: string[]): Promise<number> {
  let name = ''
  let restore = ''
  for (let at = 0; at < args.length; at++) {
    if (args[at] === '--name') name = args[++at] || die('--name needs a value')
    else if (args[at] === '--pages-of') restore = args[++at] || die('--pages-of needs a record folder')
  }
  const plan: StartPlan = { command: 'start', name, began: dw.now(), ...(restore !== '' && { restore }) }
  return (await startWalkthrough(dw, plan)).status
}

/**
 * Starts a walkthrough: the panel, the owner, the HUD, agent-desktop's session and the Record.
 *
 * Everything that can refuse it does so before anything of a walkthrough that runs is ended. bridge.lock is held from
 * there until the walkthrough stands, so that no dw end takes ownership away in the middle, and no start that has to wait
 * takes a HUD away. Called by dw start and dw go, and through `resumeRecord`.
 */
export async function startWalkthrough(dw: Dw, plan: StartPlan): Promise<StartEnd> {
  const { command, name } = plan
  const { bridge, records } = dw.paths
  const program = dw.tools.AGENT_DESKTOP_BIN
  if (!isProgram(program)) die(`missing executable: ${program} (check scripts/tools)`)
  if (name !== '' && !isRecordName(name)) {
    dw.err(
      `dw: a record name is one plain folder name under ${records} (no slash, no leading dot, no control character): ${printableName(name)}\n`,
    )
    return { status: 2 }
  }
  // dw go has looked before it built
  if (command === 'start' && isTaken(dw, plan)) return { status: 1 }
  mkdirSync(bridge, { recursive: true })
  const lock = await holdLock(dw, path.join(bridge, 'bridge.lock'))
  if (!lock) return { status: 1 }
  let started: Started
  try {
    // A build that fails leaves the walkthrough that runs alone. dw go has built already
    if (command === 'start' && !(await buildHud(dw))) return { status: 3 }
    const panel = await takePanel(dw, plan)
    if (!panel) return { status: 1 }
    const begun = await begin(dw, plan, panel)
    if (typeof begun === 'number') return { status: begun }
    started = begun
    if (command === 'go') await reportGo(dw, started)
  } finally {
    lock.release()
  }
  const { restored } = started
  if (command === 'go') {
    // Once the lock is free: no other dw waits for this look (issue 181)
    await reportInputMethod(dw)
    dw.out(`checks:   doctor, windows and IDE in ${path.join(dw.paths.home, 'go-report')} when ready\n`)
  } else {
    if (restored) await readRestoredCode(dw, restored.pages)
    await reportStart(dw, started)
  }
  return { status: 0, restored }
}

/**
 * Whether the Record's folder holds pages that this start would take for a new walkthrough's, with the way out said (issue
 * 169). Only the resume of that very Record takes up a folder with pages.
 */
function isTaken(dw: Dw, { command, name, restore }: StartPlan): boolean {
  if (name === '' || restore === path.join(dw.paths.records, name)) return false
  const why = folderTaken(dw, name, 'start', command)
  if (why !== undefined) dw.err(`${why}\n`)
  return why !== undefined
}

/** The panel of a start, with this walkthrough's pages in it. */
interface TakenPanel {
  generation: string
  restored: RestoredPanel | undefined
}

/**
 * Ends the walkthrough before this one and gives its panel to this one; undefined, with the reason said and nothing ended,
 * when that cannot be.
 *
 * Under the explainer's lock from the first look to the panel's new mark: a dw explain holds it until its page is in the
 * Record, and the panel is not taken away under it (issue 172). The lock goes before anything starts in the background.
 */
async function takePanel(dw: Dw, plan: StartPlan): Promise<TakenPanel | undefined> {
  const { explain, records } = dw.paths
  const { name, restore } = plan
  mkdirSync(explain, { recursive: true })
  return underLock(dw, path.join(explain, '.dw-lock'), {}, async () => {
    // The page an ended dw explain left out of its Record goes there before the panel goes, or into a copy. It may go into
    // the very folder this start names, so the look at the folder comes after it
    if ((await savePending(dw, { keep: true })) === 'unsaved') {
      dw.err(
        'dw: the walkthrough was not started: the page above was neither saved nor kept; run dw go again once one of them can be written\n',
      )
      return undefined
    }
    // Again, now that the build is done: a page saved there meanwhile would be replaced by this walkthrough's
    if (isTaken(dw, plan)) return undefined
    if (restore !== undefined && restore === path.join(records, name) && !(await recordReady(dw, restore)))
      return undefined
    const stuck = whatStays(dw)
    if (stuck !== undefined) {
      dw.err(
        `dw: cannot remove ${stuck}. Unlock the file or restore permission to remove it, then run dw go again\n`,
      )
      return undefined
    }
    timingArchive(dw)
    return orGiveUp(dw, () => replaceWalkthrough(dw, plan))
  })
}

/** Ends the walkthrough before this one, empties its panel, and puts the pages of a Record to take up into it. */
async function replaceWalkthrough(dw: Dw, { restore }: StartPlan): Promise<TakenPanel> {
  const { home } = dw.paths
  await endDemonstration(dw)
  if (hudAlive(dw)) await quitHud(dw)
  takeAway(dw, [...OF_A_WALKTHROUGH, ...PANEL_BEFORE_A_START])
  // What Playground put into the user's projects goes with its walkthrough. A resume of that one keeps it
  const before = readBody(path.join(home, 'record_dir'))
  if (before !== '' && before !== restore) await putAway(dw, before, true)
  // The Record goes with its panel, under this lock: a page of the new panel would take its page's place there
  takeAway(dw, ['record_dir', 'explain/.walkthrough'])
  await clearCode(dw)
  // Before the HUD starts: it takes the pages that are there for read, and leaves the panel as the user left it
  if (restore !== undefined) restorePictures(dw, restore)
  const restored = restore === undefined ? undefined : await restorePanel(dw, restore)
  const generation = `${Math.floor(dw.now() / 1000)}-${process.pid}-${randomInt(32_768)}`
  // Until the Record is named no page and no clear changes this panel (`panelRefusal`)
  markPanel(dw, `${generation} starting`)
  return { generation, restored }
}

/**
 * Runs a part of a start that comes after the walkthrough before it has ended, and takes the start back when that part
 * throws: a full disk or a locked file. Nothing half-begun stays: an owner without a HUD, a panel that no Record keeps.
 *
 * An `Exit` has been said and has put its own things in order.
 */
async function orGiveUp<Result>(
  dw: Dw,
  part: () => Promise<Result>,
  before?: Promise<unknown>,
): Promise<Result> {
  try {
    return await part()
  } catch (error) {
    if (!(error instanceof Exit)) {
      // agent-desktop's session may be on its way: it is ended once it is there
      await before
      await giveUp(dw)
    }
    throw error
  }
}

const markPanel = (dw: Dw, line: string): void =>
  writeFileSync(path.join(dw.paths.explain, '.walkthrough'), `${line}\n`)

/**
 * The file that would outlive the walkthrough before this one, so that nothing may be ended yet; undefined for none.
 *
 * With record_dir in place a page of the new panel would replace that Record's page; with explain/.walkthrough a late dw
 * explain would take the panel for its own; with flow.txt the new HUD would show the old flow (issue 151). The flow goes
 * here already, last: the HUD of a walkthrough that goes on keeps it.
 */
function whatStays(dw: Dw): string | undefined {
  const { explain, home } = dw.paths
  const marks = [path.join(home, 'record_dir'), path.join(explain, '.walkthrough')]
  const stuck = marks.findLast(
    (file) => isThere(file) && !(isWritable(file) && isWritable(path.dirname(file))),
  )
  if (stuck !== undefined) return stuck
  const flow = path.join(home, 'flow.txt')
  return works(() => remove(flow)) ? undefined : flow
}

/** Names the owner, starts the HUD with agent-desktop's session beside it, and opens the Record. A number is the status of a start that failed. */
async function begin(dw: Dw, plan: StartPlan, panel: TakenPanel): Promise<Started | number> {
  // The one of a walkthrough that was closed from the HUD's settings is still open
  await endDesktopSession(dw)
  // Beside the launch, as each takes a moment. It ends by itself within its limit
  const starting = startDesktopSession(dw)
  return orGiveUp(dw, () => beginWith(dw, plan, panel, starting), starting)
}

async function beginWith(
  dw: Dw,
  plan: StartPlan,
  { generation, restored }: TakenPanel,
  starting: ReturnType<typeof startDesktopSession>,
): Promise<Started | number> {
  const { bridge, home, records } = dw.paths
  const owner = dw.env['CLAUDE_PID'] || (await ownerPid(dw))
  const chat = await chatWindow(dw, owner)
  const write = (file: string, text: string): void =>
    void writes(file, dw.err, () => writeFileSync(file, text))
  write(path.join(bridge, 'stop'), 'off\n')
  // Before the owner is named: its Bridge would begin at the place of an earlier walkthrough
  if (!publishOffsets(dw)) {
    takeAway(dw, ['explain/.walkthrough'])
    const [inbox, control] = [path.join(bridge, 'inbox.offset'), path.join(bridge, 'control.offset')]
    die(
      `where the Bridge starts to read could be neither written nor removed (${inbox} or ${control}): messages of an earlier walkthrough would be handed over again. Remove the two and run the command again`,
    )
  }
  takeAway(dw, BRIDGE_BEFORE_A_START)
  writeFileSync(path.join(bridge, 'watch.gen'), `${generation}\n`)
  // After the new generation, which a dw shot under way looks at before it keeps its picture. One that stays is said
  clearShots(dw)
  if (!nameOwner(dw)) {
    await starting
    await endDesktopSession(dw)
    return 1
  }
  timingBegin(dw, plan.began, dw.session, generation)
  // A Record that was begun has the user's answer already (issue 261)
  const asks = plan.asks && !(plan.restore !== undefined && isBegun(plan.restore))
  if (asks) showChatQuestion(dw)
  else writeStatus(dw, 'starting', '準備中…')
  takeAway(dw, ['hud-closed-by-user'])
  write(path.join(home, 'owner.pid'), owner)
  write(path.join(home, 'chat_window'), chat)
  const launch = await launchHud(dw, 'own')
  const session = await starting
  // dw go starts a walkthrough or nothing. dw start goes on without a HUD, but not when its program could not be built
  if (launch.kind === 'notBuilt' || (plan.command === 'go' && launch.kind !== 'up')) {
    await giveUp(dw)
    // A build has said itself why it failed
    if (launch.kind !== 'notBuilt') {
      dw.err(`dw go: the HUD did not start. Fix: see ${path.join(home, 'hud.log')}.\n`)
    }
    return 3
  }
  const now = dw.now()
  const record = path.join(records, plan.name || `${dayOf(now)}-${hourMinute(now).replace(':', '')}`)
  openRecord(dw, record)
  markPanel(dw, generation)
  return { generation, record, restored, owner, chat, session, launch }
}

/**
 * Puts this session's name into bridge/owner by a rename, so that no reader finds the file empty (issue 185). False, with
 * the way out said and no owner left, when it cannot: the session before beside the new generation would take this
 * walkthrough.
 */
function nameOwner(dw: Dw): boolean {
  const { bridge } = dw.paths
  const owner = path.join(bridge, 'owner')
  if (works(() => replaceFile(owner, dw.session))) return true
  // A folder of that name stays: it is not dw's
  works(() => remove(owner))
  takeAway(dw, ['bridge/watch.gen', 'explain/.walkthrough'])
  dw.err(
    `dw: the walkthrough's owner could not be written into ${owner}: nothing was started. Fix: remove a folder of that name, or make ${bridge} writable, then run dw go again.\n`,
  )
  return false
}

/** Takes back a start whose HUD did not come up: no owner, no session, no Record and no timing log of its own stay. */
async function giveUp(dw: Dw): Promise<void> {
  await endDesktopSession(dw)
  takeAway(dw, ['bridge/owner', 'bridge/watch.gen', 'owner.pid', 'record_dir', 'explain/.walkthrough'])
  // One that the walkthrough before left in place is not this start's
  if (dw.call.timing !== 'running') return
  dw.call.timing = 'off'
  works(() => rmSync(dw.paths.timing, { recursive: true, force: true }))
}

/** Every walkthrough is recorded. One whose folder cannot be made goes on without a Record, and that is said. */
function openRecord(dw: Dw, record: string): void {
  const isOpen = works(() => {
    initRecord(dw, record)
    setRecordDir(dw, record)
  })
  if (isOpen) return
  dw.err(
    `dw: the Record ${record} could not be made (check the folder's permissions): this walkthrough is not recorded\n`,
  )
}
