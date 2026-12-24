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
 * arguments, a path, a tool's name as the model gave it, a session id, or what a tool printed: the log
 * goes into the Walkthrough Record.
 *
 * Files: `<state>/timing/turn-<tag>-<turn>[-<k>].tsv`, one a turn (a long turn goes on in further
 * files, so that none grows without end and no line is ever dropped). `<tag>` stands for one
 * walkthrough of this session ({@link timingTag}): `dw timing` reads the files that carry the
 * walkthrough's tag alone, so a session that owned the walkthrough before, and this session's
 * walkthrough before this one, cannot get into the log, however late they write. A file is written
 * whole at each event, and only while this session owns a walkthrough whose folder is there: `dw
 * start` makes the folder and `dw end` moves it into the record. The engine's write makes missing
 * folders, so a write in the instant after `dw end` can leave a folder with that one file behind: the
 * next `dw start` removes it.
 *
 * A turn's lines are kept in memory from its prompt on, and reach the file once this session owns a
 * walkthrough: the turn that runs `dw start` is written from its prompt, not from the moment `dw
 * start` named the owner. Lines that were written into one walkthrough's log are not written into the
 * next one's (a turn that ends a walkthrough and starts another).
 *
 * The functions here are called from the hooks of register.ts and mirror.ts: a plugin has one hook an
 * event, so timing has none of its own.
 */

/** What the Bridge writes into the timing log. */
type TimingEvent =
  | 'prompt'
  | 'turn.start'
  | 'turn.end'
  | 'tool.start'
  | 'tool.end'
  | 'question.asked'
  | 'question.answered'
  | 'reply.first'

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
 * One turn's lines and what was done with them. Each turn has an object of its own: a write that runs
 * after the next turn began still writes this turn's lines under this turn's name.
 */
type Turn = {
  /** The turn's name in its files: the time of its first line and its number in this module's life. */
  name: string
  /** The lines still in memory, oldest first. Full files that were written are let go from the front. */
  lines: string[]
  /** How many full files were let go: the number of the file `lines` starts in. */
  filesDone: number
  /** The walkthrough (its tag) the lines were last written into; `undefined` before the first write. */
  writtenInto: string | undefined
  /** How many of `lines`, counted from the front, that last write held. */
  writtenCount: number
}

/**
 * Whether a typed message from the HUD waits for the first line of its answer.
 * - `none`: no message waits.
 * - `next-request`: a message was handed to the session; the model has not been asked since. Text
 *   that still arrives belongs to a request made before the message.
 * - `armed`: the model was asked again: the next text is the first line of the answer.
 */
type ReplyWait = 'none' | 'next-request' | 'armed'

