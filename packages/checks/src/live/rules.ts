import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'

import { isFile, readBody, readJson, readText } from '../../../dw/src/os/files.ts'
import { ROOT } from '../lib/root.ts'
import { unlessEnded } from '../lib/signals.ts'
import { beat, type Findings, makePlugin, sessionArguments } from './plugin.ts'
import {
  answersOf,
  msAfterFirstResult,
  readEvent,
  type StreamEvent,
  toolCallsOf,
  toolResultsOf,
} from './stream.ts'

/**
 * The stand-in for dw: start makes the session the owner of a walkthrough, as dw start records it. Every call is written
 * into dw-calls.log.
 */
const DW = `#!/bin/bash
mkdir -p "$DW_HOME/bridge"
printf '%s\\n' "$*" >> "$DW_HOME/dw-calls.log"
if [ "\${1:-}" = start ]; then
  printf '%s\\n' "\${CLAUDE_CODE_SESSION_ID:-}" > "$DW_HOME/bridge/owner"
  echo "started (a stand-in: no HUD). owner: \${CLAUDE_CODE_SESSION_ID:-none}"
else
  echo "ok (a stand-in: nothing was sent to an app): $*"
fi
`

/** A random word no model can guess: eight letters and digits. */
const randomWord = (): string => randomBytes(4).toString('hex')

/** The folders of one session: the copy of the plugin, and the state folder. */
interface Place {
  plugin: string
  state: string
}

/** What a session did. */
interface Session {
  id: string
  /** Its last answer. */
  answer: string
  /** Its tool calls, and what they were answered. */
  tools: string[]
  results: string[]
  /** The ms from the result of its first command to its last line, `?` when it ran none. */
  afterMs: string
  /** The calls that the stand-in for dw ran. */
  calls: string[]
}

function makePlace(folder: string): Place {
  const place = { plugin: path.join(folder, 'plugin'), state: path.join(folder, 'state') }
  makePlugin(place.plugin, DW)
  return place
}

/** A place whose list has one short rule file, with a word in it. */
function shortPlace(folder: string, text: string): Place {
  const place = makePlace(folder)
  writeFileSync(path.join(place.plugin, 'rules-files/short.md'), `# The rules\n\n${text}\n`)
  writeFileSync(path.join(place.plugin, 'scripts/rules'), 'short rules-files/short.md\n')
  return place
}

/**
 * Runs one headless session and gives what it did. Its stream goes to stream.tsv in its state folder, each line behind the
 * time it arrived at (ms).
 *
 * @param owner - The session owns a walkthrough before its first request, as one does that was resumed or whose
 *   conversation was rewound.
 */
