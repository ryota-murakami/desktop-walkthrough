import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { startProgram } from '../testing/scripts.ts'
import { copyOfScripts, runIn, tree, write, type Files } from '../testing/tree.ts'
import { atTheScreen } from './check.ts'
import { buildHudProgram, type ProgramName } from './library.ts'

const RUN = 'run-of-this-test'
/** A process that lives as long as the test, for the hud.pid of a HUD that runs. */
const LIVE = String(process.pid)
const QUIET = '{"hud.toggleKey": 0, "mirror.summonKey": 0, "stop.hotkey": 0}\n'

const folder = mkdtempSync(path.join(tmpdir(), 'checks-guards-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

/** The files of a folder with their texts. */
const filesOf = (root: string): Files =>
  Object.fromEntries(
    readdirSync(root)
      .toSorted()
      .map((name) => [name, readFileSync(path.join(root, name), 'utf8')]),
  )

/** Runs a check's program on a folder with these files: its status, its first line, and the files afterwards. */
const refusal = (name: ProgramName, files: Files, env: Record<string, string>, ...flags: string[]) => {
  const root = tree(files)
  const before = filesOf(root)
  const { status, stdout, stderr } = runIn(root, path.join(folder, name), [root, ...flags], env)
  const lines = `${stdout}${stderr}`.split('\n')
  const said = lines.find((line) => line.startsWith('  ✗ S3 ')) ?? lines[0]!
  expect(filesOf(root)).toEqual(before)
  return { status, said: said.replaceAll(root, '<folder>') }
}
const says = (text: string) => ({ status: 1, said: expect.stringContaining(text) as string })

/** The real programs of the checks, on folders that are not theirs. No HUD starts: each ends at its S3. */
describe.runIf(process.platform === 'darwin')("the checks' programs", () => {
  // One library of the HUD for the three. Part 1 of CI's job hud runs this file, as it has built the library
  beforeAll(async () => {
    process.env['HUD_LIBRARY'] ||= path.join(folder, 'library')
    let said = ''
    const names: ProgramName[] = ['acting', 'preview', 'preview-pointer']
    const say = (text: string): void => void (said += text)
    const built = await Promise.all(
      names.map((name) => buildHudProgram({ name, program: path.join(folder, name), say })),
    )
    if (!built.every(Boolean)) throw new Error(said)
  }, 400_000)

  // Value: protects=the acting check's program refuses a folder without this run's marker and a folder a live HUD uses: S3
  //   fails, exit 1, no HUD starts, and the folder is as it was
  //   fails_when=one of S3's guards is dropped or loosened, so the program could start a HUD on somebody's state folder and
  //   remove that folder after a pass
  //   why_new=scripts/hud-acting-check hands the program a new folder with its marker, so only the way past the guards ran
  //   no_claim=a first argument that is a flag and settings that arm a shortcut: there a loosened guard would start a HUD
  //   on the real state folder or take a system-wide shortcut, so those two were tried by hand only
  test("the acting check's program refuses folders without this run's marker (absent or another run's) and a live HUD folder, preserving names and contents", () => {
    // Arrange
    const env = { HUD_ACTING_CHECK_RUN: RUN }
    const settings =
      '{"ask.notify": 0, "ask.sound": 0, "explain.visible": 0, "feedback.sound": 0, "hud.toggleKey": 0, "keycast.show": 0, "mirror.summonKey": 0, "mirror.visible": 0, "note.on": 1, "side.askKey": 0, "stop.hotkey": 0}\n'
    // Act: --no-screen, so that even a loosened guard captures nothing
    const absent = refusal('acting', { 'note.txt': 'somebody else wrote this\n' }, env, '--no-screen')
    const others = { '.hud-acting-check': 'other-run\n', 'note.txt': 'keep this\n' }
    const another = refusal('acting', others, env, '--no-screen')
    const used = { '.hud-acting-check': `${RUN}\n`, 'settings.json': settings, 'hud.pid': `${LIVE}\n` }
    const live = refusal('acting', used, env, '--no-screen')
    // Assert
    expect(absent).toEqual(says('no marker of this run in <folder>, expected'))
    expect(another).toEqual(says('no marker of this run in <folder>, expected'))
    expect(live).toEqual(
      says(`a HUD is running on <folder> (process ${LIVE}), expected a folder no HUD uses`),
    )
  })

  // Value: protects=the same of the preview check's program, which has its own copy of the guards
  //   (hud-tests/preview/main.swift)
  //   fails_when=as above; no_claim=as above
  test("the preview check's program refuses a folder without this run's marker and a folder a live HUD uses, and leaves both as they were", () => {
    // Arrange
    const env = { HUD_PREVIEW_CHECK_RUN: RUN }
    // Act
    const absent = refusal('preview', { 'note.txt': 'somebody else wrote this\n' }, env)
    const used = { '.hud-preview-check': `${RUN}\n`, 'settings.json': QUIET, 'hud.pid': `${LIVE}\n` }
    const live = refusal('preview', used, env)
    // Assert
    expect(absent).toEqual(says('no marker of this run in <folder>, expected'))
    expect(live).toEqual(
      says(`a HUD is running on <folder> (process ${LIVE}), expected a folder no HUD uses`),
    )
  })

  // Value: protects=the program that drives the real pointer refuses a folder that is not its own, a scratch folder or a
  //   walkthrough with a live HUD, and settings that arm a shortcut, without a backdrop, a HUD or a move of the pointer
  //   fails_when=an S3 guard is dropped or reordered, so the check could drive the real pointer while a walkthrough's HUD is
  //   active or touch a real state folder
  //   no_claim=real CGEvent pointer movement, the backdrop and the window server's captures
  test('hud-preview-pointer-check program refuses missing marker, live scratch HUD, live walkthrough HUD and unsafe shortcuts (S3) and leaves all folders untouched', () => {
    // Arrange
    const quiet = tree()
    const walkthrough = tree({ 'hud.pid': `${LIVE}\n` })
    const env = { HUD_PREVIEW_POINTER_CHECK_RUN: RUN, HUD_PREVIEW_POINTER_LIVE_STATE: quiet }
    const marker = { '.hud-preview-pointer-check': `${RUN}\n` }
    const run = (files: Files, live = quiet) =>
      refusal('preview-pointer', files, { ...env, HUD_PREVIEW_POINTER_LIVE_STATE: live })
    // Act
    const absent = run({ 'note.txt': 'somebody else wrote this\n' })
    const scratch = run({ ...marker, 'settings.json': QUIET, 'hud.pid': `${LIVE}\n` })
    const beside = run({ ...marker, 'settings.json': QUIET }, walkthrough)
    const unsafe = run({ ...marker, 'settings.json': QUIET.replace('"stop.hotkey": 0', '"stop.hotkey": 1') })
    // Assert
    expect(absent).toEqual(says('no marker of this run in <folder>, expected'))
    expect(scratch).toEqual(
      says(`a HUD is running on <folder> (process ${LIVE}), expected a folder no HUD uses`),
    )
    expect(beside).toEqual(
      says(
        `a walkthrough HUD is running on ${walkthrough} (process ${LIVE}), expected no live HUD before driving the real pointer`,
      ),
    )
    expect(unsafe).toEqual(says('settings that register a system-wide shortcut'))
  })
})

describe.runIf(process.platform === 'darwin')('scripts/hud-preview-pointer-check', () => {
  // Value: protects=the check refuses while a walkthrough's HUD runs, before it builds or moves the pointer
  //   fails_when=the S0 refusal is dropped or comes later; seam=a copy of the scripts without the HUD's sources: a build would fail, and say so first
  //   no_claim=the pointer
  test('hud-preview-pointer-check refuses immediately (S0, exit 1) while a live walkthrough HUD runs, before building or moving the pointer', () => {
    // Arrange
    const state = tree({ 'hud.pid': `${LIVE}\n` })
    const root = copyOfScripts()
    // Act
    const { status, stdout, stderr } = runIn(root, `${root}/scripts/hud-preview-pointer-check`, [], {
      DW_HOME: state,
    })
    const [first, last] = stdout.trimEnd().split('\n')
    // Assert
    expect([status, stderr]).toEqual([1, ''])
    expect(first).toBe(
      `  ✗ S0 live-hud: a walkthrough HUD is running on ${state} (process ${LIVE}), expected no live HUD before driving the real pointer`,
    )
    expect(last).toMatch(/^hud-preview-pointer-check: 1 of 1 failed in [0-9]+\.0 s$/)
  })

  // Value: protects=a hud.pid that holds no pid is no live HUD, and a build that fails ends on S2 (away from the screen the
  //   check says N2 before it builds)
  //   fails_when=the check refuses for a file that an ended HUD left half written, or a broken build passes
  //   no_claim=a build that works
  test('hud-preview-pointer-check ignores malformed hud.pid and reports S2 (or N2 away from console) on a broken build', async () => {
    // Arrange
    const root = copyOfScripts({
      'hud/ActingRules.swift': 'this is not Swift\n',
      'hud-tests/support/Report.swift': '',
      'hud-tests/preview-pointer/main.swift': '',
    })
    write(root, { 'state/hud.pid': 'not-a-pid\n' })
    const env = {
      HUD_LIBRARY: '',
      DW_HOME: path.join(root, 'state'),
      DW_GUI_LOCK_FILE: path.join(root, 'gui.lock'),
    }
    // Act
    const { status, output } = await startProgram(`${root}/scripts/hud-preview-pointer-check`, [], { env })
      .ended
    // Assert
    if (atTheScreen()) {
      expect(status).toBe(1)
      expect(output).toMatch(
        /^ {2}✗ S2 build: swiftc failed, expected the HUD and the check to compile; the compiler's errors follow\n/,
      )
      expect(output).toMatch(/ActingRules\.swift:1:[0-9]+: error/)
      expect(output).toMatch(/\nhud-preview-pointer-check: 1 of 1 failed in [0-9]+\.0 s\n$/)
    } else {
      expect(status).toBe(3)
      expect(output).toMatch(/\nhud-preview-pointer-check: not checked: N2, /)
    }
  })
})
