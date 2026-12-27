import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { libraryText, standInLibraries } from '../testing/libraries.ts'
import { said } from '../testing/panel.ts'
import { eventually, makeScratch, type Outcome, type Running, type Scratch } from '../testing/scratch.ts'
import { readyToStart } from '../testing/walkthrough.ts'
import { hudProgram, hudProgramThere } from './program.ts'

const NOT_BUILT = "dw: this version's HUD is not built yet: building it first (about 30 s)\n"

/** Where the HUD of the plugin that DW_SKILL_DIR names belongs. */
const placeOf = (scratch: Scratch): string => hudProgram(scratch.call().dw)!.file
const textAt = (...parts: string[]): string => readFileSync(path.join(...parts), 'utf8')
const compiles = (scratch: Scratch): number => scratch.calls('swiftc').length

/**
 * Has swiftc run BEFORE, in the state folder, and then leave the program TEXT: it is started nowhere in most tests. With
 * no TEXT it leaves the stand-in for the HUD that `readyToStart` put in its place, which goes from there.
 */
function compiler(scratch: Scratch, { before = '', text }: { before?: string; text?: string } = {}): void {
  if (text === undefined) {
    scratch.write('next-program', textAt(placeOf(scratch)))
    rmSync(path.dirname(placeOf(scratch)), { recursive: true })
  } else scratch.write('next-program', text)
  scratch.program(
    'swiftc',
    `cd "$DW_HOME"
${before}
cp next-program "\${!#}"; chmod +x "\${!#}"`,
  )
}

/** A plugin folder of another version, with one source of the HUD. */
const versionOf = (scratch: Scratch, name: string, source = `// ${name}\n`): string =>
  scratch.pluginWith({ 'hud/HUD.swift': source }, name)

/** Runs dw build of the version in FOLDER. */
const buildIn = (scratch: Scratch, folder: string, env: Record<string, string> = {}): Promise<Outcome> =>
  scratch.start(['build'], { env: { DW_SKILL_DIR: folder, ...env } }).done

const daysAgo = (days: number): Date => new Date(Date.now() - days * 24 * 60 * 60 * 1000)

// Value: protects=issue 80: the build of a session start, dw build and a launch share one complete build, whichever began
//   first; fails_when=two compilers run, a build that failed removes the last program, or an incomplete one is started
//   seam=a slow swiftc that leaves half a program first; no_claim=what the real compiler says
test("dw build and a session start's build share a build with a launch and keep the last complete HUD on a compiler error", async () => {
  // Arrange
  const race = async (first: string[], second: string[]): Promise<unknown[]> => {
    const scratch = makeScratch()
    readyToStart(scratch)
    scratch.own()
    compiler(scratch, {
      before: `echo unfinished > "\${!#}"
until [ -e may-end ]; do sleep 0.02; done
if [ -e broken ]; then echo 'error: bad source' >&2; exit 1; fi`,
    })
    const complete = scratch.read('next-program')
    // Act: the second begins during the build of the first
    const one = scratch.start(first)
    await eventually(() => compiles(scratch) === 1)
    const other = scratch.start(second)
    await eventually(() => other.output().includes(NOT_BUILT))
    scratch.write('may-end', '')
    const statuses = [(await one.done).status, (await other.done).status]
    const shared = [compiles(scratch), textAt(placeOf(scratch)) === complete]
    // Act: the sources changed, and they have an error
    scratch.write('broken', '')
    scratch.writeAt(`${placeOf(scratch)}.sources`, 'another checkout\n')
    const { status, output } = await scratch.dw('build')
    const isSaid = /error: bad source[^]*Fix:/.test(output)
    return [...statuses, ...shared, status, isSaid, textAt(placeOf(scratch)) === complete]
  }
  const launch = ['say', '進みます']
  // Act
  const races = await Promise.all([
    race(['build'], launch),
    race(['build', '--ahead'], launch),
    race(launch, ['build', '--ahead']),
  ])
  // Assert
  for (const one of races) expect(one).toEqual([0, 0, 1, true, 3, true, true])
})

