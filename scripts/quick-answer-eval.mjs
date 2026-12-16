#!/usr/bin/env node
// Asks the real small model the ten pairs of fixtures/quick-answer/pairs.json as a Quick answer asks it (issue 80):
// the Bridge's own system text and prompt (hooks/quickPrompt.ts), the same model and effort. Prints per pair what was
// expected and what came: for an instruction, PASS expected and given; for a question, the answer's sentence count and
// the seconds the whole answer took. Exit 1 when an instruction got an answer, a question got PASS or no answer, or an
// answer has more than five sentences.
//
//   scripts/quick-answer-eval.mjs
//
// Each pair runs `claude -p --model sonnet --effort low --setting-sources "" --disable-slash-commands` with the system
// text, no tools and no saved session, one after the other: the seconds are those of one call on this Mac, as the
// Bridge makes it beside the session. It costs ten small completions on the session's account. Node strips the types
// of hooks/quickPrompt.ts when it imports it (Node 22.18 or newer).
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { QUICK_ANSWER_SYSTEM, buildQuickPrompt, isPass } = await import(path.join(repo, 'hooks/quickPrompt.ts')).catch((err) => {
  console.error(`quick-answer-eval: hooks/quickPrompt.ts could not be imported (${err.message}): it needs Node 22.18 or newer`)
  process.exit(2)
})
/** The model and effort of a Quick answer (QUICK_MODEL and QUICK_EFFORT in hooks/quick.ts). */
const MODEL = 'sonnet'
const EFFORT = 'low'
/** The answer may have at most this many sentences (the system text says so). */
const MOST_SENTENCES = 5

/**
 * Ask the model one prompt, as a Quick answer asks it, and time the whole answer.
 *
 * @param prompt - The prompt buildQuickPrompt made.
 * @returns The reply's text (empty for none), whether the CLI said it failed, and the seconds the call took.
 */
function ask(prompt) {
  const args = [
    '-p',
    '--model', MODEL,
    '--effort', EFFORT,
    '--setting-sources', '',
    '--disable-slash-commands',
    '--system-prompt', QUICK_ANSWER_SYSTEM,
    '--tools', '',
    '--no-session-persistence',
    '--output-format', 'json',
  ]
  // The child is a session of its own, not this one
  const env = { ...process.env }
  delete env.CLAUDE_CODE_SESSION_ID
  delete env.CLAUDECODE
  return new Promise((resolve) => {
    const started = performance.now()
    const child = spawn('claude', args, { env, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.on('error', () => resolve({ text: '', isError: true, seconds: 0 }))
    child.on('close', () => {
      const seconds = (performance.now() - started) / 1000
      try {
        const result = JSON.parse(out)
        resolve({ text: String(result.result ?? ''), isError: result.is_error === true, seconds })
      } catch {
        resolve({ text: '', isError: true, seconds })
      }
    })
    child.stdin.end(prompt)
  })
}

/**
 * The sentences of a Japanese answer: what ends in 。, ！ or ？ (or their ASCII forms), and a last piece without one.
 *
 * @param text - The answer.
 * @returns How many sentences it has.
 * @example
 * sentences('3 列目は合計です。税込みです。') // => 2
 */
function sentences(text) {
  return text
    .split(/(?<=[。！？!?])|\n+/)
    .map((piece) => piece.trim())
    .filter((piece) => piece !== '' && !/^[。！？!?]+$/.test(piece)).length
}

const { pairs } = JSON.parse(readFileSync(path.join(repo, 'fixtures/quick-answer/pairs.json'), 'utf8'))
let failed = 0
const times = []
for (const [index, pair] of pairs.entries()) {
  const prompt = buildQuickPrompt({
    page: pair.page,
    ...(pair.note === undefined ? {} : { note: pair.note }),
    ...(pair.step === undefined ? {} : { step: pair.step }),
    narration: [],
    exchanges: [],
    message: pair.message,
  }).text
  const reply = await ask(prompt)
  times.push(reply.seconds)
  const given = reply.isError || reply.text.trim() === '' ? 'nothing' : isPass(reply.text) ? 'PASS' : 'an answer'
  const seconds = `${reply.seconds.toFixed(1)} s`
  let line
  if (pair.expect === 'PASS') {
    const ok = given === 'PASS'
    if (!ok) failed += 1
    line = `${ok ? 'ok' : '✗ '} PASS expected, ${given} given, ${seconds}`
  } else {
    const count = given === 'an answer' ? sentences(reply.text) : 0
    const ok = given === 'an answer' && count <= MOST_SENTENCES
    if (!ok) failed += 1
    line = `${ok ? 'ok' : '✗ '} ${given === 'an answer' ? `${count} sentence${count === 1 ? '' : 's'}` : `${given} given`}, ${seconds}: ${reply.text.replace(/\s+/g, ' ').slice(0, 70)}`
  }
  console.log(`${String(index + 1).padStart(2)} ${pair.id.padEnd(17)} ${line}`)
}
const sorted = times.toSorted((a, b) => a - b)
console.log(`quick-answer-eval: ${pairs.length - failed} of ${pairs.length} as expected; median ${sorted[Math.floor(sorted.length / 2)].toFixed(1)} s, slowest ${sorted[sorted.length - 1].toFixed(1)} s (${MODEL}, effort ${EFFORT})`)
process.exitCode = failed > 0 ? 1 : 0
