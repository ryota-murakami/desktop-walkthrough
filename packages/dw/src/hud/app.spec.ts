import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { eventually, makeScratch, type Scratch } from '../testing/scratch.ts'
import { readyToStart, succeeds } from '../testing/walkthrough.ts'
import { hudAppProgram } from './app.ts'
import { hudProgram } from './program.ts'

/** A walkthrough whose HUD is gone, with a plugin of its own hud/ folder. The next dw say launches a HUD that says where it is. */
function withPlugin(files: Record<string, string> = {}): Scratch {
  const scratch = makeScratch()
  scratch.pluginWith({
    'hud/HUD.swift': '// a HUD\n',
    'hud/Info.plist': '<plist/>\n',
    'hud/Resources/AppIcon.icns': 'an icon\n',
    '.claude-plugin/plugin.json': '{"version":"1.2.3"}\n',
    ...files,
  })
  readyToStart(scratch, { hud: `printf '%s|%s' "$0" "$DW_HUD_VERSION" > "$1/started"` })
  scratch.own()
  return scratch
}

const programOf = (scratch: Scratch): string => hudProgram(scratch.call().dw)!.file

// Value: protects=the HUD runs as an app: macOS gives its notifications buttons, an icon and a permission of their own, and the
//   About window says which version of the plugin and which build of the HUD is on the screen
//   fails_when=the launch starts the program outside its app, the app lacks its Info.plist or icon, or no version is handed over
//   seam=stand-ins for the HUD and codesign; no_claim=that macOS takes the app (seen in the VM)
test('dw starts the HUD inside StatusHUD.app, which holds its Info.plist and icon, and tells it the version of the plugin', async () => {
  // Arrange
  const scratch = withPlugin()
  const program = programOf(scratch)
  // Act
  await succeeds(scratch, 'say', '進みます')
  // Assert
  const version = path.basename(path.dirname(program))
  expect(scratch.read('started')).toBe(`${program}.app/Contents/MacOS/StatusHUD|1.2.3 ${version}`)
  expect(readFileSync(`${program}.app/Contents/Info.plist`, 'utf8')).toBe('<plist/>\n')
  expect(readFileSync(`${program}.app/Contents/Resources/AppIcon.icns`, 'utf8')).toBe('an icon\n')
  expect(readdirSync(path.dirname(program)).toSorted()).toEqual([
    'StatusHUD',
    'StatusHUD.app',
    'StatusHUD.app.sources',
    'StatusHUD.sources',
  ])
})

// Value: protects=a launch waits for one signature, not for one each time, and a new icon or program reaches the app
//   fails_when=every launch signs the app again, or one goes on with the icon or the program of before
test('the app is made once, and again when the icon or the program changes or a part of it is gone', async () => {
  // Arrange
  const scratch = withPlugin()
  const program = programOf(scratch)
  const { dw } = scratch.call()
  const inApp = (name: string): string => path.join(`${program}.app/Contents`, name)
  const signatures = async (): Promise<number> => {
    expect(await hudAppProgram(dw, program)).toBe(inApp('MacOS/StatusHUD'))
    return scratch.calls('codesign').length
  }
  // Act
  const twice = [await signatures(), await signatures()]
  scratch.writeAt(path.join(scratch.env['DW_SKILL_DIR']!, 'hud/Resources/AppIcon.icns'), 'a new icon\n')
  const newIcon = await signatures()
  writeFileSync(program, '#!/bin/bash\n# built again\n')
  const newProgram = await signatures()
  rmSync(inApp('MacOS/StatusHUD'))
  const repaired = await signatures()
  // Assert
  expect([...twice, newIcon, newProgram, repaired]).toEqual([1, 1, 2, 3, 4])
  expect(readFileSync(inApp('Resources/AppIcon.icns'), 'utf8')).toBe('a new icon\n')
  expect(readFileSync(inApp('MacOS/StatusHUD'), 'utf8')).toBe('#!/bin/bash\n# built again\n')
})

// Value: protects=a walkthrough has its HUD on a Mac or a disk where the app cannot be made
//   fails_when=the launch fails with the app, an unsigned app is left to be started, or nothing says why the buttons are missing
test('a HUD whose app cannot be signed starts without it, and dw says so in one line', async () => {
  // Arrange
  const scratch = withPlugin()
  const program = programOf(scratch)
  scratch.program('codesign', 'echo "no identity found" >&2; exit 1')
  // Act
  const { status, output } = await scratch.dw('say', '進みます')
  // Assert
  expect([status, output]).toEqual([
    0,
    `dw: ${program}.app could not be made (no identity found): the HUD runs without its icon and buttons on notifications\ndw: the HUD was not running: relaunched it\n`,
  ])
  expect(scratch.read('started')?.split('|')[0]).toBe(program)
  expect(existsSync(`${program}.app`)).toBe(false)
})

