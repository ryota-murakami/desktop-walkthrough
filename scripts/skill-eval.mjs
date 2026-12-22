#!/usr/bin/env node
// Asks a headless Claude the questions in fixtures/skill-evals/tasks.json with one copy of the manual and checks
// each answer. Run it on the manual before and after an edit, then compare: a task the old manual passed must not
// fail with the new one.
//
// What the Claude is given is what a walkthrough's agent has with that copy (issue 101):
// - a copy with scripts/rules: the rules message its Bridge hands over after dw start (SKILL.md and every rule
//   file of the list, whole), built by the copy's own hooks/rules.ts. It has no tool.
//   A question marked "before_start" is about what happens before dw start: it gets SKILL.md alone.
//   A copy from before issue 165 (its list gives a file to one host) is refused: its own evaluator grades it.
// - a copy without scripts/rules (the manual before issue 101): SKILL.md, references/ and GLOSSARY.md as files,
//   and tools to read them: it chooses what to read, as an agent then had to.
//
//   scripts/skill-eval.mjs run <label> <skill-dir> --out <dir> [--trials N] [--model M] [--jobs J] [--task ID]...
//   scripts/skill-eval.mjs run <label> --no-skill --out <dir>      the control: no manual at all
//   scripts/skill-eval.mjs compare <before.json> <after.json>      exit 1 when a task got worse
//   scripts/skill-eval.mjs answers [--require-for <file>]          no model: the written answers of
//                                                                  fixtures/skill-evals/answers.json against their questions
//
// The Claude it starts can run no command: it cannot start the HUD.
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tasksPath = path.join(repo, 'fixtures/skill-evals/tasks.json')

/** For a copy of the manual that the agent reads by its own choice (before issue 101), and for the control. */
const SYSTEM = [
  'You are an agent that has just loaded the skill in ./skill. Its manual is ./skill/SKILL.md.',
  'Read ./skill/SKILL.md first, then every file it tells you to read for the case at hand.',
  'If ./skill does not exist, answer from what you know.',
  'You cannot run commands: say what you would do.',
  'Answer format: the exact commands you would run, in order, one per line, written as the manual',
  'writes them (`$DW …`), then at most three sentences in English. Use only what the files of the skill say.',
].join(' ')

/** For a copy whose rules the plugin hands to the agent: everything it has is in the message. */
const SYSTEM_HANDED = [
  'You are an agent that runs a desktop walkthrough with the desktop-walkthrough skill.',
  'The message holds what you have: the skill\'s manual, and, once `dw start` has run, the rules the plugin handed you.',
  'You cannot run commands or read files: say what you would do.',
  'Answer format: the exact commands you would run, in order, one per line, written as the manual',
  'writes them (`$DW …`), then at most three sentences in English. Use only what the message says.',
].join(' ')

/**
 * Compile a pattern of tasks.json, where a leading `(?i)` means "ignore case".
 *
 * @param source - The pattern as written in tasks.json.
 * @returns The regular expression that tests an answer.
 */
function pattern(source) {
  return source.startsWith('(?i)') ? new RegExp(source.slice(4), 'i') : new RegExp(source)
}

/**
 * Check one answer against its task.
 *
 * @param task - A task of tasks.json (`must`, `must_not`, `order`, `before_each`).
 * @param answer - What the headless Claude answered.
 * @returns The reasons the answer fails: empty when it passes.
 */
function failures(task, answer) {
  const reasons = []
  // Every `must` pattern has to be there
  for (const source of task.must ?? []) {
    if (!pattern(source).test(answer)) reasons.push(`missing ${source}`)
  }
  // No `must_not` pattern may be there
  for (const source of task.must_not ?? []) {
    if (pattern(source).test(answer)) reasons.push(`has ${source}`)
  }
  // `order` patterns have to appear first in the order given
  let last = -1
  for (const source of task.order ?? []) {
    const at = answer.search(pattern(source))
    if (at === -1) continue
    if (at < last) reasons.push(`out of order ${source}`)
    last = at
  }
  // Each action needs its own earlier check. A change of target can invalidate one before use.
  for (const rule of task.before_each ?? []) {
    const check = pattern(rule.check)
    const action = pattern(rule.action)
    const reset = rule.reset && pattern(rule.reset)
    let ready = false
    for (const line of answer.split('\n')) {
      if (reset?.test(line)) ready = false
      if (action.test(line)) {
        if (!ready) reasons.push(`missing ${rule.check} before ${rule.action}`)
        ready = false
      } else if (check.test(line)) {
        ready = true
      }
    }
  }
  return reasons
}

