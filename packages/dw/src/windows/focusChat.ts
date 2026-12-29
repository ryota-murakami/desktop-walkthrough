import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { showChatQuestion } from '../narration/status.ts'
import { readWord, remove, works } from '../os/files.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { withInput } from '../session/inputLock.ts'
import { processField } from '../session/owner.ts'

/** Terminal's script: selects the tab of a tty, brings its window to the front and gives the window's id, else ''. */
const SELECT_TAB = `on run argv
  tell application "Terminal"
    repeat with w in windows
      try
        repeat with t in tabs of w
          if tty of t is (item 1 of argv) then
            set selected of t to true
            set index of w to 1
            activate
            return id of w
          end if
        end repeat
      end try
    end repeat
  end tell
  return ""
end run
`

/**
 * `dw focus-chat`: brings the Terminal tab that Claude Code runs in to the front, for a question that takes a longer
 * answer. The Dialog goes, and the bar sends the user to the terminal.
 *
 * The tab is found by the tty of Claude Code's process (issue 165). Without one the Dialog stays, and nothing is guessed.
 */
export async function focusChat(dw: Dw): Promise<number> {
  await gate(dw)
  const owner = dw.env['CLAUDE_PID'] || readWord(path.join(dw.paths.home, 'owner.pid'))
  const tty = owner === '' ? '' : await processField(dw, 'tty', owner)
  if (tty === '' || tty === '??') die('cannot tell which terminal runs the chat')
  yieldToUser(dw)
  works(() => remove(path.join(dw.paths.home, 'ask.json')))
  showChatQuestion(dw)
  const { stdout } = await withInput(dw, () =>
    dw.run('osascript', ['-', `/dev/${tty}`], { input: SELECT_TAB, stderr: 'ignore' }),
  )
  const window = stdout.trim()
  if (window === '') die(`the chat is not in Terminal.app (tty ${tty}): ask the user to switch to it`)
  dw.out(`chat in front: Terminal window ${window} (${tty})\n`)
  return 0
}