// Value: protects=issues 223 and 260: another version keeps its program, and the build behind a session start leaves the
//   libraries of a walkthrough that began meanwhile alone: its next dw code would else build for 30 s
//   fails_when=two versions share a place, the HUD is looked for only before the build or before the download, or no build
//   works while a HUD runs
//   seam=a HUD that comes up while swiftc or curl runs; no_claim=a HUD that starts between the last look and the rename
test("no build replaces another version's program, and the one behind a session start replaces no library once a HUD runs", async () => {
  // Arrange
  const build = async (args: string[], hudComesDuring?: 'swiftc' | 'curl'): Promise<string> => {
    const scratch = makeScratch()
    standInLibraries(scratch)
    scratch.write('bin/0123456789ab/StatusHUD', 'older')
    scratch.write('explain/vendor/marked.js', 'older')
    const comes = (program: string): string =>
      program === hudComesDuring ? `echo ${process.pid} > "$DW_HOME/hud.pid"` : ':'
    compiler(scratch, { before: comes('swiftc'), text: 'newer' })
    scratch.program('curl', `${comes('curl')}; printf '%s\\n' '${libraryText('marked.js').trimEnd()}' > "$6"`)
    // Act
    await scratch.dw(...args)
    await eventually(() => existsSync(placeOf(scratch)))
    // The build in the background ends with its libraries
    await eventually(() => !scratch.isHeld('explain/.vendor-lock') && !scratch.isHeld('build.lock'))
    if (hudComesDuring === undefined || args.length === 1)
      await eventually(() => scratch.read('explain/vendor/marked.js') !== 'older')
    else await eventually(() => scratch.calls('curl').length === 1)
    await new Promise((resolve) => setTimeout(resolve, 100))
    const library = scratch.read('explain/vendor/marked.js') === 'older' ? 'older' : 'newer'
    return `${scratch.read('bin/0123456789ab/StatusHUD')} ${textAt(placeOf(scratch))} ${library}`
  }
  const behind = ['build', '--background']
  // Act
  const programs = await Promise.all([
    build(behind, 'swiftc'),
    build(behind, 'curl'),
    build(behind),
    build(['build'], 'swiftc'),
  ])
  // Assert
  expect(programs).toEqual([
    'older newer older',
    'older newer older',
    'older newer newer',
    'older newer newer',
  ])
})

// Value: protects=issue 223: a session start that only lacks a library compiles nothing
//   fails_when=the build of a session start no longer looks for the program first: 30 s of compiling beside the user's work
test("a session start that finds a library missing and this version's program built downloads the library and compiles nothing", async () => {
  // Arrange
  const scratch = makeScratch()
  standInLibraries(scratch)
  readyToStart(scratch)
  rmSync(scratch.at('explain/vendor/marked.js'))
  // Act
  const { status, output } = await scratch.dw('build', '--background')
  await eventually(() => scratch.read('explain/vendor/marked.js') !== undefined)
  // Assert
  expect([status, output]).toEqual([0, ''])
  expect(scratch.read('explain/vendor/marked.js')).toBe(libraryText('marked.js'))
  expect([compiles(scratch), scratch.calls('curl').length]).toEqual([0, 1])
})