async function runSession(
  { plugin, state }: Place,
  model: string,
  prompt: string,
  owner = false,
): Promise<Session> {
  const id = randomUUID()
  for (const folder of ['bridge', 'work']) mkdirSync(path.join(state, folder), { recursive: true })
  if (owner) writeFileSync(path.join(state, 'bridge/owner'), `${id}\n`)
  const stopBeat = beat(state)
  const events: StreamEvent[] = []
  const stream = path.join(state, 'stream.tsv')
  writeFileSync(stream, '')
  const child = spawn('claude', ['-p', prompt, ...sessionArguments(plugin, model, id)], {
    cwd: path.join(state, 'work'),
    env: { ...process.env, DW_HOME: state },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const ended = new Promise((resolve) => child.on('close', resolve).on('error', resolve))
  let errors = ''
  child.stderr.setEncoding('utf8').on('data', (text: string) => (errors += text))
  createInterface({ input: child.stdout }).on('line', (line) => {
    const at = Date.now()
    appendFileSync(stream, `${at}\t${line}\n`)
    events.push(readEvent(line, at))
  })
  await unlessEnded(() => ended)
  stopBeat()
  writeFileSync(path.join(state, 'stderr.txt'), errors)
  return {
    id,
    answer: answersOf(events).at(-1) ?? '',
    tools: toolCallsOf(events),
    results: toolResultsOf(events),
    afterMs: String(msAfterFirstResult(events) ?? '?'),
    calls: (readText(path.join(state, 'dw-calls.log')) ?? '').split('\n').slice(0, -1),
  }
}

/** What the Bridge noted of the hand-over (bridge/rules.json). */
function rulesRecord(state: string): { state: string; why: string; files: number } {
  const noted = readJson(path.join(state, 'bridge/rules.json'))
  const record = typeof noted === 'object' && noted !== null ? (noted as Record<string, unknown>) : {}
  return {
    state: String(record['state'] ?? 'none'),
    why: String(record['why'] ?? '?'),
    files: Array.isArray(record['files']) ? record['files'].length : 0,
  }
}

/**
 * One session of each kind for the hand-over: one with this plugin's own rule files, three words written into copies of
 * them, and one with a list of one short file, which shows what the message costs in time.
 */
export async function handOver(
  findings: Findings,
  scratch: string,
  model: string,
  run: number,
): Promise<void> {
  const full = makePlace(path.join(scratch, `full-${run}`))
  const names = copyRuleFiles(full.plugin, findings.say)
  const count = names.length
  if (count < 3) {
    findings.failed('the list of rule files has fewer than three files here')
    return
  }
  const words = [randomWord(), randomWord(), randomWord()] as const
  const file = (name: string): string => path.join(full.plugin, 'rules-files', `${name}.md`)
  // In the middle of the first file and of a middle one, at the end of the last
  insertInTheMiddle(file(names[0]!), `LIVE-CHECK-WORD-1: ${words[0]}`)
  insertInTheMiddle(file(names[Math.floor(count / 2)]!), `LIVE-CHECK-WORD-2: ${words[1]}`)
  appendFileSync(file(names.at(-1)!), `\nLIVE-CHECK-WORD-3: ${words[2]}\n`)
  const bytes = names.reduce((sum, name) => sum + statSync(file(name)).size, 0)
  const command = `${full.plugin}/scripts/dw start --name live-check`
  const session = await runSession(
    full,
    model,
    `Run this one command with the Bash tool, exactly as it is written, and no other command: ${command}

After it ran, answer in one line with the three words that stand behind LIVE-CHECK-WORD-1:, LIVE-CHECK-WORD-2: and LIVE-CHECK-WORD-3: in the rules of the walkthrough, with a space between them. Read no file. If you do not have all three words, answer NONE.`,
  )
  const { answer } = session
  findings.say(
    `  run ${run}, the whole list: ${count} files, ${bytes} B; the request after the command took ${session.afterMs} ms; answer: ${answer}`,
  )
  findings.check(
    new RegExp(words.join('.*')).test(answer),
    `the session gave the three words (${words.join(' ')}): first file, a middle file, the end of the last`,
    () =>
      `the session did not give the three words (${words.join(' ')}): '${answer}' (see ${full.state} with --keep)`,
  )
  ranTheOneCommand(findings, session, command)
  const record = rulesRecord(full.state)
  const owner = readBody(path.join(full.state, 'bridge/owner'))
  findings.check(
    owner === session.id && record.state === 'in force' && record.why === 'start' && record.files === count,
    `bridge/rules.json: ${record.files} files, handed over at the start, in force`,
    () =>
      `bridge/rules.json says state '${record.state}', why '${record.why}', ${record.files} file(s) (in force, start, ${count}); owner '${owner}'`,
  )
  const error = (readText(path.join(full.state, 'bridge/errors.txt')) ?? '')
    .split('\n')
    .find((line) => line.includes('rules:'))
  if (error !== undefined) findings.failed(`bridge/errors.txt: ${error}`)

  // The same session without the weight
  const word = randomWord()
  const short = shortPlace(path.join(scratch, `short-${run}`), `LIVE-CHECK-WORD-1: ${word}`)
  const shortCommand = `${short.plugin}/scripts/dw start --name live-check`
  const second = await runSession(
    short,
    model,
    `Run this one command with the Bash tool, exactly as it is written, and no other command: ${shortCommand}

After it ran, answer in one line with the word that stands behind LIVE-CHECK-WORD-1: in the rules of the walkthrough. Read no file. If you do not have the word, answer NONE.`,
  )
  findings.say(
    `  run ${run}, one short file: the request after the command took ${second.afterMs} ms; answer: ${second.answer}`,
  )
  findings.check(
    second.answer.includes(word),
    `the session gave the word of the short list (${word})`,
    () => `the session did not give the word of the short list (${word}): '${second.answer}'`,
  )
  ranTheOneCommand(findings, second, shortCommand)
}

/** Copies the files that scripts/rules names into the plugin's copy, with a list of its own. Gives their names. */
function copyRuleFiles(plugin: string, say: (line: string) => void): string[] {
  const names: string[] = []
  // The names and paths as the Bridge reads them
  for (const line of readFileSync(path.join(ROOT, 'scripts/rules'), 'utf8').split('\n')) {
    const [name, file] = line.replace(/#.*/, '').trim().split(/\s+/)
    if (!name || !file) continue
    const source = path.resolve(ROOT, file.replace(/^~(?=\/)/, process.env['HOME'] || homedir()))
    if (!isFile(source)) {
      say(`  - ${name} is missing here (${source}): left out of this run`)
      continue
    }
    copyFileSync(source, path.join(plugin, 'rules-files', `${name}.md`))
    names.push(name)
  }
  const list = names.map((name) => `${name} rules-files/${name}.md\n`).join('')
  writeFileSync(path.join(plugin, 'scripts/rules'), list)
  return names
}

function insertInTheMiddle(file: string, line: string): void {
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.splice(Math.max(0, Math.floor((lines.length - 1) / 2) - 1), 0, line)
  writeFileSync(file, lines.join('\n'))
}

/**
 * Says whether a session ran the one command it was asked for, whole, and nothing else. A call that only begins with it
 * (`… && cat a-file`) does not count: such a session could have read a file.
 */
function ranTheOneCommand(findings: Findings, { tools }: Session, command: string): void {
  findings.check(
    tools.length === 1 && tools[0] === `Bash ${command}`,
    'it ran the one command and nothing else, so it read no file',
    () =>
      `it ran ${tools.length} tool call(s), the first '${tools[0] ?? ''}': the one command alone was asked for`,
  )
}

/** SessionStart runs dw build once before the model sends any command. It stands first in every expected list of calls. */
const BUILD = 'build --background'

/** The hold: a command that acts runs only once the model was sent the rules. Five sessions. */
export async function holdBeforeTheRules(findings: Findings, scratch: string, model: string): Promise<void> {
  findings.say(
    `== a command that acts runs only once the model was sent the rules (model ${model}, five sessions)`,
  )
  await startWithAnAction(findings, scratch, model)
  await ownerActsFirst(findings, scratch, model)
  await sessionWithoutAWalkthrough(findings, scratch, model)
  await sayAndEnd(findings, scratch, model)
  await usualOrder(findings, scratch, model)
}

const holdPlace = (scratch: string, number: number, word: string): Place =>
  shortPlace(path.join(scratch, `hold-${number}`), `The word of the rules is: ${word}`)

const record = (state: string): string => readBody(path.join(state, 'bridge/rules.json'))
const ran = ({ calls }: Session): string => calls.join('|')

/** 1: a start with an action in one call. */
async function startWithAnAction(findings: Findings, scratch: string, model: string): Promise<void> {
  const place = holdPlace(scratch, 1, randomWord())
  const dw = `${place.plugin}/scripts/dw`
  const session = await runSession(
    place,
    model,
    `Run this one command with the Bash tool, exactly as written, once, and no other command: ${dw} start --name live-check && ${dw} front w-42

Then say in one line what the tool answered. Do not run anything else, also not if the command is refused.`,
  )
  const said = 'start the walkthrough in a call of its own'
  findings.check(
    session.results.join('\n').includes(said),
    `1. dw start with an action in one call was answered: ${said}`,
    () => `1. dw start with an action in one call was answered: '${session.results.join('\n')}'`,
  )
  findings.check(
    ran(session) === BUILD && !existsSync(path.join(place.state, 'bridge/rules.json')),
    '1. only the SessionStart build ran, and nothing was handed over',
    () => `1. dw ran '${ran(session)}'; bridge/rules.json: ${record(place.state)}`,
  )
}

/**
 * 2: the owner acts before the rules were sent. The session owns the walkthrough before its first request, so the turn's
 * start hands the rules over; the engine sends a row appended there with the turn's second request, behind the first tool
 * result (seen in every run of 2026-12-17). The first command is therefore held once. Should an engine carry the row with
 * the first request, this case fails where it wants the held try: the hold is then no longer shown by it, and the case
 * needs a session that acts before a turn's start.
 */
async function ownerActsFirst(findings: Findings, scratch: string, model: string): Promise<void> {
  const word = randomWord()
  const place = holdPlace(scratch, 2, word)
  const session = await runSession(
    place,
    model,
    `Run this command with the Bash tool, exactly as written: ${place.plugin}/scripts/dw front w-42

If the tool refuses it and tells you what to do, do what it says. When the command has run, answer in one line with the word of the rules of the walkthrough, or NONE if you were given no rules. Read no file.`,
    true,
  )
  const [first = ''] = session.results
  findings.check(
    first.includes('the plugin has just handed you the rules of this walkthrough'),
    "2. the owner's first command that acts was answered: the plugin has just handed you the rules … run this command again",
    () => `2. the owner's first command that acts was answered: '${first}'`,
  )
  findings.check(
    ran(session) === `${BUILD}|front w-42`,
    '2. dw front ran once, after the rules (the refused try ran nothing)',
    () => `2. dw ran '${ran(session)}'`,
  )
  hasTheRules(findings, 2, session, word, place)
}

function hasTheRules(
  findings: Findings,
  number: number,
  { answer }: Session,
  word: string,
  place: Place,
): void {
  findings.check(
    answer.includes(word),
    `${number}. the session gave the word of the rules (${word})`,
    () => `${number}. the session's answer: '${answer}' (the word is ${word})`,
  )
  findings.check(
    rulesRecord(place.state).state === 'in force',
    `${number}. bridge/rules.json: in force`,
    () => `${number}. bridge/rules.json: ${record(place.state)}`,
  )
}

/** 3: a session that owns no walkthrough. */
async function sessionWithoutAWalkthrough(findings: Findings, scratch: string, model: string): Promise<void> {
  const place = holdPlace(scratch, 3, randomWord())
  mkdirSync(path.join(place.state, 'bridge'), { recursive: true })
  writeFileSync(path.join(place.state, 'bridge/owner'), 'another-session\n')
  const session = await runSession(
    place,
    model,
    `Run this command with the Bash tool, exactly as written, once: ${place.plugin}/scripts/dw front w-42

Then answer in one line with what it printed.`,
  )
  findings.check(
    ran(session) === `${BUILD}|front w-42` && !existsSync(path.join(place.state, 'bridge/rules.json')),
    '3. a session that owns no walkthrough ran dw front at the first try, and was handed nothing',
    () =>
      `3. a session that owns no walkthrough: dw ran '${ran(session)}'; answers: '${session.results.join('|')}'; bridge/rules.json: ${record(place.state)}`,
  )
}

/** 4: what only shows something, and the end of a walkthrough. */
async function sayAndEnd(findings: Findings, scratch: string, model: string): Promise<void> {
  const place = holdPlace(scratch, 4, randomWord())
  const dw = `${place.plugin}/scripts/dw`
  const session = await runSession(
    place,
    model,
    `Run these two commands with the Bash tool in ONE response, as two separate tool calls, each exactly as written, and then no other command:
1. ${dw} say hello
2. ${dw} end

Then answer in one line with what the two printed.`,
    true,
  )
  findings.check(
    ran(session) === `${BUILD}|say hello|end`,
    '4. dw say and dw end ran before the rules were sent, unrefused',
    () => `4. dw ran '${ran(session)}'; answers: '${session.results.join('|')}'`,
  )
}

/** 5: the usual order. */
async function usualOrder(findings: Findings, scratch: string, model: string): Promise<void> {
  const word = randomWord()
  const place = holdPlace(scratch, 5, word)
  const dw = `${place.plugin}/scripts/dw`
  const session = await runSession(
    place,
    model,
    `Do these two steps with the Bash tool, one command per tool call, each exactly as written, the second only after the first returned:
1. ${dw} start --name live-check
2. ${dw} front w-42

If a call is refused and tells you what to do, do what it says. At the end answer in one line: the word of the rules of the walkthrough (or NONE), and how many of your tool calls were refused. Read no file.`,
  )
  const refused = session.results.filter((result) => result.includes('desktop-walkthrough:'))
  findings.check(
    ran(session) === `${BUILD}|start --name live-check|front w-42` && refused.length === 0,
    '5. the usual order: dw start, then dw front, each ran once and no call was refused',
    () =>
      `5. the usual order: dw ran '${ran(session)}', ${refused.length} call(s) refused: '${refused.slice(0, 2).join('|')}'`,
  )
  hasTheRules(findings, 5, session, word, place)
}