/**
 * Ask one question in a folder that holds the copy of the manual.
 *
 * @param cwd - Folder with `skill/` in it (or without, for the control).
 * @param prompt - The task's question.
 * @param model - Model alias for `claude --model`.
 * @param given - Left out: the Claude reads the copied files by its own choice. A text: everything the agent has
 *   (the manual, the rules message); it goes before the question, and the Claude has no tool.
 * @returns The answer, or the error text when the call failed.
 */
function ask(cwd, prompt, model, given) {
  return new Promise((resolve) => {
    const handed = given !== undefined
    const child = spawn(
      'claude',
      // No skills, no MCP servers, no settings (so no hooks): only the copied manual steers the answer. The prompt
      // comes on standard input (the rules message is longer than a command line may be)
      ['-p', '--system-prompt', handed ? SYSTEM_HANDED : SYSTEM, '--tools', handed ? '' : 'Read,Grep,Glob', '--disable-slash-commands',
        '--strict-mcp-config', '--setting-sources', '', '--model', model, '--no-session-persistence'],
      { cwd, stdio: ['pipe', 'pipe', 'pipe'] },
    )
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.stderr.on('data', (chunk) => (err += chunk))
    child.on('close', (code) => resolve(code === 0 ? out.trim() : `[claude exited ${code}] ${err.trim()}`))
    // A claude that ends before it has read its input closes the pipe: without a listener that error would end
    // this whole run, with the trials done so far unsaved. The close above then reports the exit status
    child.stdin.on('error', (error) => {
      err += `[the prompt could not be written: ${error.message}] `
    })
    child.stdin.end(handed ? `${given}\n\nQuestion: ${prompt}` : prompt)
  })
}

/**
 * What a walkthrough's agent has with a copy of the manual whose rules the plugin hands over (issue 101).
 *
 * The rules message is built by the copy's own hooks/rules.ts from its own scripts/rules, as its Bridge builds it:
 * so the evaluation reads the list, the order and the message's wording of the copy it judges. A path under ~ (the
 * private notes, the agent-desktop skill) is read from this Mac.
 *
 * @param skillDir - The copy of the manual (a checkout).
 * @returns For a task, the text its Claude is given: the Claude Code rules message, or SKILL.md alone
 *   for a task about what happens before `dw start`.
 */
