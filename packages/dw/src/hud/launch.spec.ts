import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { isAlive } from '../os/process.ts'
import { eventually, makeScratch, type Scratch } from '../testing/scratch.ts'
import { readyToStart, succeeds } from '../testing/walkthrough.ts'
import { layoutRoom } from '../windows/place.ts'
import { launchHud, type Launch } from './launch.ts'
import { hudProgram } from './program.ts'

const RELAUNCHED = 'dw: the HUD was not running: relaunched it\n'

/** A walkthrough of this session whose HUD is gone: the next dw say launches one. BODY is what its program runs first. */
function withoutHud(body = ''): Scratch {
  const scratch = makeScratch()
  readyToStart(scratch, { hud: body })
  scratch.own()
  return scratch
}

/** The process id of a program that has ended. */
const ended = (): string => String(spawnSync('/usr/bin/true').pid)

/** A process that goes with the test. */
function processBeside(...command: [string, ...string[]]): number {
  const [program, ...args] = command
  const { pid } = spawn(program, args, { stdio: 'ignore' })
  onTestFinished(() => void spawnSync('/bin/kill', ['-KILL', String(pid)], { stdio: 'ignore' }))
  return pid!
}

// Value: protects=issue 189: the HUD runs agent-desktop from the path of scripts/tools, as it takes the cursor overlay off
//   when the user quits it
//   fails_when=dw starts the HUD without the variable: the overlay then stays on the screen until dw end
//   no_claim=the HUD's own command (U490)
test('dw starts the HUD with AGENT_DESKTOP_BIN set to the path of scripts/tools', async () => {
  // Arrange
  const scratch = withoutHud('printf %s "${AGENT_DESKTOP_BIN-unset}" > "$1/hud-env"')
  scratch.env['AGENT_DESKTOP_BIN'] = undefined
  // Act
  const { status, output } = await scratch.dw('say', '進みます')
  // Assert
  expect([status, output]).toEqual([0, RELAUNCHED])
  expect(scratch.read('hud-env')).toBe(path.join(scratch.bin, 'agent-desktop'))
})

// Value: protects=issues 14 and 22: a launch is done once this very HUD's first heartbeat is there, which comes after its
//   layout.json; a heartbeat of another HUD does not count, and a place.json of an earlier one goes
//   fails_when=the launch ends after a fixed time or at any heartbeat, or keeps place.json
//   seam=a HUD that needs a second, while another process's heartbeats come; no_claim=the real HUD's order of writes (W37)
test("dw start's HUD launch waits for its own HUD's heartbeat (ignoring another HUD's), drops stale place.json, and exposes layout.json", async () => {
  // Arrange: a start, and a command that finds no HUD
  const slow = `printf %s "$$" > "$1/hud.pid"
sleep 1
printf '{"name":"Default Layout","pid":%s,"primary":true,"top":48}' "$$" > "$1/layout.json"`
  const [starting, relaunching] = [withoutHud(slow), withoutHud(slow)]
  for (const scratch of [starting, relaunching]) scratch.write('place.json', '{"bar":[10,10,500]}')
  const foreign = setInterval(() => {
    for (const scratch of [starting, relaunching])
      if (!existsSync(scratch.at('layout.json')))
        writeFileSync(scratch.at('hud.alive'), `${Math.floor(Date.now() / 1000)} 999999`)
  }, 50)
  onTestFinished(() => clearInterval(foreign))
  // Act
  const results = await Promise.all([
    starting.dw('start', '--name', 'demo'),
    relaunching.dw('say', '進みます'),
  ])
  // Assert
  expect(results.map(({ status }) => status)).toEqual([0, 0])
  for (const scratch of [starting, relaunching]) {
    const pid = scratch.read('hud.pid')
    expect(scratch.read('hud.alive')).toMatch(new RegExp(` ${pid}$`))
    expect(scratch.read('place.json')).toBeUndefined()
    expect(layoutRoom(scratch.call().dw)?.top).toBe(48)
  }
})

