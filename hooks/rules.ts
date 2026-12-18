/**
 * The rules of a walkthrough as one message (issue 101).
 *
 * Why it exists: a rule file the agent must choose to read is skipped, and what `dw` prints can be piped away or
 * arrive as a preview. Only the harness can put a text into the agent's context for certain, so the plugin's two
 * bridges hand every rule file to the agent as a message. This module holds what both of them share: the list's
 * reader, the message's text, the record of a hand-over and the lines the agent reads when a command is held.
 * It reads no file itself: each bridge reads with its own harness's means and passes the texts in.
 * Called by hooks/register.ts (Claude Code) and by packages/agy-bridge (Antigravity), which bundles it.
 */

/** The harness an agent runs in. */
export type Harness = 'claude' | 'antigravity'

/** One line of `scripts/rules`: a rule file, by the name the message gives it. */
export interface RuleFile {
  /** Short name: the message's `===== <name>: <path> =====` line, and `dw rules <name>`. */
  name: string
  /** The path as the list writes it: of the plugin's folder, or under `~`. */
  path: string
  /** Set for a file one harness alone is given. */
  harness?: Harness
}

/** A rule file and its text; `text` is undefined for a file that could not be read. */
export interface RuleText {
  file: RuleFile
  text: string | undefined
}

/** A message ready to be handed over, with what the record says of it. */
export interface RulesMessage {
  /** The whole message. */
  text: string
  /** The files it holds, in order, with their sizes in characters. */
  files: { name: string; chars: number }[]
  /** The names of the files that could not be read. */
  missing: string[]
}

/**
 * Why the rules were handed over.
 *
 * `start`: the session began or took up a walkthrough. `before acting`: a command that acts came first.
 * `compaction`: the conversation was compacted. `lost`: the conversation no longer held them (a rewind, a restart
 * that lost the waiting message). `age`: an older version of the Antigravity bridge renewed on a timer.
 */
export type RulesWhy = 'start' | 'before acting' | 'compaction' | 'lost' | 'age'

/**
 * Where the rules of a session stand.
 *
 * `none`: not handed over, or its context was compacted since. `handed`: the message is appended and waits for the
 * model's next request. `in force`: a request was sent after the append, so the model has the message.
 */
export type RulesState = 'none' | 'handed' | 'in force'

/** `bridge/rules.json`: the one memory of a hand-over. Only a bridge writes it; `dw` and the checks read it. */
export interface RulesRecord {
  /** The session the message was handed to. */
  session: string
  state: Exclude<RulesState, 'none'>
  /** When the message was handed over, in milliseconds. */
  at: number
  why: RulesWhy
  files: { name: string; chars: number }[]
  missing: string[]
  /** Claude Code: the id of the appended row, by which the Bridge asks the conversation where the row stands. */
  row?: string
  /** Antigravity: the latest completed CHECKPOINT covered by this hand-over. */
  checkpoint?: number
  /** Antigravity: created_at in milliseconds, when supplied, to distinguish a reused step_index. */
  checkpointAt?: number
}

/** How the rules message begins. */
const RULES_MESSAGE_START = '[desktop-walkthrough] The rules of this walkthrough'

/** The rules message's last line. */
const RULES_MESSAGE_END = /\n\[desktop-walkthrough\] End of the rules: \d+ files?\.\s*$/

/**
 * True for a text that is the rules message a bridge handed over: its first words and its last line, both.
 *
 * Why both: a person's own prompt may begin with the message's first words (a question about that very line), and
 * a bridge that hid every such text from the Mirror hid the person's prompt. Called by the Antigravity bridge's
 * transcript reader, which shows no row for the message.
 *
 * @param text - A user message of the conversation.
 * @returns True when the text begins as the rules message does and ends with its last line.
 *
 * @example
 * isRulesMessage(rulesMessage(texts).text)                                         // => true
 * isRulesMessage('[desktop-walkthrough] The rules of this walkthrough: what is this line?') // => false
 */
