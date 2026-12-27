import { expect, mock, test } from 'claude-code/testing'
import { waitsWhileTyping } from './commands'
import { classifyTool, isStaleStopCommand } from './register'
import { maskSecrets } from './secrets'
import { isSkillCommand, timingLine, timingTag, timingToolDetail } from './timing'

// Fake credentials are assembled at run time so secret scanners (gitleaks, gstack-redact) do not
// flag this public file; each one has the shape of the real thing.
const SIGNATURE = '0123456789abcdef'.repeat(4)
const TOKEN = 'a1b2c3d4'.repeat(4)
const ANTHROPIC_KEY = ['sk', 'ant', 'api03', 'x'.repeat(32)].join('-')
const GITHUB_TOKEN = ['ghp', 'y'.repeat(36)].join('_')
const SEARCH_KEY = ['tvly', 'dev', 'z'.repeat(32)].join('-')
const OPAQUE = ['k9f3a7c1', 'e5b2d8f6', 'a4c0'].join('')

test("the Handout's masker hides the signature of a signed verification link", () => {
  // Arrange
  const command = `open 'https://app.test/email/verify/1/abc?expires=1&signature=${SIGNATURE}'`

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe("open 'https://app.test/email/verify/1/abc?expires=1&signature=•••'")
})

test("the Handout's masker hides a bearer token written into a curl command", () => {
  // Arrange
  const command = `curl -H 'Authorization: Bearer ${TOKEN}' https://api.test/me`

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe("curl -H 'Authorization: Bearer •••' https://api.test/me")
})

test("the Handout's masker keeps a command that reads its token from 1Password readable", () => {
  // Arrange
  const command = `API_TOKEN="$(op read 'op://Personal/item/credential')" && curl -H "Authorization: Bearer $API_TOKEN" https://api.test/me`

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe(command)
})

test("the Handout's masker hides an Anthropic API key but keeps its prefix", () => {
  // Arrange
  const text = `export ANTHROPIC_KEY_FILE=/dev/null; echo ${ANTHROPIC_KEY}`

  // Act
  const shown = maskSecrets(text)

  // Assert
  expect(shown).toBe('export ANTHROPIC_KEY_FILE=/dev/null; echo sk-ant-•••')
})

test("the Handout's masker hides a GitHub token pasted into a remote URL", () => {
  // Arrange
  const command = `git remote set-url origin https://${GITHUB_TOKEN}@github.com/acme/app.git`

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe('git remote set-url origin https://ghp_•••@github.com/acme/app.git')
})

test("the Handout's masker hides a machine-made value of a secret variable and keeps its name", () => {
  // Arrange
  const command = `SESSION_SECRET=${OPAQUE} node server.js`

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe('SESSION_SECRET=••• node server.js')
})

test("the Handout's masker leaves a local database password that is a plain word readable", () => {
  // Arrange
  const command = 'PGPASSWORD=acme-local-only psql -h 127.0.0.1 -p 55432'

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe('PGPASSWORD=acme-local-only psql -h 127.0.0.1 -p 55432')
})

test("the Handout's masker leaves the token a listing continues from readable", () => {
  // Arrange
  const command = `curl "https://api.test/v1/items?pageSize=50&pageToken=${OPAQUE}"`

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe(command)
})

test("the Handout's masker leaves commit hashes and ordinary commands unchanged", () => {
  // Arrange
  const command =
    'git show 85c2a72f1e0b9d3c4a5b6c7d8e9f0a1b2c3d4e5f --stat && php artisan test --filter=Chapter10'

  // Act
  const shown = maskSecrets(command)

  // Assert
  expect(shown).toBe(command)
})

// Value: protects=a tool call never replaces the sentence on the bar (issue 124). A Bash `git status`
//   still writes bridge/tool-at and bridge/tool-class; a Read still writes tool-at and leaves the class;
//   fails_when=tool.call writes status.txt, skips tool-at, or writes a class for a tool that only looks;
//   seam=the Bridge's own tool.call hook; no_claim=the Swift label
test('a tool call leaves status.txt byte for byte and still writes tool-at', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.home}/status.txt`, 'A', 1_700_000_000_000)
  h.writeFile(`${h.bridge}/tool-class`, 'skill', 1_700_000_000_000)
  const seeded = h.files.get(`${h.home}/status.txt`)

  // Act
  await $.tool.call({ tool: 'Bash', command: 'git status' } as never)

  // Assert
  expect(h.files.get(`${h.home}/status.txt`)).toEqual(seeded)
  expect(h.readFile(`${h.bridge}/tool-at`)).toBeDefined()
  expect(h.readFile(`${h.bridge}/tool-class`)).toBe('other')

  // Arrange: a tool that only looks keeps the class of the call before it
  h.writeFile(`${h.bridge}/tool-class`, 'skill', 1_700_000_000_000)
  const classBeforeRead = h.files.get(`${h.bridge}/tool-class`)
  const toolAtWrites = () => h.fsCalls.filter((call) => call.op === 'write' && call.path === `${h.bridge}/tool-at`).length
  const writesBeforeRead = toolAtWrites()

  // Act
  await $.tool.call({ tool: 'Read', file_path: '/tmp/a.png' } as never)

  // Assert
  expect(h.files.get(`${h.home}/status.txt`)).toEqual(seeded)
  expect(h.readFile(`${h.bridge}/tool-at`)).toBeDefined()
  expect(toolAtWrites()).toBe(writesBeforeRead + 1)
  expect(h.files.get(`${h.bridge}/tool-class`)).toEqual(classBeforeRead)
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
  const input = { file_path: '/Users/someone/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.21.1/SKILL.md' }

  // Act
  const toolClass = classifyTool('Edit', input)

  // Assert
  expect(toolClass).toBe('skill')
})

test('the Status bar shows work on the skill when editing the manual through its link or entering its folder', () => {
  // Arrange
  const edit = { file_path: 'skills/desktop-walkthrough/SKILL.md' }
  const enter = { command: 'cd skills/desktop-walkthrough && git status' }

  // Act
  const editClass = classifyTool('Edit', edit)
  const enterClass = classifyTool('Bash', enter)

  // Assert
  expect(editClass).toBe('skill')
  expect(enterClass).toBe('skill')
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

test('the bar says the skill is being updated while a command runs in the installed plugin folder', () => {
  // Arrange
  const input = { command: 'cd ~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.21.1 && pnpm verify' }

  // Act
  const toolClass = classifyTool('Bash', input)

  // Assert
  expect(toolClass).toBe('skill')
})

test('the Status bar recognizes a trailing slash on the installed plugin folder without treating a walkthrough as an edit', () => {
  // Arrange
  const root = '~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.21.1'

  // Act
  const enter = classifyTool('Bash', { command: `cd ${root}/ && pnpm verify` })
  const enterOther = classifyTool('Bash', { command: `cd ${root}/fixtures && pwd` })
  const run = classifyTool('Bash', { command: `${root}/scripts/dw start` })

  // Assert
  expect(enter).toBe('skill')
  expect(enterOther).toBe('other')
  expect(run).toBe('other')
})

test('the bar says the skill is being updated while the acting check runs by its path', () => {
  // Arrange
  const input = { command: '~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.21.1/scripts/hud-acting-check --no-screen' }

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
  const input = { command: '~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.21.1/scripts/dw say "次の場所を開きます"' }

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

// Value: protects=the Status bar and the end of the current Answer
//   fails_when=examples or background commands count as waits, or a real approval goes missing
//   no_claim=whether the running HUD accepts the request
test('the Status bar counts only foreground Prompt cards as waits', () => {
  // Arrange
  const waiting = [
    'dw ask "Ready & willing?"',
    'command "$DW" "wait-user" --read "Read"',
    'true && bash scripts/dw act "Show the file" --full w-12',
    'dw act --left w-12 --right explainer "Show the file"',
    'dw act "Close the window" --as-is "--end of the chapter"',
    // Issue 300: a window's id that the shell puts in at run time may be one
    'dw act "Show the file" --full "$id"',
    'dw act --left "$(dw front Finder)" --right "$(dw front Safari)" "Show the files"',
    'dw act --left w-12 --right explainer:25 "Show the file"',
    "printf '%s\\n' w-12 | xargs -I WIN dw act 'Show the file' --full WIN",
    "bash -c 'dw act \"Open the editor\" --as-is \"the editor is closed\"'",
    'dw ask later & dw wait-user now',
    'dw ask now; echo ready &',
    'dw ask "Ready?" 2>&1',
  ]
  const working = [
    'dw say "Use dw ask later"',
    "dw note --title 'try dw wait-user' note.md",
    'printf "%s" "dw act" "Open the editor"',
    'dw act "--end"',
    'dw act "" --full w-12',
    'dw act too many words --full w-12',
    'dw act "Show the file"',
    'dw act "Show the file" --left w-12',
    'dw act "Show the file" --full w-12 --as-is "both"',
    'dw act "Show the file" --full',
    // Issue 300: dw refuses these before a card: no window's id, one window named twice, a share it does not know
    'dw act "Show the file" --full 42',
    'dw act "Show the file" --left w-12 --right w-12',
    'dw act "Show the file" --left w-12 --right explainer:5',
    'dw act "Show the file" --left explainer --right w-12',
    'bash scripts/dw say "Use dw act next"',
    'dw say done # dw ask later',
    'dw ask later & echo ready',
    'dw ask later && echo ready &',
    'bash -c "dw act demo --full w-12" &',
    "bash -c 'dw ask later &'",
    'echo "$(dw ask later)" &',
    'true && dw wait-user later | cat &',
    '(dw ask later; echo done) &',
    "cat <<'EOF'\ndw ask later\nEOF",
  ]

  // Act
  const waits = waiting.map((command) => classifyTool('Bash', { command }))
  const others = working.map((command) => classifyTool('Bash', { command }))

  // Assert
  expect(waits).toEqual(waiting.map(() => 'waiting'))
  expect(others).toEqual(working.map(() => 'other'))
})

// Value: protects=the first real wait in a script supplied to a shell (#96, #103);
// fails_when=the reader misses a shell's input or scans arguments and other here-documents as commands;
// no_claim=reading a file or evaluating dynamic shell variables
test('the Status bar recognizes a Prompt card in shell input and skips inert text beside it', () => {
  // Arrange
  const waiting = [
    "bash <<'EOF'\ndw ask 'Ready?'\nEOF",
    'env bash -s <<EOF\n"$DW" wait-user --read\nEOF',
    "echo 'dw ask Ready' | bash",
    "echo 'dw ask Ready' | # continue\n\n  bash",
    "cat <<'EOF' |\ndw ask Ready\nEOF\nbash -s",
    "cat <<'EOF' | sh\ndw act 'Open file' --full w-12\nEOF",
    "bash <<< 'scripts/dw ask Ready'",
    "env bash -s 0<<<'scripts/dw wait-user Ready'",
    "bash <<'EOF' <<< 'scripts/dw ask Ready'\necho done\nEOF",
    "<<<'dw act Demo --full w-12' bash",
    "printf '%s\\n' 'scripts/dw ask Ready' | bash",
    'printf "%s\\n" "echo now" "dw ask Ready" | sh',
    "printf '%s' 'scripts/dw ' 'ask Ready' | bash",
    "printf 'scripts/dw ask Ready\\n' | bash",
    "eval eval eval eval 'dw ask Ready'",
  ]
  const working = [
    "cat <<'EOF'\ndw ask Ready\nEOF\nbash",
    "bash <<'EOF'\ndw say 'Use dw ask later'\n# dw wait-user\nEOF",
    "bash <<'EOF'\ncat <<'TEXT'\ndw ask Ready\nTEXT\nEOF",
    "bash <<'EOF'\ndw ask Ready &\nEOF",
    "bash <<'EOF' &\ndw ask Ready\nEOF",
    "bash script.sh <<'EOF'\ndw ask Ready\nEOF",
    "bash 3<<'EOF'\ndw ask Ready\nEOF",
    "bash <<'EOF' </dev/null\ndw ask Ready\nEOF",
    "bash -n <<'EOF'\ndw ask Ready\nEOF",
    "echo 'dw ask Ready' | bash </dev/null",
    "echo 'dw ask Ready' >file | bash",
    "echo 'dw ask Ready' | cat; bash",
    "echo 'dw ask Ready' | bash -c 'echo done'",
    "echo 'dw ask Ready' | bash &",
    "echo 'dw ask Ready' |\n  bash &",
    "echo 'dw ask Ready' |\n  cat; bash",
    "echo 'dw ask Ready' |\n  bash </dev/null",
    "echo 'dw say \"dw ask Ready\"' | bash",
    "printf '%s' 'dw ask Ready'; echo done | bash",
    "cat <<< 'scripts/dw ask Ready'",
    "bash -n <<< 'scripts/dw ask Ready'",
    "bash -c 'echo done' <<< 'scripts/dw ask Ready'",
    "bash 3<<<'scripts/dw ask Ready'",
    "bash <<< 'scripts/dw ask Ready' </dev/null",
    "bash <<< 'scripts/dw ask Ready' <<'EOF'\necho done\nEOF",
    "bash <<< 'scripts/dw ask Ready' <<<''",
    "bash <<< 'scripts/dw ask Ready &'",
    "bash <<< 'scripts/dw ask Ready' &",
    "printf '%s\\n' 'scripts/dw ask Ready' | bash &",
    "printf '%s\\n' 'scripts/dw ask Ready' | bash <<< 'echo done'",
    "printf '%s\\n' 'scripts/dw ask Ready' | bash other.sh",
    "printf '%s\\n' 'dw say \"scripts/dw ask Ready\"' | bash",
    "printf '%s\\n' 'echo' 'dw ask Ready &' | bash",
    "printf '%s' 'echo ' 'dw ask Ready' | bash",
    "printf -v line '%s' 'dw ask Ready' | bash",
    "printf 'echo done' 'dw ask Ready' | bash",
    "eval eval eval eval 'dw say \"Use dw wait-user\"'",
  ]

  // Act
  const missed = waiting.filter((command) => classifyTool('Bash', { command }) !== 'waiting')
  const spurious = working.filter((command) => classifyTool('Bash', { command }) === 'waiting')

  // Assert
  expect(missed).toEqual([])
  expect(spurious).toEqual([])
})

// Value: protects=the Answer through a background job and a foreground redirection (#96);
// fails_when=a nested semicolon or a delayed here-document body escapes a trailing ampersand;
// no_claim=which branch of an if or case runs
test('background conditionals and here-document substitutions leave the Answer open', () => {
  // Arrange
  const waiting = [
    'if test -f ok; then dw ask Ready; fi',
    'case x in x) dw ask Ready;; esac',
    'cat <<EOF\n$(dw ask Ready)\nEOF',
    'cat <<EOF\n$(dw ask Ready)\nEOF\necho done &',
    'dw ask Ready &>file',
    'dw act Demo --full w-12&>>file',
    'dw ask Ready; if true; then echo x; fi &',
  ]
  const working = [
    'if test -f ok; then dw ask Ready; fi &',
    'case x in x) dw ask Ready;; esac &',
    'if true; then case x in x) dw wait-user Ready;; esac; fi &',
    'cat <<EOF &\n$(dw ask Ready)\nEOF',
    'cat <<EOF | cat &\n$(dw ask Ready)\nEOF',
    'dw ask Ready &>file &',
  ]

  // Act
  const missed = waiting.filter((command) => classifyTool('Bash', { command }) !== 'waiting')
  const spurious = working.filter((command) => classifyTool('Bash', { command }) === 'waiting')

  // Assert
  expect(missed).toEqual([])
  expect(spurious).toEqual([])
})

test('looking at a file outside the skill keeps the state already shown', () => {
  // Arrange
  const input = { file_path: '/tmp/screenshot.png' }

  // Act
  const toolClass = classifyTool('Read', input)

  // Assert
  expect(toolClass).toBeUndefined()
})

test("the Handout's masker hides an API key that a link carries under the service's own parameter name", () => {
  // Arrange: what a process list shows of a server started with its key in the address
  const line = `npm exec mcp-remote https://mcp.search.test/mcp/?searchApiKey=${OPAQUE}`

  // Act
  const shown = maskSecrets(line)

  // Assert
  expect(shown).toBe('npm exec mcp-remote https://mcp.search.test/mcp/?searchApiKey=•••')
})

test("the Handout's masker hides a search API key wherever it stands", () => {
  // Arrange
  const line = `export KEY_FOR_SEARCH="${SEARCH_KEY}"`

  // Act
  const shown = maskSecrets(line)

  // Assert
  expect(shown).toBe('export KEY_FOR_SEARCH="tvly-dev-•••"')
})

test("the Handout's masker leaves a page number and a sort key in a link readable", () => {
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

/** A row of the test's conversation, as a read by a row's id or by a name finds it. */
type ConversationRow = {
  uuid: string
  /** The name a plugin gave the row it appended; absent on a response of the model. */
  name?: string
  text: string
  /** True for an appended row that no request of the main loop has carried yet. */
  isWaiting: boolean
}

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
  writePluginFile: (pathInside: string, text: string) => void
  conversation: ConversationRow[]
  holdBackAppends: (isHeldBack: boolean) => void
  /** Make every read of the conversation fail, as an engine does that cannot answer it; or only the reads by a row's id. */
  failConversationReads: (isFailing: boolean | 'by id') => void
  setSessionId: (id: string) => void
  statBlocker: { set: (fn: ((path: string) => Promise<void>) | undefined) => void }
  readBlocker: { set: (fn: ((path: string) => Promise<void>) | undefined) => void }
  writeBlocker: { set: (fn: ((path: string, text: string) => Promise<void>) | undefined) => void }
  appendBehavior: { set: (fn: ((text: string) => Promise<string | undefined>) | undefined) => void }
  submitBehavior: { set: (fn: ((text: string) => Promise<boolean | undefined>) | undefined) => void }
  ran: unknown[]
  toolRunBehavior: { set: (fn: ((e: Record<string, unknown>) => Promise<unknown>) | undefined) => void }
  toolCheckBehavior: { set: (fn: ((e: Record<string, unknown>) => Promise<unknown>) | undefined) => void }
  compactBehavior: { set: (fn: ((e: Record<string, unknown>) => Promise<unknown>) | undefined) => void }
  /** What the engine does at a turn's end, before its answer reaches the Bridge: a function that throws fails the end. */
  completeBehavior: { set: (fn: (() => Promise<void>) | undefined) => void }
  setRunningTurn: ($: HarnessEngine, turnId: string) => Promise<void>
  completeRunningTurn: ($: HarnessEngine, turnId: string) => Promise<void>
}

/** The pieces of text the model "writes" for the next `turn.step` of a test ({@link askModel}). */
/** The folder this run loaded the plugin from, as `$.plugin.root` gives it to the hooks: the record of a hand-over names it. */
const PLUGIN_FOLDER = new URL('..', (import.meta as ImportMeta & { url: string }).url).pathname.replace(/\/$/, '')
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
  options: {
    preExistingToolRunning?: boolean
    sessionId?: string
    rules?: 'none' | 'handed' | 'in force'
    acquireStopLock?: () => boolean
    waitForAbort?: () => Promise<void>
  } = {},
): Promise<TestHarness> {
  const home = '/virtual/dw-home'
  const bridge = `${home}/bridge`
  let sessionId = options.sessionId ?? 'sess-15'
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
  let onToolCheck: ((e: Record<string, unknown>) => Promise<unknown>) | undefined
  let onCompact: ((e: Record<string, unknown>) => Promise<unknown>) | undefined
  let onComplete: (() => Promise<void>) | undefined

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
  // Files of the plugin's own folder, by their path inside it: a test cannot know where the run loaded the plugin from
  const pluginFiles = new Map<string, string>()
  const writePluginFile = (pathInside: string, text: string) => {
    pluginFiles.set(pathInside, text)
  }
  const pluginFileAt = (path: string) => {
    if (path.startsWith('/virtual/')) return undefined
    for (const [pathInside, text] of pluginFiles) if (path.endsWith(`/${pathInside}`)) return { text, mtimeMs: 0 }
    return undefined
  }

  writeFile(`${home}/hud.alive`, String(Date.now() / 1000))
  writeFile(`${bridge}/owner`, `${sessionId}\n`)
  if (options.preExistingToolRunning) {
    writeFile(`${bridge}/tool-running`, JSON.stringify({ count: 1, class: 'other', startedAt: 1 }))
  }
  // The conversation as the engine answers for it: the rows a plugin appended, each waiting until a request of the
  // main loop carries it (it is stored where that request sends it), and one row for each response of the model
  const conversation: ConversationRow[] = []
  let isHoldingBackAppends = false
  let isFailingConversationReads: boolean | 'by id' = false
  let rowCount = 0
  // A walkthrough under way: its rules were handed over and are in force (issue 101). A test of the hand-over
  // itself asks for `none` or `handed`.
  const rules = options.rules ?? 'in force'
  if (rules !== 'none') {
    writeFile(
      `${bridge}/rules.json`,
      `${JSON.stringify({ session: sessionId, state: rules, at: 1, why: 'start', files: [], missing: [], row: 'row-given', root: PLUGIN_FOLDER })}\n`,
    )
    conversation.push({
      uuid: 'row-given',
      name: 'desktop-walkthrough.rules',
      text: `[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin in ${PLUGIN_FOLDER}. They are in force now.`,
      isWaiting: rules === 'handed',
    })
    if (rules === 'in force') conversation.push({ uuid: 'reply-given', text: 'a reply', isWaiting: false })
  }

  const clock = mock.clock(on)
  mock.env(on, { DW_HOME: home, HOME: '/virtual' })

  // Cast once because claude-code/testing narrows on(event, handler) by literal event name;
  // dynamic harness stubs intentionally accept custom event payloads for in-memory FS/turn mocks.
  const hook = on as unknown as (event: string, fn: (...args: any[]) => unknown) => void
  hook('session.start', (_: unknown, e: unknown) => e)
  hook('turn.start', (_: unknown, e: unknown) => e)
  hook('turn.complete', async (_: unknown, e: { answer?: string }) => {
    if (onComplete) await onComplete()
    return { text: e.answer ?? '' }
  })
  hook('session.id', () => ({ value: sessionId }))
  // The in-memory files need no OS lock. All switch reads and writes still go through the file hooks.
  hook('process.open', () => ({ value: { token: 'stop' } }))
  hook('process.read', () => ({ value: { stream: 'stdout', text: options.acquireStopLock?.() === false ? '' : '1' } }))
  hook('process.close', () => ({ value: undefined }))
  // A read by name answers with the rows appended under that name, waiting ones too. A read after a row's id
  // answers with the rows stored behind it: none while the row waits, a refusal when the id names no row. Any
  // other read finds nothing
  hook('session.messages', (_: unknown, e: { name?: string; after?: string }) => {
    if (isFailingConversationReads === true || (isFailingConversationReads === 'by id' && e.after !== undefined)) {
      throw new Error('the conversation cannot be read')
    }
    const asRow = (row: ConversationRow) => ({ role: 'user', text: row.text, toolUses: [], uuid: row.uuid, name: row.name })
    if (e.name !== undefined) return { value: conversation.filter((row) => row.name === e.name).map(asRow) }
    if (e.after !== undefined) {
      const at = conversation.findIndex((row) => row.uuid === e.after)
      if (at === -1) return { value: { deny: 'no row of this conversation has that id' } }
      if (conversation[at]!.isWaiting) return { value: [] }
      return { value: conversation.slice(at + 1).filter((row) => !row.isWaiting).map(asRow) }
    }
    return { value: [] }
  })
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
    const entry = files.get(e.path) ?? pluginFileAt(e.path)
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
  hook('turn.abort', async (_: unknown, e: { turnId: string }) => {
    aborted.push(e.turnId)
    if (options.waitForAbort) await options.waitForAbort()
    return { value: undefined }
  })
  hook(
    'session.append',
    async (
      _: unknown,
      e: { message?: { name?: string; content?: { text?: string }[] } },
      next: (arg: unknown) => Promise<unknown>,
    ) => {
      const text = e.message?.content?.[0]?.text ?? ''
      if (onAppend) {
        const deny = await onAppend(text)
        if (deny !== undefined) return { deny }
      }
      appended.push(text)
      const kept = (await next(e)) as { uuid?: string } | undefined
      rowCount += 1
      conversation.push({ uuid: kept?.uuid ?? `row-${rowCount}`, name: e.message?.name, text, isWaiting: true })
      return kept
    },
  )
  hook('prompt.submit', async (_: unknown, e: { text?: string }) => {
    const text = e.text ?? ''
    if (onSubmit) {
      const drop = await onSubmit(text)
      if (drop) return { drop: 'rejected' }
    }
    submitted.push(text)
    return { text }
  })
  const ran: unknown[] = []
  hook('tool.run', async (_: unknown, e: Record<string, unknown>) => {
    ran.push(e.command ?? e.tool)
    if (onToolRun) return await onToolRun(e)
    return { result: 'ok' }
  })
  // The model: one request of a turn streams the pieces of text the test gave it (askModel)
  hook('turn.step', async function* (_: unknown, e: { turnId: string; index: number; agentId?: string }) {
    SENT_STEPS.push({ ...e })
    // A request of the main loop carries the rows that wait (unless the test has the engine hold them back): each
    // is stored where the request sends it, and the model's response follows
    if (e.agentId === undefined) {
      if (!isHoldingBackAppends) {
        for (const row of conversation.filter((candidate) => candidate.isWaiting)) {
          conversation.splice(conversation.indexOf(row), 1)
          conversation.push({ ...row, isWaiting: false })
        }
      }
      rowCount += 1
      conversation.push({ uuid: `reply-${rowCount}`, text: 'a reply', isWaiting: false })
    }
    for (const [index, text] of [...STEP_PIECES].entries()) yield { kind: 'text', index, text }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: {} }
  })
  hook('tool.check', async (_: unknown, e: Record<string, unknown>) => {
    if (onToolCheck) await onToolCheck(e)
    return { decision: 'allow' }
  })
  // The engine's own compaction: the conversation is replaced by its summary (here: by nothing)
  hook('session.compact', async (_: unknown, e: Record<string, unknown>) => {
    if (onCompact) return await onCompact(e)
    return { messages: [{ role: 'user', text: 'The summary of the conversation so far.', toolUses: [] }] }
  })
  // The engine's own swap of the conversation (a resume, a rewind): the session named is bound
  hook('session.load', (_: unknown, e: { id?: string }) => ({ value: { id: e.id ?? sessionId } }))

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
    writePluginFile,
    conversation,
    holdBackAppends: (isHeldBack) => {
      isHoldingBackAppends = isHeldBack
    },
    failConversationReads: (isFailing) => {
      isFailingConversationReads = isFailing
    },
    setSessionId: (id) => {
      sessionId = id
    },
    statBlocker: {
      set: (fn) => {
        onStat = fn
      },
    },
    readBlocker: {
      set: (fn: ((path: string) => Promise<void>) | undefined) => {
        onRead = fn
      },
    },
    writeBlocker: {
      set: (fn: ((path: string, text: string) => Promise<void>) | undefined) => {
        onWrite = fn
      },
    },
    appendBehavior: {
      set: (fn) => {
        onAppend = fn
      },
    },
    submitBehavior: {
      set: (fn) => {
        onSubmit = fn
      },
    },
    ran,
    toolRunBehavior: {
      set: (fn) => {
        onToolRun = fn
      },
    },
    toolCheckBehavior: {
      set: (fn) => {
        onToolCheck = fn
      },
    },
    compactBehavior: {
      set: (fn) => {
        onCompact = fn
      },
    },
    completeBehavior: {
      set: (fn) => {
        onComplete = fn
      },
    },
    setRunningTurn: async (engine, turnId) => {
      await engine.turn.start({ turnId } as never)
    },
    completeRunningTurn: async (engine, turnId) => {
      await engine.turn.complete({ turnId, answer: '' } as never)
    },
  }
}

// Value: protects=issue 141: a press before the first heartbeat aborts this turn, never the next one;
//   fails_when=the first look skips a press or a reload replays it;
//   seam=session.start resets the Bridge as a reload does;
//   no_claim=an engine crash during the abort
test('Stop between dw start and the first tick aborts once across a reload', async ($, on) => {
  const h = await setupBridgeHarness($, on)
  const stop = '{"cmd":"stop"}\n'
  h.writeFile(`${h.bridge}/control.jsonl`, stop)
  h.writeFile(`${h.bridge}/control.offset`, String(byteLength(stop)))
  await h.setRunningTurn($, 'turn-1')
  h.appendFile(`${h.bridge}/control.jsonl`, stop)
  await h.clock.advance(700)
  expect(h.aborted).toEqual(['turn-1'])

  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(700)
  expect(h.aborted).toEqual(['turn-1'])
  h.appendFile(`${h.bridge}/control.jsonl`, stop)
  await h.clock.advance(100)
  expect(h.aborted).toEqual(['turn-1', 'turn-2'])
})

// Value: protects=issue 153, Stop and 解除 before state.json exists cannot abort the next accepted Prompt;
//   fails_when=the Bridge ignores 解除 with the switch already off, or skips a later Stop;
//   seam=the HUD's control records without a turnId; no_claim=an engine crash during submission
test('Stop and 解除 before the first tick leave the next Prompt running', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.writeFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n{"cmd":"resume"}\n')
  h.writeFile(`${h.bridge}/stop`, 'off')

  // Act
  await $.prompt.submit({ text: 'continue' } as never)
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(700)

  // Assert
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  expect(h.aborted).toEqual([])
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  await h.clock.advance(100)
  expect(h.aborted).toEqual(['turn-2'])
})