// Value: protects=a HUD that a prepared step started again stays when Stop ends the step's process group
//   fails_when=the HUD starts in its caller's process group; no_claim=the step's own end
test("a HUD that ensure_hud relaunches inside a prepared step's process group starts in a process group of its own", async () => {
  // Arrange
  const scratch = withoutHud()
  // Act
  await succeeds(scratch, 'say', '進みます')
  // Assert
  const pid = scratch.read('hud.pid')!
  const group = spawnSync('/bin/ps', ['-o', 'pgid=', '-p', pid], { encoding: 'utf8' }).stdout.trim()
  expect(group).toBe(pid)
})

// Value: protects=issue 209: dw go runs on a HUD of its own when a command of the session before it started that one's HUD
//   again meanwhile: it would name the other's chat window and end with the other's Claude Code
//   fails_when=dw go takes any HUD that lives as its own; its timing log then has no dw.hud
//   seam=agent-desktop's end of the earlier session, which comes after the old HUD's end and before the launch
test("dw go starts a HUD of its own when another session's command relaunched the HUD while dw go started", async () => {
  // Arrange: session A's walkthrough, whose HUD notes what it was started with
  const scratch = makeScratch()
  readyToStart(scratch, { hud: 'echo "${DW_CLAUDE_WINDOW:-none} ${DW_OWNER_PID:-none} $$" >> "$1/started"' })
  const [claudeA, claudeB] = [processBeside('/bin/sleep', '60'), processBeside('/bin/sleep', '60')]
  const sessionA = { CLAUDE_CODE_SESSION_ID: 'session-a', CLAUDE_PID: String(claudeA) }
  scratch.write('bridge/owner', 'session-a')
  scratch.write('bridge/watch.gen', 'generation-a\n')
  scratch.write('owner.pid', String(claudeA))
  scratch.write('chat_window', 'window-a')
  scratch.write('ad_session', 's-a')
  await scratch.start(['say', '進みます'], { env: sessionA }).done
  scratch.program(
    'agent-desktop',
    `case "$1 $2" in
  "session end")
    if [ "$AGENT_DESKTOP_SESSION" = s-a ] && [ ! -e "$DW_HOME/a-says" ]; then
      CLAUDE_CODE_SESSION_ID=session-a CLAUDE_PID=${claudeA} "$DW_SKILL_DIR/scripts/dw" say 進みます > "$DW_HOME/a-says" 2>&1
    fi ;;
  "session start") echo '{"data":{"session_id":"s-b"}}' ;;
esac`,
  )
  // Act
  const { status } = await scratch.start(['go', 'adopt-b'], {
    env: { CLAUDE_CODE_SESSION_ID: 'session-b', CLAUDE_PID: String(claudeB) },
  }).done
  // Assert
  const started = scratch.read('started')!.trimEnd().split('\n')
  expect([status, scratch.read('a-says')]).toEqual([0, RELAUNCHED])
  expect(started.map((line) => line.replace(/ \d+$/, ''))).toEqual([
    `window-a ${claudeA}`,
    `window-a ${claudeA}`,
    `none ${claudeB}`,
  ])
  expect(started.at(-1)).toMatch(new RegExp(` ${scratch.read('hud.pid')}$`))
  expect(scratch.read('timing/dw.tsv')!.match(/\tdw\.hud\t/g)).toHaveLength(1)
})

/** Dates a folder 20 days back. */
function ageFolder(folder: string): void {
  const then = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000)
  utimesSync(folder, then, then)
}