// Value: protects=issue 80: the user reads why nothing happens for 30 s
//   fails_when=the line comes after the compiler or after the wait for another dw's build, goes to standard output, or is
//   said of a program that is there; no_claim=how long the real build takes
test('a HUD that is not built for this version is built after one line on standard error that says so, also while another dw holds the build, and a current one is not announced', async () => {
  // Arrange
  const scratch = makeScratch()
  standInLibraries(scratch)
  compiler(scratch, { before: 'until [ -e may-end ]; do sleep 0.02; done', text: 'built' })
  const locked = makeScratch()
  standInLibraries(locked)
  locked.hold(path.relative(locked.state, path.join(path.dirname(placeOf(locked)), 'build.lock')))
  /** What a build has said while its compiler still runs. */
  const announced = async (building: Running, calls: number): Promise<string> => {
    await eventually(() => compiles(scratch) === calls && building.output() !== '')
    const before = building.output()
    scratch.write('may-end', '')
    await building.done
    rmSync(scratch.at('may-end'))
    return before
  }
  // Act: no program yet, then one of other sources, then a current one
  const first = scratch.start(['build'])
  const beforeFirst = await announced(first, 1)
  scratch.writeAt(`${placeOf(scratch)}.sources`, 'another checkout\n')
  const second = scratch.start(['build'])
  const beforeSecond = await announced(second, 2)
  const current = await scratch.dw('build')
  // Act: another dw holds the build
  const refused = await locked.start(['build'], { env: { DW_LOCK_WAIT: '0' } }).done
  // Assert
  expect([beforeFirst, beforeSecond]).toEqual([NOT_BUILT, NOT_BUILT])
  for (const one of [first, second])
    expect(await one.done).toMatchObject({ status: 0, stdout: '', stderr: NOT_BUILT })
  expect(current).toMatchObject({ status: 0, output: '' })
  expect(refused).toMatchObject({
    status: 3,
    stdout: '',
    stderr: `${NOT_BUILT}dw: ${path.dirname(placeOf(locked))} is being changed by another dw: nothing changed; run the command again\n`,
  })
})

// Value: protects=issues 178 and 260: versions with other sources have a program each, whatever the files' times say, and the
//   same sources have one, wherever they lie
//   fails_when=dw goes by times (34 checks of a new dw passed against the old HUD on 2026-12-19), by the locale's order of
//   names, or by the folder's path; or two versions build over each other's program
//   seam=a swiftc that writes the folder it built from; no_claim=what the real compiler builds
test('checkouts whose hud/*.swift differ have a HUD each, built once however they take turns, and the same sources share one in any locale or folder', async () => {
  // Arrange: B's files are older than A's program, and those of B's copy are newer than anything
  const scratch = makeScratch()
  scratch.program('swiftc', `printf 'built from %s' "$DW_SKILL_DIR" > "\${!#}"; chmod +x "\${!#}"`)
  const sources = {
    'hud/HUD.swift': '// a HUD\n',
    'hud/main.swift': '// main\n',
    'hud/Note.swift': '// a Note\n',
  }
  const a = scratch.pluginWith(sources, 'checkout-a')
  const b = scratch.pluginWith({ ...sources, 'hud/HUD.swift': '// another HUD\n' }, 'checkout-b')
  const copy = scratch.pluginWith({ 'hud/HUD.swift': '' }, 'checkout-b-copy')
  cpSync(path.join(b, 'hud'), path.join(copy, 'hud'), { recursive: true })
  const date = (folder: string, year: number): void => {
    for (const name of readdirSync(path.join(folder, 'hud'))) {
      const then = new Date(`${year}-01-01T00:00:00Z`)
      utimesSync(path.join(folder, 'hud', name), then, then)
    }
  }
  date(a, 2001)
  date(b, 2001)
  date(copy, 2037)
  // Act
  const statuses: number[] = []
  for (const [folder, locale] of [
    [a, 'C'],
    [b, 'C'],
    [a, 'C'],
    [b, 'C'],
    [b, 'en_US.UTF-8'],
    [copy, 'C'],
  ] as const)
    statuses.push((await buildIn(scratch, folder, { LC_ALL: locale })).status)
  // Assert
  expect(statuses).toEqual([0, 0, 0, 0, 0, 0])
  expect(compiles(scratch)).toBe(2)
  const programs = [a, b, copy].map((folder) => {
    scratch.env['DW_SKILL_DIR'] = folder
    return textAt(placeOf(scratch))
  })
  expect(programs).toEqual([`built from ${a}`, `built from ${b}`, `built from ${b}`])
})

