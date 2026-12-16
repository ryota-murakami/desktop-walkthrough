import { expect, mock, test } from 'claude-code/testing'
import { QUICK_ANSWER_SYSTEM } from './quickPrompt'
import { classifyTool, isStaleStopCommand, maskSecrets, showsToolOnBar } from './register'
import { isSkillCommand, timingLine, timingTag, timingToolDetail } from './timing'

// Fake credentials are assembled at run time so secret scanners (gitleaks, gstack-redact) do not
// flag this public file; each one has the shape of the real thing.
const SIGNATURE = '0123456789abcdef'.repeat(4)
const TOKEN = 'a1b2c3d4'.repeat(4)
const ANTHROPIC_KEY = ['sk', 'ant', 'api03', 'x'.repeat(32)].join('-')
const GITHUB_TOKEN = ['ghp', 'y'.repeat(36)].join('_')
const SEARCH_KEY = ['tvly', 'dev', 'z'.repeat(32)].join('-')
const OPAQUE = ['k9f3a7c1', 'e5b2d8f6', 'a4c0'].join('')

test('the mirror hides the signature of a signed verification link', () => {
  // Arrange
  const command = `open 'https://app.test/email/verify/1/abc?expires=1&signature=${SIGNATURE}'`

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe("open 'https://app.test/email/verify/1/abc?expires=1&signature=•••'")
})

test('the mirror hides a bearer token written into a curl command', () => {
  // Arrange
  const command = `curl -H 'Authorization: Bearer ${TOKEN}' https://api.test/me`

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe("curl -H 'Authorization: Bearer •••' https://api.test/me")
})

test('the mirror keeps a command that reads its token from 1Password readable', () => {
  // Arrange
  const command = `API_TOKEN="$(op read 'op://Personal/item/credential')" && curl -H "Authorization: Bearer $API_TOKEN" https://api.test/me`

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe(command)
})

test('the mirror hides an Anthropic API key but keeps its prefix', () => {
  // Arrange
  const text = `export ANTHROPIC_KEY_FILE=/dev/null; echo ${ANTHROPIC_KEY}`

  // Act
  const shown = maskSecrets(text)

  // Assert
  expect(shown).toBe('export ANTHROPIC_KEY_FILE=/dev/null; echo sk-ant-•••')
})

test('the mirror hides a GitHub token pasted into a remote URL', () => {
  // Arrange
  const command = `git remote set-url origin https://${GITHUB_TOKEN}@github.com/acme/app.git`

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe('git remote set-url origin https://ghp_•••@github.com/acme/app.git')
})

test('the mirror hides a machine-made value of a secret variable and keeps its name', () => {
  // Arrange
  const command = `SESSION_SECRET=${OPAQUE} node server.js`

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe('SESSION_SECRET=••• node server.js')
})

test('the mirror leaves a local database password that is a plain word readable', () => {
  // Arrange
  const command = 'PGPASSWORD=engawa-local-only psql -h 127.0.0.1 -p 55432'

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe('PGPASSWORD=engawa-local-only psql -h 127.0.0.1 -p 55432')
})

test('the mirror leaves the token a listing continues from readable', () => {
  // Arrange
  const command = `curl "https://api.test/v1/items?pageSize=50&pageToken=${OPAQUE}"`

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe(command)
})

test('the mirror leaves commit hashes and ordinary commands unchanged', () => {
  // Arrange
  const command = 'git show 85c2a72f1e0b9d3c4a5b6c7d8e9f0a1b2c3d4e5f --stat && php artisan test --filter=Chapter10'

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe(command)
})

test('the bar keeps the narration while the agent only reads a file', () => {
  // Arrange
  const tool = 'Read'

  // Act
  const shown = showsToolOnBar(tool, false, false)

  // Assert
  expect(shown).toBe(false)
})

test('the bar keeps the question the person has yet to answer', () => {
  // Arrange
  const questionPending = true

  // Act
  const shown = showsToolOnBar('Bash', false, questionPending)

  // Assert
  expect(shown).toBe(false)
})

test('the bar shows a command the agent runs without narrating', () => {
  // Arrange
  const tool = 'Bash'

  // Act
  const shown = showsToolOnBar(tool, false, false)

  // Assert
  expect(shown).toBe(true)
})

test('the bar says the skill is being updated while a HUD source file is edited', () => {
  // Arrange
  const input = { file_path: '/Users/someone/repository/desktop-walkthrough/hud/Bar.swift' }

  // Act
  const toolClass = classifyTool('Edit', input)

  // Assert
  expect(toolClass).toBe('skill')
})

test('the bar says the skill is being updated while a file of the installed skill is edited', () => {
  // Arrange
  const input = { file_path: '/Users/someone/.claude/skills/desktop-walkthrough/SKILL.md' }

  // Act
  const toolClass = classifyTool('Edit', input)

  // Assert
  expect(toolClass).toBe('skill')
})

test('editing a file in another folder that shares the name of the skill is not taken for updating the skill', () => {
  // Arrange
  const input = { file_path: '/Users/someone/.config/Product Inspiration/desktop-walkthrough/report.md' }

  // Act
  const toolClass = classifyTool('Edit', input)

  // Assert
  expect(toolClass).toBe('other')
})

test('the bar says the skill is being updated while the HUD is built', () => {
  // Arrange
  const input = { command: 'cd ~/repository/desktop-walkthrough && swiftc hud/*.swift -o /tmp/x/StatusHUD' }

  // Act
  const toolClass = classifyTool('Bash', input)

  // Assert
  expect(toolClass).toBe('skill')
})

test('the bar says the skill is being updated while the checks of its workspace run in its repository', () => {
  // Arrange
  const input = { command: 'cd ~/repository/desktop-walkthrough && pnpm verify' }

  // Act
  const toolClass = classifyTool('Bash', input)

  // Assert
  expect(toolClass).toBe('skill')
})

test('the bar says the skill is being updated while a command runs in the installed skill folder', () => {
  // Arrange
  const input = { command: 'cd ~/.claude/skills/desktop-walkthrough && pnpm verify' }

  // Act
  const toolClass = classifyTool('Bash', input)

  // Assert
  expect(toolClass).toBe('skill')
})

test('the bar says the skill is being updated while the acting check runs by its path', () => {
  // Arrange
  const input = { command: '~/.claude/skills/desktop-walkthrough/scripts/hud-acting-check --no-screen' }

  // Act
  const toolClass = classifyTool('Bash', input)

  // Assert
  expect(toolClass).toBe('skill')
})

test('the bar says the skill is being updated while the unit tests of the HUD run by their path', () => {
  // Arrange
  const input = { command: '/Users/someone/repository/desktop-walkthrough/scripts/hud-unit' }

  // Act
  const toolClass = classifyTool('Bash', input)

  // Assert
  expect(toolClass).toBe('skill')
})

test('running the dw helper is not taken for updating the skill', () => {
  // Arrange
  const input = { command: '~/.claude/skills/desktop-walkthrough/scripts/dw say "次の場所を開きます"' }

  // Act
  const toolClass = classifyTool('Bash', input)

  // Assert
  expect(toolClass).toBe('other')
})

test('the bar says waiting while a question blocks the turn', () => {
  // Arrange
  const input = { command: 'DW_ASK_WAIT=600 $DW wait-user "解説を読んでください" --ok "次へ"' }

  // Act
  const toolClass = classifyTool('Bash', input)

  // Assert
  expect(toolClass).toBe('waiting')
})

test('a question left waiting in the background does not count as waiting', () => {
  // Arrange
  const input = { command: '$DW wait-user "解説を読んでください"', run_in_background: true }

  // Act
  const toolClass = classifyTool('Bash', input)

  // Assert
  expect(toolClass).toBe('other')
})

test('looking at a file outside the skill keeps the state already shown', () => {
  // Arrange
  const input = { file_path: '/tmp/screenshot.png' }

  // Act
  const toolClass = classifyTool('Read', input)

  // Assert
  expect(toolClass).toBeUndefined()
})

test('the mirror hides an API key that a link carries under the service\'s own parameter name', () => {
  // Arrange: what a process list shows of a server started with its key in the address
  const line = `npm exec mcp-remote https://mcp.search.test/mcp/?searchApiKey=${OPAQUE}`

  // Act
  const shown = maskSecrets(line)

  // Assert
  expect(shown).toBe('npm exec mcp-remote https://mcp.search.test/mcp/?searchApiKey=•••')
})

test('the mirror hides a search API key wherever it stands', () => {
  // Arrange
  const line = `export KEY_FOR_SEARCH="${SEARCH_KEY}"`

  // Act
  const shown = maskSecrets(line)

  // Assert
  expect(shown).toBe('export KEY_FOR_SEARCH="tvly-dev-•••"')
})

test('the mirror leaves a page number and a sort key in a link readable', () => {
  // Arrange
  const link = 'https://app.test/items?page=12&sortkey=created_at&zipcode=1500001'

  // Act
  const shown = maskSecrets(link)

  // Assert
  expect(shown).toBe('https://app.test/items?page=12&sortkey=created_at&zipcode=1500001')
})

/**
 * In-memory filesystem and session harness for testing hooks/register.ts timers, inbox retries,
 * and tool-running markers deterministically with mock.clock.
 */
type HarnessTestBody = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
type HarnessEngine = Parameters<HarnessTestBody>[0]
type HarnessOn = Parameters<HarnessTestBody>[1]

type TestHarness = {
  home: string
  bridge: string
  files: Map<string, { text: string; mtimeMs: number }>
  fsCalls: { op: string; path: string }[]
  aborted: string[]
  appended: string[]
  submitted: string[]
  clock: ReturnType<typeof mock.clock>
  writeFile: (path: string, text: string, mtimeMs?: number) => void
  appendFile: (path: string, text: string) => void
  readFile: (path: string) => string | undefined
  statBlocker: { set: (fn: ((path: string) => Promise<void>) | undefined) => void }
  readBlocker: { set: (fn: ((path: string) => Promise<void>) | undefined) => void }
  writeBlocker: { set: (fn: ((path: string, text: string) => Promise<void>) | undefined) => void }
  appendBehavior: { set: (fn: ((text: string) => Promise<string | undefined>) | undefined) => void }
  submitBehavior: { set: (fn: ((text: string) => Promise<boolean | undefined>) | undefined) => void }
  toolRunBehavior: { set: (fn: ((e: Record<string, unknown>) => Promise<unknown>) | undefined) => void }
  toolCallBehavior: { set: (fn: ((e: Record<string, unknown>) => Promise<unknown>) | undefined) => void }
  /** The small model of a Quick answer: what it answers to a prompt, and how long it takes on the test's clock. */
  modelBehavior: { set: (fn: ((prompt: string) => { result: unknown; afterMs?: number }) | undefined) => void }
  /** Every request the small model got, in order. */
  modelRequests: QuickRequests
  setRunningTurn: ($: HarnessEngine, turnId: string) => Promise<void>
  completeRunningTurn: ($: HarnessEngine, turnId: string) => Promise<void>
}

/** The pieces of text the model "writes" for the next `turn.step` of a test ({@link askModel}). */
const STEP_PIECES: string[] = []
/** Each `turn.step` as the model received it, after every plugin's hook ({@link sendStep}). */
const SENT_STEPS: Record<string, unknown>[] = []

type GlobalTimers = {
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (id: unknown) => void
}

function withTimerDeadline<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  const timers = globalThis as unknown as GlobalTimers
  if (typeof timers.setTimeout !== 'function') return promise
  let timerId: unknown
  const deadline = new Promise<never>((_, reject) => {
    timerId = timers.setTimeout!(() => reject(new Error(message)), ms)
  })
  return Promise.race([promise, deadline]).finally(() => {
    if (timerId !== undefined && typeof timers.clearTimeout === 'function') timers.clearTimeout(timerId)
  })
}

