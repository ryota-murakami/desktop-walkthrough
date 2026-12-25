import { appendFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'

import { isProgram, readText } from '../../../dw/src/os/files.ts'
import { statusOf } from '../../../dw/src/os/run.ts'
import { readTools, type Tools } from '../../../dw/src/os/tools.ts'
import { inScreenSession } from '../aqua/launchd.ts'
import { anyStatusHud, liveHud, liveState } from '../gui/check.ts'
import { guiLockHolder, takeGuiLock, type GuiLock } from '../gui/lock.ts'
import { print } from '../gui/print.ts'
import { ROOT } from '../lib/root.ts'
import { commandRun, startIde } from './commandRun.ts'
import { copyHudPrograms, copyLibraries } from './hudCopy.ts'
import { notRun, readOptions, type BenchOptions } from './options.ts'
import { partialSamples, type RunSamples } from './samples.ts'
import { sessionRun } from './sessionRun.ts'
import { Stage } from './stage.ts'
import { commandTable, sessionTable } from './tables.ts'

/** The mark of a Mac whose screen nobody sits at (scripts/qa-vm makes it in the VM). */
const MARK = path.join(process.env['HOME'] || homedir(), '.config/desktop-walkthrough/screen-checks-here')

/**
 * scripts/dw-bench: how long the owner waits, measured the same way every time (issue 80).
 *
 * Without --session it is the commands' share: one short walkthrough with no model in it, on the real HUD, the Bridge's
 * lines written here. With --session a real Claude Code session is the agent. Both read the result with dw timing.
 */
export async function runBench(args: string[]): Promise<number> {
  const began = Date.now()
  const options = readOptions(args)
  const tools = readTools(ROOT, process.env)
  const lock = await guards(options, tools)
  const stage = openStage(options, tools, lock)
  // However the bench ends: a session that is ended, then the HUD, then the scratch folder. Before the first program
  // starts: a compiler that goes on would hold the lock of this desktop
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => void stage.close().then(() => process.exit(statusOf(null, signal))))
  }
  try {
    await setTheStage(stage)
    const passed = await measure(stage)
    const seconds = Math.floor((Date.now() - began) / 1000)
    print(
      passed
        ? `dw-bench: every measured row within its limit, in ${seconds} s`
        : `dw-bench: FAILED in ${seconds} s`,
    )
    return passed ? 0 : 1
  } finally {
    await stage.close()
  }
}

/** Ends the bench before it changed anything where it may not run, and waits for another GUI check on this desktop. */
async function guards({ mode }: BenchOptions, tools: Tools): Promise<GuiLock> {
  // Only a marked Mac may open a session, which takes the keyboard and the pointer, or drive an idle Pause
  if (mode === 'pause' && !existsSync(MARK)) notRun(`an idle Pause needs ${MARK}`)
  if (mode === 'session' && !existsSync(MARK)) notRun(`session mode runs only where ${MARK} exists`)
  // The user's walkthrough is never disturbed
  const pid = liveHud(liveState())
  if (pid !== undefined) notRun(`a walkthrough's HUD runs (pid ${pid}): end it first (scripts/dw end)`)
  const needed = [tools.JQ_BIN, tools.SWIFTC_BIN, tools.AGENT_DESKTOP_BIN]
  if (mode === 'session') needed.push(tools.CLAUDE_BIN)
  for (const program of needed) if (!isProgram(program)) notRun(`missing executable: ${program}`)
  if (!inScreenSession()) notRun('no screen session (as over ssh): the HUD draws nothing here')
  const lock = await takeGuiLock('dw-bench')
  if (!lock) return notRun(`another GUI check runs on this desktop: ${await guiLockHolder()}`)
  // Only now: the HUD of a GUI check that holds the lock (another bench's) is one, and the lock waited for it
  if (anyStatusHud() !== undefined) notRun('a StatusHUD process runs: end it first')
  return lock
}

/** Makes the bench's scratch folder, and names the one of its results. */
function openStage(options: BenchOptions, tools: Tools, lock: GuiLock): Stage {
  const scratch = mkdtempSync(path.join(tmpdir(), 'dw-bench-state.'))
  // The results are kept: in a folder of their own, never inside the scratch folder, which goes
  const out = path.resolve(ROOT, options.out ?? mkdtempSync(path.join(tmpdir(), 'dw-bench.')))
  return new Stage(options, tools, lock, scratch, out)
}