// Value: protects=issue 178: the digest beside a program is the program's own
//   fails_when=a digest counts for whatever program is beside it, or one taken before the build is written for a program that a
//   changed source went into; seam=a swiftc that edits a source; no_claim=which version of a file the real compiler reads
test('dw builds again over a program newer than its digest, and keeps no digest for a build whose source changed while it ran', async () => {
  // Arrange: a dw from before the digests has built over the program
  const scratch = makeScratch()
  const plugin = versionOf(scratch, 'edited')
  compiler(scratch, { text: 'built' })
  await scratch.dw('build')
  const program = placeOf(scratch)
  scratch.writeAt(program, 'from an older dw')
  chmodSync(program, 0o755)
  utimesSync(program, new Date('2037-01-01'), new Date('2037-01-01'))
  // Act
  await scratch.dw('build')
  const [again, text] = [compiles(scratch), textAt(program)]
  // Act: a source changes while swiftc runs
  rmSync(`${program}.sources`)
  compiler(scratch, { before: `echo '// edited' >> '${plugin}/hud/HUD.swift'`, text: 'built' })
  const { status } = await scratch.dw('build')
  // Assert
  expect([again, text]).toEqual([2, 'built'])
  expect([status, compiles(scratch), textAt(program), existsSync(`${program}.sources`)]).toEqual([
    0,
    3,
    'built',
    false,
  ])
})

// Value: protects=issue 260: a launch starts the program it built, and another version's dw build cannot take its folder away
//   under the compiler
//   fails_when=the place is looked up again after the build, by sources that changed meanwhile, or the folder of a build that
//   failed long ago still counts as unused; no_claim=which version of a file the real compiler reads
test("a command that needs the HUD's program gets the one it built, also when a source changed during the build, and no other version's cleaning takes its folder", async () => {
  // Arrange: a build failed in this folder 20 days ago, and another dw is cleaning
  const scratch = makeScratch()
  readyToStart(scratch)
  scratch.own()
  const plugin = versionOf(scratch, 'edited')
  scratch.placeHud()
  const folder = path.dirname(placeOf(scratch))
  compiler(scratch, {
    before: `find '${folder}' -maxdepth 0 -mtime +14 > seen-old; echo '// edited' >> '${plugin}/hud/HUD.swift'`,
  })
  scratch.writeAt(path.join(folder, 'build.log'), '')
  utimesSync(folder, daysAgo(20), daysAgo(20))
  const release = scratch.hold('bin/.tidy-lock')
  // Act
  const saying = scratch.start(['say', '進みます'])
  await eventually(() => saying.output().includes(NOT_BUILT))
  await new Promise((resolve) => setTimeout(resolve, 200))
  const waits = [compiles(scratch), statSync(folder).mtimeMs < daysAgo(14).getTime()]
  release()
  const { status } = await saying.done
  // Assert
  expect(waits).toEqual([0, true])
  expect([status, scratch.read('seen-old'), scratch.hudStarts()]).toEqual([0, '', [scratch.state]])
})

// Value: protects=issue 178: a build that every later command would do again says why
//   fails_when=it ends with 0 and no digest; seam=a folder in the digest's place; no_claim=why a real file cannot be written
test('a HUD build whose digest cannot be written ends with 3 and names the file', async () => {
  // Arrange
  const scratch = makeScratch()
  compiler(scratch, { text: 'built' })
  const program = placeOf(scratch)
  mkdirSync(`${program}.sources`, { recursive: true })
  // Act
  const { status, output } = await scratch.dw('build')
  // Assert
  expect([status, textAt(program)]).toEqual([3, 'built'])
  expect(output).toContain(`dw: the HUD was built, but ${program}.sources could not be written`)
})