async function setupBridgeHarness(
  $: HarnessEngine,
  on: HarnessOn,
  options: { preExistingToolRunning?: boolean; sessionId?: string } = {},
): Promise<TestHarness> {
  const home = '/virtual/dw-home'
  const bridge = `${home}/bridge`
  const sessionId = options.sessionId ?? 'sess-15'
  const files = new Map<string, { text: string; mtimeMs: number }>()
  const fsCalls: { op: string; path: string }[] = []
  const aborted: string[] = []
  const appended: string[] = []
  const submitted: string[] = []
  let onStat: ((path: string) => Promise<void>) | undefined
  let onRead: ((path: string) => Promise<void>) | undefined
  let onWrite: ((path: string, text: string) => Promise<void>) | undefined
  let onAppend: ((text: string) => Promise<string | undefined>) | undefined
  let onSubmit: ((text: string) => Promise<boolean | undefined>) | undefined
  let onToolRun: ((e: Record<string, unknown>) => Promise<unknown>) | undefined
  let onToolCall: ((e: Record<string, unknown>) => Promise<unknown>) | undefined
  let onModel: ((prompt: string) => { result: unknown; afterMs?: number }) | undefined
  const modelRequests: QuickRequests = []

  const utf8Len = (s: string) => new TextEncoder().encode(s).byteLength
  const utf8Slice = (s: string, offset: number, length: number) => {
    const bytes = new TextEncoder().encode(s)
    return new TextDecoder().decode(bytes.slice(offset, offset + length))
  }

  const writeFile = (path: string, text: string, mtimeMs = Date.now()) => {
    files.set(path, { text, mtimeMs })
  }
  const appendFile = (path: string, text: string) => {
    const prev = files.get(path)?.text ?? ''
    files.set(path, { text: prev + text, mtimeMs: Date.now() })
  }
  const readFile = (path: string) => files.get(path)?.text

  writeFile(`${home}/hud.alive`, String(Date.now() / 1000))
  writeFile(`${bridge}/owner`, `${sessionId}\n`)
  if (options.preExistingToolRunning) {
    writeFile(`${bridge}/tool-running`, JSON.stringify({ count: 1, class: 'other', startedAt: 1 }))
  }

  const clock = mock.clock(on)
  mock.env(on, { DW_HOME: home, HOME: '/virtual' })

  // Cast once because claude-code/testing narrows on(event, handler) by literal event name;
  // dynamic harness stubs intentionally accept custom event payloads for in-memory FS/turn mocks.
  const hook = on as unknown as (event: string, fn: (...args: any[]) => unknown) => void
  hook('session.start', (_: unknown, e: unknown) => e)
  hook('turn.start', (_: unknown, e: unknown) => e)
  hook('turn.complete', (_: unknown, e: { answer?: string }) => ({ text: e.answer ?? '' }))
  hook('session.id', () => ({ value: sessionId }))
  hook('session.messages', () => ({ value: [] }))
  hook('fs.exists', (_: unknown, e: { path: string }) => {
    fsCalls.push({ op: 'exists', path: e.path })
    return { value: files.has(e.path) }
  })
  hook('fs.stat', async (_: unknown, e: { path: string }) => {
    fsCalls.push({ op: 'stat', path: e.path })
    if (onStat) await onStat(e.path)
    const entry = files.get(e.path)
    if (!entry) throw new Error(`ENOENT: ${e.path}`)
    return { value: { size: utf8Len(entry.text), mtimeMs: entry.mtimeMs } }
  })
  hook('fs.read', async (_: unknown, e: { path: string; offset?: number; length?: number }) => {
    fsCalls.push({ op: 'read', path: e.path })
    if (onRead) await onRead(e.path)
    const entry = files.get(e.path)
    if (!entry) throw new Error(`ENOENT: ${e.path}`)
    const text =
      typeof e.offset === 'number' && typeof e.length === 'number'
        ? utf8Slice(entry.text, e.offset, e.length)
        : entry.text
    return { value: text }
  })
  hook('fs.write', async (_: unknown, e: { path: string; text: string }) => {
    fsCalls.push({ op: 'write', path: e.path })
    if (onWrite) await onWrite(e.path, e.text)
    files.set(e.path, { text: e.text, mtimeMs: Date.now() })
    return { value: undefined }
  })
  hook('fs.remove', (_: unknown, e: { path: string }) => {
    fsCalls.push({ op: 'remove', path: e.path })
    files.delete(e.path)
    return { value: undefined }
  })
  hook('turn.abort', (_: unknown, e: { turnId: string }) => {
    aborted.push(e.turnId)
    return { value: undefined }
  })
  hook('session.append', async (_: unknown, e: { message?: { content?: { text?: string }[] } }, next: (arg: unknown) => Promise<unknown>) => {
    const text = e.message?.content?.[0]?.text ?? ''
    if (onAppend) {
      const deny = await onAppend(text)
      if (deny !== undefined) return { deny }
    }
    appended.push(text)
    return next(e)
  })
  hook('prompt.submit', async (_: unknown, e: { text?: string }) => {
    const text = e.text ?? ''
    if (onSubmit) {
      const drop = await onSubmit(text)
      if (drop) return { drop: 'rejected' }
    }
    submitted.push(text)
    return { text }
  })
  hook('tool.run', async (_: unknown, e: Record<string, unknown>) => {
    if (onToolRun) return await onToolRun(e)
    return { result: 'ok' }
  })
  // The model: one request of a turn streams the pieces of text the test gave it (askModel)
  hook('turn.step', async function* (_: unknown, e: { turnId: string; index: number }) {
    SENT_STEPS.push({ ...e })
    for (const [index, text] of [...STEP_PIECES].entries()) yield { kind: 'text', index, text }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: {} }
  })
  hook('tool.call', async (_: unknown, e: Record<string, unknown>) => {
    if (onToolCall) return await onToolCall(e)
    return { result: 'ok' }
  })
  // The small model of a Quick answer: it answers what the test gives it, as late as the test says
  hook('model.complete', async (_: unknown, e: QuickRequests[number]) => {
    modelRequests.push({ model: e.model, effort: e.effort, system: e.system, prompt: e.prompt, maxTokens: e.maxTokens })
    if (!onModel) throw new Error('this test has no small model')
    const { result, afterMs = 0 } = onModel(e.prompt)
    if (afterMs > 0) await clock.sleep(afterMs)
    // A call on $ is answered by its value
    return { value: result }
  })

  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  return {
    home,
    bridge,
    files,
    fsCalls,
    aborted,
    appended,
    submitted,
    clock,
    writeFile,
    appendFile,
    readFile,
    statBlocker: { set: fn => { onStat = fn } },
    readBlocker: { set: (fn: ((path: string) => Promise<void>) | undefined) => { onRead = fn } },
    writeBlocker: { set: (fn: ((path: string, text: string) => Promise<void>) | undefined) => { onWrite = fn } },
    appendBehavior: { set: fn => { onAppend = fn } },
    submitBehavior: { set: fn => { onSubmit = fn } },
    toolRunBehavior: { set: fn => { onToolRun = fn } },
    toolCallBehavior: { set: fn => { onToolCall = fn } },
    modelBehavior: { set: fn => { onModel = fn } },
    modelRequests,
    setRunningTurn: async (engine, turnId) => {
      await engine.turn.start({ turnId } as never)
    },
    completeRunningTurn: async (engine, turnId) => {
      await engine.turn.complete({ turnId, answer: '' } as never)
    },
  }
}

// Value: protects=a stop appended to control.jsonl aborts the running turn within one 100 ms fast-timer tick;
//   fails_when=pollHud remains on the 600 ms loop so advancing 100 ms misses the stop;
//   no_claim=how long Claude Code itself takes to unwind the aborted turn (real runtime behavior)
test('a stop written to control.jsonl aborts the running turn at the next 100 ms tick', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)

  // Act
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  await h.clock.advance(100)

  // Assert
  expect(h.aborted).toEqual(['turn-1'])
  const ack = JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}') as { kind?: string; offset?: number }
  expect(ack.kind).toBe('control')
  expect(ack.offset).toBe(15)
})

// Value: protects=an inbox message while a turn runs reaches session.append within one 100 ms tick with exact UTF-8 byte offset in ack;
//   fails_when=pollHud waits 600 ms or omits/miscalculates ack.offset for multi-byte UTF-8 text;
//   no_claim=when the model reads appended messages on its next API turn
test('an inbox message during a running turn reaches session.append at the next 100 ms tick with UTF-8 byte offset ack', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(600)
  const line = '{"text":"質問があります"}\n'
  const expectedBytes = new TextEncoder().encode(line).byteLength

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, line)
  await h.clock.advance(100)

  // Assert
  expect(h.appended).toEqual(['The user sent this message from the HUD while you were working:\n質問があります'])
  const ack = JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}') as { kind?: string; offset?: number }
  expect(ack.kind).toBe('inbox')
  expect(ack.offset).toBe(expectedBytes)
})

// Value: protects=an inbox message while idle submits a new user prompt within one 100 ms tick, lifts stop, and writes ack.offset;
//   fails_when=idle messages stay queued until 600 ms, fail to clear stop, or omit ack.offset;
//   no_claim=real Claude Code prompt queue scheduling
test('an inbox message while idle reaches prompt.submit at the next 100 ms tick and lifts stop', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/stop`, 'on')
  await h.clock.advance(600)
  const line = '{"text":"続けてください"}\n'
  const expectedBytes = new TextEncoder().encode(line).byteLength

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, line)
  await h.clock.advance(100)

  // Assert
  expect(h.submitted).toEqual(['続けてください'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  const ack = JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}') as { kind?: string; offset?: number }
  expect(ack.kind).toBe('inbox')
  expect(ack.offset).toBe(expectedBytes)
})

// Value: protects=issue 71: a press on the Prompt card that reached the inbox while Stop is set (a line marked
//   "card": true, queued before the Stop or pressed in the moment the card still showed) neither reaches the session nor
//   lifts Stop, and the cursor moves past it; once Stop is off, a card's line is delivered as before;
//   fails_when=pollInbox submits every line while stopped (prompt.submit lifts Stop), or drops card lines whether or not
//   Stop is set, or leaves the cursor on the dropped line;
//   no_claim=which presses the HUD marks (W95 in hud-acting-check)
test("a card's press queued while Stop is set does not reach the session and does not lift Stop", async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/stop`, 'on')
  await h.clock.advance(600)
  const pressed = '{"card":true,"text":"[HUD] ❓ このファイルを消しますか → 「続ける」を押しました"}\n'

  // Act: the card's line while stopped, then the same kind of line once Stop is off
  h.appendFile(`${h.bridge}/inbox.jsonl`, pressed)
  await h.clock.advance(100)
  const submittedWhileStopped = [...h.submitted]
  const stopWhileStopped = h.readFile(`${h.bridge}/stop`)
  const ackWhileStopped = h.readFile(`${h.bridge}/ack`)
  h.writeFile(`${h.bridge}/stop`, 'off')
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"card":true,"text":"[HUD] フィードバック「読んでいます」（確認「🙋 解説 2 を読んでください」は開いたままです）"}\n')
  await h.clock.advance(100)

  // Assert
  expect(submittedWhileStopped).toEqual([])
  expect(stopWhileStopped).toBe('on')
  expect(ackWhileStopped).toBe(undefined)
  expect(h.submitted).toEqual(['[HUD] フィードバック「読んでいます」（確認「🙋 解説 2 を読んでください」は開いたままです）'])
})

// Value: protects=issue 71: a Stop that comes while a card's press is on its way stays set: pressed after the Bridge
//   looked at Stop for the line, the press is dropped at the second look; pressed while the Prompt is being submitted
//   (bridge/stop alone, as when the control line could not be written), the delivery does not lift it;
//   fails_when=pollInbox looks at Stop once for a card's line, or lifts Stop after any submit (liftStopIfSuperseded);
//   no_claim=a typed Prompt (it lifts Stop: the cases around this one)
test("a Stop that comes while a card's press is on its way stays set", async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/stop`, 'off')
  h.writeFile(`${h.bridge}/control.jsonl`, '')
  await h.clock.advance(600)
  const pressed = '{"card":true,"text":"[HUD] ❓ このファイルを消しますか → 「続ける」を押しました"}\n'

  // Act: Stop is set between the Bridge's two looks at it for the line
  let stopReads = 0
  h.readBlocker.set(async path => {
    if (path === `${h.bridge}/stop` && ++stopReads === 2) h.writeFile(`${h.bridge}/stop`, 'on')
  })
  h.appendFile(`${h.bridge}/inbox.jsonl`, pressed)
  await h.clock.advance(100)
  h.readBlocker.set(undefined)
  const submittedAfterTheLooks = [...h.submitted]
  const stopAfterTheLooks = h.readFile(`${h.bridge}/stop`)
  // Act: Stop is set while the press is being submitted
  h.writeFile(`${h.bridge}/stop`, 'off')
  h.submitBehavior.set(async () => {
    h.writeFile(`${h.bridge}/stop`, 'on')
    return undefined
  })
  h.appendFile(`${h.bridge}/inbox.jsonl`, pressed)
  await h.clock.advance(100)
  h.submitBehavior.set(undefined)

  // Assert
  expect(submittedAfterTheLooks).toEqual([])
  expect(stopAfterTheLooks).toBe('on')
  expect(h.submitted).toEqual(['[HUD] ❓ このファイルを消しますか → 「続ける」を押しました'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
})

// Value: protects=issue 71: in one batch read while Stop is set, a card's press is dropped and a typed Prompt after it is
//   delivered and lifts Stop, as a typed Prompt always does;
//   fails_when=the drop of card lines takes the typed Prompt with it, or the typed Prompt no longer lifts Stop;
//   no_claim=a batch whose card line comes after the typed Prompt (Stop is lifted by then, and the line is delivered)
test('a batch of a card press and a typed Prompt while Stop is set delivers the Prompt alone and lifts Stop', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/stop`, 'on')
  await h.clock.advance(600)
  const batch =
    '{"card":true,"text":"[HUD] 🙋 解説 2 を読んでください → 「中断」を押しました（読むのを中断：何も聞かずに、続きの合図を待つ）"}\n' +
    '{"text":"続けてください"}\n'

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, batch)
  await h.clock.advance(100)

  // Assert
  expect(h.submitted).toEqual(['続けてください'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  const ack = JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}') as { kind?: string; offset?: number }
  expect(ack.kind).toBe('inbox')
  expect(ack.offset).toBe(new TextEncoder().encode(batch).byteLength)
})