// Value: protects=issue 153 between control polls;
//   fails_when=learning the owner makes an unread Stop outlive its 解除;
//   seam=the two independent Bridge timers; no_claim=an engine crash during submission
test('解除 after the Bridge knows its owner still protects the next Prompt from an unread Stop', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.offset`, '0')
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n{"cmd":"resume"}\n')
  h.writeFile(`${h.bridge}/stop`, 'off')

  // Act
  await $.prompt.submit({ text: 'continue' } as never)
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(100)

  // Assert
  expect(h.aborted).toEqual([])
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  await h.clock.advance(100)
  expect(h.aborted).toEqual(['turn-2'])
})

// Value: protects=each Prompt before the heartbeat can follow a separate Stop and 解除;
//   fails_when=a saved cursor counts as a heartbeat; no_claim=overlapping submissions
test('two early Stop and 解除 pairs both leave their next Prompt running', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const presses = '{"cmd":"stop"}\n{"cmd":"resume"}\n'
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.writeFile(`${h.bridge}/control.jsonl`, presses)
  h.writeFile(`${h.bridge}/stop`, 'off')

  // Act
  await $.prompt.submit({ text: 'first' } as never)
  h.appendFile(`${h.bridge}/control.jsonl`, presses)
  await $.prompt.submit({ text: 'second' } as never)
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(700)

  // Assert
  expect(h.aborted).toEqual([])
})

// Value: protects=only complete records up to 解除 survive as consumed across reload;
//   fails_when=the old Stop replays or the Bridge consumes an unfinished Stop; no_claim=a truncated file
test('a reload remembers 解除 but leaves a partial Stop for the tick after its newline', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.writeFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n{"cmd":"resume"}\n{"cmd":"sto')
  h.writeFile(`${h.bridge}/stop`, 'off')

  // Act
  await $.prompt.submit({ text: 'continue' } as never)
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(700)

  // Assert
  expect(h.aborted).toEqual([])
  h.appendFile(`${h.bridge}/control.jsonl`, 'p"}\n')
  await h.clock.advance(200)
  expect(h.aborted).toEqual(['turn-2'])
})

// Value: protects=a Stop during delivery after 解除 works exactly once;
//   fails_when=both Stops fire or the new Stop gets cleared; no_claim=an engine crash
test('a Stop during submission after 解除 aborts once and stays on', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.writeFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n{"cmd":"resume"}\n')
  h.writeFile(`${h.bridge}/stop`, 'off')
  h.submitBehavior.set(async () => {
    h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
    h.writeFile(`${h.bridge}/stop`, 'on')
    return false
  })

  // Act
  await $.prompt.submit({ text: 'continue' } as never)
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(800)

  // Assert
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
  expect(h.aborted).toEqual(['turn-2'])
})

// Value: protects=acceptance belongs to the owner generation that received the Prompt;
//   fails_when=a rejected Prompt or a displaced owner moves the cursor; no_claim=concurrent disk writes
test('a rejected Prompt and a Prompt from a previous walkthrough leave early presses unread', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on, { sessionId: 'same-session' })
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.writeFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n{"cmd":"resume"}\n')
  h.writeFile(`${h.bridge}/stop`, 'off')
  h.submitBehavior.set(async () => true)

  // Act
  await $.prompt.submit({ text: 'reject' } as never)
  h.submitBehavior.set(async () => {
    h.writeFile(`${h.bridge}/owner`, 'same-session\n', Date.now() + 1000)
    return false
  })
  await $.prompt.submit({ text: 'new walkthrough' } as never)

  // Assert
  expect(h.readFile(`${h.bridge}/control.cursor.same-session.json`)).toBeUndefined()
})

// Value: protects=issue 141, an accepted Prompt that waits in the queue cannot cancel a running turn's Stop;
//   fails_when=the cursor advances past the old turn's abort; no_claim=delivery after a crash
test('an unread Stop interrupts the running turn once even when another Prompt queues first', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop","turnId":"turn-1"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')

  // Act
  await $.prompt.submit({ text: 'queued' } as never)
  await h.clock.advance(200)

  // Assert
  expect(h.aborted).toEqual(['turn-1'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
})

// Value: protects=the first accepted Prompt after an idle Stop lifts it when the first tick runs inside submission;
//   fails_when=the poller treats the earlier Stop as a new one and keeps the next action blocked;
//   seam=prompt.submit with the first heartbeat before turn.start; no_claim=crash recovery
test('the first control poll inside an idle Prompt lets acceptance lift an earlier Stop', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.writeFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  h.submitBehavior.set(async () => {
    await h.clock.advance(700)
    return false
  })

  // Act
  await $.prompt.submit({ text: 'continue' } as never)

  // Assert
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  expect(h.aborted).toEqual([])
})

// Value: protects=the Stop switch still blocks a tool from the previous turn while a Prompt queues;
//   fails_when=acceptance lets the old turn use a tool before the first poll;
//   seam=the tool.run boundary and control cursor; no_claim=an action that already began
test('a queued Prompt cannot let the stopped turn run another tool before the first poll', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.writeFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')

  // Act
  await $.prompt.submit({ text: 'queued' } as never)
  const held = h.readFile(`${h.bridge}/stop`)
  const result = await $.tool.call({ tool: 'Bash', command: 'git status' } as never)
  await h.clock.advance(700)
  await h.completeRunningTurn($, 'turn-1')

  // Assert
  expect(held).toBe('on')
  expect(refusalOf(result)).toContain('⏹ Stop')
  expect(h.ran).toEqual([])
  expect(h.aborted).toEqual(['turn-1'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
})

// Value: protects=acceptance clears only the Stop on file before the Prompt;
//   fails_when=an old press delivered while submitting a queued Prompt blocks its successor;
//   seam=control poll inside prompt.submit; no_claim=a failed turn.abort
test('an earlier Stop polled during submission ends the old turn and leaves the queued Prompt free', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.writeFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  h.submitBehavior.set(async () => {
    await h.clock.advance(700)
    return false
  })

  // Act
  await $.prompt.submit({ text: 'queued' } as never)
  await h.completeRunningTurn($, 'turn-1')

  // Assert
  expect(h.aborted).toEqual(['turn-1'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
})

// Value: protects=a fresh Stop after a Prompt queues stays on past the previous turn;
//   fails_when=the older abort or turn.complete lifts both presses;
//   seam=control poll and turn.complete; no_claim=concurrent HUD writers
test('a second Stop after a Prompt queues stays on when the old turn ends', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.writeFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  await $.prompt.submit({ text: 'queued' } as never)

  // Act
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  await h.clock.advance(700)
  await h.completeRunningTurn($, 'turn-1')

  // Assert
  expect(h.aborted).toEqual(['turn-1'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
})

// Value: protects=issue 153 even if turn.start runs before prompt.submit resolves;
//   fails_when=the poller applies a cancelled Stop to that turn or ignores a fresh Stop;
//   seam=two control polls during delivery; no_claim=overlapping owner generations
test('a turn starting inside Prompt submission ignores a cancelled Stop but takes a new one', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n{"cmd":"resume"}\n')
  h.writeFile(`${h.bridge}/stop`, 'off')
  let beforeNewStop: string[] = []
  h.submitBehavior.set(async () => {
    await h.setRunningTurn($, 'turn-2')
    await h.clock.advance(100)
    beforeNewStop = [...h.aborted]
    h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
    h.writeFile(`${h.bridge}/stop`, 'on')
    await h.clock.advance(100)
    return false
  })

  // Act
  await $.prompt.submit({ text: 'continue' } as never)

  // Assert
  expect(beforeNewStop).toEqual([])
  expect(h.aborted).toEqual(['turn-2'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
})

// Value: protects=issue 153 when a Prompt queues and the running turn ends before the next poll
//   fails_when=an old Stop without a turnId interrupts the new turn or the next Stop no longer works
//   seam=turn.complete followed by turn.start; no_claim=a reload before either turn finishes
test('a queued Prompt outlives an untagged Stop and 解除 when the running turn ends between polls', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n{"cmd":"resume"}\n')
  h.writeFile(`${h.bridge}/stop`, 'off')

  // Act
  await $.prompt.submit({ text: 'queued' } as never)
  await h.completeRunningTurn($, 'turn-1')
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(200)
  const afterResume = [...h.aborted]
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  await h.clock.advance(100)

  // Assert
  expect(afterResume).toEqual([])
  expect(h.aborted).toEqual(['turn-2'])
})

// Value: protects=an accepted Prompt while the previous turn finishes between control polls
//   fails_when=the poller treats the older Stop as a later press and blocks the new turn
//   seam=control poll during turn.complete; no_claim=a Stop pressed after the Prompt
test('a Stop polled while the old turn ends leaves the queued Prompt free', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  await $.prompt.submit({ text: 'queued' } as never)

  // Act
  let polled = false
  h.readBlocker.set(async (path) => {
    // Poll the controls while turn.complete checks the boundary of the earlier Stop.
    if (path === `${h.bridge}/control.jsonl` && !polled) {
      polled = true
      await h.clock.advance(200)
    }
  })
  await h.completeRunningTurn($, 'turn-1')
  h.readBlocker.set(undefined)
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(200)

  // Assert
  expect(polled).toBe(true)
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  expect(h.aborted).toEqual([])
})

// Value: protects=the HUD's fallback Stop when appending the control record fails
//   fails_when=the same queued Prompt clears a second Stop at turn.complete
//   seam=the HUD writes only the flag for the second press; no_claim=an unreadable flag
test('a second Stop written only to the flag survives the end of the aborted turn', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  await $.prompt.submit({ text: 'queued' } as never)
  await h.clock.advance(200)
  const afterAbort = h.readFile(`${h.bridge}/stop`)

  // Act
  h.writeFile(`${h.bridge}/stop`, 'on')
  await h.completeRunningTurn($, 'turn-1')

  // Assert
  expect(h.aborted).toEqual(['turn-1'])
  expect(afterAbort).toBe('off')
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
})

// Value: protects=the accepted Prompt across an overlapping first heartbeat and reload
//   fails_when=the older control cursor overwrites the one saved for the accepted Prompt
//   seam=stall the first cursor write until the new Prompt lifts Stop; no_claim=unwritable storage
test('a late first heartbeat cannot replay a lifted Stop on the next turn after reload', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.writeFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  let releaseWrite!: () => void
  let blocked = false
  h.writeBlocker.set(async (path) => {
    // Keep only the first write in flight. A Prompt can supersede its offset.
    if (!blocked && path.startsWith(`${h.bridge}/control.cursor.`)) {
      blocked = true
      await new Promise<void>((resolve) => { releaseWrite = resolve })
    }
  })
  await h.clock.advance(600)

  // Act
  const accepted = $.prompt.submit({ text: 'new' } as never)
  await h.clock.advance(1)
  const afterSubmit = h.readFile(`${h.bridge}/stop`)
  releaseWrite()
  await accepted
  await h.clock.advance(1)
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(700)

  // Assert
  expect(afterSubmit).toBe('off')
  expect(h.aborted).toEqual([])
})

// Value: protects=Stop already on disk when a new Prompt starts
//   fails_when=the poller processes the old command before the first stat returns and the lift is lost
//   seam=the deterministic clock advances during the control stat; no_claim=a truncated stream
test('a Stop polled during the initial control stat does not block the accepted Prompt', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  let polled = false
  h.statBlocker.set(async (path) => {
    // The first read captures the Prompt. The second belongs to the poll.
    if (path === `${h.bridge}/control.jsonl` && !polled) {
      polled = true
      await h.clock.advance(200)
    }
  })

  // Act
  await $.prompt.submit({ text: 'continue' } as never)

  // Assert
  expect(polled).toBe(true)
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
})

// Value: protects=Stop pressed after the queued Prompt, even when the previous abort succeeds
//   fails_when=writing off after a newer press leaves the switch off
//   seam=the HUD appends the command immediately before the write; no_claim=a broken control file
test('a second Stop during the write that lifts the first stays on', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  await $.prompt.submit({ text: 'queued' } as never)
  let pressed = false
  h.writeBlocker.set(async (path, text) => {
    // The next control poll cannot run until the first one returns.
    if (path === `${h.bridge}/stop` && text === 'off' && !pressed) {
      pressed = true
      h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop","turnId":"turn-1"}\n')
      h.writeFile(`${h.bridge}/stop`, 'on')
    }
  })

  // Act
  await h.clock.advance(100)
  await h.completeRunningTurn($, 'turn-1')
  await h.clock.advance(200)

  // Assert
  expect(pressed).toBe(true)
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
})

// Value: protects=an Input box Prompt that starts its turn before its delivery cursor reaches disk
//   fails_when=pollControl sees the older Stop as a press on the new turn
//   seam=an unavailable control poll followed by a stalled inbox cursor; no_claim=appending mid-turn
test('the previous Stop cannot abort an Input box Prompt while the inbox cursor is being saved', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"continue"}\n')
  let first = true
  h.statBlocker.set(async (path) => {
    // Only the initial poll misses the old press. The Prompt sees the complete file.
    if (path === `${h.bridge}/control.jsonl` && first) {
      first = false
      throw new Error('EIO')
    }
  })
  h.submitBehavior.set(async () => {
    await h.setRunningTurn($, 'turn-2')
    return false
  })
  let releaseCursor!: () => void
  h.writeBlocker.set(async (path) => {
    if (path.startsWith(`${h.bridge}/inbox.cursor.`)) {
      await new Promise<void>((resolve) => { releaseCursor = resolve })
    }
  })

  // Act
  await h.clock.advance(100)
  await h.clock.advance(100)
  releaseCursor()
  await h.clock.advance(100)

  // Assert
  expect(h.submitted).toEqual(['continue'])
  expect(h.aborted).toEqual([])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
})

// Value: protects=the last HUD press while a Prompt writes the Stop flag
//   fails_when=a delayed correction turns Stop back on after 解除
//   seam=the two HUD commands during consecutive flag writes; no_claim=failed command appends
test('解除 during the correction of a Stop leaves the next turn free', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.writeFile(`${h.bridge}/stop`, 'on')
  const writes: string[] = []
  h.writeBlocker.set(async (path, text) => {
    if (path !== `${h.bridge}/stop`) return
    writes.push(text)
    // The first write races Stop. Its correction races 解除.
    if (writes.length === 1) {
      h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
      h.writeFile(path, 'on')
    } else if (writes.length === 2) {
      h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"resume"}\n')
      h.writeFile(path, 'off')
    }
  })

  // Act
  await $.prompt.submit({ text: 'continue' } as never)
  await h.clock.advance(200)

  // Assert
  expect(writes.slice(0, 2)).toEqual(['off', 'on'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
})

// Value: protects=a new Stop whose control append and first corrective switch write both failed
//   fails_when=an off switch loses the correction, a tool runs, or a later resume or new owner loses
//   seam=the HUD writes stop-at while the Bridge changes the switch; no_claim=an engine crash
for (const change of ['retry', 'resume', 'owner'] as const) {
  test(`a Stop with only a timestamp survives a failed correction until ${change}`, async ($, on) => {
    // Arrange
    const h = await setupBridgeHarness($, on)
    await h.clock.advance(600)
    const stop = h.bridge + '/stop'
    h.writeFile(stop, 'on')
    let fail = true
    let attempts = 0
    h.writeBlocker.set(async (path, text) => {
      if (path !== stop) return
      if (text === 'off') {
        h.writeFile(h.bridge + '/stop-at', String(Date.now() + 1))
        h.writeFile(stop, 'on')
      } else {
        attempts++
        if (fail) throw new Error('EIO')
      }
    })

    // Act
    await $.prompt.submit({ text: 'continue' } as never)
    const overwritten = h.readFile(stop)
    if (change === 'retry') await $.tool.call({ tool: 'Bash', command: 'date' } as never)
    if (change === 'resume') h.appendFile(h.bridge + '/control.jsonl', '{"cmd":"resume"}\n')
    if (change === 'owner') h.writeFile(h.bridge + '/owner', 'sess-15\n', Date.now() + 1000)
    fail = false
    await h.clock.advance(300)

    // Assert
    expect(overwritten).toBe('off')
    expect(h.ran).toEqual([])
    expect(attempts).toBe(change === 'retry' ? 3 : 1)
    expect(h.readFile(stop)).toBe(change === 'retry' ? 'on' : 'off')
  })
}

// Value: protects=ordinary Input box messages without any Stop
//   fails_when=an unnecessary flag write or a single failed verification leaves the HUD stopped
//   seam=control stat fails immediately after an off write; no_claim=a failed inbox read
test('an idle Input box Prompt leaves the Stop switch untouched when no one pressed it', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/stop`, 'off')
  h.writeFile(`${h.bridge}/control.jsonl`, '')
  await h.clock.advance(600)
  const writes: string[] = []
  let failRead = false
  h.writeBlocker.set(async (path, text) => {
    if (path !== `${h.bridge}/stop`) return
    writes.push(text)
    failRead = true
  })
  h.statBlocker.set(async (path) => {
    if (failRead && path === `${h.bridge}/control.jsonl`) {
      failRead = false
      throw new Error('EIO')
    }
  })

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"continue"}\n')
  await h.clock.advance(300)

  // Assert
  expect(h.submitted).toEqual(['continue'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  expect(writes).toEqual([])
})

// Value: protects=the next turn when the first verification read fails
//   fails_when=the Bridge invents a new Stop or misses one written during the failure
//   seam=a single failed control stat after lifting a real Stop; no_claim=persistent disk faults
test('a failed verification read preserves the last press during a lift', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.jsonl`, '')
  await h.clock.advance(600)
  let failRead = false
  let pressAgain = false
  h.writeBlocker.set(async (path, text) => {
    if (path === `${h.bridge}/stop` && text === 'off') failRead = true
  })
  h.statBlocker.set(async (path) => {
    if (failRead && path === `${h.bridge}/control.jsonl`) {
      failRead = false
      if (pressAgain) h.appendFile(path, '{"cmd":"stop"}\n')
      throw new Error('EIO')
    }
  })

  // Act
  h.writeFile(`${h.bridge}/stop`, 'on')
  await $.prompt.submit({ text: 'first' } as never)
  const first = h.readFile(`${h.bridge}/stop`)
  pressAgain = true
  h.writeFile(`${h.bridge}/stop`, 'on')
  await $.prompt.submit({ text: 'second' } as never)

  // Assert
  expect(first).toBe('off')
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
})

// Value: protects=an accepted Prompt after 解除, even before the first heartbeat
//   fails_when=an unreadable cursor causes a cancelled Stop to reach the next turn
//   seam=the control.offset read fails until the Prompt returns; no_claim=unreadable commands
test('a transient cursor error after 解除 leaves the accepted Prompt running', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.writeFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n{"cmd":"resume"}\n')
  h.writeFile(`${h.bridge}/stop`, 'off')
  h.readBlocker.set(async (path) => {
    if (path === `${h.bridge}/control.offset`) throw new Error('EIO')
  })

  // Act
  await $.prompt.submit({ text: 'continue' } as never)
  h.readBlocker.set(undefined)
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(700)

  // Assert
  expect(h.aborted).toEqual([])
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  await h.clock.advance(100)
  expect(h.aborted).toEqual(['turn-2'])
})

// Value: protects=ownership reads during delivery of an old tagged Stop
//   fails_when=a poll which saw the stopped turn ends a different turn
//   seam=the turn changes in the final owner check; no_claim=a lost write
test('a delayed Stop lookup cannot abort the new turn that starts during the ownership check', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop","turnId":"turn-1"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  let sawStop = false
  let submitted = false
  h.readBlocker.set(async (path) => {
    if (path === `${h.bridge}/stop`) sawStop = true
    if (path !== `${h.bridge}/owner` || !sawStop || submitted) return
    submitted = true
    await $.prompt.submit({ text: 'continue' } as never)
    await h.setRunningTurn($, 'turn-2')
  })

  // Act
  await h.clock.advance(300)

  // Assert
  expect(submitted).toBe(true)
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  expect(h.aborted).toEqual([])
})

// Value: protects=lift shared by the control poll and turn.complete
//   fails_when=the old turn ends during a failed off write and neither caller retries
//   seam=the first write fails after the completion hook starts; no_claim=persistent disk errors
test('an accepted queued Prompt recovers when the first lift fails as the old turn ends', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  await $.prompt.submit({ text: 'next' } as never)
  let failWrite!: () => void
  let attempts = 0
  h.writeBlocker.set(async (path, text) => {
    if (path !== `${h.bridge}/stop` || text !== 'off' || ++attempts !== 1) return
    await new Promise<void>((resolve) => { failWrite = resolve })
    throw new Error('EIO')
  })

  // Act
  await h.clock.advance(100)
  const completion = h.completeRunningTurn($, 'turn-1')
  await h.clock.advance(1)
  failWrite()
  await completion
  await h.clock.advance(100)

  // Assert
  expect(h.aborted).toEqual(['turn-1'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  expect(attempts).toBe(2)
})

// Value: protects=an accepted Prompt when completion, not a poll, makes the first off write
//   fails_when=the next poll forgets the lift or clears a Stop pressed after the Prompt
//   seam=real turn hooks, a failed stop write and the control clock; no_claim=persistent storage loss
for (const newer of [false, true]) {
  test(newer ? 'a new Stop survives a failed lift at completion' : 'the next poll retries a failed Stop lift at completion', async ($, on) => {
    // Arrange
    const h = await setupBridgeHarness($, on)
    await h.setRunningTurn($, 'turn-1')
    await h.clock.advance(600)
    h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
    h.writeFile(`${h.bridge}/stop`, 'on')
    await $.prompt.submit({ text: 'next' } as never)
    let attempts = 0
    h.writeBlocker.set(async (path, text) => {
      if (path === `${h.bridge}/stop` && text === 'off' && ++attempts === 1) throw new Error('EIO')
    })

    // Act
    await h.completeRunningTurn($, 'turn-1')
    const afterCompletion = h.readFile(`${h.bridge}/stop`)
    await h.setRunningTurn($, 'turn-2')
    if (newer) h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop","turnId":"turn-2"}\n')
    await h.clock.advance(300)

    // Assert
    expect(afterCompletion).toBe('on')
    expect(h.readFile(`${h.bridge}/stop`)).toBe(newer ? 'on' : 'off')
    expect(attempts).toBe(newer ? 1 : 2)
    expect(h.aborted).toEqual(newer ? ['turn-2'] : [])
  })
}

// Value: protects=the Prompt accepted before completion while the HUD holds stop.lock
//   fails_when=a timeout drops the lift or a retry briefly clears a newer Stop
//   seam=the lock helper becomes ready on the second attempt; no_claim=OS scheduling
for (const [change, name] of [
  ['none', 'the next poll retries a Stop lock timeout at turn completion'],
  ['owner', 'an owner change while retrying the Stop lock leaves the replacement walkthrough stopped'],
  ['control', 'a new Stop in control.jsonl while retrying the lock never switches Stop off'],
  ['switch', 'a newer stop-at without a control line while retrying the lock keeps Stop on'],
] as const) {
  test(name, async ($, on) => {
    // Arrange
    let attempts = 0
    const h = await setupBridgeHarness($, on, {
      sessionId: 'same-session',
      acquireStopLock: () => {
        if (++attempts === 1) return false
        // Only the first retry races the HUD, after the normal owner and control checks.
        if (attempts === 2) {
          if (change === 'owner') h.writeFile(`${h.bridge}/owner`, 'same-session\n', Date.now() + 1000)
          if (change === 'control') h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop","turnId":"turn-2"}\n')
          if (change === 'switch') h.writeFile(`${h.bridge}/stop-at`, String(Date.now() + 1))
        }
        return true
      },
    })
    await h.setRunningTurn($, 'turn-1')
    await h.clock.advance(600)
    h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
    h.writeFile(`${h.bridge}/stop`, 'on')
    await $.prompt.submit({ text: 'next' } as never)
    const writes: string[] = []
    h.writeBlocker.set(async (path, text) => {
      if (path === `${h.bridge}/stop`) writes.push(text)
    })

    // Act
    await h.completeRunningTurn($, 'turn-1')
    const afterCompletion = h.readFile(`${h.bridge}/stop`)
    await h.setRunningTurn($, 'turn-2')
    await h.clock.advance(300)

    // Assert
    expect(afterCompletion).toBe('on')
    expect(attempts).toBe(2)
    expect(writes).toEqual(change === 'none' ? ['off'] : [])
    expect(h.readFile(`${h.bridge}/stop`)).toBe(change === 'none' ? 'off' : 'on')
    if (change === 'none' || change === 'owner') expect(h.aborted).toEqual([])
    if (change === 'control') expect(h.aborted).toEqual(['turn-2'])
  })
}

// Value: protects=the HUD fallback while the Bridge already holds stop.lock
//   fails_when=an off write overwrites a Stop whose control line failed or the next typed Prompt stays stopped
//   seam=the final switch write with an intervening timestamp; no_claim=the OS lock
test('a Stop reaching only the switch during a lift survives until a newer Prompt', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.writeFile(`${h.bridge}/stop`, 'on')
  h.writeFile(`${h.bridge}/stop-at`, '1')
  let pressed = false
  h.writeBlocker.set(async (path, text) => {
    if (pressed || path !== `${h.bridge}/stop` || text !== 'off') return
    pressed = true
    h.writeFile(`${h.bridge}/stop-at`, '201')
    h.writeFile(path, 'on')
  })
  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"at":200,"text":"first"}\n')
  await h.clock.advance(100)
  const afterFirst = h.readFile(`${h.bridge}/stop`)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"at":202,"text":"second"}\n')
  await h.clock.advance(100)
  // Assert
  expect(pressed).toBe(true)
  expect(afterFirst).toBe('on')
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  expect(h.submitted).toEqual(['first', 'second'])
})

// Value: protects=the next tool call after storage recovers and the previous turn has finished
//   fails_when=the retry acts on a different owner generation or runs only on the timer
//   seam=two failed writes then a call immediately before the next poll; no_claim=an offline HUD
for (const replaced of [false, true]) {
  test(replaced ? 'a Stop lift retry cannot change a replacement walkthrough' : 'a tool can retry the completed turn’s lift before the next poll', async ($, on) => {
    // Arrange
    const h = await setupBridgeHarness($, on, { sessionId: 'same-session' })
    await h.setRunningTurn($, 'turn-1')
    await h.clock.advance(600)
    h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
    h.writeFile(`${h.bridge}/stop`, 'on')
    await $.prompt.submit({ text: 'next' } as never)
    let attempts = 0
    h.writeBlocker.set(async (path, text) => {
      if (path === `${h.bridge}/stop` && text === 'off' && ++attempts <= 2) throw new Error('EIO')
    })
    await h.completeRunningTurn($, 'turn-1')
    await h.clock.advance(100)
    if (replaced) h.writeFile(`${h.bridge}/owner`, 'same-session\n', Date.now() + 1000)

    // Act
    await h.setRunningTurn($, 'turn-2')
    const result = await $.tool.call({ tool: 'Bash', command: 'git status' } as never)

    // Assert
    expect(attempts).toBe(replaced ? 2 : 3)
    expect(h.readFile(`${h.bridge}/stop`)).toBe(replaced ? 'on' : 'off')
    expect(Boolean(refusalOf(result))).toBe(replaced)
  })
}

// Value: protects=a Stop lifted before the first heartbeat when the normal cursor write fails
//   fails_when=a reload aborts a new turn for an older, untagged Stop or discards a later Stop
//   seam=the session start hook resets memory after submission; no_claim=a new owner
test('a failed control cursor write cannot replay a lifted Stop on reload', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  h.writeBlocker.set(async (path) => {
    if (path.startsWith(`${h.bridge}/control.cursor.`)) throw new Error('EIO')
  })

  // Act
  await $.prompt.submit({ text: 'next' } as never)
  h.writeBlocker.set(async () => {})
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(700)
  const first = [...h.aborted]
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')
  await h.clock.advance(300)

  // Assert
  expect(first).toEqual([])
  expect(h.aborted).toEqual(['turn-2'])
})

// Value: protects=a second accepted Prompt while the earlier lift restores a racing Stop
//   fails_when=the first corrective write re-arms the Stop that the second Prompt already lifted
//   seam=overlapping terminal submissions; no_claim=a separate HUD generation
test('an earlier Prompt cannot restore a Stop after a later Prompt accepts it', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.writeFile(`${h.bridge}/stop`, 'on')
  let pressed = false
  let finishWrite!: () => void
  h.writeBlocker.set(async (path, text) => {
    if (path !== `${h.bridge}/stop`) return
    if (!pressed && text === 'off') {
      pressed = true
      h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
      h.writeFile(path, 'on')
    } else if (text === 'on') {
      await new Promise<void>((resolve) => { finishWrite = resolve })
    }
  })

  // Act
  const first = $.prompt.submit({ text: 'first' } as never)
  await h.clock.advance(1)
  const second = $.prompt.submit({ text: 'second' } as never)
  await h.clock.advance(1)
  finishWrite()
  await Promise.all([first, second])

  // Assert
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  expect(h.aborted).toEqual([])
})

// Value: protects=the accepted Prompt across a reload once the previous turn has ended
//   fails_when=an untagged Stop that the Prompt lifted still aborts the new turn
//   seam=turn.complete before the next poll; no_claim=unwritable cursors
test('a Stop lifted by a queued Prompt cannot follow it into a new turn after a reload', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')

  // Act
  await $.prompt.submit({ text: 'queued' } as never)
  await h.completeRunningTurn($, 'turn-1')
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(700)

  // Assert
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  expect(h.aborted).toEqual([])
})

// Value: protects=an already active session still receives Stop for the current turn;
//   fails_when=the Prompt skips a pending Stop for that turn; no_claim=another turn taking over
test('Stop followed by 解除 still interrupts the running turn after the first heartbeat', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop","turnId":"turn-1"}\n{"cmd":"resume"}\n')
  h.writeFile(`${h.bridge}/stop`, 'off')

  // Act
  await $.prompt.submit({ text: 'queued' } as never)
  await h.clock.advance(200)

  // Assert
  expect(h.aborted).toEqual(['turn-1'])
})

// Value: protects=an accepted Prompt supersedes an earlier Stop even before the first tick;
//   fails_when=the Bridge aborts the new turn on a Stop the HUD wrote without a turnId;
//   seam=a reload between acceptance and the first tick; no_claim=an engine crash during acceptance
test('a Prompt before the first tick supersedes an earlier Stop across a reload but leaves a new Stop live', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.offset`, '0')
  h.writeFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  h.writeFile(`${h.bridge}/stop`, 'on')

  // Act
  await $.prompt.submit({ text: 'continue' } as never)
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  await h.setRunningTurn($, 'turn-2')
  await h.clock.advance(700)

  // Assert
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  expect(h.aborted).toEqual([])
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  await h.clock.advance(100)
  expect(h.aborted).toEqual(['turn-2'])
})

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
  expect(h.appended).toEqual([
    'The user sent this message from the HUD while you were working:\n質問があります',
  ])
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

// Value: protects=issue 83, a Stop sent without a control line during delivery of a typed Prompt
//   fails_when=the Bridge accepts the Prompt and clears the newer Stop; no_claim=the HUD's disk write
test('a Stop pressed after a Mirror Prompt stays on when only the switch reaches the Bridge', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"at":200,"text":"continue"}\n')
  h.submitBehavior.set(async () => {
    h.writeFile(`${h.bridge}/stop-at`, '201')
    h.writeFile(`${h.bridge}/stop`, 'on')
    return undefined
  })

  // Act
  await h.clock.advance(100)
  await h.clock.advance(100)

  // Assert
  expect(h.submitted).toEqual(['continue'])
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
  expect(JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}').offset).toBe(29)
})

// Value: protects=the press recorded before the inbox poll captured its boundary (#83);
// fails_when=an older Prompt clears a newer Stop or writes a lift cursor past it;
// seam=the control poll misses one tick and stop-at is missing or stale; no_claim=OS lock timing
for (const [at, name] of [
  [201, 'a Stop newer than the Prompt stays on when stop-at is missing and the control poll is late'],
  [200, 'a simultaneous Stop stays on when stop-at is stale and the control poll is late'],
  [199, 'a Prompt lifts a strictly earlier Stop even when the control poll is late'],
] as const) {
  test(name, async ($, on) => {
    // Arrange
    const h = await setupBridgeHarness($, on)
    await h.clock.advance(600)
    const control = h.bridge + '/control.jsonl'
    h.appendFile(h.bridge + '/inbox.jsonl', '{"at":200,"text":"continue"}\n')
    h.appendFile(control, JSON.stringify({ cmd: 'stop', at }) + '\n')
    if (at === 200) h.writeFile(h.bridge + '/stop-at', '100')
    h.writeFile(h.bridge + '/stop', 'on')
    let delayed = false
    h.statBlocker.set(async (path) => {
      if (path !== control || delayed) return
      delayed = true
      throw new Error('EIO')
    })

    // Act
    await h.clock.advance(100)
    const flag = h.readFile(h.bridge + '/stop')
    const lift = h.readFile(h.bridge + '/lift.cursor.sess-15.json')
    await h.clock.advance(200)

    // Assert
    expect(delayed).toBe(true)
    expect(h.submitted).toEqual(['continue'])
    expect(flag).toBe(at >= 200 ? 'on' : 'off')
    expect(h.readFile(h.bridge + '/stop')).toBe(flag)
    if (at >= 200) {
      expect(lift).toBeUndefined()
      expect(JSON.parse(h.readFile(h.bridge + '/ack') ?? '{}').kind).toBe('control')
    } else {
      expect(JSON.parse(lift ?? '{}').offset).toBe(byteLength(h.readFile(control) ?? ''))
    }
  })
}

// Value: protects=issue 83, the control entry can outlive the Bridge that consumed it
//   fails_when=a reload lets an older Prompt clear Stop after stop-at failed to update
//   seam=an inbox line pending at reload and the control cursor committed by a real poll
test('after a reload, a pending Mirror Prompt leaves a newer Stop in the control log in force', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const dir = h.bridge
  h.writeFile(dir + '/control.offset', '0')
  h.writeFile(dir + '/inbox.offset', '0')
  h.writeFile(dir + '/control.jsonl', '{"cmd":"stop","at":201}\n')
  h.writeFile(dir + '/stop', 'on')
  await h.clock.advance(700)
  expect(JSON.parse(h.readFile(dir + '/control.cursor.sess-15.json') ?? '{}').offset).toBe(24)
  h.appendFile(dir + '/inbox.jsonl', '{"at":200,"text":"earlier"}\n')

  // Act
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  await h.clock.advance(800)

  // Assert
  expect(h.submitted).toEqual(['earlier'])
  expect(h.readFile(dir + '/stop')).toBe('on')
  expect(h.readFile(dir + '/lift.cursor.sess-15.json')).toBeUndefined()
  h.appendFile(dir + '/inbox.jsonl', '{"at":202,"text":"later"}\n')
  await h.clock.advance(200)
  expect(h.readFile(dir + '/stop')).toBe('off')
})

// Value: protects=issue 83, a typed Prompt resumes only a strictly earlier Stop
//   fails_when=a tie clears Stop or the later Prompt cannot resume; no_claim=clock changes on this Mac
test('a Mirror Prompt leaves a simultaneous Stop on and lifts an earlier Stop', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.writeFile(`${h.bridge}/stop-at`, '200')
  h.writeFile(`${h.bridge}/stop`, 'on')

  // Act
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"at":200,"text":"first"}\n')
  await h.clock.advance(100)
  const tied = h.readFile(`${h.bridge}/stop`)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"at":201,"text":"second"}\n')
  await h.clock.advance(100)

  // Assert
  expect(tied).toBe('on')
  expect(h.readFile(`${h.bridge}/stop`)).toBe('off')
  expect(h.submitted).toEqual(['first', 'second'])
})

// Value: protects=issue 83, the time a Claude Code Prompt reached the hook
//   fails_when=a Stop during submission gets lifted with the earlier Stop; no_claim=the Input box
test('a Stop pressed after a Claude Code Prompt stays on without a control line', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/stop-at`, '1')
  h.writeFile(`${h.bridge}/stop`, 'on')
  h.submitBehavior.set(async () => {
    h.writeFile(`${h.bridge}/stop-at`, String(Date.now() + 1))
    h.writeFile(`${h.bridge}/stop`, 'on')
    return undefined
  })

  // Act
  await $.prompt.submit({ text: 'continue' } as never)

  // Assert
  expect(h.readFile(`${h.bridge}/stop`)).toBe('on')
})

// Value: protects=issue 71: a press on the Prompt card that reached the inbox while Stop is set (a line marked
//   "card": true, queued before the Stop or pressed in the moment the card still showed) neither reaches the session nor
//   lifts Stop, and the cursor moves past it; the press is listed in bridge/inbox-failed.json with the place of its
//   line, so the HUD says that it went nowhere (issue 126); once Stop is off, a card's line is delivered as before;
//   fails_when=pollInbox submits every line while stopped (prompt.submit lifts Stop), or drops card lines whether or not
//   Stop is set, or leaves the cursor on the dropped line, or drops the press without a word (the HUD took the ack of
//   the next line for it and said that it had arrived: CodeRabbit on pull request 138);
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
  const listedWhileStopped = JSON.parse(h.readFile(`${h.bridge}/inbox-failed.json`) ?? '{}') as { failed?: Array<Record<string, unknown>> }
  h.writeFile(`${h.bridge}/stop`, 'off')
  h.appendFile(
    `${h.bridge}/inbox.jsonl`,
    '{"card":true,"text":"[HUD] フィードバック「読んでいます」（確認「🙋 解説 2 を読んでください」は開いたままです）"}\n',
  )
  await h.clock.advance(100)

  // Assert
  expect(submittedWhileStopped).toEqual([])
  expect(stopWhileStopped).toBe('on')
  expect(ackWhileStopped).toBe(undefined)
  expect((listedWhileStopped.failed ?? []).map(({ text, card, startOffset, offset }) => ({ text, card, startOffset, offset }))).toEqual([
    { text: '[HUD] ❓ このファイルを消しますか → 「続ける」を押しました', card: true, startOffset: 0, offset: new TextEncoder().encode(pressed).length },
  ])
  expect(h.submitted).toEqual([
    '[HUD] フィードバック「読んでいます」（確認「🙋 解説 2 を読んでください」は開いたままです）',
  ])
  // The press that was delivered is not listed
  expect((JSON.parse(h.readFile(`${h.bridge}/inbox-failed.json`) ?? '{}') as { failed?: unknown[] }).failed?.length).toBe(1)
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
  h.readBlocker.set(async (path) => {
    if (path === `${h.bridge}/stop` && ++stopReads === 2) h.writeFile(`${h.bridge}/stop`, 'on')
  })
  h.appendFile(`${h.bridge}/inbox.jsonl`, pressed)
  await h.clock.advance(100)
  h.readBlocker.set(undefined)
  const submittedAfterTheLooks = [...h.submitted]
  const stopAfterTheLooks = h.readFile(`${h.bridge}/stop`)
  const listedAfterTheLooks = (JSON.parse(h.readFile(`${h.bridge}/inbox-failed.json`) ?? '{}') as { failed?: Array<{ offset?: number }> }).failed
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
  // The press that was dropped at the second look is listed for the HUD, with the place of its line
  expect(listedAfterTheLooks?.map((entry) => entry.offset)).toEqual([new TextEncoder().encode(pressed).length])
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

// Value: protects=an idle 100 ms fast-timer tick performs exactly three fs.stat calls (control.jsonl, side-questions.jsonl and inbox.jsonl) with zero exists/read calls;
//   fails_when=readNewLines calls fs.exists before stat or reads unchanged files;
//   no_claim=OS-level syscall count outside $.fs
test('an idle 100 ms fast-timer tick makes exactly three fs.stat calls', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/control.jsonl`, '')
  h.writeFile(`${h.bridge}/side-questions.jsonl`, '')
  h.writeFile(`${h.bridge}/inbox.jsonl`, '')
  await h.clock.advance(600)
  h.fsCalls.length = 0

  // Act: advance 100 ms (not a multiple of 200 or 600 so only the 100 ms timer fires)
  await h.clock.advance(100)

  // Assert
  expect(h.fsCalls).toEqual([
    { op: 'stat', path: `${h.bridge}/control.jsonl` },
    { op: 'stat', path: `${h.bridge}/side-questions.jsonl` },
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
  h.statBlocker.set(async (path) => {
    if (!stalledOnce && path === `${h.bridge}/control.jsonl`) {
      stalledOnce = true
      await new Promise<void>((resolve) => {
        releaseStat = resolve
      })
    }
  })

  // Act: first tick starts and stalls on empty control file; second tick 100 ms later must skip control polling.
  // Release stalled tick while control file is still empty, verify first tick did not abort anything,
  // then append Stop and verify the NEXT tick aborts turn-overlap (proving controlPolling cleared).
  h.fsCalls.length = 0
  await h.clock.advance(100)
  const controlCallsDuringStall = h.fsCalls.filter(
    (c) => c.op === 'stat' && c.path === `${h.bridge}/control.jsonl`,
  ).length
  await h.clock.advance(100)
  const controlCallsAfterSkippedTick = h.fsCalls.filter(
    (c) => c.op === 'stat' && c.path === `${h.bridge}/control.jsonl`,
  ).length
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
  expect(h.appended).toEqual([
    'The user sent this message from the HUD while you were working:\n再試行テスト',
  ])
  expect(ackAfterFail1).toBeUndefined()
  expect(ackAfterFail2).toBeUndefined()
  const ackAfterSuccess = JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}') as {
    kind?: string
    offset?: number
  }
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
    .map((l) => JSON.parse(l) as { role: string; text: string })
  expect(feedRows.some((r) => r.role === 'hud' && r.text === '✉️ メッセージを渡せませんでした')).toBe(true)
})

