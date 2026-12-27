import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { readText, readWord } from '../../../dw/src/os/files.ts'
import { ROOT } from '../lib/root.ts'
import type { RunResult, Stage } from './stage.ts'

const FAILED: RunResult = { status: 1, tsv: '' }

/**
 * The lines the Bridge would write for a run with no model: the prompt that ran the command, and when each tool call began
 * and ended. In a file of the bench's own until dw go has made the timing folder.
 */
class BridgeLines {
  readonly file: string

  constructor(file: string) {
    this.file = file
    writeFileSync(file, '')
  }

  mark(event: string, detail = ''): void {
    appendFileSync(this.file, `${Date.now()}\t${event}\t${detail}\n`)
  }

  /** Runs one command as one tool call of the agent. */
  async toolCall(command: () => Promise<number>): Promise<number> {
    this.mark('tool.start', 'other')
    const status = await command()
    this.mark('tool.end', 'other')
    return status
  }
}

/**
 * One walkthrough with no model. Its status is 3 when dw explain ended so: the page did not render within its wait. Any
 * other step that failed is 1, and the run's log says which.
 */
export async function commandRun(stage: Stage, name: string): Promise<RunResult> {
  stage.log = path.join(stage.out, `${name}.log`)
  writeFileSync(stage.log, '')
  const bridge = new BridgeLines(path.join(stage.scratch, `bridge-${name}.tsv`))
  const status = await walkthrough(stage, bridge, name)
  if (status !== 0) return { status, tsv: '' }
  // Into the log as a file of this walkthrough: dw timing reads the files that carry the walkthrough's tag
  const timing = path.join(stage.state, 'timing')
  const tag = readWord(path.join(timing, 'walkthrough'))
  if (!existsSync(timing)) return FAILED
  copyFileSync(bridge.file, path.join(timing, `turn-${tag}-bench.tsv`))
  const tsv = await stage.measure()
  if (tsv === undefined) return FAILED
  stage.saveTiming(name)
  // The next run starts a HUD of its own: this one is ended and seen gone first
  return (await stage.endHud()) ? { status: 0, tsv } : FAILED
}

/** A file of the bench's walkthrough. */
const fixture = (file: string): string => path.join(ROOT, 'fixtures/bench', file)

async function walkthrough(stage: Stage, bridge: BridgeLines, name: string): Promise<number> {
  const pause = stage.options.mode === 'pause'
  bridge.mark('prompt', 'skill')
  bridge.mark('turn.start')
  const dw = (...args: string[]): Promise<number> => bridge.toolCall(() => stage.dw(...args))
  if ((await dw('go', name)) !== 0 || (await dw('step', 'bench')) !== 0) return 1
  const explained = await dw('explain', fixture('page.md'), '--title', 'bench')
  if (explained !== 0) {
    await stage.endHud()
    return explained
  }
  const planned = ['--step', 'first', '--planned', fixture('planned.txt')]
  if ((await dw('note', fixture('step-1.md'), ...planned)) !== 0) return 1
  if (pause && !(await preparePause(stage, bridge))) return 1
  const place = ['--at', 'a.ts:3', '--title', 'second', '--no-page', '--first']
  const prepared = pause
    ? ['pause', 'bench', ...place, '--meaning', fixture('step-2.md')]
    : ['note', fixture('step-2.md'), '--step', 'second']
  // The prepared step: one tool call that waits for the press and shows the next Note behind it
  bridge.mark('tool.start', 'waiting')
  const waiting = ['wait-user', '--read', '--step', '--until-answered', '--then', ...prepared]
  const chain = stage.start(stage.dwProgram, waiting, { seconds: 90 })
  for (let look = 0; look < 100 && !existsSync(path.join(stage.state, 'ask.json')); look++) await sleep(50)
  const turnEnds = (): void => {
    bridge.mark('tool.end', 'waiting')
    bridge.mark('turn.end')
  }
  // An idle wait has no open model turn or tool call at the time of the press
  if (pause) turnEnds()
  if (!(await stage.hand.pressNext())) {
    await chain.end()
    return 1
  }
  if ((await chain.done) !== 0) return 1
  if (!pause) turnEnds()
  return 0
}

/** The scene that the stand-in IDE plays (fixtures/debug/stand-in-ide.mjs). */
const sceneFile = (stage: Stage): string => path.join(stage.scratch, 'scene.json')

// Value: protects=issue 80: a prepared Pause after the turn ends reaches the Note in 3 s at p95;
//   fails_when=the Note never arrives, is cut or exceeds that time; no_claim=PhpStorm or window focus latency
/**
 * Starts the stand-in IDE before the first dw go. False when it did not come up. Its header log must never see the live
 * IDE's configuration.
 */
export async function startIde(stage: Stage): Promise<boolean> {
  const web = path.join(stage.scratch, 'web')
  mkdirSync(web)
  writeFileSync(path.join(web, 'a.ts'), 'function second() {\n  const count = 3\n  return count\n}\n')
  writeFileSync(sceneFile(stage), '{}')
  const port = path.join(stage.scratch, 'ide-port')
  stage.log = path.join(stage.out, 'ide.log')
  const ide = path.join(ROOT, 'fixtures/debug/stand-in-ide.mjs')
  const plays = ['--tools', path.join(ROOT, 'fixtures/debug/tools-list.json'), '--scene', sceneFile(stage)]
  const writes = ['--requests', path.join(stage.scratch, 'requests.jsonl'), '--port-file', port]
  // It runs as long as the bench
  const until = ['--starter', String(process.pid)]
  const running = stage.start(process.execPath, [ide, ...plays, ...writes, ...until], {
    seconds: 24 * 60 * 60,
    lasting: true,
  })
  for (let look = 0; look < 200 && !readText(port); look++) {
    if (!running.runs()) return false
    await sleep(50)
  }
  const number = (readText(port) ?? '').trim()
  if (!/^[1-9][0-9]*$/.test(number)) return false
  stage.env['DW_DEBUG_MCP_URL'] = `http://127.0.0.1:${number}/stream`
  return true
}

/**
 * Has the IDE paused by the time the user finishes reading. The prepared command still has to find its session, read its
 * frames and values and wait for the HUD's receipt.
 */
async function preparePause(stage: Stage, bridge: BridgeLines): Promise<boolean> {
  const scene = sceneFile(stage)
  const web = path.join(stage.scratch, 'web')
  writeFileSync(scene, '{"runConfigurations":["X"]}')
  // Seeds the stand-in session directly. A real dw debug attach would require a demonstration
  const debug = path.join(ROOT, 'packages/debug/dist/debug.mjs')
  const attach = ['attach', 'bench', '--ide', 'phpstorm', '--project', web, '--config', 'X']
  const env = { DW_DEBUG_STATE_DIR: path.join(stage.state, 'debug') }
  const attached = await bridge.toolCall(() => stage.run(process.execPath, [debug, ...attach], { env }))
  if (attached !== 0) return false
  const file = `file://${web}/a.ts`
  const played = JSON.parse(readFileSync(scene, 'utf8')) as { sessions?: Record<string, object> }
  const paused = { state: 'paused', position: { filePath: file, line: 3 } }
  const frame = { presentation: 'second(), a.ts:3', index: 0, file, line: 3, isCurrent: true }
  const changed = {
    ...played,
    sessions: { ...played.sessions, 'sess-1': { ...played.sessions?.['sess-1'], ...paused } },
    frames: [frame],
    frameValues: '└─ count = 3 {number}',
  }
  writeFileSync(scene, JSON.stringify(changed))
  return true
}