/** Copies the machine's own HUD and libraries when they are there, builds the helper, and starts the stand-in IDE. */
async function setTheStage(stage: Stage): Promise<void> {
  const { options, tools, out } = stage
  const refuse = async (why: string): Promise<never> => {
    await stage.close()
    return notRun(why)
  }
  try {
    mkdirSync(out, { recursive: true })
  } catch {
    await refuse(`${out} could not be made`)
  }
  // The Mirror is open when the session starts, so the question has an Input box to land in
  if (options.mode === 'session') stage.writeSettings({ 'mirror.visible': 1 })
  const machine = path.join(process.env['HOME'] || homedir(), '.local/state/desktop-walkthrough')
  copyHudPrograms(machine, stage.state)
  copyLibraries(machine, stage.state)
  if (options.press === 'click') {
    // The bench's hand: a real click on a button of the HUD, found by its label. Session mode also pastes with it
    stage.log = path.join(out, 'press-build.log')
    writeFileSync(stage.log, '')
    const source = path.join(ROOT, 'fixtures/bench/press.swift')
    const flags = ['-O', '-swift-version', '5']
    if ((await stage.run(tools.SWIFTC_BIN, [...flags, source, '-o', stage.helper])) !== 0) {
      await refuse(`the bench's press helper did not build (see ${stage.log}); --press file runs without it`)
    }
  }
  if (options.mode === 'pause') {
    if (!(await startIde(stage))) await refuse(`the stand-in IDE did not start (see ${out}/ide.log)`)
    print('dw-bench: idle dw pause against the stand-in IDE')
  }
}

/** The warm-up, the runs and the table. Whether every run worked and every measured row is within its limit. */
async function measure(stage: Stage): Promise<boolean> {
  const { mode, runs, model, effort, press, playground, warmUp } = stage.options
  const { out } = stage
  if (mode === 'session') {
    const beforehand = playground ? ', Playground pressed before the first 次へ of each run' : ''
    print(
      `dw-bench: ${runs} session run(s) after a warm-up, model ${model}, effort ${effort}, 次へ pressed by ${press}${beforehand}; logs and samples in ${out}`,
    )
  } else {
    print(`dw-bench: ${runs} runs after a warm-up, 次へ pressed by ${press}; logs and samples in ${out}`)
  }
  const kept = path.join(out, 'bench.tsv')
  writeFileSync(kept, '')
  const measured: RunSamples[] = []
  const keep = (run: string, tsv: string): void => {
    measured.push({ run, tsv })
    for (const line of tsv.split('\n').slice(0, -1)) appendFileSync(kept, `${run}\t${line}\n`)
  }
  let failed = false
  if (!warmUp) print('dw-bench: warm-up skipped')
  else {
    // It has no session in either mode: it builds what is missing, and its page has a diagram
    const warm = await commandRun(stage, 'warm-up')
    if (warm.status === 3) {
      notRun(
        "the page did not render within dw explain's wait. On a machine that has been up for long, WebKit's GPU process can be stuck: restart it and run the bench again",
      )
    } else if (warm.status === 0) keep('warm-up', warm.tsv)
    else {
      print(`  ✗ the warm-up run failed: ${lastLines(out, 'warm-up')}`)
      failed = true
    }
  }
  await eachRun(stage.options, stage.scratch, async (run, config) => {
    if (failed) return
    stage.config = config
    const { status, tsv } = await (mode === 'session' ? sessionRun : commandRun)(stage, run)
    if (status === 0) return keep(run, tsv)
    failed = true
    const number = run.replace('run-', '')
    print(`  ✗ run ${number} failed: ${lastLines(out, run)}`)
    if (tsv === '') return
    print(`  run ${number} incomplete (excluded from percentiles)`)
    for (const line of partialSamples(tsv)) print(line)
  })
  const { lines, kept: withinLimits } =
    mode === 'session'
      ? sessionTable(measured, {
          runs,
          effort,
          press,
          playground,
          model: reportedModel(out, runs),
          pages: (run) => readText(path.join(out, `${run}-timing/dw.tsv`)) ?? '',
        })
      : commandTable(measured, { runs, press, pause: mode === 'pause' })
  for (const line of lines) print(line)
  return !failed && withinLimits
}

/**
 * Goes through the runs, each with the records folder it is to use.
 *
 * A session run has one of its own: a repeated name must start a fresh Record. A resume would time the old page as the
 * first page.
 */
export async function eachRun(
  { mode, runs }: Pick<BenchOptions, 'mode' | 'runs'>,
  scratch: string,
  run: (name: string, config: string) => Promise<void>,
): Promise<void> {
  for (let number = 1; number <= runs; number++) {
    const name = `run-${number}`
    const config = path.join(scratch, 'config')
    await run(name, mode === 'session' ? path.join(config, name) : config)
  }
}

const lastLines = (out: string, run: string): string =>
  (readText(path.join(out, `${run}.log`)) ?? '').trimEnd().split('\n').slice(-3).join(' ')

/** The model that the sessions say they run on. */
function reportedModel(out: string, runs: number): string {
  const init = /"type"\s*:\s*"system".*"subtype"\s*:\s*"init".*?"model"\s*:\s*"([^"]+)"/
  for (let run = 1; run <= runs; run++) {
    const stream = readText(path.join(out, `run-${run}-stream.tsv`)) ?? ''
    const model = init.exec(stream)?.[1]
    if (model !== undefined) return model
  }
  return 'unknown'
}
