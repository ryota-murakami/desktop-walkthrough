import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { rmSync, utimesSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { ownerPid } from '../session/owner.ts'
import { makeScratch, type Scratch } from '../testing/scratch.ts'
import { hudProgram } from './program.ts'

const RELAUNCHED = 'dw: the HUD was not running: relaunched it\n'

/** `python3` that renders sounds: it writes sounds.json into the folder it is given. */
const renderSounds = (scratch: Scratch): void =>
  scratch.program('python3', 'mkdir -p "$3" && echo "{}" > "$3/sounds.json"')

// Value: protects=dw say and dw keycast start a HUD that is gone again, and a HUD the user quit from its settings stays
//   closed, with a line that says so
//   fails_when=dw stops starting the HUD, or starts one that the user closed
//   no_claim=the HUD's 10 minutes of waiting for a missing owner (hud/HUD.swift)
test('dw say and dw ad start a HUD that is gone, but not one the user quit', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.own()
  renderSounds(scratch)
  scratch.program('agent-desktop', `echo '{"ok":true}'`)
  scratch.placeHud()
  const endHud = async (): Promise<void> => {
    const pid = Number(scratch.read('hud.pid'))
    process.kill(pid, 'SIGKILL')
    while (spawnSync('/bin/kill', ['-0', String(pid)]).status === 0)
      await new Promise((go) => setTimeout(go, 10))
  }
  // Act
  const said = await scratch.dw('say', '次の手順へ進みます')
  await endHud()
  const acted = await scratch.dw('ad', 'list-windows')
  await endHud()
  scratch.write('hud-closed-by-user', '')
  const closed = await scratch.dw('say', '次の手順へ進みます')
  // Assert
  expect([said.status, said.output]).toEqual([0, RELAUNCHED])
  expect([acted.status, acted.stderr, acted.stdout]).toEqual([0, RELAUNCHED, '{"ok":true}\n'])
  expect([closed.status, closed.output]).toEqual([
    0,
    "dw: note: the user quit the HUD from its settings; it stays closed until 'dw go'\n",
  ])
  expect(scratch.hudStarts()).toEqual([scratch.state, scratch.state])
})

// Value: protects=the sounds the HUD plays come from this version's sounds/synth.py (issue 192), and dw says what the HUD
//   plays when they cannot be rendered
//   fails_when=dw goes by file times, so another version's sounds stay and a touched script renders them again, or it says
//   that the HUD stays silent while another version's sounds are there; no_claim=what the real synth.py renders
test('prepare_assets renders the sounds again when another script rendered them, not when this one did though it is newer, and when they are missing, and says what the HUD plays when it cannot', async () => {
  // Arrange: sounds that another script rendered, dated after this version's script
  const script = '# the sounds of this version\n'
  const scratch = makeScratch()
  scratch.own()
  const plugin = scratch.pluginWith({ 'sounds/synth.py': script })
  scratch.placeHud()
  renderSounds(scratch)
  scratch.write('sounds/sounds.json', '{}')
  scratch.write('sounds/synth.sources', `${createHash('md5').update('another synth.py\n').digest('hex')}\n`)
  utimesSync(scratch.at('sounds/sounds.json'), 2_114_380_800, 2_114_380_800)
  const launch = async (): Promise<string> => {
    if (scratch.read('hud.pid')) process.kill(Number(scratch.read('hud.pid')), 'SIGKILL')
    rmSync(scratch.at('hud.pid'), { force: true })
    const { output } = await scratch.dw('say', '進みます')
    return output.replace(RELAUNCHED, '').replace(/.*sounds-build\.log\): /, '')
  }
  const renders = (): number => scratch.calls('python3').length
  // Act: another script's sounds, then this one's with the script touched, then none
  await launch()
  const another = renders()
  utimesSync(path.join(plugin, 'sounds/synth.py'), new Date(), new Date())
  await launch()
  const touched = renders()
  rmSync(scratch.at('sounds/sounds.json'))
  await launch()
  const missing = renders()
  // Act: a render that fails, with another script's sounds there, then with none
  scratch.program('python3', 'exit 1')
  scratch.write('sounds/synth.sources', 'another digest\n')
  const failed = await launch()
  rmSync(scratch.at('sounds/sounds.json'))
  const silent = await launch()
  // Assert
  expect([another, touched, missing]).toEqual([1, 1, 2])
  expect([failed, silent]).toEqual(['the HUD plays the ones it had\n', 'the HUD stays silent\n'])
})