// Value: protects=an idle 100 ms fast-timer tick performs exactly two fs.stat calls (control.jsonl and inbox.jsonl) with zero exists/read calls;
//   fails_when=readNewLines calls fs.exists before stat or reads unchanged files;
//   no_claim=OS-level syscall count outside $.fs
test('an idle 100 ms fast-timer tick makes exactly two fs.stat calls', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.jsonl`, '')
  h.writeFile(`${h.bridge}/inbox.jsonl`, '')
  await h.clock.advance(600)
  h.fsCalls.length = 0

  // Act: advance 100 ms (not a multiple of 200 or 600 so only the 100 ms timer fires)
  await h.clock.advance(100)

  // Assert
  expect(h.fsCalls).toEqual([
    { op: 'stat', path: `${h.bridge}/control.jsonl` },
    { op: 'stat', path: `${h.bridge}/inbox.jsonl` },
  ])
})

// Value: protects=a slow fast-timer tick never overlaps the next due tick for the same loop and does not stall the timer afterwards;
//   fails_when=a second control poll starts while the first is still awaiting fs.stat, or controlPolling stays stuck true;
//   no_claim=real disk stall timing
test('a running fast-timer tick skips overlapping ticks and resumes on the next tick after settling', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.jsonl`, '')
  h.writeFile(`${h.bridge}/inbox.jsonl`, '')
  await h.setRunningTurn($, 'turn-overlap')
  await h.clock.advance(600)
  let releaseStat!: () => void
  let stalledOnce = false
  h.statBlocker.set(async path => {
    if (!stalledOnce && path === `${h.bridge}/control.jsonl`) {
      stalledOnce = true
      await new Promise<void>(resolve => {
        releaseStat = resolve
      })
    }
  })

  // Act: first tick starts and stalls on empty control file; second tick 100 ms later must skip control polling.
  // Release stalled tick while control file is still empty, verify first tick did not abort anything,
  // then append Stop and verify the NEXT tick aborts turn-overlap (proving controlPolling cleared).
  h.fsCalls.length = 0
  await h.clock.advance(100)
  const controlCallsDuringStall = h.fsCalls.filter(c => c.op === 'stat' && c.path === `${h.bridge}/control.jsonl`).length
  await h.clock.advance(100)
  const controlCallsAfterSkippedTick = h.fsCalls.filter(c => c.op === 'stat' && c.path === `${h.bridge}/control.jsonl`).length
  releaseStat()
  await Promise.resolve()
  await Promise.resolve()
  const abortedAfterEmptyFirstTick = [...h.aborted]
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  await h.clock.advance(100)

  // Assert
  expect(controlCallsDuringStall).toBe(1)
  expect(controlCallsAfterSkippedTick).toBe(1)
  expect(abortedAfterEmptyFirstTick).toEqual([])
  expect(h.aborted).toEqual(['turn-overlap'])
})

// Value: protects=transient session.append failures retry the same line without advancing offset or logging errors until delivery succeeds;
//   fails_when=offset advances before session.append resolves, ack is written early, or errors.txt is written on recoverable failure;
//   no_claim=real Claude Code API retry semantics
test('an inbox message whose delivery throws twice is retried and delivered once on the third attempt', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-retry')
  await h.clock.advance(600)
  let attempts = 0
  h.appendBehavior.set(async () => {
    attempts += 1
    if (attempts <= 2) return `transient-${attempts}`
    return undefined
  })
  const line = '{"text":"再試行テスト"}\n'
  const expectedBytes = new TextEncoder().encode(line).byteLength

  // Act: ticks 1 and 2 fail, tick 3 succeeds
  h.appendFile(`${h.bridge}/inbox.jsonl`, line)
  await h.clock.advance(100)
  const ackAfterFail1 = h.readFile(`${h.bridge}/ack`)
  await h.clock.advance(100)
  const ackAfterFail2 = h.readFile(`${h.bridge}/ack`)
  await h.clock.advance(100)

  // Assert
  expect(attempts).toBe(3)
  expect(h.appended).toEqual(['The user sent this message from the HUD while you were working:\n再試行テスト'])
  expect(ackAfterFail1).toBeUndefined()
  expect(ackAfterFail2).toBeUndefined()
  const ackAfterSuccess = JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}') as { kind?: string; offset?: number }
  expect(ackAfterSuccess.kind).toBe('inbox')
  expect(ackAfterSuccess.offset).toBe(expectedBytes)
  expect(h.readFile(`${h.bridge}/errors.txt`)).toBeUndefined()
})

// Value: protects=an inbox message that fails 5 times is skipped with one bridge/errors.txt line and a hud feed notice;
//   fails_when=the line retries forever, skips before 5 tries, omits the error log, or omits the feed row;
//   no_claim=how the HUD renders the feed row
test('an inbox message that fails five times is skipped with one error line and a hud feed row', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-fail5')
  await h.clock.advance(600)
  let attempts = 0
  h.appendBehavior.set(async () => {
    attempts += 1
    return 'permanent-failure'
  })
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"失敗メッセージ"}\n')

  // Act: 4 ticks fail without skipping; 5th skips; 6th does not retry
  for (let i = 0; i < 4; i += 1) await h.clock.advance(100)
  const errorsBefore5 = h.readFile(`${h.bridge}/errors.txt`)
  await h.clock.advance(100)
  await h.clock.advance(100)

  // Assert
  expect(attempts).toBe(5)
  expect(errorsBefore5).toBeUndefined()
  const errorLines = (h.readFile(`${h.bridge}/errors.txt`) ?? '').trim().split('\n').filter(Boolean)
  expect(errorLines.length).toBe(1)
  const feedRows = (h.readFile(`${h.bridge}/feed.jsonl`) ?? '')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l) as { role: string; text: string })
  expect(feedRows.some(r => r.role === 'hud' && r.text === '✉️ メッセージを渡せませんでした')).toBe(true)
})

// Value: protects=state.json written by the Bridge advertises tools: true so the HUD enables bridge/tool-running reads;
//   fails_when=tools: true is missing from bridge/state.json;
//   no_claim=HUD parsing of state.json (covered in Swift unit/acting checks)
test('state.json written by this Bridge advertises tools: true', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)

  // Act
  await h.clock.advance(600)

  // Assert
  const state = JSON.parse(h.readFile(`${h.bridge}/state.json`) ?? '{}') as { tools?: boolean; sessionId?: string }
  expect(state.tools).toBe(true)
  expect(state.sessionId).toBe('sess-15')
})

// Value: protects=bridge/tool-running is written before next(e) in tool.run and removed after next(e) returns;
//   fails_when=tool-running is absent during execution or left behind after completion;
//   no_claim=real Claude Code tool dispatch timing
test('bridge/tool-running exists during tool.run and is removed when next(e) returns', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  let seenDuringRun: string | undefined
  h.toolRunBehavior.set(async () => {
    seenDuringRun = h.readFile(`${h.bridge}/tool-running`)
    return { result: 'ok' }
  })

  // Act
  await $.tool.run({ tool: 'Bash', command: 'echo hi' } as never)

  // Assert
  const parsed = JSON.parse(seenDuringRun ?? '{}') as { count?: number; class?: string; startedAt?: number }
  expect(parsed.count).toBe(1)
  expect(parsed.class).toBe('other')
  expect(typeof parsed.startedAt).toBe('number')
  expect(h.readFile(`${h.bridge}/tool-running`)).toBeUndefined()
})

// Value: protects=bridge/tool-running is removed even when a running tool throws;
//   fails_when=an exception inside next(e) leaves bridge/tool-running stuck on disk;
//   no_claim=none beyond protects
test('bridge/tool-running is removed when tool.run throws', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  let seenDuringRun: string | undefined
  h.toolRunBehavior.set(async () => {
    seenDuringRun = h.readFile(`${h.bridge}/tool-running`)
    throw new Error('tool exploded')
  })

  // Act
  let threw = false
  try {
    await $.tool.run({ tool: 'Bash', command: 'false' } as never)
  } catch {
    threw = true
  }

  // Assert
  expect(threw).toBe(true)
  expect(seenDuringRun).not.toBeUndefined()
  expect(h.readFile(`${h.bridge}/tool-running`)).toBeUndefined()
})

// Value: protects=two overlapping tool.run calls show count 2 with the newer call's class, and revert to the older call when the newer ends first;
//   fails_when=count or class/startedAt fails to revert to the remaining call when calls finish LIFO;
//   no_claim=real concurrent tool execution in Claude Code
test('two overlapping tool.run calls report count 2 and revert to the earlier call when the later call ends first', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const resolvers: (() => void)[] = []
  let notifyReady: (() => void) | undefined
  h.toolRunBehavior.set(async () => {
    await new Promise<void>(resolve => {
      resolvers.push(resolve)
      notifyReady?.()
    })
    return { result: 'ok' }
  })
  const waitForResolver = (count: number, dispatch: Promise<unknown>) =>
    withTimerDeadline(
      Promise.race([
        new Promise<void>(resolve => {
          if (resolvers.length >= count) {
            resolve()
            return
          }
          notifyReady = () => {
            if (resolvers.length >= count) {
              notifyReady = undefined
              resolve()
            }
          }
        }),
        dispatch.then(
          () => {
            throw new Error(`tool.run settled before reaching resolver #${count}`)
          },
          err => {
            throw err
          },
        ),
      ]),
      2000,
      `timed out waiting for resolver #${count}`,
    )

  // Act: start call 1 (other), then call 2 (skill)
  const call1 = $.tool.run({ tool: 'Bash', command: 'git status' } as never)
  await waitForResolver(1, call1)
  const afterFirst = JSON.parse(h.readFile(`${h.bridge}/tool-running`) ?? '{}') as {
    count: number
    class: string
    startedAt: number
  }
  const call2 = $.tool.run({
    tool: 'Edit',
    file_path: '/Users/someone/repository/desktop-walkthrough/hud/Bar.swift',
  } as never)
  await waitForResolver(2, call2)
  const duringBoth = JSON.parse(h.readFile(`${h.bridge}/tool-running`) ?? '{}') as {
    count: number
    class: string
    startedAt: number
  }
  // End call 2 (newer) first
  resolvers[1]!()
  await call2
  const afterSecondEnded = JSON.parse(h.readFile(`${h.bridge}/tool-running`) ?? '{}') as {
    count: number
    class: string
    startedAt: number
  }
  // End call 1 last
  resolvers[0]!()
  await call1

  // Assert
  expect(afterFirst.count).toBe(1)
  expect(afterFirst.class).toBe('other')
  expect(duringBoth.count).toBe(2)
  expect(duringBoth.class).toBe('skill')
  expect(afterSecondEnded.count).toBe(1)
  expect(afterSecondEnded.class).toBe('other')
  expect(afterSecondEnded.startedAt).toBe(afterFirst.startedAt)
  expect(h.readFile(`${h.bridge}/tool-running`)).toBeUndefined()
})

// Value: protects=two overlapping tool.run calls keep the newer call's class/startedAt when the earlier call ends first;
//   fails_when=ending the earlier call removes tool-running or overwrites the newer call's metadata;
//   no_claim=none beyond protects
test('two overlapping tool.run calls keep the newer call when the earlier call ends first', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const resolvers: (() => void)[] = []
  let notifyReady: (() => void) | undefined
  h.toolRunBehavior.set(async () => {
    await new Promise<void>(resolve => {
      resolvers.push(resolve)
      notifyReady?.()
    })
    return { result: 'ok' }
  })
  const waitForResolver = (count: number, dispatch: Promise<unknown>) =>
    withTimerDeadline(
      Promise.race([
        new Promise<void>(resolve => {
          if (resolvers.length >= count) {
            resolve()
            return
          }
          notifyReady = () => {
            if (resolvers.length >= count) {
              notifyReady = undefined
              resolve()
            }
          }
        }),
        dispatch.then(
          () => {
            throw new Error(`tool.run settled before reaching resolver #${count}`)
          },
          err => {
            throw err
          },
        ),
      ]),
      2000,
      `timed out waiting for resolver #${count}`,
    )

  // Act: start call 1 (other), then call 2 (skill), finish call 1 first
  const call1 = $.tool.run({ tool: 'Bash', command: 'git status' } as never)
  await waitForResolver(1, call1)
  const call2 = $.tool.run({
    tool: 'Edit',
    file_path: '/Users/someone/repository/desktop-walkthrough/hud/Bar.swift',
  } as never)
  await waitForResolver(2, call2)
  const duringBoth = JSON.parse(h.readFile(`${h.bridge}/tool-running`) ?? '{}') as {
    count: number
    class: string
    startedAt: number
  }
  resolvers[0]!()
  await call1
  const afterFirstEnded = JSON.parse(h.readFile(`${h.bridge}/tool-running`) ?? '{}') as {
    count: number
    class: string
    startedAt: number
  }
  resolvers[1]!()
  await call2

  // Assert
  expect(duringBoth.count).toBe(2)
  expect(afterFirstEnded.count).toBe(1)
  expect(afterFirstEnded.class).toBe('skill')
  expect(afterFirstEnded.startedAt).toBe(duringBoth.startedAt)
  expect(h.readFile(`${h.bridge}/tool-running`)).toBeUndefined()
})

// Value: protects=a tool call paused at a permission prompt (in tool.call before tool.run) does not create bridge/tool-running;
//   fails_when=tool.call writes tool-running instead of tool.run;
//   no_claim=actual Claude Code permission UI behavior
test('bridge/tool-running appears only in tool.run and not while only tool.call is running', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  let seenDuringToolCall: string | undefined
  h.toolCallBehavior.set(async () => {
    seenDuringToolCall = h.readFile(`${h.bridge}/tool-running`)
    return { result: 'ok' }
  })

  // Act
  await $.tool.call({ tool: 'Bash', command: 'echo perm' } as never)

  // Assert
  expect(seenDuringToolCall).toBeUndefined()
  expect(h.readFile(`${h.bridge}/tool-running`)).toBeUndefined()
})

