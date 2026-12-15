import type { EngineInterface } from 'claude-code'

/**
 * The Bridge's lines of the walkthrough's timing log (issue 80).
 *
 * It exists because a walkthrough started too late and moved on too slowly, and nothing said where the
 * time went. `dw timing` splits each stretch (the command to the HUD, 次へ to the next Note) into the
 * time a tool call ran and the rest; only the Bridge sees when a prompt came, a turn ran and a tool
 * call began and ended.
 *
 * What is written is a time and a word out of a closed list. Never a prompt's text, a command, its
 * arguments, a path, a tool's name as the model gave it, or what a tool printed: the log goes into
 * the Walkthrough Record.
 *
 * Files: `<state>/timing/turn-<ms>.tsv`, one a turn, written whole at each event of that turn (the
 * engine's `$.fs.write` writes a whole file; one file a turn keeps it small). `dw start` makes the
 * folder and `dw end` moves it into the record: the Bridge never makes it, so a line that comes
 * after `dw end` is not written. A turn's events are kept in memory from its prompt on, and reach
 * the file once this session owns the walkthrough: the turn that runs `dw start` is written from
 * its prompt, not from the moment `dw start` named the owner.
 */

/** What the Bridge writes into the timing log. */
type TimingEvent = 'prompt' | 'turn.start' | 'turn.end' | 'tool.start' | 'tool.end' | 'reply.first'

/**
 * The detail of an event: `skill` on the prompt that ran `/desktop-walkthrough`; for a tool call
 * what kind it is (`classifyTool` in register.ts: the walkthrough's own `dw`, a wait, anything else).
 */
type TimingDetail = '' | 'skill' | 'waiting' | 'other'

/** The slash command that starts or resumes a walkthrough, as `prompt.submit` names it. */
const SKILL_COMMAND = 'desktop-walkthrough'

/** A turn holds at most this many lines; the first ones (its prompt, its start) always stay. */
const TURN_MAX_LINES = 2000

/** The running turn's lines, and what is needed to write them; starts over on every reload. */
const T = {
  /** The prompt that will start the next turn of the main loop. */
  pendingPrompt: undefined as string | undefined,
  /** The lines of the turn that runs, oldest first; empty between turns. */
  lines: [] as string[],
  /** The file of the turn that runs: named after the time of its first line. */
  file: undefined as string | undefined,
  /** Whether the running turn's reply has shown its first text. */
  hasReplied: false,
  /** Writes go one after the other, so a slow one never lands over a newer one. */
  writing: Promise.resolve() as Promise<void>,
}

/**
 * One line of the timing log.
 *
 * @param at - When it happened, in milliseconds since 1970.
 * @param event - What happened.
 * @param detail - A word out of the closed list, or nothing.
 * @returns `<at>\t<event>\t<detail>`, without a newline.
 * @example
 * timingLine(1797340000123, 'tool.start', 'skill') // => '1797340000123\ttool.start\tskill'
 */
export function timingLine(at: number, event: TimingEvent, detail: TimingDetail = ''): string {
  return `${Math.round(at)}\t${event}\t${detail}`
}

/**
 * The detail of a tool call for the timing log, from the class register.ts gives it.
 *
 * @param toolClass - `skill`, `waiting`, `other`, or `undefined` for a tool that has none.
 * @returns The same word for the three known classes, `other` for everything else: a class a later
 *   build adds can hold no text.
 * @example
 * timingToolDetail('skill')   // => 'skill'
 * timingToolDetail(undefined) // => 'other'
 */
export function timingToolDetail(toolClass: string | undefined): TimingDetail {
  return toolClass === 'skill' || toolClass === 'waiting' ? toolClass : 'other'
}

/**
 * Whether a prompt runs the walkthrough's own slash command.
 *
 * @param command - `e.command` of `prompt.submit` (`undefined` for a typed prompt).
 * @returns True for `/desktop-walkthrough`, also under a plugin's prefix (`plugin:desktop-walkthrough`).
 * @example
 * isSkillCommand({ name: 'desktop-walkthrough' }) // => true
 * isSkillCommand({ name: 'compact' })             // => false
 */
export function isSkillCommand(command: { name: string } | undefined): boolean {
  if (command === undefined) return false
  return command.name === SKILL_COMMAND || command.name.endsWith(`:${SKILL_COMMAND}`)
}