// Value: protects=issue 178: no program gets the digest of other sources than it was built from
//   fails_when=an empty digest, or one of the files that could be read, goes on to the build
//   no_claim=md5: the TypeScript dw starts no program for the digest
test('a HUD build whose digest cannot be taken, with no hud/ folder, no md5 or a source it cannot read, ends with 3, names the folder and runs no compiler', async () => {
  // Arrange
  const scratch = makeScratch()
  const without = versionOf(scratch, 'without-hud')
  rmSync(path.join(without, 'hud'), { recursive: true })
  const unreadable = versionOf(scratch, 'unreadable')
  chmodSync(path.join(unreadable, 'hud/HUD.swift'), 0o000)
  // Act
  const outcomes = [await buildIn(scratch, without), await buildIn(scratch, unreadable)]
  // Assert
  expect(outcomes.map(({ status }) => status)).toEqual([3, 3])
  outcomes.forEach(({ stderr }, at) =>
    expect(stderr).toBe(
      `dw: the digest of ${[without, unreadable][at]}/hud/*.swift could not be taken (md5)\nFix: check that the folder can be read, then run dw build again.\n`,
    ),
  )
  expect([compiles(scratch), readdirSync(scratch.at('bin'))]).toEqual([0, []])
})

// Value: protects=issue 178: a program whose sources went while it was built is no program of these sources
//   fails_when=that counts as a source that changed: dw build ends with 0 and says nothing
//   seam=a swiftc that moves hud/ away; no_claim=why a real folder goes
test('a HUD build whose digest cannot be taken after the compiler ends with 3, says the HUD was built, names the folder and leaves the program without a digest', async () => {
  // Arrange
  const scratch = makeScratch()
  const plugin = versionOf(scratch, 'gone')
  const program = placeOf(scratch)
  compiler(scratch, { before: `mv '${plugin}/hud' '${plugin}/hud-gone'`, text: 'built' })
  // Act
  const { status, stderr } = await scratch.dw('build')
  // Assert
  expect([status, stderr]).toEqual([
    3,
    `${NOT_BUILT}dw: the HUD was built, but the digest of ${plugin}/hud/*.swift could not be taken again (md5)\nFix: check that the folder can be read, then run dw build again.\n`,
  ])
  expect([textAt(program), existsSync(`${program}.sources`)]).toEqual(['built', false])
})

/** The macOS each call of swiftc built for. */
const targets = (scratch: Scratch): (string | undefined)[] =>
  scratch.calls('swiftc').map((args) => args[args.indexOf('-target') + 1])

// Value: protects=issue 178: a dw that builds for another macOS does not run the program of the one before it
//   fails_when=the digest covers hud/*.swift alone; seam=a later version of dw, whose flags name macOS 27
//   no_claim=what the real compiler builds for it
test("dw builds the HUD again when swiftc's flags change, though no file of hud/*.swift changed, and once for them", async () => {
  // Arrange
  const scratch = makeScratch()
  compiler(scratch, { text: 'built' })
  const bundle = 'packages/dw/dist/dw.mjs'
  await scratch.dw('build')
  scratch.plugin = scratch.pluginWith({
    [bundle]: textAt(scratch.plugin, bundle).replaceAll('arm64-apple-macos26.0', 'arm64-apple-macos27.0'),
  })
  // Act
  const again = [await scratch.dw('build'), await scratch.dw('build')]
  // Assert
  expect(again.map(({ status }) => status)).toEqual([0, 0])
  expect(targets(scratch)).toEqual(['arm64-apple-macos26.0', 'arm64-apple-macos27.0'])
})