// Value: protects=taking over a HUD clears any leftover bridge/tool-running file from a previous owner;
//   fails_when=a stale tool-running file left by an earlier crashed session stays after takeover;
//   no_claim=none beyond protects
test('a leftover bridge/tool-running file is removed when this session takes over the HUD', async ($, on) => {
  // Arrange: start without owning the HUD, then another session leaves tool-running behind and this session becomes owner
  const h = await setupBridgeHarness($, on, { sessionId: 'sess-takeover' })
  h.writeFile(`${h.bridge}/owner`, 'other-session\n')
  h.writeFile(`${h.bridge}/tool-running`, JSON.stringify({ count: 1, class: 'other', startedAt: 1 }))
  await h.clock.advance(600)
  const beforeTakeover = h.readFile(`${h.bridge}/tool-running`)

  // Act: this session becomes the owner and takes over on the next 600 ms tick
  h.writeFile(`${h.bridge}/owner`, 'sess-takeover\n')
  await h.clock.advance(600)

  // Assert
  expect(beforeTakeover).not.toBeUndefined()
  expect(h.readFile(`${h.bridge}/tool-running`)).toBeUndefined()
})

// Value: protects=a dropped prompt.submit while stopped keeps bridge/stop on instead of clearing it prematurely;
//   fails_when=pollHud or on('prompt.submit') writes stop='off' before delivery succeeds;
//   no_claim=real Claude Code prompt queue drop conditions
test('a dropped prompt.submit leaves bridge/stop on until delivery succeeds', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/stop`, 'on')
  await h.clock.advance(600)
  h.submitBehavior.set(async () => true)

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"まだ再開しない"}\n')
  await h.clock.advance(100)

  // Assert
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
  expect(h.readFile(`${h.bridge}/ack`)).toBeUndefined()
})

// Value: protects=after ownership moves to another session and later returns, this session neither consumes the other owner's lines nor replays them on re-takeover;
//   fails_when=pollHud acts without checking isActive on non-empty reads or re-takeover keeps stale non-negative offsets;
//   no_claim=concurrent multi-process filesystem races
test('losing ownership stops HUD delivery immediately and re-takeover does not replay lines from the other owner', async ($, on) => {
  // Arrange: own HUD, then lose ownership to another session
  const h = await setupBridgeHarness($, on, { sessionId: 'sess-a' })
  await h.setRunningTurn($, 'turn-a')
  await h.clock.advance(600)
  h.writeFile(`${h.bridge}/owner`, 'sess-b\n')

  // Act 1: another session receives stop + inbox lines within the 600 ms window -> sess-a must ignore them
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"for-sess-b"}\n')
  await h.clock.advance(100)
  const abortedWhileDisplaced = [...h.aborted]
  const appendedWhileDisplaced = [...h.appended]

  // Act 2: 600 ms tick confirms displacement, then sess-a takes over again -> must anchor at EOF, not replay
  await h.clock.advance(600)
  h.writeFile(`${h.bridge}/owner`, 'sess-a\n')
  await h.clock.advance(600)
  await h.clock.advance(100)

  // Assert
  expect(abortedWhileDisplaced).toEqual([])
  expect(appendedWhileDisplaced).toEqual([])
  expect(h.aborted).toEqual([])
  expect(h.appended).toEqual([])
})

// Value: protects=an unreadable inbox.jsonl does not prevent a Stop in control.jsonl from aborting the running turn;
//   fails_when=pollHud exits on inbox read failure before processing control.jsonl;
//   no_claim=real OS filesystem permissions
test('Stop in control.jsonl still aborts the running turn when reading inbox.jsonl throws', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-inbox-err')
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"unreadable"}\n')
  h.readBlocker.set(async path => {
    if (path === `${h.bridge}/inbox.jsonl`) throw new Error('EACCES')
  })

  // Act
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  await h.clock.advance(100)

  // Assert
  expect(h.aborted).toEqual(['turn-inbox-err'])
})

// Value: protects=an auxiliary write failure (bridge/stop) after prompt.submit succeeds never retries or duplicates an accepted message;
//   fails_when=pollHud catches auxiliary write errors in the delivery catch block and leaves inboxOffset behind;
//   no_claim=none beyond protects
test('an auxiliary stop write failure after prompt.submit succeeds does not retry the accepted message', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/stop`, 'on')
  await h.clock.advance(600)
  h.writeBlocker.set(async path => {
    if (path === `${h.bridge}/stop`) throw new Error('EIO')
  })

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"一度だけ送信"}\n')
  await h.clock.advance(100)
  await h.clock.advance(100)

  // Assert
  expect(h.submitted).toEqual(['一度だけ送信'])
})

// Value: protects=a Stop appended to control.jsonl while prompt.submit is pending is NOT cleared when prompt.submit resolves;
//   fails_when=pollHud unconditionally writes stop='off' after prompt.submit resolves, wiping a newer Stop;
//   no_claim=none beyond protects
test('a Stop appended while prompt.submit is pending stays on after submission resolves', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/stop`, 'on')
  await h.clock.advance(600)
  h.submitBehavior.set(async () => {
    // Simulate user pressing Stop while prompt.submit is in flight
    h.writeFile(`${h.bridge}/stop`, 'on')
    h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
    return false
  })

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"送信中に停止"}\n')
  await h.clock.advance(100)

  // Assert
  expect(h.submitted).toEqual(['送信中に停止'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
})

// Value: protects=when the same owner recovers from a brief HUD heartbeat expiration, unread inbox messages are preserved and delivered (not skipped by EOF re-anchoring);
//   fails_when=heartbeat recovery unconditionally re-anchors offsets to EOF even though ownership never changed;
//   no_claim=none beyond protects
test('same-owner heartbeat recovery preserves unread inbox offset and delivers messages written during the hiccup', async ($, on) => {
  // Arrange: become active, then let hud.alive go stale without changing bridge/owner
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-hiccup')
  await h.clock.advance(600)
  h.writeFile(`${h.home}/hud.alive`, '0', Date.now() - 20_000)
  await h.clock.advance(600)

  // Act: HUD recovers and user sends a message before the slow tick runs
  h.writeFile(`${h.home}/hud.alive`, String(Date.now() / 1000), Date.now())
  const line = '{"text":"復旧直後のメッセージ"}\n'
  const expectedBytes = new TextEncoder().encode(line).byteLength
  h.appendFile(`${h.bridge}/inbox.jsonl`, line)
  await h.clock.advance(600)
  await h.clock.advance(100)

  // Assert
  expect(h.appended).toEqual(['The user sent this message from the HUD while you were working:\n復旧直後のメッセージ'])
  const ack = JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}') as { kind?: string; startOffset?: number; offset?: number }
  expect(ack.kind).toBe('inbox')
  expect(ack.startOffset).toBe(0)
  expect(ack.offset).toBe(expectedBytes)
})

// Value: protects=a Stop processed by pollControl while prompt.submit is still pending aborts immediately AND is not cleared when prompt.submit later resolves;
//   fails_when=fastPolling blocks pollControl during prompt.submit or liftStopIfSuperseded uses S.controlOffset and wipes the newer Stop;
//   no_claim=none beyond protects
test('Stop processed while prompt.submit is pending aborts immediately and stays on after submission resolves', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-pending-submit')
  h.writeFile(`${h.bridge}/stop`, 'on')
  await h.clock.advance(600)
  let releaseSubmit: (() => void) | undefined
  h.submitBehavior.set(async () => {
    await new Promise<void>(resolve => {
      releaseSubmit = resolve
    })
    return false
  })

  // Act: kick off HUD prompt delivery, press Stop while submit is still pending, then let submit settle
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"送信中に停止処理済み"}\n')
  await h.clock.advance(100)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  await h.clock.advance(100)
  const abortedBeforeSubmitSettled = [...h.aborted]
  releaseSubmit?.()
  await Promise.resolve()
  await h.clock.advance(100)

  // Assert
  expect(abortedBeforeSubmitSettled).toEqual(['turn-pending-submit'])
  expect(h.submitted).toEqual(['送信中に停止処理済み'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
})

// Value: protects=a feed write failure on Stop never prevents abortRunningTurn, and a stalled inbox read never delays Stop;
//   fails_when=pushFeed throws before abortRunningTurn or pollControl waits for inbox IO;
//   no_claim=none beyond protects
test('Stop aborts immediately even when feed writes fail and inbox read stalls', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-stall-and-feed-err')
  await h.clock.advance(600)
  let releaseInboxRead: (() => void) | undefined
  h.readBlocker.set(async path => {
    if (path === `${h.bridge}/inbox.jsonl`) {
      await new Promise<void>(resolve => {
        releaseInboxRead = resolve
      })
    }
  })
  h.writeBlocker.set(async path => {
    if (path === `${h.bridge}/feed.jsonl`) throw new Error('EIO')
  })

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"stalled"}\n')
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  await h.clock.advance(100)
  const abortedWhileInboxStalled = [...h.aborted]
  releaseInboxRead?.()
  await Promise.resolve()

  // Assert
  expect(abortedWhileInboxStalled).toEqual(['turn-stall-and-feed-err'])
})

// Value: protects=a transient non-ENOENT stat failure preserves committed inboxOffset instead of rewinding to 0 and replaying old messages;
//   fails_when=readNewLines resets offset to 0 on non-ENOENT stat errors;
//   no_claim=none beyond protects
test('a transient non-ENOENT stat error on inbox.jsonl preserves the committed cursor without replaying', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-stat-err')
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"最初のメッセージ"}\n')
  await h.clock.advance(100)
  expect(h.appended.length).toBe(1)

  // Act: fail stat once with EACCES, then recover
  let failOnce = true
  h.statBlocker.set(async path => {
    if (path === `${h.bridge}/inbox.jsonl` && failOnce) {
      failOnce = false
      throw new Error('EACCES: permission denied')
    }
  })
  await h.clock.advance(100)
  await h.clock.advance(100)

  // Assert
  expect(h.appended.length).toBe(1)
})

// Value: protects=if another session takes ownership while prompt.submit is in flight, the displaced session commits its own offset without clobbering the new owner's shared files;
//   fails_when=completion writes overwrite stop/feed/ack belonging to the new owner;
//   no_claim=none beyond protects
test('a displaced owner discards shared-file completion writes after prompt.submit resolves', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on, { sessionId: 'sess-old' })
  h.writeFile(`${h.bridge}/stop`, 'on')
  await h.clock.advance(600)
  let releaseSubmit: (() => void) | undefined
  h.submitBehavior.set(async () => {
    await new Promise<void>(resolve => {
      releaseSubmit = resolve
    })
    return false
  })

  // Act: start submit under sess-old, hand ownership to sess-new with its own ack, then resolve submit
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"交代前の送信"}\n')
  await h.clock.advance(100)
  h.writeFile(`${h.bridge}/owner`, 'sess-new\n', Date.now() + 1000)
  h.writeFile(`${h.bridge}/ack`, '{"kind":"control","owner":"sess-new"}')
  releaseSubmit?.()
  await Promise.resolve()
  await h.clock.advance(100)

  // Assert: sess-old accepted once, did NOT clear sess-new's stop or overwrite sess-new's ack
  expect(h.submitted).toEqual(['交代前の送信'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
  expect(h.readFile(`${h.bridge}/ack`)).toBe('{"kind":"control","owner":"sess-new"}')
})

// Value: protects=a root tool that starts during a brief HUD heartbeat gap is tracked in memory and published to bridge/tool-running as soon as the heartbeat recovers;
//   fails_when=tool.run skips tracking while inactive and heartbeat recovery leaves bridge/tool-running absent;
//   no_claim=none beyond protects
test('a tool that starts during a HUD heartbeat gap is published to bridge/tool-running on recovery', async ($, on) => {
  // Arrange: activate, then expire hud.alive
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.writeFile(`${h.home}/hud.alive`, '0', Date.now() - 20_000)
  await h.clock.advance(600)

  let releaseTool: (() => void) | undefined
  let readyResolve: (() => void) | undefined
  const toolReady = new Promise<void>(resolve => {
    readyResolve = resolve
  })
  h.toolRunBehavior.set(async () => {
    await new Promise<void>(resolve => {
      releaseTool = resolve
      readyResolve?.()
    })
    return { result: 'ok' }
  })

  // Act: start tool while HUD heartbeat is expired, then recover heartbeat before tool finishes
  const call = $.tool.run({ tool: 'Bash', command: 'sleep 1' } as never)
  await toolReady
  expect(h.readFile(`${h.bridge}/tool-running`)).toBeUndefined()
  h.writeFile(`${h.home}/hud.alive`, String(Date.now() / 1000), Date.now())
  await h.clock.advance(600)
  const publishedAfterRecovery = JSON.parse(h.readFile(`${h.bridge}/tool-running`) ?? '{}') as {
    count?: number
    class?: string
  }
  releaseTool?.()
  await call

  // Assert
  expect(publishedAfterRecovery.count).toBe(1)
  expect(publishedAfterRecovery.class).toBe('other')
  expect(h.readFile(`${h.bridge}/tool-running`)).toBeUndefined()
})

// Value: protects=a JSONL record without a trailing newline waits for the newline before being parsed or delivered;
//   fails_when=readNewLines parses an unterminated JSON object and delivers or executes it early;
//   no_claim=none beyond protects
test('a partial JSONL line without a trailing newline waits until the newline arrives', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-partial')
  await h.clock.advance(600)

  // Act: write complete-looking JSON without trailing newline, tick, then append newline and tick again
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"途中"}')
  await h.clock.advance(100)
  const beforeNewline = [...h.appended]
  h.appendFile(`${h.bridge}/inbox.jsonl`, '\n')
  await h.clock.advance(100)

  // Assert
  expect(beforeNewline).toEqual([])
  expect(h.appended).toEqual(['The user sent this message from the HUD while you were working:\n途中'])
})

// Value: protects=an inbox stat error during initial activation still anchors control.jsonl and enables Stop polling immediately;
//   fails_when=inbox init failure aborts activation before S.wasActive = true and disables Stop;
//   no_claim=none beyond protects
test('Stop polling activates immediately even when inbox.jsonl stat fails during initialization', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.jsonl`, '')
  h.writeFile(`${h.bridge}/inbox.jsonl`, '')
  await h.setRunningTurn($, 'turn-inbox-init-err')
  h.statBlocker.set(async path => {
    if (path === `${h.bridge}/inbox.jsonl`) throw new Error('EACCES: inbox unreadable')
  })

  // Act: activate while inbox.jsonl fails stat, then append Stop
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  await h.clock.advance(100)

  // Assert
  expect(h.aborted).toEqual(['turn-inbox-init-err'])
})

