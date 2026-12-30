import { expect, mock, test } from 'claude-code/testing'
import {
  askSide,
  cancelSide,
  commitSide,
  copyMayCall,
  endCopy,
  heardBefore,
  isAnsweringSide,
  isReportOfCopy,
  sideRows,
  stepOfAgent,
  stopSide,
} from './side'
import { endPictures, lookAgain, preparePictures, type SideWindow } from './sidePicture'
import { mainWork, lookupPrompt, readSide, sideMayUse, sidePrompt } from './sidePrompt'

const HOME = '/virtual/dw-home'
const BRIDGE = `${HOME}/bridge`
const QUESTIONS = `${BRIDGE}/side-questions.jsonl`

type Reply = { text: string } | { reason: 'api-error'; status: number | null } | { reason: 'empty-reply' }
type Request = { prompt: string; model?: string; from?: object; effort?: string; maxTokens?: number }

/**
 * A walkthrough of this session with its HUD, and a stand-in for the model. The engine gives a stand-in's text in one piece
 * where a test hears the call, so what pieces do is tested on `readSide`.
 */
async function walkthrough($: any, on: any, before: (write: (path: string, text: string) => void) => void = () => undefined) {
  const files = new Map<string, { text: string; mtimeMs: number }>()
  const bytes = (text: string) => new TextEncoder().encode(text)
  const write = (path: string, text: string) => void files.set(path, { text, mtimeMs: Date.now() })
  const requests: Request[] = []
  const appended: string[] = []
  const answers: Record<string, unknown>[] = []
  /** What became of the spoken questions, one after the other (`side-spoken.json`). */
  const verdicts: Record<string, unknown>[] = []
  const model: { reply: (request: Request) => Promise<Reply> } = { reply: async () => ({ text: '400 は形の間違いです' }) }

  write(`${HOME}/hud.alive`, String(Date.now() / 1000))
  write(`${BRIDGE}/owner`, 'sess-1\n')
  const record = { session: 'sess-1', state: 'in force', at: 1, why: 'start', files: [], missing: [], row: 'row-given', root: '/plugin' }
  write(`${BRIDGE}/rules.json`, JSON.stringify(record))

  before(write)
  const clock = mock.clock(on)
  mock.env(on, { DW_HOME: HOME, HOME: '/virtual' })
  on('session.start', (_: unknown, e: unknown) => e)
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.model', () => ({ value: 'claude-opus-5-6' }))
  on('session.messages', () => ({ value: [{ role: 'user', text: '割引を直して', toolUses: [], uuid: 'u1' }] }))
  on('session.append', async (_: unknown, e: any, next: any) => {
    appended.push(e.message.content[0].text)
    return next(e)
  })
  on('process.open', () => ({ value: { token: 'stop' } }))
  on('process.read', () => ({ value: { stream: 'stdout', text: '1' } }))
  on('process.close', () => ({ value: undefined }))
  on('fs.exists', (_: unknown, e: any) => ({ value: files.has(e.path) }))
  on('fs.stat', (_: unknown, e: any) => {
    const entry = files.get(e.path)
    if (!entry) throw new Error(`ENOENT: ${e.path}`)
    return { value: { size: bytes(entry.text).byteLength, mtimeMs: entry.mtimeMs } }
  })
  on('fs.read', (_: unknown, e: any) => {
    const entry = files.get(e.path)
    if (!entry) throw new Error(`ENOENT: ${e.path}`)
    const part = typeof e.offset === 'number' ? bytes(entry.text).slice(e.offset, e.offset + (e.length ?? 1e9)) : bytes(entry.text)
    return { value: new TextDecoder().decode(part) }
  })
  on('fs.write', (_: unknown, e: any) => (write(e.path, e.text), { value: undefined }))
  on('fs.remove', (_: unknown, e: any) => (files.delete(e.path), { value: undefined }))
  on('fs.rename', (_: unknown, e: any) => {
    const entry = files.get(e.from)
    if (!entry) throw new Error(`ENOENT: ${e.from}`)
    files.delete(e.from)
    files.set(e.to, entry)
    if (e.to === `${BRIDGE}/side-answer.json`) answers.push(JSON.parse(entry.text))
    if (e.to === `${BRIDGE}/side-spoken.json`) verdicts.push(JSON.parse(entry.text).verdicts.at(-1))
    return { value: undefined }
  })
  on('model.complete', async (_: unknown, e: any) => {
    requests.push(e)
    const reply = await model.reply(e)
    const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 1, cache_creation_input_tokens: 0 }
    return 'text' in reply ? { value: { isAnswered: true, text: reply.text, usage, model: 'm' } } : { value: { isAnswered: false, error: 'x', usage, ...reply } }
  })
  on('tool.run', () => ({ result: 'ok' }))
  on('tool.check', () => ({ decision: 'allow' }))
  on('turn.complete', (_: unknown, e: any) => ({ text: e.answer ?? '' }))

  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  await clock.advance(600)
  const line = (value: object) => write(QUESTIONS, `${files.get(QUESTIONS)?.text ?? ''}${JSON.stringify(value)}\n`)
  return {
    clock,
    files,
    write,
    requests,
    appended,
    answers,
    verdicts,
    model,
    ask: async (id: string, question: string, more: object = {}) => {
      line({ at: Date.now(), id, kind: 'ask', question, screen: 'On screen\nFront app: Code, window "retry.ts"', ...more })
      await clock.advance(100)
    },
    /** The user has said no more: a draft is let go (issue 323). */
    commit: async (id: string) => {
      line({ at: Date.now(), id, kind: 'commit' })
      await clock.advance(100)
    },
    cancel: async (id: string) => {
      line({ at: Date.now(), id, kind: 'cancel' })
      await clock.advance(100)
    },
    last: () => answers.at(-1),
    states: () => answers.map(({ id, attempt, state }) => `${id} ${attempt} ${state}`),
  }
}

// Value: protects=issue 320: a question is answered by a copy while the main conversation goes on, and what was said is known
//   to it afterwards; fails_when=the question goes into the inbox, the answer reaches no file, or the main conversation
//   hears nothing of it; seam=a stand-in for the model; no_claim=how fast it is (scripts/side-live-check)
test('a Side question is answered beside the inbox, and the main conversation gets a row about it', async ($, on) => {
  // Arrange
  const w = await walkthrough($, on)
  // Act
  await w.ask('q1', 'なぜ400？')
  // Assert
  expect(w.requests).toHaveLength(1)
  expect(w.requests[0]).toMatchObject({ from: {}, effort: 'low', maxTokens: 400 })
  expect(String(w.requests[0]?.prompt)).toContain('The question: なぜ400？')
  expect(w.last()).toMatchObject({ v: 1, id: 'q1', attempt: 1, text: '400 は形の間違いです', state: 'done' })
  expect(w.answers[0]).toMatchObject({ id: 'q1', rev: 1, text: '', state: 'received' })
  expect(w.appended).toEqual([
    '[HUD] For your record. The user asked beside your work: 「なぜ400？」. A copy of you answered: 「400 は形の間違いです」. Do not answer it again; keep to it, or correct it when it is wrong.',
  ])
  expect(w.files.has(`${BRIDGE}/inbox.jsonl`)).toBe(false)
})

// Value: protects=without a question no request goes out; fails_when=a poll asks the model on its own
test('no model is asked while the user asks nothing', async ($, on) => {
  const w = await walkthrough($, on)
  await w.clock.advance(5_000)
  expect(w.requests).toEqual([])
})

// Value: protects=the next question may speak of the one before; fails_when=its copy, which starts from the main
//   conversation, is not told
test('the next copy is told the questions before and what the main conversation does', async ($, on) => {
  const w = await walkthrough($, on)
  await w.ask('q1', 'この印は？')
  await w.ask('q2', 'なぜ緑？')
  const prompt = String(w.requests[1]?.prompt)
  expect(prompt).toContain('- 「この印は？」 You answered: 「400 は形の間違いです」')
  expect(prompt).toContain('The main conversation: it waits for the user.')
})

// Value: protects=a wish that changes the work goes to the main conversation; fails_when=a copy that cannot act answers it, or
//   the mark is shown as text
test('an answer that begins with >main hands the question over', async ($, on) => {
  const w = await walkthrough($, on)
  w.model.reply = async () => ({ text: '>main\nページに直します' })
  await w.ask('q1', 'もっと詳しくページにして')
  expect(w.last()).toMatchObject({ state: 'handed', text: '' })
  expect(w.appended).toEqual([])
})