// Value: protects=issue 323: the HUD carries hud/Info.plist, whose text macOS shows when it asks for the microphone, and a
//   changed one builds it again; fails_when=swiftc is not told of the file, or the old program with the old text stays
//   seam=a stand-in for swiftc; no_claim=that the linker puts it in (StatusHUD --microphone was run by hand), and what macOS shows
test('dw builds the HUD with its Info.plist inside, and again when that file changes', async () => {
  // Arrange
  const scratch = makeScratch()
  compiler(scratch, { text: 'built' })
  const version = (text: string): string =>
    scratch.pluginWith({ 'hud/HUD.swift': '// the same\n', 'hud/Info.plist': text }, `plist-${text}`)
  const [first, second] = [version('one'), version('two')]
  // Act
  const built = [await buildIn(scratch, first), await buildIn(scratch, first), await buildIn(scratch, second)]
  // Assert
  expect(built.map(({ status }) => status)).toEqual([0, 0, 0])
  const linked = scratch.calls('swiftc').map((args) => {
    const from = args.indexOf('-sectcreate') - 1
    return args.slice(from, from + 8).join(' ')
  })
  expect(linked).toEqual([
    `-Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker ${path.join(first, 'hud/Info.plist')}`,
    `-Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker ${path.join(second, 'hud/Info.plist')}`,
  ])
})

// Value: protects=issue 210: the build puts its program over no folder and into none: a launch would start the folder
//   fails_when=it ends with 0; no_claim=who made the folder
test("a folder at the HUD's path takes no program: the build names it and ends with 3", async () => {
  // Arrange
  const scratch = makeScratch()
  compiler(scratch, { text: 'built' })
  const program = placeOf(scratch)
  mkdirSync(program, { recursive: true })
  // Act
  const { status, stderr } = await scratch.dw('build')
  // Assert
  expect([status, stderr]).toEqual([
    3,
    `${NOT_BUILT}dw: ${program} is not a plain file\nFix: remove it, then run dw build again.\n`,
  ])
  expect(readdirSync(program)).toEqual([])
})

// Value: protects=issue 260: the programs of old versions go after 14 days (2.3 MB each), and none that a session still uses
//   fails_when=they stay for good, the HUD on screen loses its program, a folder that is not dw's goes, or one goes that a
//   launch has just found; no_claim=how long a version is really used
test("dw build takes away the HUDs that no launch used for 14 days, and never this version's, the running one's or any while a HUD is launched", async () => {
  // Arrange
  const tidied = async (isLaunching: boolean): Promise<[number, string[]]> => {
    const scratch = makeScratch()
    const own = path.dirname(scratch.placeHud())
    scratch.hud()
    scratch.write('hud.sources', `${process.pid} ${'b'.repeat(32)}\n`)
    const ages = {
      aaaaaaaaaa13: 13,
      aaaaaaaaaa15: 15,
      bbbbbbbbbbbb: 40,
      'not-a-program': 40,
      [path.basename(own)]: 40,
    }
    for (const [name, days] of Object.entries(ages)) {
      mkdirSync(scratch.at('bin', name), { recursive: true })
      utimesSync(scratch.at('bin', name), daysAgo(days), daysAgo(days))
    }
    if (isLaunching) scratch.hold('build.lock')
    // Act
    const { status } = await scratch.dw('build')
    const left = readdirSync(scratch.at('bin')).filter((name) => !name.startsWith('.'))
    return [status, left.map((name) => (name === path.basename(own) ? 'own' : name)).toSorted()]
  }
  const [usual, launching] = [await tidied(false), await tidied(true)]
  // Assert
  expect(usual).toEqual([0, ['aaaaaaaaaa13', 'bbbbbbbbbbbb', 'not-a-program', 'own']])
  expect(launching).toEqual([0, ['aaaaaaaaaa13', 'aaaaaaaaaa15', 'bbbbbbbbbbbb', 'not-a-program', 'own']])
})