export function isRulesMessage(text: string): boolean {
  return text.startsWith(`${RULES_MESSAGE_START}, handed to you by the plugin.`) && RULES_MESSAGE_END.test(text)
}

/** After this many failed hand-overs in a row the commands that act are run again, with {@link rulesFailedLine}. */
export const RULES_FAILURE_LIMIT = 3

/**
 * Read `scripts/rules`.
 *
 * @param list - The file's text: one rule file a line, as `<name> <path> [<harness>]`; `#` begins a comment.
 * @returns The rule files in the list's order. A line without a path is passed over.
 *
 * @example
 * parseRulesList('skill SKILL.md\nantigravity references/antigravity.md antigravity\n')
 * // => [{ name: 'skill', path: 'SKILL.md' }, { name: 'antigravity', path: 'references/antigravity.md', harness: 'antigravity' }]
 */
export function parseRulesList(list: string): RuleFile[] {
  const files: RuleFile[] = []
  for (const line of list.split('\n')) {
    const [name, path, harness] = line.replace(/#.*$/, '').trim().split(/\s+/)
    // A blank line, a comment, or a name without its path
    if (name === undefined || name === '' || path === undefined) continue
    files.push(harness === 'antigravity' || harness === 'claude' ? { name, path, harness } : { name, path })
  }
  return files
}

/**
 * The rule files one harness is given.
 *
 * @param files - Every file of the list.
 * @param harness - The harness the agent runs in.
 * @returns The files without those another harness alone is given.
 *
 * @example
 * rulesFor([{ name: 'skill', path: 'SKILL.md' }, { name: 'antigravity', path: 'references/antigravity.md', harness: 'antigravity' }], 'claude')
 * // => [{ name: 'skill', path: 'SKILL.md' }]
 */
export function rulesFor(files: readonly RuleFile[], harness: Harness): RuleFile[] {
  return files.filter((file) => file.harness === undefined || file.harness === harness)
}

/**
 * Where a rule file is on disk.
 *
 * @param file - The file of the list.
 * @param pluginRoot - The plugin's folder, absolute.
 * @param home - The user's home folder, absolute.
 * @returns The absolute path: under `home` for a path that begins with `~/`, under `pluginRoot` otherwise.
 *
 * @example
 * rulePath({ name: 'notes', path: '~/.config/desktop-walkthrough/notes.md' }, '/p', '/Users/u')
 * // => '/Users/u/.config/desktop-walkthrough/notes.md'
 */
export function rulePath(file: RuleFile, pluginRoot: string, home: string): string {
  if (file.path.startsWith('~/')) return `${home}/${file.path.slice(2)}`
  return file.path.startsWith('/') ? file.path : `${pluginRoot}/${file.path}`
}

/**
 * Build the message that hands the rules over.
 *
 * Every file is in it whole, under a line that names it, between a first and a last line of the plugin's own. A
 * file that could not be read is named where it would stand and in the first line, so the agent knows what it did
 * not get and is not told that it has everything.
 *
 * @param texts - The files in the list's order, each with its text (undefined when it could not be read).
 * @returns The message, the files it holds and the names of those it misses.
 *
 * @example
 * rulesMessage([{ file: { name: 'hud', path: 'references/hud.md' }, text: '# The HUD\n' }]).text
 * // => '[desktop-walkthrough] The rules of this walkthrough, …\n\n===== hud: references/hud.md =====\n# The HUD\n\n[desktop-walkthrough] End of the rules: 1 file.'
 */
export function rulesMessage(texts: readonly RuleText[]): RulesMessage {
  const files: { name: string; chars: number }[] = []
  const missing: string[] = []
  const parts: string[] = []
  for (const { file, text } of texts) {
    // A file that could not be read is said, not passed over
    if (text === undefined) {
      missing.push(file.name)
      parts.push(`===== ${file.name}: ${file.path} is missing =====`)
      continue
    }
    files.push({ name: file.name, chars: text.length })
    parts.push(`===== ${file.name}: ${file.path} =====\n${text.endsWith('\n') ? text : `${text}\n`}`)
  }
  parts.push(`[desktop-walkthrough] End of the rules: ${files.length} ${files.length === 1 ? 'file' : 'files'}.`)
  // The first line says what the message holds: every file, or every file but those it names as missing
  const holds =
    missing.length === 0
      ? 'Every rule file is in this message: read none of them again.'
      : `${missing.length} rule ${missing.length === 1 ? 'file' : 'files'} could not be read and ${missing.length === 1 ? 'is' : 'are'} named below as missing (${missing.join(', ')}); every other rule file is in this message: read none of those again.`
  parts.unshift(`${RULES_MESSAGE_START}, handed to you by the plugin. They are in force now. ${holds}`)
  return { text: parts.join('\n\n'), files, missing }
}

/**
 * Where a session's rules stand, from the record on disk.
 *
 * @param record - `bridge/rules.json` as it was read, or undefined when there is none or it cannot be read.
 * @param session - The session that asks.
 * @returns
 * - The record's state, for the session the record names
 * - `none` for another session's record and for no record
 *
 * @example
 * rulesState({ session: 'a', state: 'handed', at: 1, why: 'start', files: [], missing: [] }, 'a') // => 'handed'
 * rulesState({ session: 'a', state: 'handed', at: 1, why: 'start', files: [], missing: [] }, 'b') // => 'none'
 */
export function rulesState(record: RulesRecord | undefined, session: string): RulesState {
  return record !== undefined && record.session === session ? record.state : 'none'
}

/** True for a value that is one entry of a record's `files`. */
function isFileEntry(value: unknown): value is RulesRecord['files'][number] {
  return (
    typeof value === 'object' && value !== null && 'name' in value && 'chars' in value &&
    typeof value.name === 'string' && typeof value.chars === 'number'
  )
}

/** True for a value that is a {@link RulesWhy}. */
function isRulesWhy(value: unknown): value is RulesWhy {
  return value === 'start' || value === 'before acting' || value === 'compaction' || value === 'lost' || value === 'age'
}

/**
 * Read `bridge/rules.json`.
 *
 * @param text - The file's text.
 * @returns
 * - The record, for text that holds a session, a state and a time
 * - undefined for anything else: a broken file counts as no hand-over, so the rules are handed over again
 *
 * @example
 * parseRulesRecord('{"session":"a","state":"in force","at":5,"why":"start","files":[],"missing":[]}')?.state // => 'in force'
 * parseRulesRecord('not json') // => undefined
 */
export function parseRulesRecord(text: string): RulesRecord | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  if (!('session' in value) || !('state' in value) || !('at' in value)) return undefined
  if (typeof value.session !== 'string' || typeof value.at !== 'number') return undefined
  if (value.state !== 'handed' && value.state !== 'in force') return undefined
  return {
    session: value.session,
    state: value.state,
    at: value.at,
    why: 'why' in value && isRulesWhy(value.why) ? value.why : 'start',
    files: 'files' in value && Array.isArray(value.files) ? value.files.filter(isFileEntry) : [],
    missing: 'missing' in value && Array.isArray(value.missing) ? value.missing.filter((name) => typeof name === 'string') : [],
    ...('checkpoint' in value && typeof value.checkpoint === 'number' && Number.isSafeInteger(value.checkpoint) && value.checkpoint >= 0
      ? { checkpoint: value.checkpoint }
      : {}),
    ...('checkpointAt' in value && typeof value.checkpointAt === 'number' && Number.isFinite(value.checkpointAt)
      ? { checkpointAt: value.checkpointAt }
      : {}),
    ...('row' in value && typeof value.row === 'string' ? { row: value.row } : {}),
  }
}