// Value: protects=issues 192 and 260: hud.sources names the HUD that runs and its program's digest, by which a newer Mirror's
//   page finds its HUD, and the launch dates the program's folder, which dw build else takes away after 14 days
//   fails_when=the launch writes no line, one before the first heartbeat, or keeps an earlier HUD's beside a HUD whose
//   program has no digest
//   seam=a swiftc that changes a source while it builds, and a HUD that ends at once; no_claim=how the real HUD turns a
//   second one away
test("launch_hud keeps the pid of the HUD it started and its program's digest in hud.sources and dates the program's folder, none for a program without a digest, and the line of the HUD that runs when the new one is turned away before its first heartbeat", async () => {
  // Arrange: a program with its digest, and the line of an earlier HUD
  const known = withoutHud()
  const { file, digest } = hudProgram(known.call().dw)!
  ageFolder(path.dirname(file))
  known.write('hud.sources', '1 from an earlier HUD\n')
  // Arrange: a program that is built from sources that change meanwhile
  const built = withoutHud()
  const standIn = readFileSync(hudProgram(built.call().dw)!.file, 'utf8')
  const plugin = built.pluginWith({ 'hud/HUD.swift': '// a HUD\n' })
  built.writeAt(path.join(built.folder, 'next-hud'), standIn)
  built.write('hud.sources', '1 from an earlier HUD\n')
  built.program(
    'swiftc',
    `cp '${path.join(built.folder, 'next-hud')}' "\${!#}"; chmod +x "\${!#}"; echo '// edited during the build' >> '${plugin}/hud/HUD.swift'`,
  )
  // Arrange: a program that ends before it has written anything
  const turnedAway = withoutHud('exit 1')
  const runs = ended()
  turnedAway.write('hud.pid', runs)
  turnedAway.write('hud.sources', `${runs} ${digest}\n`)
  // Act
  await Promise.all([known, built, turnedAway].map((scratch) => succeeds(scratch, 'say', '進みます')))
  // Assert
  expect(known.read('hud.sources')).toBe(`${known.read('hud.pid')} ${digest}\n`)
  expect(Date.now() - statSync(path.dirname(file)).mtimeMs).toBeLessThan(60_000)
  expect(isAlive(built.read('hud.pid')!)).toBe(true)
  expect(built.read('hud.sources')).toBeUndefined()
  expect(turnedAway.read('hud.sources')).toBe(`${runs} ${digest}\n`)
})

/** A plugin folder of another version: its own page of the Mirror and its own source of the HUD. */
function versionOf(scratch: Scratch, name: string): string {
  const folder = scratch.pluginWith(
    { 'packages/mirror/dist/index.html': `the page of ${name}\n`, 'hud/HUD.swift': `// ${name}\n` },
    name,
  )
  scratch.env['DW_TOOLS'] = path.join(folder, 'scripts/test-tools')
  return folder
}

const ofVersion = (folder: string): { env: Record<string, string> } => ({
  env: { DW_SKILL_DIR: folder, DW_TOOLS: path.join(folder, 'scripts/test-tools') },
})