// Value: protects=issue 260: dw act, a window brought forward and the release of modifiers find a program in the middle of a
//   walkthrough after /reload-plugins brought a dw whose own HUD is not built
//   fails_when=they find none until dw go, or take one that nobody runs
//   seam=the function; a HUD that runs from another version's place, in its app too, and from the one that all versions
//   shared before
test("a command that builds nothing runs this version's HUD program when it is built, else the one of the HUD on screen", async () => {
  // Arrange
  type Row = 'own' | 'running' | 'running in its app' | 'before 260' | 'gone'
  const found = async (row: Row): Promise<string | undefined> => {
    const scratch = makeScratch()
    const own = scratch.placeHud()
    const other = scratch.at('bin', row === 'before 260' ? '' : 'aaaaaaaaaaaa', 'StatusHUD')
    mkdirSync(path.dirname(other), { recursive: true })
    copyFileSync(own, other)
    if (row !== 'own') rmSync(path.dirname(own), { recursive: true })
    const started = row === 'running in its app' ? `${other}.app/Contents/MacOS/StatusHUD` : other
    mkdirSync(path.dirname(started), { recursive: true })
    if (started !== other) copyFileSync(other, started)
    const { pid } = spawnSync('/bin/bash', ['-c', `'${started}' "$0" > /dev/null 2>&1 &`, scratch.state])
    expect(pid).toBeGreaterThan(0)
    const hud = await eventually(() => scratch.read('hud.pid'))
    onTestFinished(() => void spawnSync('/bin/kill', ['-KILL', hud]))
    if (row === 'gone') {
      scratch.write('quit', '')
      await eventually(() => spawnSync('/bin/kill', ['-0', hud]).status !== 0)
      scratch.write('hud.pid', hud)
    }
    // Act
    const program = await hudProgramThere(scratch.call().dw)
    return program?.replace(own, 'own').replace(`${scratch.at('bin')}/`, '')
  }
  // Act
  const rows: Row[] = ['own', 'running', 'running in its app', 'before 260', 'gone']
  const programs = await Promise.all(rows.map(found))
  // Assert: the program beside the app, which every windowless mode runs
  expect(programs).toEqual([
    'own',
    'aaaaaaaaaaaa/StatusHUD',
    'aaaaaaaaaaaa/StatusHUD',
    'StatusHUD',
    undefined,
  ])
})

/** A walkthrough of another session runs, the Record `saved` is there, and this version's program is of other sources. */
function withStaleHud(): Scratch {
  const scratch = makeScratch()
  readyToStart(scratch)
  scratch.writeAt(`${placeOf(scratch)}.sources`, 'another checkout\n')
  scratch.program('swiftc', "echo 'error: bad source' >&2; exit 1")
  scratch.write('bridge/owner', 'previous')
  scratch.writeAt(path.join(scratch.records, 'saved/journal.md'), 'saved\n')
  return scratch
}

/** What a start that did not come about left alone: the HUD, the Records, the lock. */
const leftAlone = (scratch: Scratch): unknown[] => [
  scratch.hudStarts(),
  scratch.read('record_dir'),
  readdirSync(scratch.records),
  textAt(scratch.records, 'saved/journal.md'),
  scratch.isHeld('bridge/bridge.lock'),
]
const NOTHING_DONE = [[], undefined, ['saved'], 'saved\n', false]

// Value: protects=issue 80: a build that fails starts and resumes no Record, and leaves the walkthrough that runs alone; one
//   that fails late closes the session that was started beside it
//   fails_when=the status or the log's place is lost, or an old program is started; no_claim=what the real compiler prints
test.each([
  ['start', ['start', '--name', 'new']],
  ['resume', ['resume', 'saved']],
  ['go', ['go', 'new']],
  ['changed', ['start', '--name', 'new']],
])('%s: a HUD compiler error exits 3 without opening a Record', async (way, args) => {
  // Arrange
  const scratch = withStaleHud()
  if (way === 'changed') {
    // The sources change once the build was found to be current: the launch then has to build
    scratch.placeHud()
    scratch.program(
      'python3',
      `mkdir -p "$3" && echo "{}" > "$3/sounds.json"; echo 'another checkout' > '${placeOf(scratch)}.sources'`,
    )
  }
  // Act
  const { status, output } = await scratch.dw(...args)
  // Assert
  expect(status).toBe(3)
  expect(output).toMatch(/error: bad source[^]*build\.log[^]*Fix:/)
  expect(output).not.toContain('hud.log')
  expect(leftAlone(scratch)).toEqual(NOTHING_DONE)
  const calls = scratch.calls('agent-desktop').map((call) => call.join(' '))
  if (way === 'changed') {
    expect(calls.at(-1)).toBe('session end')
    expect(scratch.read('bridge/owner')).toBeUndefined()
  } else expect([calls, scratch.read('bridge/owner')]).toEqual([[], 'previous'])
})

