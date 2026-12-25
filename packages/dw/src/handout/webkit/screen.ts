import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'

/**
 * Why the renderer cannot run here; undefined when it can. WebKit lays out a page only for the user at the screen, in that
 * user's screen session, and while the screen is not locked: anywhere else each page waits for its time limit.
 *
 * Called by scripts/handout-check before it starts anything, and by the tests on the renderer.
 */
export function noScreen(): string | undefined {
  if (process.platform !== 'darwin') return 'the renderer of dw handout is a macOS program'
  if (statSync('/dev/console').uid !== process.getuid?.())
    return 'nobody is logged in at the screen as this user'
  if (textOf('launchctl', ['managername']).trim() !== 'Aqua') {
    return 'this shell is outside the screen session (scripts/in-aqua goes into it)'
  }
  // IOKit's registry says it of the session at the screen
  const sessions = textOf('ioreg', ['-n', 'Root', '-d1', '-a'])
  if (/<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(sessions)) return 'the screen is locked'
  return undefined
}

function textOf(program: string, args: readonly string[]): string {
  return spawnSync(program, args, { encoding: 'utf8' }).stdout ?? ''
}