// Value: protects=issue 209: the Mirror's page that a HUD starts with is the one made for it: nothing of another version gets
//   in between a launch's look at its program and its HUD's first heartbeat, and a second launch starts nothing
//   fails_when=the page is copied, or the sounds are rendered, without the lock a launch holds, or a launch starts the
//   program at the place that the versions before issue 260 shared
//   seam=a HUD that takes a second to its heartbeat, another version's dw say meanwhile, and a python3 that waits for the
//   test's look at the lock; no_claim=how the real HUD loads a new page
test("a HUD starts with the Mirror's page of its own checkout: another checkout's late copy waits for the launch, another checkout's program at the shared place is not started, its other pages and sounds are put in place under the same lock, and a second launch starts nothing", async () => {
  // Arrange
  const scratch = makeScratch()
  readyToStart(scratch)
  scratch.own()
  scratch.write('mirror/index.html', 'the page before\n')
  const other = versionOf(scratch, 'version-b')
  const shared = scratch.placeHud('echo started >> "$1/shared-started"')
  scratch.writeAt(scratch.at('bin/StatusHUD'), readFileSync(shared, 'utf8'))
  spawnSync('/bin/chmod', ['+x', scratch.at('bin/StatusHUD')])
  scratch.writeAt(scratch.at('bin/StatusHUD.sources'), readFileSync(`${shared}.sources`, 'utf8'))
  const own = versionOf(scratch, 'version-a')
  scratch.placeHud('cat "$1/mirror/index.html" >> "$1/page-at-start"; printf %s "$$" > "$1/hud.pid"; sleep 1')
  scratch.program(
    'python3',
    'mkdir -p "$3"; touch "$DW_HOME/renders"; until [ -e "$DW_HOME/looked" ]; do sleep 0.02; done; echo "{}" > "$3/sounds.json"',
  )
  // Act: the launch, with a look at its lock while it renders the sounds
  const launching = scratch.start(['say', '進みます'], ofVersion(own))
  await eventually(() => scratch.read('renders') !== undefined)
  const heldWhileRendering = scratch.isHeld('build.lock')
  scratch.write('looked', '')
  // Act: the other version's dw while the HUD starts
  await eventually(() => scratch.read('page-at-start') !== undefined)
  const late = await scratch.start(['say', '進みます'], ofVersion(other)).done
  const launched = await launching.done
  const second = await scratch.start(['say', '進みます'], ofVersion(own)).done
  // Assert
  expect([launched.status, late.status, second.status]).toEqual([0, 0, 0])
  expect(heldWhileRendering).toBe(true)
  expect(scratch.read('page-at-start')).toBe('the page of version-a\n')
  expect(scratch.read('mirror/index.html')).toBe('the page of version-a\n')
  expect([scratch.hudStarts().length, scratch.read('shared-started')]).toEqual([1, undefined])
})

/**
 * dw go of an older version and then of a newer one, whose build a session start has begun: during that build, or after it.
 *
 * Gives the first status, whether the build was done by then, the second status, whose HUDs started, and the compilers.
 */
async function besideABuild(comes: 'during' | 'after'): Promise<unknown[]> {
  // Arrange: the older version's program is there, and a session of the newer one starts
  const scratch = makeScratch()
  readyToStart(scratch)
  const older = versionOf(scratch, 'older')
  const program = scratch.placeHud('echo older >> "$1/started"')
  const newer = versionOf(scratch, 'newer')
  scratch.write('next-hud', readFileSync(program, 'utf8').replace('echo older', 'echo newer'))
  scratch.program(
    'swiftc',
    `cd "$DW_HOME"; until [ -e may-end ]; do sleep 0.02; done; cp next-hud "\${!#}"; chmod +x "\${!#}"`,
  )
  const isBuilt = (): boolean => existsSync(`${hudProgram(scratch.call().dw)!.file}.sources`)
  await scratch.start(['build', '--background'], ofVersion(newer)).done
  await eventually(() => scratch.calls('swiftc').length === 1)
  // Act
  const first = await scratch.start(['go', 'by-the-older'], ofVersion(older)).done
  const waited = isBuilt()
  if (comes === 'after') {
    scratch.write('may-end', '')
    await eventually(isBuilt)
  }
  const second = scratch.start(['go', 'by-the-newer'], ofVersion(newer))
  if (comes === 'during') {
    await eventually(() => second.output().includes('not built yet'))
    scratch.write('may-end', '')
  }
  const { status } = await second.done
  return [first.status, waited, status, scratch.read('started'), scratch.calls('swiftc').length]
}

// Value: protects=issues 209 and 223: a session of a newer version starts with no HUD on screen, and its build of about 30 s
//   goes on while walkthroughs start: the older version starts at once on its own program, the newer one takes what that
//   build made, and the compiler runs once
//   fails_when=the build holds the lock of a launch, replaces the older version's program, or is thrown away
//   seam=a swiftc that ends when the test says so; no_claim=how long the real build takes
test("a walkthrough that starts beside a session start's build waits for no other version's, keeps its program and uses its own version's, which is built once", async () => {
  // Act
  const [during, after] = await Promise.all([besideABuild('during'), besideABuild('after')])
  // Assert
  expect(during).toEqual([0, false, 0, 'older\nnewer\n', 1])
  expect(after).toEqual([0, false, 0, 'older\nnewer\n', 1])
})