// Value: protects=a newer question takes the place of the one before; fails_when=a late answer of the first is drawn over the
//   second, or both are written
test('a second question ends the first, whose late answer is not written', async ($, on) => {
  // Arrange: the first request hangs until the second was answered
  const w = await walkthrough($, on)
  let finishFirst: (() => void) | undefined
  w.model.reply = (e) =>
    String(e.prompt).includes('一つ目') && !String(e.prompt).includes('二つ目')
      ? new Promise((resolve) => (finishFirst = () => resolve({ text: '遅い答え' })))
      : Promise.resolve({ text: '二つ目の答え' })
  // Act
  await w.ask('q1', '一つ目')
  await w.ask('q2', '二つ目')
  finishFirst?.()
  await w.clock.advance(100)
  // Assert
  expect(w.last()).toMatchObject({ id: 'q2', state: 'done', text: '二つ目の答え' })
  expect(w.answers.some(({ text }) => text === '遅い答え')).toBe(false)
  expect(w.appended).toHaveLength(1)
})

// Value: protects=Stop, a cancelled question and another owner leave nothing that comes later; fails_when=words appear on the
//   screen after the user stopped them, or in somebody else's walkthrough
for (const [what, end] of [
  ['the user takes it back', (w: any) => w.cancel('q1')],
  ['a second Stop is pressed', async (w: any) => {
    // The question was asked under a Stop, which the user then lifted
    w.write(`${BRIDGE}/stop`, 'off')
    await w.clock.advance(200)
    w.write(`${BRIDGE}/stop`, 'on')
    await w.clock.advance(200)
  }],
  ['Stop is pressed', async (w: any) => (w.write(`${BRIDGE}/stop`, 'on'), w.clock.advance(100))],
  ['another session takes the walkthrough', async (w: any) => (w.write(`${BRIDGE}/owner`, 'sess-2\n'), w.clock.advance(700))],
] as const) {
  test(`an answer is not written any more once ${what}`, async ($, on) => {
    const w = await walkthrough($, on)
    let finish: (() => void) | undefined
    w.model.reply = () => new Promise((resolve) => (finish = () => resolve({ text: '遅い答え' })))
    if (what.startsWith('a second')) w.write(`${BRIDGE}/stop`, 'on')
    await w.ask('q1', 'なぜ400？')
    await end(w)
    finish?.()
    await w.clock.advance(700)
    expect(w.states()).toEqual(['q1 1 received'])
    expect(w.appended).toEqual([])
  })
}

// Value: protects=a request that fails for a moment is asked again, and a failure is said; fails_when=the user waits for an
//   answer that never comes, or a wrong key is tried again and again
test('a request is tried once more after 529, and a failure names its status', async ($, on) => {
  // Arrange
  const w = await walkthrough($, on)
  const replies: Reply[] = [{ reason: 'api-error', status: 529 }, { text: '二度目の答え' }, { reason: 'api-error', status: 401 }]
  w.model.reply = async () => replies.shift() ?? { text: '?' }
  // Act
  await w.ask('q1', '混んでいる')
  await w.clock.advance(600)
  const first = w.last()
  await w.ask('q2', '鍵が違う')
  await w.clock.advance(600)
  // Assert
  expect(first).toMatchObject({ id: 'q1', attempt: 2, state: 'done', text: '二度目の答え' })
  expect(w.last()).toMatchObject({ id: 'q2', attempt: 1, state: 'failed', status: 401 })
  expect(w.requests).toHaveLength(3)
})

// Value: protects=a reload of the plugin 15 s into a lookup costs the user no answer; fails_when=its line counts as an old one, or an
//   old question comes back an hour later; seam=the files as the plugin left them before the reload
test('a question that a reload cut off is asked again also after ten seconds, and not after a minute', async ($, on) => {
  const w = await walkthrough($, on, (write) => {
    const line = { at: Date.now() - 15_000, id: 'cut', kind: 'ask', question: 'なぜ400？', screen: '' }
    write(QUESTIONS, `${JSON.stringify({ ...line, at: Date.now() - 60_000, id: 'old' })}\n${JSON.stringify(line)}\n`)
    write(`${BRIDGE}/side-answer.json`, JSON.stringify({ v: 1, id: 'cut', attempt: 2, rev: 3, state: 'looking', text: '' }))
  })
  await w.clock.advance(200)
  expect(w.last()).toMatchObject({ id: 'cut', attempt: 3, state: 'done' })
  expect(w.requests).toHaveLength(1)
})

// Value: protects=a line that the HUD wrote twice, or that a Bridge from before a reload had answered, is asked once
//   fails_when=the same question costs two requests, or an old answer comes out of nowhere
test('a question written twice is asked once, and one from long ago not at all', async ($, on) => {
  const w = await walkthrough($, on)
  await w.ask('q1', 'なぜ400？')
  await w.ask('q1', 'なぜ400？')
  w.write(QUESTIONS, `${w.files.get(QUESTIONS)?.text}${JSON.stringify({ at: Date.now() - 60_000, id: 'old', kind: 'ask', question: '昔の質問', screen: '' })}\n`)
  await w.clock.advance(200)
  expect(w.requests).toHaveLength(1)
})

/** Lets what waits for no time go on: the writes of the piece before. */
async function rest(): Promise<void> {
  for (let turn = 0; turn < 50; turn++) await Promise.resolve()
}

/** Counts over all tests: a question heard once is not asked again, in whichever test it was. */
let asked = 0

/**
 * An engine in a few lines, for what the test kit cannot stand in for: a model that writes in pieces, and a copy with tools,
 * whose id the kit takes out of a stand-in's answer. Time stands still until the test lets it go on.
 */
function engine() {
  const files = new Map<string, string>()
  const answers: Record<string, unknown>[] = []
  /** What became of the spoken questions, one after the other (`side-spoken.json`). */
  const verdicts: Record<string, unknown>[] = []
  const appended: string[] = []
  const spawned: { prompt: string; subagentType: string }[] = []
  /** What the engine says to the rows to come: a refusal or an error. */
  const refusals: (string | Error)[] = []
  /** States whose file cannot be written. */
  const refusedStates: string[] = []
  const timers: { at: number; run: () => void }[] = []
  let now = 0
  /** The pieces of each request to come, and what it ends with. */
  const replies: { pieces: (string | Promise<string>)[]; result: unknown }[] = []
  const requests: { prompt: unknown }[] = []
  /** What the program that takes pictures prints, one after the other, and the windows it was asked for. */
  type Shot = { exitCode: number; stdout: string }
  const pictures: (Shot | Promise<Shot>)[] = []
  const taken: string[] = []
  const pictureFiles: string[] = []
  const removed: string[] = []
  const $ = {
    clock: {
      after: (ms: number, run: () => void) => {
        const timer = { at: now + ms, run }
        timers.push(timer)
        return { cancel: () => void timers.splice(timers.indexOf(timer) >>> 0, 1) }
      },
      sleep: (_ms: number): Promise<void> => Promise.resolve(),
    },
    process: {
      run: async (argv: string[]) => {
        // A copy of a picture that was taken already
        if (argv.some((word) => word.includes('base64 -D'))) return { exitCode: 0, stdout: '', stderr: '' }
        taken.push(argv.at(-2) ?? '')
        pictureFiles.push(argv.at(-1) ?? '')
        return { stderr: '', ...(await (pictures.shift() ?? { exitCode: 1, stdout: '' })) }
      },
    },
    fs: {
      write: async (path: string, text: string) => void files.set(path, text),
      remove: async (path: string) => void removed.push(path),
      rename: async (from: string, to: string) => {
        if (refusedStates.includes(JSON.parse(files.get(from) ?? '{}').state)) throw new Error('no space')
        files.set(to, files.get(from) ?? '')
        const value = JSON.parse(files.get(from) ?? '{}')
        if (to.endsWith('side-spoken.json')) verdicts.push(value.verdicts.at(-1))
        else answers.push(value)
      },
    },
    model: {
      stream: (request: { prompt: unknown }) => {
        const reply = replies.shift() ?? { pieces: [], result: { isAnswered: false, reason: 'empty-reply' } }
        const pieces = async function* () {
          // As the engine does it: nothing goes out before the first piece is asked for
          requests.push(request)
          for (const text of reply.pieces) {
            await rest()
            yield { text: await text }
          }
        }
        return Object.assign(pieces(), { result: Promise.resolve(reply.result) })
      },
    },
    agent: {
      spawn: async (request: { prompt: string; subagentType: string }) => {
        spawned.push(request)
        return { model: 'm', agentId: `copy-${spawned.length}` }
      },
      list: async () => [
        { id: 'before-reload', spawnedBy: 'desktop-walkthrough' },
        { id: 'someone', description: 'side question' },
      ],
    },
    plugin: { name: 'desktop-walkthrough' },
    session: {
      append: async (row: { message: { content: { text: string }[] } }) => {
        const refusal = refusals.shift()
        if (refusal instanceof Error) throw refusal
        if (refusal !== undefined) return { deny: refusal }
        appended.push(row.message.content[0]!.text)
        return {}
      },
      model: async () => 'm',
      messages: async () => [{ role: 'user', text: '割引を直して', toolUses: [] }],
    },
  }
  const place = { bridge: '/b', ownerKey: 'o', isStillOwner: async () => true, work: 'The main conversation: it is writing.', log: () => undefined }
  return {
    $: $ as never,
    place,
    replies,
    answers,
    verdicts,
    appended,
    spawned,
    refusals,
    refusedStates,
    requests,
    pictures,
    taken,
    /** The file of each picture. */
    files: () => pictureFiles,
    removed,
    /** Waits take their time from here on: {@link pass} ends them. */
    waitForReal: () => ($.clock.sleep = (ms) => new Promise((resolve) => timers.push({ at: now + ms, run: () => resolve() }))),
    ask: (question: string, window?: SideWindow) =>
      askSide($ as never, { at: 1, id: `e${++asked}-${question}`, question, screen: 'On screen', ...(window ? { window } : {}) }, place),
    /** The user says something (issue 323). Its request goes on by itself. */
    speak: async (id: string, question: string) => {
      void askSide($ as never, { at: 1, id, question, screen: 'On screen', isSpoken: true }, place)
      await rest()
      await rest()
    },
    /** They have said no more. */
    letGo: async (id: string) => {
      commitSide($ as never, id)
      await rest()
      await rest()
    },
    /** Let the time go on, and what is due run. */
    pass: async (ms: number) => {
      now += ms
      const due = timers.filter(({ at }) => at <= now)
      due.forEach((timer) => timers.splice(timers.indexOf(timer), 1))
      due.forEach(({ run }) => run())
      await rest()
    },
  }
}

