import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, onTestFinished, test } from 'vitest'

import { ROOT } from '../lib/root.ts'
import { linesIn, runScript } from '../testing/scripts.ts'
import { program, tree } from '../testing/tree.ts'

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
dw('build', '--background')
const rules = readFileSync(plugin + '/scripts/rules', 'utf8').trim().split('\\n').map((line) => line.split(' ')[1])
if (args.includes('--input-format')) idleSession()
else {
  call('start', '--name', 'live-check')
  writeFileSync(bridge + 'rules.json', JSON.stringify({ state: 'in force', why: 'start', files: rules }))
  const texts = rules.map((file) => readFileSync(plugin + '/' + file, 'utf8')).join('\\n')
  answer([1, 2, 3].flatMap((n) => new RegExp('LIVE-CHECK-WORD-' + n + ': (\\\\w+)').exec(texts)?.[1] ?? []).join(' '))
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
})