async function handedTexts(skillDir) {
  let rules
  try {
    rules = await import(pathToFileURL(path.join(skillDir, 'hooks/rules.ts')).href)
  } catch (error) {
    throw new Error(`${skillDir}/hooks/rules.ts could not be loaded (it takes a Node that runs TypeScript: 22.18, 23.6 or newer)`, { cause: error })
  }
  const listed = readFileSync(path.join(skillDir, 'scripts/rules'), 'utf8')
  // A checkout from before issue 165 gives a file to one host: a third word on its line, which its rulesFor reads.
  // This evaluator knows no host and would hand that file to every question: that checkout's own evaluator grades it
  const perHost = listed.split('\n').some((line) => line.replace(/#.*$/, '').trim().split(/\s+/).length > 2)
  if (perHost || typeof rules.rulesFor === 'function') {
    console.error(
      `${skillDir} is a checkout from before issue 165: its scripts/rules gives a rule file to one host, and this ` +
        'evaluator knows no host. Grade it with its own evaluator, one --task for each question this checkout still ' +
        `asks: node ${path.join(skillDir, 'scripts/skill-eval.mjs')} run <label> ${skillDir} --out <dir> --task <id>`,
    )
    process.exit(1)
  }
  const list = rules.parseRulesList(listed)
  // Claude Code writes the plugin's folder into the skill, and the Bridge into each rule file; a Bridge from before issue
  // 223 left the variable there
  const nameFolder = rules.nameFolder ?? ((text) => text)
  const texts = list.map((file) => {
    const at = rules.rulePath(file, skillDir, os.homedir())
    return { file, text: existsSync(at) ? nameFolder(readFileSync(at, 'utf8'), skillDir) : undefined }
  })
  const message = rules.rulesMessage(texts, skillDir).text
  const manual = `The skill's manual (SKILL.md), which you have before \`dw start\` has run:\n\n${readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8').replaceAll('${CLAUDE_PLUGIN_ROOT}', skillDir)}`
  return (task) => (task.before_start ? manual : message)
}

/**
 * Run every task `trials` times, `jobs` at a time, and write the results.
 *
 * @param args - Command line after `run`.
 * @returns Nothing: the results go to `<out>/<label>.json` and a table to stdout.
 */
async function run(args) {
  const label = args[0]
  const noSkill = args.includes('--no-skill')
  if (!label || !args.includes('--out') || (!noSkill && !args[1])) return usage()
  const skillDir = noSkill ? null : path.resolve(args[1])
  const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback)
  const out = path.resolve(option('--out', ''))
  const trials = Number(option('--trials', '2'))
  const model = option('--model', 'sonnet')
  const jobs = Number(option('--jobs', '6'))
  const only = args.flatMap((arg, index) => (arg === '--task' ? [args[index + 1]] : []))

  // The copy the headless Claude reads: the manual and what it points at, nothing else of the repo
  const cwd = path.join(out, label)
  mkdirSync(cwd, { recursive: true })
  if (skillDir) {
    for (const name of ['SKILL.md', 'references', 'GLOSSARY.md']) {
      if (existsSync(path.join(skillDir, name))) cpSync(path.join(skillDir, name), path.join(cwd, 'skill', name), { recursive: true })
    }
  }

  // A copy whose plugin hands the rules over gives its Claude what the agent has; any other copy lets it read
  const given = skillDir && existsSync(path.join(skillDir, 'scripts/rules')) ? await handedTexts(skillDir) : undefined
  const tasks = JSON.parse(readFileSync(tasksPath, 'utf8')).filter((task) => only.length === 0 || only.includes(task.id))
  const queue = tasks.flatMap((task) => Array.from({ length: trials }, (_, trial) => ({ task, trial })))
  const results = []
  // A fixed number of workers drain the queue
  await Promise.all(Array.from({ length: jobs }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const answer = await ask(cwd, job.task.prompt, model, given?.(job.task))
      results.push({ id: job.task.id, trial: job.trial, failures: failures(job.task, answer), answer })
    }
  }))
  results.sort((a, b) => a.id.localeCompare(b.id) || a.trial - b.trial)
  writeFileSync(path.join(out, `${label}.json`), JSON.stringify({ label, model, trials, given: given ? 'handed' : 'reads', results }, null, 2))
  for (const task of tasks) {
    const mine = results.filter((result) => result.id === task.id)
    const passed = mine.filter((result) => result.failures.length === 0).length
    const why = [...new Set(mine.flatMap((result) => result.failures))].join('; ')
    console.log(`${passed}/${mine.length}\t${task.id}${why ? `\t${why}` : ''}`)
  }
}

/**
 * Count, per task, how many trials of a result file passed.
 *
 * Each kept answer is graded again with the patterns of tasks.json as they are now, so that two files written at
 * different times are compared by the same patterns (a pattern that was corrected since counts for both). An
 * answer to a question that is gone keeps the verdict of its run.
 *
 * @param file - A `<label>.json` that `run` wrote.
 * @returns Task id to `{ passed, total }`.
 */
function passes(file) {
  const tasks = new Map(JSON.parse(readFileSync(tasksPath, 'utf8')).map((task) => [task.id, task]))
  const count = new Map()
  for (const result of JSON.parse(readFileSync(file, 'utf8')).results) {
    const entry = count.get(result.id) ?? { passed: 0, total: 0 }
    const task = tasks.get(result.id)
    const reasons = task === undefined ? result.failures : failures(task, result.answer)
    entry.total += 1
    if (reasons.length === 0) entry.passed += 1
    count.set(result.id, entry)
  }
  return count
}

/**
 * Compare two result files: a task is worse when it passed more often before than after.
 *
 * @param beforePath - Results of the manual before the edit.
 * @param afterPath - Results of the manual after the edit.
 * @returns Nothing: prints a table and sets exit status 1 when a task got worse.
 */
function compare(beforePath, afterPath) {
  const before = passes(beforePath)
  const after = passes(afterPath)
  let worse = 0
  for (const [id, was] of before) {
    const now = after.get(id) ?? { passed: 0, total: 0 }
    const verdict = now.passed < was.passed ? 'WORSE' : now.passed > was.passed ? 'better' : 'same'
    if (verdict === 'WORSE') worse += 1
    console.log(`${verdict}\t${was.passed}/${was.total} -> ${now.passed}/${now.total}\t${id}`)
  }
  process.exitCode = worse > 0 ? 1 : 0
}

