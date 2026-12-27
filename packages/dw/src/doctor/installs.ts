import type { Dw } from '../dw.ts'
import { isSamePlace } from '../os/files.ts'
import { fieldsOf, textOf } from '../os/json.ts'
import { pluginVersion } from '../pluginVersion.ts'

/** The plugin as Claude Code names it: `<plugin>@<marketplace>`. */
const INSTALLED_AS = 'desktop-walkthrough@desktop-walkthrough'

/** How long `claude plugin list` may take: one that hangs must not hold up the other lines (issue 120). */
const LIST_MS = 5000

/**
 * Which version and folder this `dw` is, and which one a new session loads when that is another (issue 223).
 *
 * After an update an open session goes on with the older folder: the line shows whether the update arrived. The folders are
 * compared, not the versions, as a branch tried with --plugin-dir can have the installed version's number. It fails nothing.
 */
export async function installLine(dw: Dw): Promise<string> {
  const { plugin } = dw.paths
  const here = `desktop-walkthrough ${pluginVersion(plugin)} (${plugin})`
  const { status, stdout, ended } = await dw.run(dw.tools.CLAUDE_BIN, ['plugin', 'list', '--json'], {
    stderr: 'ignore',
    limitMs: LIST_MS,
  })
  // One that was ended may have printed a whole list before: it is not trusted
  if (status !== 0 || ended !== undefined) {
    return `• ${here}: claude plugin list did not answer, so what a new session loads is not known`
  }
  const installed = installedFolder(stdout)
  if (installed === '') return `• ${here}: Claude Code has no enabled ${INSTALLED_AS} (README.md, Install)`
  if (isSamePlace(installed, plugin)) return `✓ ${here}`
  return `• ${here}: a new session loads ${pluginVersion(installed)} (${installed})`
}

/** The folder of the enabled plugin, '' for none. A marketplace added from a folder is read in place, whatever its copy holds. */
function installedFolder(list: string): string {
  let plugins: unknown
  try {
    plugins = JSON.parse(list)
  } catch {
    return ''
  }
  for (const one of Array.isArray(plugins) ? plugins.map(fieldsOf) : []) {
    if (one['enabled'] !== true || one['id'] !== INSTALLED_AS) continue
    const folder = textOf(one['readFromFolder'] ?? one['installPath'])
    if (folder !== '') return folder
  }
  return ''
}