// Value: protects=issue 126: a delivery that is given up is said to the HUD: bridge/inbox-failed.json lists it with
//   the text of the message and where its line stands in the inbox, so the HUD can tell which input it was, put
//   its text back into the Input box and say that it did not arrive; the record is on file before the feed gets
//   its row; the message behind it, which the same poll hands over, and a second failure do not take it away;
//   fails_when=the only trace is a feed row, which the HUD took for "the session took it" (the user waited for
//   an answer to a message that never arrived), the record carries no text to put back or no place to know the
//   line by, it comes after the feed's row, it is written into bridge/ack, where the next message's ack replaces
//   it before the HUD's next look, or the second failure writes over the first (the outside review of the fix);
//   seam=the Bridge's own inbox poll; session.append refuses two of three messages in the test's bottom hook;
//   no_claim=what the HUD does with the record (hud-tests: U368, U369, W177, W178)
test('messages that are given up after five tries are listed in bridge/inbox-failed.json with their text and place, and the message between them is handed over', async ($, on) => {
  // Arrange: a turn runs, and the engine refuses the first and the third message every time
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-fail5')
  await h.clock.advance(600)
  h.appendBehavior.set(async (text) => (text.includes('届かない') ? 'permanent-failure' : undefined))
  // What is on file at the moment the feed gets the row of the first failure
  let recordAtFeedRow: string | undefined = 'the feed never got its row'
  h.writeBlocker.set(async (path, text) => {
    if (path === `${h.bridge}/feed.jsonl` && text.includes('メッセージを渡せませんでした') && recordAtFeedRow === 'the feed never got its row') {
      recordAtFeedRow = h.readFile(`${h.bridge}/inbox-failed.json`)
    }
  })
  // 39, 33 and 33 bytes: each letter of the texts is three bytes
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"届かないメッセージ"}\n{"text":"次のメッセージ"}\n{"text":"これも届かない"}\n')

  // Act: four tries, then the fifth, which also hands the second message over and tries the third once
  for (let i = 0; i < 4; i += 1) await h.clock.advance(100)
  const failedBeforeFifth = h.readFile(`${h.bridge}/inbox-failed.json`)
  await h.clock.advance(100)
  const ackAfterSecond = h.readFile(`${h.bridge}/ack`)
  // Act: the third message's other four tries
  for (let i = 0; i < 5; i += 1) await h.clock.advance(100)

  // Assert
  type Listed = { at?: unknown; text?: unknown; card?: unknown; startOffset?: unknown; offset?: unknown }
  const listed = (text: string | undefined) => ((JSON.parse(text ?? '{}') as { failed?: Listed[] }).failed ?? [])
  const places = (failed: Listed[]) => failed.map(({ text, card, startOffset, offset }) => ({ text, card, startOffset, offset }))
  expect(failedBeforeFifth).toBeUndefined()
  expect(places(listed(recordAtFeedRow))).toEqual([{ text: '届かないメッセージ', card: false, startOffset: 0, offset: 39 }])
  const failed = listed(h.readFile(`${h.bridge}/inbox-failed.json`))
  expect(places(failed)).toEqual([
    { text: '届かないメッセージ', card: false, startOffset: 0, offset: 39 },
    { text: 'これも届かない', card: false, startOffset: 72, offset: 105 },
  ])
  expect(failed.map((entry) => typeof entry.at)).toEqual(['number', 'number'])
  // The message between them arrived, and its ack says how far the Bridge had read
  expect(h.appended.some((text) => text.includes('次のメッセージ'))).toBe(true)
  expect(JSON.parse(ackAfterSecond ?? '{}')).toMatchObject({ kind: 'inbox', startOffset: 39, offset: 72 })
})

// Value: protects=issue 126: what the HUD reads of a delivery is written also when its first write fails: the
//   list of the messages that were given up is written again before the next message's ack (issue 140), the
//   ack of a message the session took is written at the next look at the inbox; and the list of an earlier
//   walkthrough is gone once the session takes a new one;
//   fails_when=a write that failed is passed over (the cursor is past the line by then: the HUD said after 20 s
//   that a message the session had taken had not arrived, or never said that one was given up), or the texts of
//   an earlier walkthrough's failed messages stay on file and are read by the next HUD (CodeRabbit on pull
//   request 138);
//   seam=the Bridge's inbox poll; fs.write refuses the first write of each of the two files in the test's
//   bottom hook; session.append refuses the first message;
//   no_claim=a folder that stays unwritable (the HUD then says after 20 s that the message has not arrived)
test('a failed write of bridge/inbox-failed.json or bridge/ack is made again at the next look, and a new walkthrough starts without the old list', async ($, on) => {
  // Arrange: an earlier walkthrough left its list; this session takes the walkthrough
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/inbox-failed.json`, '{"failed":[{"at":1,"startOffset":0,"offset":9,"text":"前の説明の文","card":false}]}')
  await h.setRunningTurn($, 'turn-unwritten')
  await h.clock.advance(600)
  const listAfterTaking = h.readFile(`${h.bridge}/inbox-failed.json`)
  // Arrange: the first write of each file fails, and the engine refuses the first message
  const refused = { list: 1, ack: 1 }
  h.writeBlocker.set(async (path) => {
    if (path === `${h.bridge}/inbox-failed.json` && refused.list > 0) {
      refused.list -= 1
      throw new Error('EIO: the list')
    }
    if (path === `${h.bridge}/ack` && refused.ack > 0) {
      refused.ack -= 1
      throw new Error('EIO: the ack')
    }
  })
  h.appendBehavior.set(async (text) => (text.includes('届かない') ? 'permanent-failure' : undefined))
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"届かないメッセージ"}\n{"text":"次のメッセージ"}\n')

  // Act: the five tries, in the last of which the second message is handed over
  for (let i = 0; i < 5; i += 1) await h.clock.advance(100)
  const afterFirstWrites = { list: h.readFile(`${h.bridge}/inbox-failed.json`), ack: h.readFile(`${h.bridge}/ack`) }
  // Act: the next look at the inbox
  await h.clock.advance(100)

  // Assert
  expect(listAfterTaking).toBeUndefined()
  // The list was written again in the fifth look, before the next message's ack was tried; that ack failed
  expect({ list: afterFirstWrites.list !== undefined, ack: afterFirstWrites.ack }).toEqual({ list: true, ack: undefined })
  const list = JSON.parse(h.readFile(`${h.bridge}/inbox-failed.json`) ?? '{}') as { failed?: Array<Record<string, unknown>> }
  expect((list.failed ?? []).map(({ text, offset }) => ({ text, offset }))).toEqual([{ text: '届かないメッセージ', offset: 39 }])
  expect(JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}')).toMatchObject({ kind: 'inbox', startOffset: 39, offset: 72 })
})

/** The count of a text's bytes in UTF-8: the places in the inbox are byte offsets. */
const byteLength = (text: string): number => new TextEncoder().encode(text).length

// Value: protects=issue 105: a message the user sends before the Bridge's first look arrives: the Bridge starts
//   where dw start says the inbox ended when the walkthrough began, and what lies before that is not handed over;
//   fails_when=the Bridge takes the inbox at its end at its first look (the message was skipped, and the bar
//   said 20 s later that it had not arrived), or it starts at the inbox's beginning and replays an earlier
//   walkthrough's messages;
//   seam=bridge/inbox.offset and bridge/owner written as dw start writes them, the line appended as the HUD does;
//   no_claim=that dw start writes the offset before the owner (packages/dw), and a real session
//   (scripts/delivery-live-check --before-first-tick)
test("a message written after dw start and before the Bridge's first look is handed over, and an earlier walkthrough's is not", async ($, on) => {
  // Arrange: an earlier walkthrough's line, the offset dw start wrote behind it, and a line the HUD appended
  // before the Bridge's first 600 ms tick
  const h = await setupBridgeHarness($, on)
  const earlier = '{"text":"前の説明で送った文"}\n'
  const first = '{"text":"最初の一秒に送った文"}\n'
  h.writeFile(`${h.bridge}/inbox.jsonl`, earlier)
  h.writeFile(`${h.bridge}/inbox.offset`, `${byteLength(earlier)}\n`)
  h.appendFile(`${h.bridge}/inbox.jsonl`, first)

  // Act: the Bridge's first tick, then its look at the inbox
  await h.clock.advance(600)
  await h.clock.advance(100)

  // Assert
  expect(h.submitted).toEqual(['最初の一秒に送った文'])
  expect(JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}')).toMatchObject({
    kind: 'inbox',
    startOffset: byteLength(earlier),
    offset: byteLength(earlier + first),
  })
})

// Value: protects=issue 105: a Bridge that is loaded again in a walkthrough that goes on (plugins reloaded) goes
//   on from the place it kept on file: a message written while it was away arrives, and none arrives twice;
//   fails_when=the Bridge's place lives in memory only (after a reload it took the inbox at its end, and the
//   message written meanwhile was skipped), or the place on file lags and a message is handed over again;
//   seam=session.start a second time, which resets the Bridge's state as a reload does;
//   no_claim=a Bridge that is unloaded between a hand-over and the write of its place (one await)
test('a Bridge that is loaded again goes on from the place it kept on file: nothing is skipped and nothing arrives twice', async ($, on) => {
  // Arrange: the Bridge owns the walkthrough and has handed one message over
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"一通目"}\n')
  await h.clock.advance(100)
  const placeOnFile = JSON.parse(h.readFile(`${h.bridge}/inbox.cursor.sess-15.json`) ?? '{}') as { offset?: number }

  // Act: the Bridge is loaded again, and a message is written before its first tick
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"留守中の文"}\n')
  await h.clock.advance(600)
  await h.clock.advance(100)

  // Assert
  expect(placeOnFile.offset).toBe(byteLength('{"text":"一通目"}\n'))
  expect(h.submitted).toEqual(['一通目', '留守中の文'])
})

// Value: protects=issue 105: a Bridge that is loaded again and cannot read its own cursor file at its first look
//   waits and reads it at the next one: the message it had handed over is not handed over a second time;
//   fails_when=a cursor file that cannot be read counts as no cursor, and the Bridge starts over at dw start's
//   offset (the user's earlier message reached the session twice);
//   seam=the first read of the cursor file throws EIO, the next one works;
//   no_claim=a cursor file that can never be read again (the Bridge then hands nothing over, and says so in
//   bridge/errors.txt at each look)
test('a Bridge that is loaded again and cannot read its place at once does not start over: it reads it at the next look', async ($, on) => {
  // Arrange: the Bridge owns the walkthrough, dw start's offset is 0, and one message was handed over
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/inbox.offset`, '0\n')
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"一通目"}\n')
  await h.clock.advance(100)
  let failingReads = 1
  h.readBlocker.set(async (path) => {
    if (path === `${h.bridge}/inbox.cursor.sess-15.json` && failingReads > 0) {
      failingReads -= 1
      throw new Error('EIO: the cursor')
    }
  })

  // Act: the Bridge is loaded again; its first look cannot read the cursor, its second can; then a new message
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  await h.clock.advance(600)
  const afterTheFailedRead = [...h.submitted]
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"二通目"}\n')
  await h.clock.advance(100)
  h.readBlocker.set(undefined)

  // Assert
  expect(failingReads).toBe(0)
  expect(afterTheFailedRead).toEqual(['一通目'])
  expect(h.submitted).toEqual(['一通目', '二通目'])
})

// Value: protects=issue 105: a session that takes a walkthrough again after another session had it starts where
//   dw resume says, not at the place it kept from its own earlier turn as owner: what the other session was
//   sent is not handed over, and a message written right after the resume is;
//   fails_when=the Bridge trusts its own cursor file across owner generations (it would replay the other
//   session's messages), or takes the inbox at its end (the message written before its tick is skipped);
//   seam=bridge/owner rewritten with a later time, as each dw start or dw resume does;
//   no_claim=the other session's own Bridge
test("a session that takes the walkthrough again starts where dw resume says, not at its own earlier place", async ($, on) => {
  // Arrange: this session owned the walkthrough and was sent one message
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"自分の一通目"}\n')
  await h.clock.advance(100)
  // Arrange: another session takes it and is sent a message
  h.writeFile(`${h.bridge}/owner`, 'other-session\n', Date.now() + 1000)
  await h.clock.advance(600)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"ほかのセッションが受けた文"}\n')

  // Act: dw resume gives the walkthrough back (the inbox's end, then the owner), and the HUD appends a line
  // before this Bridge's next tick
  h.writeFile(`${h.bridge}/inbox.offset`, `${byteLength(h.readFile(`${h.bridge}/inbox.jsonl`) ?? '')}\n`)
  h.writeFile(`${h.bridge}/owner`, 'sess-15\n', Date.now() + 2000)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"戻ってからの文"}\n')
  await h.clock.advance(600)
  await h.clock.advance(100)

  // Assert
  expect(h.submitted).toEqual(['自分の一通目', '戻ってからの文'])
})