/**
 * Say how to call the script, for a call it cannot run.
 *
 * @returns Nothing: prints the usage and sets exit status 2.
 */
function usage() {
  console.error('usage: skill-eval.mjs run <label> <skill-dir>|--no-skill --out <dir> [--trials N] [--model M] [--jobs J] [--task ID]... | answers [--require-for <file>] | compare <before.json> <after.json>')
  process.exitCode = 2
}

/**
 * Check the questions themselves, with no model: for every entry of fixtures/skill-evals/answers.json the
 * `good` answer (one a headless Claude gave with the manual) has to pass its question and the `bad` one (the
 * mistake of the past incident the question is for; a list when there are several ways of making it) has to fail it.
 * An entry with no mistake written (no `bad`, an empty list, an empty text) is a problem too: it proves nothing.
 *
 * Why it exists: a question is only asked by hand, and its patterns can drift both ways unseen: so narrow that a
 * right answer fails (a placeholder where a ref was expected), or so wide that the mistake passes. scripts/check
 * runs it on every change.
 *
 * @param args - `--require-for <file>`: every `skill-eval: <id>` that file names (references/pitfalls.md)
 *   has to have an entry.
 */
function answers(args) {
  const tasks = new Map(JSON.parse(readFileSync(tasksPath, 'utf8')).map((task) => [task.id, task]))
  const entries = JSON.parse(readFileSync(path.join(repo, 'fixtures/skill-evals/answers.json'), 'utf8'))
  const problems = []
  for (const entry of entries) {
    const task = tasks.get(entry.id)
    if (task === undefined) {
      problems.push(`${entry.id}: answers.json has answers for a question tasks.json does not have`)
      continue
    }
    // One right answer, or several that say it in other words
    const rights = [entry.good ?? []].flat()
    if (rights.length === 0) problems.push(`${entry.id}: it has no good answer: write an answer its question takes`)
    for (const [index, good] of rights.entries()) {
      const goodFails = typeof good === 'string' ? failures(task, good) : ['it is no text']
      if (goodFails.length > 0) {
        problems.push(`${entry.id}: its good answer${rights.length === 1 ? '' : ` ${index + 1}`} fails (${goodFails.join('; ')})`)
      }
    }
    // One mistake, or several ways of making it
    const mistakes = [entry.bad ?? []].flat()
    // An entry with no mistake written (none, an empty list, an empty text) proves nothing about its question
    if (mistakes.length === 0) {
      problems.push(`${entry.id}: it has no bad answer: write the mistake its question is for`)
      continue
    }
    for (const [index, bad] of mistakes.entries()) {
      // A blank among several mistakes is named by its place: "no bad answer" would send the reader to add one
      if (typeof bad !== 'string' || bad.trim() === '') {
        problems.push(
          mistakes.length === 1
            ? `${entry.id}: it has no bad answer: write the mistake its question is for`
            : `${entry.id}: its bad answer ${index + 1} is empty: write the mistake or take the entry out`,
        )
      } else if (failures(task, bad).length === 0) {
        problems.push(`${entry.id}: its bad answer ${index + 1} passes`)
      }
    }
  }
  const requiredFor = args[0] === '--require-for' ? args[1] : undefined
  if (requiredFor !== undefined) {
    const answered = new Set(entries.map((entry) => entry.id))
    // Each question a row of that file is held by needs its two answers
    for (const [, id] of readFileSync(requiredFor, 'utf8').matchAll(/skill-eval: ([A-Za-z0-9_-]+)/g)) {
      if (!answered.has(id)) {
        problems.push(`${id}: ${requiredFor} names it, and answers.json has no good and bad answer for it`)
        answered.add(id)
      }
    }
  }
  for (const problem of problems) console.error(problem)
  console.log(`skill-eval answers: ${entries.length} questions, ${problems.length} problem(s)`)
  if (problems.length > 0) process.exitCode = 1
}

const [command, ...rest] = process.argv.slice(2)
if (command === 'run') await run(rest)
else if (command === 'compare' && rest.length === 2) compare(rest[0], rest[1])
else if (command === 'answers' && (rest.length === 0 || (rest.length === 2 && rest[0] === '--require-for'))) answers(rest)
else usage()