// Value: protects=issue 210: a pipe at hud.sources holds no dw: it is read as a plain file alone, and a launch's line is
//   renamed into place
//   fails_when=dw opens the pipe and waits for its other end: the test then ends at its time limit
test("a pipe at hud.sources holds neither the look at the Mirror's page nor the launch's line, which takes its place", async () => {
  // Arrange: a HUD runs with another page than this version's
  const looking = makeScratch()
  looking.own()
  looking.hud()
  looking.write('mirror/index.html', 'the page of the HUD that runs\n')
  const launching = withoutHud()
  for (const scratch of [looking, launching]) spawnSync('/usr/bin/mkfifo', [scratch.at('hud.sources')])
  // Act
  await Promise.all([looking, launching].map((scratch) => succeeds(scratch, 'say', '進みます')))
  // Assert
  expect(looking.read('mirror/index.html')).toBe('the page of the HUD that runs\n')
  expect(statSync(looking.at('hud.sources')).isFIFO()).toBe(true)
  const { digest } = hudProgram(launching.call().dw)!
  expect(launching.read('hud.sources')).toBe(`${launching.read('hud.pid')} ${digest}\n`)
})

const DIES = 'printf %s "$$" > "$1/hud.pid"; exit 1'

// Value: protects=issue 14: a HUD that cannot start does not hold dw start up for the 10 s of a heartbeat
//   fails_when=the wait stops asking whether the new HUD's process is still there; no_claim=why a real HUD ends
test("dw start's HUD launch gives up at once on a HUD that ended at launch, without waiting for its heartbeat", async () => {
  // Arrange
  const scratch = withoutHud(DIES)
  const began = Date.now()
  // Act
  const { status, output } = await scratch.dw('say', '進みます')
  // Assert
  expect([status, output]).toEqual([0, ''])
  expect(Date.now() - began).toBeLessThan(5000)
})

/** launchHud with a clock that goes on by each pause alone, so that 10 s take no time. */
async function launchOnAFastClock(scratch: Scratch): Promise<{ launch: Launch; pauses: number[] }> {
  let now = Date.now()
  const pauses: number[] = []
  const { dw } = scratch.call({
    now: () => now,
    sleep: async (ms) => {
      pauses.push(ms)
      now += ms
      await new Promise((go) => setTimeout(go, 5))
    },
  })
  return { launch: await launchHud(dw, 'own'), pauses }
}

// Value: protects=issue 22: a HUD that lives for 10 s without a heartbeat did not start, and dw start says so
//   fails_when=the launch goes by the process alone, or dw start reports a HUD that runs
//   seam=the function on a fast clock for the 200 looks; dw start waits its 10 s
test('launch_hud returns 1 after 200 × 0.05 s (10 s) without a heartbeat, and cmd_start reports NOT started', async () => {
  // Arrange
  const hangs =
    'printf %s "$$" > "$1/hud.pid"; while [ ! -e "$1/quit" ] && [ -d "$1" ]; do sleep 0.05; done; exit'
  const [launched, starting] = [withoutHud(hangs), withoutHud(hangs)]
  // Act
  const [{ launch, pauses }, { output }] = await Promise.all([
    launchOnAFastClock(launched),
    starting.dw('start', '--name', 'hanging'),
  ])
  // Assert
  expect([launch.kind, pauses.filter((ms) => ms === 50).length]).toEqual(['silent', 200])
  expect(output).toMatch(/^hud: +NOT started .*no heartbeat within 10 s/m)
})

