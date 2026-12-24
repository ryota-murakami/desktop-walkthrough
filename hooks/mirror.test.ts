import type { StreamHook, TurnStepChunk } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import {
  acceptPrompt,
  anchorAnswers,
  answerState,
  endAnswer,
  readPrompts,
  stagePrompt,
  writeReply,
} from './answers'
import {
  buildRow,
  captureGroup,
  captureReply,
  captureTool,
  chunkChars,
  clipText,
  clipValue,
  currentRows,
  flushMirror,
  newPlacement,
  noteThought,
  noteTurnComplete,
  noteTurnStart,
  place,
  registerMirror,
  resetMirror,
  walkthroughEffort,
} from './mirror'

// A fake credential assembled at run time, so secret scanners do not flag this public file
const TOKEN = 'a1b2c3d4'.repeat(4)

test('a short command output reaches the Mirror whole', () => {
  // Arrange
  const output = 'On branch main\nnothing to commit'

  // Act
  const carried = clipText(output)

  // Assert
  expect(carried).toBe('On branch main\nnothing to commit')
})

test('a long command output reaches the Mirror as its first lines and the size of the whole', () => {
  // Arrange
  const output = 'line 1\nline 2\nline 3\nline 4\nline 5'

  // Act
  const carried = clipText(output, 2, 1000)

  // Assert
  expect(carried).toEqual({ head: 'line 1\nline 2', lines: 5, chars: 34 })
})

// Value: protects=issue 113: the Mirror shows a tool's result, a Prompt and a reply as they are, also when they hold a
//   token: nothing is masked on the HUD;
//   fails_when=clipValue, clipText or the row builder puts a text through a masker again (the Row shows `•••`), for a
//   Prompt, a reply, or a tool's input and output (the output handed with the row, and the one kept from the result);
//   no_claim=the bar and the feed (hooks/register.test.ts) and a Handout (scripts/handout-check)
test('a tool result, a Prompt and a reply with a token in them reach the Mirror as they are', () => {
  // Arrange
  const result = {
    stdout: `curl -H 'Authorization: Bearer ${TOKEN}' https://api.test/me`,
    interrupted: false,
  }
  const prompt = {
    component: 'UserMessage',
    props: { text: `send Authorization: Bearer ${TOKEN}`, origin: { kind: 'human' } },
  }
  const reply = {
    component: 'AssistantMessage',
    props: { text: `I sent Authorization: Bearer ${TOKEN}`, isFirstOfReply: true },
  }
  // A call whose output the terminal hands with the row, and one whose output the Bridge kept from the result
  const shown = {
    component: 'ToolUse',
    props: {
      tool: 'Bash',
      input: { command: `curl -H 'Authorization: Bearer ${TOKEN}' https://api.test/me` },
      isRunning: false,
      isInterrupted: false,
      isErrored: false,
      output: { stdout: `Authorization: Bearer ${TOKEN}` },
    },
  }
  const kept = {
    component: 'ToolUse',
    props: {
      tool: 'Bash',
      input: { command: 'env' },
      isRunning: false,
      isInterrupted: false,
      isErrored: false,
    },
    result: { output: { stdout: `API_KEY=${TOKEN}` } },
  }

  // Act
  const carried = clipValue(result)
  const rows = [
    buildRow('p1', prompt as never),
    buildRow('r1', reply as never),
    buildRow('t1', shown as never),
    buildRow('t2', kept as never),
  ]

  // Assert
  expect(carried).toEqual({
    stdout: `curl -H 'Authorization: Bearer ${TOKEN}' https://api.test/me`,
    interrupted: false,
  })
  expect(rows).toEqual([
    { kind: 'prompt', id: 'p1', text: `send Authorization: Bearer ${TOKEN}`, origin: 'human' },
    { kind: 'reply', id: 'r1', text: `I sent Authorization: Bearer ${TOKEN}`, isFirstOfReply: true },
    {
      kind: 'tool',
      id: 't1',
      tool: 'Bash',
      input: { command: `curl -H 'Authorization: Bearer ${TOKEN}' https://api.test/me` },
      isRunning: false,
      isErrored: false,
      isInterrupted: false,
      output: { stdout: `Authorization: Bearer ${TOKEN}` },
    },
    {
      kind: 'tool',
      id: 't2',
      tool: 'Bash',
      input: { command: 'env' },
      isRunning: false,
      isErrored: false,
      isInterrupted: false,
      output: { stdout: `API_KEY=${TOKEN}` },
    },
  ])
})