// Value: protects=issue 105: an offset on file that cannot be this inbox's (no number, or beyond the inbox's
//   end) is not used: the Bridge takes the inbox at its end, as it did before;
//   fails_when=a broken bridge/inbox.offset makes the Bridge read from a place that is not a line's start, or
//   replay the inbox from its beginning;
//   no_claim=how such a file comes to be (dw start writes a number or removes the file: packages/dw)
test("an offset on file that cannot be this inbox's is not used: the Bridge takes the inbox at its end", async ($, on) => {
  // Arrange: an offset that is no number, and a line before the first tick
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/inbox.offset`, 'not-a-number\n')
  h.writeFile(`${h.bridge}/inbox.jsonl`, '{"text":"数字でない offset の前の文"}\n')
  await h.clock.advance(600)
  await h.clock.advance(100)
  const afterNoNumber = [...h.submitted]

  // Act: a new owner generation with an offset beyond the inbox's end, a line before the tick and one after
  h.writeFile(`${h.bridge}/inbox.offset`, '99999\n')
  h.writeFile(`${h.bridge}/owner`, 'sess-15\n', Date.now() + 1000)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"大きすぎる offset の前の文"}\n')
  await h.clock.advance(600)
  await h.clock.advance(100)
  const afterTooLarge = [...h.submitted]
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"そのあとの文"}\n')
  await h.clock.advance(100)

  // Assert
  expect(afterNoNumber).toEqual([])
  expect(afterTooLarge).toEqual([])
  expect(h.submitted).toEqual(['そのあとの文'])
})

// Value: protects=issue 140: bridge/ack never reaches the end of a message that was not handed over while
//   bridge/inbox-failed.json does not name that message: the HUD takes an ack for every line up to its offset;
//   fails_when=the list's write fails and the ack of the next message is written all the same (the HUD said
//   届きました of the message the Bridge had given up, until the list was written 100 ms later);
//   also when the write that is tried again right before the ack fails too (the ack then waits for a later look);
//   seam=every write of bridge/ack is looked at in the test's bottom hook, with the list as it is on file then;
//   no_claim=a list that can never be written (the ack then waits for good, and the bar says after 20 s that
//   the message has not arrived)
test('no ack reaches past a message that was given up while its failure is not on file', async ($, on) => {
  // Arrange: a turn runs, the engine refuses the first message every time, and the list's first two writes fail:
  // the one when the message is given up, and the one tried again right before the next message's ack
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-order')
  await h.clock.advance(600)
  h.appendBehavior.set(async (text) => (text.includes('届かない') ? 'permanent-failure' : undefined))
  let refusedListWrites = 2
  const acksPastAnUnlistedFailure: string[] = []
  h.writeBlocker.set(async (path, text) => {
    if (path === `${h.bridge}/inbox-failed.json` && refusedListWrites > 0) {
      refusedListWrites -= 1
      throw new Error('EIO: the list')
    }
    if (path !== `${h.bridge}/ack`) return
    const ack = JSON.parse(text) as { kind?: string; offset?: number }
    const listed = (JSON.parse(h.readFile(`${h.bridge}/inbox-failed.json`) ?? '{"failed":[]}') as { failed: Array<{ offset?: number }> }).failed
    // The first line ends at byte 39
    if (ack.kind === 'inbox' && (ack.offset ?? 0) >= 39 && !listed.some((entry) => entry.offset === 39)) acksPastAnUnlistedFailure.push(text)
  })
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"届かないメッセージ"}\n{"text":"次のメッセージ"}\n')

  // Act: the five tries, in the last of which the second message is handed over; then one more look
  for (let i = 0; i < 5; i += 1) await h.clock.advance(100)
  const handedOverBeforeTheList = h.appended.some((text) => text.includes('次のメッセージ'))
  const listRefusalsLeft = refusedListWrites
  const ackWhileUnlisted = h.readFile(`${h.bridge}/ack`)
  await h.clock.advance(100)

  // Assert: the second message was handed over while both writes of the list had failed, and no ack was on file
  expect([handedOverBeforeTheList, listRefusalsLeft, ackWhileUnlisted]).toEqual([true, 0, undefined])
  expect(acksPastAnUnlistedFailure).toEqual([])
  expect(h.appended.some((text) => text.includes('次のメッセージ'))).toBe(true)
  expect(JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}')).toMatchObject({ kind: 'inbox', offset: 72 })
  expect((JSON.parse(h.readFile(`${h.bridge}/inbox-failed.json`) ?? '{}') as { failed?: Array<{ offset?: number }> }).failed?.map((entry) => entry.offset)).toEqual([39])
})

// Value: protects=issue 140: a message's ack whose write failed is written at a later look, also when a Stop
//   was acked in between: each kind of ack waits in a place of its own;
//   fails_when=one place holds the waiting ack of both kinds, and the Stop's ack that is written empties it (the
//   message's ack was never written, and the bar said after 20 s that a delivered message had not arrived);
//   seam=bridge/ack refuses a message's ack until the test lets it through; every ack that is written is noted;
//   no_claim=which of the two acks the one file holds in the end (the HUD follows one input at a time)
test("a message's ack that could not be written is written later, also when a Stop was acked in between", async ($, on) => {
  // Arrange: a turn runs, and a message's ack cannot be written
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-slots')
  await h.clock.advance(600)
  let refusesAMessagesAck = true
  const written: Array<{ kind?: string; offset?: number }> = []
  h.writeBlocker.set(async (path, text) => {
    if (path !== `${h.bridge}/ack`) return
    const ack = JSON.parse(text) as { kind?: string; offset?: number }
    if (ack.kind === 'inbox' && refusesAMessagesAck) throw new Error('EIO: the ack')
    written.push({ kind: ack.kind, offset: ack.offset })
  })
  const message = '{"text":"届いた文"}\n'

  // Act: the message is handed over, a Stop is acked, then a message's ack can be written again
  h.appendFile(`${h.bridge}/inbox.jsonl`, message)
  await h.clock.advance(100)
  h.appendFile(`${h.bridge}/control.jsonl`, '{"cmd":"stop"}\n')
  await h.clock.advance(100)
  refusesAMessagesAck = false
  await h.clock.advance(100)

  // Assert
  expect(h.appended.some((text) => text.includes('届いた文'))).toBe(true)
  expect(written).toEqual([
    { kind: 'control', offset: 15 },
    { kind: 'inbox', offset: byteLength(message) },
  ])
})

// Value: protects=issue 105's review: the Bridge's place is written when it changes, and never at a look that
//   finds nothing new: the look runs ten times a second for the whole walkthrough;
//   fails_when=the cursor file is written at every look (ten writes a second), or it is not written when the
//   Bridge takes the inbox (a Bridge that is loaded before the first message would have no place on file);
//   no_claim=the count of stat calls of an idle look (the test "an idle 100 ms fast-timer tick makes exactly
//   two fs.stat calls" holds it)
test("the Bridge's place is written when it takes the inbox and when a line is dealt with, and at no idle look", async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const cursor = `${h.bridge}/inbox.cursor.sess-15.json`
  const cursorWrites = (): number => h.fsCalls.filter((call) => call.op === 'write' && call.path === cursor).length

  // Act: the Bridge takes the inbox, looks ten times at an unchanged inbox, then deals with one line
  await h.clock.advance(600)
  const afterTaking = { writes: cursorWrites(), offset: (JSON.parse(h.readFile(cursor) ?? '{}') as { offset?: number }).offset }
  for (let i = 0; i < 10; i += 1) await h.clock.advance(100)
  const afterIdleLooks = cursorWrites()
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"一通"}\n')
  await h.clock.advance(100)

  // Assert
  expect(afterTaking).toEqual({ writes: 1, offset: 0 })
  expect(afterIdleLooks).toBe(1)
  expect({ writes: cursorWrites(), offset: (JSON.parse(h.readFile(cursor) ?? '{}') as { offset?: number }).offset }).toEqual({
    writes: 2,
    offset: byteLength('{"text":"一通"}\n'),
  })
})

// Value: protects=issue 105's review: a session that lost the walkthrough while a delivery was pending writes its
//   place into its own file only, under the owner generation it had: the next owner's cursor and the offset dw
//   start wrote stay as they are;
//   fails_when=the cursor is one file for every session, or the Bridge writes bridge/inbox.offset (a late write
//   of the displaced session would make the next owner start at a wrong place, or hand its messages over again
//   after a reload);
//   seam=prompt.submit held open while bridge/owner changes, as in the test of a displaced owner's ack;
//   no_claim=the next owner's own Bridge
test("a session that lost the walkthrough writes its place into its own file only, under the generation it had", async ($, on) => {
  // Arrange: this session owns the walkthrough, and a delivery is pending
  const h = await setupBridgeHarness($, on, { sessionId: 'sess-old' })
  await h.clock.advance(600)
  const generationBefore = (JSON.parse(h.readFile(`${h.bridge}/inbox.cursor.sess-old.json`) ?? '{}') as { owner?: string }).owner
  let releaseSubmit: (() => void) | undefined
  h.submitBehavior.set(async () => {
    await new Promise<void>((resolve) => {
      releaseSubmit = resolve
    })
    return false
  })
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"交代の直前の文"}\n')
  await h.clock.advance(100)

  // Act: another session's dw start takes the walkthrough and its Bridge writes its place; then the pending
  // delivery of the old owner ends
  h.writeFile(`${h.bridge}/inbox.offset`, '31\n')
  h.writeFile(`${h.bridge}/owner`, 'sess-new\n', Date.now() + 1000)
  h.writeFile(`${h.bridge}/inbox.cursor.sess-new.json`, '{"owner":"sess-new:1","offset":31}')
  releaseSubmit?.()
  await Promise.resolve()
  await h.clock.advance(100)

  // Assert
  const own = JSON.parse(h.readFile(`${h.bridge}/inbox.cursor.sess-old.json`) ?? '{}') as { owner?: string; offset?: number }
  expect(h.submitted).toEqual(['交代の直前の文'])
  expect(generationBefore?.startsWith('sess-old:')).toBe(true)
  expect(own).toEqual({ owner: generationBefore, offset: byteLength('{"text":"交代の直前の文"}\n') })
  expect(h.readFile(`${h.bridge}/inbox.cursor.sess-new.json`)).toBe('{"owner":"sess-new:1","offset":31}')
  expect(h.readFile(`${h.bridge}/inbox.offset`)).toBe('31\n')
})

// Value: protects=issue 126: a message from the Mirror that begins with "/" (a file's path, pasted first) reaches an
//   idle session as a message. The engine refuses to submit such a text as the user's prompt (it would run a
//   command), so the Bridge sends it under the mark a card's press carries;
//   fails_when=the message is tried five times and dropped (the user's screenshot path with "Issue登録" on
//   2026-12-17), or a message that begins with another letter is changed;
//   seam=the Bridge's own inbox poll with no turn running; the test's bottom hook refuses a text that begins with
//   "/" as the engine does;
//   no_claim=the engine's own check (read from its error in bridge/errors.txt), and a message sent while a turn
//   runs, which always went out behind a line of the Bridge's own
test('a message that begins with / reaches an idle session as a message, and other messages go out as written', async ($, on) => {
  // Arrange: no turn runs; the engine refuses a prompt that begins with "/"
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.submitBehavior.set(async (text) => {
    if (text.startsWith('/')) throw new Error('a text beginning with / would run a command as the user')
    return undefined
  })
  h.appendFile(
    `${h.bridge}/inbox.jsonl`,
    '{"text":"/Users/me/Desktop/a.png Issue登録"}\n{"text":"並べ替えのやり方を教えてください"}\n',
  )

  // Act
  for (let i = 0; i < 6; i += 1) await h.clock.advance(100)

  // Assert
  expect(h.submitted).toEqual(['[HUD] /Users/me/Desktop/a.png Issue登録', '並べ替えのやり方を教えてください'])
  expect(h.readFile(`${h.bridge}/errors.txt`)).toBeUndefined()
  expect(JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}')).toMatchObject({ kind: 'inbox' })
})

// Value: protects=state.json written by the Bridge advertises tools: true so the HUD enables bridge/tool-running reads,
//   and rules: true so dw start says the plugin hands the rules over (issue 101);
//   fails_when=tools: true is missing from bridge/state.json, or rules: true is (dw start would then tell every
//   session to reload its plugins and to read the rules by hand);
//   no_claim=HUD parsing of state.json (covered in Swift unit/acting checks), and what dw start prints for each
//   answer (packages/dw)
test('state.json written by this Bridge advertises tools: true and rules: true', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)

  // Act
  await h.clock.advance(600)

  // Assert
  const state = JSON.parse(h.readFile(`${h.bridge}/state.json`) ?? '{}') as {
    tools?: boolean
    rules?: boolean
    sessionId?: string
  }
  expect(state.tools).toBe(true)
  expect(state.rules).toBe(true)
  expect(state.sessionId).toBe('sess-15')
})

// Value: protects=waitingIdle reflects a completed turn; fails_when=the Bridge never marks it or marks a running turn; no_claim=HUD timing
test('the last completed turn gives the Status bar its idle time', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  const idle = h.bridge + '/idle-since'
  // The turn runs while the first look is taken: a Bridge that marked a running turn would be seen here
  await h.setRunningTurn($, 'turn-1')
  const before = h.readFile(idle)
  // Act
  const start = Date.now()
  await h.completeRunningTurn($, 'turn-1')
  // Assert
  expect(before).toBeUndefined()
  expect(Number(h.readFile(idle))).toBeGreaterThanOrEqual(start)
})

// Value: protects=narration arriving while a queued Prompt finishes clearing Stop;
//   fails_when=idle-since uses the later disk write time; no_claim=HUD refresh latency
test('a delayed Stop update for the next Prompt cannot hide narration after turn completion', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)
  h.writeFile(h.bridge + '/control.offset', '0')
  h.appendFile(h.bridge + '/control.jsonl', '{"cmd":"stop"}\n')
  h.writeFile(h.bridge + '/stop', 'on')
  await $.prompt.submit({ text: 'queued' } as never)
  let writingAt = 0
  h.writeBlocker.set(async (path, text) => {
    if (path !== h.bridge + '/stop' || text !== 'off') return
    writingAt = Date.now()
    h.writeFile(h.home + '/status.txt', '注文を確認しました', writingAt)
    // Let the clock pass the time on the newer status before completing the write.
    const wait = (globalThis as unknown as GlobalTimers).setTimeout
    if (wait) await new Promise<void>((resolve) => wait(resolve, 10))
  })

  // Act
  await h.completeRunningTurn($, 'turn-1')

  // Assert
  expect(writingAt).toBeGreaterThan(0)
  expect(Number(h.readFile(h.bridge + '/idle-since'))).toBeLessThanOrEqual(writingAt)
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
    await new Promise<void>((resolve) => {
      resolvers.push(resolve)
      notifyReady?.()
    })
    return { result: 'ok' }
  })
  const waitForResolver = (count: number, dispatch: Promise<unknown>) =>
    withTimerDeadline(
      Promise.race([
        new Promise<void>((resolve) => {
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
          (err) => {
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
    await new Promise<void>((resolve) => {
      resolvers.push(resolve)
      notifyReady?.()
    })
    return { result: 'ok' }
  })
  const waitForResolver = (count: number, dispatch: Promise<unknown>) =>
    withTimerDeadline(
      Promise.race([
        new Promise<void>((resolve) => {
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
          (err) => {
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
  const observations: (string | undefined)[] = []
  h.toolCheckBehavior.set(async () => {
    observations.push(h.readFile(`${h.bridge}/tool-running`))
  })
  h.toolRunBehavior.set(async () => {
    observations.push(h.readFile(`${h.bridge}/tool-running`))
    return { result: 'ok' }
  })

  // Act
  await $.tool.call({ tool: 'Bash', command: 'echo perm' } as never)

  // Assert
  expect(observations.length).toBe(2)
  expect(observations[0]).toBeUndefined()
  expect(JSON.parse(observations[1] ?? '{}')).toMatchObject({ count: 1 })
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
  h.readBlocker.set(async (path) => {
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
  h.writeBlocker.set(async (path) => {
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
  expect(h.appended).toEqual([
    'The user sent this message from the HUD while you were working:\n復旧直後のメッセージ',
  ])
  const ack = JSON.parse(h.readFile(`${h.bridge}/ack`) ?? '{}') as {
    kind?: string
    startOffset?: number
    offset?: number
  }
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
    await new Promise<void>((resolve) => {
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
  h.readBlocker.set(async (path) => {
    if (path === `${h.bridge}/inbox.jsonl`) {
      await new Promise<void>((resolve) => {
        releaseInboxRead = resolve
      })
    }
  })
  h.writeBlocker.set(async (path) => {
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
  h.statBlocker.set(async (path) => {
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
    await new Promise<void>((resolve) => {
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
  const toolReady = new Promise<void>((resolve) => {
    readyResolve = resolve
  })
  h.toolRunBehavior.set(async () => {
    await new Promise<void>((resolve) => {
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
  h.statBlocker.set(async (path) => {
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
  h.appendBehavior.set(async (text) => {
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
  h.statBlocker.set(async (path) => {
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
  expect(h.appended).toEqual([
    'The user sent this message from the HUD while you were working:\n落ちないメッセージ',
  ])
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
//   fails_when=bare scripts/hud-unit or scripts/handout-check falls through to 'other', or dw is misclassified as 'skill';
//   no_claim=shell parsing of multi-command pipelines beyond regex matching
test('classifyTool recognizes all desktop-walkthrough check scripts and hud-tests without misclassifying dw or other repos', () => {
  // Arrange
  const skillCommands = [
    'scripts/hud-unit',
    './scripts/hud-acting-check --no-screen',
    'scripts/hud-preview-check --no-screen',
    'scripts/handout-check',
    'scripts/hud-golden diff',
    'scripts/typecheck-hooks',
    '/Users/someone/repository/desktop-walkthrough/scripts/handout-check',
    '~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.21.1/scripts/handout-check',
    '~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.21.1/scripts/hud-golden diff',
    '/Users/someone/repository/desktop-walkthrough/scripts/typecheck-hooks',
    'swiftc desktop-walkthrough/hud-tests/unit/main.swift',
  ]
  const otherCommands = [
    '~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.21.1/scripts/dw say "こんにちは"',
    '/Users/someone/repository/desktop-walkthrough/scripts/dw',
    'scripts/deploy --prod',
    './scripts/dw front Safari',
  ]

  // Act
  const skillClasses = skillCommands.map((command) => classifyTool('Bash', { command }))
  const otherClasses = otherCommands.map((command) => classifyTool('Bash', { command }))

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
  const pending = $.tool.call({ tool: 'Bash', command: 'dw ad click @e1' } as never)
  await h.clock.advance(100)
  const toolAtDuringWait = h.readFile(`${h.bridge}/tool-at`)
  const toolClassDuringWait = h.readFile(`${h.bridge}/tool-class`)
  const writesDuringWait = h.fsCalls.filter(
    (c) => c.op === 'write' && c.path === `${h.bridge}/tool-at`,
  ).length
  // End typing and let the 500 ms wait tick finish
  h.files.delete(`${h.home}/typing`)
  await h.clock.advance(500)
  await pending
  const toolClassAfterWait = h.readFile(`${h.bridge}/tool-class`)
  const writesAfterWait = h.fsCalls.filter((c) => c.op === 'write' && c.path === `${h.bridge}/tool-at`).length

  // Assert
  expect(toolAtDuringWait).not.toBeUndefined()
  expect(toolClassDuringWait).toBeUndefined()
  expect(toolClassAfterWait).toBe('other')
  expect(writesDuringWait).toBe(1)
  expect(writesAfterWait).toBe(1)
})

/** Commands that a Side question holds back: each runs until the test ends it, and says how many marks there were as it began. */
function heldCommands(h: Awaited<ReturnType<typeof setupBridgeHarness>>, $: HarnessEngine) {
  const marks = () => [...h.files.keys()].filter((path) => path.startsWith(`${h.bridge}/held-for-question.`))
  const began: Record<string, number> = {}
  const end: Record<string, () => void> = {}
  h.toolRunBehavior.set(async (e) => {
    const key = String(e['command']).split(' ').at(-1)!
    began[key] = marks().length
    await new Promise<void>((resolve) => (end[key] = resolve))
    return { result: 'ok' }
  })
  /** The user writes in a field of the HUD while these commands wait, and closes it. */
  const holds = async (keys: string[], field = 'side-typing') => {
    h.writeFile(`${h.home}/${field}`, '1')
    const calls = keys.map((key) => $.tool.call({ tool: 'Bash', command: `dw ad press ${key}` } as never) as Promise<unknown>)
    await h.clock.advance(100)
    h.files.delete(`${h.home}/${field}`)
    await h.clock.advance(500)
    return calls
  }
  return { marks, began, end, holds }
}

// Value: protects=a key without a target does not go to the window that the user went to with their question; fails_when=dw is not told
//   that its command was held back for one, or the mark stays for the commands after it; or a message typed in the Input box,
//   which ends such a command by itself, leaves one; seam=side-typing as the HUD writes it; no_claim=what dw makes of it
//   (packages/dw/src/session/inputLock.spec.ts)
test('dw is told that its command was held back for a Side question, as long as that command runs', async ($, on) => {
  const h = await setupBridgeHarness($, on)
  const { marks, began, end, holds } = heldCommands(h, $)
  const [question] = await holds(['a'])
  end['a']?.()
  await question
  const after = marks()
  const [message] = await holds(['b'], 'typing')
  end['b']?.()
  await message
  expect(began).toEqual({ a: 1, b: 0 })
  expect(after).toEqual([])
})

// Value: protects=the same for commands side by side, over a session that begins anew, and when the disk is full; fails_when=what ends
//   beside a held command takes its mark away before dw has read it, or a command without a mark runs all the same
//   seam=the engine's files
test('the mark of a held command stays until that command ends, and without one it does not run', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const { marks, began, end, holds } = heldCommands(h, $)
  // Act: one ends while the other runs, a session begins, and a third one is held after that
  const [first, second] = await holds(['a', 'b'])
  end['a']?.()
  await first
  const besideSecond = marks().length
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  const [third] = await holds(['c'])
  end['b']?.()
  await second
  const besideThird = marks().length
  end['c']?.()
  await third
  const afterAll = marks().length
  h.writeBlocker.set(async (path) => {
    if (path.includes('held-for-question')) throw new Error('no space')
  })
  const [refused] = await holds(['d'])
  // Assert
  expect(Object.keys(began)).toEqual(['a', 'b', 'c'])
  expect([besideSecond, besideThird, afterAll]).toEqual([1, 1, 0])
  expect(JSON.stringify(await refused)).toContain('the user asked a question meanwhile')
})

// Value: protects=a held command that waits minutes for the user's permission is still known as held: `dw` passes over a mark older
//   than 150 s (packages/dw/src/session/inputLock.ts); fails_when=the mark is written once, or a write that is under way as the
//   command ends brings its mark back for the commands after it, also when the next write has ended before; seam=the engine's clock and files
test('the mark of a held command is written anew every 5 s while it runs, and never after it', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const { marks, end, holds } = heldCommands(h, $)
  const [held] = await holds(['a'])
  const [mark] = marks()
  const writesOfMark = () => h.fsCalls.filter((call) => call.op === 'write' && call.path === mark).length
  // Act: time passes, then one write takes longer than the next one's turn, and the command ends meanwhile
  await h.clock.advance(10_000)
  const writesWhileItRuns = writesOfMark()
  let finishWrite: (() => void) | undefined
  h.writeBlocker.set(async (path) => {
    if (path === mark && finishWrite === undefined) await new Promise<void>((resolve) => (finishWrite = resolve))
  })
  await h.clock.advance(10_000)
  end['a']?.()
  await h.clock.advance(100)
  finishWrite?.()
  await held
  await h.clock.advance(100)
  const marksAfterIt = marks()
  const writesAsItEnded = writesOfMark()
  await h.clock.advance(5_000)
  // Assert
  expect(writesWhileItRuns).toBe(3)
  expect(marksAfterIt).toEqual([])
  expect(writesOfMark()).toBe(writesAsItEnded)
})

// Value: protects=issue 96: only a command that acts on another app waits while the person types a message: a line
//   on the bar, a page, a Note, a card and a file written into the record folder go through at once, also when
//   their quoted text names an acting command; a program called by its path, a command whose program cannot be
//   read off its words but whose text names an acting command, and the commands that close the HUD or start it
//   anew (the text being typed would go with its Input box) wait;
//   fails_when=the wait matches every command with dw or desktop-walkthrough in its text again (the answer to a
//   question was held back while its reader typed the next message), words inside a quoted sentence count as a
//   command, or a command that sends keys stops waiting;
//   no_claim=dw's own typing check inside the acting commands (packages/dw)
test('only the commands that act on another app are named as waiting while the person types', () => {
  // Arrange
  const acting = [
    // Issue 103. A quoted here-document cannot hide the click on the next line.
    "cat > /tmp/p.md <<'EOF'\nIt's a note\nEOF\nagent-desktop click @e1",
    // A substitution inside the Note leaves its --code on that Note.
    '"$DW" note "$(cat x.md)" --code a.ts:3',
    // command runs dw with the quoted name of the action.
    "command dw 'front' w-42",
    'agent-desktop click @e1',
    '$DW ad click @e1',
    'DW=~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.21.1/scripts/dw; $DW ad drag --from-xy 1,2 --to-xy 3,4 --headed',
    '~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.21.1/scripts/dw front w-42 PhpStorm',
    'dw press cmd+return --in w-42',
    '$DW click-xy 10,20 --in w-42',
    '$DW code src/a.php:12-14 --in w-42',
    '$DW note a.md --title t --code src/a.php:12 --in w-42',
    '$DW term run "pnpm test"',
    '$DW debug resume s',
    '$DW stage w-42',
    '$DW focus-chat',
    // Closing the HUD, or starting it anew, would take the Input box away with the text being typed
    '$DW end',
    '$DW clear',
    '$DW start --name "次の説明"',
    '$DW resume "前の説明"',
    // A program called by its path, bare or quoted
    '/opt/homebrew/bin/agent-desktop press Return',
    '"/opt/homebrew/bin/agent-desktop" click @e1',
    // What runs cannot be read off the words, and the text names an acting command: held, so no click slips through
    'AD="npx -y agent-desktop@1.4.1"; $AD mouse-click --xy 1,2',
    'bash -c "dw front w-42"',
    'echo "$(dw press cmd+return --in w-42)"',
    // The subshell ends before the click, but the command substitution continues.
    'echo "$( (pwd); dw ad click @e4 )"',
    // The manual's $DW behind a program that runs its words
    'command "$DW" front w-42',
    'time $DW ad click @e1',
    'env LANG=C "${DW}" note a.md --title t --code src/a.php:12',
    // A backslash before a newline joins two lines: the program is the word after it
    'cd /tmp && \\\n  agent-desktop click @e1',
    'cd /tmp && \\\n  "$DW" press Return --in w-42',
    // The program comes after a word the shell reads before a command, or after a redirection
    'for i in 1 2 3; do "$DW" press Down --in w-42; done',
    'if ! agent-desktop wait --text OK; then agent-desktop click @e1; fi',
    '{ agent-desktop click @e1; } 2>&1',
    '2>/dev/null agent-desktop click @e1',
    '2>&1 "$DW" ad click @e1 | tail -1',
    '> /tmp/out.txt agent-desktop press Return',
    // A backtick substitution, bare and inside double quotes
    'echo `agent-desktop click @e1`',
    'echo "done: `$DW front w-42`"',
  ]
  const showing = [
    // Issue 103. An example in a file runs no click.
    "cat > /tmp/p.md <<'EOF'\nagent-desktop click @e1 で押します\nEOF\n$DW explain /tmp/p.md",
    // A sentence that follows a test runner runs no agent-desktop.
    'pnpm test; $DW say "agent-desktop で確認します"',
    '$DW say "答えを右のページに出しました"',
    '~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.21.1/scripts/dw say "次へ進みます" 2>&1 | tail -1',
    '$DW step "答えの節"',
    '$DW explain /tmp/answer.md --title "質問の答え"',
    '$DW note /tmp/answer.md --title "質問の答え" --keep',
    '$DW wait-user --read --step "読んでください" --until-answered',
    '$DW ask "続けますか"',
    'cat >> "$HOME/.config/desktop-walkthrough/walkthroughs/x/README.md" <<EOF\nnote\nEOF',
    'tail -5 /private/tmp/claude-501/tasks/abc.output',
    'git status --short',
    // Words inside a quoted sentence are no command
    '$DW say "次は dw press Return を使います"',
    '$DW note /tmp/a.md --title "--code の使い方"',
    // Issue 300: dw note refuses an option with its value in one word
    '"$DW" note a.md --title t --code=src/a.php:12',
    // Issue 300: dw holds it back by itself, and hears a message that comes meanwhile
    '$DW diff show 2',
    '$DW explain /tmp/a.md --title "dw front と agent-desktop の違い"',
    'echo "agent-desktop click @e1"',
    'echo "$DW_HOME"',
    "printf '%s\\n' 'dw ad click @e1'",
    'command "$DW" say "答えを右のページに出しました"',
    '$DW say "答えを出しました" \\\n  && $DW step "答えの節"',
    'if $DW explain /tmp/a.md --title "答え" 2>&1; then $DW say "ページを出しました"; fi',
    'for f in a b; do $DW note /tmp/$f.md --title "$f" --keep; done',
    '$DW explain /tmp/a.md --title "答え" > /tmp/out.txt 2>&1 &',
    'echo "次は `date` に dw press を使います"',
  ]

  // Act
  const actingResults = acting.map((command) => waitsWhileTyping(command))
  const showingResults = showing.map((command) => waitsWhileTyping(command))

  // Assert
  expect(actingResults).toEqual(acting.map(() => true))
  expect(showingResults).toEqual(showing.map(() => false))
})

// Value: protects=issue 103: the reader takes a command line as the shell takes it where it once did not: the body
//   of a here-document is no command line (with a plain delimiter only its substitutions run), a substitution
//   does not end the command it stands in, a wrapper's program is the word the wrapper runs, and the text of a
//   line is looked at only when what it runs cannot be read off its words;
//   fails_when=an apostrophe in a here-document's body hides the click behind it, a file written through a
//   here-document or a sentence elsewhere on the line makes a page wait (the five rows of the issue's table,
//   and the four points its comment of 2026-12-17 left open), a Note's --code behind a substitution is not
//   seen, `env printf '%s\n' dw front` is taken for dw, or one of the commands that did wait stops waiting
//   (a shell that reads the body or a script, a `<<` that opens no here-document, a shell right behind a
//   wrapper's option);
//   no_claim=dw's own typing check inside the acting commands (packages/dw); a script file that is made
//   and then run by its path, an alias and a function (a program made at run time is not followed)
test('a here-document, a substitution, a wrapper and a sentence elsewhere on the line are read as the shell takes them', () => {
  // Arrange
  const acting = [
    // Quoting the delimiter with $'…' cannot hide the click that follows.
    "cat <<$'EOF'\ntext\nEOF\nagent-desktop click @e1",
    // A step named --title cannot consume the real --code flag.
    '$DW note a.md --step "--title" --code a.ts:3 --in w-42',
    // A plain delimiter: an apostrophe in the body opens no quote
    "cat > /tmp/p.md <<EOF\nIt's a note\nEOF\nagent-desktop click @e1",
    "cat > /tmp/p.md <<-EOF\n\tIt's a note\n\tEOF\nagent-desktop click @e1",
    // What the shell runs inside such a body are its substitutions
    'cat <<EOF\n$(agent-desktop click @e1)\nEOF',
    'cat <<EOF\nwindow: `$DW front w-42`\nEOF',
    // A shell that reads the body, or the file made from it, runs it
    'bash <<EOF\n$DW front w-42\nEOF',
    "sh <<'EOF'\nagent-desktop click @e1\nEOF",
    'cat > run.sh <<EOF\n$DW front w-42\nEOF\nbash run.sh',
    // `<<` that opens no here-document: the lines behind it are commands
    'echo $((1 << 2))\nagent-desktop click @e1',
    // $'…': a backslash keeps the quote inside the string, so the command behind it is read
    "printf $'It\\'s\\n'; agent-desktop click @e1",
    // The words behind a substitution stay with the command
    '$DW note `cat x.md` --code a.ts:3',
    '"$DW" note --title "$(head -1 x.md)" x.md --code a.ts:3',
    // A program whose path begins with a substitution or a variable is read by its last part
    '"$(git rev-parse --show-toplevel)/scripts/dw" front w-42',
    '"$HOME/.claude/skills/desktop-walkthrough/scripts/dw" press Return --in w-42',
    // A process substitution's command runs
    'diff <(agent-desktop snapshot) /tmp/before.txt',
    // Wrappers: the program is the word the wrapper runs
    'sudo -E bash -c "dw front w-42"',
    'sudo -u me env LANG=C dw front w-42',
    'caffeinate -i "$DW" press Return --in w-42',
    'timeout 5 agent-desktop wait --text OK',
    'nice -n 5 "$DW" ad click @e1',
    'xargs -I {} "$DW" front {}',
    'npx -y agent-desktop@1.4.1 click @e1',
    'pnpm dlx agent-desktop click @e1',
    'pnpm exec dw front w-42',
    // What runs cannot be read: the text is looked at
    'AD=agent-desktop; "$AD" click @e1',
    "echo 'dw front w-42' | bash",
    'bash -c "$CMD"; echo agent-desktop',
    'bash -c "bash -c \\"bash -c \\\\\\"bash -c \\\\\\\\\\\\\\"dw front w-42\\\\\\\\\\\\\\"\\\\\\"\\""',
    // A text that ends inside a quote: the reader took a quote where the shell takes none, or the line does not run
    "echo 'it never ends\nagent-desktop click @e1",
    'echo "it never ends; $DW front w-42',
    // The outside review of this change (each of these ran its command past the reader's first form)
    // A wrapper's own word that cannot be a program's name is passed over: a time, a brace, a word of the shell
    'timeout .5s agent-desktop snapshot',
    'time { agent-desktop snapshot; }',
    'time while ! agent-desktop wait --text OK; do sleep 1; done',
    // $'…' is read as the shell decodes it: \n is a new line, and a command stands behind it
    "bash -c $'set -e\\nagent-desktop click @e1'",
    "bash -c $'\\x61gent-desktop click @e1'",
    // A new line inside a substitution is not the end of the line whose here-document is open
    'printf \'%s\\n\' <<EOF "$(\n  agent-desktop snapshot\n)"\nignored\nEOF',
    // The parenthesis behind a case's pattern does not end the substitution
    'cat <<EOF\n$(case "$OSTYPE" in darwin*) agent-desktop snapshot;; esac)\nEOF',
    'echo "$(case "$OSTYPE" in darwin*) agent-desktop snapshot;; (linux*) true;; esac)"',
    // `<<` in arithmetic opens no here-document, also when a later line is its "delimiter"
    'echo "$((1 << 2))"\nagent-desktop snapshot\ncat <<\'EOF\'\n2\nEOF',
    '((n = 1 << 2))\nagent-desktop snapshot\ncat <<\'EOF\'\n2\nEOF',
    // An apostrophe in a comment opens no quote
    'bash -c "# Capture Finder\'s window\nagent-desktop snapshot\n# Leave the user\'s focus alone"',
    "# Finder's window\nagent-desktop snapshot # the user's focus",
    // A shell's options are read as the shell reads them
    'bash -s -- -c snapshot <<\'EOF\'\nagent-desktop "$2"\nEOF',
    'bash -eu -o pipefail -c "dw front w-42"',
    'bash -c -- "dw front w-42"',
    // source runs its input in the shell at hand
    "bash -c 'source /dev/stdin' <<'EOF'\nagent-desktop snapshot\nEOF",
    // env -S splits a text into the command it runs
    'env -S "agent-desktop click @e1"',
    'env -S"$DW front w-42" extra',
    // A function's body is read where it is written
    'function press { agent-desktop press Return; }; press',
    // A here-document whose delimiter's line is missing: its lines are read as what they may be
    'cat <<EOF\nnote\nagent-desktop click @e1',
    'cat <<EOF\nfirst\nEOF\ncat <<EOF\nsecond, never ended\nagent-desktop click @e1',
    // A quote that is left open inside a body's substitution: the text is looked at
    "cat <<EOF\n$(echo it's; agent-desktop click @e1)\nEOF",
    // A # inside a word begins no comment
    'curl -s http://localhost:3000/#top && agent-desktop click @e1',
    // A Note's --code in a text that cannot be read
    "echo '$DW note a.md --code a.ts:3' | sh",
    // -s: the shell is taken to read its input, also with -c
    "bash -s -c 'printf ready' <<'EOF'\nagent-desktop snapshot\nEOF",
    // A word the shell reads before a command
    'coproc agent-desktop click @e1',
    // The second outside review of this change
    // A case whose patterns stand on the lines behind its first
    'echo $(case x in\n  x) agent-desktop snapshot ;;\nesac)',
    // A comment inside a backtick substitution ends where the substitution does
    'echo `printf ready # capture`; agent-desktop snapshot',
    // -S counts among env's own options, not among the words of the program it runs
    "env agent-desktop type -- @s1:e1 '-Save as draft'",
    'env -S dw front w-42',
    // A backslash joins two lines, also in a text that cannot be read word by word
    'bash <<EOF\ndw \\\n  front w-42\nEOF',
    "bash -s -c 'dw \\\n  front w-42'",
    // Arithmetic behind a word of the shell
    "if ((1 << 2)); then\n  agent-desktop snapshot\nfi\ncat <<'EOF'\n2\nEOF",
    // Behind a plain delimiter a backslash joins the delimiter's own line too
    "cat <<EOF\nlabel\nEO\\\nF\nagent-desktop snapshot\ncat <<'EXAMPLE'\nEOF\nEXAMPLE",
    // A Note's --code far behind its name, in a text that cannot be read
    `printf '%s\\n' "dw note '${'x'.repeat(2020)}' --code a.ts:3 --in w-42" | bash`,
    // A flag an expansion may put there at run time
    'ref=a.ts:3; dw note /tmp/note.md ${ref:+--code "$ref"}',
  ]
  const showing = [
    // Even an empty quoted delimiter opens a literal here-document, ending at a blank line.
    "cat <<''\nagent-desktop click @e1\n\n$DW say done",
    // dw note takes the next word as a title even when the title equals the flag.
    '$DW note "$(cat a.md)" --title "--code"',
    // A plain delimiter: the body's lines are text
    "cat > /tmp/p.md <<EOF\nagent-desktop click @e1 で押します\nIt's a note\ndw front w-42\nEOF\n$DW explain /tmp/p.md",
    'git commit -m "$(cat <<EOF\nfix: dw front waits\n\nagent-desktop click is held\nEOF\n)"',
    "cat > /tmp/p.md <<-EOF\n\tagent-desktop click @e1 で押します\n\tEOF\n$DW explain /tmp/p.md",
    // $'…' with an escaped quote is one string
    "printf $'It\\'s the \"dw front w-42\" line\\n'",
    // A substitution a backslash takes out runs nothing
    'cat <<EOF\n\\$(agent-desktop click @e1) and \\`dw front w-42\\`\nEOF',
    // The words behind a substitution stay with the command that prints them
    'echo "$(date) agent-desktop click @e1"',
    'echo $(date) dw front w-42',
    '$DW note "$(cat x.md)" --title "--code の使い方"',
    '$DW say "$(cat line.txt)" && $DW step "次の節"',
    // A shell whose text is read in full: a sentence elsewhere on the line is no command
    "bash -c 'printf ready'; printf '%s\\n' 'dw front w-42'",
    "bash -lc 'printf ready'; printf '%s\\n' 'dw front w-42'",
    "bash -c '$DW say \"agent-desktop で確認します\"'",
    'eval "$DW say \\"dw press を使います\\""',
    // A wrapper runs the first word that is no option of its own: the words behind that are the program's
    "env printf '%s\\n' dw front",
    'timeout 5 printf "%s\\n" dw front w-42',
    'sudo -u me printf "%s\\n" agent-desktop',
    'nice pnpm test --grep "agent-desktop click"',
    // A switch that takes no value leaves printf as the program. dw and front are still its arguments.
    "env -i printf '%s\\n' dw front",
    "env -- printf '%s\\n' dw front",
    "command -p printf '%s\\n' dw front",
    "sudo -E printf '%s\\n' dw front",
    // A file argument and the sentence in the next command are separate.
    "bash run.sh; printf '%s\\n' 'dw front w-42'",
    // A program whose path's last part is written out is read by it
    '"$HOME/bin/vitest" run -t "dw front w-42"',
    '"$(pwd)/node_modules/.bin/vitest" run -t "agent-desktop click"',
    // The outside review of this change: a comment names a command, and its apostrophe opens no quote
    "# No need for agent-desktop here, don't touch the UI\nprintf '%s\\n' ready",
    'echo ok # agent-desktop click @e1',
    // In a here-document's body a double quote and an apostrophe are characters like any other
    'cat > n.md <<EOF\nHe said "it\'s the dw front w-42 command"\nEOF\n$DW explain n.md',
    'env -S "printf ready" dw front',
    // The second outside review of this change
    // A comment is no text to look at, also on a line that runs what cannot be read
    'source .venv/bin/activate # agent-desktop snapshot is optional',
    // The words behind the text env splits are passed on as they are
    "env -S 'printf %s\\n' '; agent-desktop snapshot'",
    // A Note in a text that cannot be read, and --code in the command behind it
    "echo 'dw note a.md; echo --code' | sh",
    // A word in single quotes that names --code and a variable
    "dw note 'Use `$DW` and `--code` here.'",
    "bash -o pipefail -c 'printf ready'; printf '%s\\n' 'dw front w-42'",
    'echo "$(case x in a) echo one;; esac) agent-desktop click @e1"',
  ]

  // Act
  const actingResults = acting.map((command) => waitsWhileTyping(command))
  const showingResults = showing.map((command) => waitsWhileTyping(command))

  // Assert
  expect(actingResults).toEqual(acting.map(() => true))
  expect(showingResults).toEqual(showing.map(() => false))
})

// Value: protects=issue 103: a command line of any length is read once, in time: the hook that asks has ten
//   seconds, and is asked of every Bash call of every session;
//   fails_when=a line with very many commands in a substitution overflows the stack (the commands of an inner
//   text were spread into one call), or a long text that names `dw note` over and over is read again from each
//   of them (the pattern for a Note's --code ran before the line was read, and took three seconds), or every
//   here-document whose delimiter's line is missing reads the rest of the text (fifteen seconds for 40,000);
//   no_claim=the time on another machine: the limit is three times what these lines take in this runner, and
//   a fifth of what the slowest of the three defects took
test('a very long command line is read without an overflow and within three seconds', () => {
  // Arrange
  // Each line consists of a continuation alone. Looking from every one to the end takes quadratic time.
  const manyContinuations = 'cat <<EOF\n' + '\\\n'.repeat(20_000) + 'agent-desktop click\nEOF'
  const manyCommands = `cat <<EOF\n$(:${';:'.repeat(125_000)})\nEOF`
  const manyNotes = `cat <<'EOF'\n${'dw note '.repeat(25_000)}\nEOF`
  const manyNotesUnreadable = `${'dw note '.repeat(25_000)}| sh`
  const manyDelimiters = Array.from({ length: 20_000 }, (_, at) => `cat <<D${at}`).join('\n')
  const manyDelimitersAndAJoinedLine = `echo a \\\n b\n${manyDelimiters}`

  // Act
  const startedAt = performance.now()
  const results = [
    waitsWhileTyping(manyContinuations),
    waitsWhileTyping(manyCommands),
    waitsWhileTyping(manyNotes),
    waitsWhileTyping(manyNotesUnreadable),
    waitsWhileTyping(manyDelimiters),
    waitsWhileTyping(manyDelimitersAndAJoinedLine),
  ]
  const elapsed = performance.now() - startedAt

  // Assert
  expect(results).toEqual([false, false, false, false, false, false])
  expect(elapsed).toBeLessThan(3000)
})

// Value: protects=issue 103, only a default in program position can name the command to hold;
//   fails_when=a path default hides an action or a fixed program's arguments make a test or narration wait;
//   no_claim=which branch of the expansion the shell takes
test('a path default holds clicks and keys while typing and leaves literal paths and quoted examples alone', () => {
  // Arrange
  const commands = [
    '${AD:-/opt/homebrew/bin/agent-desktop} click @e1',
    '"${DW:-scripts/dw}" press x',
    'env "${AD-/usr/local/bin/agent-desktop}" click @e1',
    '${DW:-scripts/dw} say "agent-desktop click @e1"',
    "'${AD:-/opt/homebrew/bin/agent-desktop}' click @e1",
    "env '${AD:-/opt/homebrew/bin/agent-desktop}' click @e1",
    '\\${AD:-/opt/homebrew/bin/agent-desktop} click @e1',
    'printf "%s" "${AD:-/opt/homebrew/bin/agent-desktop}"',
    '"${ROOT:-/opt}/bin/vitest" run -t "agent-desktop click"',
    '/opt/homebrew/bin/agent-desktop-helper "dw front w-42"',
  ]

  // Act
  const waits = commands.map((command) => waitsWhileTyping(command))

  // Assert
  expect(waits).toEqual([true, true, true, false, false, false, false, false, false, false])
})

// Value: protects=issue 96: while the person types, a `dw say` and a file written into the record folder run at
//   once, and a command that clicks still waits until the typing ends;
//   fails_when=the tool.call hook holds a command that only shows something (64 s without a sign on 2026-12-16),
//   or lets a click through while the person types;
//   no_claim=what the HUD shows for the line (the HUD's own tests)
test('while the person types, a line for the bar runs at once and a click waits for the typing to end', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.home}/typing`, '1')
  let sayDone = false
  let writeDone = false
  let clickDone = false

  // Act: three commands start while typing is on; 600 ms pass (more than one look of the wait)
  const say = $.tool
    .call({ tool: 'Bash', command: '$DW say "答えを右のページに出しました"' } as never)
    .then((result) => {
      sayDone = true
      return result
    })
  const write = $.tool
    .call({ tool: 'Bash', command: 'cat >> ~/.config/desktop-walkthrough/walkthroughs/x/README.md' } as never)
    .then((result) => {
      writeDone = true
      return result
    })
  const click = $.tool
    .call({ tool: 'Bash', command: '$DW ad click @e1' } as never)
    .then(() => (clickDone = true))
  await h.clock.advance(600)
  const duringTyping = { sayDone, writeDone, clickDone }
  // The typing ends
  h.files.delete(`${h.home}/typing`)
  await h.clock.advance(500)
  const [sayResult, writeResult] = await Promise.all([say, write, click])
  // A call that was refused carries the reason under `deny`
  const refusals = [sayResult, writeResult].map((result) => (result as { deny?: string } | undefined)?.deny)

  // Assert
  expect(duringTyping).toEqual({ sayDone: true, writeDone: true, clickDone: false })
  expect(refusals).toEqual([undefined, undefined])
  expect(clickDone).toBe(true)
})

// Value: protects=issue 327: a message that the person sends while the Bridge holds a command ends that command, as dw ends
//   one it holds itself: the click does not run, and the agent is told to read the message first. A draft that the person
//   clears again, and a message from before the command, end nothing;
//   fails_when=the hold looks at the typing alone, so a click goes out right after "wait, do not press that"; or it counts
//   what stood in the inbox before the command;
//   seam=the inbox line and the end of typing as the HUD writes them, in that order;
//   no_claim=when the agent reads the message, and dw's own wait (packages/dw)
test('a message sent while a click waits for the typing to end refuses the click, and a cleared draft lets it run', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"earlier","at":1}\n')
  const clickWhileTyping = async (meanwhile: () => void) => {
    h.writeFile(`${h.home}/typing`, '1')
    const click = $.tool.call({ tool: 'Bash', command: '$DW ad click @e1' } as never)
    await h.clock.advance(100)
    meanwhile()
    h.files.delete(`${h.home}/typing`)
    await h.clock.advance(500)
    return ((await click) as { deny?: string } | undefined)?.deny
  }

  // Act
  const afterCleared = await clickWhileTyping(() => undefined)
  const afterSent = await clickWhileTyping(() => h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"待って、そこは押さないで","at":2}\n'))
  const next = await clickWhileTyping(() => undefined)

  // Assert
  expect(afterCleared).toBeUndefined()
  expect(afterSent).toBe('desktop-walkthrough: the user sent a message in the HUD, so this did not run. Read their message before you go on.')
  expect(next).toBeUndefined()
})

// Value: protects=a click that waited while the person typed writes nothing onto the bar once another session took
//   the walkthrough over during the wait: the bar and its state badge belong to the new owner;
//   fails_when=the hook reads the owner only before the wait and writes this call's tool class and line afterwards;
//   no_claim=what the new owner's own hooks write (their own tests)
test('a click that waited through the typing leaves the bar alone once another session owns the walkthrough', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.home}/typing`, '1')

  // Act: the click waits; another session takes the walkthrough over; the typing ends
  const pending = $.tool.call({ tool: 'Bash', command: 'agent-desktop click @e1' } as never)
  await h.clock.advance(100)
  h.writeFile(`${h.bridge}/owner`, 'sess-other')
  h.files.delete(`${h.bridge}/tool-class`)
  h.files.delete(`${h.home}/status.txt`)
  h.files.delete(`${h.home}/typing`)
  await h.clock.advance(500)
  await pending

  // Assert
  expect(h.readFile(`${h.bridge}/tool-class`)).toBeUndefined()
  expect(h.readFile(`${h.home}/status.txt`)).toBeUndefined()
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
        .filter((line) => line !== '')
        .map((line) => line.split('\t').slice(1).join(' ').trim()),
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
//   no_claim=the HUD's and dw's own lines (U321, packages/dw), and how dw timing reads them
test('the timing log of a turn holds its prompt, its start, its tool calls and its end, in words of a closed list', async ($, on) => {
  // Arrange: this session owns a walkthrough (generation gen-1) that keeps a timing log
  const h = await setupBridgeHarness($, on)
  keepTimingLog(h)

  // Act: the command, one turn, a dw command with a token in it, a wait
  await $.prompt.submit({
    text: '/desktop-walkthrough 続き',
    command: { name: 'desktop-walkthrough', args: '続き' },
  } as never)
  await h.setRunningTurn($, 'turn-1')
  await $.tool.run({ tool: 'Bash', command: `dw note 'the key is ${GITHUB_TOKEN}' --title secret` } as never)
  await $.tool.run({ tool: 'AskUserQuestion', questions: [] } as never)
  await h.completeRunningTurn($, 'turn-1')

  // Assert
  const written = await timingFiles(h)
  expect(written.map((file) => file.events)).toEqual([
    [
      'prompt skill',
      'turn.start',
      'tool.start other',
      'tool.end other',
      'tool.start waiting',
      'tool.end waiting',
      'turn.end',
    ],
  ])
  // The tag of ("sess-15", "gen-1"), the time of the turn's first line and the turn's number
  expect(written[0]?.path).toMatch(/\/timing\/turn-4ae12bf2-\d+-\d+\.tsv$/)
  expect(written[0]?.text).toMatch(/^(\d+\t[a-z.]+\t[a-z]*\n)+$/)
  expect(written[0]?.text.includes(GITHUB_TOKEN)).toBe(false)
  expect(written[0]?.text.includes('Bash')).toBe(false)
  expect(written[0]?.text.includes('続き')).toBe(false)
  expect(written[0]?.path.includes('sess-15')).toBe(false)
})

// Value: protects=issue 261: a question in the chat is in the log from before it shows to the user's answer, so that
//   dw timing can take the user's own time out of a wait; one the user closed ends too;
//   fails_when=both lines carry the time of the answer (as tool.start and tool.end of tool.run do), the second line is
//   missing after a closed question (the rest of the turn would count as the user's), or another tool writes them;
//   seam=a user of the case's own who answers in the permission step after 30 ms, then a question whose call throws;
//   no_claim=that Claude Code calls tool.call before it draws the question (measured on 2.1.357, issue 261)
test('a question in the chat is in the timing log from before it shows to its answer, also when the user closed it', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  keepTimingLog(h)
  let closes = false
  h.toolCheckBehavior.set(async (e) => {
    if (e.tool !== 'AskUserQuestion') return
    for (const end = Date.now() + 30; Date.now() < end; ) await Promise.resolve()
  })
  h.toolRunBehavior.set(async (e) => {
    if (closes && e.tool === 'AskUserQuestion') throw new Error('closed')
    return { result: 'ok' }
  })
  await $.prompt.submit({ text: '/desktop-walkthrough', command: { name: 'desktop-walkthrough', args: '' } } as never)
  await h.setRunningTurn($, 'turn-1')

  // Act
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as never)
  await $.tool.call({ tool: 'Read', file_path: '/project/README.md' } as never).catch(() => undefined)
  closes = true
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as never).catch(() => undefined)
  await h.completeRunningTurn($, 'turn-1')

  // Assert
  const [file] = await timingFiles(h)
  const questions = (file?.text ?? '').split('\n').filter((line) => line.includes('\tquestion.'))
  expect(questions.map((line) => line.split('\t')[1])).toEqual([
    'question.asked',
    'question.answered',
    'question.asked',
    'question.answered',
  ])
  const [asked, answered] = questions.map((line) => Number(line.split('\t')[0]))
  expect(answered! - asked!).toBeGreaterThanOrEqual(25)
})

