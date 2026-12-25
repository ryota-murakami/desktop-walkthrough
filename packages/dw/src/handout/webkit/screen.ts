import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'

// No npm package here: scripts/handout-check reads this file as it is

/**
 * Why no renderer can run on this Mac now; undefined when one can. WebKit lays out a page only for the user at the screen,
 * and while the screen is not locked: else each page waits for its time limit.
 *
 * Called by scripts/handout-check before it starts anything.
 */
export function screenClosed(): string | undefined {
  if (process.platform !== 'darwin') return 'the renderer of dw handout is a macOS program'
  if (statSync('/dev/console').uid !== process.getuid?.()) {
    return 'nobody is logged in at the screen as this user'
  }
  // IOKit's registry says it of the session at the screen
  const sessions = outputOf('ioreg', ['-n', 'Root', '-d1', '-a'])
  if (/<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(sessions)) return 'the screen is locked'
  return undefined
}

/** The same for this process: a shell without a window behind it is outside the screen session (scripts/in-aqua). */
export function noScreen(): string | undefined {
  const closed = screenClosed()
  if (closed !== undefined || outputOf('launchctl', ['managername']).trim() === 'Aqua') return closed
  return 'this shell is outside the screen session (scripts/handout-check goes into it)'
}

function outputOf(program: string, args: readonly string[]): string {
  return spawnSync(program, args, { encoding: 'utf8' }).stdout ?? ''
}