test('a long list in a tool result is cut and says how many items were left out', () => {
  // Arrange
  const lines = Array.from({ length: 203 }, (_, index) => `+${index}`)

  // Act
  const carried = clipValue({ lines }) as { lines: unknown[] }

  // Assert
  expect(carried.lines.length).toBe(201)
  expect(carried.lines[200]).toEqual({ __dwMore: 3 })
})

test('a new row goes under the rows already shown', () => {
  // Arrange
  const placement = newPlacement()
  place(placement, 'prompt', 1000)
  place(placement, 'reply', 5000)

  // Act
  place(placement, 'tool', 9000)

  // Assert
  expect(placement.order).toEqual(['prompt', 'reply', 'tool'])
})

test('a row first seen in a redraw takes the place the redraw shows, between rows already known', () => {
  // Arrange
  const placement = newPlacement()
  place(placement, 'a', 1000)
  place(placement, 'c', 5000)
  place(placement, 'd', 9000)

  // Act: the terminal redraws its rows top to bottom within a few milliseconds
  place(placement, 'a', 20000)
  place(placement, 'c', 20001)
  place(placement, 'x', 20002)
  place(placement, 'd', 20003)

  // Assert
  expect(placement.order).toEqual(['a', 'c', 'x', 'd'])
})

test('rows first seen at the top of a redraw go above the rows already known', () => {
  // Arrange
  const placement = newPlacement()
  place(placement, 'c', 1000)
  place(placement, 'd', 5000)

  // Act
  place(placement, 'a', 20000)
  place(placement, 'b', 20001)
  place(placement, 'c', 20002)
  place(placement, 'd', 20003)

  // Assert
  expect(placement.order).toEqual(['a', 'b', 'c', 'd'])
})

test('a row that follows the redraw of one earlier row still goes last', () => {
  // Arrange
  const placement = newPlacement()
  place(placement, 'a', 1000)
  place(placement, 'b', 5000)
  place(placement, 'c', 9000)

  // Act: an earlier row changes, and a new row is drawn right after it
  place(placement, 'a', 20000)
  place(placement, 'new', 20002)

  // Assert
  expect(placement.order).toEqual(['a', 'b', 'c', 'new'])
})

test("the spinner line counts streamed text, thinking and tool arguments, and nothing for the engine's own items", () => {
  // Arrange
  const chunks = [
    { kind: 'text', index: 0, text: 'done' },
    { kind: 'thinking', index: 1, text: 'hmm' },
    { kind: 'input', index: 2, json: '{"a":1}' },
    { kind: 'tool', index: 2, id: 'toolu_1', name: 'Bash' },
    { kind: 'engine', ref: 7 },
  ] as const

  // Act
  const chars = chunks.map((chunk) => chunkChars(chunk))

  // Assert
  expect(chars).toEqual([4, 3, 7, 0, 0])
})

// Value: protects=an open Answer and late reply blocks during a retry of the same inbox line (#96);
// fails_when=a rejected request can still write, or acceptance disconnects a running request;
// no_claim=engine scheduling of prompt.submit
test('a late block belongs only to the accepted request when retrying the same inbox line', () => {
  // Arrange
  anchorAnswers('session:1')
  stagePrompt(0, 'First', {})
  acceptPrompt()
  writeReply(readPrompts('first'), 'Earlier reply')
  stagePrompt(17, 'Next', {})
  const rejected = readPrompts('rejected')
  acceptPrompt(true)

  // Act
  stagePrompt(17, 'Next', {})
  const accepted = readPrompts('accepted')
  writeReply(accepted, 'Early block')
  acceptPrompt()
  writeReply(rejected, 'Rejected block')
  writeReply(accepted, 'Later block')
  endAnswer('turn', 'accepted')

  // Assert
  const answers = answerState()?.answers
  expect(answers).toHaveLength(1)
  expect(answers?.[0]?.items.map((item) => item.text)).toEqual([
    'First',
    'Earlier reply',
    'Next',
    'Early block',
    'Later block',
  ])
  expect(answers?.[0]?.end?.reason).toBe('turn')
})