/** What the module holds between events; starts over on every reload. */
const T = {
  /** A prompt that was submitted and has started no turn yet: its line, and the token of its submission. */
  stagedPrompt: undefined as { token: number; line: string } | undefined,
  /** Tokens handed out so far. */
  promptTokens: 0,
  /** The running turn of the main loop; `undefined` between turns. */
  turn: undefined as Turn | undefined,
  /** Turns begun so far: part of a turn's name, so that two turns of one millisecond never share a file. */
  turns: 0,
  /** See {@link ReplyWait}. */
  reply: 'none' as ReplyWait,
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
 * The tag of one walkthrough of one session in the names of its timing files: FNV-1a (32 bits) of
 * `<session id>\n<generation>`, as eight hex digits.
 *
 * `timing_tag` in scripts/dw computes the same for the walkthrough it starts, and `dw timing` reads
 * the files that carry it. Neither id is written as it is: the log holds times and words of closed
 * lists only. Both are ASCII (a UUID, and `dw start`'s `<seconds>-<pid>-<number>`); a character
 * beyond it would give a tag dw does not compute, and the file would not be read.
 *
 * @param sessionId - The session's id.
 * @param generation - The walkthrough's generation (`bridge/watch.gen`).
 * @returns Eight lower-case hex digits.
 * @example
 * timingTag('sess-15', 'gen-1') // => '4ae12bf2'
 */
export function timingTag(sessionId: string, generation: string): string {
  const text = `${sessionId}\n${generation}`
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index) & 0xff
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** The state folder, as `dw` and register.ts find it. Called by the timing log's writers and by mirror.ts. */
export async function stateHome($: EngineInterface): Promise<string> {
  return (await $.env.get('DW_HOME')) ?? `${(await $.env.get('HOME')) ?? ''}/.local/state/desktop-walkthrough`
}

/** The tag of the walkthrough this session owns, when it keeps a timing log; else `undefined`. */
async function ownedWalkthrough($: EngineInterface, home: string): Promise<string | undefined> {
  try {
    const owner = `${home}/bridge/owner`
    const generation = `${home}/bridge/watch.gen`
    if (
      !(await $.fs.exists(`${home}/timing`)) ||
      !(await $.fs.exists(owner)) ||
      !(await $.fs.exists(generation))
    ) {
      return undefined
    }
    const id = String(await $.fs.read(owner)).trim()
    if (id === '' || id !== (await $.session.id())) return undefined
    return timingTag(id, String(await $.fs.read(generation)).trim())
  } catch {
    return undefined
  }
}

/**
 * Write a turn's lines as they are now, when this session owns a walkthrough that keeps a log.
 *
 * Called after each event of a turn. Never throws, and nobody waits for it: timing must not cost a
 * tool call or hold up the end of a turn. Every file of the lines in memory is written (a turn that
 * ran long before this session owned a walkthrough has several); full files that were written are
 * let go from memory, so a later write holds the unfinished file alone. When the walkthrough is another one than at the last write,
 * the lines that write held are the earlier walkthrough's: they are dropped, not written again.
 */
function flush($: EngineInterface, turn: Turn) {
  T.writing = T.writing
    .then(async () => {
      const home = await stateHome($)
      const tag = await ownedWalkthrough($, home)
      if (tag === undefined) return
      if (turn.writtenInto !== undefined && turn.writtenInto !== tag) {
        turn.lines.splice(0, turn.writtenCount)
        turn.filesDone = 0
        turn.writtenCount = 0
      }
      const lines = [...turn.lines]
      for (let from = 0; from < lines.length; from += FILE_MAX_LINES) {
        const number = turn.filesDone + from / FILE_MAX_LINES
        const name = number === 0 ? `${turn.name}.tsv` : `${turn.name}-${number}.tsv`
        await $.fs.write(
          `${home}/timing/turn-${tag}-${name}`,
          `${lines.slice(from, from + FILE_MAX_LINES).join('\n')}\n`,
        )
        // Said after each file: when a later file's write fails, what is on disk is known as this walkthrough's
        turn.writtenInto = tag
        turn.writtenCount = Math.min(lines.length, from + FILE_MAX_LINES)
      }
      // Full files are on disk: their lines go from memory (the lines added meanwhile stay)
      const fullFiles = Math.floor(lines.length / FILE_MAX_LINES)
      if (fullFiles > 0) {
        turn.lines.splice(0, fullFiles * FILE_MAX_LINES)
        turn.filesDone += fullFiles
        turn.writtenCount -= fullFiles * FILE_MAX_LINES
      }
    })
    .catch(() => undefined)
}

/** Add a line to the running turn and write the turn. Outside a turn nothing is kept. */
function keep($: EngineInterface, line: string) {
  if (T.turn === undefined) return
  T.turn.lines.push(line)
  flush($, T.turn)
}

/**
 * A prompt is being submitted: its line is kept for the turn it starts.
 *
 * Called by register.ts's `prompt.submit` hook before it hands the prompt on, because the turn can
 * start before that call returns: the turn then finds its prompt here.
 *
 * @param at - When the prompt was submitted.
 * @param command - `e.command` of `prompt.submit`.
 * @returns The token of this submission, for {@link dropTimingPrompt}.
 */
export function stageTimingPrompt(at: number, command: { name: string } | undefined): number {
  T.promptTokens += 1
  T.stagedPrompt = {
    token: T.promptTokens,
    line: timingLine(at, 'prompt', isSkillCommand(command) ? 'skill' : ''),
  }
  return T.promptTokens
}

/**
 * A submission started no turn (it was dropped, or it failed): its line goes.
 *
 * Called by register.ts's `prompt.submit` hook. Only the line of that submission is dropped: a prompt
 * whose turn has started was taken by the turn, and a newer submission's line stays.
 *
 * @param token - What {@link stageTimingPrompt} returned for the submission.
 */
export function dropTimingPrompt(token: number) {
  if (T.stagedPrompt?.token === token) T.stagedPrompt = undefined
}

/**
 * A turn of the main loop began: its lines start with the prompt that started it.
 *
 * Called by register.ts's `turn.start` hook, for the main loop only (a subagent's turn is no stretch
 * the user waits through by itself).
 */
export function noteTimingTurnStart($: EngineInterface) {
  const at = Date.now()
  const first = T.stagedPrompt?.line ?? timingLine(at, 'turn.start')
  T.turns += 1
  T.turn = {
    name: `${first.slice(0, first.indexOf('\t'))}-${T.turns}`,
    lines: [],
    filesDone: 0,
    writtenInto: undefined,
    writtenCount: 0,
  }
  if (T.stagedPrompt !== undefined) keep($, T.stagedPrompt.line)
  T.stagedPrompt = undefined
  keep($, timingLine(at, 'turn.start'))
}

/**
 * The turn of the main loop ended. Called by register.ts's `turn.complete` hook.
 *
 * The turn is handed to the write queue as it is and let go at once: the next turn starts with an
 * object of its own, and the end of the turn does not wait for a write.
 */
export function noteTimingTurnEnd($: EngineInterface) {
  // The model was asked after the message and the turn ended without text: the next turn's text is not its answer
  if (T.reply === 'armed') T.reply = 'none'
  if (T.turn === undefined) return
  keep($, timingLine(Date.now(), 'turn.end'))
  T.turn = undefined
}

/**
 * A tool call of the main loop began or ended.
 *
 * Called by register.ts's `tool.run` hook around the call. Outside a turn nothing is kept.
 *
 * @param event - `tool.start` before the call runs, `tool.end` once it returned or threw.
 * @param toolClass - register.ts's class of the call (`classifyTool`).
 */
export function noteTimingTool(
  $: EngineInterface,
  event: 'tool.start' | 'tool.end',
  toolClass: string | undefined,
) {
  keep($, timingLine(Date.now(), event, timingToolDetail(toolClass)))
}

/**
 * A question of the agent is on its way to the chat, or is over (the user answered or closed it).
 *
 * `dw timing` takes the time between the two out of a wait: the user thought, and nobody kept them waiting
 * (issue 261). Called by register.ts's `tool.call` hook around the main loop's `AskUserQuestion`: its
 * `tool.run` comes after the answer, and never for a question that was closed.
 *
 * @param event - `question.asked` before the question shows, `question.answered` once the call returned or threw.
 */
export function noteTimingQuestion($: EngineInterface, event: 'question.asked' | 'question.answered') {
  keep($, timingLine(Date.now(), event))
}

/**
 * A typed message from the HUD is with the session: its answer comes with the model's next request.
 *
 * Called by register.ts for a typed message only (a card's press asks nothing), right before
 * `session.append` or `prompt.submit`. The engine can start a request before either call returns.
 * Text the model is still writing was asked for
 * before the message: it is not the answer ({@link noteTimingRequest}).
 */
export function awaitTimingReply() {
  T.reply = 'next-request'
}

/**
 * The typed message did not reach the session after all (its prompt was dropped or failed): no answer
 * is waited for. Called by register.ts for the delivery that called {@link awaitTimingReply}.
 */
export function forgetTimingReply() {
  T.reply = 'none'
}

/**
 * The model is asked again (a request of the main loop's turn begins): what it writes from here can
 * answer a message that waits. Called by mirror.ts's `turn.step` hook, once a request.
 */
export function noteTimingRequest() {
  if (T.reply === 'next-request') T.reply = 'armed'
}

/**
 * The reply showed text: when a message from the HUD waits for its answer and the model was asked
 * since, this is the first line of it ("a Mirror question → the first line of the answer" is measured
 * to here).
 *
 * Called by mirror.ts's `turn.step` hook for each piece of text of the main loop's reply.
 *
 * @param text - The piece of text (only looked at for being more than white space; never kept).
 */
export function noteTimingReplyText($: EngineInterface, text: string) {
  if (T.reply !== 'armed' || T.turn === undefined || text.trim() === '') return
  T.reply = 'none'
  keep($, timingLine(Date.now(), 'reply.first'))
}