// Value: protects=if ownership changes during the 5th failed delivery of line 1, pollInbox ends the batch instead of delivering buffered line 2 to the displaced session;
//   fails_when=the 5th-failure branch uses continue after losing ownership and sends line 2;
//   no_claim=none beyond protects
test('losing ownership during a fifth retry ends the inbox batch without delivering the next buffered line', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on, { sessionId: 'sess-first' })
  await h.setRunningTurn($, 'turn-batch-handoff')
  await h.clock.advance(600)
  let attempts = 0
  h.appendBehavior.set(async text => {
    if (text.includes('line-1')) {
      attempts += 1
      if (attempts === 5) {
        h.writeFile(`${h.bridge}/owner`, 'sess-second\n', Date.now() + 1000)
      }
      return 'denied'
    }
    return undefined
  })

  // Act: buffer two lines, fail line-1 five times with ownership changing on attempt 5
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"line-1"}\n{"text":"line-2"}\n')
  for (let i = 0; i < 5; i += 1) {
    await h.clock.advance(100)
  }

  // Assert: line-2 must NOT be delivered to displaced sess-first
  expect(attempts).toBe(5)
  expect(h.appended).toEqual([])
})

// Value: protects=a transient stat failure on bridge/owner during a steady-state 600 ms tick does not synthesize a bogus generation key or re-anchor unread inbox lines to EOF;
//   fails_when=ownerGenerationKey returns `${sid}:0` on stat failure and drops unread messages;
//   no_claim=none beyond protects
test('a transient stat failure on bridge/owner preserves unread inbox lines without EOF re-anchoring', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-owner-stat')
  await h.clock.advance(600)
  let failOwnerStatOnce = true
  h.statBlocker.set(async path => {
    if (path === `${h.bridge}/owner` && failOwnerStatOnce) {
      failOwnerStatOnce = false
      throw new Error('EIO: transient stat failure')
    }
  })

  // Act: fail owner stat on one 600 ms tick, queue an inbox line, then let stat recover and tick
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"落ちないメッセージ"}\n')
  await h.clock.advance(600)
  await h.clock.advance(100)

  // Assert
  expect(h.appended).toEqual(['The user sent this message from the HUD while you were working:\n落ちないメッセージ'])
})

// Value: protects=a partial (newline-less) control.jsonl write appended while prompt.submit is pending keeps bridge/stop on conservatively;
//   fails_when=liftStopIfSuperseded ignores incomplete trailing lines and clears Stop;
//   no_claim=none beyond protects
test('a partial control.jsonl write while prompt.submit is pending keeps Stop on', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/stop`, 'on')
  await h.clock.advance(600)
  h.submitBehavior.set(async () => {
    h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"sto')
    return false
  })

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"部分書き込み中"}\n')
  await h.clock.advance(100)

  // Assert
  expect(h.submitted).toEqual(['部分書き込み中'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
})
// Value: protects=isStaleStopCommand marks a stop stale only when bridge/stop is off and a non-empty turnId mismatches runningTurn;
//   fails_when=legacy stop without turnId is dropped, matching turnId is dropped, or stop while bridge/stop is on is dropped;
//   no_claim=pollControl IO wiring (covered by the integration tests below)
test('isStaleStopCommand drops only mismatched turnId stops once bridge/stop is off', () => {
  // Arrange & Act
  const staleForNewTurn = isStaleStopCommand('turn-1', 'turn-2', false)
  const staleWhenIdle = isStaleStopCommand('turn-1', undefined, false)
  const matchingWhileFlagOff = isStaleStopCommand('turn-2', 'turn-2', false)
  const mismatchedWhileFlagOn = isStaleStopCommand('turn-1', 'turn-2', true)
  const legacyNoTurnId = isStaleStopCommand(undefined, 'turn-2', false)
  const blankTurnId = isStaleStopCommand('   ', 'turn-2', false)

  // Assert
  expect(staleForNewTurn).toBe(true)
  expect(staleWhenIdle).toBe(true)
  expect(matchingWhileFlagOff).toBe(false)
  expect(mismatchedWhileFlagOn).toBe(false)
  expect(legacyNoTurnId).toBe(false)
  expect(blankTurnId).toBe(false)
})

// Value: protects=a delayed stop record from an ended turn is dropped once bridge/stop is off so a newer turn is never aborted;
//   fails_when=pollControl aborts turn-2, writes a control ack, or logs a stop feed notice for a stale turn-1 stop;
//   no_claim=real HUD write latency
test('a delayed stop with a stale turnId is dropped once bridge/stop is off and never aborts a newer turn', async ($, on) => {
  // Arrange: turn-1 finishes, bridge/stop is off, and turn-2 is now running
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)
  await h.completeRunningTurn($, 'turn-1')
  h.writeFile(`${h.bridge}/stop`, 'off')
  await h.setRunningTurn($, 'turn-2')

  // Act: delayed stop for turn-1 arrives, followed later by a real stop for turn-2
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop","turnId":"turn-1"}\n')
  await h.clock.advance(100)
  const abortedAfterStale = [...h.aborted]
  const ackAfterStale = h.readFile(`${h.bridge}/ack`)
  const feedAfterStale = h.readFile(`${h.bridge}/feed.jsonl`) ?? ''

  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop","turnId":"turn-2"}\n')
  await h.clock.advance(100)

  // Assert
  expect(abortedAfterStale).toEqual([])
  expect(ackAfterStale).toBeUndefined()
  expect(feedAfterStale.includes('停止ボタンが押されました')).toBe(false)
  expect(h.aborted).toEqual(['turn-2'])
  const ackAfterFresh = JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}') as { kind?: string }
  expect(ackAfterFresh.kind).toBe('control')
})

// Value: protects=a delayed stop record from an ended turn is dropped when idle once bridge/stop is off without clobbering ack or feed;
//   fails_when=idle pollControl writes a bogus stop notice or control ack for a stale stop;
//   no_claim=none beyond protects
test('a delayed stop with a stale turnId is dropped when idle once bridge/stop is off', async ($, on) => {
  // Arrange: turn-1 ended and bridge/stop is off while session is idle
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)
  await h.completeRunningTurn($, 'turn-1')
  h.writeFile(`${h.bridge}/stop`, 'off')

  // Act
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop","turnId":"turn-1"}\n')
  await h.clock.advance(100)

  // Assert
  expect(h.aborted).toEqual([])
  expect(h.readFile(`${h.bridge}/ack`)).toBeUndefined()
  expect((h.readFile(`${h.bridge}/feed.jsonl`) ?? '').includes('停止ボタンが押されました')).toBe(false)
})

// Value: protects=a stop record carrying an older turnId still aborts the running turn while bridge/stop is on;
//   fails_when=pollControl drops a stop record because of turnId mismatch even though bridge/stop is still on;
//   no_claim=none beyond protects
test('a stop with a mismatched turnId still aborts the running turn while bridge/stop is on', async ($, on) => {
  // Arrange: bridge/stop is on while turn-2 is running
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/stop`, 'on')
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(600)

  // Act
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop","turnId":"turn-1"}\n')
  await h.clock.advance(100)

  // Assert
  expect(h.aborted).toEqual(['turn-2'])
  const ack = JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}') as { kind?: string }
  expect(ack.kind).toBe('control')
})

// Value: protects=a delayed stop written for turn-1 before a new HUD inbox message lifted bridge/stop never aborts the new turn started by that message;
//   fails_when=delayed stop from turn-1 aborts turn-2 or overwrites the inbox ack;
//   no_claim=real Claude Code turn transition scheduling
test('a delayed turn-1 stop does not abort turn-2 after an inbox message lifts bridge/stop', async ($, on) => {
  // Arrange: turn-1 ended while stopped; user sends a new HUD message which lifts stop and starts turn-2
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)
  await h.completeRunningTurn($, 'turn-1')
  h.writeFile(`${h.bridge}/stop`, 'on')

  // Act: inbox prompt delivers, lifts bridge/stop to off, and turn-2 starts before the delayed turn-1 stop is read
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"新しい指示"}\n')
  await h.clock.advance(100)
  await h.setRunningTurn($, 'turn-2')
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop","turnId":"turn-1"}\n')
  await h.clock.advance(100)

  // Assert: turn-2 stays alive and bridge/ack remains the inbox ack
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  expect(h.aborted).toEqual([])
  const ack = JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}') as { kind?: string }
  expect(ack.kind).toBe('inbox')
})

// Value: protects=SKILL_COMMAND classifies every skill check script (bare or under desktop-walkthrough/scripts/)
//   and desktop-walkthrough/hud-tests as 'skill', while keeping dw and unrelated repos' scripts as 'other';
//   fails_when=bare scripts/hud-unit or scripts/dw-check falls through to 'other', or dw is misclassified as 'skill';
//   no_claim=shell parsing of multi-command pipelines beyond regex matching
test('classifyTool recognizes all desktop-walkthrough check scripts and hud-tests without misclassifying dw or other repos', () => {
  // Arrange
  const skillCommands = [
    'scripts/hud-unit',
    './scripts/hud-acting-check --no-screen',
    'scripts/hud-preview-check --no-screen',
    'scripts/dw-check',
    'scripts/handout-check',
    'scripts/hud-golden diff',
    'scripts/typecheck-hooks',
    '/Users/someone/repository/desktop-walkthrough/scripts/dw-check',
    '~/.claude/skills/desktop-walkthrough/scripts/handout-check',
    '~/.claude/skills/desktop-walkthrough/scripts/hud-golden diff',
    '/Users/someone/repository/desktop-walkthrough/scripts/typecheck-hooks',
    'swiftc desktop-walkthrough/hud-tests/unit/main.swift',
  ]
  const otherCommands = [
    '~/.claude/skills/desktop-walkthrough/scripts/dw say "こんにちは"',
    '/Users/someone/repository/desktop-walkthrough/scripts/dw',
    'scripts/deploy --prod',
    './scripts/dw front Safari',
  ]

  // Act
  const skillClasses = skillCommands.map(command => classifyTool('Bash', { command }))
  const otherClasses = otherCommands.map(command => classifyTool('Bash', { command }))

  // Assert
  expect(skillClasses).toEqual(skillCommands.map(() => 'skill'))
  expect(otherClasses).toEqual(otherCommands.map(() => 'other'))
})