/** Feed one watched request through the Mirror hook so a test can cancel it between chunks. */
function answeringStep(chunks: TurnStepChunk[], failure?: Error) {
  let step!: StreamHook<'turn.step'>
  registerMirror(
    ((event: string, handler: typeof step) => {
      if (event === 'turn.step') step = handler
    }) as never,
    () => true,
  )
  anchorAnswers('session:1')
  stagePrompt(0, 'Which file?', {})
  acceptPrompt()
  noteTurnStart('turn')
  const engine = { env: { get: async () => '/virtual' }, fs: { read: async () => '' } }
  const input = { turnId: 'turn', index: 0, model: 'test', messageCount: 1 }
  const next = () => ({
    async *[Symbol.asyncIterator]() {
      yield* chunks
    },
    get result() {
      return failure ? Promise.reject(failure) : Promise.resolve({})
    },
  })
  return step(engine as never, input, next as never)
}

// Value: protects=only complete reply blocks in the Answer on Stop (#96)
//   fails_when=a tool hides the previous block or the unfinished next block joins it
//   no_claim=the model's response to cancellation
test('Stop keeps a complete reply before a tool call and leaves out an unfinished block', async () => {
  // Arrange
  const stream = answeringStep([
    { kind: 'text', index: 0, text: 'hooks/' },
    { kind: 'engine', ref: 1 },
    { kind: 'text', index: 0, text: 'mirror.ts' },
    { kind: 'tool', index: 1, id: 'read', name: 'Read' },
    { kind: 'text', index: 2, text: 'unfinished' },
  ])

  // Act
  let atTool: string[] | undefined
  for await (const chunk of stream) {
    if (chunk.kind === 'tool') atTool = answerState()?.answers[0]?.items.map((item) => item.text)
    if (chunk.kind === 'text' && chunk.index === 2) break
  }
  endAnswer('stop')
  noteTurnComplete()

  // Assert
  const answer = answerState()?.answers[0]
  expect(atTool).toEqual(['Which file?', 'hooks/mirror.ts'])
  expect(answer?.end?.reason).toBe('stop')
  expect(answer?.items.map((item) => item.text)).toEqual(['Which file?', 'hooks/mirror.ts'])
})

// Value: protects=the final complete reply when the stream's result fails (#96)
//   fails_when=the Bridge drops the reply or swallows the failure
//   no_claim=an interrupted block with no end
test('the Answer retains the last complete text when the step result fails', async () => {
  // Arrange
  const failure = new Error('missing result')
  const stream = answeringStep([{ kind: 'text', index: 0, text: 'hooks/mirror.ts' }], failure)

  // Act
  const received = await stream.next()
  const error = await stream.next().catch((reason: unknown) => reason)
  noteTurnComplete()

  // Assert
  expect(received.value).toMatchObject({ kind: 'text', text: 'hooks/mirror.ts' })
  expect(error).toBe(failure)
  expect(answerState()?.answers[0]?.items.map((item) => item.text)).toEqual([
    'Which file?',
    'hooks/mirror.ts',
  ])
})

/** A tool call as the terminal hands it to its own row. */
const call = (id: string, tool: string, input: unknown) => ({
  tool_use_id: id,
  tool,
  input,
  isRunning: false,
  isErrored: false,
  isInterrupted: false,
})

/** A folded run as the terminal hands it to its line. */
const run = (calls: ReturnType<typeof call>[], isActive: boolean) => ({
  calls,
  isActive,
  isExpanded: false,
  isCallsOnly: true,
})

