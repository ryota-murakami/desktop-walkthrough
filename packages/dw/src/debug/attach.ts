import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { firstLine } from '../os/files.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { fitWindow, isMeasured, layoutRoom } from '../windows/place.ts'
import { chromeOfIde, windowOfProcess } from './browser.ts'
import { runDebug } from './program.ts'
import { sessionRecords, type SessionRecord } from './state.ts'

/** How often the Chrome of the IDE is looked for, 500 ms apart. */
const LOOKS = 20

/**
 * `dw debug attach <name> …`: starts a Debug session of the IDE's own debugger.
 *
 * PhpStorm debugs a page in a Chrome that it opens itself. packages/debug leaves the last folder of that Chrome's profile
 * in the session's record: the Chrome is then found among the processes and recorded as the Debug browser, for dw debug
 * layout, show and cookie. It belongs to the IDE, so dw debug end never quits it by itself.
 */
export async function attach(dw: Dw, args: string[]): Promise<number> {
  await gate(dw)
  yieldToUser(dw)
  const attached = await runDebug(dw, ['attach', ...args])
  if (attached.status !== 0) return attached.status
  dw.out(`${attached.stdout.replace(/\n+$/, '')}\n`)
  // Its line names the session, wherever the name stood among the arguments
  const [, name = ''] = /^debug attach: ([^ ]*) /m.exec(attached.stdout) ?? []
  const session = sessionRecords(dw).get(name)
  if (!session?.browserProfile) return 0
  const chrome = await waitForChrome(dw, session)
  if (!chrome) return withoutChrome(dw, name)
  const port = firstLine(path.join(chrome.profile, 'DevToolsActivePort'))
  // Recorded with its session too: a cookie for this session's page goes to it, whichever Chrome is recorded last
  const record = ['--pid', chrome.pid, '--port', port, '--url', session.pageUrl || 'about:blank']
  const recorded = await runDebug(
    dw,
    ['browser-record', ...record, '--profile', chrome.profile, '--session', name],
    { stdout: 'inherit' },
  )
  if (recorded.status !== 0) return 1
  // The session and its browser are on file by now, also when a slow attach has outlasted the user's yes
  const isPlaced = isMeasured(layoutRoom(dw))
  const window = isPlaced ? await visibleWindow(dw, chrome.pid) : await windowOfProcess(dw, chrome.pid)
  dw.out(`debug browser: ${window ?? 'w-?'} pid ${chrome.pid} port ${port} (opened by the IDE)\n`)
  if (window !== undefined) await fitWindow(dw, window)
  return 0
}

/** The IDE's Chrome takes a moment to start and to write its debugging port into its profile. */
async function waitForChrome(dw: Dw, session: SessionRecord): ReturnType<typeof chromeOfIde> {
  for (let look = 0; look < LOOKS; look++) {
    const chrome = await chromeOfIde(dw, session)
    if (chrome) return chrome
    await dw.sleep(500)
  }
  return undefined
}

/** The session is attached and its Chrome was not found. In a measured Default Layout that is a failure: nothing is placed. */
function withoutChrome(dw: Dw, name: string): number {
  yieldToUser(dw)
  dw.err(
    'debug attach: the Chrome the IDE opened for this session was not found: dw debug show takes no picture of it and dw debug cookie cannot reach it\n',
  )
  if (isMeasured(layoutRoom(dw))) {
    die(
      `cannot place the Debug browser in Default Layout. The session is attached. No browser was recorded. Check the IDE's Chrome window, run dw debug end ${name} and retry the attach.`,
    )
  }
  return 0
}

/** The Debug browser's window once it is on screen: Chrome can write its port before the window appears (issue 104). */
async function visibleWindow(dw: Dw, pid: string): Promise<string> {
  for (let look = 1; look <= 3; look++) {
    const window = await windowOfProcess(dw, pid, 'visible')
    yieldToUser(dw)
    if (window !== undefined) return window
    if (look < 3) await dw.sleep(300)
  }
  return die(
    `cannot locate the Debug browser for Default Layout (pid ${pid}). The session is attached. Keep it attached. Once the window appears, use dw windows and dw debug layout <browser w-ID> <ide w-ID>.`,
  )
}