// Value: protects=tool.call writes bridge/tool-at BEFORE waiting while bridge/typing exists, so a pre-existing
//   GUI tool call never clears a newly sent HUD message's pending indicator once typing ends;
//   fails_when=tool-at is written after the typing-wait loop instead of before it;
//   no_claim=HUD-side mtime comparison (covered in HUD tests)
test('tool.call writes bridge/tool-at before waiting for typing and does not rewrite it after typing ends', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.home}/typing`, '1')

  // Act: start a GUI tool call while typing is on; advance 100 ms so it has written tool-at and entered the 500 ms sleep
  const pending = $.tool.call({ tool: 'Bash', command: 'dw click @e1' } as never)
  await h.clock.advance(100)
  const toolAtDuringWait = h.readFile(`${h.bridge}/tool-at`)
  const toolClassDuringWait = h.readFile(`${h.bridge}/tool-class`)
  const writesDuringWait = h.fsCalls.filter(c => c.op === 'write' && c.path === `${h.bridge}/tool-at`).length
  // End typing and let the 500 ms wait tick finish
  h.files.delete(`${h.home}/typing`)
  await h.clock.advance(500)
  await pending
  const toolClassAfterWait = h.readFile(`${h.bridge}/tool-class`)
  const writesAfterWait = h.fsCalls.filter(c => c.op === 'write' && c.path === `${h.bridge}/tool-at`).length

  // Assert
  expect(toolAtDuringWait).not.toBeUndefined()
  expect(toolClassDuringWait).toBeUndefined()
  expect(toolClassAfterWait).toBe('other')
  expect(writesDuringWait).toBe(1)
  expect(writesAfterWait).toBe(1)
})

/**
 * The Bridge hands its timing writes to a queue and waits for none of them: this lets the queue run dry.
 * The plugin under test has its own copy of timing.ts, so its queue cannot be awaited from here; every
 * step of a write (the harness's in-memory files) settles within a turn of the microtask queue.
 */
async function timingWritesSettled(): Promise<void> {
  for (let turn = 0; turn < 400; turn++) await Promise.resolve()
}

/** The walkthrough's timing log as the Bridge wrote it: each file's lines without their times (`event detail`). */
async function timingFiles(h: TestHarness): Promise<{ path: string; events: string[]; text: string }[]> {
  await timingWritesSettled()
  return [...h.files.entries()]
    .filter(([path]) => path.startsWith(`${h.home}/timing/turn-`))
    .map(([path, file]) => ({
      path,
      text: file.text,
      events: file.text
        .split('\n')
        .filter(line => line !== '')
        .map(line => line.split('\t').slice(1).join(' ').trim()),
    }))
}

/** A walkthrough of this session (`sess-15`) that keeps a timing log: dw start named its generation and made the folder. */
function keepTimingLog(h: TestHarness, generation = 'gen-1') {
  h.files.set(`${h.bridge}/watch.gen`, { text: `${generation}\n`, mtimeMs: Date.now() })
  h.writeFile(`${h.home}/timing`, '')
}

// Value: protects=issue 80: for dw timing the Bridge writes when the prompt came, the turn ran and each tool call
//   began and ended, as a time and a word of a closed list, into a file that carries the walkthrough's tag: the
//   command, its token, the tool's name and the session's id never reach the log, which goes into the Walkthrough
//   Record;
//   fails_when=a line is missing or out of order (the split between commands and the rest would be wrong), the file
//   is named so that dw timing does not read it, or a command's text, a prompt's words or a tool's name is written;
//   no_claim=the HUD's and dw's own lines (U321, scripts/dw-check), and how dw timing reads them
test('the timing log of a turn holds its prompt, its start, its tool calls and its end, in words of a closed list', async ($, on) => {
  // Arrange: this session owns a walkthrough (generation gen-1) that keeps a timing log
  const h = await setupBridgeHarness($, on)
  keepTimingLog(h)

  // Act: the command, one turn, a dw command with a token in it, a wait
  await $.prompt.submit({ text: '/desktop-walkthrough 続き', command: { name: 'desktop-walkthrough', args: '続き' } } as never)
  await h.setRunningTurn($, 'turn-1')
  await $.tool.run({ tool: 'Bash', command: `dw note 'the key is ${GITHUB_TOKEN}' --title secret` } as never)
  await $.tool.run({ tool: 'AskUserQuestion', questions: [] } as never)
  await h.completeRunningTurn($, 'turn-1')

  // Assert
  const written = await timingFiles(h)
  expect(written.map(file => file.events)).toEqual([
    ['prompt skill', 'turn.start', 'tool.start other', 'tool.end other', 'tool.start waiting', 'tool.end waiting', 'turn.end'],
  ])
  // The tag of ("sess-15", "gen-1"), the time of the turn's first line and the turn's number
  expect(written[0]?.path).toMatch(/\/timing\/turn-4ae12bf2-\d+-\d+\.tsv$/)
  expect(written[0]?.text).toMatch(/^(\d+\t[a-z.]+\t[a-z]*\n)+$/)
  expect(written[0]?.text.includes(GITHUB_TOKEN)).toBe(false)
  expect(written[0]?.text.includes('Bash')).toBe(false)
  expect(written[0]?.text.includes('続き')).toBe(false)
  expect(written[0]?.path.includes('sess-15')).toBe(false)
})

// Value: protects=the timing log is the walkthrough's: with no timing folder (no walkthrough keeps a log, or dw end
//   moved it into the record) the Bridge writes nothing, and a session that does not own the walkthrough writes
//   nothing into another session's log;
//   fails_when=a session beside the walkthrough adds its tool calls to the log, or a turn after dw end makes the
//   folder again (the next walkthrough would start with an old turn);
//   no_claim=a write in the instant after dw end looked (the engine's write makes folders: dw start removes what it
//   finds, scripts/dw-check); dw making and moving the folder (scripts/dw-check)
test('no timing is written without the timing folder, nor by a session that does not own the walkthrough', async ($, on) => {
  // Arrange: an owner whose walkthrough has a generation and no timing folder
  const h = await setupBridgeHarness($, on)
  h.files.set(`${h.bridge}/watch.gen`, { text: 'gen-1\n', mtimeMs: Date.now() })

  // Act
  await h.setRunningTurn($, 'turn-1')
  await $.tool.run({ tool: 'Bash', command: 'dw say x' } as never)
  await h.completeRunningTurn($, 'turn-1')
  await timingWritesSettled()
  const withoutFolder = [...h.files.keys()].filter(path => path.includes('timing'))
  // The folder appears, and the walkthrough passes to another session
  h.writeFile(`${h.home}/timing`, '')
  h.files.set(`${h.bridge}/owner`, { text: 'another-session\n', mtimeMs: Date.now() })
  await h.setRunningTurn($, 'turn-2')
  await $.tool.run({ tool: 'Bash', command: 'dw say y' } as never)
  await h.completeRunningTurn($, 'turn-2')

  // Assert
  expect(withoutFolder).toEqual([])
  expect(await timingFiles(h)).toEqual([])
})

// Value: protects=the turn that starts a walkthrough is measured from its prompt, however long it ran before: what
//   happened before dw start named this session the owner (the prompt, 600 tool calls) is written once it is the
//   owner, in files that follow each other; and a turn that starts while its prompt is still being submitted finds
//   that prompt (the engine may start the turn before the submission returns);
//   fails_when=the log of that turn begins at the first event after dw start, the first thousand lines of a long
//   turn are gone when it comes to own a walkthrough, or the prompt's line lands in the next turn's file: each
//   makes "/desktop-walkthrough → the HUD on screen" lose the time before dw start;
//   no_claim=that dw start names the owner and makes the folder in that order (scripts/dw-check)
test('a turn that began before this session owned the walkthrough is written whole, from its prompt, once it owns it', async ($, on) => {
  // Arrange: the walkthrough is another session's, and has no log yet; the turn starts inside the submission
  const h = await setupBridgeHarness($, on)
  h.files.set(`${h.bridge}/owner`, { text: 'another-session\n', mtimeMs: Date.now() })
  h.submitBehavior.set(async () => {
    await h.setRunningTurn($, 'turn-1')
    return undefined
  })

  // Act: the command and 600 tool calls; then dw start (it names this session and its generation, and makes the folder)
  await $.prompt.submit({ text: '/desktop-walkthrough', command: { name: 'desktop-walkthrough', args: '' } } as never)
  for (let call = 0; call < 600; call++) await $.tool.run({ tool: 'Read', file_path: '/project/README.md' } as never)
  const beforeOwning = (await timingFiles(h)).length
  h.files.set(`${h.bridge}/owner`, { text: 'sess-15\n', mtimeMs: Date.now() })
  keepTimingLog(h)
  await $.tool.run({ tool: 'Bash', command: 'dw start --name x' } as never)
  await h.completeRunningTurn($, 'turn-1')
  // The next turn has no prompt of its own
  h.submitBehavior.set(undefined)
  await h.setRunningTurn($, 'turn-2')
  await h.completeRunningTurn($, 'turn-2')

  // Assert: 1 prompt + 1 start + 601 calls of two lines + 1 end = 1,205 lines of the first turn
  const written = await timingFiles(h)
  const firstTurn = written.slice(0, 2).flatMap(file => file.events)
  expect(beforeOwning).toBe(0)
  expect(written.map(file => file.events.length)).toEqual([1000, 205, 2])
  expect(firstTurn.slice(0, 3)).toEqual(['prompt skill', 'turn.start', 'tool.start other'])
  expect(firstTurn.filter(event => event === 'tool.start other').length).toBe(601)
  expect(firstTurn.filter(event => event === 'tool.end other').length).toBe(601)
  expect(firstTurn[firstTurn.length - 1]).toBe('turn.end')
  expect(written[2]?.events).toEqual(['turn.start', 'turn.end'])
  expect(written.map(file => file.path.replace(/.*\/turn-4ae12bf2-\d+-\d+/, 'turn'))).toEqual(['turn.tsv', 'turn-1.tsv', 'turn.tsv'])
})

// Value: protects=a prompt that started no turn leaves no line for the next turn: one that was refused, and one
//   whose submission failed; and two turns never share a file, also when they begin in the same millisecond;
//   fails_when=a refused or failed /desktop-walkthrough opens a later, unrelated turn as "prompt skill" (a
//   measurement would start there), or the second of two quick turns overwrites the first one's file;
//   no_claim=how dw timing merges the files (scripts/dw-check)
test('a prompt that was refused or failed leaves no line, and two turns of one moment keep a file each', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  keepTimingLog(h)

  // Act: a prompt that is dropped, a prompt whose submission throws, then two turns started by no prompt
  h.submitBehavior.set(async () => true)
  await $.prompt.submit({ text: '/desktop-walkthrough', command: { name: 'desktop-walkthrough', args: '' } } as never)
  h.submitBehavior.set(async () => {
    throw new Error('the submission failed')
  })
  const failed = await $.prompt
    .submit({ text: '/desktop-walkthrough', command: { name: 'desktop-walkthrough', args: '' } } as never)
    .then(() => 'resolved', () => 'rejected')
  h.submitBehavior.set(undefined)
  await h.setRunningTurn($, 'turn-1')
  await h.completeRunningTurn($, 'turn-1')
  await h.setRunningTurn($, 'turn-2')
  await h.completeRunningTurn($, 'turn-2')

  // Assert
  const written = await timingFiles(h)
  expect(failed).toBe('rejected')
  expect(written.map(file => file.events)).toEqual([
    ['turn.start', 'turn.end'],
    ['turn.start', 'turn.end'],
  ])
  expect(new Set(written.map(file => file.path)).size).toBe(2)
})

// Value: protects=a turn that ends one walkthrough and starts the next writes into the second one's log only what
//   happened after its last write into the first: the first walkthrough's prompt and commands do not open the second
//   one's measurements, and the second one's files carry its own tag;
//   fails_when=the whole turn, with the first walkthrough's "prompt skill", is written again under the second
//   walkthrough's tag (its "HUD on screen" would be measured from a prompt that started another walkthrough);
//   no_claim=that dw start writes a new generation for each walkthrough (scripts/dw-check)
test('a turn that goes from one walkthrough to the next leaves the first one\'s lines out of the second one\'s log', async ($, on) => {
  // Arrange: the first walkthrough of this session
  const h = await setupBridgeHarness($, on)
  keepTimingLog(h, 'gen-1')

  // Act: the command and a tool call in the first walkthrough; dw end and dw start (a new generation); a tool call
  await $.prompt.submit({ text: '/desktop-walkthrough', command: { name: 'desktop-walkthrough', args: '' } } as never)
  await h.setRunningTurn($, 'turn-1')
  await $.tool.run({ tool: 'Bash', command: 'dw say one' } as never)
  await timingWritesSettled()
  h.files.set(`${h.bridge}/watch.gen`, { text: 'gen-2\n', mtimeMs: Date.now() })
  await $.tool.run({ tool: 'AskUserQuestion', questions: [] } as never)
  await h.completeRunningTurn($, 'turn-1')

  // Assert: the tags of ("sess-15", "gen-1") and ("sess-15", "gen-2")
  const written = await timingFiles(h)
  const first = written.filter(file => file.path.includes('/turn-4ae12bf2-'))
  const second = written.filter(file => file.path.includes('/turn-49e12a5f-'))
  expect(first.map(file => file.events)).toEqual([['prompt skill', 'turn.start', 'tool.start other', 'tool.end other']])
  expect(second.map(file => file.events)).toEqual([['tool.start waiting', 'tool.end waiting', 'turn.end']])
  expect(written.length).toBe(2)
})

// Value: protects=what a turn wrote into one walkthrough's log is known file by file: when a later file of the same
//   write fails, the lines of the files that did land are still not written again into the next walkthrough's log;
//   fails_when=a write that failed half way leaves the turn as "nothing written", so that after dw end and dw start
//   the whole turn, with the first walkthrough's prompt, goes into the second walkthrough's log;
//   no_claim=the lines of the file that failed (they were never on disk: they go with the turn into the next log)
test('lines that reached one walkthrough\'s log are not written again into the next, also when a later file of that write failed', async ($, on) => {
  // Arrange: a turn of 1,203 lines before this session owns anything; then its first walkthrough, whose second file cannot be written
  const h = await setupBridgeHarness($, on)
  h.files.set(`${h.bridge}/owner`, { text: 'another-session\n', mtimeMs: Date.now() })
  await $.prompt.submit({ text: '/desktop-walkthrough', command: { name: 'desktop-walkthrough', args: '' } } as never)
  await h.setRunningTurn($, 'turn-1')
  for (let call = 0; call < 600; call++) await $.tool.run({ tool: 'Read', file_path: '/project/README.md' } as never)
  h.files.set(`${h.bridge}/owner`, { text: 'sess-15\n', mtimeMs: Date.now() })
  keepTimingLog(h, 'gen-1')
  h.writeBlocker.set(async path => {
    // The turn's second file: turn-<tag>-<time>-<turn>-1.tsv
    if (/\/timing\/turn-4ae12bf2-\d+-\d+-1\.tsv$/.test(path)) throw new Error('the disk is full')
  })

  // Act: an event in the first walkthrough; then dw end and dw start (a new generation) and an event in the second
  await $.tool.run({ tool: 'Bash', command: 'dw say one' } as never)
  await timingWritesSettled()
  h.writeBlocker.set(undefined)
  h.files.set(`${h.bridge}/watch.gen`, { text: 'gen-2\n', mtimeMs: Date.now() })
  await $.tool.run({ tool: 'AskUserQuestion', questions: [] } as never)
  await h.completeRunningTurn($, 'turn-1')

  // Assert: the first 1,000 lines are in the first walkthrough's log alone; 1 prompt + 1 start + 602 calls of two lines + 1 end = 1,207
  const written = await timingFiles(h)
  const first = written.filter(file => file.path.includes('/turn-4ae12bf2-')).flatMap(file => file.events)
  const second = written.filter(file => file.path.includes('/turn-49e12a5f-')).flatMap(file => file.events)
  expect(first.length).toBe(1000)
  expect(first[0]).toBe('prompt skill')
  expect(second.length).toBe(207)
  expect(second.includes('prompt skill')).toBe(false)
  expect(second.slice(-3)).toEqual(['tool.start waiting', 'tool.end waiting', 'turn.end'])
})

/**
 * Ask the model once in the running turn, as the query loop does: one `turn.step` that streams the given
 * pieces of text through every plugin's hook. `between` runs after each piece reached this consumer.
 */
async function askModel($: HarnessEngine, turnId: string, index: number, pieces: string[], between?: (piece: string) => Promise<void>) {
  STEP_PIECES.length = 0
  STEP_PIECES.push(...pieces)
  const stream = ($.turn.step as unknown as (e: unknown) => AsyncIterable<{ kind: string; text?: string }>)({ turnId, index, model: 'the-test-model', messageCount: 1 })
  for await (const chunk of stream) {
    if (chunk.kind === 'text' && between !== undefined) await between(chunk.text ?? '')
  }
}

// Value: protects="a Mirror question → the first line of the answer" ends at the first text the model writes after
//   it was asked again with the message: text of the request that ran when the message came does not count, white
//   space is no line, one answer is counted once, and a card's press asks nothing;
//   fails_when=text the model was already writing ends the stretch (a question looked answered in no time), the
//   answer is never counted, every later piece of text is counted again, or a press of a card's button counts as a
//   question;
//   seam=the Bridge's own hooks: a typed line and a card line in inbox.jsonl delivered into the running turn, and
//   turn.step raised twice with pieces of text (the model itself is the test's bottom hook);
//   no_claim=a message delivered as a prompt while no turn runs (the same wait, set right before the prompt goes)
test('the first text after the model was asked again with a typed HUD message is written once, and a card press asks nothing', async ($, on) => {
  // Arrange: a walkthrough that keeps a log, a running turn, and a model that writes what the test gives it
  const h = await setupBridgeHarness($, on)
  keepTimingLog(h)
  h.writeFile(`${h.bridge}/inbox.jsonl`, '')
  h.writeFile(`${h.bridge}/control.jsonl`, '')
  await h.clock.advance(600)
  await h.setRunningTurn($, 'turn-1')

  // Act: a card's press arrives and the model writes; then a typed message arrives while the model still writes
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"card":true,"text":"[HUD] フィードバック「読んでいます」"}\n')
  await h.clock.advance(100)
  await askModel($, 'turn-1', 0, ['I am reading the file.', 'Still the same request.'], async piece => {
    if (piece !== 'I am reading the file.') return
    h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"これは何ですか"}\n')
    await h.clock.advance(100)
  })
  const afterTheRequestThatRan = (await timingFiles(h)).flatMap(file => file.events)
  // The model is asked again, now with the message
  await askModel($, 'turn-1', 1, ['   \n', 'The answer is this.', 'And more.'])
  await h.completeRunningTurn($, 'turn-1')

  // Assert
  expect(h.appended.length).toBe(2)
  expect(afterTheRequestThatRan).toEqual(['turn.start'])
  expect((await timingFiles(h)).map(file => file.events)).toEqual([['turn.start', 'reply.first', 'turn.end']])
})

// Value: protects=a prompt that is not the walkthrough's command starts no measurement, and a tool class the Bridge
//   does not know is written as "other";
//   fails_when=every prompt counts as the command (each turn would start the "HUD on screen" row anew), or a new
//   class's name is written as it comes; no_claim=none beyond protects
test('only /desktop-walkthrough is the skill prompt, and an unknown tool class is written as other', () => {
  // Arrange
  const commands = [{ name: 'desktop-walkthrough' }, { name: 'dw:desktop-walkthrough' }, { name: 'compact' }, undefined]

  // Act
  const isSkill = commands.map(command => isSkillCommand(command))
  const details = ['skill', 'waiting', 'other', undefined, 'rm -rf /'].map(toolClass => timingToolDetail(toolClass))

  // Assert
  expect(isSkill).toEqual([true, true, false, false])
  expect(details).toEqual(['skill', 'waiting', 'other', 'other', 'other'])
  expect(timingLine(1797340000123.4, 'tool.start', 'skill')).toBe('1797340000123\ttool.start\tskill')
})

// Value: protects=a walkthrough's timing files carry the tag dw computes for it (timing_tag in scripts/dw: FNV-1a,
//   32 bits, of "<session>\n<generation>", eight hex digits), so that dw timing reads this walkthrough's files and
//   no other's;
//   fails_when=the Bridge's tag differs from dw's for the same walkthrough (dw timing would read no turn of it: every
//   stretch would count as outside commands), or two walkthroughs of one session share a tag;
//   no_claim=dw's own value for these (scripts/dw-check holds the same four)
test('the tag of a walkthrough in its timing file names is the one dw computes for it', () => {
  // Arrange: [session id, generation]
  const walkthroughs: [string, string][] = [
    ['', ''],
    ['a', 'b'],
    ['sess-15', 'gen-1'],
    ['0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', '1797340000-4242-7'],
  ]

  // Act
  const tags = walkthroughs.map(([sessionId, generation]) => timingTag(sessionId, generation))

  // Assert
  expect(tags).toEqual(['0f0c6cdd', '28e4c710', '4ae12bf2', '24368e7d'])
})

/**
 * Send one model step through every plugin's `turn.step` hook, as the query loop does, with the effort (and the
 * agent) the test gives it; the model writes nothing.
 *
 * @returns The step as the model received it.
 */
async function sendStep($: HarnessEngine, step: { turnId: string; effort?: string | number; agentId?: string }) {
  STEP_PIECES.length = 0
  SENT_STEPS.length = 0
  const stream = ($.turn.step as unknown as (e: unknown) => AsyncIterable<unknown>)({ index: 0, model: 'the-test-model', messageCount: 1, ...step })
  for await (const _chunk of stream) {
    // Nothing is written: only the request matters here
  }
  return SENT_STEPS[0]
}

// Value: protects=issue 80: while this session owns a running HUD and no effort was chosen, its main loop's step that
//   the session sends at xhigh reaches the model at medium (one question: 38 to 40 s at xhigh, 12 to 21 s at medium);
//   fails_when=the turn.step hook passes the step on unchanged, or lowers it to another level;
//   seam=the Bridge's own hooks; turn.step raised as the query loop raises it, the model is the test's bottom hook;
//   no_claim=what the real API does with the level (measured by a probe: the prompt cache is kept)
test('the owner\'s main-loop step that the session sends at xhigh reaches the model at medium during a walkthrough', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'xhigh' })

  // Assert
  expect(sent?.effort).toBe('medium')
})

// Value: protects=issue 80: the Mirror's Spinner line names the level the step went out with, the one dw effort chose,
//   not the session's own;
//   fails_when=the live state keeps the level the step came with (the Mirror would say xhigh while the model thinks at
//   low);
//   seam=the Bridge's own hooks and its 200 ms writer of bridge/mirror-live.json;
//   no_claim=the Mirror page's drawing of it (packages/mirror)
test('the Mirror\'s live state names the effort the owner\'s step went out with', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.home}/agent-effort`, 'low\n')
  await h.clock.advance(600)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'xhigh' })
  await h.clock.advance(200)

  // Assert
  expect(sent?.effort).toBe('low')
  const live = JSON.parse(h.readFile(`${h.bridge}/mirror-live.json`) ?? '{}') as { effort?: string }
  expect(live.effort).toBe('low')
})