// Value: protects=issue 80: dw go starts a walkthrough or nothing
//   fails_when=the session then owns a walkthrough without a HUD, a Record stands for one that never began, or every later dw
//   writes into the log that was left; no_claim=why a real HUD does not come up
test('dw go whose HUD does not come up exits 3 and leaves no owner, session, Record or timing log', async () => {
  // Arrange
  const scratch = makeScratch()
  readyToStart(scratch, { hud: 'exit 1' })
  // Act
  const { status, output } = await scratch.dw('go', 'new')
  // Assert
  expect(status).toBe(3)
  expect(said({ output })).toBe(`dw go: the HUD did not start. Fix: see ${scratch.at('hud.log')}.\n`)
  expect(scratch.calls('agent-desktop').at(-1)).toEqual(['session', 'end'])
  const files = [
    'bridge/owner',
    'bridge/watch.gen',
    'owner.pid',
    'record_dir',
    'ad_session',
    'explain/.walkthrough',
  ]
  expect(files.filter((name) => existsSync(scratch.at(name)))).toEqual([])
  expect([existsSync(scratch.at('timing')), readdirSync(scratch.records)]).toEqual([false, []])
})

// Value: protects=a start that cannot have the build's lock says so and ends nothing
//   fails_when=it takes the walkthrough that runs apart first
test('dw start exits 3 on build.lock contention and keeps the current walkthrough', async () => {
  // Arrange
  const scratch = withStaleHud()
  const folder = path.dirname(placeOf(scratch))
  scratch.hold(path.relative(scratch.state, path.join(folder, 'build.lock')))
  // Act
  const { status, output } = await scratch.start(['start', '--name', 'new'], { env: { DW_LOCK_WAIT: '0' } })
    .done
  // Assert
  expect(status).toBe(3)
  expect(output).toContain('being changed by another dw')
  expect(existsSync(path.join(folder, 'build.log'))).toBe(false)
  expect(leftAlone(scratch)).toEqual(NOTHING_DONE)
  expect([scratch.calls('agent-desktop'), scratch.read('bridge/owner')]).toEqual([[], 'previous'])
})

// Value: protects=hooks/hooks.json runs dw build at each session start: Claude Code waits for the hook's end and for its streams
//   fails_when=the build in the background holds the hook's output, or dw build waits for it
test('dw build --background returns while its build still runs, and leaves no stream of the hook open', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.program('swiftc', 'until [ -e "$DW_HOME/may-end" ]; do sleep 0.02; done; exit 1')
  // Act: done comes once both streams are closed
  const { status, output } = await scratch.dw('build', '--background')
  await eventually(() => scratch.calls('swiftc').length === 1)
  const isRunning = !/could not|full log/.test(scratch.read('build.log') ?? '')
  scratch.write('may-end', '')
  // Assert
  expect([status, output, isRunning]).toEqual([0, '', true])
  await eventually(() => scratch.read('build.log')?.includes('run dw build again.'))
})

test("a HUD whose program's folder cannot be made ends dw build with 3 and names the folder", async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.write('bin/.tidy-lock', '')
  chmodSync(scratch.at('bin'), 0o555)
  onTestFinished(() => chmodSync(scratch.at('bin'), 0o755))
  // Act
  const { status, output } = await scratch.dw('build')
  // Assert
  expect(status).toBe(3)
  expect(output).toContain(`${scratch.state}/bin`)
})
