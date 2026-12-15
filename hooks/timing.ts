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
 * Files: `<state>/timing/turn-<tag>-<ms>[-<k>].tsv`, one a turn (a long turn goes on in further files,
 * so that none grows without end and no line is ever dropped). `<tag>` is this session's
 * ({@link timingTag}): `dw timing` reads the files of the walkthrough's owner alone, so a session that
 * owned the walkthrough before cannot get into the log of the next one, however late it writes. A file
 * is written whole at each event, and only while this session owns a walkthrough whose folder is there:
 * `dw start` makes the folder and `dw end` moves it into the record. The engine's write makes missing
 * folders, so a write that runs in the instant after `dw end` looked can leave a folder with that one
 * file behind: the next `dw start` removes what it finds before it begins its own log. A turn's events
 * are kept in memory from its prompt on, and reach the file once this session owns the walkthrough: the
 * turn that runs `dw start` is written from its prompt, not from the moment `dw start` named the owner.
 *
 * The functions here are called from the hooks of register.ts and mirror.ts: a plugin has one hook an
 * event, so timing has none of its own.
 */

/** What the Bridge writes into the timing log. */
type TimingEvent = 'prompt' | 'turn.start' | 'turn.end' | 'tool.start' | 'tool.end' | 'reply.first'

/**
 * The detail of an event: `skill` on the prompt that ran `/desktop-walkthrough`; for a tool call
 * what kind it is (`classifyTool` in register.ts: work on the skill itself, a wait, anything else).
 */
type TimingDetail = '' | 'skill' | 'waiting' | 'other'

/** The slash command that starts or resumes a walkthrough, as `prompt.submit` names it. */
const SKILL_COMMAND = 'desktop-walkthrough'

/** A file of a turn holds this many lines; the turn then goes on in the next file. */
const FILE_MAX_LINES = 1000

/**
 * One file of a turn: the time of the turn's first line, the end of the file's name (`<ms>.tsv`, then
 * `<ms>-1.tsv`…) and its lines, oldest first. Never shared with another turn.
 */
type TurnFile = { turn: string; name: string; lines: string[] }

