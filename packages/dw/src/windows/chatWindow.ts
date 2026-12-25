import type { Dw } from '../dw.ts'
import { processField } from '../session/owner.ts'

/** Terminal's script: the id of the window whose tab runs on a tty, else ''. Some windows (settings) have no tabs. */
const WINDOW_OF_TTY = `on run argv
  tell application "Terminal"
    repeat with w in windows
      try
        repeat with t in tabs of w
          if tty of t is (item 1 of argv) then return id of w
        end repeat
      end try
    end repeat
  end tell
  return ""
end run
`

/**
 * The id of the Terminal window that Claude Code runs in; '' when that is not known, or it runs in another app.
 *
 * It is found by the tty of Claude Code's process, and asked only of a Terminal that runs: the question itself would start
 * the app. Called by a start: the HUD and the agent have to leave that window alone.
 *
 * @param owner - The process of Claude Code, '' for none.
 */
export async function chatWindow(dw: Dw, owner: string): Promise<string> {
  const tty = owner === '' ? '' : await processField(dw, 'tty', owner)
  if (tty === '' || tty === '??') return ''
  const quiet = { stdout: 'ignore', stderr: 'ignore' } as const
  // -a: macOS's pgrep leaves out its own ancestors, and Terminal usually is one
  if ((await dw.run(dw.tools.PGREP_BIN, ['-axq', 'Terminal'], quiet)).status !== 0) return ''
  const { stdout } = await dw.run('osascript', ['-', `/dev/${tty}`], {
    input: WINDOW_OF_TTY,
    stderr: 'ignore',
  })
  return stdout.trim()
}
