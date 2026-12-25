import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { isFile, isProgram, plainOrAbsent, readWord, works } from '../os/files.ts'

/**
 * Puts in place what the HUD shows and plays besides its own code: the effects page, the Note's warm page, the page the
 * Code preview draws a file in, and the sounds.
 *
 * The pages come from the plugin, so the HUD and its pages are of one version. The Mirror's page is `launchHud`'s. Called
 * by `launchHud` under build.lock: two versions' launches never render the sounds into one folder.
 */
export async function prepareAssets(dw: Dw): Promise<void> {
  const { explain, home, plugin } = dw.paths
  mkdirSync(explain, { recursive: true })
  mkdirSync(path.join(home, 'mirror'), { recursive: true })
  works(() => copyFileSync(path.join(plugin, 'explainer/effects.html'), path.join(explain, 'effects.html')))
  // Warms the Note's own web view, and never writes over the page of a Note that is open
  const warm = path.join(explain, 'note-preload.html')
  if (plainOrAbsent(warm)) {
    works(() => {
      const page = readFileSync(path.join(plugin, 'explainer/note.html'), 'utf8')
      writeFileSync(warm, page.replace('<!--DW_DATA-->', '{ "id": "", "markdown": "" }'))
    })
  }
  const code = path.join(explain, 'code.html')
  if (plainOrAbsent(code)) works(() => copyFileSync(path.join(plugin, 'explainer/code.html'), code))
  await prepareSounds(dw)
}

/**
 * Renders the sounds when they are missing or came from another script.
 *
 * sounds/synth.sources keeps the MD5 of the script they came from: a file's time cannot tell two versions apart (issue
 * 192). A render that fails leaves the sounds before it. Without them the HUD is silent, and everything else works.
 */
async function prepareSounds(dw: Dw): Promise<void> {
  const { home, plugin } = dw.paths
  const script = path.join(plugin, 'sounds/synth.py')
  const sounds = path.join(home, 'sounds')
  const part = path.join(home, 'sounds.part')
  const log = path.join(home, 'sounds-build.log')
  const there = (): boolean => isFile(path.join(sounds, 'sounds.json'))
  let digest = ''
  works(() => (digest = createHash('md5').update(readFileSync(script)).digest('hex')))
  if (digest !== '' && there() && readWord(path.join(sounds, 'synth.sources')) === digest) return
  const python = dw.tools.PYTHON_BIN
  if (!isProgram(python)) die(`missing executable: ${python} (check scripts/tools)`)
  works(() => rmSync(part, { recursive: true, force: true }))
  let rendered = false
  if (digest !== '') {
    const { status, stderr } = await dw.run(python, ['-I', script, part], {
      stdout: 'ignore',
      stderr: 'pipe',
    })
    works(() => writeFileSync(log, stderr))
    // The digest goes in with the sounds it describes
    rendered = status === 0 && works(() => writeFileSync(path.join(part, 'synth.sources'), `${digest}\n`))
  }
  if (rendered) {
    works(() => {
      rmSync(sounds, { recursive: true, force: true })
      renameSync(part, sounds)
    })
    return
  }
  works(() => rmSync(part, { recursive: true, force: true }))
  dw.err(
    `dw: note: the sounds could not be rendered (see ${log}): the HUD ${there() ? 'plays the ones it had' : 'stays silent'}\n`,
  )
}