// Value: protects=the order of a folded tool and a later Mirror Prompt across reloads (#99)
//   fails_when=a separate redraw uses the group's time or the redraw time
//   seam=the Transcript survives resetMirror; no_claim=the terminal's choice of when to fold
test('a call redrawn after a reload retains its own time inside a folded group', async () => {
  // Arrange
  const files = new Map<string, string>()
  const $ = {
    fs: {
      exists: async (path: string) => files.has(path),
      read: async (path: string) => files.get(path),
      write: async (path: string, text: string) => files.set(path, text),
    },
  } as unknown as Parameters<typeof flushMirror>[0]
  const path = '/bridge/mirror-transcript.json'
  const earlier = call('earlier', 'Read', {})
  const later = call('later', 'Read', {})
  resetMirror()
  captureTool('earlier', { ...earlier, isExpanded: false }, 10)
  captureTool('later', { ...later, isExpanded: false }, 20)
  captureGroup('group', run([earlier, later], false))
  await flushMirror($, '/bridge', 'walkthrough')
  const folded = JSON.parse(files.get(path)!)

  // Act. The first flush after reload can precede the terminal's redraw.
  resetMirror()
  await flushMirror($, '/bridge', 'walkthrough')
  captureTool('later', { ...later, isExpanded: false }, 40)
  await flushMirror($, '/bridge', 'walkthrough')

  // Assert
  expect(folded.rows[0].firstSeen).toBe(10)
  expect(folded.foldedFirstSeen).toContainEqual(['later', 20])
  expect(JSON.parse(files.get(path)!).rows[0].firstSeen).toBe(20)
})

test('a call drawn on its own while its input arrives is shown once after it joins a folded run', () => {
  // Arrange
  resetMirror()
  captureTool('call-1', { ...call('call-1', 'Bash', {}), isExpanded: false })
  captureTool('call-2', { ...call('call-2', 'Bash', { command: 'pnpm test' }), isExpanded: false })

  // Act
  captureGroup('run-1', run([call('call-1', 'Bash', { command: 'ls src' })], true))

  // Assert
  expect(currentRows().map((row) => `${row.kind} ${row.id}`)).toEqual(['tool-group run-1', 'tool call-2'])
})

test('a folded run drawn again under a new id is shown once, where it stood', () => {
  // Arrange
  resetMirror()
  captureGroup('run-while-streaming', run([call('call-1', 'Read', { file_path: 'a.ts' })], true))
  captureTool('call-2', { ...call('call-2', 'Bash', { command: 'pnpm test' }), isExpanded: false })

  // Act
  captureGroup('run-once-whole', run([call('call-1', 'Read', { file_path: 'a.ts' })], true))

  // Assert
  expect(currentRows().map((row) => `${row.kind} ${row.id}`)).toEqual([
    'tool-group run-once-whole',
    'tool call-2',
  ])
})

test('a folded run says how long the model thought inside it', () => {
  // Arrange
  resetMirror()
  captureGroup('run-1', run([call('call-1', 'Read', { file_path: 'a.ts' })], true))

  // Act
  noteThought(8200, Date.now())
  noteThought(11000, Date.now())

  // Assert
  expect(currentRows()).toEqual([
    {
      kind: 'tool-group',
      id: 'run-1',
      calls: [
        {
          tool: 'Read',
          input: { file_path: 'a.ts' },
          isRunning: false,
          isErrored: false,
          isInterrupted: false,
        },
      ],
      isActive: true,
      thoughtMs: 19200,
    },
  ])
})

test('thinking that ends before the terminal draws its run is given to that run', () => {
  // Arrange
  resetMirror()
  noteThought(8200, Date.now())

  // Act
  captureGroup('run-1', run([], false))

  // Assert
  expect(currentRows()).toEqual([
    { kind: 'tool-group', id: 'run-1', calls: [], isActive: false, thoughtMs: 8200 },
  ])
})

test('a run that holds no call and no thinking shows nothing', () => {
  // Arrange
  resetMirror()

  // Act
  captureGroup('run-1', run([], false))

  // Assert
  expect(currentRows()).toEqual([])
})