// Value: protects=issue 261: once the user has answered the question in the chat, or closed it, the bar no longer sends them
//   there: the line that dw left for that moment takes its place; a bar that says something else by then stays, and so
//   does the bar of another session's walkthrough;
//   fails_when=the bar asks for an answer that was given while the agent writes its first page (dw explain writes no line),
//   or the Bridge writes over the section the agent has announced;
//   seam=the two files as dw go --ask writes them (packages/dw holds that); no_claim=what the HUD draws of them
test('the bar stops sending the user to the chat once the question there is answered or closed', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const bar = `${h.home}/status.txt`
  h.writeFile(`${h.bridge}/after-question`, 'answer in the chat\npreparing\n')
  const ask = async (line: string) => {
    h.writeFile(bar, `${line}\n`)
    await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as never).catch(() => undefined)
    return h.files.get(bar)?.text
  }

  // Act
  const answered = await ask('answer in the chat')
  const spokenMeanwhile = await ask('the first section')
  h.toolRunBehavior.set(async () => {
    throw new Error('closed')
  })
  const closed = await ask('answer in the chat')
  h.files.set(`${h.bridge}/owner`, { text: 'another-session\n', mtimeMs: Date.now() })
  const ofAnother = await ask('answer in the chat')

  // Assert
  expect([answered, spokenMeanwhile, closed, ofAnother]).toEqual([
    'preparing\n',
    'the first section\n',
    'preparing\n',
    'answer in the chat\n',
  ])
})

// Value: protects=the timing log is the walkthrough's: with no timing folder (no walkthrough keeps a log, or dw end
//   moved it into the record) the Bridge writes nothing, and a session that does not own the walkthrough writes
//   nothing into another session's log;
//   fails_when=a session beside the walkthrough adds its tool calls to the log, or a turn after dw end makes the
//   folder again (the next walkthrough would start with an old turn);
//   no_claim=a write in the instant after dw end looked (the engine's write makes folders: dw start removes what it
//   finds, packages/dw); dw making and moving the folder (packages/dw)
test('no timing is written without the timing folder, nor by a session that does not own the walkthrough', async ($, on) => {
  // Arrange: an owner whose walkthrough has a generation and no timing folder
  const h = await setupBridgeHarness($, on)
  h.files.set(`${h.bridge}/watch.gen`, { text: 'gen-1\n', mtimeMs: Date.now() })

  // Act
  await h.setRunningTurn($, 'turn-1')
  await $.tool.run({ tool: 'Bash', command: 'dw say x' } as never)
  await h.completeRunningTurn($, 'turn-1')
  await timingWritesSettled()
  const withoutFolder = [...h.files.keys()].filter((path) => path.includes('timing'))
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
//   no_claim=that dw start names the owner and makes the folder in that order (packages/dw)
test('a turn that began before this session owned the walkthrough is written whole, from its prompt, once it owns it', async ($, on) => {
  // Arrange: the walkthrough is another session's, and has no log yet; the turn starts inside the submission
  const h = await setupBridgeHarness($, on)
  h.files.set(`${h.bridge}/owner`, { text: 'another-session\n', mtimeMs: Date.now() })
  h.submitBehavior.set(async () => {
    await h.setRunningTurn($, 'turn-1')
    return undefined
  })

  // Act: the command and 600 tool calls; then dw start (it names this session and its generation, and makes the folder)
  await $.prompt.submit({
    text: '/desktop-walkthrough',
    command: { name: 'desktop-walkthrough', args: '' },
  } as never)
  for (let call = 0; call < 600; call++)
    await $.tool.run({ tool: 'Read', file_path: '/project/README.md' } as never)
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
  const firstTurn = written.slice(0, 2).flatMap((file) => file.events)
  expect(beforeOwning).toBe(0)
  expect(written.map((file) => file.events.length)).toEqual([1000, 205, 2])
  expect(firstTurn.slice(0, 3)).toEqual(['prompt skill', 'turn.start', 'tool.start other'])
  expect(firstTurn.filter((event) => event === 'tool.start other').length).toBe(601)
  expect(firstTurn.filter((event) => event === 'tool.end other').length).toBe(601)
  expect(firstTurn[firstTurn.length - 1]).toBe('turn.end')
  expect(written[2]?.events).toEqual(['turn.start', 'turn.end'])
  expect(written.map((file) => file.path.replace(/.*\/turn-4ae12bf2-\d+-\d+/, 'turn'))).toEqual([
    'turn.tsv',
    'turn-1.tsv',
    'turn.tsv',
  ])
})

// Value: protects=a prompt that started no turn leaves no line for the next turn: one that was refused, and one
//   whose submission failed; and two turns never share a file, also when they begin in the same millisecond;
//   fails_when=a refused or failed /desktop-walkthrough opens a later, unrelated turn as "prompt skill" (a
//   measurement would start there), or the second of two quick turns overwrites the first one's file;
//   no_claim=how dw timing merges the files (packages/dw)
test('a prompt that was refused or failed leaves no line, and two turns of one moment keep a file each', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  keepTimingLog(h)

  // Act: a prompt that is dropped, a prompt whose submission throws, then two turns started by no prompt
  h.submitBehavior.set(async () => true)
  await $.prompt.submit({
    text: '/desktop-walkthrough',
    command: { name: 'desktop-walkthrough', args: '' },
  } as never)
  h.submitBehavior.set(async () => {
    throw new Error('the submission failed')
  })
  const failed = await $.prompt
    .submit({ text: '/desktop-walkthrough', command: { name: 'desktop-walkthrough', args: '' } } as never)
    .then(
      () => 'resolved',
      () => 'rejected',
    )
  h.submitBehavior.set(undefined)
  await h.setRunningTurn($, 'turn-1')
  await h.completeRunningTurn($, 'turn-1')
  await h.setRunningTurn($, 'turn-2')
  await h.completeRunningTurn($, 'turn-2')

  // Assert
  const written = await timingFiles(h)
  expect(failed).toBe('rejected')
  expect(written.map((file) => file.events)).toEqual([
    ['turn.start', 'turn.end'],
    ['turn.start', 'turn.end'],
  ])
  expect(new Set(written.map((file) => file.path)).size).toBe(2)
})

// Value: protects=a turn that ends one walkthrough and starts the next writes into the second one's log only what
//   happened after its last write into the first: the first walkthrough's prompt and commands do not open the second
//   one's measurements, and the second one's files carry its own tag;
//   fails_when=the whole turn, with the first walkthrough's "prompt skill", is written again under the second
//   walkthrough's tag (its "HUD on screen" would be measured from a prompt that started another walkthrough);
//   no_claim=that dw start writes a new generation for each walkthrough (packages/dw)
test("a turn that goes from one walkthrough to the next leaves the first one's lines out of the second one's log", async ($, on) => {
  // Arrange: the first walkthrough of this session
  const h = await setupBridgeHarness($, on)
  keepTimingLog(h, 'gen-1')

  // Act: the command and a tool call in the first walkthrough; dw end and dw start (a new generation); a tool call
  await $.prompt.submit({
    text: '/desktop-walkthrough',
    command: { name: 'desktop-walkthrough', args: '' },
  } as never)
  await h.setRunningTurn($, 'turn-1')
  await $.tool.run({ tool: 'Bash', command: 'dw say one' } as never)
  await timingWritesSettled()
  h.files.set(`${h.bridge}/watch.gen`, { text: 'gen-2\n', mtimeMs: Date.now() })
  await $.tool.run({ tool: 'AskUserQuestion', questions: [] } as never)
  await h.completeRunningTurn($, 'turn-1')

  // Assert: the tags of ("sess-15", "gen-1") and ("sess-15", "gen-2")
  const written = await timingFiles(h)
  const first = written.filter((file) => file.path.includes('/turn-4ae12bf2-'))
  const second = written.filter((file) => file.path.includes('/turn-49e12a5f-'))
  expect(first.map((file) => file.events)).toEqual([
    ['prompt skill', 'turn.start', 'tool.start other', 'tool.end other'],
  ])
  expect(second.map((file) => file.events)).toEqual([['tool.start waiting', 'tool.end waiting', 'turn.end']])
  expect(written.length).toBe(2)
})

// Value: protects=what a turn wrote into one walkthrough's log is known file by file: when a later file of the same
//   write fails, the lines of the files that did land are still not written again into the next walkthrough's log;
//   fails_when=a write that failed half way leaves the turn as "nothing written", so that after dw end and dw start
//   the whole turn, with the first walkthrough's prompt, goes into the second walkthrough's log;
//   no_claim=the lines of the file that failed (they were never on disk: they go with the turn into the next log)
test("lines that reached one walkthrough's log are not written again into the next, also when a later file of that write failed", async ($, on) => {
  // Arrange: a turn of 1,203 lines before this session owns anything; then its first walkthrough, whose second file cannot be written
  const h = await setupBridgeHarness($, on)
  h.files.set(`${h.bridge}/owner`, { text: 'another-session\n', mtimeMs: Date.now() })
  await $.prompt.submit({
    text: '/desktop-walkthrough',
    command: { name: 'desktop-walkthrough', args: '' },
  } as never)
  await h.setRunningTurn($, 'turn-1')
  for (let call = 0; call < 600; call++)
    await $.tool.run({ tool: 'Read', file_path: '/project/README.md' } as never)
  h.files.set(`${h.bridge}/owner`, { text: 'sess-15\n', mtimeMs: Date.now() })
  keepTimingLog(h, 'gen-1')
  h.writeBlocker.set(async (path) => {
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
  const first = written.filter((file) => file.path.includes('/turn-4ae12bf2-')).flatMap((file) => file.events)
  const second = written
    .filter((file) => file.path.includes('/turn-49e12a5f-'))
    .flatMap((file) => file.events)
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
async function askModel(
  $: HarnessEngine,
  turnId: string,
  index: number,
  pieces: string[],
  between?: (piece: string) => Promise<void>,
) {
  STEP_PIECES.length = 0
  STEP_PIECES.push(...pieces)
  const stream = ($.turn.step as unknown as (e: unknown) => AsyncIterable<{ kind: string; text?: string }>)({
    turnId,
    index,
    model: 'the-test-model',
    messageCount: 1,
  })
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
  await askModel($, 'turn-1', 0, ['I am reading the file.', 'Still the same request.'], async (piece) => {
    if (piece !== 'I am reading the file.') return
    h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"これは何ですか"}\n')
    await h.clock.advance(100)
  })
  const afterTheRequestThatRan = (await timingFiles(h)).flatMap((file) => file.events)
  // The model is asked again, now with the message
  await askModel($, 'turn-1', 1, ['   \n', 'The answer is this.', 'And more.'])
  await h.completeRunningTurn($, 'turn-1')

  // Assert
  expect(h.appended.length).toBe(2)
  expect(afterTheRequestThatRan).toEqual(['turn.start'])
  expect((await timingFiles(h)).map((file) => file.events)).toEqual([
    ['turn.start', 'reply.first', 'turn.end'],
  ])
})

// Value: protects=a prompt that is not the walkthrough's command starts no measurement, and a tool class the Bridge
//   does not know is written as "other";
//   fails_when=every prompt counts as the command (each turn would start the "HUD on screen" row anew), or a new
//   class's name is written as it comes; no_claim=none beyond protects
test('only /desktop-walkthrough is the skill prompt, and an unknown tool class is written as other', () => {
  // Arrange
  const commands = [
    { name: 'desktop-walkthrough' },
    { name: 'dw:desktop-walkthrough' },
    { name: 'compact' },
    undefined,
  ]

  // Act
  const isSkill = commands.map((command) => isSkillCommand(command))
  const details = ['skill', 'waiting', 'other', undefined, 'rm -rf /'].map((toolClass) =>
    timingToolDetail(toolClass),
  )

  // Assert
  expect(isSkill).toEqual([true, true, false, false])
  expect(details).toEqual(['skill', 'waiting', 'other', 'other', 'other'])
  expect(timingLine(1797340000123.4, 'tool.start', 'skill')).toBe('1797340000123\ttool.start\tskill')
})

// Value: protects=a walkthrough's timing files carry the tag dw computes for it (timingTag in packages/dw: FNV-1a,
//   32 bits, of "<session>\n<generation>", eight hex digits), so that dw timing reads this walkthrough's files and
//   no other's;
//   fails_when=the Bridge's tag differs from dw's for the same walkthrough (dw timing would read no turn of it: every
//   stretch would count as outside commands), or two walkthroughs of one session share a tag;
//   no_claim=dw's own value for these (packages/dw/src/timing/timing.spec.ts holds the same four)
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
async function sendStep(
  $: HarnessEngine,
  step: { turnId: string; effort?: string | number; agentId?: string },
) {
  STEP_PIECES.length = 0
  SENT_STEPS.length = 0
  const stream = ($.turn.step as unknown as (e: unknown) => AsyncIterable<unknown>)({
    index: 0,
    model: 'the-test-model',
    messageCount: 1,
    ...step,
  })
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
test("the owner's main-loop step that the session sends at xhigh reaches the model at medium during a walkthrough", async ($, on) => {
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
test("the Mirror's live state names the effort the owner's step went out with", async ($, on) => {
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
test("dw effort session sends the owner's step at the session's own effort", async ($, on) => {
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
test("a subagent's step keeps its own effort during a walkthrough", async ($, on) => {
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

// Value (review of the pull request): protects=issue 80: a Session that loses the walkthrough while its step reads the
//   effort setting sends that step at its own effort;
//   fails_when=who owns the walkthrough is read before the setting: another Session's dw go lands between the two, and the
//   step goes out lowered; why_new=the case above changes the owner before the step begins;
//   seam=the harness's own fs.read, which changes bridge/owner as agent-effort is read; no_claim=an owner that changes
//   after the last read
test('a session that loses the walkthrough while its step reads the effort setting sends that step at its own effort', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'turn-1')
  h.readBlocker.set(async (path) => {
    if (path.endsWith('/agent-effort')) h.writeFile(`${h.bridge}/owner`, 'another-session\n')
  })

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'xhigh' })

  // Assert
  expect(sent?.effort).toBe('xhigh')
})

// Value: protects=issue 80: the step right after dw go made this Session the owner reaches the model at the
//   walkthrough's effort: it writes the first page (98 s of thinking at max on this Mac, measured 2026-12-18);
//   fails_when=the hook lowers a step only once the Bridge's 600 ms look has seen the walkthrough, which dw go does
//   not wait for;
//   seam=the Bridge's own hooks, bridge/owner naming this Session with no time passed since the session started;
//   no_claim=how long the model thinks at either level (scripts/dw-bench --session and the probe measure it)
test("the owner's first step after dw go reaches the model at medium before the Bridge's next look", async ($, on) => {
  // Arrange: the owner file names this Session, and no 600 ms look has run
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'max' })

  // Assert
  expect(sent?.effort).toBe('medium')
})

// Value: protects=issue 80: the steps of the turn that /desktop-walkthrough started reach the model at the
//   walkthrough's effort before dw go has run: the first of them decides to run dw go (5 to 7 s of thinking at max);
//   fails_when=the effort is lowered only for a Session that owns a walkthrough already;
//   seam=the Bridge's own hooks, the command submitted as the engine submits a slash command, no owner file;
//   no_claim=which command the model runs first (fixtures/skill-evals start-order)
test('the turn that /desktop-walkthrough started sends its steps at medium before a walkthrough is owned', async ($, on) => {
  // Arrange: no walkthrough runs
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  await $.prompt.submit({
    text: '/desktop-walkthrough dw note の仕組みを説明して',
    command: { name: 'desktop-walkthrough', args: 'dw note の仕組みを説明して' },
  } as never)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const first = await sendStep($, { turnId: 'turn-1', effort: 'max' })
  const second = await sendStep($, { turnId: 'turn-1', effort: 'max' })

  // Assert
  expect([first?.effort, second?.effort]).toEqual(['medium', 'medium'])
})

// Value: protects=issue 80: only the turn of the walkthrough's command is lowered while no walkthrough is owned: an
//   ordinary prompt's turn, and the turn after the command's own, keep the Session's effort;
//   fails_when=every turn of a Session with the plugin loaded is lowered, or the command's mark outlives its turn;
//   seam=the Bridge's own hooks, no owner file; no_claim=none beyond protects
test("a turn of an ordinary prompt keeps the session's effort while no walkthrough is owned", async ($, on) => {
  // Arrange: no walkthrough runs
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  await $.prompt.submit({ text: 'この関数を直して' } as never)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const ordinary = await sendStep($, { turnId: 'turn-1', effort: 'max' })
  await h.completeRunningTurn($, 'turn-1')
  await $.prompt.submit({
    text: '/desktop-walkthrough clear',
    command: { name: 'desktop-walkthrough', args: 'clear' },
  } as never)
  await h.setRunningTurn($, 'turn-2')
  await h.completeRunningTurn($, 'turn-2')
  await $.prompt.submit({ text: '続けて' } as never)
  await h.setRunningTurn($, 'turn-3')
  const afterTheCommand = await sendStep($, { turnId: 'turn-3', effort: 'max' })

  // Assert
  expect([ordinary?.effort, afterTheCommand?.effort]).toEqual(['max', 'max'])
})

/** The command /desktop-walkthrough as the engine submits it, with the turn it was typed over when there is one. */
function commandPrompt(args: string, turnId?: string) {
  return {
    text: `/desktop-walkthrough ${args}`,
    command: { name: 'desktop-walkthrough', args },
    ...(turnId === undefined ? {} : { turnId }),
  } as never
}

// Value: protects=issue 181: /desktop-walkthrough typed while a turn runs waits behind it; a prompt typed over that turn
//   before the command's turn starts leaves the command's mark, so the command's turn still goes out at the
//   walkthrough's effort;
//   fails_when=any prompt.submit clears the mark of a command that waits for its turn;
//   seam=the Bridge's own hooks; prompts typed over a running turn carry its id (turnId), as the engine gives them;
//   no_claim=how the engine orders its queue
test("a prompt typed while /desktop-walkthrough waits behind the running turn leaves the command's turn at the walkthrough's effort", async ($, on) => {
  // Arrange: no walkthrough runs; a turn runs, and the command and another prompt are typed over it
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  await h.setRunningTurn($, 'turn-0')
  await $.prompt.submit(commandPrompt('続き', 'turn-0'))
  await $.prompt.submit({ text: 'それと', turnId: 'turn-0' } as never)
  await h.completeRunningTurn($, 'turn-0')
  await h.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'max' })

  // Assert
  expect(sent?.effort).toBe('medium')
})

// Value: protects=issue 181: a /desktop-walkthrough that waited behind a turn and started no turn of its own (taken out
//   of the queue) lends its mark to no other turn: a background task's notification that starts a turn from the idle
//   session keeps the session's effort;
//   fails_when=the mark of a command that started no turn waits for the next turn, whatever starts it;
//   seam=the Bridge's own hooks; the notification submitted as the engine submits it (no turnId: it starts its own
//   turn); no_claim=how a prompt leaves the engine's queue
test("a background task's turn after a /desktop-walkthrough that started no turn of its own keeps the session's effort", async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  await h.setRunningTurn($, 'turn-0')
  await $.prompt.submit(commandPrompt('続き', 'turn-0'))
  await h.completeRunningTurn($, 'turn-0')
  await $.prompt.submit({ text: 'A background task finished', origin: { kind: 'task-notification' } } as never)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'max' })

  // Assert
  expect(sent?.effort).toBe('max')
})

// Value: protects=issue 181: a /desktop-walkthrough whose submission was dropped, or threw, starts no turn and leaves no
//   mark: the next turn, which starts without a prompt of its own, keeps the session's effort;
//   fails_when=the drop or the throw leaves the command's mark for the next turn;
//   seam=the Bridge's own hooks, the submission answered by the test's bottom hook (a drop, then a throw); no_claim=why
//   the engine drops a submission
test("the turn after a dropped or throwing /desktop-walkthrough keeps the session's effort", async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)

  // Act: a dropped command, then a turn with no prompt of its own; a throwing command, then another such turn
  h.submitBehavior.set(async () => true)
  await $.prompt.submit(commandPrompt('落ちる'))
  h.submitBehavior.set(undefined)
  await h.setRunningTurn($, 'turn-1')
  const afterDrop = await sendStep($, { turnId: 'turn-1', effort: 'max' })
  await h.completeRunningTurn($, 'turn-1')
  h.submitBehavior.set(async () => {
    throw new Error('the submission failed')
  })
  const threw = await $.prompt.submit(commandPrompt('投げる')).then(
    () => 'resolved',
    () => 'rejected',
  )
  h.submitBehavior.set(undefined)
  await h.setRunningTurn($, 'turn-2')
  const afterThrow = await sendStep($, { turnId: 'turn-2', effort: 'max' })

  // Assert
  expect(threw).toBe('rejected')
  expect([afterDrop?.effort, afterThrow?.effort]).toEqual(['max', 'max'])
})

// Value: protects=issue 181: each /desktop-walkthrough waiting for its turn keeps a mark of its own: one dropped, before
//   or after another was submitted, takes only its own, so the command that stays goes out at the walkthrough's effort;
//   fails_when=one mark stands for every pending command, and the clean-up of one takes the other's;
//   seam=the Bridge's own hooks; the first submission held in the test's bottom hook until the second was submitted,
//   then dropped; no_claim=whether the engine lets two submissions be pending at once
test('a dropped /desktop-walkthrough takes no mark of another one that waits for its turn', async ($, on) => {
  // Arrange: two commands typed over a running turn; the first is held, then dropped after the second was submitted
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  await h.setRunningTurn($, 'turn-0')
  const held: { release?: () => void } = {}
  const firstHeld = new Promise<void>((resolve) => {
    held.release = resolve
  })
  h.submitBehavior.set(async (text) => {
    if (!text.includes('一つ目')) return false
    await firstHeld
    return true
  })
  const first = $.prompt.submit(commandPrompt('一つ目', 'turn-0'))
  await $.prompt.submit(commandPrompt('二つ目', 'turn-0'))
  held.release?.()
  await first
  // A third, submitted and dropped after the second, as the outside review put it
  h.submitBehavior.set(async (text) => text.includes('三つ目'))
  await $.prompt.submit(commandPrompt('三つ目', 'turn-0'))
  h.submitBehavior.set(undefined)
  await h.completeRunningTurn($, 'turn-0')
  await h.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'max' })

  // Assert
  expect(sent?.effort).toBe('medium')
})

// Value: protects=issue 181: a turn that starts with no text (a continuation) before the turn of a /desktop-walkthrough
//   that waits behind it is not the command's: it keeps the session's effort, and the command's own turn goes out at
//   the walkthrough's effort;
//   fails_when=the next main-loop turn takes the command's mark whatever starts it;
//   seam=the Bridge's own hooks, turn.start with the empty text the engine gives a continuation; no_claim=when the
//   engine continues a turn
test("a continuation before the turn of a waiting /desktop-walkthrough keeps the session's effort", async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  await h.setRunningTurn($, 'turn-0')
  await $.prompt.submit(commandPrompt('続き', 'turn-0'))
  await h.completeRunningTurn($, 'turn-0')

  // Act: a continuation, then the command's turn
  await $.turn.start({ turnId: 'turn-1', text: '' } as never)
  const continuation = await sendStep($, { turnId: 'turn-1', effort: 'max' })
  await h.completeRunningTurn($, 'turn-1')
  await $.turn.start({ turnId: 'turn-2', text: commandTurnText('続き') } as never)
  const command = await sendStep($, { turnId: 'turn-2', effort: 'max' })

  // Assert
  expect([continuation?.effort, command?.effort]).toEqual(['max', 'medium'])
})

/**
 * The text Claude Code starts the turn of `/desktop-walkthrough ARGS` with, as `turn.start` carries it: the command's
 * message, not the typed line and not "". A headless `claude -p "/desktop-walkthrough hello"` of Claude Code 2.1.353 on
 * this Mac, with the plugin loaded, gave this shape on 2026-12-22.
 *
 * @param args - What was typed after the command.
 * @returns The turn's text.
 * @example
 * commandTurnText('hello') // '<command-message>desktop-walkthrough:desktop-walkthrough</command-message>\n…'
 */
function commandTurnText(args: string) {
  return [
    '<command-message>desktop-walkthrough:desktop-walkthrough</command-message>',
    '<command-name>/desktop-walkthrough:desktop-walkthrough</command-name>',
    `<command-args>${args}</command-args>`,
  ].join('\n')
}

// Value: protects=issue 181: the turn of /desktop-walkthrough as Claude Code starts it goes out at the walkthrough's
//   effort from its first step: prompt.submit carries the typed line and the command's plugin-qualified name, and
//   turn.start the command's message (commandTurnText), as a headless claude -p with this plugin loaded showed;
//   fails_when=the command's turn is told apart by a text the engine does not give it (the typed line, or ""), or by
//   the command's bare name;
//   seam=the Bridge's own hooks; the submission and the turn's start as the engine gave them; no_claim=what a later
//   engine gives
test('the turn of /desktop-walkthrough, started as Claude Code starts it, sends its first step at medium', async ($, on) => {
  // Arrange: no walkthrough runs; the command submitted from an idle session, as the engine submits it
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  await $.prompt.submit({
    text: '/desktop-walkthrough hello',
    command: { name: 'desktop-walkthrough:desktop-walkthrough', args: 'hello' },
    origin: { kind: 'sdk' },
    wait: false,
  } as never)
  await $.turn.start({ turnId: 'turn-1', text: commandTurnText('hello') } as never)

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'max' })

  // Assert
  expect(sent?.effort).toBe('medium')
})

// Value: protects=issue 181: two /desktop-walkthrough typed over a running turn each start a turn of their own, and
//   each turn takes one mark, the oldest: the second command's turn goes out at the walkthrough's effort too;
//   fails_when=the first command's turn takes every mark, and the second command's turn keeps the session's effort;
//   seam=the Bridge's own hooks; both commands typed over turn-0, each turn started with the command's message
//   (commandTurnText); no_claim=how the engine orders its queue
test("each of two /desktop-walkthrough waiting for their turns sends its own turn at the walkthrough's effort", async ($, on) => {
  // Arrange: no walkthrough runs; two commands are typed over a running turn
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  await h.setRunningTurn($, 'turn-0')
  await $.prompt.submit(commandPrompt('一つ目', 'turn-0'))
  await $.prompt.submit(commandPrompt('二つ目', 'turn-0'))
  await h.completeRunningTurn($, 'turn-0')

  // Act: the first command's turn, then the second's
  await $.turn.start({ turnId: 'turn-1', text: commandTurnText('一つ目') } as never)
  const first = await sendStep($, { turnId: 'turn-1', effort: 'max' })
  await h.completeRunningTurn($, 'turn-1')
  await $.turn.start({ turnId: 'turn-2', text: commandTurnText('二つ目') } as never)
  const second = await sendStep($, { turnId: 'turn-2', effort: 'max' })

  // Assert
  expect([first?.effort, second?.effort]).toEqual(['medium', 'medium'])
})

// Value (pre-landing review of /gstack-ship): protects=issue 181: a /desktop-walkthrough sent again from the idle
//   session, after one that waited behind a turn started no turn of its own, leaves no mark over: its own turn goes out
//   at the walkthrough's effort, and the turn of a prompt typed over that turn keeps the session's effort;
//   fails_when=only an ordinary prompt takes the marks left over: the command's turn takes the old mark, and its own
//   mark lowers the next prompt's whole turn with no walkthrough running;
//   why_new=the cases above send an ordinary prompt or a background task's notification after the command that started
//   no turn; seam=the Bridge's own hooks; no_claim=how a command leaves the engine's queue
test("a prompt typed over the turn of a /desktop-walkthrough that was sent again keeps the session's effort", async ($, on) => {
  // Arrange: no walkthrough runs; a command waited behind turn-0 and started no turn
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  await h.setRunningTurn($, 'turn-0')
  await $.prompt.submit(commandPrompt('続き', 'turn-0'))
  await h.completeRunningTurn($, 'turn-0')

  // Act: the command again, and a prompt typed over its turn
  await $.prompt.submit(commandPrompt('続き'))
  await $.turn.start({ turnId: 'turn-1', text: commandTurnText('続き') } as never)
  const command = await sendStep($, { turnId: 'turn-1', effort: 'max' })
  await $.prompt.submit({ text: 'それと', turnId: 'turn-1' } as never)
  await h.completeRunningTurn($, 'turn-1')
  await $.turn.start({ turnId: 'turn-2', text: 'それと' } as never)
  const typedOver = await sendStep($, { turnId: 'turn-2', effort: 'max' })

  // Assert
  expect([command?.effort, typedOver?.effort]).toEqual(['medium', 'max'])
})

/**
 * The efforts of three steps of the turn /desktop-walkthrough started: before dw go, after dw go made this Session the
 * owner of a live HUD, and after CHANGE (another session's dw go, or the HUD quit from its settings), each seen by the
 * Bridge's next polls.
 *
 * @returns The three efforts, in that order.
 */
async function commandTurnAcross($: HarnessEngine, on: HarnessOn, change: 'another session' | 'quit') {
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  await $.prompt.submit(commandPrompt('続き'))
  await h.setRunningTurn($, 'turn-1')
  const beforeGo = await sendStep($, { turnId: 'turn-1', effort: 'max' })
  // dw go: this Session owns a live HUD
  h.writeFile(`${h.bridge}/owner`, 'sess-15\n')
  h.writeFile(`${h.home}/hud.alive`, String(Date.now() / 1000))
  await h.clock.advance(600)
  const afterGo = await sendStep($, { turnId: 'turn-1', effort: 'max' })
  if (change === 'another session') {
    h.writeFile(`${h.bridge}/owner`, 'sess-other\n')
  } else {
    h.files.delete(`${h.home}/hud.alive`)
    h.writeFile(`${h.home}/hud-closed-by-user`, '')
  }
  await h.clock.advance(1200)
  const afterChange = await sendStep($, { turnId: 'turn-1', effort: 'max' })
  return [beforeGo?.effort, afterGo?.effort, afterChange?.effort]
}

// Value: protects=issue 181: in the turn /desktop-walkthrough started, once a step found this Session owning a live
//   HUD, a later step goes out at the walkthrough's effort only while that still holds: after another session's dw go
//   the rest of the turn keeps the session's effort;
//   fails_when=every step of the command's turn is lowered with no look at the owner or the HUD;
//   seam=the Bridge's own hooks; dw go of this Session written as the owner file and a fresh heartbeat, then the owner
//   file of another session, seen by the Bridge's next poll (commandTurnAcross); no_claim=none beyond protects
test("the command's turn keeps the session's effort after another session's dw go took the walkthrough", async ($, on) => {
  // Act
  const efforts = await commandTurnAcross($, on, 'another session')

  // Assert
  expect(efforts).toEqual(['medium', 'medium', 'max'])
})

// Value: protects=issue 181: in the turn /desktop-walkthrough started, after a step found this Session owning a live
//   HUD, the rest of the turn keeps the session's effort once the user quit the HUD from its settings;
//   fails_when=the command's turn is lowered for the owner file alone, which the quit leaves;
//   seam=as the case above, the heartbeat gone and hud-closed-by-user written; no_claim=how long the user takes to quit
test("the command's turn keeps the session's effort after the HUD was quit from its settings", async ($, on) => {
  // Act
  const efforts = await commandTurnAcross($, on, 'quit')

  // Assert
  expect(efforts).toEqual(['medium', 'medium', 'max'])
})

// Value: protects=issue 181: in the turn /desktop-walkthrough started, the step right after dw go, which comes before
//   the Bridge's next poll (dw go returns sooner), notes that it found this Session owning a live HUD: once another
//   session's dw go took the walkthrough, the rest of the turn keeps the session's effort, though no poll ever saw
//   this Session's walkthrough;
//   fails_when=only a step the Bridge's poll counted as watched notes the ownership, so the command's turn goes on
//   lowered after the change of hands;
//   seam=the Bridge's own hooks; dw go of this Session written as the owner file and a fresh heartbeat with no poll
//   before the next step, then the owner file of another session, seen by the next poll; no_claim=none beyond protects
test("the command's turn keeps the session's effort after another session's dw go, when no poll saw this Session's walkthrough", async ($, on) => {
  // Arrange: no walkthrough runs; the command's turn starts
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  await $.prompt.submit(commandPrompt('続き'))
  await h.setRunningTurn($, 'turn-1')
  const beforeGo = await sendStep($, { turnId: 'turn-1', effort: 'max' })
  // dw go of this Session, and the turn's next step before the Bridge's next poll
  h.writeFile(`${h.bridge}/owner`, 'sess-15\n')
  h.writeFile(`${h.home}/hud.alive`, String(Date.now() / 1000))
  const afterGo = await sendStep($, { turnId: 'turn-1', effort: 'max' })

  // Act: another session's dw go, seen by the Bridge's next poll
  h.writeFile(`${h.bridge}/owner`, 'sess-other\n')
  await h.clock.advance(1200)
  const afterChange = await sendStep($, { turnId: 'turn-1', effort: 'max' })

  // Assert
  expect([beforeGo?.effort, afterGo?.effort, afterChange?.effort]).toEqual(['medium', 'medium', 'max'])
})

// Value: protects=issue 181: the turn of /desktop-walkthrough starts unowned also when the end of the command's turn
//   before it never reached the Bridge: its steps before dw go go out at the walkthrough's effort, though that earlier
//   turn had found this Session owning a walkthrough, which has ended since;
//   fails_when=only the turn's end takes back the ownership a step noted, so a turn whose end failed leaves it to the
//   next command's turn, and the steps before dw go go out at the session's effort (issue 80's slow first steps);
//   seam=the Bridge's own hooks; the first turn's turn.complete refused by the test's bottom hook;
//   no_claim=what makes the engine fail a turn's end
test("the turn of /desktop-walkthrough sends its steps at medium after the end of the command's turn before it failed", async ($, on) => {
  // Arrange: a first command's turn owns a walkthrough; its end fails below the Bridge's hook, and the walkthrough ends
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  await $.prompt.submit(commandPrompt('一つ目'))
  await h.setRunningTurn($, 'turn-1')
  h.writeFile(`${h.bridge}/owner`, 'sess-15\n')
  h.writeFile(`${h.home}/hud.alive`, String(Date.now() / 1000))
  const owned = await sendStep($, { turnId: 'turn-1', effort: 'max' })
  h.completeBehavior.set(async () => {
    throw new Error("the turn's end failed")
  })
  const ended = await h.completeRunningTurn($, 'turn-1').then(
    () => 'resolved',
    () => 'rejected',
  )
  h.completeBehavior.set(undefined)
  h.files.delete(`${h.bridge}/owner`)
  h.files.delete(`${h.home}/hud.alive`)

  // Act: the next command's turn, before its dw go
  await $.prompt.submit(commandPrompt('二つ目'))
  await h.setRunningTurn($, 'turn-2')
  const sent = await sendStep($, { turnId: 'turn-2', effort: 'max' })

  // Assert
  expect(ended).toBe('rejected')
  expect([owned?.effort, sent?.effort]).toEqual(['medium', 'medium'])
})

