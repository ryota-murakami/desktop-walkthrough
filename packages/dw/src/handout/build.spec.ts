import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { swiftSourcesDigest } from '../hud/sources.ts'
import { standInLibraries } from '../testing/libraries.ts'
import { twoPageRecord } from '../testing/panel.ts'
import { makeScratch, type Outcome, type Scratch } from '../testing/scratch.ts'

// How dw handout builds its renderer. What it does with the program is in the other spec files of this folder

const RENDERS = `printf '%s\\n' '{"v":1,"ok":true,"path":"","pages":2,"diagrams":0,"warnings":[]}'`

/** A Record of two pages, and a swiftc that runs BEFORE and leaves a renderer that names the version it came from. */
function exporting(before = ''): Scratch {
  const scratch = makeScratch()
  standInLibraries(scratch)
  twoPageRecord(scratch, 'demo', false)
  scratch.program(
    'swiftc',
    `${before}
printf '#!/bin/bash\\n# built from %s\\n%s\\n' "$DW_SKILL_DIR" "$(cat "$DW_HOME/renders")" > "\${!#}"; chmod +x "\${!#}"`,
  )
  scratch.write('renders', RENDERS)
  return scratch
}

/** A plugin folder of another version, with one source of the renderer that is dated YEAR. */
function versionOf(scratch: Scratch, name: string, source = `// ${name}\n`, year = 2001): string {
  const folder = scratch.pluginWith({ 'handout/main.swift': source }, name)
  const dated = new Date(`${year}-01-01T00:00:00Z`)
  utimesSync(path.join(folder, 'handout/main.swift'), dated, dated)
  return folder
}

const exportWith = (scratch: Scratch, folder: string, env: Record<string, string> = {}): Promise<Outcome> =>
  scratch.start(['handout', 'demo'], { env: { DW_SKILL_DIR: folder, ...env } }).done

const renderer = (scratch: Scratch): string => scratch.at('bin/HandoutRenderer')
const hasDigest = (scratch: Scratch): boolean => existsSync(`${renderer(scratch)}.sources`)
const builds = (scratch: Scratch): number => scratch.calls('swiftc').length
/** The last line that names the version the program came from. */
const builtFrom = (scratch: Scratch): string | undefined =>
  /# built from (.*)/.exec(readFileSync(renderer(scratch), 'utf8'))?.[1]

// Value: protects=issue 80: both programs are built for the macOS their type checks use, or NSGlassEffectView does not compile
//   fails_when=one of them builds for another macOS or for none; no_claim=what the real compiler says of the sources
test('dw builds the HUD and the Handout renderer for macOS 26, the target their type checks use', async () => {
  // Arrange
  const scratch = exporting()
  // Act
  const outcomes = [await scratch.dw('build'), await scratch.dw('handout', 'demo')]
  // Assert
  expect(outcomes.map(({ status }) => status)).toEqual([0, 0])
  const calls = scratch
    .calls('swiftc')
    .map((args) => [
      args
        .filter((arg) => /\/(?:HUD|main)\.swift$/.test(arg))
        .map((file) => path.basename(path.dirname(file)))[0],
      args[args.indexOf('-target') + 1],
    ])
  expect(calls).toEqual([
    ['hud', 'arm64-apple-macos26.0'],
    ['handout', 'arm64-apple-macos26.0'],
  ])
})

// Value: protects=issue 192: an export never runs a renderer of other sources or flags, and builds none twice
//   fails_when=dw goes by files' times, or by a digest that depends on the locale or on the folder's path
//   seam=a swiftc that names the version it built from; no_claim=what the real compiler builds
test('dw builds the Handout renderer again for a checkout whose handout/*.swift differ though every file is older, for a renderer with no digest and for other flags, each once, and the same sources once in any locale or folder', async () => {
  // Arrange: B's file is older than A's renderer, and its copy's is newer
  const scratch = exporting()
  const a = versionOf(scratch, 'renderer-a')
  const b = versionOf(scratch, 'renderer-b')
  const copy = versionOf(scratch, 'renderer-b-copy', '// renderer-b\n', 2037)
  const found: [number, string | undefined][] = []
  const look = async (folder: string, env?: Record<string, string>): Promise<void> => {
    const { status, output } = await exportWith(scratch, folder, env)
    expect([status, output]).toEqual([0, expect.any(String)])
    found.push([builds(scratch), builtFrom(scratch)])
  }
  // Act: each version, and the same sources again
  await look(a, { LC_ALL: 'C' })
  await look(b, { LC_ALL: 'C' })
  await look(b, { LC_ALL: 'en_US.UTF-8' })
  await look(copy)
  // Act: a renderer without a digest, as a dw from before issue 192 left it
  rmSync(`${renderer(scratch)}.sources`)
  await look(copy)
  await look(copy)
  // Act: a later version of dw, whose flags name macOS 27
  for (const file of ['scripts/dw', 'packages/dw/dist/dw.mjs']) {
    const place = path.join(scratch.plugin, file)
    scratch.writeAt(place, readFileSync(place, 'utf8').replaceAll('apple-macos26.0', 'apple-macos27.0'))
    chmodSync(place, 0o755)
  }
  await look(copy)
  await look(copy)
  // Assert
  expect(found).toEqual([
    [1, a],
    [2, b],
    [2, b],
    [2, b],
    [3, copy],
    [3, copy],
    [4, copy],
    [4, copy],
  ])
})