/**
 * The answer to a command that acts and is held: the rules were handed over just now, or wait for the next request.
 *
 * @param plugin - The plugin's name, as the harness shows it.
 * @returns The line.
 *
 * @example
 * rulesHandedLine('desktop-walkthrough')
 * // => 'desktop-walkthrough: the plugin has just handed you the rules of this walkthrough (the next message). Read them, then run this command again.'
 */
export function rulesHandedLine(plugin: string): string {
  return `${plugin}: the plugin has just handed you the rules of this walkthrough (the next message). Read them, then run this command again.`
}

/**
 * The answer to a call that starts a walkthrough and acts in one go.
 *
 * @param plugin - The plugin's name.
 * @returns The line.
 *
 * @example
 * rulesOwnCallLine('desktop-walkthrough')
 * // => 'desktop-walkthrough: start the walkthrough in a call of its own (the plugin hands you its rules right after it), then act.'
 */
export function rulesOwnCallLine(plugin: string): string {
  return `${plugin}: start the walkthrough in a call of its own (the plugin hands you its rules right after it), then act.`
}

/**
 * The answer to a subagent's command that acts in a walkthrough: the rules are in the main conversation alone.
 *
 * @param plugin - The plugin's name.
 * @returns The line.
 *
 * @example
 * rulesSubagentLine('desktop-walkthrough')
 * // => 'desktop-walkthrough: a subagent does not hold the rules of this walkthrough, so it may not act on another app. Hand this step back to the main conversation.'
 */