/** The running turn's lines, and what is needed to write them; starts over on every reload. */
const T = {
  /** The line of a prompt that was submitted and has started no turn yet. */
  stagedPrompt: undefined as string | undefined,
  /** The file the running turn writes now; `undefined` between turns. */
  file: undefined as TurnFile | undefined,
  /** How many files the running turn has filled before this one. */
  filled: 0,
  /** True from the delivery of a message sent from the HUD until the first text of the reply to it. */
  awaitsReply: false,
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

/**
 * The tag of a session in the names of its timing files: FNV-1a (32 bits) of the id, as eight hex digits.
 *
 * `timing_tag` in scripts/dw computes the same for the owner, and `dw timing` reads the files that carry
 * it. The id itself is not written: the log holds times and words of closed lists only. An id is ASCII
 * (a UUID); a character beyond it would give a tag dw does not compute, and the file would not be read.
 *
 * @param sessionId - The session's id.
 * @returns Eight lower-case hex digits.
 * @example
 * timingTag('sess-15') // => '74b4e85c'
 */
export function timingTag(sessionId: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < sessionId.length; index++) {
    hash ^= sessionId.charCodeAt(index) & 0xff
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** The state folder, as `dw` and register.ts find it. */
async function stateHome($: EngineInterface): Promise<string> {
  return (await $.env.get('DW_HOME')) ?? `${(await $.env.get('HOME')) ?? ''}/.local/state/desktop-walkthrough`
}

/** This session's id when it owns the walkthrough and the walkthrough keeps a timing log; else `undefined`. */
async function owningSession($: EngineInterface, home: string): Promise<string | undefined> {
  try {
    const owner = `${home}/bridge/owner`
    if (!(await $.fs.exists(`${home}/timing`)) || !(await $.fs.exists(owner))) return undefined
    const id = String(await $.fs.read(owner)).trim()
    return id !== '' && id === (await $.session.id()) ? id : undefined
  } catch {
    return undefined
  }
}

/**
 * Write a file of a turn as it is now, when this session owns a walkthrough that keeps a log.
 *
 * Called after each event of a turn. The name and the text are taken here, at once: a write that
 * runs later (they run one after the other) still writes this turn's lines under this turn's name,
 * whatever the next turn has begun meanwhile. Never throws, and nobody waits for it: timing must not
 * cost a tool call or hold up the end of a turn.
 */
function flush($: EngineInterface, file: TurnFile | undefined = T.file) {
  if (file === undefined || file.lines.length === 0) return
  const name = file.name
  const text = `${file.lines.join('\n')}\n`
  T.writing = T.writing
    .then(async () => {
      const home = await stateHome($)
      const sessionId = await owningSession($, home)
      if (sessionId === undefined) return
      await $.fs.write(`${home}/timing/turn-${timingTag(sessionId)}-${name}`, text)
    })
    .catch(() => undefined)
}

/** Add a line to the running turn; a file that is full is written and the turn goes on in the next one. */
function keep($: EngineInterface, line: string) {
  if (T.file === undefined) return
  T.file.lines.push(line)
  flush($)
  if (T.file.lines.length >= FILE_MAX_LINES) {
    T.filled += 1
    // The turn's first file ends in <ms>.tsv; the further ones add their number: <ms>-1.tsv
    T.file = { turn: T.file.turn, name: `${T.file.turn}-${T.filled}.tsv`, lines: [] }
  }
}

/**
 * A prompt is being submitted: its line is kept for the turn it starts.
 *
 * Called by register.ts's `prompt.submit` hook before it hands the prompt on, because the turn can
 * start before that call returns: the turn then finds its prompt here.
 *
 * @param at - When the prompt was submitted.
 * @param command - `e.command` of `prompt.submit`.
 */
export function stageTimingPrompt(at: number, command: { name: string } | undefined) {
  T.stagedPrompt = timingLine(at, 'prompt', isSkillCommand(command) ? 'skill' : '')
}

/**
 * The prompt that was staged started no turn (it was dropped): its line goes.
 *
 * Called by register.ts's `prompt.submit` hook once the prompt was refused. A prompt whose turn has
 * started already was taken by that turn, and nothing is left to drop.
 */
export function dropTimingPrompt() {
  T.stagedPrompt = undefined
}

/**
 * A turn of the main loop began: its lines start with the prompt that started it.
 *
 * Called by register.ts's `turn.start` hook, for the main loop only (a subagent's turn is no stretch
 * the user waits through by itself).
 */
export function noteTimingTurnStart($: EngineInterface) {
  const at = Date.now()
  // Named after the prompt's time, or the turn's own start: one file a turn, no two alike in a session
  const first = T.stagedPrompt ?? timingLine(at, 'turn.start')
  const turn = first.slice(0, first.indexOf('\t'))
  T.file = { turn, name: `${turn}.tsv`, lines: [] }
  T.filled = 0
  if (T.stagedPrompt !== undefined) keep($, T.stagedPrompt)
  T.stagedPrompt = undefined
  keep($, timingLine(at, 'turn.start'))
}

/**
 * The turn of the main loop ended. Called by register.ts's `turn.complete` hook.
 *
 * The turn's file is handed to the write queue as it is and let go at once: the next turn starts with
 * a file of its own, and the end of the turn does not wait for a write.
 */
export function noteTimingTurnEnd($: EngineInterface) {
  // A message whose turn ended without text got no first line: the next turn's text is not its answer
  T.awaitsReply = false
  if (T.file === undefined) return
  keep($, timingLine(Date.now(), 'turn.end'))
  T.file = undefined
  T.filled = 0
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
  keep($, timingLine(Date.now(), event, timingToolDetail(toolClass)))
}

/**
 * A message the user sent from the HUD reached the session: the reply to it is what comes next.
 *
 * Called by register.ts right before a typed message from the inbox is handed to the session
 * (appended to the running turn, or submitted as a prompt: the turn it starts can write text before
 * that call returns). Text the model was writing before it came is not its answer; only text after
 * this counts ({@link noteTimingReplyText}).
 */
export function armTimingReply() {
  T.awaitsReply = true
}

/** The message could not be handed to the session: no reply is waited for. Called by register.ts when the delivery failed. */
export function disarmTimingReply() {
  T.awaitsReply = false
}

/**
 * The reply showed text: when a message from the HUD waits for its answer, this is the first line of
 * it ("a Mirror question → the first line of the answer" is measured to here).
 *
 * Called by mirror.ts's `turn.step` hook for each piece of text of the main loop's reply.
 *
 * @param text - The piece of text (only looked at for being more than white space; never kept).
 */
export function noteTimingReplyText($: EngineInterface, text: string) {
  if (T.file === undefined || !isFirstLineOfAnswer(T.awaitsReply, text)) return
  T.awaitsReply = false
  keep($, timingLine(Date.now(), 'reply.first'))
}

/**
 * Whether a piece of the reply's text is the first line of the answer to a message from the HUD.
 *
 * @param awaitsReply - True from the delivery of such a message until its answer began.
 * @param text - The piece of text.
 * @returns True for the first text that is more than white space after a delivery; false for text
 *   the model wrote with no message waiting (before the question came, or after its answer began).
 * @example
 * isFirstLineOfAnswer(false, 'Reading the file.') // => false: nobody asked yet
 * isFirstLineOfAnswer(true, '  \n')               // => false: nothing to read
 * isFirstLineOfAnswer(true, 'The answer is…')     // => true
 */
export function isFirstLineOfAnswer(awaitsReply: boolean, text: string): boolean {
  return awaitsReply && text.trim() !== ''
}
