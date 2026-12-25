import { BRIDGE, DW_HOME, EXPLAIN, Exit, isAlive, isFile, leftOut, readLine } from './state.ts'

const mine = process.env['CLAUDE_CODE_SESSION_ID'] ?? ''

/** `panel_of` of scripts/dw: whose panel the command begins on. Called by main.ts before anything can take time. */
export function panelOf(): string {
  return [`${EXPLAIN}/.walkthrough`, `${BRIDGE}/watch.gen`].map((file) => `${isFile(file) ? readLine(file) : ''}|`).join('')
}

/** `owner_let_go` of scripts/dw: the owner's Claude Code has ended, or is this call's own after /clear. */
function ownerLetGo(): boolean {
  const pid = readLine(`${DW_HOME}/owner.pid`)
  return /^[0-9]+$/.test(pid) && (pid === process.env['CLAUDE_PID'] || !isAlive(pid))
}

/** `refuse_another_session` of scripts/dw, for a command that shows something. Called by main.ts first. */
export function refuseAnotherSession(verb: string): void {
  if (!isFile(`${BRIDGE}/owner`)) return
  const owner = readLine(`${BRIDGE}/owner`)
  if (owner === mine || mine === '') return
  const fix = ownerLetGo()
    ? "that session's Claude Code has let the walkthrough go (it quit, or it is this one after /clear): end it with dw end, or start it here with dw go."
    : 'leave the HUD to that session, and answer in this chat.'
  throw new Exit(2, `dw ${verb}: the walkthrough belongs to session "${owner}", not to this one: this command is not taken.\nFix: ${fix}`)
}

/** `note_owner` of scripts/dw while the pid on file is this Claude Code's. Another pid takes bridge.lock: left out. */
export function noteOwner(): void {
  if (mine === '' || !isFile(`${BRIDGE}/owner`)) return
  const pid = process.env['CLAUDE_PID'] ?? leftOut('owner_pid (no CLAUDE_PID)')
  if (pid !== readLine(`${DW_HOME}/owner.pid`) && isAlive(pid)) leftOut('writing owner.pid under bridge.lock')
}

/** `go_notice` of scripts/dw when dw go left nothing to say, which is the usual look. Called by main.ts. */
export function goNotice(): void {
  for (const file of ['go-notice', 'go-checks', 'go-rules']) if (isFile(`${DW_HOME}/${file}`)) leftOut(file)
}

/** `stop_gate` of scripts/dw: Stop ends a command that only shows something. Called by say.ts. */
export function stopGate(): void {
  if (process.env['DW_WAIT_OWNER']) leftOut('prepared_step_gate')
  if (isFile(`${BRIDGE}/stop`) && readLine(`${BRIDGE}/stop`) === 'on') {
    throw new Exit(130, '⏹ stopped by the user: do not continue, wait for their message')
  }
}