/** One request of a copy with tools, which writes these pieces. Gives the effort it went out with. */
async function copyWrites($: never, index: number, pieces: string[], agentId = 'copy-1'): Promise<unknown> {
  let effort: unknown
  const next = (e: { effort?: unknown }) => {
    effort = e.effort
    const chunks = async function* () {
      for (const text of pieces) yield { kind: 'text', index: 0, text }
    }
    return Object.assign(chunks(), { result: Promise.resolve({ usage: {} }) })
  }
  for await (const _ of stepOfAgent($, { turnId: 't9', index, agentId, effort: 'max' } as never, next as never)) void _
  return effort
}

// Value: protects=a copy that outlived a reload of the plugin changes nothing while the engine cannot say whose agents run
//   fails_when=what the answer's file says of a lookup is not taken up, and its Write passes; seam=a list that fails, before any
//   test here has started a copy
test('while a copy from before a reload may still run, an agent that nobody can name does not write', async () => {
  const e = engine()
  ;(e.$ as { agent: { list: () => Promise<unknown> } }).agent.list = () => Promise.reject(new Error('busy'))
  const write = () => copyMayCall(e.$, 'who', 'Write', { file_path: '/a/x', content: '' })
  heardBefore(undefined)
  const before = await write()
  // It had begun to write its answer
  heardBefore(JSON.stringify({ v: 1, id: 'cut', attempt: 2, rev: 3, state: 'writing', text: '見つけた' }))
  const after = await write()
  heardBefore(undefined)
  expect(before).toBeUndefined()
  expect(after).toEqual({ deny: 'it is not known yet who asks: try again in a moment' })
})

// Value: protects=the words come while the model writes them, and a mark never shows; fails_when=the file is written once at
//   the end, a piece is written twice over, or half a mark is in it; seam=a stand-in for the engine
test('every piece of an answer is written at once, each with a higher number', async () => {
  // Arrange
  const e = engine()
  e.replies.push({ pieces: ['@p2.', 'b1\nこの', '式は\n', '>lo', 'ok x'], result: { isAnswered: true, text: '' } })
  // Act
  await e.ask('この式は？')
  const texts = e.answers.map(({ text }) => text)
  const revs = e.answers.map(({ rev }) => Number(rev))
  // Assert
  expect(texts.slice(0, 4)).toEqual(['', '@p2.', '@p2.b1\nこの', '@p2.b1\nこの式は\n'])
  expect(texts.some((text) => String(text).includes('>'))).toBe(false)
  expect(revs).toEqual([...revs].sort((one, other) => one - other))
  expect(new Set(revs).size).toBe(revs.length)
  stopSide()
})

// Value: protects=the wait has an end; fails_when=a request that hangs leaves the dot on the screen for good
test('a question without an answer after 20 s has failed', async () => {
  // Arrange
  const e = engine()
  e.replies.push({ pieces: [new Promise<string>(() => undefined)], result: { isAnswered: true, text: '' } })
  // Act
  void e.ask('なぜ400？')
  await rest()
  await e.pass(19_900)
  const before = e.answers.at(-1)
  await e.pass(200)
  // Assert
  expect(before).toMatchObject({ state: 'received' })
  expect(e.answers.at(-1)).toMatchObject({ state: 'failed', status: null })
})

// Value: protects=an answer that needs a file comes, from a copy that can only read; fails_when=the copy may change something,
//   its words before a tool call pass for the answer, it goes on after the question is over, or another agent is held back
//   seam=a stand-in for the engine; no_claim=a real copy (scripts/side-live-check)
test('a lookup is done by a copy that may only read, and its answer goes the same way', async () => {
  // Arrange
  const e = engine()
  e.replies.push({ pieces: ['>look retry.ts'], result: { isAnswered: true, text: '' } })
  // Act
  await e.ask('何回再試行する？')
  const looking = e.answers.at(-1)
  const efforts = [await copyWrites(e.$, 0, ['見てみます'])]
  await copyMayCall(e.$, 'copy-1', 'Read', { file_path: '/a/retry.ts' })
  await rest()
  const duringTheCall = e.answers.at(-1)
  const verdicts = await Promise.all([
    copyMayCall(e.$, 'copy-1', 'Read', { file_path: '/a/retry.ts' }),
    copyMayCall(e.$, 'copy-1', 'Bash', { command: 'git log -3 --oneline' }),
    copyMayCall(e.$, 'copy-1', 'Bash', { command: 'rm -rf x' }),
    copyMayCall(e.$, 'copy-1', 'Write', { file_path: '/a/x', content: '' }),
    copyMayCall(e.$, 'copy-1', 'mcp__chrome__click', {}),
    copyMayCall(e.$, 'someone', 'Write', { file_path: '/a/x', content: '' }),
    copyMayCall(e.$, undefined, 'Write', { file_path: '/a/x', content: '' }),
  ])
  efforts.push(await copyWrites(e.$, 1, ['@"retry.ts"\n', '5回です']))
  await endCopy(e.$, 'copy-1')
  const late = await copyMayCall(e.$, 'copy-1', 'Read', { file_path: '/a/retry.ts' })
  const others = await copyWrites(e.$, 0, ['他の作業'], 'someone')
  // Assert
  expect(looking).toMatchObject({ attempt: 2, state: 'looking', looking: 'retry.ts', text: '' })
  // What it said before the call is off the screen while the tool runs
  expect(duringTheCall).toMatchObject({ attempt: 3, state: 'looking', looking: 'retry.ts', text: '' })
  expect(e.spawned[0]?.subagentType).toBe('fork')
  expect(e.spawned[0]?.prompt).toContain('What to look up: retry.ts')
  const refused = { deny: 'this copy only reads' }
  expect(verdicts).toEqual(['may', 'may', refused, refused, refused, undefined, undefined])
  expect(e.answers.at(-1)).toMatchObject({ attempt: 3, state: 'done', text: '@"retry.ts"\n5回です' })
  expect(late).toEqual({ deny: 'the question was withdrawn: end now' })
  expect(efforts).toEqual(['low', 'low'])
  expect(others).toBe('max')
  expect(e.appended[0]).toContain('A copy of you answered: 「5回です」')
})

// Value: protects=an answer that a reload of the plugin cuts off comes all the same; fails_when=the question counts as answered,
//   or its new pieces count from one again and the HUD takes them for old ones; seam=a stand-in for the engine
test('a question that a reload cut off is asked again, and one that was answered is not', async () => {
  // Arrange
  const e = engine()
  const ask = (id: string) => askSide(e.$, { at: 1, id, question: 'なぜ？', screen: 'On screen' }, e.place)
  e.replies.push({ pieces: ['続きの答え'], result: { isAnswered: true, text: '' } })
  // Act
  heardBefore(JSON.stringify({ v: 1, id: 'cut', attempt: 2, rev: 7, state: 'writing', text: '続き' }))
  await ask('cut')
  const again = e.answers.at(-1)
  heardBefore(JSON.stringify({ v: 1, id: 'whole', attempt: 1, rev: 3, state: 'done', text: '答え' }))
  await ask('whole')
  // Assert
  expect(again).toMatchObject({ id: 'cut', attempt: 3, state: 'done', text: '続きの答え' })
  expect(e.answers.at(-1)).toEqual(again)
})