// Value: protects=the same way back when hud/Resources cannot be read, which no launch needed before the app
//   fails_when=the launch ends with the file system's error and no HUD
test('a HUD whose icon folder cannot be read starts without its app', async () => {
  // Arrange
  const scratch = withPlugin()
  const program = programOf(scratch)
  const resources = path.join(scratch.env['DW_SKILL_DIR']!, 'hud/Resources')
  chmodSync(resources, 0o111)
  onTestFinished(() => chmodSync(resources, 0o755))
  // Act
  const { status, output } = await scratch.dw('say', '進みます')
  // Assert
  expect(status).toBe(0)
  expect(output).toMatch(
    /^dw: .*StatusHUD\.app could not be made \(EACCES: permission denied\): the HUD runs without/,
  )
  expect(scratch.read('started')?.split('|')[0]).toBe(program)
})

// Value: protects=an app that macOS will not start, or that was damaged on the disk, leaves the walkthrough its HUD
//   fails_when=the launch gives up although the program itself runs, or the next launch takes the same app again
//   seam=a HUD that fails in its app alone; no_claim=what makes macOS refuse one
test('a HUD that fails in its app starts without it, and the next launch makes the app anew', async () => {
  // Arrange
  const scratch = withPlugin()
  const program = programOf(scratch)
  scratch.write('refused', '')
  writeFileSync(
    program,
    readFileSync(program, 'utf8').replace(
      '#!/bin/bash\n',
      '#!/bin/bash\ncase "$0" in *.app/*) [ -e "$1/refused" ] && exit 9 ;; esac\n',
    ),
  )
  scratch.writeAt(`${program}.sources`, readFileSync(`${program}.sources`, 'utf8'))
  // Act
  const refused = await scratch.dw('say', '進みます')
  const startedOutside = scratch.read('started')?.split('|')[0]
  rmSync(scratch.at('refused'))
  process.kill(Number(scratch.read('hud.pid')), 'SIGKILL')
  rmSync(scratch.at('hud.pid'))
  const again = await scratch.dw('say', '進みます')
  // Assert
  expect([refused.status, refused.output]).toEqual([
    0,
    'dw: the HUD did not start in StatusHUD.app: it runs without its icon and buttons on notifications\ndw: the HUD was not running: relaunched it\n',
  ])
  expect(startedOutside).toBe(program)
  expect([again.status, again.output]).toEqual([0, 'dw: the HUD was not running: relaunched it\n'])
  expect(scratch.read('started')?.split('|')[0]).toBe(`${program}.app/Contents/MacOS/StatusHUD`)
  expect(scratch.calls('codesign').length).toBe(2)
})

// Value: protects=no half-made app of about 7 MB stays when the user ends the call while codesign runs
//   fails_when=the part is taken away only by a call that goes on to its end
test('a call that ends while the app is signed takes the part away', async () => {
  // Arrange
  const scratch = withPlugin()
  const folder = path.dirname(programOf(scratch))
  const parts = (): string[] => readdirSync(folder).filter((name) => name.includes('.part.'))
  scratch.program('codesign', 'touch "$DW_HOME/signing"; sleep 20')
  const call = scratch.start(['say', '進みます'])
  await eventually(() => scratch.read('signing') !== undefined)
  const during = parts().length
  // Act
  process.kill(call.pid, 'SIGINT')
  await call.done
  // Assert
  expect([during, parts()]).toEqual([1, []])
})

// Value: protects=macOS starts the app dw makes: its signature covers the program, the Info.plist and the icon
//   fails_when=a file is put in after the signature, or the bundle has no form that codesign takes
//   seam=the real codesign, with /usr/bin/true as the program; no_claim=notifications (seen in the VM)
test('the app has a signature that macOS accepts', async () => {
  // Arrange
  const scratch = makeScratch()
  const tools = readFileSync(scratch.env['DW_TOOLS']!, 'utf8')
  const real = path.join(scratch.folder, 'tools')
  scratch.env['DW_TOOLS'] = scratch.writeAt(real, `${tools}CODESIGN_BIN=/usr/bin/codesign\n`)
  const program = scratch.write('bin/0123456789ab/StatusHUD', '')
  writeFileSync(program, readFileSync('/usr/bin/true'), { mode: 0o755 })
  spawnSync('/bin/chmod', ['+x', program])
  // Act
  const inApp = await hudAppProgram(scratch.call().dw, program)
  // Assert
  const verified = spawnSync('/usr/bin/codesign', ['--verify', '--strict', '--deep', `${program}.app`])
  expect([inApp, verified.status, String(verified.stderr)]).toEqual([
    `${program}.app/Contents/MacOS/StatusHUD`,
    0,
    '',
  ])
  expect(spawnSync(inApp).status).toBe(0)
})
