import { onTestFinished } from 'vitest'

import { isAlive } from '../os/process.ts'
import { eventually, type Scratch } from './scratch.ts'

/**
 * Lets `dw start`, `dw resume` and `dw end` run in a scratch folder: stand-ins for the HUD's program, for agent-desktop and
 * its session, for the sounds, and for osascript, which would look for the Terminal's window.
 *
 * A test that has a HUD of `scratch.hud()` stops it first: dw ends a HUD that does not quit by its pid, which is the
 * test's own.
 *
 * @param hudBody - Shell text that the HUD's program runs as it starts (`placeHud`).
 */
export function canStart(scratch: Scratch, hudBody = ''): void {
  scratch.program('agent-desktop', `echo '{"ok":true,"data":{"session_id":"run-1-1-1"}}'`)
  scratch.program('python3', 'mkdir -p "$3" && echo "{}" > "$3/sounds.json"')
  scratch.program('osascript', 'exit 1')
  scratch.program('curl', 'exit 22')
  scratch.placeHud(hudBody)
  onTestFinished(() => endHud(scratch))
}

/** Ends the HUD that the last start left: it writes its heartbeat into the folder that goes with the test. */
export async function endHud(scratch: Scratch): Promise<void> {
  const pid = Number(scratch.read('hud.pid') ?? 0)
  if (pid === 0 || pid === process.pid || !isAlive(pid)) return
  process.kill(pid, 'SIGKILL')
  await eventually(() => !isAlive(pid))
}
