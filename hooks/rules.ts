/**
 * The Rules message for a Walkthrough (issue 101).
 *
 * An agent might skip a Rule file or see only a preview of a command's output. The Bridge hands
 * it every file in one message at startup and after compaction. hooks/register.ts reads the files
 * and calls this module to build the message and explain why a command has to wait.
 */

/** One line of `scripts/rules`: a rule file, by the name the message gives it. */
export interface RuleFile {
  /** Short name: the message's `===== <name>: <path> =====` line, and `dw rules <name>`. */
  name: string
  /** The path as the list writes it: of the plugin's folder, or under `~`. */
  path: string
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
 * that lost the waiting message).
 */
export type RulesWhy = 'start' | 'before acting' | 'compaction' | 'lost'

/**
 * Where the rules of a session stand.
 *
 * `none`: not handed over, or its context was compacted since. `handed`: the message is appended and waits for the
 * model's next request. `in force`: a request was sent after the append, so the model has the message.
 */
export type RulesState = 'none' | 'handed' | 'in force'

/** The Bridge writes the latest Hand-over to `bridge/rules.json` for `dw` and the checks. */
export interface RulesRecord {
  /** The session the message was handed to. */
  session: string
  state: Exclude<RulesState, 'none'>
  /** When the message was handed over, in milliseconds. */
  at: number
  why: RulesWhy
  files: { name: string; chars: number }[]
  missing: string[]
  /** The Bridge looks up this Row in the conversation to check whether a request carried it. */
  row?: string
  /** The plugin's folder the Bridge was loaded from: one for each version. A version from before issue 223 names none. */
  root?: string
}

/**
 * How the rules message of the plugin in one folder begins.
 *
 * Each version has a folder of its own, and all their messages have one row name (issue 223): by this line the Bridge
 * tells its own message from an earlier version's that a rewind left in the conversation. Called by
 * {@link rulesMessage} and by rulesRecord.ts, when it looks the row up by its name.
 *
 * @param pluginRoot - The plugin's folder, absolute.
 * @returns The first two sentences of the message: the words after the folder tell `/p/demo` from `/p/demo.v2`.
 *
 * @example
 * rulesMessageStart('/p/0.21.2')
 * // => '[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin in /p/0.21.2. They are in force now.'
 */
export function rulesMessageStart(pluginRoot: string): string {
  return `[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin in ${pluginRoot}. They are in force now.`
}

/** After this many failed hand-overs in a row the commands that act are run again, with {@link rulesFailedLine}. */
export const RULES_FAILURE_LIMIT = 3

/**
 * Read `scripts/rules` when the Bridge prepares the Rules message.
 *
 * @param list - Each line gives a name and a path. A `#` starts a comment.
 * @returns The rule files in the list's order. A line without a path is passed over.
 *
 * @example
 * parseRulesList('skill SKILL.md\nhud references/hud.md\n')
 * // => [{ name: 'skill', path: 'SKILL.md' }, { name: 'hud', path: 'references/hud.md' }]
 */