/** A plugin of another version: one page of the Mirror and one source of the HUD, both dated YEAR. */
function versionOf(scratch: Scratch, name: string, year: number): { folder: string; digest: string } {
  const folder = scratch.pluginWith(
    { 'packages/mirror/dist/index.html': `the page of ${name}\n`, 'hud/HUD.swift': `// ${name}\n` },
    name,
  )
  const dated = new Date(`${year}-01-01T00:00:00Z`)
  for (const file of ['packages/mirror/dist/index.html', 'hud/HUD.swift'])
    utimesSync(path.join(folder, file), dated, dated)
  return { folder, digest: hudProgram(scratch.call().dw)!.digest }
}

/** A HUD runs that shows a page of its own. */
function hudWithItsPage(): Scratch {
  const scratch = makeScratch()
  scratch.own()
  scratch.hud()
  scratch.write('mirror/index.html', 'the page of the HUD that runs\n')
  return scratch
}

const sayWith = (scratch: Scratch, plugin: string): Promise<unknown> =>
  scratch.start(['say', '次の手順へ進みます'], { env: { DW_SKILL_DIR: plugin } }).done

// Value: protects=issues 98 and 192: a HUD that runs keeps the Mirror's page it was built for, whatever the files' times say:
//   a page and a HUD are made for each other
//   fails_when=dw goes by file times again, copies the page whatever HUD runs (the user has no Input box until the next dw
//   go), or stops copying for a HUD of the same sources; no_claim=what the HUD does with a new page (hud/MirrorPage.swift)
test("dw say leaves the Mirror's page of a HUD built from other hud/*.swift alone, though they are older than the HUD, and copies it for a HUD of the same sources, though they are newer", async () => {
  // Arrange: the HUD that runs was built from checkout A
  const scratch = hudWithItsPage()
  const newer = versionOf(scratch, 'checkout-a', 2037)
  const older = versionOf(scratch, 'checkout-b', 2001)
  scratch.write('hud.sources', `${process.pid} ${newer.digest}\n`)
  // Act
  await sayWith(scratch, older.folder)
  const otherSources = scratch.read('mirror/index.html')
  await sayWith(scratch, newer.folder)
  const sameSources = scratch.read('mirror/index.html')
  // Assert
  expect(otherSources).toBe('the page of the HUD that runs\n')
  expect(sameSources).toBe('the page of checkout-a\n')
})

// Value: protects=issue 192: a running HUD gets a newer page only when hud.sources names it; with no HUD the page is copied
//   fails_when=dw trusts the digest of a HUD that has ended, or of none, or holds the page back when no HUD runs
//   why_new=the case above has a hud.sources that names the HUD; no_claim=a pid that another process took since
test("a running HUD that hud.sources does not name, or with no hud.sources, keeps its Mirror's page, and with no HUD running the page is copied", async () => {
  // Arrange: hud.sources holds this version's digest for another process
  const scratch = hudWithItsPage()
  const version = versionOf(scratch, 'checkout-b', 2001)
  scratch.write('hud.sources', `4343 ${version.digest}\n`)
  // Act
  await sayWith(scratch, version.folder)
  const anotherPid = scratch.read('mirror/index.html')
  rmSync(scratch.at('hud.sources'))
  await sayWith(scratch, version.folder)
  const noSources = scratch.read('mirror/index.html')
  // Arrange: no HUD runs, and the user closed it, so none is started
  const without = makeScratch()
  without.own()
  without.write('mirror/index.html', 'the page of the HUD that ran\n')
  without.write('hud-closed-by-user', '')
  const ended = spawnSync('/usr/bin/true').pid
  without.write('hud.pid', String(ended))
  const other = versionOf(without, 'checkout-a', 2037)
  without.write('hud.sources', `${ended} another-digest\n`)
  // Act
  await sayWith(without, other.folder)
  // Assert
  expect([anotherPid, noSources]).toEqual([
    'the page of the HUD that runs\n',
    'the page of the HUD that runs\n',
  ])
  expect(without.read('mirror/index.html')).toBe('the page of checkout-a\n')
})

// Value: protects=the search for Claude Code among the processes above the shell; fails_when=it misses Claude Code
//   seam=ps answers for a chain of processes of the test's own
test('owner_pid recognizes Claude Code in the ancestor chain', async () => {
  // Arrange: dw's parent is a zsh, and that one's parent is Claude Code
  const scratch = makeScratch()
  const chain: Record<string, string> = {
    [`comm= ${process.ppid}`]: 'zsh',
    [`ppid= ${process.ppid}`]: '300001',
    'comm= 300001': '/usr/local/bin/claude',
    'ppid= 300001': '1',
  }
  const { dw } = scratch.call({
    run: (_program, [, field, , pid]) =>
      Promise.resolve({
        status: 0,
        stdout: `${chain[`${field} ${pid}`] ?? ''}\n`,
        stderr: '',
        ended: undefined,
      }),
  })
  // Act
  const pid = await ownerPid(dw)
  // Assert
  expect(pid).toBe('300001')
})