// Value: protects=issue 80: dw effort session leaves the owner's steps at the session's own effort;
//   fails_when=the hook does not read the file, or reads session as an unknown word (medium);
//   seam=the Bridge's own hooks; no_claim=none beyond protects
test('dw effort session sends the owner\'s step at the session\'s own effort', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.home}/agent-effort`, 'session\n')
  await h.clock.advance(600)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'xhigh' })

  // Assert
  expect(sent?.effort).toBe('xhigh')
})

// Value: protects=issue 80: a subagent's step keeps the effort its agent set: the walkthrough lowers only the main loop
//   the user waits on;
//   fails_when=the effort is rewritten before the hook's check of the loop, so every agent of the session thinks at
//   medium;
//   seam=the Bridge's own hooks; no_claim=none beyond protects
test('a subagent\'s step keeps its own effort during a walkthrough', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-sub', agentId: 'agent-1', effort: 'xhigh' })

  // Assert
  expect(sent?.effort).toBe('xhigh')
})

// Value: protects=issue 80: the plugin loads in every session; one that does not own the walkthrough sends its steps at
//   its own effort, also while the HUD runs;
//   fails_when=the effort is rewritten before the hook's check that this session owns a running HUD;
//   seam=the Bridge's own hooks, bridge/owner naming another session; no_claim=none beyond protects
test('a session that does not own the running walkthrough sends its step at its own effort', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/owner`, 'another-session\n')
  await h.clock.advance(600)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'xhigh' })

  // Assert
  expect(sent?.effort).toBe('xhigh')
})

// Value: protects=issue 80: a Session that lost the walkthrough a moment ago (another Session ran dw start since the
//   last look at bridge/owner) sends its next step at its own effort: the lower effort is for the owner alone;
//   fails_when=the hook lowers the step by what the last poll saw (up to 600 ms old) without reading who owns the
//   walkthrough now;
//   seam=the Bridge's own hooks, bridge/owner changed with no time passing; no_claim=an owner that changes while
//   the two reads of this very step run (the step then goes out by what the first of them saw)
test('a session that lost the walkthrough since the last poll sends its next step at its own effort', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'turn-1')
  // Another Session takes the walkthrough: the owner file changes at once
  h.writeFile(`${h.bridge}/owner`, 'another-session\n')

  // Act: no time passes, so the poll has not seen the new owner
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'xhigh' })

  // Assert
  expect(sent?.effort).toBe('xhigh')
})

// Value: protects=issue 80: a step with a numeric effort keeps its number, and a step with none reaches the model with
//   none (a model without levels is sent no level);
//   fails_when=the hook gives such a step the setting's level, or adds an effort field the step did not have;
//   seam=the Bridge's own hooks; no_claim=none beyond protects
test('the owner\'s step with a numeric effort or none reaches the model as it came', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const numeric = await sendStep($, { turnId: 'turn-1', effort: 3 })
  const absent = await sendStep($, { turnId: 'turn-1' })

  // Assert
  expect(numeric?.effort).toBe(3)
  expect(absent !== undefined && 'effort' in absent).toBe(false)
})

// Value: protects=issue 80: the setting only lowers: the owner's step below it keeps its own level;
//   fails_when=a step at low is raised to medium;
//   seam=the Bridge's own hooks; no_claim=none beyond protects
test('the owner\'s step already below the chosen effort keeps its own level', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'low' })

  // Assert
  expect(sent?.effort).toBe('low')
})