// Value: protects=issue 80: a dw go that failed leaves no HUD that could open after dw end
//   fails_when=the HUD outlives the time limit, or dw ends another process that hud.pid names
//   seam=the function on a fast clock, with a HUD that does not hear TERM and stands still before its first write
//   no_claim=what holds AppKit up at launch
test.each(['missing', 'unrelated'])('dw go ends only its stalled HUD when hud.pid is %s', async (pidFile) => {
  // Arrange
  const scratch = withoutHud(`trap '' TERM
echo "$$" > "$1/starting"
[ ! -e "$1/other" ] || cp "$1/other" "$1/hud.pid"
sleep 30`)
  const other = processBeside('/bin/sleep', '60')
  if (pidFile === 'unrelated') scratch.write('other', String(other))
  // Act
  const { launch } = await launchOnAFastClock(scratch)
  // Assert
  expect(launch.kind).toBe('silent')
  await eventually(() => !isAlive(scratch.read('starting')!))
  expect(isAlive(other)).toBe(true)
  expect(scratch.read('hud.pid')).toBe(pidFile === 'unrelated' ? String(other) : undefined)
})

/** agent-desktop whose session start runs DOING. */
const sessionStart = (scratch: Scratch, doing: string): void =>
  scratch.program(
    'agent-desktop',
    `case "$1 $2" in "session start") ${doing}; echo '{"data":{"session_id":"s-1"}}' ;; *) echo '{"ok":true,"data":[]}' ;; esac`,
  )

// Value: protects=dw end can end a walkthrough that dw start began: the process that agent-desktop leaves for its session
//   does not hold the lock that dw start holds meanwhile
//   fails_when=that process inherits the lock, and every later dw end answers "is being changed by another dw" (2026-12-10)
//   no_claim=what else agent-desktop's process inherits
test("dw start starts the agent-desktop session without the bridge lock's descriptor, so dw end can take the lock later", async () => {
  // Arrange: a process that outlives dw start, with everything it inherited
  const scratch = makeScratch()
  readyToStart(scratch)
  sessionStart(scratch, 'sleep 30 > /dev/null 2>&1 & echo $! > "$DW_HOME/stays"')
  onTestFinished(() => void spawnSync('/bin/kill', [scratch.read('stays')!.trim()]))
  // Act
  const { output } = await succeeds(scratch, 'start', '--name', 'lock-check')
  // Assert
  expect(output).toMatch(/^session: {2}s-1$/m)
  expect(isAlive(scratch.read('stays')!.trim())).toBe(true)
  expect(scratch.isHeld('bridge/bridge.lock')).toBe(false)
})

// Value: protects=issue 172: dw start holds the Explainer's lock while it replaces the panel, and lets it go before it starts
//   anything
//   fails_when=the session's process, the HUD and the checks hold it, and every dw explain says that another dw changes it
//   seam=agent-desktop tries the lock without waiting
test("dw start lets the explainer's lock go before it starts the agent-desktop session, so no process it starts holds it", async () => {
  // Arrange
  const scratch = makeScratch()
  readyToStart(scratch)
  const look =
    'perl -MFcntl=:flock -e \'open(my $f, ">>", $ARGV[0]) or exit 1; print flock($f, LOCK_EX | LOCK_NB) ? "free" : "held"\''
  sessionStart(scratch, `${look} "$DW_HOME/explain/.dw-lock" > "$DW_HOME/lock"`)
  // Act
  const { output } = await succeeds(scratch, 'start', '--name', 'lock-check')
  // Assert
  expect(output).toMatch(/^session: {2}s-1$/m)
  expect(scratch.read('lock')).toBe('free')
})

// Value: protects=the first dw debug wait of a new walkthrough can answer with a Pause of the one before, and dw start says why
//   no_claim=that dw start ends the sessions: it does not, as a walkthrough may be resumed
test('dw start names the Debug sessions an earlier walkthrough left attached', async () => {
  // Arrange
  const scratch = makeScratch()
  readyToStart(scratch)
  scratch.write('debug/sessions.json', '{"fe":{}}')
  // Act
  const { output } = await succeeds(scratch, 'start', '--name', 'lock-check')
  // Assert
  expect(output.split('\n')).toContain(
    'debug:    fe still attached from an earlier walkthrough: dw debug end ends them',
  )
})