// Value: protects=issue 192: a build that is no use says why where dw handout sends the user, and leaves no wrong digest
//   fails_when=such a build ends with 0 and the export runs a renderer of other sources, or the log is empty
//   seam=a source that cannot be read, a folder in the digest's place, and a swiftc that moves or edits the sources
//   no_claim=why a real file cannot be read
test('a renderer build whose digest cannot be taken, before swiftc or after it, or written ends with 1 and says why in handout-build.log, and one whose source changed during the build is built again at the next export', async () => {
  // Arrange
  const unreadable = exporting()
  const unread = versionOf(unreadable, 'unreadable')
  chmodSync(path.join(unread, 'handout/main.swift'), 0o000)
  const notWritten = exporting()
  mkdirSync(`${renderer(notWritten)}.sources`, { recursive: true })
  const gone = exporting('mv "$DW_SKILL_DIR/handout" "$DW_SKILL_DIR/handout-gone"')
  const went = versionOf(gone, 'gone')
  const changing = exporting(`echo '// edited' >> "$DW_SKILL_DIR/handout/main.swift"`)
  const edited = versionOf(changing, 'edited')
  // Act
  const failed = await Promise.all([
    exportWith(unreadable, unread),
    notWritten.dw('handout', 'demo'),
    exportWith(gone, went),
  ])
  const changed = [await exportWith(changing, edited), await exportWith(changing, edited)]
  // Assert
  for (const outcome of failed) {
    expect(outcome.status).toBe(1)
    expect(outcome.output).toContain('HANDOUT_RENDERER the renderer could not be built or copied: see ')
  }
  const said = [unreadable, notWritten, gone].map((scratch) => scratch.read('handout-build.log'))
  expect(said[0]).toBe(`the digest of ${unread}/handout/*.swift could not be taken (md5)\n`)
  expect(said[1]).toContain('HandoutRenderer.sources')
  expect(said[2]).toBe(
    `the digest of ${went}/handout/*.swift could not be taken again after the build (md5)\n`,
  )
  expect([unreadable, notWritten, gone].map(builds)).toEqual([0, 1, 1])
  expect([hasDigest(unreadable), hasDigest(gone)]).toEqual([false, false])
  expect(changed.map(({ status }) => status)).toEqual([0, 0])
  expect([builds(changing), hasDigest(changing)]).toEqual([2, false])
})

// Value: protects=issue 210: a folder is no program, whatever digest lies beside it
//   fails_when=the export takes it for the renderer, or the build moves the new one into it; no_claim=a link or a pipe there
test("a folder at the renderer's path is no renderer: the build ends with 1, says why, and moves nothing into it", async () => {
  // Arrange: the digest beside the folder is the one of this version's sources
  const scratch = exporting()
  mkdirSync(renderer(scratch), { recursive: true })
  const flags = ['-O', '-target', 'arm64-apple-macos26.0', '-swift-version', '5']
  const digest = swiftSourcesDigest(path.join(scratch.plugin, 'handout'), flags)
  scratch.writeAt(`${renderer(scratch)}.sources`, `${digest}\n`)
  // Act
  const { status } = await scratch.dw('handout', 'demo')
  // Assert
  expect([status, readdirSync(renderer(scratch)), hasDigest(scratch)]).toEqual([1, [], false])
  expect(scratch.read('handout-build.log')).toBe(
    `${renderer(scratch)} is not a plain file: remove it, then build again\n`,
  )
})

// Value: protects=handout-build.log says why, where dw handout sends the user
//   fails_when=the log is empty for a swiftc that is not there or that says nothing, or names no reason for a copy that
//   failed; seam=paths in the file of the tools, and a renderer that can be run but not read
test('handout-build.log says why there is no renderer: no swiftc at its path, or a renderer that cannot be copied', async () => {
  // Arrange
  const without = exporting()
  const tools = without.env['DW_TOOLS']!
  without.writeAt(tools, `${readFileSync(tools, 'utf8')}SWIFTC_BIN=/no/such/swiftc\n`)
  const unreadable = exporting()
  await unreadable.dw('handout', 'demo')
  chmodSync(renderer(unreadable), 0o100)
  // Act
  const outcomes = [await without.dw('handout', 'demo'), await unreadable.dw('handout', 'demo')]
  // Assert
  for (const { status, stdout } of outcomes) {
    expect(status).toBe(1)
    expect(stdout).toContain('HANDOUT_RENDERER the renderer could not be built or copied: see ')
  }
  expect(without.read('handout-build.log')).toContain('/no/such/swiftc')
  expect(unreadable.read('handout-build.log')).toMatch(/permission denied/i)
})

test.skipIf(process.env['DW_IMPL'] === 'bash')(
  // Why not on bash: its log is empty there
  'handout-build.log names the exit status of a swiftc that ends without a word',
  async () => {
    // Arrange
    const scratch = exporting('exit 3')
    // Act
    const { status } = await scratch.dw('handout', 'demo')
    // Assert
    expect(status).toBe(1)
    expect(scratch.read('handout-build.log')).toMatch(/\/swiftc ended with status 3\n$/)
  },
)