// Value: protects=issue 181: after the user quit the HUD, the owner's next step keeps the session's effort also before
//   the Bridge's next poll: the step looks at the heartbeat itself;
//   fails_when=the watched path looks at the owner file alone, which a quit leaves, so the steps of up to 600 ms after
//   it go out lowered;
//   seam=the Bridge's own hooks; the heartbeat removed with no poll between the quit and the step;
//   no_claim=the HUD's own removal of its heartbeat (hud/HUD.swift)
test("the owner's step after the HUD was quit, before the Bridge's next poll, keeps the session's effort", async ($, on) => {
  // Arrange: this Session owns a walkthrough the Bridge has seen
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'turn-1')
  h.files.delete(`${h.home}/hud.alive`)
  h.writeFile(`${h.home}/hud-closed-by-user`, '')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'max' })

  // Assert
  expect(sent?.effort).toBe('max')
})

// Value (fourth review pass of /gstack-ship): protects=issue 181: a /desktop-walkthrough sent right after the HUD was
//   quit, before the Bridge's next poll, sends its first step at the walkthrough's effort as any other one does;
//   fails_when=the watched path has a rule of its own for a Session without a HUD: the command's first step goes out at
//   the session's effort (issue 80's slow first step);
//   why_new=the case above has an ordinary turn; seam=the Bridge's own hooks; no_claim=how fast a person can do both
test("the first step of a /desktop-walkthrough sent before the Bridge saw the HUD quit goes out at the walkthrough's effort", async ($, on) => {
  // Arrange: this Session owned a walkthrough the Bridge has seen, and its HUD was quit since
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.files.delete(`${h.home}/hud.alive`)
  h.writeFile(`${h.home}/hud-closed-by-user`, '')

  // Act
  await $.prompt.submit(commandPrompt('続き'))
  await h.setRunningTurn($, 'turn-1')
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'max' })

  // Assert
  expect(sent?.effort).toBe('medium')
})

// Value: protects=issue 80: dw effort session holds for the command's own turn too;
//   fails_when=the new path lowers without reading the setting;
//   seam=the Bridge's own hooks, the agent-effort file a walkthrough before this one left; no_claim=none beyond protects
test("dw effort session leaves the steps of the command's turn at the session's effort", async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  h.writeFile(`${h.home}/agent-effort`, 'session\n')
  await $.prompt.submit({
    text: '/desktop-walkthrough 続き',
    command: { name: 'desktop-walkthrough', args: '続き' },
  } as never)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'max' })

  // Assert
  expect(sent?.effort).toBe('max')
})

// Value: protects=issue 80: in the turn that /desktop-walkthrough started, a step with a numeric effort keeps it, and a
//   step with none reaches the model with none;
//   fails_when=the hook rewrites every step of that turn, which gives a step without effort an effort field it did not
//   have;
//   why_new=the test of such steps runs after the Bridge's look, which takes the other branch of the hook; this branch
//   has a rewrite of its own;
//   seam=none (the Bridge's own hooks, the command submitted as the engine submits a slash command, no owner file);
//   no_claim=none beyond protects
test("a step with a numeric effort or none, in the turn that /desktop-walkthrough started, reaches the model as it came", async ($, on) => {
  // Arrange: no walkthrough is owned, and the turn of the command runs
  const harness = await setupBridgeHarness($, on)
  harness.files.delete(`${harness.bridge}/owner`)
  await $.prompt.submit({
    text: '/desktop-walkthrough dw note の仕組みを説明して',
    command: { name: 'desktop-walkthrough', args: 'dw note の仕組みを説明して' },
  } as never)
  await harness.setRunningTurn($, 'turn-1')

  // Act
  const numeric = await sendStep($, { turnId: 'turn-1', effort: 3 })
  const absent = await sendStep($, { turnId: 'turn-1' })

  // Assert
  expect(numeric?.effort).toBe(3)
  expect(absent).toBeDefined()
  expect(absent !== undefined && 'effort' in absent).toBe(false)
})

// Value: protects=issue 80: an ordinary prompt keeps the Session's effort once the walkthrough's HUD is gone, though
//   bridge/owner still names this Session: the user quit the HUD from its settings, which leaves the owner file;
//   fails_when=a step is lowered for the owner file alone, with no HUD running;
//   seam=the Bridge's own hooks, the owner file left in place, the heartbeat file gone and hud-closed-by-user there;
//   no_claim=when the HUD removes its heartbeat, or how long a heartbeat that stopped still counts (HUD_STALE_MS)
test("an ordinary prompt keeps the session's effort after the user quit the HUD, though the owner file names the session", async ($, on) => {
  // Arrange: a walkthrough of this Session whose HUD is gone and marked as closed by the user
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.home}/hud.alive`)
  h.writeFile(`${h.home}/hud-closed-by-user`, '')
  await h.clock.advance(1800)
  await $.prompt.submit({ text: 'この関数を直して' } as never)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'max' })

  // Assert
  expect(sent?.effort).toBe('max')
})

// Value: protects=issue 80: every later turn keeps the Session's effort when the HUD ended with its owner process and
//   the Session goes on under the same id, with bridge/owner still naming it;
//   fails_when=the owner file alone lowers a step, turn after turn, until some dw end or dw go;
//   seam=the Bridge's own hooks, the owner file left in place, no heartbeat for a minute; no_claim=none beyond protects
test("each turn keeps the session's effort after the HUD ended with its owner, though the owner file names the session", async ($, on) => {
  // Arrange: bridge/owner still names this Session, and no HUD has written a heartbeat for a minute
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.home}/hud.alive`)
  await h.clock.advance(60000)
  await $.prompt.submit({ text: 'リファクタリングを続けて' } as never)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const first = await sendStep($, { turnId: 'turn-1', effort: 'max' })
  await h.completeRunningTurn($, 'turn-1')
  await $.prompt.submit({ text: '次のファイルも' } as never)
  await h.setRunningTurn($, 'turn-2')
  const second = await sendStep($, { turnId: 'turn-2', effort: 'max' })

  // Assert
  expect([first?.effort, second?.effort]).toEqual(['max', 'max'])
})

// Value: protects=issue 80: a crashed HUD leaves hud.alive behind; once it is stale, the owner file alone lowers no
//   step, as when the file is gone;
//   fails_when=the look at the HUD checks that hud.alive exists, not its age: after a crash every turn of the owner's
//   Session goes out at medium;
//   why_new=the two tests above delete hud.alive; a crash leaves it stale (a quit removes it);
//   seam=none (the Bridge's own hooks, a heartbeat written 20 s ago, bridge/owner naming this Session);
//   no_claim=how old a heartbeat may be before it counts as stale (HUD_STALE_MS), and what ends a HUD
test("an ordinary prompt keeps the session's effort once the HUD's heartbeat is stale, though the owner file names the session", async ($, on) => {
  // Arrange: the Bridge has seen the HUD of this Session; then the HUD crashes and its heartbeat file stays, 20 s old
  const staleHeartbeatAgeMs = 20_000
  const harness = await setupBridgeHarness($, on)
  await harness.clock.advance(600)
  harness.writeFile(`${harness.home}/hud.alive`, '0', Date.now() - staleHeartbeatAgeMs)
  await harness.clock.advance(600)
  await $.prompt.submit({ text: 'この関数を直して' } as never)
  await harness.setRunningTurn($, 'turn-1')

  // Act
  const sent = await sendStep($, { turnId: 'turn-1', effort: 'max' })

  // Assert
  expect(sent?.effort).toBe('max')
})

// Value: protects=issue 80: the mark of /desktop-walkthrough belongs to the turn that command starts: when the command
//   is typed over a running turn and starts none of its own, the next ordinary prompt's turn keeps the Session's effort;
//   fails_when=the mark set at the command's submission waits for whichever turn starts next;
//   seam=the Bridge's own hooks, the command submitted with the running turn's id as the engine submits a prompt typed
//   during a turn, no owner file; no_claim=what the engine does with a slash command typed during a turn
test("a prompt after /desktop-walkthrough clear typed over a running turn keeps the session's effort", async ($, on) => {
  // Arrange: no walkthrough is owned, and the command is typed while turn-1 runs
  const h = await setupBridgeHarness($, on)
  h.files.delete(`${h.bridge}/owner`)
  await $.prompt.submit({ text: 'この関数を直して' } as never)
  await h.setRunningTurn($, 'turn-1')
  await $.prompt.submit({
    text: '/desktop-walkthrough clear',
    command: { name: 'desktop-walkthrough', args: 'clear' },
    turnId: 'turn-1',
  } as never)
  await h.completeRunningTurn($, 'turn-1')
  await $.prompt.submit({ text: '続けて' } as never)
  await h.setRunningTurn($, 'turn-2')

  // Act
  const sent = await sendStep($, { turnId: 'turn-2', effort: 'max' })

  // Assert
  expect(sent?.effort).toBe('max')
})

// Value: protects=issue 80: a step with a numeric effort keeps its number, and a step with none reaches the model with
//   none (a model without levels is sent no level);
//   fails_when=the hook gives such a step the setting's level, or adds an effort field the step did not have;
//   seam=the Bridge's own hooks; no_claim=none beyond protects
test("the owner's step with a numeric effort or none reaches the model as it came", async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'turn-1')

  // Act
  const numeric = await sendStep($, { turnId: 'turn-1', effort: 3 })
  const absent = await sendStep($, { turnId: 'turn-1' })

  // Assert
  expect(numeric?.effort).toBe(3)
  expect(absent).toBeDefined()
  expect(absent !== undefined && 'effort' in absent).toBe(false)
})

// Value: protects=issue 80: the setting only lowers: the owner's step below it keeps its own level;
//   fails_when=a step at low is raised to medium;
//   seam=the Bridge's own hooks; no_claim=none beyond protects
test("the owner's step already below the chosen effort keeps its own level", async ($, on) => {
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
test("an unknown word in the effort file sends the owner's step at medium", async ($, on) => {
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

// Value: protects=issue 113: nothing is masked on the HUD. A Prompt sent from the HUD's Input box is in the
//   feed as it was typed. A tool call does not write that command onto the bar (issue 124): status.txt stays;
//   fails_when=pushFeed puts the text through a masker (the feed shows `•••`), or tool.call writes status.txt;
//   no_claim=the Rows of the Mirror (hooks/mirror.test.ts) and a Handout, which stops on such a value
//   (scripts/handout-check)
test('the feed shows a token as it is, and a tool call leaves status.txt unchanged', async ($, on) => {
  // Arrange: this session owns a walkthrough, a turn runs, and the bar already has a sentence
  const h = await setupBridgeHarness($, on)
  await h.setRunningTurn($, 'turn-1')
  await h.clock.advance(600)
  h.writeFile(`${h.home}/status.txt`, 'A', 1_700_000_000_000)
  const seeded = h.files.get(`${h.home}/status.txt`)

  // Act: a command with a token in it, then a Prompt from the HUD with the same token
  await $.tool.call({
    tool: 'Bash',
    command: `gh api user -H 'Authorization: Bearer ${GITHUB_TOKEN}'`,
  } as never)
  h.appendFile(`${h.bridge}/inbox.jsonl`, `${JSON.stringify({ text: `the key is ${GITHUB_TOKEN}` })}\n`)
  await h.clock.advance(700)

  // Assert
  expect(h.files.get(`${h.home}/status.txt`)).toEqual(seeded)
  const fromHud = (h.readFile(`${h.bridge}/feed.jsonl`) ?? '')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => (JSON.parse(line) as { text: string }).text)
  expect(fromHud).toEqual([`✉️ HUDから送信: the key is ${GITHUB_TOKEN}`])
})

/**
 * Put a list of rule files and their texts where the Bridge reads them: `scripts/rules` of the plugin's folder,
 * one file of the plugin and one under the home folder (`/virtual` in the harness).
 */
function writeRuleFiles(h: TestHarness) {
  h.writePluginFile(
    'scripts/rules',
    [
      '# The rule files of a walkthrough',
      'skill        SKILL.md',
      'notes        ~/.config/desktop-walkthrough/notes.md',
      '',
    ].join('\n'),
  )
  h.writePluginFile('SKILL.md', '# Desktop Walkthrough\n')
  h.writeFile('/virtual/.config/desktop-walkthrough/notes.md', '# Notes\n')
}

/**
 * `bridge/rules.json` as the Bridge left it, without the time it was written, the id of the appended row and the folder
 * the Bridge was loaded from ({@link rulesFolderOf}).
 */
function rulesRecordOf(h: TestHarness) {
  const text = h.readFile(`${h.bridge}/rules.json`)
  if (text === undefined) return undefined
  const { at: _at, row: _row, root: _root, ...record } = JSON.parse(text) as Record<string, unknown>
  return record
}

/** The plugin's folder that `bridge/rules.json` names, or undefined when it names none. */
function rulesFolderOf(h: TestHarness): string | undefined {
  return (JSON.parse(h.readFile(`${h.bridge}/rules.json`) ?? '{}') as { root?: string }).root
}

/** The reason a tool call was refused with, or undefined for a call that ran. */
function refusalOf(result: unknown): string | undefined {
  return (result as { deny?: string } | undefined)?.deny
}

/** The line a command that acts is answered with while the rules message waits for a request. */
const RULES_HANDED_LINE =
  'desktop-walkthrough: the plugin has just handed you the rules of this walkthrough (the next message). Read them, then run this command again.'

// Value: protects=issue 101: the rules of a walkthrough reach the agent without the agent choosing to read them.
//   Right after the call that ran dw start, the Bridge appends one message that holds every rule file of Claude
//   Code whole, and records the hand-over;
//   fails_when=the Bridge skips or cuts a file, appends no message after dw start or leaves no record.
//   seam=the Bridge's own hooks: tool.call raised as the engine raises it, session.append and the files are the
//   test's bottom hooks;
//   no_claim=that the model follows the rules (scripts/rules-live-check asks a real model)
test('right after dw start the session is handed every rule file as one message', async ($, on) => {
  // Arrange: this session owns a running HUD and was handed nothing yet
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)

  // Act
  const started = await $.tool.call({ tool: 'Bash', command: '$DW start --name demo' } as never)

  // Assert
  expect(refusalOf(started)).toBeUndefined()
  expect(h.appended).toEqual([
    [
      `[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin in ${PLUGIN_FOLDER}. They are in force now. Every rule file is in this message: read none of them again.`,
      '===== skill: SKILL.md =====\n# Desktop Walkthrough\n',
      '===== notes: ~/.config/desktop-walkthrough/notes.md =====\n# Notes\n',
      '[desktop-walkthrough] End of the rules: 2 files.',
    ].join('\n\n'),
  ])
  expect(rulesRecordOf(h)).toEqual({
    session: 'sess-15',
    state: 'handed',
    why: 'start',
    files: [
      { name: 'skill', chars: 22 },
      { name: 'notes', chars: 8 },
    ],
    missing: [],
  })
})

// Value: protects=issue 223: the Rules message names the dw of the folder this Bridge was loaded from. The folder changes
//   with every version, and after a compaction this message is what the agent knows of it;
//   fails_when=the message leaves ${CLAUDE_PLUGIN_ROOT} for the agent to guess, at one mention or another, or names no
//   folder; seam=the test's plugin files, one of which names the folder twice;
//   no_claim=which folder Claude Code loads (scripts/plugin-check reads it from a real session)
test("the rules name dw by the plugin's own folder, not by a variable the agent would have to fill in", async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.writePluginFile('SKILL.md', '`DW` is `${CLAUDE_PLUGIN_ROOT}/scripts/dw`, guides are in `${CLAUDE_PLUGIN_ROOT}/references/`.\n')

  // Act
  await $.tool.call({ tool: 'Bash', command: '$DW start --name demo' } as never)

  // Assert
  const folder = rulesFolderOf(h)
  expect(folder).toMatch(/^\/.+[^/]$/)
  expect(h.appended[0]).toContain(`\`DW\` is \`${folder}/scripts/dw\`, guides are in \`${folder}/references/\`.`)
  expect(h.appended[0]).not.toContain('CLAUDE_PLUGIN_ROOT')
})

// Value: protects=issue 223: bridge/state.json names the folder this Bridge was loaded from, as the record of its own
//   hand-over does: by the two dw go tells the rules that are in force from an earlier version's, whichever version's dw
//   the agent calls; fails_when=the state names no folder or another one, so dw go promises a message that never comes, or
//   says that the older rules are in force; no_claim=the line dw go prints (packages/dw)
test("the Bridge's state names the same folder as the record of the rules it handed over", async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)

  // Act
  await $.tool.call({ tool: 'Bash', command: '$DW start --name demo' } as never)
  await h.clock.advance(600)

  // Assert
  const state = JSON.parse(h.readFile(`${h.bridge}/state.json`) ?? '{}') as { root?: string }
  expect(state.root).toMatch(/^\/.+[^/]$/)
  expect(state.root).toBe(rulesFolderOf(h))
})

// Value: protects=issue 223: a session whose Bridge comes from another version's folder than the rules it was handed
//   (after /reload-plugins, or resumed after an update) is handed the rules of the new version before it acts, so its
//   manual, its dw and its Bridge are one version. A reload of the same version hands nothing over again;
//   fails_when=the older rules, with the older dw, stay in force under the newer Bridge (also those of a version from
//   before issue 223, whose record names no folder), or every reload appends the rules again (over 100,000 characters);
//   why_new=the record's session and row are the same in both, and no other case has a second folder;
//   seam=the folder in bridge/rules.json, and session.start, which resets the Bridge as a reload does;
//   no_claim=that a resumed conversation keeps its session id (its documentation says so)
test('a Bridge of another version hands its own rules over, a reloaded one of the same version does not', async ($, on) => {
  // Arrange: a walkthrough whose rules this Bridge handed over, carried by a request
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  await $.tool.call({ tool: 'Bash', command: '$DW start --name demo' } as never)
  await sendStep($, { turnId: 'turn-1' })

  // Act: the same version is loaded again, and the agent acts; then the record is an older version's, as after an
  // update, and the agent acts after the load of this one
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  const sameVersion = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  const handOversOfOneVersion = h.appended.length
  const own = rulesFolderOf(h)
  const older = '/virtual/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.21.1'
  h.writeFile(`${h.bridge}/rules.json`, (h.readFile(`${h.bridge}/rules.json`) ?? '').replace(own ?? 'no folder', older))
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  const nextVersion = await $.tool.call({ tool: 'Bash', command: '$DW front w-43' } as never)
  const ofThisVersion = JSON.parse(h.readFile(`${h.bridge}/rules.json`) ?? '{}') as Record<string, unknown>
  h.writeFile(`${h.bridge}/rules.json`, JSON.stringify({ ...ofThisVersion, state: 'in force', root: undefined }))
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  const afterNoFolder = await $.tool.call({ tool: 'Bash', command: '$DW front w-44' } as never)

  // Assert
  expect(refusalOf(sameVersion)).toBeUndefined()
  expect(handOversOfOneVersion).toBe(1)
  expect(refusalOf(nextVersion)).toBe(RULES_HANDED_LINE)
  expect(refusalOf(afterNoFolder)).toBe(RULES_HANDED_LINE)
  expect(h.appended.length).toBe(3)
  expect(rulesFolderOf(h)).toBe(own)
  expect(h.ran).toEqual(['$DW start --name demo', '$DW front w-42'])
})

// Value: protects=issue 223: after an update, a rewind to a point before this version's Rules message leaves another
//   version's message as the last one in the conversation, and the agent is handed this version's rules again;
//   fails_when=the other message, which has the same name, passes for this version's, or this version's own message from
//   before the other one does (a version that was left and came back), so the agent goes on with the other manual and dw
//   under this Bridge, also when the other folder's name begins with this one's and a dot; why_new=the rewind of the case below leaves no message at all;
//   seam=the Bridge's own turn.start hook; the conversation the Bridge asks about its row is the test's bottom hook;
//   no_claim=that the engine leaves a cut row out of that read (its documentation says so)
test("after a rewind another version's rules in the conversation do not pass for this version's", async ($, on) => {
  // Arrange: a walkthrough whose rules this version handed over a second time, after another version's
  const h = await setupBridgeHarness($, on)
  writeRuleFiles(h)

  // Act: the rewind cuts the conversation after the other version's message, and the next turn begins
  h.conversation.length = 0
  h.conversation.push(
    {
      uuid: 'row-of-the-first-time',
      name: 'desktop-walkthrough.rules',
      text: `[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin in ${PLUGIN_FOLDER}. They are in force now.`,
      isWaiting: false,
    },
    {
      uuid: 'row-of-another-version',
      name: 'desktop-walkthrough.rules',
      text: `[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin in ${PLUGIN_FOLDER}.v2. They are in force now.`,
      isWaiting: false,
    },
    { uuid: 'reply-1', text: 'a reply', isWaiting: false },
  )
  await h.setRunningTurn($, 'turn-1')

  // Assert
  expect(h.appended.length).toBe(1)
  expect(rulesRecordOf(h)).toMatchObject({ state: 'handed', why: 'lost' })
})

// Value: protects=the first request after dw start carries both the Rules message and the queued Prompt.
//   fails_when=the Bridge skips or repeats the Prompt, or its arrival lets an action run before that request.
//   no_claim=when the real engine sends the next request.
test('dw start hands over the rules and a queued Mirror Prompt once before the first action', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.files.delete(`${h.bridge}/owner`)
  await h.setRunningTurn($, 'turn-1')
  h.toolRunBehavior.set(async () => {
    // The HUD accepts a Prompt before the Bridge first checks the inbox.
    h.writeFile(`${h.bridge}/inbox.offset`, '0\n')
    h.writeFile(`${h.bridge}/owner`, 'sess-15\n')
    h.appendFile(`${h.bridge}/inbox.jsonl`, '{"text":"Show the layout"}\n')
    return { result: 'started' }
  })

  // Act
  await $.tool.call({ tool: 'Bash', command: '$DW start --name demo' } as never)
  h.toolRunBehavior.set(undefined)
  await h.clock.advance(600)
  await h.clock.advance(100)
  const held = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  await sendStep($, { turnId: 'turn-1' })
  await h.clock.advance(100)
  await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect(h.appended).toHaveLength(2)
  expect(h.conversation[0]).toMatchObject({ name: 'desktop-walkthrough.rules', isWaiting: false })
  expect(h.conversation[1]).toMatchObject({
    text: 'The user sent this message from the HUD while you were working:\nShow the layout',
    isWaiting: false,
  })
  expect(h.submitted).toEqual([])
  expect(refusalOf(held)).toBe(RULES_HANDED_LINE)
  expect(h.ran).toEqual(['$DW start --name demo', '$DW front w-42'])
})

// Value: protects=issue 101: no command acts on another app before the model was sent the rules. The first such
//   command hands them over and is refused, a second one in the same response is refused without a second
//   hand-over, and after the model's next request the command runs;
//   fails_when=a click or a key runs while the rules are only on their way, the rules are appended once per
//   refused command (over 100,000 characters each), or the command stays refused after the request that carried them;
//   seam=the Bridge's own hooks: tool.call and turn.step raised as the engine raises them; the conversation the
//   Bridge asks about its row is the test's bottom hook;
//   no_claim=that the engine stores an appended row where a request carries it (its documentation says so, and
//   scripts/rules-live-check shows it on a real session)
test('a command that acts is refused until the model was sent the rules, and they are handed over once', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)

  // Act: two commands of one response, then the model's next request, then the first command again
  const first = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  const second = await $.tool.call({ tool: 'Bash', command: '$DW press cmd+s --in w-42' } as never)
  const handOvers = h.appended.length
  const stateBeforeRequest = rulesRecordOf(h)?.state
  await sendStep($, { turnId: 'turn-1' })
  const again = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect([refusalOf(first), refusalOf(second)]).toEqual([RULES_HANDED_LINE, RULES_HANDED_LINE])
  expect(handOvers).toBe(1)
  expect(stateBeforeRequest).toBe('handed')
  expect(refusalOf(again)).toBeUndefined()
  expect(rulesRecordOf(h)?.state).toBe('in force')
  expect(h.appended.length).toBe(1)
  expect(h.ran).toEqual(['$DW front w-42'])
})

// Value: protects=issue 103, a click whose executable defaults to a path waits for the rules and typing;
//   fails_when=the final path component hides the variable expansion from either decision;
//   no_claim=the value of AD in a real shell. The test engine only records the command.
test('a click with an agent-desktop path default waits for the rules and the end of typing', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  const command = '${AD:-/opt/homebrew/bin/agent-desktop} click @e1'

  // Act
  const first = await $.tool.call({ tool: 'Bash', command } as never)
  await sendStep($, { turnId: 'turn-1' })
  h.writeFile(`${h.home}/typing`, '1')
  const retry = $.tool.call({ tool: 'Bash', command } as never)
  await h.clock.advance(600)
  const whileTyping = [...h.ran]
  h.files.delete(`${h.home}/typing`)
  await h.clock.advance(500)
  const result = await retry

  // Assert
  expect(refusalOf(first)).toBe(RULES_HANDED_LINE)
  expect(whileTyping).toEqual([])
  expect(refusalOf(result)).toBeUndefined()
  expect(h.ran).toEqual([command])
})

// Value: protects=issue 101: the rules are in force only once the conversation holds the message, not once some
//   request went out. The engine may hold an appended row back for a later request (a result that takes no folded
//   text), and a subagent's request carries its own conversation;
//   fails_when=the Bridge takes "a request was sent" for "the model has the rules" and lets a click run in the
//   response to a request that carried none (the outside review of the pull request found exactly that);
//   seam=the Bridge's own tool.call hook; the test's conversation keeps the row waiting through a subagent's
//   request and through a request the engine holds the row back from;
//   no_claim=when the real engine holds a row back
test('a request that did not carry the rules leaves the commands held, the one that carries them lets them run', async ($, on) => {
  // Arrange: the rules were appended and wait for a request
  const h = await setupBridgeHarness($, on, { rules: 'handed' })

  // Act: a subagent's request; a request of the main loop that the row is held back from; then one that carries it
  await sendStep($, { turnId: 'turn-1', agentId: 'agent-1' })
  const afterSubagent = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  h.holdBackAppends(true)
  await sendStep($, { turnId: 'turn-1' })
  const afterHeldBack = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  h.holdBackAppends(false)
  await sendStep($, { turnId: 'turn-1' })
  const afterCarried = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect([refusalOf(afterSubagent), refusalOf(afterHeldBack), refusalOf(afterCarried)]).toEqual([
    RULES_HANDED_LINE,
    RULES_HANDED_LINE,
    undefined,
  ])
  expect(h.appended).toEqual([])
  expect(h.ran).toEqual(['$DW front w-42'])
})

// Value: protects=issue 101: bridge/rules.json, which dw rules shows, says "in force" once a request carried the
//   rules, also when that request was the turn's last and no command that acts came after it;
//   fails_when=the record on file stays "handed" until the next command that acts (dw rules would say the rules
//   still wait while the model has them: a real session showed exactly that), or a turn's end hands anything over;
//   seam=the Bridge's own tool.call and turn.complete hooks; the conversation the Bridge asks about its row is the
//   test's bottom hook;
//   no_claim=what dw rules prints for each state (packages/dw)
test("a turn that ends after the request that carried the rules leaves the record on file in force", async ($, on) => {
  // Arrange: the session starts a walkthrough and is handed the rules
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  await $.tool.call({ tool: 'Bash', command: '$DW start --name demo' } as never)
  const whileWaiting = rulesRecordOf(h)?.state

  // Act: the model's next request carries the rules and is the turn's last
  await sendStep($, { turnId: 'turn-1' })
  await $.turn.complete({ turnId: 'turn-1', answer: '' } as never)

  // Assert
  expect(whileWaiting).toBe('handed')
  expect(rulesRecordOf(h)?.state).toBe('in force')
  expect(h.appended).toHaveLength(1)
})

// Value: protects=issue 101: a walkthrough starts in a call of its own. A call that starts one and acts in one go
//   would act before the session owns the HUD, so before anyone could hand it the rules: it is refused whole, also
//   when the start stands behind a program that runs another (command, env, bash -c);
//   fails_when=`dw start … && dw front …` runs (the first action of a walkthrough happens without the rules),
//   `command "$DW" start … && "$DW" front …` slips through because its first word is not dw, or the same call
//   runs when a subagent makes it (the outside review of the pull request ran both);
//   seam=the Bridge's own tool.call hook, in a session that owns nothing yet;
//   no_claim=a start inside a script file the hook cannot read
test('a call that starts a walkthrough and acts in one go is refused, also before the session owns a HUD', async ($, on) => {
  // Arrange: the HUD on screen belongs to another session
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  h.writeFile(`${h.bridge}/owner`, 'sess-other\n')

  // Act
  const go = await $.tool.call({ tool: 'Bash', command: '$DW go demo && $DW front w-42' } as never)
  const chained = await $.tool.call({ tool: 'Bash', command: '$DW start --name demo && $DW front w-42' } as never)
  const wrapped = await $.tool.call({
    tool: 'Bash',
    command: 'command "$DW" start --name demo && "$DW" front Safari',
  } as never)
  // A subagent's call would make its session the owner and act in one go: no rule could hold the action either
  const fromSubagent = await $.tool.call({
    tool: 'Bash',
    command: '$DW start --name demo && $DW front w-42',
    agentId: 'agent-1',
  } as never)
  const subagentStartAlone = await $.tool.call({ tool: 'Bash', command: '$DW start --name demo', agentId: 'agent-1' } as never)
  // Issue 265: the same in a script that the call writes and runs, and in a note that nothing runs
  const script = "<<'EOF'\ndw go demo\ndw front w-42\nEOF\nbash demo.sh > out.txt"
  const written = await $.tool.call({ tool: 'Bash', command: `cat > demo.sh ${script}` } as never)
  const note = await $.tool.call({ tool: 'Bash', command: `cat > notes.md ${script}` } as never)

  // Assert
  expect(refusalOf(written)).toBe(
    'desktop-walkthrough: start the walkthrough in a call of its own (the plugin hands you its rules right after it), then act. The start stands in a file this call writes. When nothing starts for real (a test, a note), write the file in one call and use it in the next. A script that starts a walkthrough and acts gets no rules: run dw go by itself.',
  )
  expect(refusalOf(note)).toBe(undefined)
  expect(refusalOf(go)).toBe(refusalOf(chained))
  expect([refusalOf(chained), refusalOf(wrapped), refusalOf(fromSubagent), refusalOf(subagentStartAlone)]).toEqual([
    'desktop-walkthrough: start the walkthrough in a call of its own (the plugin hands you its rules right after it), then act.',
    'desktop-walkthrough: start the walkthrough in a call of its own (the plugin hands you its rules right after it), then act.',
    'desktop-walkthrough: start the walkthrough in a call of its own (the plugin hands you its rules right after it), then act.',
    undefined,
  ])
  expect(h.appended).toEqual([])
})

// Value: protects=issue 101: the rules hold only what acts on another app. A line for the bar, a page, a Note and
//   the commands that end a walkthrough run while the rules are still on their way, so a walkthrough can always
//   be closed and the person always sees what happens;
//   fails_when=dw say, dw explain, dw end or dw clear is refused for the rules;
//   seam=the Bridge's own tool.call hook;
//   no_claim=which commands act (hooks/rules.test.ts lists them)
test('a line for the bar, a page and the end of a walkthrough are never held for the rules', async ($, on) => {
  // Arrange: the rules were appended, the model was not sent them yet
  const h = await setupBridgeHarness($, on, { rules: 'handed' })
  const commands = ['$DW say "ルールを読んでいます"', '$DW explain page.md', '$DW note answer.md --keep', '$DW end', '$DW clear']

  // Act
  const refusals: (string | undefined)[] = []
  for (const command of commands) refusals.push(refusalOf(await $.tool.call({ tool: 'Bash', command } as never)))

  // Assert
  expect(refusals).toEqual([undefined, undefined, undefined, undefined, undefined])
  expect(h.appended).toEqual([])
  expect(h.ran).toEqual(commands)
})

// Value: protects=issue 101: whichever agent acts in a walkthrough holds its rules. A subagent's conversation is
//   never handed them (and ⏹ Stop does not reach it), so its command that acts on another app is refused and the
//   step goes back to the main conversation; what only shows something, and a subagent's other work, runs;
//   fails_when=a subagent of the walkthrough's session clicks or types with no rules (the outside review of the
//   pull request), or every command of a subagent is refused;
//   seam=the Bridge's own tool.call hook, with an agent id on the call;
//   no_claim=a fork that inherits the main conversation: it is refused the same way
test("a subagent's command that acts in the walkthrough is refused, its other commands run", async ($, on) => {
  // Arrange: the walkthrough's rules are in force in the main conversation
  const h = await setupBridgeHarness($, on)

  // Act
  const acting = await $.tool.call({ tool: 'Bash', command: '$DW front w-42', agentId: 'agent-1' } as never)
  const others = [
    await $.tool.call({ tool: 'Bash', command: 'git status', agentId: 'agent-1' } as never),
    await $.tool.call({ tool: 'Bash', command: '$DW say "コードを読んでいます"', agentId: 'agent-1' } as never),
    await $.tool.call({ tool: 'Read', file_path: '/virtual/app.ts', agentId: 'agent-1' } as never),
  ]

  // Assert
  expect(refusalOf(acting)).toBe(
    'desktop-walkthrough: a subagent does not hold the rules of this walkthrough, so it may not act on another app. Hand this step back to the main conversation.',
  )
  expect(others.map(refusalOf)).toEqual([undefined, undefined, undefined])
  expect(h.appended).toEqual([])
  expect(h.ran).toEqual(['git status', '$DW say "コードを読んでいます"', 'Read'])
})