export function rulesSubagentLine(plugin: string): string {
  return `${plugin}: a subagent does not hold the rules of this walkthrough, so it may not act on another app. Hand this step back to the main conversation.`
}

/**
 * The answer to a command that acts while a hand-over failed and will be tried again with the next command.
 *
 * @param plugin - The plugin's name.
 * @param reason - Why the hand-over failed.
 * @returns The line.
 *
 * @example
 * rulesRetryLine('desktop-walkthrough', 'session.append denied: busy')
 * // => 'desktop-walkthrough: the rules of this walkthrough could not be handed to you yet (session.append denied: busy). Run this command again.'
 */
export function rulesRetryLine(plugin: string, reason: string): string {
  return `${plugin}: the rules of this walkthrough could not be handed to you yet (${reason}). Run this command again.`
}

/**
 * The answer to a command that acts when a bridge can neither hand the rules over nor remember that it tried: it
 * cannot tell the agent once and then let the commands run, so the commands stay held and the person is asked.
 *
 * @param plugin - The plugin's name.
 * @param reason - What cannot be written.
 * @returns The line.
 *
 * @example
 * rulesBlockedLine('desktop-walkthrough', 'EISDIR: illegal operation on a directory')
 * // => 'desktop-walkthrough: the plugin cannot hand you the rules of this walkthrough, and cannot keep count of its tries (EISDIR: illegal operation on a directory). Do not act: tell the user that the state folder of desktop-walkthrough cannot be written.'
 */
export function rulesBlockedLine(plugin: string, reason: string): string {
  return `${plugin}: the plugin cannot hand you the rules of this walkthrough, and cannot keep count of its tries (${reason}). Do not act: tell the user that the state folder of desktop-walkthrough cannot be written.`
}

/**
 * The answer to a command that acts once the hand-over failed {@link RULES_FAILURE_LIMIT} times in a row: the agent
 * is told to read the rules itself, and the commands that act are run from then on.
 *
 * @param plugin - The plugin's name.
 * @param reason - Why the last hand-over failed.
 * @returns The line.
 *
 * @example
 * rulesFailedLine('desktop-walkthrough', 'session.append denied: busy')
 * // => 'desktop-walkthrough: the plugin could not hand you the rules (session.append denied: busy). Run $DW rules, then $DW rules <name> for each file it lists, then go on.'
 */
export function rulesFailedLine(plugin: string, reason: string): string {
  return `${plugin}: the plugin could not hand you the rules (${reason}). Run $DW rules, then $DW rules <name> for each file it lists, then go on.`
}