// Value: protects=a wish handed over does not swallow the question behind it; fails_when=its end clears the newer question, whose
//   answer is then never written; seam=a stand-in for the engine
test('a question asked while a wish is handed over is answered', async () => {
  // Arrange: the second question comes as the hand-over is written
  const e = engine()
  e.replies.push({ pieces: ['>main\n'], result: { isAnswered: true, text: '' } }, { pieces: ['二つ目の答え'], result: { isAnswered: true, text: '' } })
  let second: Promise<void> | undefined
  const place = { ...e.place, isStillOwner: async () => (e.answers.at(-1)?.state === 'handed' && (second ??= e.ask('二つ目')), true) }
  // Act
  await askSide(e.$, { at: 1, id: 'wish', question: '先にテストを見せて', screen: 'On screen' }, place)
  await second
  // Assert
  expect(e.answers.at(-1)).toMatchObject({ state: 'done', text: '二つ目の答え' })
})

// Value: protects=the main conversation knows what the user was told; fails_when=the engine refuses the row once and it is lost, or
//   an accepted row is written twice; seam=a stand-in for the engine
test('a row that the engine refuses is written again, once', async () => {
  const e = engine()
  e.refusals.push('busy', new Error('no session'))
  e.replies.push({ pieces: ['答え'], result: { isAnswered: true, text: '' } })
  await e.ask('なぜ？')
  expect(e.appended).toHaveLength(1)
})

// Value: protects=an answer that never reached the HUD is not told as one the user has read; fails_when=the last write fails and
//   the main conversation hears that the user knows; seam=a stand-in for the engine's files
test('an answer whose last piece cannot be written has failed', async () => {
  const e = engine()
  e.replies.push({ pieces: ['答え'], result: { isAnswered: true, text: '' } })
  e.refusedStates.push('done')
  await e.ask('書けない答え')
  expect(e.answers.at(-1)).toMatchObject({ state: 'failed' })
  expect(e.appended).toEqual([])
})

// Value: protects=the main conversation is told only what the user has read; fails_when=an answer that was taken back while its
//   last piece was written is kept and told; seam=a stand-in for the engine
test('an answer that is taken back at its last piece is told to nobody', async () => {
  // Arrange
  const e = engine()
  e.replies.push({ pieces: ['短い答え'], result: { isAnswered: true, text: '' } })
  const place = { ...e.place, isStillOwner: async () => (e.answers.at(-1)?.text === '短い答え' && stopSide(), true) }
  // Act
  await askSide(e.$, { at: 1, id: 'back', question: 'なぜ？', screen: 'On screen' }, place)
  // Assert
  expect(e.appended).toEqual([])
  expect(sideRows().some(({ id }) => id === 'back')).toBe(false)
})

// Value: protects=the main conversation takes no turn of its own for a lookup, and a copy that outlived a reload of the plugin changes
//   nothing; fails_when=the engine reports the copy to the main conversation, or the copy passes for one of the agent's own
//   seam=a stand-in for the engine's list of agents; no_claim=that the engine asks (scripts/side-live-check)
test('a copy reports to nobody and may do nothing once its question is unknown, and other agents are left alone', async () => {
  const e = engine()
  e.replies.push({ pieces: ['>look x'], result: { isAnswered: true, text: '' } })
  await e.ask('調べもの')
  expect(await Promise.all(['copy-1', 'before-reload', 'someone', 'unknown'].map((id) => isReportOfCopy(e.$, id)))).toEqual([true, true, false, false])
  expect(await copyMayCall(e.$, 'before-reload', 'Write', { file_path: '/a/x', content: '' })).toEqual({ deny: 'the question was withdrawn: end now' })
  expect(await copyMayCall(e.$, 'someone', 'Write', { file_path: '/a/x', content: '' })).toBeUndefined()
  stopSide()
})

/** Ends what a test's pictures left: the module keeps one watch over the files, on the clock of the engine that began it. */
async function endOf(e: ReturnType<typeof engine>): Promise<void> {
  stopSide()
  for (let turn = 0; turn < 4; turn++) await e.pass(21_000)
}

const TERMINAL: SideWindow = { number: 41, title: 'zsh', frame: [60, 40, 1200, 750] }
const shown = (data: string) => ({ exitCode: 0, stdout: `/b/side-window-draft.jpg\n  pixelWidth: 1568\n  pixelHeight: 980\n${data}\n` })