export function parseRulesList(list: string): RuleFile[] {
  const files: RuleFile[] = []
  for (const line of list.split('\n')) {
    const [name, path] = line.replace(/#.*$/, '').trim().split(/\s+/)
    // Skip comments, blank lines and names without a path.
    if (!name || !path) continue
    files.push({ name, path })
  }
  return files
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
 * A rule file's text with the plugin's folder written out.
 *
 * Claude Code fills the variable in only where it reads the text itself (the skill, when it is invoked). The Rules
 * message reaches the agent as it is, and the folder changes with every version (issue 223). Called by register.ts's
 * `composeRules`.
 *
 * @param text - The file's text.
 * @param pluginRoot - The plugin's folder, absolute.
 * @returns The text with every `${CLAUDE_PLUGIN_ROOT}` replaced by the folder.
 *
 * @example
 * nameFolder('`DW` is `${CLAUDE_PLUGIN_ROOT}/scripts/dw`', '/p/0.21.2') // => '`DW` is `/p/0.21.2/scripts/dw`'
 */
export function nameFolder(text: string, pluginRoot: string): string {
  return text.split('${CLAUDE_PLUGIN_ROOT}').join(pluginRoot)
}

/**
 * Build the message that hands the rules over.
 *
 * Every file is in it whole, under a line that names it, between a first and a last line of the plugin's own. A
 * file that could not be read is named where it would stand and in the first line, so the agent knows what it did
 * not get and is not told that it has everything.
 *
 * @param texts - The files in the list's order, each with its text (undefined when it could not be read).
 * @param pluginRoot - The plugin's folder, absolute: the message says which version hands it over.
 * @returns The message, the files it holds and the names of those it misses.
 *
 * @example
 * rulesMessage([{ file: { name: 'hud', path: 'references/hud.md' }, text: '# The HUD\n' }], '/p/0.21.2').text
 * // => '[desktop-walkthrough] The rules of this walkthrough, …\n\n===== hud: references/hud.md =====\n# The HUD\n\n[desktop-walkthrough] End of the rules: 1 file.'
 */
export function rulesMessage(texts: readonly RuleText[], pluginRoot: string): RulesMessage {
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
  parts.push(
    `[desktop-walkthrough] End of the rules: ${files.length} ${files.length === 1 ? 'file' : 'files'}.`,
  )
  // The first line says what the message holds: every file, or every file but those it names as missing
  const holds =
    missing.length === 0
      ? 'Every rule file is in this message: read none of them again.'
      : `${missing.length} rule ${missing.length === 1 ? 'file' : 'files'} could not be read and ${missing.length === 1 ? 'is' : 'are'} named below as missing (${missing.join(', ')}); every other rule file is in this message: read none of those again.`
  parts.unshift(`${rulesMessageStart(pluginRoot)} ${holds}`)
  return { text: parts.join('\n\n'), files, missing }
}

/** True for a value that is one entry of a record's `files`. */
function isFileEntry(value: unknown): value is RulesRecord['files'][number] {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    'chars' in value &&
    typeof value.name === 'string' &&
    typeof value.chars === 'number'
  )
}

/** True for a value that is a {@link RulesWhy}. */
function isRulesWhy(value: unknown): value is RulesWhy {
  return value === 'start' || value === 'before acting' || value === 'compaction' || value === 'lost'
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
    missing:
      'missing' in value && Array.isArray(value.missing)
        ? value.missing.filter((name) => typeof name === 'string')
        : [],
    ...('row' in value && typeof value.row === 'string' ? { row: value.row } : {}),
    ...('root' in value && typeof value.root === 'string' ? { root: value.root } : {}),
  }
}

/**
 * The answer to a command that acts and is held: the rules were handed over just now, or wait for the next request.
 *
 * @param plugin - The plugin's name in Claude Code.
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
 * @param isInAFile - The start stands in a file that the call writes and runs: the line then says how to go on.
 * @returns The line.
 *
 * @example
 * rulesOwnCallLine('desktop-walkthrough')
 * // => 'desktop-walkthrough: start the walkthrough in a call of its own (the plugin hands you its rules right after it), then act.'
 */
export function rulesOwnCallLine(plugin: string, isInAFile = false): string {
  const line = `${plugin}: start the walkthrough in a call of its own (the plugin hands you its rules right after it), then act.`
  return isInAFile
    ? `${line} The start stands in a file this call writes. When nothing starts for real (a test, a note), write the file in one call and use it in the next. A script that starts a walkthrough and acts gets no rules: run dw go by itself.`
    : line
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
 * The answer to a command that acts once the hand-over failed {@link RULES_FAILURE_LIMIT} times in a row: the agent
 * is told to read the rules itself, and the commands that act are run from then on.
 *
 * It names `dw` by the loaded folder: after `/reload-plugins` the conversation's `$DW` can still be an older version's,
 * which prints that version's rules (issue 223).
 *
 * @param plugin - The plugin's name.
 * @param reason - Why the last hand-over failed.
 * @param pluginRoot - The plugin's folder, absolute.
 * @returns The line.
 *
 * @example
 * rulesFailedLine('desktop-walkthrough', 'session.append denied: busy', '/p/0.21.2')
 * // => 'desktop-walkthrough: the plugin could not hand you the rules (session.append denied: busy). Run "/p/0.21.2/scripts/dw" rules, then "/p/0.21.2/scripts/dw" rules <name> for each file it lists, then go on.'
 */
export function rulesFailedLine(plugin: string, reason: string, pluginRoot: string): string {
  const dw = `"${pluginRoot}/scripts/dw"`
  return `${plugin}: the plugin could not hand you the rules (${reason}). Run ${dw} rules, then ${dw} rules <name> for each file it lists, then go on.`
}
