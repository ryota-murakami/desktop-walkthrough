import { ending } from './gui/ending.ts'
import { start, UsageError } from './lib/command.ts'
import { endedBySignals } from './lib/signals.ts'
import { PluginUpdate } from './plugin/update.ts'

const USAGE = `plugin-update — bring what main holds into Claude Code's own plugin folder, and end only once it is there (issue 223).

Why it exists: Claude Code runs a copy of this repository. After a merge the copy stays until its version changes (the
workflow plugin-version raises it on main, a few seconds after the merge) and somebody updates it. Claude Code's own
update ends with 0 when it brought nothing, so this one compares the copy with main, file by file.
Run after every merge, from any checkout; auto-update does the same later, in a session of the user.

It changes nothing but Claude Code's copy: no checkout, no open session (one keeps its version until /reload-plugins).
Then it builds the HUD of the version that arrived, in a folder of its own, so that the next dw go starts at once
instead of building for about 30 s (issue 260). No build beside a HUD that runs: it would slow the walkthrough down.

Usage: scripts/plugin-update
       scripts/plugin-update -h | --help   this text
       DW_PLUGIN_WAIT=<seconds>            how long the run takes at most (default 300): it waits for main's new version
Exit: 0 Claude Code has what main holds, and the last lines say whether its HUD is built; 1 it has not, and the last lines say why; 2 usage
`

function pluginUpdate([other]: string[]): Promise<number> {
  if (other) throw new UsageError(`unknown argument: ${other}`)
  return new PluginUpdate().run()
}

await start({ name: 'plugin-update', usage: USAGE, run: ending(endedBySignals(pluginUpdate)) })