// Value: protects=issue 101: a session that owns no walkthrough is left alone: nothing is refused and nothing is
//   appended to a conversation that runs no walkthrough, for its main loop and for its subagents;
//   fails_when=every Claude Code session on this Mac is handed over 100,000 characters of rules, or a session
//   that only uses agent-desktop for something else has its commands refused;
//   seam=the Bridge's own tool.call and turn.start hooks, with another session's id in bridge/owner;
//   no_claim=what the owner's own hooks do (the tests above)
test('a session that owns no walkthrough is neither held nor handed the rules', async ($, on) => {
  // Arrange: another session owns the HUD
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.writeFile(`${h.bridge}/owner`, 'sess-other\n')

  // Act
  const fromMain = await $.tool.call({ tool: 'Bash', command: 'agent-desktop click @e1' } as never)
  const fromSubagent = await $.tool.call({ tool: 'Bash', command: '$DW front w-42', agentId: 'agent-1' } as never)
  await h.setRunningTurn($, 'turn-1')

  // Assert
  expect([refusalOf(fromMain), refusalOf(fromSubagent)]).toEqual([undefined, undefined])
  expect(h.appended).toEqual([])
  expect(rulesRecordOf(h)).toBeUndefined()
  expect(h.ran).toEqual(['agent-desktop click @e1', '$DW front w-42'])
})

// Value: protects=issue 101: the rules follow the walkthrough, not the HUD. A session whose dw start made it the
//   owner while the HUD did not come up (or stopped answering) is handed the rules all the same, and its commands
//   that act wait for them;
//   fails_when=a HUD that failed to start leaves the agent with neither the rules nor the hold (the outside
//   review of the pull request);
//   seam=the Bridge's own tool.call hook, with a heartbeat file a minute old;
//   no_claim=why a HUD does not start (dw start says so)
test('with no HUD answering, the owner of the walkthrough is still handed the rules before it acts', async ($, on) => {
  // Arrange: the session owns the walkthrough, the HUD's heartbeat is a minute old
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.writeFile(`${h.home}/hud.alive`, '0', Date.now() - 60_000)

  // Act
  const acting = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect(refusalOf(acting)).toBe(RULES_HANDED_LINE)
  expect(h.appended.length).toBe(1)
})

// Value: protects=issue 101: a compacted conversation no longer holds the rules, so they are handed over again at
//   once, before the model's next request, and the commands that act wait for that request again;
//   fails_when=after a compaction the agent goes on without the rules (the record still says "in force"), or the
//   rules come only with the next acting command (one refused command each time);
//   seam=the Bridge's own session.compact hook; the engine's compaction is the test's bottom hook;
//   no_claim=when the engine compacts
test('after a compaction the rules are handed over again at once', async ($, on) => {
  // Arrange: a walkthrough under way, its rules in force
  const h = await setupBridgeHarness($, on)
  writeRuleFiles(h)

  // Act
  await ($.session.compact as unknown as (e: unknown) => Promise<unknown>)({
    trigger: 'auto',
    messages: [{ role: 'user', text: 'Show me how the login works.', toolUses: [] }],
  })
  // Read before any command: a Bridge that handed over only when a command asked would pass a later look
  const appendedByTheCompaction = h.appended.length
  const recordAfterTheCompaction = rulesRecordOf(h)?.why
  const acting = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect([appendedByTheCompaction, recordAfterTheCompaction]).toEqual([1, 'compaction'])
  expect(h.appended.map((message) => message.split('\n')[0])).toEqual([
    `[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin in ${PLUGIN_FOLDER}. They are in force now. Every rule file is in this message: read none of them again.`,
  ])
  expect(rulesRecordOf(h)).toEqual({
    session: 'sess-15',
    state: 'handed',
    why: 'compaction',
    files: [
      { name: 'skill', chars: 22 },
      { name: 'notes', chars: 8 },
    ],
    missing: [],
  })
  expect(refusalOf(acting)).toBe(RULES_HANDED_LINE)
})

// Value: protects=issue 101: the rules are handed over again only when the main conversation was really compacted.
//   A precompute installs nothing, a subagent compacts its own transcript, and a refused compaction changes nothing;
//   fails_when=each of these adds over 100,000 characters of rules to a conversation that still holds them;
//   seam=the Bridge's own session.compact hook;
//   no_claim=the engine's own rules for a precompute
test("a precompute, a subagent's compaction and a refused compaction leave the rules in force", async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  writeRuleFiles(h)
  const compact = $.session.compact as unknown as (e: unknown) => Promise<unknown>

  // Act
  const messages = [{ role: 'user', text: 'Show me how the login works.', toolUses: [] }]
  await compact({ trigger: 'precompute', messages })
  await compact({ trigger: 'auto', agentId: 'agent-1', messages })
  h.compactBehavior.set(async () => ({ skip: 'a PreCompact hook said no' }))
  await compact({ trigger: 'manual', messages })
  const acting = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect(h.appended).toEqual([])
  expect(rulesRecordOf(h)?.state).toBe('in force')
  expect(refusalOf(acting)).toBeUndefined()
  expect(h.ran).toEqual(['$DW front w-42'])
})

// Value: protects=issue 101: the record says what the Bridge did, the conversation says what it still holds. A
//   conversation that was rewound to a point before the hand-over (or restarted while the message still waited)
//   is handed the rules again when its next turn begins, and a conversation that still holds them is not: not at
//   a turn's start, and not for a second walkthrough of the same session;
//   fails_when=after a rewind the record still says "in force" and the agent acts without the rules, or every
//   turn and every dw start of a session appends the rules again (over 100,000 characters each time);
//   seam=the Bridge's own turn.start hook; the conversation the Bridge asks about its row is the test's bottom hook;
//   no_claim=that the engine leaves a cut row out of that read (its documentation says so)
test('a conversation that lost the rules is handed them again when its next turn begins, one that holds them is not', async ($, on) => {
  // Arrange: a walkthrough under way, its rules in force
  const h = await setupBridgeHarness($, on)
  writeRuleFiles(h)

  // Act: a turn begins with the message in the conversation and starts a second walkthrough; then a rewind cuts
  // the message out and the next turn begins
  await h.setRunningTurn($, 'turn-1')
  await $.tool.call({ tool: 'Bash', command: '$DW start --name second' } as never)
  await h.completeRunningTurn($, 'turn-1')
  const handOversWhileHeld = h.appended.length
  h.conversation.length = 0
  await h.setRunningTurn($, 'turn-2')

  // Assert
  expect(handOversWhileHeld).toBe(0)
  expect(h.appended.length).toBe(1)
  expect(rulesRecordOf(h)).toEqual({
    session: 'sess-15',
    state: 'handed',
    why: 'lost',
    files: [
      { name: 'skill', chars: 22 },
      { name: 'notes', chars: 8 },
    ],
    missing: [],
  })
})

// Value: protects=issue 101: a message the engine stored under a new id (it does so for a row sent after a restart)
//   is found again by its name, so a session that was restarted while its rules waited neither stays held for
//   ever nor gets the rules twice, also when an earlier version's message stands before it (issue 223);
//   fails_when=the Bridge trusts the id of its append alone: the read by that id is refused, the row counts as
//   lost and the rules are appended again, or the commands stay refused;
//   seam=the Bridge's own tool.call hook; the test's conversation holds the named row under another id than the
//   record's, with a response behind it;
//   no_claim=that a real engine renames the row (its documentation says so)
test('a rules message the engine stored under a new id is found by its name, and nothing is handed over twice', async ($, on) => {
  // Arrange: the record names the id of the append; the conversation holds the row under a new id, already carried
  const h = await setupBridgeHarness($, on, { rules: 'handed' })
  h.conversation.length = 0
  h.conversation.push(
    {
      uuid: 'row-of-an-earlier-version',
      name: 'desktop-walkthrough.rules',
      text: '[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin in /cache/desktop-walkthrough/0.21.1. They are in force now.',
      isWaiting: false,
    },
    {
      uuid: 'row-after-restart',
      name: 'desktop-walkthrough.rules',
      text: `[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin in ${PLUGIN_FOLDER}. They are in force now.`,
      isWaiting: false,
    },
    { uuid: 'reply-1', text: 'a reply', isWaiting: false },
  )

  // Act
  const acting = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect(refusalOf(acting)).toBeUndefined()
  expect(h.appended).toEqual([])
  expect(rulesRecordOf(h)?.state).toBe('in force')
  expect(h.ran).toEqual(['$DW front w-42'])
})

// Value: protects=issue 101: the rules are handed over once a session, and a hand-over to another session does not
//   count. A session that takes a walkthrough over is handed them itself;
//   fails_when=the record of the session that owned the HUD before lets this session act without the rules;
//   seam=the Bridge's own tool.call hook, with another session's record on file;
//   no_claim=what the other session's own Bridge does
test("another session's hand-over does not count: this session is handed the rules itself", async ($, on) => {
  // Arrange: the record names the session that owned the HUD before
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.writeFile(
    `${h.bridge}/rules.json`,
    '{"session":"sess-other","state":"in force","at":1,"why":"start","files":[],"missing":[]}\n',
  )

  // Act
  const acting = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect(refusalOf(acting)).toBe(RULES_HANDED_LINE)
  expect(h.appended.length).toBe(1)
  expect(rulesRecordOf(h)?.session).toBe('sess-15')
})

// Value: protects=issue 101: bridge/rules.json belongs to the session that owns the walkthrough. A session that
//   lost the walkthrough while its rules were on their way writes no record, so the new owner is handed the rules
//   itself;
//   fails_when=the record of a session that no longer owns the HUD says "handed" and the hand-over to the new
//   owner is then read wrongly (dw rules, dw start's rules line);
//   seam=the Bridge's own tool.call hook; the owner file changes inside the test's session.append hook, between
//   the append and the record;
//   no_claim=the new owner's own hand-over (its own Bridge)
test('a session that lost the walkthrough while the rules were on their way leaves no record', async ($, on) => {
  // Arrange: another session takes the walkthrough over while the message is appended
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.appendBehavior.set(async () => {
    h.writeFile(`${h.bridge}/owner`, 'sess-other\n')
    return undefined
  })

  // Act
  await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect(h.appended.length).toBe(1)
  expect(rulesRecordOf(h)).toBeUndefined()
})

// Value: protects=issue 101: a rule file that is gone does not stop a walkthrough. The others are handed over, the
//   message says which one is missing, and bridge/errors.txt says it too, so the HUD can show it;
//   fails_when=one missing file (the private notes of a fresh Mac) leaves the agent without any rule, or nobody
//   is told that a file is missing;
//   seam=the Bridge's own hooks; the missing file is absent from the test's files;
//   no_claim=dw doctor, which checks the list's paths before a walkthrough (packages/dw)
test('a rule file that is gone is named in the message and in errors.txt, and the others are handed over', async ($, on) => {
  // Arrange: the list names the notes, the file is not there
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.files.delete('/virtual/.config/desktop-walkthrough/notes.md')

  // Act
  await $.tool.call({ tool: 'Bash', command: '$DW start --name demo' } as never)

  // Assert
  expect(h.appended).toEqual([
    [
      `[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin in ${PLUGIN_FOLDER}. They are in force now. 1 rule file could not be read and is named below as missing (notes); every other rule file is in this message: read none of those again.`,
      '===== skill: SKILL.md =====\n# Desktop Walkthrough\n',
      '===== notes: ~/.config/desktop-walkthrough/notes.md is missing =====',
      '[desktop-walkthrough] End of the rules: 1 file.',
    ].join('\n\n'),
  ])
  expect(rulesRecordOf(h)?.missing).toEqual(['notes'])
  expect(h.readFile(`${h.bridge}/errors.txt`) ?? '').toContain('rules: not handed over, missing: notes (scripts/rules)')
})

// Value: protects=issue 101: a conversation that cannot be asked where the rules message stands (every read of it
//   fails) is handed the rules once, and its commands run after the main loop's next request: the Bridge then
//   counts requests instead of asking;
//   fails_when=a read that fails is taken for "the message is gone": every command that acts then hands the rules
//   over again (over 100,000 characters) and is refused, with no end (the outside review of the pull request ran
//   five such rounds), or the command runs before any request went out;
//   seam=the Bridge's own tool.call and turn.step hooks; the test's conversation refuses every read;
//   no_claim=a row the engine holds back from that request (only a conversation that answers can show it)
test('a conversation that cannot be asked is handed the rules once, and its commands run after the next request', async ($, on) => {
  // Arrange: no read of the conversation is answered
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.failConversationReads(true)

  // Act: two commands of one response, the model's next request, then the command again
  const first = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  const second = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  await sendStep($, { turnId: 'turn-1' })
  const afterRequest = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect([refusalOf(first), refusalOf(second), refusalOf(afterRequest)]).toEqual([
    RULES_HANDED_LINE,
    RULES_HANDED_LINE,
    undefined,
  ])
  expect(h.appended).toHaveLength(1)
  expect(rulesRecordOf(h)?.state).toBe('in force')
  expect(h.ran).toEqual(['$DW front w-42'])
})

// Value: protects=issue 101: the same when only the reads by a row's id fail and the row is still found by its
//   name: what stands after it cannot be read, so the Bridge counts requests there too;
//   fails_when=the row is taken to wait for ever and every command that acts stays refused, request after request
//   (the outside review of the pull request ran five);
//   seam=the Bridge's own tool.call and turn.step hooks; the test's conversation refuses each read by an id;
//   no_claim=why an engine would answer one kind of read and not the other
test('a conversation that answers by name alone lets the commands run after the next request', async ($, on) => {
  // Arrange: a read by a row's id is never answered
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.failConversationReads('by id')

  // Act
  const first = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  await sendStep($, { turnId: 'turn-1' })
  const afterRequest = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect([refusalOf(first), refusalOf(afterRequest)]).toEqual([RULES_HANDED_LINE, undefined])
  expect(h.appended).toHaveLength(1)
  expect(h.ran).toEqual(['$DW front w-42'])
})

// Value: protects=issue 101: a message that holds no rule file is no hand-over. When none of the list's files can
//   be read, the hand-over counts as failed and the agent is told so, as for any other failure;
//   fails_when=a message of two lines and no file puts the rules "in force" and every command acts (the outside
//   review of the pull request);
//   seam=the Bridge's own tool.call hook; the test's plugin folder holds the list and none of its files;
//   no_claim=a list of which some files are there (the test of a rule file that is gone)
test('a list of which no file can be read is a failed hand-over, not rules in force', async ($, on) => {
  // Arrange: the list is there, its files are not
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  h.writePluginFile('scripts/rules', 'skill SKILL.md\nhud references/hud.md\n')

  // Act
  const acting = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect(refusalOf(acting)).toBe(
    'desktop-walkthrough: the rules of this walkthrough could not be handed to you yet (no rule file of scripts/rules could be read). Run this command again.',
  )
  expect(h.appended).toEqual([])
  expect(rulesRecordOf(h)).toBeUndefined()
})

// Value: protects=issue 101: the rules follow the call that made the session the owner, not the call's arrival: on
//   a first start the session owns nothing until dw start has run;
//   fails_when=the hand-over is tried before the command ran (the session does not own the walkthrough yet, so
//   nothing is handed over and the model's next request has no rules): the test of a session that owns the
//   walkthrough beforehand would still pass (CodeRabbit on the pull request);
//   seam=the Bridge's own tool.call hook; the session becomes the owner while the command runs (the test's
//   tool.run hook writes bridge/owner, as dw start does);
//   no_claim=what dw start itself writes (packages/dw)
test('a session that owns nothing is handed the rules once its dw start has made it the owner', async ($, on) => {
  // Arrange: another session owns the HUD until this session's dw start runs
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.writeFile(`${h.bridge}/owner`, 'sess-other\n')
  let appendedBeforeTheCommandRan: number | undefined
  h.toolRunBehavior.set(async () => {
    appendedBeforeTheCommandRan = h.appended.length
    h.writeFile(`${h.bridge}/owner`, 'sess-15\n')
    return { result: 'started' }
  })

  // Act
  await $.tool.call({ tool: 'Bash', command: '$DW start --name demo' } as never)

  // Assert
  expect(appendedBeforeTheCommandRan).toBe(0)
  expect(h.appended).toHaveLength(1)
  expect(rulesRecordOf(h)).toMatchObject({ session: 'sess-15', state: 'handed', why: 'start' })
})

// Value: protects=issue 101: the line that tells the agent to read the rules itself counts only while the
//   conversation holds it. After a compaction took it away and the hand-over fails again, the agent is told again
//   before a command acts;
//   fails_when=a telling from before the compaction lets a command act in a conversation that holds neither the
//   rules nor the line (CodeRabbit on the pull request);
//   seam=the Bridge's own tool.call, turn.step and session.compact hooks; session.append refuses throughout;
//   no_claim=why the engine would refuse an append
test('after a compaction the agent is told again to read the rules itself before a command acts', async ($, on) => {
  // Arrange: three hand-overs failed, the agent was told, and a request carried the line
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.appendBehavior.set(async () => 'the conversation is busy')
  for (let attempt = 0; attempt < 3; attempt++) await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  await sendStep($, { turnId: 'turn-1' })
  const afterBeingTold = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Act: the conversation is compacted, and the hand-over after it fails too
  await ($.session.compact as unknown as (e: unknown) => Promise<unknown>)({
    trigger: 'auto',
    messages: [{ role: 'user', text: 'Show me how the login works.', toolUses: [] }],
  })
  const afterCompaction = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  await sendStep($, { turnId: 'turn-1' })
  const afterBeingToldAgain = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect([refusalOf(afterBeingTold), refusalOf(afterCompaction), refusalOf(afterBeingToldAgain)]).toEqual([
    undefined,
    `desktop-walkthrough: the plugin could not hand you the rules (session.append denied: the conversation is busy). Run "${PLUGIN_FOLDER}/scripts/dw" rules, then "${PLUGIN_FOLDER}/scripts/dw" rules <name> for each file it lists, then go on.`,
    undefined,
  ])
  expect(h.ran).toEqual(['$DW front w-42', '$DW front w-42'])
})

// Value: protects=issue 101: what stood in the way of a hand-over can be repaired: a walkthrough that begins counts
//   its failed hand-overs from none, so dw start hands the rules over again;
//   fails_when=three failures end every hand-over for the rest of the session, also after the cause is gone and
//   the walkthrough was started anew (CodeRabbit on the pull request);
//   seam=the Bridge's own tool.call hook; session.append refuses, then takes rows again;
//   no_claim=that the agent runs dw start again by itself
test('a walkthrough that is started again is handed the rules, also after three failed hand-overs', async ($, on) => {
  // Arrange: three hand-overs failed
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.appendBehavior.set(async () => 'the conversation is busy')
  for (let attempt = 0; attempt < 3; attempt++) await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Act: the engine takes rows again, and the walkthrough is started anew
  h.appendBehavior.set(undefined)
  await $.tool.call({ tool: 'Bash', command: '$DW start --name demo' } as never)
  const beforeTheRequest = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  await sendStep($, { turnId: 'turn-1' })
  const afterTheRequest = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect(h.appended).toHaveLength(1)
  expect([refusalOf(beforeTheRequest), refusalOf(afterTheRequest)]).toEqual([RULES_HANDED_LINE, undefined])
  expect(rulesRecordOf(h)?.state).toBe('in force')
  expect(h.ran).toEqual(['$DW start --name demo', '$DW front w-42'])
})

// Value: protects=issue 101: the hand-over is remembered by the Bridge itself, and bridge/rules.json is its copy.
//   When the copy cannot be written, the message is still handed over once, the commands run after the request
//   that carried it, and bridge/errors.txt says that the record is missing;
//   fails_when=a record that cannot be written makes the Bridge append the rules again at every command (over
//   100,000 characters each, without an end), as the outside review of the pull request found;
//   seam=the Bridge's own hooks; the test's file system refuses to write bridge/rules.json;
//   no_claim=a plugin loaded anew meanwhile (it finds no record and hands the rules over once more)
test('a record that cannot be written does not make the Bridge hand the rules over again', async ($, on) => {
  // Arrange: bridge/rules.json cannot be written
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.writeBlocker.set(async (path) => {
    if (path === `${h.bridge}/rules.json`) throw new Error('EISDIR: illegal operation on a directory')
  })

  // Act
  const first = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  const second = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  await sendStep($, { turnId: 'turn-1' })
  const third = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect([refusalOf(first), refusalOf(second), refusalOf(third)]).toEqual([RULES_HANDED_LINE, RULES_HANDED_LINE, undefined])
  expect(h.appended.length).toBe(1)
  // The reason in the line is the engine's own for a write that failed
  expect(h.readFile(`${h.bridge}/errors.txt`) ?? '').toContain('rules: the record could not be written (')
  expect(h.ran).toEqual(['$DW front w-42'])
})

// Value: protects=issue 101: a hand-over that fails does not lock a walkthrough. Each failure is said to the agent
//   and written to bridge/errors.txt, the next command tries again, and after the third failure the agent is told
//   to read the rules with dw rules; the commands run once a request of the model carried that line;
//   fails_when=a failed append is taken for a hand-over (the agent acts without the rules and nobody knows),
//   every command that acts stays refused for the rest of the session, a second command of the response that
//   was told runs before the model was sent the line (the outside review of the pull request), or the line says $DW,
//   which can be an older version's after /reload-plugins: its rules, under this Bridge (issue 223);
//   seam=the Bridge's own tool.call and turn.step hooks; session.append refuses in the test's bottom hook;
//   no_claim=why the engine would refuse an append, and that the agent then reads the files
test('a hand-over that fails is said and tried again, and after three failures the commands run once the model was told', async ($, on) => {
  // Arrange: the engine refuses every append
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.appendBehavior.set(async () => 'the conversation is busy')

  // Act: three commands that fail to hand over, a second command of the response that was told, then the
  // model's next request and the command again
  const refusals: (string | undefined)[] = []
  for (let attempt = 0; attempt < 4; attempt++) {
    refusals.push(refusalOf(await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)))
  }
  await sendStep($, { turnId: 'turn-1' })
  refusals.push(refusalOf(await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)))
  const failureLines = (h.readFile(`${h.bridge}/errors.txt`) ?? '')
    .split('\n')
    .filter((line) => line.includes('rules: the hand-over failed (session.append denied: the conversation is busy)'))

  // Assert
  expect(refusals).toEqual([
    'desktop-walkthrough: the rules of this walkthrough could not be handed to you yet (session.append denied: the conversation is busy). Run this command again.',
    'desktop-walkthrough: the rules of this walkthrough could not be handed to you yet (session.append denied: the conversation is busy). Run this command again.',
    `desktop-walkthrough: the plugin could not hand you the rules (session.append denied: the conversation is busy). Run "${PLUGIN_FOLDER}/scripts/dw" rules, then "${PLUGIN_FOLDER}/scripts/dw" rules <name> for each file it lists, then go on.`,
    `desktop-walkthrough: the plugin could not hand you the rules (session.append denied: the conversation is busy). Run "${PLUGIN_FOLDER}/scripts/dw" rules, then "${PLUGIN_FOLDER}/scripts/dw" rules <name> for each file it lists, then go on.`,
    undefined,
  ])
  expect(failureLines.length).toBe(3)
  expect(rulesRecordOf(h)).toBeUndefined()
  expect(h.ran).toEqual(['$DW front w-42'])
})

// Value: protects=issue 101: the agent never acts without the rules unless it was told to read them itself. When
//   the three hand-overs failed where no command waited for them (after dw start, at two turns' starts), the first
//   command that acts is still answered with the line that says so; and a new conversation of the session
//   (/clear gives it a new id with no new start) counts from none;
//   fails_when=three failures anywhere let the first acting command run with no word to the agent, or the count
//   of one conversation releases the commands of the next (both found by the outside review of the pull request);
//   seam=the Bridge's own tool.call and turn.start hooks; session.append refuses, and the test changes the
//   session's id as /clear does;
//   no_claim=why the engine would refuse an append
test('after three failed hand-overs the agent is told before any command acts, and a new conversation counts anew', async ($, on) => {
  // Arrange: the engine refuses every append
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.appendBehavior.set(async () => 'the conversation is busy')

  // Act: three hand-overs fail with no command waiting; then two commands that act
  await $.tool.call({ tool: 'Bash', command: '$DW start --name demo' } as never)
  await h.setRunningTurn($, 'turn-1')
  await h.completeRunningTurn($, 'turn-1')
  await h.setRunningTurn($, 'turn-2')
  const told = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  // The model's next request carries the line
  await sendStep($, { turnId: 'turn-2' })
  const afterBeingTold = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)
  // /clear: the same session under a new id, which owns the walkthrough it starts
  h.setSessionId('sess-after-clear')
  h.writeFile(`${h.bridge}/owner`, 'sess-after-clear\n')
  const inNewConversation = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect([refusalOf(told), refusalOf(afterBeingTold), refusalOf(inNewConversation)]).toEqual([
    `desktop-walkthrough: the plugin could not hand you the rules (session.append denied: the conversation is busy). Run "${PLUGIN_FOLDER}/scripts/dw" rules, then "${PLUGIN_FOLDER}/scripts/dw" rules <name> for each file it lists, then go on.`,
    undefined,
    'desktop-walkthrough: the rules of this walkthrough could not be handed to you yet (session.append denied: the conversation is busy). Run this command again.',
  ])
  expect(h.ran).toEqual(['$DW start --name demo', '$DW front w-42'])
})

// Value: protects=issue 101: stop comes before the rules. After the user pressed ⏹ Stop, a command that acts is
//   answered with the stop line and nothing is handed over: the agent is told to wait, not to read and go on;
//   fails_when=the rules line ("read them, then run this command again") answers a stopped walkthrough, or the
//   rules message is appended to a turn the user has just stopped;
//   seam=the Bridge's own tool.call hook with bridge/stop on and nothing handed over yet;
//   no_claim=how the turn itself is ended (the tests of the stop switch)
test('after Stop a command that acts gets the stop line, and no rules are handed over', async ($, on) => {
  // Arrange: the user pressed Stop before the rules were handed over
  const h = await setupBridgeHarness($, on, { rules: 'none' })
  writeRuleFiles(h)
  h.writeFile(`${h.bridge}/stop`, 'on')

  // Act
  const acting = await $.tool.call({ tool: 'Bash', command: '$DW front w-42' } as never)

  // Assert
  expect(refusalOf(acting)).toBe(
    'desktop-walkthrough: the user pressed ⏹ Stop on the HUD. Do not continue; wait for their message.',
  )
  expect(h.appended).toEqual([])
  expect(rulesRecordOf(h)).toBeUndefined()
})

// Value: protects=issue 136: read each result before another GUI action. A loop pasted into the Name Box
//   and discarded the errors from every click after it;
//   fails_when=the owner can run the loop, redirect dw output to /dev/null, or start an action before refusal;
//   seam=the Bridge's tool.call hook and the commands that reached the engine;
//   no_claim=where a paste would land (focus-before-paste asks the agent to verify that)
test('the Bridge refuses repeated GUI actions and discarded dw output before Bash runs', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const refused = [
    'for x in a b; do "$DW" press cmd+v --in w-1 >/dev/null 2>&1; done',
    // Loop membership is enough, even when every stream stays visible.
    'for x in a b; do "$DW" press cmd+v --in w-1; done',
    'while read y; do command "$DW" click-xy "394,$y" --in w-1; done',
    'until "$DW" ad wait 500; do echo waiting; done',
    'time while true; do dw ad snapshot; done',
    'for x in a b; do echo "$(env LANG=C "$DW" ad set-value @s1:e1 "$x")"; done',
    'for a in 1 2; do for b in 3 4; do echo "$b"; done; dw press return --in w-1; done',
    'for a in 1 2; do for r in $(dw ad snapshot -i); do echo "$r"; done; done',
    'for r in $(dw ad snapshot -i); do dw ad click "$r"; done',
    'while true; do echo for x in $(dw ad snapshot -i); done',
    'for r in $(dw ad snapshot -i >/dev/null); do echo "$r"; done',
    "bash -c 'while true; do dw ad mouse-click --xy 5,6; done'",
    'for x in a b; do bash -c "dw press return --in w-1"; done',
    // Shells can run the same script as a file or source it with positional arguments.
    'for n in 1 2; do bash scripts/dw press Return --in w-1; done',
    'while true; do env bash -eu -o pipefail -- "$DW" "click-xy" 5,6 --in w-1; done',
    'for n in 1 2; do source scripts/dw ad click @e1; done',
    'for n in 1 2; do bash scripts/dw press Return --in w-1; done &',
    'bash scripts/dw windows >/dev/null',
    '. "$DW" say ready 2>/dev/null',
    // A direct discard on dw is enough without a loop. Keep front, trailing and joined operators.
    '2>/dev/null /a/scripts/dw say ready',
    '"$DW" press return --in w-1> /dev/null',
    '$DW say ready &>"/dev/null"',
    '$DW ad snapshot >> /dev/null',
    'env LANG=C dw windows 2>| /dev/null',
    'env DW=/repo/scripts/dw dw windows >/dev/null',
    "bash -c 'dw windows' >/dev/null",
    // A shell can read the same script on stdin. Background jobs still run the actions.
    "bash <<'EOF'\nfor i in 1 2; do dw press return; done\nEOF",
    "bash <<'EOF' &\ndw windows >/dev/null\nEOF",
    "for x in 1 2; do echo 'dw ad snapshot' | bash; done",
    "echo 'dw windows 2>/dev/null' | # continue\n\n  bash",
    "echo 'dw windows >/dev/null' |&\n  bash",
    "cat <<'EOF' |\nwhile true; do dw click-xy 5,6; done\nEOF\nenv bash -s",
    "echo 'dw windows' | bash >/dev/null &",
    "bash <<< 'scripts/dw windows >/dev/null'",
    "printf '%s\\n' 'scripts/dw windows >/dev/null' | bash",
    "printf '%s' 'dw windows' | bash >/dev/null &",
    // A redirect on the complete group affects the command in it.
    'if true; then dw windows; fi >/dev/null',
    'case x in x) dw windows;; esac 2>/dev/null',
    '(dw windows) >/dev/null',
    '{ dw say ready; } >/dev/null',
    'for x in a b; do dw say "$x"; done >/dev/null',
  ]
  const reason =
    'desktop-walkthrough: Run one GUI action per call. Keep dw output visible. Read the result and verify the target before continuing.'

  // Act
  const answers = await Promise.all(refused.map((command) => $.tool.call({ tool: 'Bash', command } as never)))

  // Assert
  expect(h.ran).toEqual([])
  expect(answers.map(refusalOf)).toEqual(refused.map(() => reason))
})

// Value: protects=issue 136: only the command in a loop or with its own discarded output is held;
//   fails_when=a sentence, another command's redirection, a past loop or a different session blocks a valid call;
//   no_claim=runtime aliases or commands in a file
test('a single action after a loop, command examples and unrelated redirects still run', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const allowed = [
    'for x in a b; do echo "$x"; done; dw press return --in w-1',
    // The shell expands the list once, before the first iteration.
    'for r in $("$DW" ad snapshot -i | grep -o "@e[0-9]*"); do echo "$r"; done',
    'while read line; do dw say "$line"; done',
    'while read line; do bash scripts/dw say "dw press Return"; done',
    'for x in 1 2; do bash other.sh scripts/dw press Return; done',
    'bash -c "echo ready" scripts/dw press Return >/dev/null',
    'bash scripts/dw windows; printf ready >/dev/null',
    'true >/dev/null && "$DW" ad snapshot --surface focused --window-id w-1',
    'dw windows; printf ready >/dev/null',
    'env DW=/repo/scripts/dw printf ok >/dev/null',
    'dw say "for x in a b; do dw press return >/dev/null; done"',
    'dw say ">/dev/null"',
    'dw say 2">/dev/null"',
    '(printf ready) >/dev/null; dw windows',
    '{ printf ready; } >/dev/null; dw windows',
    'dw windows </dev/null',
    'dw windows > /dev/null.log',
    "cat <<'EOF'\nfor x in a b; do dw press cmd+v >/dev/null; done\nEOF\ndw say done",
    "bash <<'EOF'\ndw say 'dw windows >/dev/null'\n# dw windows >/dev/null\nEOF",
    "bash <<'EOF'\ncat <<'TEXT'\ndw windows >/dev/null\nTEXT\nEOF",
    "bash -n <<'EOF'\ndw windows >/dev/null\nEOF",
    "echo 'dw windows >/dev/null' |\n  cat; bash",
    "echo 'dw windows >/dev/null' |\n  bash </dev/null",
    "echo 'dw windows >/dev/null' | bash -c 'echo ready'",
    "echo 'dw windows >/dev/null' | bash file.sh",
    "bash -n <<< 'scripts/dw windows >/dev/null'",
    "bash <<< 'scripts/dw windows >/dev/null' </dev/null",
    "printf '%s\\n' 'scripts/dw windows >/dev/null' | cat",
    "printf '%s\\n' 'scripts/dw windows >/dev/null' | bash <<< 'echo ready'",
    'if true; then echo ready; fi >/dev/null; dw windows',
    'dw windows; case x in x) echo ready;; esac 2>/dev/null',
    'echo ok # for x in a b; do dw press return >/dev/null; done',
  ]

  // Act
  const answers = await Promise.all(allowed.map((command) => $.tool.call({ tool: 'Bash', command } as never)))
  h.writeFile(`${h.bridge}/owner`, 'another-session\n')
  const other = await $.tool.call({ tool: 'Bash', command: 'dw windows >/dev/null' } as never)

  // Assert
  expect(answers.map(refusalOf)).toEqual(allowed.map(() => undefined))
  expect(refusalOf(other)).toBeUndefined()
  expect(h.ran.length).toBe(allowed.length + 1)
})

// Value: protects=issue 136: after Stop no advice may tell the agent to try the GUI action again;
//   fails_when=the refusal for a loop overrides Stop; no_claim=an action that already ran
test('Stop takes precedence over the instruction to run one GUI action at a time', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  h.writeFile(`${h.bridge}/stop`, 'on')

  // Act
  const result = await $.tool.call({ tool: 'Bash', command: '$DW press return --in w-1 >/dev/null' } as never)

  // Assert
  expect(refusalOf(result)).toBe(
    'desktop-walkthrough: the user pressed ⏹ Stop on the HUD. Do not continue; wait for their message.',
  )
  expect(h.ran).toEqual([])
})

// Value: protects=the Mirror send time when prompt.submit re-enters before the original submission returns
//   fails_when=an engine callback clears a later Stop, or an identical chat cannot lift it
//   seam=explicit engine origins; no_claim=which host dispatches a nested submit
test('a nested Mirror submission keeps the later Stop while identical new chat can lift it', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  h.writeFile(h.bridge + '/stop', 'on')
  h.writeFile(h.bridge + '/stop-at', '101')
  h.submitBehavior.set(async text => {
    h.submitBehavior.set(undefined)
    await $.prompt.submit({ text, origin: { kind: 'plugin', name: 'desktop-walkthrough', asUser: true } } as never)
    return false
  })

  // Act
  h.appendFile(h.bridge + '/inbox.jsonl', '{"text":"continue","at":100}\n')
  await h.clock.advance(200)
  const afterMirror = h.readFile(h.bridge + '/stop')
  await $.prompt.submit({ text: 'continue', origin: { kind: 'composer' } } as never)

  // Assert
  expect(h.submitted).toEqual(['continue', 'continue', 'continue'])
  expect(afterMirror).toBe('on')
  expect(h.readFile(h.bridge + '/stop')).toBe('off')
})

