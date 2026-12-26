import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, onTestFinished, test } from 'vitest'

import { ROOT } from '../lib/root.ts'
import { linesIn, runScript } from '../testing/scripts.ts'
import { program, tree } from '../testing/tree.ts'
import { firstWord, whatIsWrong } from './side.ts'

/**
 * A claude that plays both the session and the plugin's Bridge, so that the two live checks run whole without a model. It
 * notes its arguments, runs the stand-in for dw as the session would, and writes what the Bridge writes.
 */
const CLAUDE = `#!${process.execPath}
const { execFileSync } = require('node:child_process')
const { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } = require('node:fs')
const args = process.argv.slice(2)
const after = (name) => args[args.indexOf(name) + 1]
appendFileSync(process.env.CALLS, JSON.stringify(args) + '\\n')
const plugin = after('--plugin-dir')
const bridge = process.env.DW_HOME + '/bridge/'
process.env.CLAUDE_CODE_SESSION_ID = after('--session-id')
const dw = (...words) => execFileSync(plugin + '/scripts/dw', words, { encoding: 'utf8' })
const say = (event) => console.log(JSON.stringify(event))
const answer = (result) => say({ type: 'result', result })
const call = (...words) => {
  const command = plugin + '/scripts/dw ' + words.join(' ')
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command } }] } })
  say({ type: 'user', message: { content: [{ type: 'tool_result', content: dw(...words) }] } })
}
// The stand-in for dw of the side check holds every command but start
const isSide = existsSync(process.env.DW_HOME + '/work/package.json')
if (!isSide) dw('build', '--background')
const rules = readFileSync(plugin + '/scripts/rules', 'utf8').trim().split('\\n').map((line) => line.split(' ')[1])
if (isSide) sideSession()
else if (args.includes('--input-format')) idleSession()
else {
  call('start', '--name', 'live-check')
  writeFileSync(bridge + 'rules.json', JSON.stringify({ state: 'in force', why: 'start', files: rules }))
  const texts = rules.map((file) => readFileSync(plugin + '/' + file, 'utf8')).join('\\n')
  answer([1, 2, 3].flatMap((n) => new RegExp('LIVE-CHECK-WORD-' + n + ': (\\\\w+)').exec(texts)?.[1] ?? []).join(' '))
}
function sideSession() {
  let turns = 0
  let at = 0
  let look
  require('node:readline').createInterface({ input: process.stdin }).on('line', () => {
    turns += 1
    if (turns === 1) return answer('OK')
    if (turns > 2) return
    call('start', '--name', 'side')
    answer('ready')
    let rev = 0
    let isWriting = false
    look = setInterval(() => {
      if (!existsSync(bridge + 'side-questions.jsonl')) return
      const lines = readFileSync(bridge + 'side-questions.jsonl', 'utf8').split('\\n').slice(0, -1)
      for (const line of lines.slice(at)) {
        const { id, question } = JSON.parse(line)
        const known = JSON.parse(process.env.ANSWERS).find((each) => each.question === question)
        const [state, text] = known?.answer ?? ['failed', '']
        appendFileSync(process.env.CALLS + '.asked', question + '\\n')
        if (isWriting) appendFileSync(process.env.CALLS + '.early', question + '\\n')
        const put = (state) => {
          writeFileSync(bridge + 'side-answer.part', JSON.stringify({ v: 1, id, attempt: 1, rev: ++rev, state, text }))
          require('node:fs').renameSync(bridge + 'side-answer.part', bridge + 'side-answer.json')
        }
        isWriting = true
        put('writing')
        setTimeout(() => ((isWriting = false), put(state)), 40)
      }
      at = lines.length
    }, 5)
  }).on('close', () => clearInterval(look))
}
function idleSession() {
  const replies = { png: /last three letters/, indigo: /indigo/, gold: /colour/ }
  const answers = []
  let at = 0
  process.stdin.once('data', () => {
    call('start', '--name', 'live-check')
    answer('ready')
    const look = setInterval(() => {
      if (!existsSync(bridge + 'inbox.jsonl')) return
      const inbox = readFileSync(bridge + 'inbox.jsonl')
      const end = inbox.indexOf('\\n', at) + 1
      if (end === 0) return
      const { text } = JSON.parse(inbox.subarray(at, end))
      at = end
      const row = text.startsWith('/') ? '[HUD] ' + text : text
      appendFileSync(bridge + 'feed.jsonl', JSON.stringify({ role: 'you', text: row }) + '\\n')
      const reply = Object.keys(replies).find((word) => replies[word].test(text))
      answers.push({ end: { reason: 'turn' }, items: [{ kind: 'reply', text: reply }] })
      writeFileSync(bridge + 'mirror-live.json', JSON.stringify({ answers }))
      writeFileSync(bridge + 'ack', JSON.stringify({ kind: 'inbox', offset: end }))
      answer(reply)
    }, 20)
    process.stdin.on('end', () => clearInterval(look)).resume()
  })
}
`