// Value: protects=issue 80: a word in agent-effort that dw effort does not write counts as no setting, medium;
//   fails_when=an unknown word leaves the step at the session's xhigh, or reaches the model as a level;
//   seam=the Bridge's own hooks; no_claim=none beyond protects
test('an unknown word in the effort file sends the owner\'s step at medium', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.home}/agent-effort`, 'fast\n')
  await h.clock.advance(600)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'xhigh' })

  // Assert
  expect(sent?.effort).toBe('medium')
})

// ---- Quick answers (issue 80, unit 3): a Prompt from the Mirror about the page or Note on screen ----------------------

/** What the small model got in a test: each request, as a `model.complete` hook hears it. */
type QuickRequests = { model: string; effort?: string; system?: string; prompt: string; maxTokens?: number }[]

/** The usage of a reply that wrote `outputTokens` tokens. */
function usageOf(outputTokens: number) {
  return { input_tokens: 900, output_tokens: outputTokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
}

/** A whole reply of the small model: its text, and the tokens it wrote (well under the cap unless said). */
function answered(text: string, outputTokens = 120) {
  return { isAnswered: true, text, usage: usageOf(outputTokens), model: 'claude-sonnet-test' }
}

/**
 * Give the test's small model its replies: each request is answered with what `reply` gives for its prompt, `afterMs`
 * later on the test's clock (the harness's `model.complete` hook beneath the plugin).
 *
 * @returns Every request the model got, in order.
 */
function smallModel(h: TestHarness, reply: (prompt: string) => { result: unknown; afterMs?: number }): QuickRequests {
  h.modelBehavior.set(reply)
  return h.modelRequests
}

/** A page of the Explainer as `dw explain` builds it: its data as JSON inside `<script id="dw-data">`. */
function explainPage(h: TestHarness, n: number, markdown: string) {
  const data = JSON.stringify({ n, title: `page ${n}`, step: '', markdown }).replace(/</g, '\\u003c')
  h.writeFile(
    `${h.home}/explain/pages/${String(n).padStart(3, '0')}.html`,
    `<!doctype html>\n<script id="dw-data" type="application/json">\n${data}\n</script>\n`,
  )
}

/** A kept Note's page as `dw note --keep` writes it. */
function keptNote(h: TestHarness, id: string, markdown: string) {
  const data = JSON.stringify({ id, markdown }).replace(/</g, '\\u003c')
  h.writeFile(`${h.home}/explain/kept/${id}.html`, `<!doctype html>\n<script id="dw-data" type="application/json">\n${data}\n</script>\n`)
}

/** The Mirror's live document as the Bridge last wrote it. */
function liveDocument(h: TestHarness): { quick?: Record<string, unknown>[] } {
  return JSON.parse(h.readFile(`${h.bridge}/mirror-live.json`) ?? '{}') as { quick?: Record<string, unknown>[] }
}

/** The Mirror's Transcript as the Bridge last wrote it. */
function transcriptRows(h: TestHarness): { kind: string; id: string; text?: string }[] {
  return (JSON.parse(h.readFile(`${h.bridge}/mirror-transcript.json`) ?? '{"rows":[]}') as { rows: { kind: string; id: string; text?: string }[] }).rows
}

/** The terminal draws a Prompt Row, as Claude Code raises the drawing of its own row. */
async function drawPrompt($: HarnessEngine, requestId: string, text: string) {
  const render = $.ui.render as unknown as (e: unknown) => Promise<unknown>
  await render({ surface: 'terminal', component: 'UserMessage', requestId, props: { text, origin: { kind: 'composer' }, isExpanded: false } })
}

/** The rows the Bridge told the Session of a Quick answer: what it appended inside the tag. */
function toldOfQuickAnswers(h: TestHarness): string[] {
  return h.appended.filter(text => text.startsWith('<hud-quick-answer>'))
}

// Value: protects=issue 80: a question about the page on screen gets one Quick answer within the time the small model
//   takes, written into the Mirror's live document with its secrets hidden, its source, the Row of its question and no
//   reply yet; the request is the small model at low effort with the shared system text and an output cap, and its
//   prompt holds the page's Markdown;
//   fails_when=no entry is written, a token of the answer reaches the Mirror, the entry lacks its page or its Row, or the
//   call goes to another model, effort or system text;
//   seam=the Bridge's own hooks: inbox.jsonl, the page file dw explain builds, a UserMessage drawing, and the small
//   model as the test's bottom hook;
//   no_claim=the real model's answers (scripts/quick-answer-eval.mjs), and how the page draws the entry (packages/mirror)
test('a question about the page on screen gets one Quick answer in the live document, secrets hidden, under its Row', async ($, on) => {
  // Arrange: page 3 on screen, a model that answers 4 s after it was asked
  const h = await setupBridgeHarness($, on)
  explainPage(h, 3, '# 注文一覧\n\n| 列 | 意味 |\n| --- | --- |\n| total | 注文の合計金額 |')
  const requests = smallModel(h, () => ({ result: answered(`3 列目は total で、注文の合計金額です。トークンは ${GITHUB_TOKEN} です。`), afterMs: 4000 }))
  await h.clock.advance(600)

  // Act: the question is sent from the Mirror while no turn runs, and the terminal draws its Row
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"page":3,"text":"この表の 3 列目は何ですか"}\n')
  await h.clock.advance(100)
  await drawPrompt($, 'row-q', 'この表の 3 列目は何ですか')
  await h.clock.advance(4000)
  await h.clock.advance(200)

  // Assert
  expect(h.submitted).toEqual(['この表の 3 列目は何ですか'])
  expect(liveDocument(h).quick).toEqual([
    {
      id: '0',
      question: 'この表の 3 列目は何ですか',
      answer: '3 列目は total で、注文の合計金額です。トークンは ghp_••• です。',
      page: 3,
      fromNote: false,
      promptRowId: 'row-q',
      hasReply: false,
    },
  ])
  expect(requests.map(request => [request.model, request.effort, request.system === QUICK_ANSWER_SYSTEM, request.maxTokens])).toEqual([
    ['sonnet', 'low', true, 600],
  ])
  expect(requests[0]?.prompt).toContain('| total | 注文の合計金額 |')
})

// Value: protects=issue 80: only a whole, successful reply is shown: the one word PASS (white space aside), a failed
//   call, a call still running at 8 s and a reply the output cap cut off show nothing and tell the Session nothing; a
//   reply that only begins with the word PASS is an answer;
//   fails_when=a PASS, an error, a reply cut at the cap or a late reply reaches the Mirror, or the answer that begins with
//   PASS is hidden;
//   seam=the Bridge's own hooks, five lines with page 2 on screen, the small model as the test's bottom hook;
//   no_claim=what the real model replies (scripts/quick-answer-eval.mjs)
test('PASS, a failed call, a call cut at 8 s and a reply cut at the cap show no Quick answer; an answer that begins with PASS does', async ($, on) => {
  // Arrange: one reply for each question
  const h = await setupBridgeHarness($, on)
  explainPage(h, 2, '`PASS` と書いてある行は 3 行目です。')
  smallModel(h, prompt => {
    if (prompt.includes('一つ目')) return { result: answered(' PASS\n') }
    if (prompt.includes('二つ目')) return { result: { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: usageOf(0) } }
    if (prompt.includes('三つ目')) return { result: answered('遅すぎた答えです。'), afterMs: 9000 }
    if (prompt.includes('四つ目')) return { result: answered('上限で途切れた答え', 600) }
    return { result: answered('PASS と書いてある行は 3 行目です。') }
  })
  await h.clock.advance(600)

  // Act: five questions about page 2
  for (const word of ['一つ目', '二つ目', '三つ目', '四つ目', '五つ目']) {
    h.appendFile(`${h.bridge}/inbox.jsonl`, `{"page":2,"text":"${word}の質問です"}\n`)
    await h.clock.advance(100)
  }
  await h.clock.advance(10_000)

  // Assert
  expect(h.submitted.length).toBe(5)
  expect((liveDocument(h).quick ?? []).map(entry => entry.answer)).toEqual(['PASS と書いてある行は 3 行目です。'])
  expect(toldOfQuickAnswers(h).length).toBe(1)
})

// Value: protects=issue 80: a line whose delivery is retried asks the small model once, after the line reached the
//   Session, and never once per attempt (the adversary's finding: each retry started a new call);
//   fails_when=each attempt starts a call, or the call starts before the line was delivered;
//   seam=prompt.submit fails twice, as in the retry case above; the small model as the test's bottom hook;
//   no_claim=a line that is skipped after five failures (it starts no call: it never reached the Session)
test('a line whose delivery is retried asks the small model once', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  explainPage(h, 1, '# はじめに')
  const requests = smallModel(h, () => ({ result: answered('はじめにのページです。') }))
  let attempts = 0
  h.submitBehavior.set(async () => {
    attempts += 1
    return attempts <= 2
  })
  await h.clock.advance(600)

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"page":1,"text":"このページは何ですか"}\n')
  await h.clock.advance(100)
  await h.clock.advance(100)
  await h.clock.advance(100)
  await h.clock.advance(200)

  // Assert
  expect(attempts).toBe(3)
  expect(h.submitted).toEqual(['このページは何ですか'])
  expect(requests.length).toBe(1)
  expect((liveDocument(h).quick ?? []).length).toBe(1)
})

// Value: protects=issue 80: Stop cuts a Quick answer still being made, nothing of it is shown or told, and Stop stays on
//   (a held question once lifted it when it was delivered: the adversary's finding);
//   fails_when=the answer shows after Stop, the Session is told of it, or bridge/stop is lifted;
//   seam=bridge/stop and control.jsonl as the HUD writes them; the small model answers 5 s after it was asked;
//   no_claim=a Quick answer shown before the Stop (it stays)
test('Stop cuts a Quick answer being made, and Stop stays on', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  explainPage(h, 4, '# デプロイ')
  smallModel(h, () => ({ result: answered('デプロイの手順です。'), afterMs: 5000 }))
  h.writeFile(`${h.bridge}/control.jsonl`, '')
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"page":4,"text":"デプロイは何をしますか"}\n')
  await h.clock.advance(100)

  // Act: the user presses Stop while the model writes
  h.writeFile(`${h.bridge}/stop`, 'on')
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  await h.clock.advance(100)
  await h.clock.advance(6000)

  // Assert
  expect(h.submitted).toEqual(['デプロイは何をしますか'])
  expect(liveDocument(h).quick).toBe(undefined)
  expect(toldOfQuickAnswers(h)).toEqual([])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
})

// Value: protects=issue 80: a press on a Prompt card and a typed line that names no page or Note ask the small model
//   nothing: a card's press is no question, and without what the user looked at there is nothing to answer from;
//   fails_when=a card's line or a line without page and Note starts a call;
//   seam=inbox.jsonl lines as the HUD writes them; no_claim=none beyond protects
test('a card press and a line that names no page or Note ask the small model nothing', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  explainPage(h, 1, '# はじめに')
  const requests = smallModel(h, () => ({ result: answered('答え') }))
  await h.clock.advance(600)

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"card":true,"page":1,"text":"[HUD] フィードバック「読んでいます」"}\n')
  await h.clock.advance(100)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"このページは何ですか"}\n')
  await h.clock.advance(100)
  await h.clock.advance(200)

  // Assert
  expect(h.submitted.length).toBe(2)
  expect(requests).toEqual([])
  expect(liveDocument(h).quick).toBe(undefined)
})

// Value: protects=issue 80: dw quick-answer off (the word off in the state folder's quick-answer) asks the small model
//   nothing, and the question still reaches the Session as before;
//   fails_when=the setting is not read, or turning it off holds the question back;
//   seam=the file dw quick-answer writes; no_claim=dw quick-answer itself (scripts/dw-check)
test('dw quick-answer off asks the small model nothing, and the question still reaches the Session', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  explainPage(h, 1, '# はじめに')
  h.writeFile(`${h.home}/quick-answer`, 'off\n')
  const requests = smallModel(h, () => ({ result: answered('答え') }))
  await h.clock.advance(600)

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"page":1,"text":"このページは何ですか"}\n')
  await h.clock.advance(100)
  await h.clock.advance(200)

  // Assert
  expect(h.submitted).toEqual(['このページは何ですか'])
  expect(requests).toEqual([])
  expect(liveDocument(h).quick).toBe(undefined)
})

// Value: protects=issue 80: the Session learns of a shown Quick answer once, as the plugin's own row inside the tag, never
//   as the user's prompt; the Mirror draws no Row for that row while it draws the question's; the answer is made from
//   the open Note (a kept Note's page) when no page is on screen;
//   fails_when=the Session is told twice or not at all, the answer is submitted as a prompt (it would carry the user's
//   authority), or the Mirror shows the plugin's row as a Prompt;
//   seam=the Bridge's own hooks; a UserMessage drawing of the appended text, as the terminal would raise it;
//   no_claim=whether the real terminal draws such a row (the Mirror is ready either way)
test('the Session is told of a Quick answer once, as the plugin\'s row, and the Mirror draws no Row for it', async ($, on) => {
  // Arrange: a kept Note open, no page
  const h = await setupBridgeHarness($, on)
  keptNote(h, '1797340000-4242-7', '`OrderController@index` が注文の一覧を返します。')
  smallModel(h, () => ({ result: answered('`OrderController@index` が一覧を返します。') }))
  await h.clock.advance(600)

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"note":"1797340000-4242-7","text":"一覧はどこで作られますか"}\n')
  await h.clock.advance(100)
  await drawPrompt($, 'row-q', '一覧はどこで作られますか')
  await h.clock.advance(200)
  const told = toldOfQuickAnswers(h)
  await drawPrompt($, 'row-told', told[0] ?? '')
  await h.clock.advance(200)
  await h.clock.advance(1000)

  // Assert
  expect(told.length).toBe(1)
  expect(told[0]?.endsWith('もう答えていれば、誤りがあるときだけ伝えてください: `OrderController@index` が一覧を返します。\n</hud-quick-answer>')).toBe(true)
  expect(h.submitted).toEqual(['一覧はどこで作られますか'])
  expect(toldOfQuickAnswers(h).length).toBe(1)
  expect(transcriptRows(h).map(row => `${row.kind} ${row.id}`)).toEqual(['prompt row-q'])
  expect(liveDocument(h).quick?.map(entry => [entry.page, entry.fromNote])).toEqual([[undefined, true]])
})

// Value: protects=issue 80: when the Session's own reply to the question shows text before the Quick answer came, the
//   call is cut and nothing is shown (two answers of equal weight would leave the user to guess); a Quick answer shown
//   before the reply stays and is marked replied, which dims it on the page;
//   fails_when=the late Quick answer still shows under the Session's reply, text the model was writing before it was
//   asked again counts as the reply, or a shown answer is not marked;
//   seam=the Bridge's own hooks; turn.step raised with pieces of text as the query loop raises it;
//   no_claim=the page's dimming (packages/mirror)
test('the Session\'s reply arriving first cuts the Quick answer; one shown before it is marked replied', async ($, on) => {
  // Arrange: page 5 on screen; the first question is answered at once, the second only after 6 s
  const h = await setupBridgeHarness($, on)
  explainPage(h, 5, '# キャッシュ')
  smallModel(h, prompt =>
    prompt.includes('一つ目') ? { result: answered('キャッシュは 5 分で消えます。') } : { result: answered('遅い答え'), afterMs: 6000 },
  )
  await h.clock.advance(600)

  // Act: the first question gets its Quick answer, then the turn it started answers in text
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"page":5,"text":"一つ目: キャッシュはいつ消えますか"}\n')
  await h.clock.advance(100)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(200)
  const beforeReply = liveDocument(h).quick?.map(entry => entry.hasReply)
  await askModel($, 'turn-1', 0, ['キャッシュは 5 分です。'])
  await h.completeRunningTurn($, 'turn-1')
  // The second question: its turn answers in text before the small model
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"page":5,"text":"二つ目: 消したらどうなりますか"}\n')
  await h.clock.advance(100)
  await h.setRunningTurn($, 'turn-2')
  await askModel($, 'turn-2', 0, ['   \n', '消すと次の読み込みが遅くなります。'])
  await h.clock.advance(7000)

  // Assert
  expect(beforeReply).toEqual([false])
  expect(liveDocument(h).quick?.map(entry => [entry.question, entry.hasReply])).toEqual([['一つ目: キャッシュはいつ消えますか', true]])
  expect(toldOfQuickAnswers(h).length).toBe(1)
})