/** Simulate the stamp scripts/dw writes on entering a wait, including background commands. */
function enterWait(h: TestHarness) {
  let id = 0
  h.toolRunBehavior.set(async () => {
    h.writeFile(h.bridge + '/ask-started', `sess-15 123 card-${++id} 0`)
    return { result: 'ok' }
  })
}

// Value: protects=the explanation of a rejected wait and the end of a real one (#94)
//   fails_when=an old, foreign or background wait closes the Answer, or Bash must exit before Yield
//   seam=the stamp written by dw; no_claim=rendering of the Prompt card
test('a rejected dw wait-user --wait keeps the Answer open through the next foreground wait', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'run')
  h.appendFile(h.bridge + '/inbox.jsonl', '{"text":"Where is the card?"}\n')
  await h.clock.advance(100)
  await askModel($, 'run', 0, ['Checking.'])
  const stamp = h.bridge + '/ask-started'
  h.writeFile(stamp, 'sess-15 12 stale 0')
  const wait = { tool: 'Bash', command: 'dw wait-user --wait' } as never
  const answer = () => JSON.parse(h.readFile(h.bridge + '/mirror-live.json')!).answers[0]

  // Act
  h.toolRunBehavior.set(async () => ({ deny: 'no pending question to wait for' }))
  await $.tool.run(wait)
  for (const other of ['other 13 foreign 0', 'sess-15 14 background 1']) {
    h.toolRunBehavior.set(async () => {
      h.writeFile(stamp, other)
      return { deny: 'no pending question to wait for' }
    })
    await $.tool.run(wait)
  }
  await askModel($, 'run', 1, ['There was no card.'])
  let during
  h.toolRunBehavior.set(async () => {
    h.writeFile(stamp, 'sess-15 15 card 1')
    await h.clock.advance(400)
    during = answer()
    return { result: 'ok' }
  })
  await $.tool.run({ tool: 'Bash', command: 'dw wait-user --read --step "Read" --until-answered' } as never)

  // Assert
  expect(during).toMatchObject({ end: { reason: 'wait' } })
  expect(answer().items.map((item: { text: string }) => item.text)).toEqual([
    'Where is the card?', 'Checking.', 'There was no card.',
  ])
})

// Value: protects=the first request that can see a mid-turn Prompt (#96)
//   fails_when=an early reply precedes the Prompt or the rejected attempt survives
//   seam=turn.step before session.append resolves; no_claim=engine dispatch order
test('the Answer includes a mid-turn reply before append resolves only after acceptance', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'run')
  let attempt = 0
  h.appendBehavior.set(async () => {
    const index = attempt++
    await askModel($, 'run', index, [index ? 'Accepted' : 'Rejected'])
    return index ? undefined : 'busy'
  })

  // Act
  h.appendFile(h.bridge + '/inbox.jsonl', '{"text":"Message"}\n')
  await h.clock.advance(600)
  await h.completeRunningTurn($, 'run')
  await h.clock.advance(200)

  // Assert
  const answer = JSON.parse(h.readFile(h.bridge + '/mirror-live.json')!).answers[0]
  expect(answer.items.map((item: { text: string }) => item.text)).toEqual(['Message', 'Accepted'])
  expect(answer.end.reason).toBe('turn')
})

// Value: protects=the answer the user sees during a tool call (#94, #96, #99);
// fails_when=an earlier request, a card or a later turn joins the Answer, or a wait before the last Prompt closes it;
// no_claim=the Mirror's pixels or the model's choice of words
test('the Answers area shows only replies to delivered Prompts, through the first wait after the last one', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'run')
  const inbox = h.bridge + '/inbox.jsonl'
  const answers = () => JSON.parse(h.readFile(h.bridge + '/mirror-live.json') ?? '{}').answers
  // Act
  await askModel($, 'run', 0, ['earlier', 'still earlier'], async (text) => {
    if (text === 'earlier') {
      h.appendFile(inbox, '{"text":"質問","step":"Grid","page":"ページ 3「Example」","at":321}\n{"card":true,"text":"読んでいます"}\n')
      await h.clock.advance(100)
    }
  })
  await askModel($, 'run', 1, ['確認します'])
  enterWait(h)
  h.appendFile(inbox, '{"text":"/tmp/一.png"}\n')
  await h.clock.advance(100)
  await $.tool.run({ tool: 'Bash', command: 'dw wait-user --read' } as never)
  await h.clock.advance(200)
  const before = answers()
  await askModel($, 'run', 2, ['[Issue #127](https://example.org/127)'])
  await $.tool.run({ tool: 'Bash', command: 'dw wait-user --read' } as never)
  await askModel($, 'run', 3, ['unrelated'])
  await h.completeRunningTurn($, 'run')
  await h.clock.advance(200)
  // Assert
  expect(before).toHaveLength(1)
  expect(before[0].end).toBeUndefined()
  expect(before[0].items[0]).toMatchObject({ kind: 'prompt', id: 0, text: '質問', sentAt: 321, context: 'ページ 3' })
  expect(h.appended[0]).toContain('[HUD] On screen when this was written: Grid')
  expect(h.appended[1]).not.toContain('On screen')
  expect(answers()).toHaveLength(1)
  expect(answers()[0].end.reason).toBe('wait')
  expect(answers()[0].items.map((item: { text: string }) => item.text)).toEqual([
    '質問',
    '確認します',
    '/tmp/一.png',
    '[Issue #127](https://example.org/127)',
  ])
})

// Value: protects=the Answer across narration and background work until a demonstration needs approval
//   fails_when=quoted words cut off the reply or text after approval joins the Answer
//   no_claim=the Prompt card's display
test('the Answer includes replies through narration and background waits and ends at dw act approval', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'run')
  h.appendFile(h.bridge + '/inbox.jsonl', '{"text":"Which file?"}\n')
  await h.clock.advance(100)
  await askModel($, 'run', 0, ['Found it.'])
  enterWait(h)

  // Act
  await $.tool.run({ tool: 'Bash', command: 'dw say "Use dw ask later"' } as never)
  await $.tool.run({ tool: 'Bash', command: 'dw note --title "Use dw wait-user" note.md' } as never)
  await $.tool.run({ tool: 'Bash', command: 'dw act --end' } as never)
  await $.tool.run({ tool: 'Bash', command: 'dw ask Later', run_in_background: true } as never)
  await $.tool.run({ tool: 'Bash', command: 'dw wait-user Later &' } as never)
  await askModel($, 'run', 1, ['hooks/commands.ts'])
  await $.tool.run({ tool: 'Bash', command: '"$DW" act "Show the file" --full w-12' } as never)
  await askModel($, 'run', 2, ['After approval'])
  await h.clock.advance(200)

  // Assert
  const answer = JSON.parse(h.readFile(h.bridge + '/mirror-live.json') ?? '{}').answers[0]
  expect(answer.items.map((item: { text: string }) => item.text)).toEqual(['Which file?', 'Found it.', 'hooks/commands.ts'])
  expect(answer.end.reason).toBe('wait')
})

// Value: protects=the Answer through shell input that runs in the background (#94)
//   fails_when=an inert example ends the Answer or a foreground wait includes a later reply
//   no_claim=the contents of an external script
test('the Answer ends at a foreground wait from printf after background and inactive here strings', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'run')
  h.appendFile(h.bridge + '/inbox.jsonl', '{"text":"Which file?"}\n')
  await h.clock.advance(100)
  await askModel($, 'run', 0, ['Checking.'])
  enterWait(h)

  // Act
  await $.tool.run({ tool: 'Bash', command: "bash <<< 'scripts/dw ask Later' &" } as never)
  await $.tool.run({ tool: 'Bash', command: "cat <<< 'scripts/dw ask Example'" } as never)
  await $.tool.run({ tool: 'Bash', command: "printf '%s\\n' 'dw ask Later' | bash", run_in_background: true } as never)
  await askModel($, 'run', 1, ['hooks/commands.ts'])
  await $.tool.run({ tool: 'Bash', command: "printf '%s\\n' 'scripts/dw ask Ready' | bash" } as never)
  await askModel($, 'run', 2, ['After the wait.'])
  await h.clock.advance(200)

  // Assert
  const answer = JSON.parse(h.readFile(h.bridge + '/mirror-live.json') ?? '{}').answers[0]
  expect(answer.items.map((item: { text: string }) => item.text)).toEqual(['Which file?', 'Checking.', 'hooks/commands.ts'])
  expect(answer.end.reason).toBe('wait')
})

// Value: protects=the HUD reading mirror-live.json when an emoji straddles the Prompt limit
//   fails_when=a Prompt ends in an unmatched high surrogate or loses a complete emoji
//   no_claim=the HUD's rendering of the text
test('the Answers area keeps complete emoji at the 2,000 UTF-16 unit Prompt limit', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'run')
  const inbox = h.bridge + '/inbox.jsonl'

  // Act
  h.appendFile(inbox, JSON.stringify({ text: 'a'.repeat(1999) + '😀' }) + '\n')
  h.appendFile(inbox, JSON.stringify({ text: 'b'.repeat(1998) + '😀!' }) + '\n')
  await h.clock.advance(300)

  // Assert
  const answer = JSON.parse(h.readFile(h.bridge + '/mirror-live.json') ?? '{}').answers[0]
  expect(answer.items[0].text).toBe('a'.repeat(1999))
  expect(answer.items[1].text).toBe('b'.repeat(1998) + '😀')
})

// Value: protects=an Answer queued between an accepted abort and the previous turn's completion (#96);
// fails_when=turn.complete marks the fresh Prompt stopped before the next request;
// no_claim=engine scheduling of the next turn
test('a Prompt sent after abort succeeds gets its own Answer when the stopped turn completes', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const answers = () => JSON.parse(h.readFile(h.bridge + '/mirror-live.json') ?? '{}').answers
  await h.clock.advance(600)
  await h.setRunningTurn($, 'first')
  h.writeFile(h.bridge + '/stop', 'on')
  h.appendFile(h.bridge + '/control.jsonl', '{"cmd":"stop","turnId":"first"}\n')
  await h.clock.advance(200)

  // Act
  h.appendFile(h.bridge + '/inbox.jsonl', '{"text":"再開"}\n')
  await h.clock.advance(200)
  await h.completeRunningTurn($, 'first')
  await h.clock.advance(200)
  const queued = answers()
  await h.setRunningTurn($, 'second')
  await askModel($, 'second', 0, ['続けます'])
  await h.completeRunningTurn($, 'second')
  await h.clock.advance(200)

  // Assert
  expect(h.aborted).toEqual(['first'])
  expect(h.submitted).toEqual(['再開'])
  expect(queued[0].end).toBeUndefined()
  expect(answers()).toHaveLength(1)
  expect(answers()[0].items.map((item: { text: string }) => item.text)).toEqual(['再開', '続けます'])
  expect(answers()[0].end.reason).toBe('turn')
})

// Value: protects=the stopped Answer and a new Prompt accepted during the abort (#96);
// fails_when=the old request reads the new Prompt or either Stop callback ends its Answer;
// seam=the engine holds turn.abort; no_claim=real cancellation latency
test('an abort that finishes after Prompt acceptance stops only the earlier Answer', async ($, on) => {
  // Arrange
  let release!: () => void
  const h = await setupBridgeHarness($, on, {
    waitForAbort: () => new Promise<void>((resolve) => { release = resolve }),
  })
  const inbox = h.bridge + '/inbox.jsonl'
  const answers = () => JSON.parse(h.readFile(h.bridge + '/mirror-live.json') ?? '{}').answers
  await h.clock.advance(600)
  await h.setRunningTurn($, 'first')
  h.appendFile(inbox, '{"text":"最初"}\n')
  await h.clock.advance(100)
  await askModel($, 'first', 0, ['途中'])
  h.writeFile(h.bridge + '/stop', 'on')
  h.appendFile(h.bridge + '/control.jsonl', '{"cmd":"stop","turnId":"first"}\n')
  await h.clock.advance(100)

  // Act. The engine has accepted the next Prompt while the old turn is unwinding.
  h.appendFile(inbox, '{"text":"次の質問"}\n')
  await h.clock.advance(200)
  await askModel($, 'first', 1, ['前のターンの返事'])
  release()
  await h.clock.advance(200)
  const afterAbort = answers()
  await h.completeRunningTurn($, 'first')
  await h.setRunningTurn($, 'second')
  await askModel($, 'second', 0, ['次の回答'])
  await h.completeRunningTurn($, 'second')
  await h.clock.advance(200)

  // Assert
  expect(h.aborted).toEqual(['first'])
  expect(h.submitted).toEqual(['次の質問'])
  expect(afterAbort).toHaveLength(2)
  expect(afterAbort[0].end.reason).toBe('stop')
  expect(afterAbort[0].items.map((item: { text: string }) => item.text)).toEqual(['最初', '途中'])
  expect(afterAbort[1].end).toBeUndefined()
  expect(afterAbort[1].items[0].readAt).toBeUndefined()
  expect(answers()[1].items.map((item: { text: string }) => item.text)).toEqual(['次の質問', '次の回答'])
  expect(answers()[1].end.reason).toBe('turn')
})

// Value: protects=a real Stop on the turn that owns a queued Prompt (#96);
// fails_when=ignoring the predecessor's Stop also leaves the new turn's unread Prompt preparing;
// no_claim=real keyboard input
test('a new Stop ends the queued Answer even before the next turn reads it', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  await h.setRunningTurn($, 'first')
  h.writeFile(h.bridge + '/stop', 'on')
  h.appendFile(h.bridge + '/control.jsonl', '{"cmd":"stop","turnId":"first"}\n')
  await h.clock.advance(200)
  h.appendFile(h.bridge + '/inbox.jsonl', '{"text":"再開"}\n')
  await h.clock.advance(200)
  await h.completeRunningTurn($, 'first')
  await h.setRunningTurn($, 'second')

  // Act
  h.writeFile(h.bridge + '/stop', 'on')
  h.appendFile(h.bridge + '/control.jsonl', '{"cmd":"stop","turnId":"second"}\n')
  await h.clock.advance(400)

  // Assert
  const answers = JSON.parse(h.readFile(h.bridge + '/mirror-live.json') ?? '{}').answers
  expect(h.aborted).toEqual(['first', 'second'])
  expect(answers[0].items[0].readAt).toBeUndefined()
  expect(answers[0].end.reason).toBe('stop')
})

// Value: protects=the reply stays with the last Prompt the model saw, even as another arrives (#96);
// fails_when=the first request's text appears under the second Prompt, or the wait ends the Answer too soon;
// no_claim=the model's choice of words
test('a follow-up during a reply comes after every block of that reply and waits for its own request', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const inbox = h.bridge + '/inbox.jsonl'
  const answer = () => JSON.parse(h.readFile(h.bridge + '/mirror-live.json') ?? '{}').answers[0]
  await h.clock.advance(600)
  await h.setRunningTurn($, 'run')
  h.appendFile(inbox, '{"text":"どの Issue ですか"}\n')
  await h.clock.advance(100)

  // Act
  await askModel($, 'run', 0, ['#127 です。', '題は Status bar です。'], async (piece) => {
    if (piece !== '#127 です。') return
    h.appendFile(inbox, '{"text":"画像はどこですか"}\n')
    await h.clock.advance(100)
  })
  enterWait(h)
  await $.tool.run({ tool: 'Bash', command: 'dw wait-user --read' } as never)
  await h.clock.advance(200)
  const waiting = answer()
  await askModel($, 'run', 1, ['コメントに添付しました。'])
  await h.completeRunningTurn($, 'run')
  await h.clock.advance(200)

  // Assert
  expect(waiting.end).toBeUndefined()
  expect(answer().items.map((item: { text: string }) => item.text)).toEqual([
    'どの Issue ですか', '#127 です。', '題は Status bar です。', '画像はどこですか', 'コメントに添付しました。',
  ])
  expect(waiting.items[3].readAt).toBeUndefined()
  expect(answer().end.reason).toBe('turn')
})

// Value: protects=the place of each Mirror Prompt during a Bridge reload (#99)
//   fails_when=a redraw dates an earlier reply after the next Prompt
//   seam=the saved Transcript and two passes of the drawing hooks
//   no_claim=the page's plugin echo handling
test('a Bridge reload keeps each reply between the same Mirror Prompts across redraws', async ($, on) => {
  // Arrange. The HUD sent the two Prompts at 10 and 30.
  const h = await setupBridgeHarness($, on, { sessionId: 'walkthrough' })
  const path = h.bridge + '/mirror-transcript.json'
  const rows = [
    { kind: 'prompt', id: 'echo-1', text: '一', origin: 'plugin', firstSeen: 12 },
    { kind: 'reply', id: 'reply-1', text: '第一', isFirstOfReply: true, firstSeen: 20 },
    { kind: 'prompt', id: 'echo-2', text: '二', origin: 'plugin', firstSeen: 32 },
    { kind: 'reply', id: 'reply-2', text: '第二', isFirstOfReply: true, firstSeen: 40 },
  ]
  h.writeFile(path, JSON.stringify({ v: 1, sessionId: 'walkthrough', dropped: 0, rows }))
  const origin = { kind: 'plugin', name: 'desktop-walkthrough', asUser: true } as const

  // Act. The first redraw reaches the Bridge before it takes the HUD, the rest afterwards.
  await $.ui.render({
    surface: 'terminal', requestId: 'echo-1', component: 'UserMessage',
    props: { text: '一', origin, isExpanded: false },
  })
  await $.ui.render({
    surface: 'terminal', requestId: 'reply-1', component: 'AssistantMessage',
    props: { text: '第一', isFirstOfReply: true },
  })
  await h.clock.advance(600)
  const first = JSON.parse(h.readFile(path)!).rows
  await $.ui.render({
    surface: 'terminal', requestId: 'echo-2', component: 'UserMessage',
    props: { text: '二', origin, isExpanded: false },
  })
  await $.ui.render({
    surface: 'terminal', requestId: 'reply-2', component: 'AssistantMessage',
    props: { text: '第二', isFirstOfReply: true },
  })
  await h.clock.advance(200)

  // Assert
  expect(first.map((row: { firstSeen: number }) => row.firstSeen)).toEqual([12, 20])
  expect(JSON.parse(h.readFile(path)!).rows.map((row: { firstSeen: number }) => row.firstSeen)).toEqual([12, 20, 32, 40])
})

// Value: protects=Mirror Prompts sent after a tool first appeared (#99)
//   fails_when=a folded call redrawn on its own moves a later Prompt ahead of it
//   no_claim=the terminal's choice of when to fold
test('a tool drawn separately again keeps its place before a later Mirror Prompt', async ($, on) => {
  // Arrange. Another Session used the same id at a different time.
  const h = await setupBridgeHarness($, on)
  const path = h.bridge + '/mirror-transcript.json'
  h.writeFile(path, JSON.stringify({ v: 1, sessionId: 'other', dropped: 0, rows: [{ id: 't', kind: 'tool', firstSeen: 1 }] }))
  const call = { tool_use_id: 't', tool: 'Read', input: {}, isRunning: false, isErrored: false, isInterrupted: false }
  const row = { surface: 'terminal', requestId: 't', component: 'ToolUse', props: { ...call, isExpanded: false } } as const
  await $.ui.render(row)
  await h.clock.advance(600)
  const first = JSON.parse(h.readFile(path)!).rows[0].firstSeen

  // Act. The call joins a group, then the terminal draws it on its own again.
  await $.ui.render({
    surface: 'terminal', requestId: 'group', component: 'ToolGroup',
    props: { calls: [call], isActive: false, isExpanded: false, isCallsOnly: true },
  })
  await h.clock.advance(200)
  const folded = JSON.parse(h.readFile(path)!).rows[0].firstSeen
  await $.ui.render(row)
  await h.clock.advance(200)

  // Assert
  expect(first > 1).toBe(true)
  expect(folded).toBe(first)
  expect(JSON.parse(h.readFile(path)!).rows.find((item: { id: string }) => item.id === 't').firstSeen).toBe(first)
})

// Value: protects=the original Prompt order during a transient Transcript read failure (#99)
//   fails_when=the first write erases the old times or holds the live Answers until the retry
//   no_claim=recovery of an invalid Transcript
test('a reload retries the saved Transcript while publishing live Answers', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const path = h.bridge + '/mirror-transcript.json'
  const rows = [{ id: 'reply', kind: 'reply', text: '途中', isFirstOfReply: true, firstSeen: 20 }]
  const saved = JSON.stringify({ v: 1, sessionId: 'sess-15', dropped: 0, rows })
  h.writeFile(path, saved)
  h.readBlocker.set(async (file) => {
    if (file === path) throw new Error('EIO: read failed')
  })

  // Act
  await $.ui.render({
    surface: 'terminal', requestId: 'reply', component: 'AssistantMessage',
    props: { text: '完了', isFirstOfReply: true },
  })
  await h.clock.advance(600)
  const duringFailure = h.readFile(path)
  const live = h.readFile(h.bridge + '/mirror-live.json')
  h.readBlocker.set(undefined)
  await h.clock.advance(200)

  // Assert
  expect(duringFailure).toBe(saved)
  expect(JSON.parse(live!).answers).toEqual([])
  expect(JSON.parse(h.readFile(path)!).rows).toEqual([
    { id: 'reply', kind: 'reply', text: '完了', isFirstOfReply: true, firstSeen: 20 },
  ])
})

// Value: protects=the same walkthrough's Answers when a reload cannot read its cursor or live file (#96);
// fails_when=either the first forced write or a later Mirror update overwrites the saved reply before retry;
// no_claim=recovery from a corrupt file
test('a reload retries the inbox cursor and live document before replacing the saved Answer', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const live = h.bridge + '/mirror-live.json'
  const answers = () => JSON.parse(h.readFile(live) ?? '{}').answers
  await h.clock.advance(600)
  await h.setRunningTurn($, 'run')
  h.appendFile(h.bridge + '/inbox.jsonl', '{"text":"どの Issue ですか"}\n')
  await h.clock.advance(100)
  await askModel($, 'run', 0, ['#127 です。'])
  await h.completeRunningTurn($, 'run')
  await h.clock.advance(200)
  const saved = answers()
  const failures = [h.bridge + '/inbox.cursor.sess-15.json', live]
  h.readBlocker.set(async (path) => {
    if (path !== failures[0]) return
    failures.shift()
    throw new Error('EIO: read failed')
  })

  // Act
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  await h.clock.advance(1000)
  const afterCursorFailure = answers()
  await h.clock.advance(600)
  const afterLiveFailure = answers()
  await h.clock.advance(600)
  h.readBlocker.set(undefined)
  h.appendFile(h.bridge + '/inbox.jsonl', '{"text":"次へ"}\n')
  await h.clock.advance(400)

  // Assert
  expect(saved[0].items[1].text).toBe('#127 です。')
  expect(failures).toEqual([])
  expect(afterCursorFailure).toEqual(saved)
  expect(afterLiveFailure).toEqual(saved)
  expect(answers()[0]).toEqual(saved[0])
  expect(answers()[1].items[0].text).toBe('次へ')
  expect(h.submitted).toEqual(['次へ'])
})

// Value: protects=Prompt delivery after a reload while the saved Answers stay unreadable (#128);
// fails_when=the inbox stalls, an old line replays, or the live writer replaces the unread history;
// no_claim=reading an Answer from a damaged file
test('persistent live document read failures leave the inbox delivering and the saved Answer intact', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const inbox = h.bridge + '/inbox.jsonl'
  const live = h.bridge + '/mirror-live.json'
  const cursor = h.bridge + '/inbox.cursor.sess-15.json'
  await h.clock.advance(600)
  await h.setRunningTurn($, 'first')
  h.appendFile(inbox, '{"text":"最初"}\n')
  await h.clock.advance(100)
  await askModel($, 'first', 0, ['前の回答'])
  await h.completeRunningTurn($, 'first')
  await h.clock.advance(200)
  const saved = h.readFile(live)
  let failures = 0
  h.readBlocker.set(async (path) => {
    if (path !== live) return
    failures++
    throw new Error('EIO: live document unreadable')
  })

  // Act
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  h.appendFile(inbox, '{"text":"再開"}\n')
  await h.clock.advance(2400)
  await h.setRunningTurn($, 'second')
  h.appendFile(inbox, '{"text":"続き"}\n')
  await h.clock.advance(1200)
  await askModel($, 'second', 0, ['次の回答'])
  await h.completeRunningTurn($, 'second')
  await h.clock.advance(800)

  // Assert while every attempt still fails, with a saved cursor for both new lines.
  expect(failures).toBeGreaterThan(2)
  expect(h.submitted).toEqual(['再開'])
  expect(h.appended).toHaveLength(2)
  expect(h.appended[1]).toContain('続き')
  expect(JSON.parse(h.readFile(cursor) ?? '{}').offset).toBe(byteLength(h.readFile(inbox) ?? ''))
  expect(saved).toContain('前の回答')
  expect(h.readFile(live)).toBe(saved)

  // Recovery publishes both the saved Answer and the replies collected during the outage.
  h.readBlocker.set(undefined)
  await h.clock.advance(1200)
  const answers = JSON.parse(h.readFile(live) ?? '{}').answers
  expect(answers).toHaveLength(2)
  expect(answers[0]).toEqual(JSON.parse(saved ?? '{}').answers[0])
  expect(answers[1].items.map((item: { text: string }) => item.text)).toEqual(['再開', '続き', '次の回答'])
  expect(answers[1].end.reason).toBe('turn')
  expect(h.submitted).toEqual(['再開'])
})

// Value: protects=one Answer through a reload and another delivery before the next Yield (#96);
// fails_when=the saved Answer stays open forever or restoring it drops the running request;
// no_claim=an engine retaining the same turn across reload
test('a saved open Answer joins a delivery made while its live file was unreadable', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const live = h.bridge + '/mirror-live.json'
  const inbox = h.bridge + '/inbox.jsonl'
  const answers = () => JSON.parse(h.readFile(live) ?? '{}').answers
  await h.clock.advance(600)
  await h.setRunningTurn($, 'first')
  h.appendFile(inbox, '{"text":"最初"}\n')
  await h.clock.advance(100)
  await askModel($, 'first', 0, ['調べます'])
  h.appendFile(inbox, '{"text":"理由も"}\n')
  await h.clock.advance(300)
  const saved = answers()[0]
  h.readBlocker.set(async (path) => {
    if (path === live) throw new Error('EIO: live document unreadable')
  })

  // Act. Recovery occurs after the second request started, before its reply is complete.
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  h.appendFile(inbox, '{"text":"続き"}\n')
  await h.clock.advance(1200)
  await h.setRunningTurn($, 'second')
  await askModel($, 'second', 0, ['確認中です'])
  await askModel($, 'second', 1, ['見つけました'], async () => {
    h.readBlocker.set(undefined)
    await h.clock.advance(1200)
  })
  await h.clock.advance(200)
  const beforeEnd = answers()
  await h.completeRunningTurn($, 'second')
  await h.clock.advance(200)

  // Assert
  expect(saved.end).toBeUndefined()
  expect(saved.items[2].readAt).toBeUndefined()
  expect(beforeEnd).toHaveLength(1)
  expect(beforeEnd[0].end).toBeUndefined()
  expect(beforeEnd[0].id).toBe(0)
  expect(beforeEnd[0].readAt).toBe(saved.readAt)
  expect(beforeEnd[0].items[2].readAt).toBe(beforeEnd[0].items[3].readAt)
  expect(beforeEnd[0].items.map((item: { text: string }) => item.text)).toEqual([
    '最初',
    '調べます',
    '理由も',
    '続き',
    '確認中です',
    '見つけました',
  ])
  expect(answers()[0].end.reason).toBe('turn')
  expect(h.submitted).toEqual(['続き'])
})

// Value: protects=an ack saved just before a Bridge reload, before the 200 ms Mirror write (#96);
// fails_when=the HUD has no proof the empty list already covers a delivered line;
// no_claim=a normal delivery between the ack and its live write should end
test('a reload reports the inbox boundary even if the first Answer missed the last live write', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const live = h.bridge + '/mirror-live.json'
  const inbox = h.bridge + '/inbox.jsonl'
  const line = '{"text":"最初"}\n'
  await h.clock.advance(600)
  h.appendFile(inbox, line)
  await h.clock.advance(100)
  const ack = JSON.parse(h.readFile(h.bridge + '/ack') ?? '{}')
  const before = JSON.parse(h.readFile(live) ?? '{}')

  // Act
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  await h.clock.advance(1200)
  const after = JSON.parse(h.readFile(live) ?? '{}')
  h.appendFile(inbox, '{"text":"続き"}\n')
  await h.clock.advance(400)
  const next = JSON.parse(h.readFile(live) ?? '{}')

  // Assert
  expect(ack.offset).toBe(byteLength(line))
  expect(before.answers).toEqual([])
  expect(before.restoredInboxOffset).toBeUndefined()
  expect(after.answers).toEqual([])
  expect(after.restoredInboxOffset).toBe(byteLength(line))
  expect(next.restoredInboxOffset).toBe(byteLength(line))
  expect(next.answers[0].items[0].text).toBe('続き')
  expect(next.answers[0].end).toBeUndefined()
  expect(h.submitted).toEqual(['最初', '続き'])
})

// Value: protects=the next owner's Answers if the live file becomes readable during a handover (#128);
// fails_when=the old Bridge enables its live writer before checking ownership after the read;
// no_claim=a handover within a filesystem write
test('a retry that reads another owner’s live document leaves it untouched', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  const live = h.bridge + '/mirror-live.json'
  const next = '{"v":1,"isBusy":true,"answerOwner":"next:1","answers":[]}'
  await h.clock.advance(900)
  h.readBlocker.set(async (path) => {
    if (path === live) throw new Error('EIO: live document unreadable')
  })

  // Act
  await $.session.start({ cwd: '/virtual', surface: null, isInteractive: true })
  h.appendFile(h.bridge + '/inbox.jsonl', '{"text":"交代の前"}\n')
  await h.clock.advance(1000)
  h.readBlocker.set(async (path) => {
    if (path !== live) return
    h.writeFile(h.bridge + '/owner', 'next\n', Date.now() + 1000)
    h.writeFile(live, next)
  })
  await h.clock.advance(1200)

  // Assert
  expect(h.submitted).toEqual(['交代の前'])
  expect(h.readFile(live)).toBe(next)
})

// Value: protects=one accepted Prompt per inbox line, even when a request precedes submit's result (#96);
// fails_when=a rejected attempt leaks a reply, a retry duplicates the id, or the accepted early reply disappears;
// seam=turn.step before prompt.submit resolves; no_claim=real engine scheduling
for (const [stopped, name] of [
  [false, 'an idle submission dropped after an early request retries without a duplicate Answer'],
  [true, 'a submission while stopped can throw after a request and retry with only the accepted reply'],
] as const) {
  test(name, async ($, on) => {
    // Arrange
    const h = await setupBridgeHarness($, on)
    const answers = () => JSON.parse(h.readFile(h.bridge + '/mirror-live.json') ?? '{}').answers
    await h.clock.advance(600)
    if (stopped) {
      await h.setRunningTurn($, 'old')
      h.writeFile(h.bridge + '/stop', 'on')
      h.appendFile(h.bridge + '/control.jsonl', '{"cmd":"stop","turnId":"old"}\n')
      await h.clock.advance(200)
    }
    let attempts = 0
    let pending: unknown
    h.submitBehavior.set(async () => {
      if (++attempts === 1) {
        if (stopped) await h.completeRunningTurn($, 'old')
        await h.setRunningTurn($, 'rejected')
        await askModel($, 'rejected', 0, ['破棄する返事'])
        await h.completeRunningTurn($, 'rejected')
        await h.clock.advance(200)
        pending = answers()
        if (stopped) throw new Error('the submission failed')
        return true
      }
      await h.setRunningTurn($, 'accepted')
      await askModel($, 'accepted', 0, ['最初の返事'])
      return false
    })

    // Act
    h.appendFile(h.bridge + '/inbox.jsonl', '{"text":"質問"}\n')
    await h.clock.advance(1000)
    await askModel($, 'accepted', 1, ['続き'])
    await h.completeRunningTurn($, 'accepted')
    await h.clock.advance(200)

    // Assert
    expect(attempts).toBe(2)
    expect(h.submitted).toEqual(['質問'])
    expect(answers()).toHaveLength(1)
    expect(answers()[0].items.map((item: { text: string }) => item.text)).toEqual(['質問', '最初の返事', '続き'])
    expect(answers()[0].items[0].readAt).toBeDefined()
    expect(answers()[0].end.reason).toBe('turn')
    expect(pending).toEqual([])
  })
}

// Value: protects=the idle session replying before prompt.submit resolves, the last five Answers and the reply limit;
// fails_when=an accepted Prompt or early reply is lost, a failed attempt creates a duplicate, or text grows without limit;
// no_claim=real session scheduling
test('the idle session can reply during submission and retains the last five Answers with bounded text', async ($, on) => {
  // Arrange
  const h = await setupBridgeHarness($, on)
  await h.clock.advance(600)
  let first = true
  h.submitBehavior.set(async (text) => {
    if (first) {
      first = false
      return true
    }
    await h.setRunningTurn($, text)
    await askModel($, text, 0, [text === '6' ? '長'.repeat(13000) : 'reply ' + text])
    await h.completeRunningTurn($, text)
    return false
  })
  // Act
  for (let i = 1; i <= 6; i++)
    h.appendFile(h.bridge + '/inbox.jsonl', JSON.stringify({ text: String(i) }) + '\n')
  await h.clock.advance(800)
  // Assert
  const answers = JSON.parse(h.readFile(h.bridge + '/mirror-live.json') ?? '{}').answers
  expect(answers).toHaveLength(5)
  expect(answers[0].items[0].text).toBe('2')
  expect(answers[0].items[1].text).toBe('reply 2')
  expect(answers[4].items[1].text).toHaveLength(12000)
  expect(answers[4].isCut).toBe(true)
  expect(answers[4].end.reason).toBe('turn')
})