test('a run that goes on under a new id keeps the thinking it held', () => {
  // Arrange
  resetMirror()
  noteThought(8200, Date.now())
  captureGroup('run-while-streaming', run([], true))

  // Act
  captureGroup('run-once-whole', run([call('call-1', 'Read', { file_path: 'a.ts' })], true))

  // Assert
  expect(
    currentRows().map((row) => (row.kind === 'tool-group' ? `${row.id} ${row.thoughtMs}` : row.kind)),
  ).toEqual(['run-once-whole 8200'])
})

test('a folded call that the ctrl+o view draws in full stays folded', () => {
  // Arrange
  resetMirror()
  captureGroup('run-1', run([call('call-1', 'Read', { file_path: 'a.ts' })], false))

  // Act
  captureTool('call-1', { ...call('call-1', 'Read', { file_path: 'a.ts' }), isExpanded: true })

  // Assert
  expect(currentRows().map((row) => `${row.kind} ${row.id}`)).toEqual(['tool-group run-1'])
})

test('a call that ran says how long the terminal showed it running', () => {
  // Arrange
  resetMirror()
  captureTool(
    'call-1',
    { ...call('call-1', 'Bash', { command: 'pnpm build' }), isRunning: true, isExpanded: false },
    10_000,
  )

  // Act
  captureTool(
    'call-1',
    { ...call('call-1', 'Bash', { command: 'pnpm build' }), isExpanded: false, output: { stdout: 'ok' } },
    51_000,
  )

  // Assert
  expect(currentRows()).toEqual([
    {
      kind: 'tool',
      id: 'call-1',
      tool: 'Bash',
      input: { command: 'pnpm build' },
      isRunning: false,
      isErrored: false,
      isInterrupted: false,
      output: { stdout: 'ok' },
      ranMs: 41_000,
    },
  ])
})

test('a reply the terminal draws again under its own id after a compaction is shown once', () => {
  // Arrange
  resetMirror()
  captureReply('2f84b0e2-79df-4460-9d7e-000000000000', { text: 'Tests pass.', isFirstOfReply: true })
  captureTool('call-1', { ...call('call-1', 'Bash', { command: 'pnpm test' }), isExpanded: false })

  // Act
  captureReply('2f84b0e2-79df-4460-9d7e-bf56f6a1f31b', { text: 'Tests pass.', isFirstOfReply: true })

  // Assert
  expect(currentRows().map((row) => `${row.kind} ${row.id}`)).toEqual([
    'reply 2f84b0e2-79df-4460-9d7e-000000000000',
    'tool call-1',
  ])
})

test('two blocks of one reply stay two rows', () => {
  // Arrange
  resetMirror()
  captureReply('2f84b0e2-79df-4460-9d7e-000000000000', { text: 'First the plan.', isFirstOfReply: true })

  // Act
  captureReply('2f84b0e2-79df-4460-9d7e-000000000001', { text: 'Then the result.', isFirstOfReply: false })

  // Assert
  expect(currentRows().map((row) => (row.kind === 'reply' ? row.text : row.kind))).toEqual([
    'First the plan.',
    'Then the result.',
  ])
})

// Value: protects=issue 80: with no effort chosen (no agent-effort file), a walkthrough step the session sends at
//   xhigh or max goes out at medium, where one question took 12 to 21 s instead of 38 to 40 s;
//   fails_when=the default is another level, or a step harder than the setting is sent as it came;
//   no_claim=that the turn.step hook sends the level (hooks/register.test.ts)
test('a walkthrough step the session sends at xhigh or max goes out at medium when no effort was chosen', () => {
  // Arrange
  const noSetting = undefined

  // Act
  const fromXhigh = walkthroughEffort('xhigh', noSetting)
  const fromMax = walkthroughEffort('max', noSetting)

  // Assert
  expect(fromXhigh).toBe('medium')
  expect(fromMax).toBe('medium')
})

// Value: protects=issue 80: the level dw effort chose replaces a harder one: low and high as well as medium;
//   fails_when=the file's word is not read as the level it names, or its line end is taken as part of the word;
//   no_claim=what dw effort writes (scripts/dw-check)
test('the effort dw effort chose replaces the harder level of a walkthrough step', () => {
  // Arrange
  const stepEffort = 'xhigh'

  // Act
  const chosenLow = walkthroughEffort(stepEffort, 'low\n')
  const chosenHigh = walkthroughEffort(stepEffort, 'high\n')

  // Assert
  expect(chosenLow).toBe('low')
  expect(chosenHigh).toBe('high')
})