/** The state folder, as `dw` and register.ts find it. */
async function stateHome($: EngineInterface): Promise<string> {
  return (await $.env.get('DW_HOME')) ?? `${(await $.env.get('HOME')) ?? ''}/.local/state/desktop-walkthrough`
}

/** Whether this session owns the walkthrough and the walkthrough keeps a timing log. */
async function writesTiming($: EngineInterface, home: string): Promise<boolean> {
  try {
    const owner = `${home}/bridge/owner`
    if (!(await $.fs.exists(`${home}/timing`)) || !(await $.fs.exists(owner))) return false
    const id = String(await $.fs.read(owner)).trim()
    return id !== '' && id === (await $.session.id())
  } catch {
    return false
  }
}

/** Add a line to the running turn; past the limit the newest lines replace the ones after the turn's first two. */
function keep(line: string) {
  T.lines.push(line)
  if (T.lines.length > TURN_MAX_LINES) T.lines.splice(2, T.lines.length - TURN_MAX_LINES)
}

/**
 * Write the running turn's lines to its file, when this session owns a walkthrough that keeps a log.
 *
 * Called after each event of a turn. The lines are taken when the write starts, and writes run one
 * after the other, so the file always holds a whole, newest state. Never throws: timing must not
 * cost a tool call.
 */
function flush($: EngineInterface) {
  const file = T.file
  if (file === undefined || T.lines.length === 0) return
  T.writing = T.writing
    .then(async () => {
      const home = await stateHome($)
      if (!(await writesTiming($, home))) return
      // The lines as they are now: a later event's write follows this one
      await $.fs.write(`${home}/timing/${file}`, `${T.lines.join('\n')}\n`)
    })
    .catch(() => undefined)
}

/**
 * A prompt was taken: it is the first line of the turn it starts.
 *
 * Called by register.ts's `prompt.submit` hook (a plugin has one hook an event, so timing has none of
 * its own).
 *
 * @param at - When the prompt was submitted (taken before the engine handled it).
 * @param command - `e.command` of `prompt.submit`.
 */
export function noteTimingPrompt(at: number, command: { name: string } | undefined) {
  T.pendingPrompt = timingLine(at, 'prompt', isSkillCommand(command) ? 'skill' : '')
}

/**
 * A turn of the main loop began: its lines start with the prompt that started it.
 *
 * Called by register.ts's `turn.start` hook, for the main loop only (a subagent's turn is no stretch
 * the user waits through by itself).
 */
export function noteTimingTurnStart($: EngineInterface) {
  const at = Date.now()
  T.lines = []
  T.hasReplied = false
  // Named after the prompt's time, or the turn's own start: one file a turn, no two alike in a session
  const first = T.pendingPrompt ?? timingLine(at, 'turn.start')
  T.file = `turn-${first.slice(0, first.indexOf('\t'))}.tsv`
  if (T.pendingPrompt !== undefined) keep(T.pendingPrompt)
  T.pendingPrompt = undefined
  keep(timingLine(at, 'turn.start'))
  flush($)
}

/** The turn of the main loop ended. Called by register.ts's `turn.complete` hook; resolves once its file is written. */
export async function noteTimingTurnEnd($: EngineInterface) {
  if (T.file === undefined) return
  keep(timingLine(Date.now(), 'turn.end'))
  flush($)
  await T.writing
  T.lines = []
  T.file = undefined
}

/**
 * A tool call of the main loop began or ended.
 *
 * Called by register.ts's `tool.run` hook around the call. Outside a turn nothing is kept.
 *
 * @param event - `tool.start` before the call runs, `tool.end` once it returned or threw.
 * @param toolClass - register.ts's class of the call (`classifyTool`).
 */
export function noteTimingTool($: EngineInterface, event: 'tool.start' | 'tool.end', toolClass: string | undefined) {
  if (T.file === undefined) return
  keep(timingLine(Date.now(), event, timingToolDetail(toolClass)))
  flush($)
}

/**
 * The reply of the running turn showed text: what "a Mirror question → the first line of the answer" is
 * measured to. Only the first text of a turn counts.
 *
 * Called by mirror.ts's `turn.step` hook for each piece of text of the main loop's reply.
 *
 * @param text - The piece of text (only looked at for being more than white space; never kept).
 */
export function noteTimingReplyText($: EngineInterface, text: string) {
  if (T.file === undefined || T.hasReplied || text.trim() === '') return
  T.hasReplied = true
  keep(timingLine(Date.now(), 'reply.first'))
  flush($)
}