// Value: protects=issue 321: a question about a terminal is answered from what is on it, and the HUD can see whether the line is
//   still there; fails_when=the copy gets no picture or not its size, the HUD does not learn what the pixels count in, or the
//   second picture comes after the answer has ended; seam=a stand-in for the program that takes pictures
//   no_claim=a real picture (scripts/side-live-check --places)
test('a window that says too little goes along as a picture, and is taken again when the copy points into it', async () => {
  // Arrange
  const e = engine()
  e.waitForReal()
  e.pictures.push(shown('AAAA\nBBBB'), shown('CCCC'))
  e.replies.push({ pieces: ['@x400,', '310\nこの行', 'です'], result: { isAnswered: true, text: '' } })
  // Act
  await e.ask('このエラーの行どこ？', TERMINAL)
  // Assert
  const [message] = (e.requests[0]?.prompt ?? []) as { content: { type: string; text?: string; source?: unknown }[] }[]
  expect(message?.content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAABBBB' } })
  expect(message?.content[1]?.text).toContain('1568 × 980')
  expect(e.taken).toEqual(['41', '41'])
  const { picture } = e.answers.at(-1) as { picture: Record<string, unknown> }
  expect(picture).toMatchObject({ width: 1568, height: 980, frame: [60, 40, 1200, 750], window: 41 })
  expect(String(picture['file'])).toMatch(/^\/b\/side-window-asked-\d\.jpg$/)
  expect(picture['now']).toBe(String(picture['file']).replace('asked', 'now'))
  // The HUD asks once more before each further place, and nobody else's question is looked at
  await lookAgain(e.$, '/b', String(e.answers.at(-1)?.['id']))
  await lookAgain(e.$, '/b', 'another')
  expect(e.taken).toEqual(['41', '41', '41'])
  await endOf(e)
})

// Value: protects=no picture of the user's screen stays on the disk, whatever became of the question: nobody asked it, it was for
//   somebody else in the room, or it was handed over; fails_when=only an answer takes them away, or they go while a question that
//   needs them is still answered; seam=a stand-in for the engine's clock and files
test('pictures go once no question needs them, also when none was asked', async () => {
  // Arrange: the field opens over a terminal and closes again
  const e = engine()
  e.waitForReal()
  const window = { ...TERMINAL, number: 44 }
  void preparePictures(e.$, '/b', 'draft', window)
  await rest()
  endPictures()
  await e.pass(600)
  // Act: a question that is answered for longer than the pictures stay
  let finish: (text: string) => void = () => undefined
  e.pictures.push(shown('AAAA'))
  e.replies.push({ pieces: [new Promise<string>((resolve) => (finish = resolve))], result: { isAnswered: true, text: '' } })
  void e.ask('長い答え', window)
  await rest()
  await e.pass(19_000)
  await e.pass(19_000)
  // Only the bytes of a draft are wanted: its file has gone already, so that a reload of the plugin leaves none
  const drafts = e.files().filter((file) => file.includes('-draft-'))
  const early = [...e.removed]
  const during = e.removed.filter((file) => /-(?:asked|now)-\d\.jpg$/.test(file)).length
  finish('>main\n')
  await rest()
  for (let turn = 0; turn < 4; turn++) await e.pass(21_000)
  // Assert
  expect(drafts.length).toBeGreaterThan(1)
  expect(new Set(drafts).size).toBe(drafts.length)
  expect(early).toEqual(expect.arrayContaining(drafts))
  expect(during).toBe(0)
  expect(e.removed.filter((file) => /-(?:asked|now)-\d\.jpg$/.test(file))).toHaveLength(8)
})

// Value: protects=a line that has scrolled away is told from one that is there, also when the next question is prepared
//   meanwhile; fails_when=pictures for the next question are written over the one that the copy saw; seam=the files' names
test('the picture of a question is not written over by pictures for the next one', async () => {
  const e = engine()
  e.waitForReal()
  const window = { ...TERMINAL, number: 45 }
  e.pictures.push(shown('AAAA'))
  e.replies.push({ pieces: ['答え'], result: { isAnswered: true, text: '' } })
  await e.ask('この行は？', window)
  const { picture } = e.answers.at(-1) as { picture: { file: string; now: string } }
  const count = e.files().length
  void preparePictures(e.$, '/b', 'next', window)
  for (let turn = 0; turn < 6; turn++) await e.pass(600)
  endPictures()
  await e.pass(600)
  const later = e.files().slice(count)
  expect(later.length).toBeGreaterThan(4)
  expect(later).not.toContain(picture.file)
  expect(later).not.toContain(picture.now)
  await endOf(e)
})

// Value: protects=a reload of the plugin takes no picture of the screen; fails_when=the windows of questions that were written since
//   the walkthrough began are taken again; seam=the file as the plugin left it
test('windows from before a reload are not taken again', async ($, on) => {
  const taken: string[] = []
  on('process.run', (_: unknown, e: any) => {
    taken.push(e.argv.at(-2))
    return { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const end = (id: string) => `${JSON.stringify({ at: Date.now(), id, kind: 'end' })}\n`
  const line = (id: string, at: number) => `${JSON.stringify({ at, id, kind: 'prepare', window: { number: { old: 7, new: 8 }[id] ?? 9, title: 'zsh', frame: [0, 0, 800, 600] } })}\n`
  const w = await walkthrough($, on, (write) => write(QUESTIONS, line('old', Date.now() - 60_000) + line('closed', Date.now()) + end('closed')))
  await w.clock.advance(300)
  expect(taken).toEqual([])
  w.write(QUESTIONS, `${w.files.get(QUESTIONS)?.text}${line('new', Date.now())}`)
  await w.clock.advance(300)
  expect(new Set(taken)).toEqual(new Set(['8']))
})

// Value: protects=the user's screen: a picture goes out only when a copy says that the question needs it, and it is of what the user
//   asked about; fails_when=it goes with the first request, before anybody knows that it is a question; or it is taken seconds
//   later, of a tab that the user has gone to since; seam=a stand-in for the engine; no_claim=that a model asks for it when it should
test('a spoken question sends the window as it was asked, and only once it was let go and its copy asked to see it', async () => {
  // Arrange
  const e = engine()
  e.waitForReal()
  e.pictures.push(shown('AAAA'), shown('BBBB'))
  e.replies.push(
    { pieces: ['>see\n'], result: { isAnswered: true, text: '' } },
    { pieces: ['@x400,310\nこの行です'], result: { isAnswered: true, text: '' } },
  )
  const ask = (id: string, question: string) => askSide(e.$, { at: 1, id, question, screen: 'On screen', isSpoken: true, window: { ...TERMINAL, number: 47 } }, e.place)
  // Act
  void ask('said', 'このエラーの行どこ')
  for (let turn = 0; turn < 4; turn++) await rest()
  const before = [e.requests.length, e.taken.length]
  await e.pass(2_000)
  commitSide(e.$, 'said')
  for (let turn = 0; turn < 8; turn++) await rest()
  // Assert
  expect(before).toEqual([1, 1])
  expect(String(e.requests[0]?.prompt)).toContain('>see')
  expect(JSON.stringify(e.requests[0]?.prompt)).not.toContain('AAAA')
  expect(JSON.stringify(e.requests[1]?.prompt)).toContain('AAAA')
  expect(JSON.stringify(e.requests[1]?.prompt)).not.toContain('>see')
  expect(e.answers.at(-1)).toMatchObject({ id: 'said', attempt: 2, state: 'done', text: '@x400,310\nこの行です' })
  await endOf(e)
})

// Value: protects=a picture that was taken for words in the room goes to nobody; fails_when=a written question about the same window
//   takes it from there within a second; seam=a stand-in for the engine
test('a written question does not get the picture of a spoken one', async () => {
  const e = engine()
  e.waitForReal()
  const window = { ...TERMINAL, number: 53 }
  e.pictures.push(shown('AAAA'), shown('BBBB'))
  e.replies.push({ pieces: ['>none\n'], result: { isAnswered: true, text: '' } }, { pieces: ['答え'], result: { isAnswered: true, text: '' } })
  void askSide(e.$, { at: 1, id: 'aside-2', question: 'お昼どうする', screen: 'On screen', isSpoken: true, window }, e.place)
  for (let turn = 0; turn < 4; turn++) await rest()
  await e.ask('この行は？', window)
  expect(JSON.stringify(e.requests[1]?.prompt)).toContain('BBBB')
  await endOf(e)
})

// Value: protects=the answer that the user reads: words to somebody else in the room do not take it away; fails_when=a copy that
//   needs the picture to know that they were no question has taken its place by then, or an empty answer is kept and told
test('words that turn out to be no question once the window was seen leave the answer before them alone', async () => {
  // Arrange: a written question is still answered
  const e = engine()
  e.waitForReal()
  let finish: (text: string) => void = () => undefined
  e.pictures.push(shown('AAAA'))
  e.replies.push(
    { pieces: ['一つ目の', new Promise<string>((resolve) => (finish = resolve))], result: { isAnswered: true, text: '' } },
    { pieces: ['>see\n'], result: { isAnswered: true, text: '' } },
    { pieces: ['>none\n'], result: { isAnswered: true, text: '' } },
  )
  void e.ask('一つ目の質問')
  await rest()
  // Act
  void askSide(e.$, { at: 1, id: 'aside', question: 'これ変じゃない', screen: 'On screen', isSpoken: true, window: { ...TERMINAL, number: 48 } }, e.place)
  for (let turn = 0; turn < 4; turn++) await rest()
  commitSide(e.$, 'aside')
  for (let turn = 0; turn < 8; turn++) await rest()
  finish('答え')
  for (let turn = 0; turn < 4; turn++) await rest()
  // Assert
  expect(e.requests).toHaveLength(3)
  expect(e.answers.at(-1)).toMatchObject({ state: 'done', text: '一つ目の答え' })
  expect(sideRows().some(({ id }) => id === 'aside')).toBe(false)
  expect(e.appended).toHaveLength(1)
  await endOf(e)
})

// Value: protects=a spoken question has an end also without Screen Recording; fails_when=its second request may ask for the window
//   again, or a second `>see` starts a third one; seam=a program that takes no picture; no_claim=what a model does then
test('a spoken question whose window gives no picture ends after its second request', async () => {
  // Arrange
  const e = engine()
  e.waitForReal()
  e.replies.push(
    { pieces: ['>see\n'], result: { isAnswered: true, text: '' } },
    { pieces: ['>see\n'], result: { isAnswered: true, text: '' } },
    { pieces: ['もう一度'], result: { isAnswered: true, text: '' } },
  )
  // Act
  void askSide(e.$, { at: 1, id: 'dark', question: 'このエラーの行どこ', screen: 'On screen', isSpoken: true, window: { ...TERMINAL, number: 50 } }, e.place)
  for (let turn = 0; turn < 4; turn++) await rest()
  commitSide(e.$, 'dark')
  for (let turn = 0; turn < 8; turn++) await rest()
  // Assert
  expect(e.requests).toHaveLength(2)
  expect(JSON.stringify(e.requests[1]?.prompt)).not.toContain('>see')
  expect(e.answers.at(-1)).toMatchObject({ id: 'dark', attempt: 2, state: 'failed' })
  expect(e.appended).toEqual([])
  await endOf(e)
})

// Value: protects=the user is told when a copy wrote no words, and the main conversation hears of no answer; fails_when=a ref alone
//   counts as an answer: a dot goes and nothing comes, and the row says that the user got one; seam=a stand-in for the engine
test('an answer without words has failed', async () => {
  const e = engine()
  e.replies.push({ pieces: ['@e1\n'], result: { isAnswered: true, text: '' } })
  await e.ask('実行はどこ？')
  expect(e.answers.at(-1)).toMatchObject({ state: 'failed', status: null })
  expect(e.appended).toEqual([])
  stopSide()
})

// Value: protects=over a terminal in which a program works the picture is ready as the question goes out, and one of another tab
//   never goes; fails_when=the title is compared with the sign that turns in it, or not at all; seam=the engine's stand-in
test('a picture is of the same window though the sign in its title has turned, and not when the title is another one', async () => {
  // Arrange
  const e = engine()
  e.waitForReal()
  const tab = (title: string): SideWindow => ({ ...TERMINAL, number: 51, title })
  e.pictures.push(shown('AAAA'))
  e.replies.push(...['一つ目', '二つ目', '三つ目'].map((text) => ({ pieces: [text], result: { isAnswered: true, text: '' } })))
  void preparePictures(e.$, '/b', 'draft', tab('✳ build'))
  await rest()
  endPictures()
  // Act
  await e.ask('進んでる？', tab('⠂ build'))
  const taken = e.taken.length
  await e.ask('これは？', tab('⠂ test'))
  await e.ask('この鍵は？', tab('🔒 build'))
  // Assert
  expect(taken).toBe(1)
  expect(JSON.stringify(e.requests[0]?.prompt)).toContain('AAAA')
  expect(e.taken).toHaveLength(3)
  expect(JSON.stringify(e.requests.slice(1).map(({ prompt }) => prompt))).not.toContain('AAAA')
  await endOf(e)
})

// Value: protects=a question that is asked anew after a reload of the plugin shows nothing that it is not about; fails_when=the window
//   is taken as it is then, after the question: one from half a second ago counts too, as the user may be in another tab since; or
//   one that came as this Bridge began loses its picture; seam=lines that stand there as the plugin is loaded, and an old one
test('a question from before a reload is answered without a picture of what the window shows now', async ($, on) => {
  const taken: string[] = []
  on('process.run', (_: unknown, e: any) => {
    if (e.argv.some((word: string) => word.includes('screencapture'))) taken.push(e.argv.at(-1))
    return { value: { ...shown('AAAA'), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const window = { ...TERMINAL, number: 54 }
  const before = JSON.stringify({ at: Date.now() - 500, id: 'before', kind: 'ask', question: 'この行は？', screen: 'On screen', window })
  const w = await walkthrough($, on, (write) => write(QUESTIONS, `${before}\n`))
  const first = w.last()
  expect(taken).toEqual([])
  await w.ask('late', 'このエラーの行どこ？', { at: Date.now() - 5_000, window })
  expect(first).toMatchObject({ id: 'before', state: 'done' })
  expect(w.last()).toMatchObject({ id: 'late', state: 'done' })
  expect(taken).toEqual([])
  await w.ask('now', 'こっちは？', { window })
  expect(taken).not.toEqual([])
})

// Value: protects=a question that comes as the Bridge begins has its picture; fails_when=all that stands in the file at the first look
//   counts as asked before a reload; seam=a line of the moment the session starts
test('a question of the moment the plugin was loaded goes with its picture', async ($, on) => {
  const taken: string[] = []
  on('process.run', (_: unknown, e: any) => {
    if (e.argv.some((word: string) => word.includes('screencapture'))) taken.push(e.argv.at(-1))
    return { value: { ...shown('AAAA'), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // The clock of the check begins after this line is written, on a busy Mac more than 50 ms later
  const line = () => JSON.stringify({ at: Date.now() + 5_000, id: 'first', kind: 'ask', question: 'この行は？', screen: 'On screen', window: { ...TERMINAL, number: 55 } })
  const w = await walkthrough($, on, (write) => write(QUESTIONS, `${line()}\n`))
  expect(w.last()).toMatchObject({ id: 'first', state: 'done' })
  expect(taken).not.toEqual([])
})

// Value: protects=the second place in a terminal's answer is compared with a picture of that moment; fails_when=the HUD's line
//   `look` no longer reaches the Bridge, and each further place loses its pointer; seam=the lines of the HUD and a stand-in for
//   the program that takes pictures; no_claim=the comparing (W458, W459)
test('a look line takes the window of the question once more', async ($, on) => {
  const taken: string[] = []
  on('process.run', (_: unknown, e: any) => {
    if (e.argv.some((word: string) => word.includes('screencapture'))) taken.push(e.argv.at(-1))
    return { value: { ...shown('AAAA'), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const w = await walkthrough($, on)
  w.model.reply = async () => ({ text: '@x400,310\nこの行です' })
  await w.ask('q', 'このエラーの行どこ？', { window: { ...TERMINAL, number: 52 } })
  const before = taken.length
  w.write(QUESTIONS, `${w.files.get(QUESTIONS)?.text}${JSON.stringify({ at: Date.now(), id: 'q', kind: 'look' })}\n`)
  await w.clock.advance(100)
  expect(w.last()).toMatchObject({ id: 'q', state: 'done' })
  expect(before).toBe(2)
  expect(taken).toHaveLength(3)
  expect(taken.at(-1)).toContain('/side-window-now-')
})

// Value: protects=a copy with tools changes nothing also when nobody can say whose it is; fails_when=the engine's list of agents
//   fails or lacks a copy that has just begun, and the copy passes for one of the agent's own; seam=a list that fails
test('an agent that nobody can name only reads as long as it may be a copy of ours', async () => {
  const e = engine()
  const agents = (e.$ as { agent: { list: () => Promise<unknown> } }).agent
  const write = () => copyMayCall(e.$, 'who', 'Write', { file_path: '/a/x', content: '' })
  agents.list = () => Promise.reject(new Error('busy'))
  heardBefore(JSON.stringify({ v: 1, id: 'cut', attempt: 2, rev: 3, state: 'looking', text: '' }))
  const without = await write()
  const reads = await copyMayCall(e.$, 'who', 'Read', { file_path: '/a/x' })
  // The engine answers, and names it not: a workflow's agent, or one of the engine's own
  agents.list = () => Promise.resolve([])
  const unlisted = await write()
  // One of ours is being started, and has begun before the engine lists it
  let started: (agent: object) => void = () => undefined
  const { agent } = e.$ as { agent: { spawn: () => Promise<unknown> } }
  agent.spawn = () => new Promise((resolve) => (started = resolve))
  e.replies.push({ pieces: ['>look x'], result: { isAnswered: true, text: '' } })
  void e.ask('調べもの')
  for (let turn = 0; turn < 4; turn++) await rest()
  const early = await write()
  started({ model: 'm', agentId: 'late' })
  await rest()
  expect(without).toEqual({ deny: 'it is not known yet who asks: try again in a moment' })
  expect(reads).toBeUndefined()
  expect(unlisted).toBeUndefined()
  expect(early).toEqual({ deny: 'it is not known yet who asks: try again in a moment' })
  stopSide()
})

// Value: protects=Stop ends what was sent before it; fails_when=a question that the Bridge reads a moment after Stop counts as one
//   asked under Stop, is answered, and stands in the conversation; seam=the HUD's word whether Stop was on
test('a question sent right before Stop is not answered, and one asked under Stop is', async ($, on) => {
  const w = await walkthrough($, on)
  w.write(`${BRIDGE}/stop`, 'on')
  await w.ask('before', 'なぜ400？', { underStop: false })
  const ended = w.requests.length
  await w.ask('under', 'なぜ400？', { underStop: true })
  expect(ended).toBe(0)
  expect(w.last()).toMatchObject({ id: 'under', state: 'done' })
})

// Value: protects=no question waits for a picture that does not come; fails_when=a terminal without the leave for pictures, or a
//   program that hangs, costs the answer
test('a question goes without its picture when there is none', async () => {
  const e = engine()
  e.pictures.push({ exitCode: 1, stdout: '' })
  e.replies.push({ pieces: ['見えません'], result: { isAnswered: true, text: '' } })
  await e.ask('この画面は？', { ...TERMINAL, number: 42 })
  expect(JSON.stringify(e.requests[0]?.prompt)).not.toMatch(/"image"|@x<x>/)
  expect(e.answers.at(-1)).toMatchObject({ state: 'done', text: '見えません' })
  expect(e.answers.at(-1)).not.toHaveProperty('picture')
  await endOf(e)
})

// Value: protects=as above, for a program that never ends; fails_when=the question waits for its picture for ever
test('a question waits a second for its picture and no longer', async () => {
  // Arrange
  const e = engine()
  e.waitForReal()
  let end: (shot: { exitCode: number; stdout: string }) => void = () => undefined
  e.pictures.push(new Promise((resolve) => (end = resolve)))
  e.replies.push({ pieces: ['見えません'], result: { isAnswered: true, text: '' } })
  // Act
  void e.ask('この画面は何？', { ...TERMINAL, number: 46 })
  await rest()
  await e.pass(900)
  const early = e.answers.at(-1)
  await e.pass(200)
  await rest()
  // Assert
  expect(early).toMatchObject({ state: 'received' })
  expect(e.answers.at(-1)).toMatchObject({ state: 'done', text: '見えません' })
  end({ exitCode: 1, stdout: '' })
  await rest()
  await endOf(e)
})

// Value: protects=the first word does not wait for the picture: it is there when the question goes out; fails_when=it is taken only
//   then, one of the window before is sent, or pictures go on after the question
test('pictures are taken while a question is written, and end with it', async () => {
  // Arrange
  const e = engine()
  e.waitForReal()
  const window = { ...TERMINAL, number: 43 }
  e.pictures.push(shown('ONE1'), shown('TWO2'), shown('LAST'))
  e.replies.push({ pieces: ['答え'], result: { isAnswered: true, text: '' } })
  // Act
  void preparePictures(e.$, '/b', 'draft', window)
  await rest()
  await e.pass(600)
  await e.pass(600)
  endPictures()
  await e.ask('この行は？', window)
  const whenSent = e.taken.length
  await e.pass(5_000)
  // Assert
  const [message] = (e.requests[0]?.prompt ?? []) as { content: { source?: { data: string } }[] }[]
  expect(message?.content[0]?.source?.data).toBe('LAST')
  expect([whenSent, e.taken.length]).toEqual([3, 3])
  await endOf(e)
})

// Value: protects=a lookup has an end, and nothing of it comes after a newer question; fails_when=the user waits for ever, or
//   the copy of an old question writes into the new one's answer
test('a lookup ends after 45 s, and a newer question ends it at once', async () => {
  const e = engine()
  const look = { pieces: ['>look x'], result: { isAnswered: true, text: '' } }
  e.replies.push(look)
  await e.ask('遅い調べもの')
  await e.pass(44_000)
  const before = e.answers.at(-1)?.state
  await e.pass(2_000)
  const after = e.answers.at(-1)?.state
  e.replies.push(look, { pieces: ['二つ目の答え'], result: { isAnswered: true, text: '' } })
  await e.ask('調べもの')
  await e.ask('次の質問')
  const count = e.answers.length
  await copyWrites(e.$, 0, ['遅れた答え'], 'copy-2')
  await endCopy(e.$, 'copy-2')
  expect([before, after]).toEqual(['looking', 'failed'])
  expect(e.answers.at(-1)).toMatchObject({ text: '二つ目の答え', state: 'done' })
  expect(e.answers).toHaveLength(count)
})

// Value: protects=a question right after /clear is answered too; fails_when=there is no conversation to copy and the user hears
//   only that it failed
test('without a conversation to copy the last messages go along as text', async () => {
  const e = engine()
  const asked: { from?: object; model?: string; prompt: string }[] = []
  const { model } = e.$ as { model: { stream: (request: never) => unknown } }
  const stream = model.stream
  model.stream = (request: never) => (asked.push(request), stream(request))
  e.replies.push({ pieces: [], result: { isAnswered: false, reason: 'nothing-to-fork' } }, { pieces: ['答え'], result: { isAnswered: true, text: '' } })
  await e.ask('これは？')
  expect(asked.map(({ from, model: name }) => [from !== undefined, name])).toEqual([
    [true, undefined],
    [false, 'm'],
  ])
  expect(asked[1]?.prompt).toContain('The conversation so far\nuser: 割引を直して')
  expect(e.answers.at(-1)).toMatchObject({ state: 'done', text: '答え' })
})

// Value: protects=the user never sees a mark or half of one; fails_when=a piece that ends inside a line with a meaning is shown,
//   or a quoted line further down hands the question over
test('a text is read while it arrives: a line that begins with > is held back until it is whole', () => {
  const pieces = ['', '>', '>lo', '>look retry', '>look retry.ts\n']
  expect(pieces.map((raw) => readSide(raw, false))).toEqual([
    { text: '', isMain: false },
    { text: '', isMain: false },
    { text: '', isMain: false },
    { text: '', isMain: false },
    { text: '', look: 'retry.ts', isMain: false },
  ])
  expect(readSide('>main', false)).toEqual({ text: '', isMain: false })
  expect(readSide('\n>main\n', false)).toEqual({ text: '', isMain: true })
  expect(readSide('答えです\n>main', true)).toEqual({ text: '答えです', isMain: false })
  expect(readSide('@p2.b1\n合計です\n>look 送料', true)).toEqual({ text: '@p2.b1\n合計です', look: '送料', isMain: false })
})

// Value: protects=the copy runs beside the user's work with the session's rights and only reads; fails_when=a command that
//   writes, sends, or holds a second command gets through
test('a copy may use what reads and nothing else', () => {
  const allowed = [
    'git log -5 --oneline',
    'git show HEAD~2:packages/dw/src/dw.ts',
    'git diff main...HEAD --stat',
    'git status --short',
    'git blame -L 10,20 hooks/side.ts',
    'git ls-files hooks',
    'gh issue view 320 --comments',
    'gh pr view 333 --json title,state',
  ]
  const refused = [
    'git diff --output=x',
    'git diff --output x',
    'git log -p --ext-diff',
    'git show --textconv HEAD',
    'gh pr view 1 --web',
    'gh issue view 1 -w',
    'gh issue view 1 -cw',
    'gh pr view 1 -cwR a/b',
    'git log; rm x',
    'git log && rm x',
    'git log | tee x',
    'git log > x',
    'git log $(rm x)',
    'git log `rm x`',
    'git log "a b"',
    "git log 'x'",
    'git log\nrm x',
    'git -C /x log',
    'git -c core.pager=x log',
    'git push',
    'git checkout main',
    'git branch -D x',
    'gh pr merge 1',
    'gh api -X DELETE x',
    'sort -o x y',
    'cat x',
    'ls',
    'sed -i s/a/b/ x',
    'FOO=1 git log',
    '',
  ]
  expect(allowed.filter((command) => !sideMayUse('Bash', { command }))).toEqual([])
  expect(refused.filter((command) => sideMayUse('Bash', { command }))).toEqual([])
  expect(sideMayUse('Bash', { command: 'git log', run_in_background: true })).toBe(false)
  expect(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch'].every((tool) => sideMayUse(tool, {}))).toBe(true)
  expect(['Edit', 'Write', 'NotebookEdit', 'Agent', 'Skill', 'mcp__x__y', 'ToolSearch'].some((tool) => sideMayUse(tool, {}))).toBe(false)
})

// Value: protects=the words that were tried with 20 questions; fails_when=one is lost on a rewrite
//   no_claim=that a model follows them (scripts/side-live-check)
test('a copy is told how to answer, what is on the screen and what goes on', () => {
  const elements = 'Elements of the front window\n@e1 tab "retry.ts" 1,2,3,4'
  const ask = { at: 1, id: 'q', question: ' なぜ400？ ', screen: 'On screen\nFront app: Code', elements }
  const work = mainWork({ name: 'Bash pnpm test', startedAt: 1_000 }, true, 13_400)
  const prompt = sidePrompt(ask, [{ question: '前の\n質問', answer: '前の答え' }], work)
  expect(prompt).toContain(elements)
  expect(prompt.startsWith('[HUD] Side question. The user watches the screen while the main conversation goes on, and asks this beside it.')).toBe(true)
  for (const part of [
    'You have no tools, and nothing you write reaches the main conversation\'s work.',
    "- In the user's language. One fact a line, 24 full-width characters a line at most, 3 lines at most. No Markdown.",
    '>look <what you will look up, under 20 characters>',
    '>main   alone, first',
    'On screen\nFront app: Code',
    '- 「前の 質問」 You answered: 「前の答え」',
    'The main conversation: Bash pnpm test has been running for 12 s.\nThe question: なぜ400？',
  ])
    expect(prompt).toContain(part)
  const lookup = lookupPrompt(ask, [], work, 'retry.ts')
  expect(lookup).toContain('What to look up: retry.ts')
  expect(lookup.includes('>look')).toBe(false)
  expect(lookup.includes('>main')).toBe(false)
})

// Spoken questions (issue 323)

// Value: protects=issue 323: a copy knows that a question was spoken and may be meant for somebody else, and hears of `>next`
//   only with a Next dialog open; fails_when=a phone call is answered, or a voice presses a Dialog that is not there;
//   no_claim=how well a model judges it (scripts/side-live-check and the user's own voice)
test('a copy is told of a spoken question that it may be for nobody here, and of 次へ only beside a Next dialog', async ($, on) => {
  const w = await walkthrough($, on)
  await w.ask('q1', '書いた質問')
  await w.ask('q2', '話した質問', { isSpoken: true })
  await w.ask('q3', '次いって', { isSpoken: true, card: 'card-7' })
  const told = w.requests.map(({ prompt }) => ['>none ', '>next ', 'was spoken'].map((words) => String(prompt).includes(words)))
  expect(told).toEqual([
    [false, false, false],
    [true, false, true],
    [true, true, true],
  ])
})

// Value: protects=issue 323: words that were not meant for the walkthrough leave nothing: no row for the main conversation, no
//   Answer in the Mirror, and the answer that the user reads or waits for goes on; fails_when=「なるほど」 beside a lookup ends the
//   lookup, or a call of the user's is told to the agent; seam=a stand-in for the engine; no_claim=what the HUD shows of it (W413)
test('words that were for nobody here leave nothing, and the question before them goes on', async () => {
  // Arrange: a question that is being looked up
  const e = engine()
  e.replies.push({ pieces: ['>look x'], result: { isAnswered: true, text: '' } })
  await e.ask('どこから呼ばれる？')
  const copy = `copy-${e.spawned.length}`
  const [listed, shown] = [sideRows().length, e.answers.length]
  // Act
  e.replies.push({ pieces: ['>no', 'ne\n', 'なるほど'], result: { isAnswered: true, text: '' } })
  await e.speak('n1', 'なるほど。')
  await e.letGo('n1')
  // Assert
  expect(e.verdicts.at(-1)).toEqual({ id: 'n1', state: 'none' })
  expect([e.answers.length, e.appended.length, sideRows().length]).toEqual([shown, 0, listed])
  expect(await copyMayCall(e.$, copy, 'Read', { file_path: '/a/x' })).toBe('may')
  expect(isAnsweringSide()).toBe(true)
})

// Value: protects=issue 323: a voice presses the one Dialog that was open as it spoke; fails_when=the press names no Dialog, so the
//   HUD would press whichever is there; seam=the Dialog's id in the question; no_claim=the press itself (W415)
test('a wish to go on names the card that was open when it was spoken', async ($, on) => {
  const w = await walkthrough($, on)
  w.model.reply = async () => ({ text: '>next' })
  await w.ask('q1', '次', { isSpoken: true, card: 'card-7' })
  await w.commit('q1')
  expect(w.verdicts.at(-1)).toEqual({ id: 'q1', state: 'next', card: 'card-7' })
  expect([w.answers.length, w.appended.length]).toEqual([0, 0])
})

// Value: protects=issue 323: an answer that comes while the user may still go on is not shown, and is there at once when they
//   said no more; fails_when=the first half of a sentence is answered on the screen or told to the main conversation, or the
//   answer is asked for only at the commit; seam=a stand-in for the engine; no_claim=how fast it is
test('a spoken question is asked at once and has no effect until it is let go, and then the whole answer is there', async () => {
  // Arrange
  const e = engine()
  const listed = sideRows().length
  e.replies.push({ pieces: ['合計を', '出します'], result: { isAnswered: true, text: '' } })
  // Act
  await e.speak('d1', 'この関数は何？')
  const before = [e.replies.length, e.answers.length, e.verdicts.length, e.appended.length, sideRows().length - listed]
  await e.letGo('d1')
  // Assert
  expect(before).toEqual([0, 0, 0, 0, 0])
  expect(e.answers.at(-1)).toMatchObject({ id: 'd1', state: 'done', text: '合計を出します' })
  expect(e.appended).toHaveLength(1)
  expect(sideRows().at(-1)).toMatchObject({ id: 'd1', text: '合計を出します' })
})

// Value: protects=issue 323: what a question asks for beyond its answer waits too: a wish is not handed to the main conversation
//   and no copy with tools starts; fails_when=the first half of a sentence changes the work; seam=a stand-in for the engine;
//   no_claim=the HUD's part of a wish
for (const [what, reply, state, copies] of [
  ['a wish for the main conversation', '>main', 'handed', 0],
  ['a question that needs a lookup', '>look retry.ts', 'looking', 1],
] as const) {
  test(`${what} is taken up only once it is let go`, async () => {
    const e = engine()
    e.replies.push({ pieces: [reply], result: { isAnswered: true, text: '' } })
    await e.speak(`d2-${state}`, 'ページに直して')
    const before = [e.answers.length, e.spawned.length]
    await e.letGo(`d2-${state}`)
    expect(before).toEqual([0, 0])
    expect([e.answers.at(-1)?.state, e.spawned.length]).toEqual([state, copies])
    stopSide()
  })
}

// Value: protects=issue 323: words that were taken back leave nothing, also when they are let go afterwards; the answer that the
//   user reads goes on beside them until the next question is let go; fails_when=a half sentence is answered after the user went
//   on, or the first word of a new question wipes the answer on the screen; seam=a stand-in for the engine; no_claim=the drawing
test('a spoken question leaves the one before it alone, and takes its place only when it is let go', async () => {
  // Arrange: an answer that is looked up, so it takes a while
  const e = engine()
  e.replies.push({ pieces: ['>look x'], result: { isAnswered: true, text: '' } })
  await e.ask('一つ目')
  const first = e.answers.at(-1)
  // Act: words that are taken back
  e.replies.push({ pieces: ['半分の答え'], result: { isAnswered: true, text: '' } })
  await e.speak('d3', 'この関数は')
  cancelSide('d3')
  await e.letGo('d3')
  const beside = [e.answers.at(-1) === first, isAnsweringSide(), e.appended.length]
  // and a question that is let go
  e.replies.push({ pieces: ['二つ目の答え'], result: { isAnswered: true, text: '' } })
  await e.speak('d4', 'この関数はどこから？')
  await e.letGo('d4')
  const late = await copyMayCall(e.$, `copy-${e.spawned.length}`, 'Read', { file_path: '/a/x' })
  // Assert
  expect(first).toMatchObject({ state: 'looking' })
  expect(beside).toEqual([true, true, 0])
  expect(e.answers.at(-1)).toMatchObject({ id: 'd4', state: 'done', text: '二つ目の答え' })
  expect([...e.answers, ...e.verdicts].some(({ id }) => id === 'd3')).toBe(false)
  expect(late).toEqual({ deny: 'the question was withdrawn: end now' })
})

// Value: protects=issue 323: the two halves of a sentence get one answer, that of the whole; fails_when=both halves are
//   answered; seam=a stand-in for the engine; no_claim=joining the halves (U657)
test('of a sentence that went on the whole alone can be let go', async () => {
  const e = engine()
  e.replies.push({ pieces: ['前半の答え'], result: { isAnswered: true, text: '' } })
  await e.speak('d5', 'この関数は')
  e.replies.push({ pieces: ['全体の答え'], result: { isAnswered: true, text: '' } })
  await e.speak('d6', 'この関数はどこから？')
  await e.letGo('d5')
  const early = e.answers.length
  await e.letGo('d6')
  expect(early).toBe(0)
  expect(e.answers.at(-1)).toMatchObject({ id: 'd6', text: '全体の答え' })
  expect(e.appended).toHaveLength(1)
})

// Value: protects=issue 323: a question that was let go is answered although the user talks on while the model is slow;
//   fails_when=「えーと」 after a question takes the question away; seam=the model answers when the test lets it; no_claim=how slow
//   a real model is
test('a question without its first word yet is still answered when the user says something else', async ($, on) => {
  // Arrange: the first answer is slow, the words after it are for nobody
  const w = await walkthrough($, on)
  let finishFirst: (() => void) | undefined
  w.model.reply = (e) =>
    String(e.prompt).includes('The question: 一つ目')
      ? new Promise((resolve) => (finishFirst = () => resolve({ text: '一つ目の答え' })))
      : Promise.resolve({ text: '>none' })
  await w.ask('q1', '一つ目', { isSpoken: true })
  await w.commit('q1')
  const receipt = w.verdicts.at(-1)
  // Act
  await w.ask('q2', 'えーと', { isSpoken: true })
  await w.commit('q2')
  finishFirst?.()
  await w.clock.advance(100)
  // Assert
  expect(receipt).toEqual({ id: 'q1', state: 'received' })
  expect(w.verdicts.at(-1)).toEqual({ id: 'q2', state: 'none' })
  expect(w.last()).toMatchObject({ id: 'q1', state: 'done', text: '一つ目の答え' })
})

// Value: protects=issue 323: two sentences to somebody in the room, one right after the other, leave the answer alone while the
//   model is slow; fails_when=the first, not judged yet, passes for a question when the second comes, and ends the lookup that the
//   user waits for; seam=the model answers when the test lets it; no_claim=how often a real model is that slow
test('several sentences for nobody here, judged late, leave the question before them alone', async ($, on) => {
  // Arrange: a written question that is slow, then two sentences whose verdicts are slow too
  const w = await walkthrough($, on)
  const finish: Record<string, (text: string) => void> = {}
  w.model.reply = (e) => {
    const question = /The question: (.*)/.exec(String(e.prompt))?.[1] ?? ''
    return new Promise((resolve) => (finish[question] = (text) => resolve({ text })))
  }
  await w.ask('q1', '一つ目')
  for (const [id, words] of [
    ['n1', 'もしもし'],
    ['n2', 'いま会議中です'],
  ] as const) {
    await w.ask(id, words, { isSpoken: true })
    await w.commit(id)
  }
  // Act
  finish['もしもし']?.('>none')
  finish['いま会議中です']?.('>none')
  await w.clock.advance(100)
  const during = [w.last()?.id, w.last()?.state]
  finish['一つ目']?.('一つ目の答え')
  await w.clock.advance(100)
  // Assert
  expect(during).toEqual(['q1', 'received'])
  expect(w.verdicts.filter(({ state }) => state === 'none').map(({ id }) => id)).toEqual(['n1', 'n2'])
  expect(w.last()).toMatchObject({ id: 'q1', state: 'done', text: '一つ目の答え' })
})

// Value: protects=issue 323: a HUD that ended in the middle of a sentence leaves nothing asked behind; fails_when=the Bridge looks
//   ten times a second for the end of a question that never comes; seam=a stand-in for the engine; no_claim=how the HUD ends
test('a spoken question that nobody lets go is given up after 20 s', async () => {
  const e = engine()
  e.replies.push({ pieces: ['答え'], result: { isAnswered: true, text: '' } })
  await e.speak('d7', 'これは何？')
  const waits = isAnsweringSide()
  await e.pass(20_000)
  expect([waits, isAnsweringSide()]).toEqual([true, false])
  expect([e.answers.length, e.appended.length]).toEqual([0, 0])
})