// Value: protects=issue 80: dw effort session sends every step at the session's own effort, xhigh included;
//   fails_when=session is read as an unknown word (medium) or as any level;
//   no_claim=none beyond protects
test("dw effort session leaves a walkthrough step at the session's own effort", () => {
  // Arrange
  const setting = 'session\n'

  // Act
  const sent = walkthroughEffort('xhigh', setting)

  // Assert
  expect(sent).toBe('xhigh')
})

// Value: protects=issue 80: the setting only lowers: a step at or below it keeps its own level, so a walkthrough
//   never thinks harder than the session asked;
//   fails_when=a step below the setting is raised to it;
//   no_claim=none beyond protects
test('a walkthrough step already at or below the chosen effort keeps its own level', () => {
  // Arrange
  const setting = 'high\n'

  // Act
  const fromLow = walkthroughEffort('low', setting)
  const fromHigh = walkthroughEffort('high', setting)

  // Assert
  expect(fromLow).toBe('low')
  expect(fromHigh).toBe('high')
})

// Value: protects=issue 80: a step with no effort (a model without levels) or a numeric one has no level to lower and
//   goes out as it came;
//   fails_when=such a step is given the setting's level (an effort the request did not have, or a number replaced);
//   no_claim=none beyond protects
test('a walkthrough step with a numeric effort or none goes out as it came', () => {
  // Arrange
  const setting = 'low\n'

  // Act
  const numeric = walkthroughEffort(3, setting)
  const absent = walkthroughEffort(undefined, setting)

  // Assert
  expect(numeric).toBe(3)
  expect(absent).toBe(undefined)
})

// Value: protects=issue 80: a word dw effort does not write (a typo, a level it does not offer, an empty file) counts
//   as no setting: medium;
//   fails_when=an unknown word leaves the session's xhigh, or is sent as a level;
//   no_claim=none beyond protects
test('an unknown word in the effort file sends a walkthrough step at medium', () => {
  // Arrange
  const words = ['fast\n', 'xhigh\n', '']

  // Act
  const sent = words.map((word) => walkthroughEffort('xhigh', word))

  // Assert
  expect(sent).toEqual(['medium', 'medium', 'medium'])
})

// Value: protects=a person's Prompt that quotes the first line of the Rules message stays a human Prompt in the Mirror;
//   fails_when=buildRow drops or relabels a Prompt because it begins with the Rules message's first line (a match on
//   the first words alone);
//   no_claim=how the terminal draws the Rules row itself (the Bridge appends it under its own name)
test('a question that quotes the Rules message stays in the Mirror as a human Prompt', () => {
  // Arrange
  const text =
    '[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin in /plugins/desktop-walkthrough/0.21.2. What does this line mean?'

  // Act
  const row = buildRow('question', {
    component: 'UserMessage',
    props: { text, origin: { kind: 'human' } },
  } as never)

  // Assert
  expect(row).toEqual({ kind: 'prompt', id: 'question', text, origin: 'human' })
})

// Value: protects=a task summary with human origin never impersonates a typed Prompt (#99);
// fails_when=the row carries human despite task metadata; no_claim=the engine's live label
test('a background task keeps the notification marker even when the engine reports human origin', () => {
  // Arrange
  const text = 'Background command "lint" completed (exit code 0)'
  const props = { text, origin: { kind: 'human' } }

  // Act
  const task = buildRow('task', {
    component: 'UserMessage',
    props: { ...props, task: { status: 'completed' } },
  } as never)
  const typed = buildRow('typed', { component: 'UserMessage', props } as never)

  // Assert
  expect(task).toEqual({ kind: 'prompt', id: 'task', text, origin: 'task-notification', status: 'completed' })
  expect(typed).toEqual({ kind: 'prompt', id: 'typed', text, origin: 'human' })
})
