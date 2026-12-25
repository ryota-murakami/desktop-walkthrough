import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { statusOf } from '../../dw/src/os/run.ts'
import { onPath } from './gui/check.ts'
import { ending } from './gui/ending.ts'
import { complain, print } from './gui/print.ts'
import { start, UsageError } from './lib/command.ts'
import { Cases } from './plugin/check/cases.ts'
import { installedCases } from './plugin/check/installedCases.ts'
import { versionCases } from './plugin/check/versionCases.ts'

const USAGE = `plugin-check — the way of a merge to the plugin that Claude Code runs, step by step (issue 223): the version goes up
on main, and the new version arrives in Claude Code's own folder and is what a session loads.

Why it exists: Claude Code runs a copy of this repository and replaces it only when the version changes. A merge
whose version stays, an update that brings nothing and a session that loads another folder all look like a change
that was merged and does nothing.

Everything happens in a scratch folder: a bare repository stands in for GitHub, HOME and CLAUDE_CONFIG_DIR are
scratch folders. Nothing of the user's Claude Code, of the state folder or on the screen is read or changed.
scripts/check runs it on this Mac, and CI runs it too.

Usage: scripts/plugin-check
       scripts/plugin-check -h | --help   this text

Exit: 0 every case passed; 1 at least one failed, or setup failed; 2 an unknown argument
`

async function pluginCheck([other]: string[]): Promise<number> {
  if (other !== undefined) throw new UsageError(`unknown argument: ${other} (it takes -h)`)
  let scratch: string
  try {
    scratch = realpathSync(mkdtempSync(path.join(tmpdir(), 'plugin-check-')))
  } catch {
    complain('plugin-check: could not make a scratch folder')
    return 1
  }
  process.on('exit', () => rmSync(scratch, { recursive: true, force: true }))
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => process.exit(statusOf(null, signal)))
  }
  // No Git setting of the user reaches a case (a signing key, a hook folder, a name)
  const settings = path.join(scratch, 'gitconfig')
  writeFileSync(
    settings,
    '[user]\n\tname = plugin-check\n\temail = plugin-check@example.invalid\n[init]\n\tdefaultBranch = main\n',
  )
  for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name]
  process.env['GIT_CONFIG_GLOBAL'] = settings
  process.env['GIT_CONFIG_NOSYSTEM'] = '1'

  const cases = new Cases()
  await versionCases(cases, scratch)
  const skipped = onPath('claude') === undefined
  if (!skipped) await installedCases(cases, scratch)
  if (cases.failures > 0) {
    print(`plugin-check: ${cases.failures} case(s) failed`)
    return 1
  }
  print(
    `plugin-check: every case passed${skipped ? ' (the cases of the installed plugin need claude: skipped)' : ''}`,
  )
  return 0
}

await start({ name: 'plugin-check', usage: USAGE, run: ending(pluginCheck) })
// The stand-in for the Messages API and its like end with this process
process.exit(process.exitCode)