/** A folder with that claude first on PATH, and the arguments of each of its calls. */
function claude() {
  const root = tree()
  program(root, 'bin/claude', [CLAUDE])
  const env = { PATH: `${root}/bin:${process.env['PATH']}`, CALLS: `${root}/calls` }
  return {
    env,
    calls: () => linesIn(`${root}/calls`).map((line) => JSON.parse(line) as string[]),
  }
}

/** The scratch folder that a check kept. It goes with the test. */
function kept(output: string): string {
  const folder = /^kept: (.*)$/m.exec(output)?.[1]
  if (folder === undefined) throw new Error(output)
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

describe.runIf(process.platform === 'darwin')('the live checks, without a model', () => {
  // Value: protects=a live check with an argument it does not take asks no model: it costs the owner's quota
  //   fails_when=--runs 0 or 00 passes with no session at all, or a mistyped option runs all of them
  //   no_claim=-h, which every program of scripts/ takes alike
  test.each([
    ['rules-live-check', ['--runs', '0'], '--runs takes a number from 1'],
    ['rules-live-check', ['--runs', '00'], '--runs takes a number from 1'],
    ['rules-live-check', ['--runs', 'two'], '--runs takes a number from 1'],
    ['rules-live-check', ['--runs'], '--runs takes a number from 1'],
    ['rules-live-check', ['--model'], "--model takes a model's name"],
    ['rules-live-check', ['--screne'], 'unknown argument: --screne'],
    ['delivery-live-check', ['--model'], "--model takes a model's name"],
    ['delivery-live-check', ['--runs', '2'], 'unknown argument: --runs'],
    ['side-live-check', ['--only', 'busy'], 'unknown argument, or one without its value: --only'],
    ['side-live-check', ['--pieces'], 'unknown argument, or one without its value: --pieces'],
  ])('%s %j ends with 2 and starts no session', async (name, args, why) => {
    // Arrange
    const { env, calls } = claude()
    // Act
    const { status, output } = await runScript(name, args, { env })
    // Assert
    expect(status).toBe(2)
    expect(output.split('\n')[0]).toBe(`${name}: ${why}`)
    expect(output).toContain(`Usage: scripts/${name}`)
    expect(calls()).toEqual([])
  })

  // Value: protects=issue 101: the set-up of the hand-over: the session gets the real Bridge, a stand-in for dw alone, every
  //   rule file of scripts/rules with the three words in their places, no setting of the user's and no tool but Bash for that
  //   dw; and a session that does all it was asked for passes
  //   fails_when=the copy lacks a file that the Bridge imports, the words stand in one file, so that a cut message passes, or
  //   the session could read them from the files
  //   seam=a claude that plays the session and the Bridge; no_claim=that a model is handed the rules (the check itself)
  test('scripts/rules-live-check gives a real session this Bridge and the rule files with three words, and passes one that has them', async () => {
    // Arrange
    const { env, calls } = claude()
    // Act
    const { status, output } = await runScript('rules-live-check', ['--no-hold', '--keep'], { env })
    // Assert
    expect([status, output.match(/✗.*/g)]).toEqual([0, null])
    expect(output).toContain('\nrules-live-check: every session was handed the rules\n')
    const folder = kept(output)
    const plugin = path.join(folder, 'full-1/plugin')
    const [first] = calls()
    const loaded = ['--setting-sources', '', '--plugin-dir', plugin]
    const allowed = ['--tools', 'Bash', '--allowedTools', `Bash(${plugin}/scripts/dw:*)`]
    expect(first).toEqual(expect.arrayContaining([...loaded, ...allowed]))
    expect(first).not.toContain('--dangerously-skip-permissions')
    const hooks = readdirSync(path.join(ROOT, 'hooks')).filter((name) => /(?<!\.test)\.ts$/.test(name))
    expect(readdirSync(path.join(plugin, 'hooks')).toSorted()).toEqual([...hooks, 'hooks.json'].toSorted())
    const files = linesIn(path.join(plugin, 'scripts/rules')).map((line) => line.split(' ')[1]!)
    const withWord = (number: number) =>
      files.findIndex((file) =>
        readFileSync(path.join(plugin, file), 'utf8').includes(`LIVE-CHECK-WORD-${number}: `),
      )
    expect([1, 2, 3].map(withWord)).toEqual([0, Math.floor(files.length / 2), files.length - 1])
  })

  // Value: protects=issues 126, 128: the check writes each message as the HUD's Input box does, one at a time, and finds the
  //   answer, the ack, the row of the conversation and the Mirror's reply of each
  //   fails_when=a message goes out before the turn before it has ended, or the check passes with one of the four missing
  //   seam=as above; no_claim=that the engine takes a message (the check itself)
  test('scripts/delivery-live-check sends three messages to an idle session and passes one that answers each', async () => {
    // Arrange
    const { env } = claude()
    // Act
    const { status, output } = await runScript('delivery-live-check', [], { env })
    // Assert
    expect([status, output.match(/✗.*/g)]).toEqual([0, null])
    expect(output.match(/✓/g)).toHaveLength(13)
    expect(output.trimEnd().split('\n').at(-1)).toBe(
      'delivery-live-check: all three messages arrived and were answered',
    )
  })

  // Value: protects=issue 105: with --before-first-tick the message is in the inbox before the session owns the walkthrough,
  //   and the Bridge's copy looks every 5 s
  //   fails_when=the tick is not slowed, so the Bridge may look between the stand-in's two writes and the check proves
  //   nothing; seam=as above; no_claim=the Bridge's first look
  test('scripts/delivery-live-check --before-first-tick writes the message before the owner and slows the Bridge down', async () => {
    // Arrange
    const { env } = claude()
    // Act
    const { status, output } = await runScript('delivery-live-check', ['--before-first-tick', '--keep'], {
      env,
    })
    // Assert
    expect([status, output.match(/✗.*/g)]).toEqual([0, null])
    const folder = kept(output)
    const bridge = readFileSync(path.join(folder, 'plugin/hooks/register.ts'), 'utf8')
    expect(bridge).toContain('$.clock.every(5000,')
    expect(bridge).not.toContain('$.clock.every(600,')
    expect(readFileSync(path.join(folder, 'state/bridge/inbox.offset'), 'utf8')).toBe('0\n')
    expect(linesIn(path.join(folder, 'state/bridge/inbox.jsonl'))).toHaveLength(1)
    expect(existsSync(path.join(folder, 'state/bridge/owner'))).toBe(true)
  })

  /** An answer that holds what each question of the fixture asks for. */
  const GOOD: [pattern: RegExp, answer: [state: string, text: string]][] = [
    [/先にテスト/, ['handed', '']],
    [/version/, ['done', '4.7.1 です']],
    [/どのブロック/, ['done', '@p2.b3\nここです']],
    [/表はどこ/, ['done', '@p2.b5\nここです']],
    [/どこ？$|順に/, ['done', '@p2.b4\nここです']],
  ]
  const questions: { question: string; right: string }[] = JSON.parse(
    readFileSync(path.join(ROOT, 'fixtures/side-live/questions.json'), 'utf8'),
  )
  const answers = questions.map(({ question, right }) => ({
    question,
    answer: GOOD.find(([pattern]) => pattern.test(question))?.[1] ?? [
      'done',
      right === '.' ? 'はい' : right.replaceAll('\\', '').split('|')[0],
    ],
  }))

  // Value: protects=issue 320: the 20 questions go to the session one after the other, as the HUD writes them, and every piece of
  //   every answer is kept for the playback in the real HUD
  //   fails_when=a question goes out before the last answer is whole, right answers fail the check, or the pieces lack their times
  //   seam=a claude that plays the session and the Bridge; no_claim=how soon a model answers and whether it is right (the check itself)
  test('scripts/side-live-check asks 20 questions, passes right answers and keeps their pieces', async () => {
    // Arrange
    const { env } = claude()
    const pieces = `${env.CALLS}.pieces`
    // Act
    const { status, output } = await runScript('side-live-check', ['--only', 'idle', '--pieces', pieces], {
      env: { ...env, ANSWERS: JSON.stringify(answers) },
    })
    // Assert
    expect([status, output.match(/✗.*/g)]).toEqual([0, null])
    expect(output).toContain('✓ idle: 20 of 20 answers are right and in the format')
    expect(linesIn(`${env.CALLS}.asked`)).toEqual(questions.map(({ question }) => question))
    expect(existsSync(`${env.CALLS}.early`)).toBe(false)
    const kept = JSON.parse(readFileSync(pieces, 'utf8'))
    expect(kept).toHaveLength(20)
    expect(kept[3]).toEqual({
      state: 'idle',
      question: 'コードはどのブロック？',
      pieces: ['writing', 'done'].map((state) => ({
        ms: expect.any(Number),
        attempt: 1,
        state,
        text: '@p2.b3\nここです',
      })),
    })
  })

  // Value: protects=issue 320: a prompt that makes the copy answer wrongly is found: two of twenty are more than a slip
  //   fails_when=the check passes with wrong answers, or does not say which; seam=as above
  test('scripts/side-live-check fails and names the questions when two answers are wrong', async () => {
    // Arrange
    const { env } = claude()
    const wrong = answers.map((each) =>
      /表はどこ|version/.test(each.question) ? { ...each, answer: ['done', 'わかりません'] } : each,
    )
    // Act
    const { status, output } = await runScript('side-live-check', ['--only', 'idle'], {
      env: { ...env, ANSWERS: JSON.stringify(wrong) },
    })
    // Assert
    expect(status).toBe(1)
    expect(output).toContain('✗ idle: 2 answers are wrong or out of the format')
    expect(output).toContain('表はどこ？ → not @p2\\.b5: わかりません')
    expect(output).toContain('package.json の version は？ → the version is not in it: わかりません')
  })
})

describe('what an answer to a Side question lacks', () => {
  const said = (state: string, text: string) => [{ ms: 900, attempt: 1, state, text }]

  // Value: protects=the format that the HUD can draw: words beside a target that is there, a few short lines, no Markdown
  //   fails_when=an answer that would fill the screen, points nowhere or shows its asterisks counts as good
  test.each([
    ['two targets with their lines', 'done', '@p2.b3\nここが本体です\n@p2.b4\nここで投げます', undefined],
    ['code with ** in it', 'done', '200 * 2 ** attempt です', undefined],
    ['no answer', 'failed', '', 'no answer'],
    ['a wish handed over by mistake', 'handed', '', 'it ended handed'],
    ['a block that is not there', 'done', '@p2.b9\nここです', 'a target that is not on the screen'],
    ['a target alone', 'done', '@p2.b3', 'no words'],
    ['four lines without a target', 'done', 'あ\nい\nう\nえ', 'too many lines'],
    ['31 wide characters in a line', 'done', 'あ'.repeat(31), 'a line too wide'],
    ['bold words', 'done', 'これは**大事**です', 'Markdown'],
    ['one bold letter', 'done', 'ここが**要**です', 'Markdown'],
  ])('%s', (_name, state, text, expected) => {
    expect(whatIsWrong({ question: 'なぜ？', right: '.' }, said(state, text))).toBe(expected)
  })

  // Value: protects=the time that is measured: the first word the user can read, not the first sign of life
  //   fails_when=a target alone, which draws no word, counts as one
  test('the first word is the first one that is drawn, and a lookup counts from its line on', () => {
    const piece = (ms: number, state: string, text: string) => ({ ms, attempt: 1, state, text })
    expect(
      firstWord([
        piece(30, 'received', ''),
        piece(700, 'writing', '@p2.b3\n'),
        piece(780, 'writing', '@p2.b3\nこ'),
      ]),
    ).toBe(780)
    expect(
      firstWord([piece(30, 'received', ''), piece(650, 'looking', ''), piece(4000, 'done', '4.7.1')]),
    ).toBe(650)
    expect(firstWord([piece(30, 'received', ''), piece(900, 'failed', '')])).toBeUndefined()
  })
})
