/**
 * Antigravity tool classification and status-bar formatting, mirroring `hooks/register.ts`.
 *
 * Why it exists: the HUD decides whether the bar shows `<Agent> using Mac`, `スキル更新中`,
 * `待機中`, or `その他作業中`, and whether an un-narrated tool replaces the status line.
 */

import {
  isAgentDesktopExecutable,
  isDwExecutable,
  simpleCommands,
  waitsWhileTyping,
  type SimpleCommand,
} from '../../../hooks/commands'

/** True when a command executable token invokes `dw` or `agent-desktop`. */
function isGuiExecutable(cmd: SimpleCommand): boolean {
  return isDwExecutable(cmd) || isAgentDesktopExecutable(cmd)
}

/** Files belonging to this skill's own source or private notes. */
const SKILL_FILE =
  /(skills|plugins|repository)\/desktop-walkthrough\/|\.config\/desktop-walkthrough\/notes\.md/

/** Shell commands that edit, build, or test this skill rather than running a walkthrough with it. */
const SKILL_COMMAND =
  /desktop-walkthrough\/(hud|hooks|packages|explainer|references|\.claude-plugin|\.antigravity-plugin|hooks\.json|SKILL\.md|README\.md|scripts\/(check|agy-hook|hud-unit|hud-acting-check|hud-preview-check|dw-check|handout-check))|cd\s+\S*(skills|plugins|repository)\/desktop-walkthrough(?![\w/.-])|\bStatusHUD\b|\bDW_HOME=/

/** True when any simple command in `command` runs `dw wait-user` or `dw ask`. */
function isWaitCommand(command: string): boolean {
  return simpleCommands(command).some(
    (cmd) => isDwExecutable(cmd) && (cmd.firstArg === 'wait-user' || cmd.firstArg === 'ask'),
  )
}

/** Antigravity tools that exist solely to wait for the user or a timer. */
const WAITING_TOOLS: ReadonlySet<string> = new Set(['ask_question', 'schedule'])

/** Antigravity tools that only read or update internal chat UI state: never overwrite the bar narration. */
const QUIET_TOOLS: ReadonlySet<string> = new Set([
  'read_file',
  'update_focus',
  'update_steps',
  'list_resources',
  'read_resource',
  'list_plugin_accounts',
])

/** What a tool call represents for the state badge at the trailing end of the bar. */
export type ToolClass = 'skill' | 'waiting' | 'other'

/**
 * Extract the shell command line from an Antigravity `run_command` tool call.
 *
 * @param tool - Tool name from `PreToolUse`.
 * @param args - Tool arguments object.
 * @returns The command string, or empty string for non-shell tools.
 */
export function commandOfTool(tool: string, args: Record<string, unknown>): string {
  if (tool !== 'run_command') return ''
  return typeof args.CommandLine === 'string' ? args.CommandLine : ''
}

/**
 * True when a tool call runs `dw` or `agent-desktop`: such a call narrates through `dw say`, so the bar shows no
 * line of its own for it ({@link showsToolOnBar}).
 *
 * @param tool - Tool name from `PreToolUse`.
 * @param args - Tool arguments object.
 * @returns Whether the call is one of the skill's own commands.
 */
export function isGuiToolCall(tool: string, args: Record<string, unknown>): boolean {
  const command = commandOfTool(tool, args)
  return command !== '' && simpleCommands(command).some(isGuiExecutable)
}

/**
 * True when a tool call acts on another app, or closes the HUD or starts it anew (`dw end`, `dw clear`, `dw start`,
 * `dw resume`: the text being typed would go with its Input box): only such a call waits while the user types in
 * the HUD.
 *
 * Why it exists: `PreToolUse` once held every `dw` command while the user typed, also `dw say`, `dw explain` and
 * `dw note`, which only show something (issue 96). The rule is the shared one ({@link waitsWhileTyping} of
 * hooks/commands.ts), so both harnesses hold the same commands. Called by `PreToolUse` in hooks.ts.
 *
 * @param tool - Tool name from `PreToolUse`.
 * @param args - Tool arguments object.
 * @returns False for a tool that runs no shell command, and for a command that only shows something on the HUD.
 */
export function holdsWhileTyping(tool: string, args: Record<string, unknown>): boolean {
  const command = commandOfTool(tool, args)
  return command !== '' && waitsWhileTyping(command)
}

/**
 * Whether an Antigravity tool call may replace `status.txt` on the bar with its own description.
 *
 * Mirrors `showsToolOnBar` in `hooks/register.ts`.
 *
 * @param tool - Tool name from `PreToolUse`.
 * @param isGuiCommand - True for `dw` / `agent-desktop` calls, which narrate via `dw say`.
 * @param questionPending - True while `ask.json` is open: the question's status line stays.
 * @returns False when the existing status line should remain untouched.
 */
export function showsToolOnBar(tool: string, isGuiCommand: boolean, questionPending: boolean): boolean {
  return !isGuiCommand && !questionPending && !QUIET_TOOLS.has(tool)
}

/**
 * Classify an Antigravity tool call so the HUD shows `スキル更新中`, `待機中`, or `その他作業中`.
 *
 * @param tool - Tool name from `PreToolUse`.
 * @param args - Tool arguments object (`CommandLine`, `Path`, `WaitMsBeforeAsync`, ...).
 * @returns The tool class, or `undefined` for quiet read/bookkeeping calls outside the skill.
 */
export function classifyAntigravityTool(tool: string, args: Record<string, unknown>): ToolClass | undefined {
  const text = (key: string) => (typeof args[key] === 'string' ? (args[key] as string) : '')
  if (WAITING_TOOLS.has(tool)) return 'waiting'
  if (tool === 'run_command') {
    const command = text('CommandLine')
    const waitMs = typeof args.WaitMsBeforeAsync === 'number' ? args.WaitMsBeforeAsync : 5_000
    // Commands backgrounded immediately (<= 1000 ms wait or daemon) keep the agent moving
    const isBackgroundWait = args.IsDaemon === true || waitMs <= 1_000
    if (!isBackgroundWait && isWaitCommand(command)) return 'waiting'
    return SKILL_COMMAND.test(command) ? 'skill' : 'other'
  }
  const target = text('Path') || text('Cwd') || text('ScriptPath')
  if (target !== '' && SKILL_FILE.test(target)) return 'skill'
  return QUIET_TOOLS.has(tool) ? undefined : 'other'
}

/**
 * Produce a concise, readable status line describing an un-narrated Antigravity tool call.
 *
 * @param tool - Tool name from `PreToolUse`.
 * @param args - Tool arguments object.
 * @returns Multi-line or single-line description (caller masks secrets before writing `status.txt`).
 */
export function describeAntigravityTool(tool: string, args: Record<string, unknown>): string {
  const pick = (key: string) => (typeof args[key] === 'string' ? (args[key] as string) : undefined)
  if (tool === 'run_command') {
    const summary = pick('toolSummary')
    const command = pick('CommandLine') ?? ''
    return `run_command${summary ? `: ${summary}` : ''}\n$ ${command}`
  }
  const detail =
    pick('Path') ??
    pick('query') ??
    pick('Role') ??
    pick('Description') ??
    pick('ToolName') ??
    pick('Uri') ??
    ''
  return `${tool}${detail ? `: ${detail}` : ''}`
}
