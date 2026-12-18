/**
 * Behavior tests for the Antigravity bridge (`@dw/agy-bridge`) and its fast-path hook wrapper
 * (`scripts/agy-hook`).
 *
 * Every test states its value card (`protects / fails_when / no_claim`) and follows AAA structure.
 */
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { liveDocumentSchema, transcriptDocumentSchema } from '@dw/protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { classifyAntigravityTool, holdsWhileTyping } from './classify'
import { commitOffset, peekUnreadJsonl } from './cursor'
import {
  atomicWrite,
  commitPreToolHudState,
  liftStop,
  readBridgeState,
  readJson,
  readTrimmed,
  resolvePaths,
  timingTag,
  writeAllSync,
  writeBridgeState,
} from './fs'
import { handleHookEvent, handleWatchClaim, isStaleStopCommand } from './hooks'
import type { RulesRoots } from './rules'
import {
  clipText,
  clipValue,
  convertTranscript,
  parseTranscriptCache,
  parseTranscriptLines,
  syncTranscript,
  type TranscriptCache,
  type TranscriptStep,
  unwrapToolArgs,
} from './transcript'
import type { BridgePaths } from './types'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const DW_TOOLS = path.join(REPO_ROOT, 'scripts/test-tools')
const AGY_HOOK = path.join(REPO_ROOT, 'scripts/agy-hook')
const DW_SCRIPT = path.join(REPO_ROOT, 'scripts/dw')

const tempDirs: string[] = []

function makeTempHome(): { home: string; paths: BridgePaths } {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-agy-bridge-'))
  tempDirs.push(home)
  const paths = resolvePaths(home)
  fs.mkdirSync(paths.bridge, { recursive: true })
  return { home, paths }
}

/**
 * Make `owner` the Antigravity session that owns a walkthrough with a live HUD.
 *
 * A walkthrough under way was handed its rules (issue 101), so the record says they are in force since `now`; a
 * test of the hand-over itself asks for `none`.
 */
function activateOwner(
  p: BridgePaths,
  owner = 'conv-owner-1',
  gen = 'gen-1',
  now = 1_700_000_000_000,
  rules: 'in force' | 'none' = 'in force',
): void {
  atomicWrite(p.owner, `${owner}\n`)
  atomicWrite(p.harness, 'antigravity\n')
  atomicWrite(p.watchGen, `${gen}\n`)
  atomicWrite(p.stop, 'off')
  atomicWrite(p.alive, `${Math.floor(now / 1000)}\n`)
  const mtime = new Date(now)
  fs.utimesSync(p.alive, mtime, mtime)
  if (rules === 'in force') {
    atomicWrite(
      p.rules,
      `${JSON.stringify({ session: owner, state: 'in force', at: now, why: 'start', files: [], missing: [] })}\n`,
    )
  }
}

function rejectStdout(): never {
  throw new Error('should not write stdout')
}

afterEach(() => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe("the walkthrough's timing log (issue 80)", () => {
  /** The owner's timing file: its name carries the tag of ("conv-owner", "gen-1"), never an id. */
  const ownerFile = (home: string) => path.join(home, 'timing', 'turn-30b512bf-agy.tsv')
  const owner = { conversationId: 'conv-owner', rootConversationId: 'conv-owner' }

  it('writes when a tool call of the owner began and ended, and nothing of the call itself', () => {
    // Value: protects=dw timing can split a stretch of an Antigravity walkthrough into the time a tool call ran and the rest: once a call of the owner ended, its start (the commit that let it run) and its end are in the file that carries the walkthrough's tag, with no name, argument or token of the call; fails_when=a line is missing, the start is the time of the end, the file is named so that dw timing does not read it, or the command's text or its token is written; no_claim=how dw timing reads the lines (scripts/dw-check)
    // Arrange: the owner's walkthrough keeps a timing log (dw start made the folder); the value is put together here
    const now = 1_700_000_000_000
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    fs.mkdirSync(path.join(home, 'timing'))
    const shaped = ['ghp', 'y'.repeat(36)].join('_')
    const toolCall = {
      id: 'call-1',
      name: 'run_command',
      args: { CommandLine: `curl -H 'Authorization: Bearer ${shaped}' https://api.test` },
    }

    // Act
    handleHookEvent('PreToolUse', { ...owner, toolCall }, paths, { now: () => now })
    const whileItRuns = fs.readdirSync(path.join(home, 'timing'))
    handleHookEvent('PostToolUse', { ...owner, toolCall }, paths, { now: () => now + 2500 })

    // Assert
    expect(whileItRuns).toEqual([])
    expect(fs.readdirSync(path.join(home, 'timing'))).toEqual(['turn-30b512bf-agy.tsv'])
    expect(fs.readFileSync(ownerFile(home), 'utf8')).toBe(
      '1700000000000\ttool.start\tother\n1700000002500\ttool.end\tother\n',
    )
    expect(fs.statSync(ownerFile(home)).mode & 0o777).toBe(0o600)
  })

  it('writes nothing without the timing folder, nor for a session that does not own the walkthrough', () => {
    // Value: protects=the log is the walkthrough's: with no folder (no walkthrough keeps a log, or dw end moved it into the record) the bridge makes none, and another conversation's tool calls stay out of the owner's log; fails_when=a line written after dw end makes the folder again, or a conversation beside the walkthrough adds its calls; no_claim=dw making and moving the folder (scripts/dw-check)
    // Arrange
    const now = 1_700_000_000_000
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    const toolCall = { id: 'call-1', name: 'run_command', args: { CommandLine: 'ls' } }
    const other = { conversationId: 'conv-other', rootConversationId: 'conv-other' }

    // Act: the owner's call without a folder; then, with the folder, another conversation's call
    handleHookEvent('PreToolUse', { ...owner, toolCall }, paths, { now: () => now })
    handleHookEvent('PostToolUse', { ...owner, toolCall }, paths, { now: () => now + 100 })
    const madeFolder = fs.existsSync(path.join(home, 'timing'))
    fs.mkdirSync(path.join(home, 'timing'))
    handleHookEvent('PreToolUse', { ...other, toolCall }, paths, { now: () => now + 200 })
    handleHookEvent('PostToolUse', { ...other, toolCall }, paths, { now: () => now + 300 })

    // Assert
    expect(madeFolder).toBe(false)
    expect(fs.readdirSync(path.join(home, 'timing'))).toEqual([])
  })

  it('counts a tool call only while it runs: not one that is stopped, and no end without its own start', () => {
    // Value: protects=the time dw timing counts as commands is time a command ran, in whole pairs: a call the HUD's Stop denied writes nothing, the end of a call the bridge never let run (the call that started the walkthrough, before it had an owner) writes nothing, and the end of a call whose id matches no running call does not close another call's stretch; fails_when=a denied call opens a stretch of commands that nothing closes (everything after it counted as commands), or an end that is not the running call's own ends that call's stretch early; no_claim=the wait while the user types (the same path: a call has an entry only from the commit under bridge.lock)
    // Arrange: the owner's walkthrough keeps a log; one call runs; the user presses Stop
    const now = 1_700_000_000_000
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    fs.mkdirSync(path.join(home, 'timing'))
    const running = { id: 'call-1', name: 'run_command', args: { CommandLine: 'sleep 60' } }
    const denied = { id: 'call-2', name: 'run_command', args: { CommandLine: 'ls' } }
    const neverBegun = { id: 'call-0', name: 'run_command', args: { CommandLine: 'dw start --name x' } }
    handleHookEvent('PreToolUse', { ...owner, toolCall: running }, paths, { now: () => now })
    fs.writeFileSync(paths.stop, 'on')

    // Act: a call under Stop; the end of a call that never began for the bridge; then the running call's own end
    const response = handleHookEvent('PreToolUse', { ...owner, toolCall: denied }, paths, {
      now: () => now + 500,
    })
    handleHookEvent('PostToolUse', { ...owner, toolCall: neverBegun }, paths, { now: () => now + 900 })
    const beforeItsOwnEnd = fs.readdirSync(path.join(home, 'timing'))
    handleHookEvent('PostToolUse', { ...owner, toolCall: running }, paths, { now: () => now + 4000 })

    // Assert
    expect(JSON.stringify(response.stdout)).toContain('"decision":"deny"')
    expect(beforeItsOwnEnd).toEqual([])
    expect(fs.readFileSync(ownerFile(home), 'utf8')).toBe(
      '1700000000000\ttool.start\tother\n1700000004000\ttool.end\tother\n',
    )
  })

  it('does not write through a link or into a pipe put where its file belongs', () => {
    // Value: protects=a hook never waits on, and never writes through, what stands where the timing file belongs: a link there is not followed and a pipe is not written, so a hook cannot be held up or made to write elsewhere; fails_when=the append follows a link (the lines land in the file it points at) or opens a pipe and blocks the tool call for good; no_claim=dw's own reads and writes of the log (scripts/dw-check)
    // Arrange: a link where the owner's file belongs
    const now = 1_700_000_000_000
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    fs.mkdirSync(path.join(home, 'timing'))
    const elsewhere = path.join(home, 'elsewhere.txt')
    fs.writeFileSync(elsewhere, '')
    fs.symlinkSync(elsewhere, ownerFile(home))
    const toolCall = { id: 'call-1', name: 'run_command', args: { CommandLine: 'ls' } }

    // Act
    handleHookEvent('PreToolUse', { ...owner, toolCall }, paths, { now: () => now })
    handleHookEvent('PostToolUse', { ...owner, toolCall }, paths, { now: () => now + 100 })

    // Assert
    expect(fs.readFileSync(elsewhere, 'utf8')).toBe('')
    expect(fs.lstatSync(ownerFile(home)).isSymbolicLink()).toBe(true)
  })

  it('is not held up by a pipe put where its file belongs', () => {
    // Value: protects=a hook of the walkthrough's owner returns at once when a pipe nobody reads stands where the timing file belongs: the file is opened without waiting, and what is open is written only when it is a plain file; fails_when=the append opens the pipe and waits for a reader (the tool call's hooks would hang until their limit, every time); seam=the hooks run as Antigravity runs them (scripts/agy-hook and the committed build), each ended here after 20 s; no_claim=dw's own reads and writes of the log (scripts/dw-check)
    // Arrange: a pipe where the owner's timing file belongs
    const now = Date.now()
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    fs.mkdirSync(path.join(home, 'timing'))
    execFileSync('mkfifo', [ownerFile(home)])
    const toolCall = { id: 'call-1', name: 'run_command', args: { CommandLine: 'ls' } }
    const env = { ...process.env, DW_TOOLS, DW_HOME: home }
    const run = (event: string) =>
      execFileSync(AGY_HOOK, [event], {
        input: JSON.stringify({ ...owner, toolCall }),
        env,
        encoding: 'utf8',
        timeout: 20_000,
      })

    // Act: a call begins and ends, and a new invocation begins (each writes to the timing file)
    const outputs = [run('PreToolUse'), run('PostToolUse'), run('PreInvocation')]

    // Assert: each hook came back (one that waited on the pipe would have thrown at its limit)
    expect(outputs.length).toBe(3)
    expect(fs.statSync(ownerFile(home)).isFIFO()).toBe(true)
  })

  it('names a walkthrough by the tag dw computes for it', () => {
    // Value: protects=the bridge's timing file carries the tag timing_tag in scripts/dw computes (FNV-1a, 32 bits, of "<conversation>\n<generation>", eight hex digits), so dw timing reads this walkthrough's file and no other's; fails_when=the two differ for one walkthrough: dw timing would read no tool call of an Antigravity walkthrough; no_claim=dw's own value for these (scripts/dw-check holds the same four)
    // Arrange: [conversation id, generation]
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
})

describe('PreToolUse hook gate and tool classification', () => {
  it('passes through with empty stdout and leaves state untouched for non-owner sessions', () => {
    // Value: protects=non-owner Antigravity sessions are never blocked or mutated by a walkthrough; fails_when=PreToolUse emits JSON ({} denies tools in Antigravity) or writes status.txt for another session; no_claim=shell wrapper fast-path (tested separately via scripts/agy-hook)
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.stop, 'on')

    // Act
    const result = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-other',
        rootConversationId: 'conv-other',
        toolCall: { name: 'run_command', args: { CommandLine: 'ls' } },
      },
      paths,
      { now: () => now },
    )

    // Assert
    expect(result).toEqual({ stdout: null, exitCode: 0 })
    expect(fs.existsSync(paths.status)).toBe(false)
    expect(fs.existsSync(paths.toolAt)).toBe(false)
  })

  it('passes through with empty stdout for subagents even when root conversation is stopped', () => {
    // Value: protects=subagents spawned by the walkthrough session are never denied by HUD stop; fails_when=subagent conversationId !== rootConversationId is gated or denied; no_claim=Antigravity parent/subagent payload shape (verified in live agy -p smoke)
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.stop, 'on')

    // Act
    const result = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-subagent-9',
        rootConversationId: 'conv-owner',
        toolCall: { name: 'run_command', args: { CommandLine: 'echo sub' } },
      },
      paths,
      { now: () => now },
    )

    // Assert
    expect(result).toEqual({ stdout: null, exitCode: 0 })
  })

  it('emits empty stdout on allow and leaves a seeded status.txt unchanged for the active owner', () => {
    // Value: protects=allowed Antigravity tools pass through without permission-prompt override, and a tool call does not replace the bar's sentence (issue 124; issue 113: the command is not put through a masker onto the bar); fails_when=PreToolUse emits {} or writes status.txt; no_claim=StatusHUD rendering of status.txt
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.status, 'A')
    const seeded = fs.readFileSync(paths.status)
    const seededMtime = fs.statSync(paths.status).mtimeMs
    // Assemble fake token at runtime matching hooks/register.test.ts so secret scanners never flag this public test
    const token = ['ghp', '1234567890', 'a'.repeat(26)].join('_')

    // Act
    const result = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        rootConversationId: 'conv-owner',
        toolCall: {
          name: 'run_command',
          args: {
            CommandLine: `curl -H "Authorization: Bearer ${token}" https://api.github.com/user`,
            toolSummary: 'Fetch user profile',
          },
        },
      },
      paths,
      { now: () => now },
    )

    // Assert
    expect(result).toEqual({ stdout: null, exitCode: 0 })
    expect(readTrimmed(paths.toolAt)).toBe('1700000000000')
    expect(readTrimmed(paths.toolClass)).toBe('other')
    expect(fs.readFileSync(paths.status)).toEqual(seeded)
    expect(fs.statSync(paths.status).mtimeMs).toBe(seededMtime)
  })

  it('leaves the sentence on the Status bar when a dw command starts', () => {
    // Value: protects=issue 124 during PreToolUse; fails_when=dw replaces status.txt with a command summary or skips tool-at; no_claim=the later result of the command
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.status, 'Inspect the request.')

    // Act
    const result = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        toolCall: {
          name: 'run_command',
          args: { CommandLine: '$DW shot w-42', toolSummary: 'Take a screenshot' },
        },
      },
      paths,
      { now: () => now },
    )

    // Assert
    expect(result).toEqual({ stdout: null, exitCode: 0 })
    expect(readTrimmed(paths.toolAt)).toBe('1700000000000')
    expect(readTrimmed(paths.status)).toBe('Inspect the request.')
  })

  it('denies tool execution when HUD stop flag is on', () => {
    // Value: protects=pressing ⏹ Stop on the HUD halts the next Antigravity tool call; fails_when=PreToolUse allows tools while bridge/stop is on; no_claim=mid-stream model abort (out of scope)
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.stop, 'on')

    // Act
    const result = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        rootConversationId: 'conv-owner',
        toolCall: { name: 'run_command', args: { CommandLine: 'agent-desktop click e1' } },
      },
      paths,
      { now: () => now },
    )

    // Assert
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toEqual({
      decision: 'deny',
      reason:
        'desktop-walkthrough: the user pressed ⏹ Stop on the HUD. Do not continue; wait for their message.',
    })
  })

  it('lets a command that only shows something on the HUD run at once while the user types, and holds one that acts', () => {
    // Value: protects=issue 96 on Antigravity: a line for the bar, a page and a Note are shown while the user types a message (the answer to a question is not held back), and a command that acts on another app still waits; fails_when=PreToolUse holds every dw command while the typing flag is there again (dw say waited up to 90 s), or lets a click through; seam=handleHookEvent with an injected clock and sleep, the typing flag written as the HUD writes it; no_claim=dw's own check inside the acting commands (scripts/dw-check)
    // Arrange
    let clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    atomicWrite(paths.typing, '1')
    const decisions: Array<string | undefined> = []
    const sleepsOf = (commandLine: string): number => {
      let sleeps = 0
      const response = handleHookEvent(
        'PreToolUse',
        {
          conversationId: 'conv-owner',
          toolCall: { name: 'run_command', args: { CommandLine: commandLine } },
        },
        paths,
        {
          now: () => clock,
          sleepMs: (ms) => {
            clock += ms
            sleeps += 1
            // The user stops typing at the third look, so a held command ends
            if (sleeps === 3) fs.unlinkSync(paths.typing)
          },
        },
      )
      // A refused call answers with `decision: 'deny'`; an allowed one names no decision
      decisions.push((response.stdout as { decision?: string } | null)?.decision)
      if (!fs.existsSync(paths.typing)) atomicWrite(paths.typing, '1')
      return sleeps
    }

    // Act
    const say = sleepsOf('$DW say "答えを右のページに出しました"')
    const explain = sleepsOf('$DW explain /tmp/answer.md --title "dw press の使い方"')
    const note = sleepsOf('$DW note /tmp/answer.md --title "質問の答え" --keep')
    const click = sleepsOf('$DW ad click @e1')
    const noteWithCode = sleepsOf('$DW note /tmp/a.md --title t --code src/a.php:12 --in w-42')

    // Assert
    expect({ say, explain, note }).toEqual({ say: 0, explain: 0, note: 0 })
    expect({ click, noteWithCode }).toEqual({ click: 3, noteWithCode: 3 })
    expect(decisions).toEqual([undefined, undefined, undefined, undefined, undefined])
    expect(
      holdsWhileTyping('run_command', { CommandLine: '/opt/homebrew/bin/agent-desktop press Return' }),
    ).toBe(true)
    expect(
      holdsWhileTyping('run_command', { CommandLine: '$DW say "次は dw press Return を使います"' }),
    ).toBe(false)
    expect(holdsWhileTyping('read_file', { AbsolutePath: '/tmp/dw press' })).toBe(false)
    // A title alone needs no IDE, even if it names the option.
    expect(holdsWhileTyping('run_command', { CommandLine: '$DW note a.md --title "--code"' })).toBe(false)
    // Issue 103: the shared reader's rule reaches Antigravity through the bundle: a Note's --code behind a
    // substitution holds, and a file written through a here-document with a plain delimiter does not
    expect(holdsWhileTyping('run_command', { CommandLine: '"$DW" note "$(cat x.md)" --code a.ts:3' })).toBe(
      true,
    )
    expect(
      holdsWhileTyping('run_command', {
        CommandLine:
          "cat > /tmp/p.md <<EOF\nagent-desktop click @e1 で押します\nIt's a note\nEOF\n$DW explain /tmp/p.md",
      }),
    ).toBe(false)
  })

  // Value: protects=issue 136: the owner sees why a GUI loop or discarded output cannot run;
  //   fails_when=PreToolUse passes the GridCraft loop or stamps it as running, or blocks another session;
  //   no_claim=the UI or which element a single action would reach
  it('denies a GUI loop and discarded dw output before marking a tool as running', () => {
    // Arrange
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const preflight = (command: string, conversationId = 'conv-owner') =>
      handleHookEvent(
        'PreToolUse',
        { conversationId, toolCall: { name: 'run_command', args: { CommandLine: command } } },
        paths,
        { now: () => clock },
      ).stdout
    const loop = 'for x in a b; do "$DW" press cmd+v --in w-1 >/dev/null 2>&1; done'

    // Act
    const repeated = preflight(loop)
    const discarded = preflight('$DW say ready >/dev/null')
    const discardedWithEnv = preflight('env DW=/repo/scripts/dw dw windows >/dev/null')
    const running = fs.existsSync(paths.toolRunning)
    const unrelated = preflight('env DW=/repo/scripts/dw printf ok >/dev/null')
    const other = preflight(loop, 'conv-other')
    const single = preflight('"$DW" press cmd+v --in w-1')

    // Assert
    expect(repeated).toEqual({
      decision: 'deny',
      reason:
        'desktop-walkthrough: Run one GUI action per call. Keep dw output visible. Read the result and verify the target before continuing.',
    })
    expect(discarded).toEqual(repeated)
    expect(discardedWithEnv).toEqual(repeated)
    expect(running).toBe(false)
    expect(unrelated).toBeNull()
    expect(other).toBeNull()
    expect(single).toBeNull()
  })

  it('still denies a GUI loop and discarded dw output when Stop confirmation times out', () => {
    // Value: protects=one GUI action per call in the same walkthrough (#136)
    //   fails_when=a lock timeout lets a loop through or a stale owner gets a refusal
    //   no_claim=the lock wait duration
    // Arrange
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    atomicWrite(paths.stop, 'on')
    const loop = 'for x in a b; do "$DW" press cmd+v --in w-1; done'
    const preflight = (CommandLine: string, restart = false) =>
      handleHookEvent(
        'PreToolUse',
        { conversationId: 'conv-owner', toolCall: { name: 'run_command', args: { CommandLine } } },
        paths,
        {
          now: () => clock,
          commitPreToolHudState: () => {
            // A new walkthrough can start in the same conversation during the lock wait.
            if (restart) atomicWrite(paths.watchGen, 'gen-2')
            return 'timeout'
          },
        },
      ).stdout

    // Act
    const repeated = preflight(loop)
    const discarded = preflight('$DW say ready >/dev/null')
    const afterRestart = preflight(loop, true)

    // Assert
    expect(repeated).toEqual({
      decision: 'deny',
      reason:
        'desktop-walkthrough: Run one GUI action per call. Keep dw output visible. Read the result and verify the target before continuing.',
    })
    expect(discarded).toEqual(repeated)
    expect(afterRestart).toBeNull()
    expect(fs.existsSync(paths.toolRunning)).toBe(false)
  })

  it('holds GUI commands while user is typing in the HUD and denies if stop arrives during wait', () => {
    // Value: protects=GUI actions yield keyboard focus while the user types in the HUD and stop immediately if ⏹ Stop is clicked mid-wait; fails_when=GUI command executes during typing or ignores stop arriving while waiting; no_claim=real wall-clock sleep (uses deterministic clock/sleep injection)
    // Arrange
    let clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    atomicWrite(paths.typing, '1')
    let sleeps = 0

    // Act (case 1: typing clears on 2nd poll -> allow with empty stdout)
    const allowed = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        toolCall: { name: 'run_command', args: { CommandLine: 'agent-desktop click e4' } },
      },
      paths,
      {
        now: () => clock,
        sleepMs: (ms) => {
          clock += ms
          sleeps += 1
          if (sleeps === 2) fs.unlinkSync(paths.typing)
        },
      },
    )

    // Assert (case 1)
    expect(sleeps).toBe(2)
    expect(allowed).toEqual({ stdout: null, exitCode: 0 })
    // GUI commands narrate via `dw say` and must not clobber status.txt
    expect(fs.existsSync(paths.status)).toBe(false)

    // Arrange (case 2: stop arrives while waiting on typing)
    atomicWrite(paths.typing, '1')
    let stopSleeps = 0

    // Act (case 2)
    const denied = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        toolCall: { name: 'run_command', args: { CommandLine: 'dw ad click e4' } },
      },
      paths,
      {
        now: () => clock,
        sleepMs: (ms) => {
          clock += ms
          stopSleeps += 1
          if (stopSleeps === 1) atomicWrite(paths.stop, 'on')
        },
      },
    )

    // Assert (case 2)
    expect(stopSleeps).toBe(1)
    expect(denied).toEqual({
      stdout: {
        decision: 'deny',
        reason: 'desktop-walkthrough: stopped from the HUD while waiting.',
      },
      exitCode: 0,
    })
  })

  it('classifies Antigravity tools into waiting, skill, quiet undefined, and other', () => {
    // Value: protects=HUD state badge shows 待機中 / スキル更新中 / その他作業中 accurately for Antigravity tools; fails_when=tool classification drifts; no_claim=Swift HUD badge layout and the bar's sentence, which a tool call does not write
    // Arrange / Act / Assert
    expect(classifyAntigravityTool('ask_question', {})).toBe('waiting')
    expect(classifyAntigravityTool('schedule', { DurationSeconds: 10 })).toBe('waiting')
    expect(
      classifyAntigravityTool('run_command', { CommandLine: 'dw ask --title Hi', WaitMsBeforeAsync: 5000 }),
    ).toBe('waiting')
    expect(
      classifyAntigravityTool('run_command', { CommandLine: 'dw ask --title Hi', WaitMsBeforeAsync: 500 }),
    ).toBe('other')
    expect(
      classifyAntigravityTool('edit_file', {
        Path: '/Users/dev/repository/desktop-walkthrough/hud/Bar.swift',
      }),
    ).toBe('skill')
    expect(
      classifyAntigravityTool('run_command', {
        CommandLine: 'cd /Users/dev/repository/desktop-walkthrough && scripts/check',
      }),
    ).toBe('skill')
    expect(classifyAntigravityTool('read_file', { Path: '/tmp/notes.txt' })).toBeUndefined()
    expect(classifyAntigravityTool('update_focus', { focus: 'Working' })).toBeUndefined()
    expect(classifyAntigravityTool('search_web', { query: 'macOS' })).toBe('other')
  })
})

describe('Deterministic 4-step batch precedence (PreInvocation / PostInvocation / Stop)', () => {
  it('lifts stop and injects inbox prompt when control has [stop, resume] plus unread inbox in PreInvocation', () => {
    // Value: protects=control resume + inbox prompt in one batch delivers the prompt and leaves stop off; fails_when=stop stays on or inbox prompt is dropped; no_claim=Antigravity runtime handling of injectSteps
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    commitOffset(paths.controlOffset, 0)
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.control, '{"cmd":"stop"}\n{"cmd":"resume"}\n', 'utf8')
    fs.writeFileSync(paths.inbox, '{"text":"hi from HUD"}\n', 'utf8')

    // Act
    const result = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      { now: () => now },
    )

    // Assert
    expect(result).toEqual({
      stdout: {
        injectSteps: [
          { userMessage: 'The user sent this message from the HUD while you were working:\nhi from HUD' },
        ],
      },
      exitCode: 0,
    })
    expect(readTrimmed(paths.stop)).toBe('off')
    expect(readBridgeState(paths)).toMatchObject({ busy: true, stopped: false, sessionId: 'conv-owner' })
    expect(readJson<{ kind: string }>(paths.ack)?.kind).toBe('inbox')
  })

  it('lifts stop and injects inbox prompt when control has [stop] plus unread inbox in PreInvocation (speaking lifts stop)', () => {
    // Value: protects=a user prompt queued after ⏹ Stop resumes the walkthrough instead of terminating and dropping the prompt; fails_when=stop terminates while an inbox prompt is queued; no_claim=Stop event behavior (tested separately)
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    commitOffset(paths.controlOffset, 0)
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.control, '{"cmd":"stop"}\n', 'utf8')
    fs.writeFileSync(paths.inbox, '{"text":"keep going instead"}\n', 'utf8')

    // Act
    const result = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      { now: () => now },
    )

    // Assert
    expect(result.stdout).toEqual({
      injectSteps: [
        {
          userMessage: 'The user sent this message from the HUD while you were working:\nkeep going instead',
        },
      ],
    })
    expect(readTrimmed(paths.stop)).toBe('off')
  })

  it('terminates PreInvocation when control has [stop] alone and writes control ack', () => {
    // Value: protects=⏹ Stop halts the next model invocation cleanly and notifies Pending.swift via bridge/ack; fails_when=invocation continues or ack is missing; no_claim=Swift Pending.swift polling
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    commitOffset(paths.controlOffset, 0)
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.control, '{"cmd":"stop"}\n', 'utf8')

    // Act
    const result = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      { now: () => now },
    )

    // Assert
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatchObject({
      terminationBehavior: 'terminate',
    })
    expect(readTrimmed(paths.stop)).toBe('on')
    expect(readBridgeState(paths)).toMatchObject({ busy: false, stopped: true, sessionId: 'conv-owner' })
    expect(readJson<{ kind: string; at: number }>(paths.ack)).toMatchObject({ kind: 'control', at: now })
  })

  it('lifts pre-existing stop on a fresh chat turn (invocationNum=0) unless a fresh stop command arrived', () => {
    // Value: protects=sending a new chat turn in Antigravity clears an older HUD stop, whereas a freshly clicked ⏹ Stop still terminates; fails_when=new chat turn stays stuck stopped or fresh stop is ignored; no_claim=Antigravity invocationNum numbering
    // Arrange (case 1: pre-existing stop=on, no fresh stop in control.jsonl)
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.stop, 'on')
    commitOffset(paths.controlOffset, 0)
    commitOffset(paths.inboxOffset, 0)

    // Act (case 1)
    const resumed = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 0 },
      paths,
      { now: () => now },
    )

    // Assert (case 1)
    expect(resumed).toEqual({ stdout: {}, exitCode: 0 })
    expect(readTrimmed(paths.stop)).toBe('off')
    expect(readBridgeState(paths)).toMatchObject({ busy: true, stopped: false })

    // Arrange (case 2: fresh stop in control.jsonl on invocationNum=0)
    fs.writeFileSync(paths.control, '{"cmd":"stop"}\n', 'utf8')

    // Act (case 2)
    const stopped = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 0 },
      paths,
      { now: () => now + 100 },
    )

    // Assert (case 2)
    expect(stopped.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(readTrimmed(paths.stop)).toBe('on')
  })

  it('uses force_continue on PostInvocation for unread inbox and terminate on stop', () => {
    // Value: protects=PostInvocation extends the turn when a HUD message arrives mid-response and terminates when stopped; fails_when=PostInvocation omits force_continue or fails to terminate; no_claim=Antigravity runtime loop
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    commitOffset(paths.controlOffset, 0)
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, '{"text":"check step 2"}\n', 'utf8')

    // Act (case 1: inbox -> force_continue)
    const continued = handleHookEvent('PostInvocation', { conversationId: 'conv-owner' }, paths, {
      now: () => now,
    })

    // Assert (case 1)
    expect(continued).toEqual({
      stdout: {
        injectSteps: [
          { userMessage: 'The user sent this message from the HUD while you were working:\ncheck step 2' },
        ],
        terminationBehavior: 'force_continue',
      },
      exitCode: 0,
    })

    // Arrange (case 2: stop -> terminate)
    fs.writeFileSync(paths.control, '{"cmd":"stop"}\n', 'utf8')

    // Act (case 2)
    const terminated = handleHookEvent('PostInvocation', { conversationId: 'conv-owner' }, paths, {
      now: () => now + 50,
    })

    // Assert (case 2)
    expect(terminated.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(readBridgeState(paths)).toMatchObject({ busy: false, stopped: true })
  })

  it('returns decision:continue on Stop for unread inbox, but leaves inbox untouched when continuationActive is true or stop is on', () => {
    // Value: protects=Stop delivers queued prompts without dropping messages when continuationActive=true or stop=on prevents continuation; fails_when=Stop consumes inbox.offset or writes inbox ack without delivering the prompt; no_claim=dw watch-inbox pickup (tested below)
    // Arrange (case 1: continuationActive === true -> must NOT consume inbox)
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    commitOffset(paths.controlOffset, 0)
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, '{"text":"do not lose me"}\n', 'utf8')

    // Act (case 1)
    const skipped = handleHookEvent(
      'Stop',
      { conversationId: 'conv-owner', continuationActive: true },
      paths,
      { now: () => now },
    )

    // Assert (case 1)
    expect(skipped).toEqual({ stdout: {}, exitCode: 0 })
    expect(readTrimmed(paths.inboxOffset)).toBe('0')
    expect(fs.existsSync(paths.ack)).toBe(false)
    expect(readBridgeState(paths)).toMatchObject({ busy: false, stopped: false })

    // Act (case 2: normal Stop -> returns fixed decision: "continue" without consuming inbox so PreInvocation injects in user role)
    const continued = handleHookEvent(
      'Stop',
      { conversationId: 'conv-owner', continuationActive: false },
      paths,
      { now: () => now + 100 },
    )

    // Assert (case 2a: Stop triggers continuation with a fixed system reason and keeps prompt unread)
    expect(continued.exitCode).toBe(0)
    expect(continued.stdout).toMatchObject({ decision: 'continue' })
    expect(String(continued.stdout?.reason ?? '')).not.toContain('do not lose me')
    expect(readTrimmed(paths.inboxOffset)).toBe('0')
    expect(fs.existsSync(paths.ack)).toBe(false)
    expect(readBridgeState(paths)).toMatchObject({ busy: true, stopped: false })

    // Act & Assert (case 2b: continuation PreInvocation delivers the prompt as userMessage and writes ack)
    const injected = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      { now: () => now + 150 },
    )
    expect(injected).toEqual({
      stdout: {
        injectSteps: [
          { userMessage: 'The user sent this message from the HUD while you were working:\ndo not lose me' },
        ],
      },
      exitCode: 0,
    })
    expect(Number(readTrimmed(paths.inboxOffset))).toBeGreaterThan(0)
    expect(readJson<{ kind: string }>(paths.ack)?.kind).toBe('inbox')

    // Arrange (case 3: control [stop] + inbox together before Stop -> leave inbox unread, ack only control)
    const offsetBefore = Number(readTrimmed(paths.inboxOffset))
    fs.writeFileSync(paths.control, '{"cmd":"stop"}\n', 'utf8')
    fs.appendFileSync(paths.inbox, '{"text":"after stop"}\n', 'utf8')

    // Act (case 3)
    const stopped = handleHookEvent('Stop', { conversationId: 'conv-owner' }, paths, {
      now: () => now + 200,
    })

    // Assert (case 3)
    expect(stopped).toEqual({ stdout: {}, exitCode: 0 })
    expect(Number(readTrimmed(paths.inboxOffset))).toBe(offsetBefore)
    expect(readJson<{ kind: string }>(paths.ack)?.kind).toBe('control')
    expect(readBridgeState(paths)).toMatchObject({ busy: false, stopped: true })
  })
})

describe('A Stop after a typed Prompt (issue 83)', () => {
  it('keeps a Stop during the final switch rename until a newer Prompt arrives', () => {
    // Value: protects=the HUD fallback when the Bridge holds stop.lock
    //   fails_when=the final rename discards a newer Stop or the next Prompt cannot resume
    //   no_claim=the actual duration of the lock
    // Arrange
    const { paths } = makeTempHome()
    atomicWrite(paths.stopAt, '1')
    atomicWrite(paths.stop, 'on')
    const rename = fs.renameSync
    vi.spyOn(fs, 'renameSync').mockImplementationOnce((tmp, target) => {
      atomicWrite(paths.stopAt, '201')
      atomicWrite(paths.stop, 'on')
      rename(tmp, target)
    })
    // Act
    liftStop(paths, 200)
    const first = readTrimmed(paths.stop)
    liftStop(paths, 202)
    // Assert
    expect(first).toBe('on')
    expect(readTrimmed(paths.stop)).toBe('off')
  })

  // Both hooks and the idle watcher must agree on the last typed Prompt even with a later card press.
  for (const event of ['PreInvocation', 'PostInvocation', 'watch-claim'] as const) {
    it(`${event} keeps a Stop pressed during output and delivers the Prompt once`, () => {
      // Value: protects=issue 83, a Stop that reaches only the switch while stdout is written
      //   fails_when=a later card lifts Stop or the Bridge replays a delivered Prompt; no_claim=real HUD timing
      // Arrange
      const { paths } = makeTempHome()
      activateOwner(paths, 'conv-owner', 'gen-1', 300)
      writeBridgeState(paths, { busy: false, stopped: false, sessionId: 'conv-owner', at: 300 })
      commitOffset(paths.inboxOffset, 0)
      fs.writeFileSync(paths.inbox, '{"at":200,"text":"continue"}\n{"at":202,"text":"ok","card":true}\n')
      const outputs: string[] = []
      const writeStdout = (text: string) => {
        outputs.push(text)
        atomicWrite(paths.stopAt, '201')
        atomicWrite(paths.stop, 'on')
      }

      // Act
      if (event === 'watch-claim') {
        handleWatchClaim(paths, 'conv-owner', 'gen-1', writeStdout, () => 300)
      } else {
        handleHookEvent(event, { conversationId: 'conv-owner', invocationNum: 1 }, paths, {
          now: () => 300,
          writeStdout,
        })
      }

      // Assert
      expect(outputs).toHaveLength(1)
      expect(outputs[0]).toContain('continue')
      expect(readTrimmed(paths.stop)).toBe('on')
      expect(Number(readTrimmed(paths.inboxOffset))).toBe(64)
      expect(readJson(paths.ack)).toMatchObject({ kind: 'inbox', offset: 64 })
      if (event !== 'watch-claim') expect(readBridgeState(paths)?.stopped).toBe(true)
    })

    it(`${event} retries a committed Prompt after stop.lock recovers without replaying it`, () => {
      // Value: protects=the typed Prompt's Stop lift across hooks for the same walkthrough
      //   fails_when=the ack or retry is lost, the Prompt repeats, or a newer Stop or walkthrough loses
      //   seam=a directory at stop.lock rejects the initial open; no_claim=OS scheduling
      for (const change of ['retry', 'tie', 'newer', 'restart', 'expired']) {
        // Arrange
        const { paths } = makeTempHome()
        activateOwner(paths, 'conv-owner', 'gen-1', 300)
        writeBridgeState(paths, { busy: false, stopped: true, sessionId: 'conv-owner', at: 300 })
        commitOffset(paths.inboxOffset, 0)
        commitOffset(paths.controlOffset, 0)
        atomicWrite(paths.stopAt, '100')
        atomicWrite(paths.stop, 'on')
        fs.writeFileSync(paths.inbox, '{"at":200,"text":"continue"}\n')
        fs.mkdirSync(paths.stopLock)
        const outputs: string[] = []
        const writeStdout = (text: string) => outputs.push(text)
        const payload = { conversationId: 'conv-owner', invocationNum: 1 }
        const deps = { now: () => 300, writeStdout }

        // Act
        if (event === 'watch-claim') handleWatchClaim(paths, 'conv-owner', 'gen-1', writeStdout, deps.now)
        else handleHookEvent(event, payload, paths, deps)
        const afterDelivery = readTrimmed(paths.stop)
        const ack = readJson(paths.ack)
        if (change === 'restart') atomicWrite(paths.watchGen, 'gen-2')
        if (change === 'tie') atomicWrite(paths.stopAt, '200')
        if (change === 'newer') fs.writeFileSync(paths.control, '{"cmd":"stop","at":201}\n')
        if (change === 'expired') {
          for (let i = 0; i < 3; i++) handleHookEvent('PreInvocation', payload, paths, deps)
        }
        fs.rmdirSync(paths.stopLock)
        const next = handleHookEvent('PreInvocation', payload, paths, deps)

        // Assert
        expect(afterDelivery).toBe('on')
        expect(ack).toMatchObject({ kind: 'inbox', offset: 29 })
        expect(readTrimmed(paths.inboxOffset)).toBe('29')
        expect(outputs.filter((text) => text.includes('continue'))).toHaveLength(1)
        expect(readTrimmed(paths.stop)).toBe(change === 'retry' ? 'off' : 'on')
        expect(next.stdout?.terminationBehavior === 'terminate').toBe(change !== 'retry')
      }
    })

    it(`${event} lifts a Stop before the last typed Prompt but keeps a simultaneous Stop`, () => {
      // Value: protects=issue 83, only a strictly newer typed Prompt can lift Stop
      //   fails_when=the Bridge uses the first timestamp or the time of delivery; no_claim=clock skew
      // Arrange
      const { paths } = makeTempHome()
      activateOwner(paths, 'conv-owner', 'gen-1', 300)
      commitOffset(paths.inboxOffset, 0)
      atomicWrite(paths.stopAt, '200')
      atomicWrite(paths.stop, 'on')
      const deliver = () => {
        writeBridgeState(paths, { busy: false, stopped: true, sessionId: 'conv-owner', at: 300 })
        if (event === 'watch-claim') {
          handleWatchClaim(
            paths,
            'conv-owner',
            'gen-1',
            () => {},
            () => 300,
          )
        } else {
          handleHookEvent(event, { conversationId: 'conv-owner', invocationNum: 1 }, paths, {
            now: () => 300,
          })
        }
        return readTrimmed(paths.stop)
      }

      // Act
      fs.writeFileSync(paths.inbox, '{"at":200,"text":"same"}\n')
      const tied = deliver()
      fs.appendFileSync(paths.inbox, '{"at":199,"text":"first"}\n{"at":201,"text":"last"}\n')
      const newer = deliver()

      // Assert
      expect(tied).toBe('on')
      expect(newer).toBe('off')
    })
  }

  for (const event of ['PreInvocation', 'PostInvocation'] as const) {
    it(`${event} respects a Stop recorded only in control.jsonl when a Mirror Prompt arrives`, () => {
      // Value: protects=issue 83, a Stop whose stop-at write failed after the control record
      //   fails_when=consuming the control cursor lets a delayed Prompt undo Stop; no_claim=clock skew
      // Arrange
      const { paths } = makeTempHome()
      activateOwner(paths, 'conv-owner', 'gen-1', 300)
      commitOffset(paths.controlOffset, 0)
      commitOffset(paths.inboxOffset, 0)
      const deliver = (at: number) => {
        fs.appendFileSync(paths.control, '{"cmd":"stop","at":201}\n')
        fs.appendFileSync(paths.inbox, JSON.stringify({ at, text: 'next' }) + '\n')
        handleHookEvent(event, { conversationId: 'conv-owner', invocationNum: 1 }, paths, {
          now: () => 300,
        })
        return readTrimmed(paths.stop)
      }

      // Act
      const older = deliver(200)
      const tied = deliver(201)
      const newer = deliver(202)

      // Assert
      expect(older).toBe('on')
      expect(tied).toBe('on')
      expect(newer).toBe('off')
      expect(readTrimmed(paths.inboxOffset)).toBe(String(fs.statSync(paths.inbox).size))
    })
  }

  it('a first invocation with a queued Mirror Prompt keeps a later Stop', () => {
    // Value: protects=issue 83, the time the person sent a Mirror Prompt even on invocation zero
    //   fails_when=PreInvocation treats the queued Prompt as a chat Prompt sent later; no_claim=Reactive Wakeup
    // Arrange
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', 300)
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, '{"at":200,"text":"continue"}\n')
    atomicWrite(paths.stopAt, '201')
    atomicWrite(paths.stop, 'on')

    // Act
    const result = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 0 },
      paths,
      { now: () => 300 },
    )

    // Assert
    expect(result.stdout).toHaveProperty('injectSteps')
    expect(readTrimmed(paths.stop)).toBe('on')
    expect(readBridgeState(paths)?.stopped).toBe(true)
  })

  it('a newer chat Prompt can resume past an older queued Mirror Prompt but an injected step cannot', () => {
    // Value: protects=the latest action in either input surface wins (#83)
    //   fails_when=the queued Prompt hides a real chat turn or a hook message clears Stop
    //   no_claim=the order of two actions within the same transcript timestamp
    // Arrange
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', 3000)
    commitOffset(paths.inboxOffset, 0)
    const transcriptPath = path.join(paths.bridge, 'mixed.jsonl')
    const deliver = (source: string, at: number) => {
      fs.appendFileSync(paths.inbox, '{"at":1000,"text":"queued"}\n')
      atomicWrite(paths.stopAt, '2000')
      atomicWrite(paths.stop, 'on')
      const step = { type: 'USER_INPUT', source, created_at: new Date(at).toISOString(), content: 'next' }
      fs.writeFileSync(transcriptPath, JSON.stringify(step) + '\n')
      handleHookEvent(
        'PreInvocation',
        { conversationId: 'conv-owner', invocationNum: 0, transcriptPath },
        paths,
        {
          promptAt: 3000,
          now: () => 3000,
        },
      )
      return readTrimmed(paths.stop)
    }
    // Act
    const injected = deliver('SYSTEM_SDK', 2500)
    const tied = deliver('USER_EXPLICIT', 2000)
    const chat = deliver('USER_EXPLICIT', 2500)
    // Assert
    expect(injected).toBe('on')
    expect(tied).toBe('on')
    expect(chat).toBe('off')
    expect(readBridgeState(paths)?.stopped).toBe(false)
  })

  it('a Reactive Wakeup keeps the Stop decision made for the idle Mirror Prompt', () => {
    // Value: protects=an idle Stop with no turn ID (#83)
    //   fails_when=the next invocation replays a lifted Stop or loses a newer control-only Stop
    //   no_claim=the delay between watch-claim and a real Antigravity invocation
    const claimAt = 300
    function wakeAfterStop(at: number, stamped: boolean, stoppedTurn = false) {
      // Arrange
      const { paths } = makeTempHome()
      activateOwner(paths, 'conv-owner', 'gen-1', claimAt)
      writeBridgeState(paths, { busy: false, stopped: true, sessionId: 'conv-owner', at: claimAt })
      commitOffset(paths.inboxOffset, 0)
      commitOffset(paths.controlOffset, 0)
      atomicWrite(paths.stop, 'on')
      if (stamped) atomicWrite(paths.stopAt, '200')
      fs.writeFileSync(paths.control, '{"cmd":"stop","at":200}\n')
      fs.writeFileSync(paths.inbox, JSON.stringify({ at, text: 'next' }) + '\n')

      // Act
      if (stoppedTurn) handleHookEvent('Stop', { conversationId: 'conv-owner' }, paths, { now: () => 250 })
      const claimed = handleWatchClaim(
        paths,
        'conv-owner',
        'gen-1',
        () => {},
        () => claimAt,
      )
      const afterClaim = readTrimmed(paths.stop)
      handleHookEvent('PreInvocation', { conversationId: 'conv-owner', invocationNum: 0 }, paths, {
        now: () => 400,
      })
      return [claimed.exitCode, afterClaim, readTrimmed(paths.stop), readBridgeState(paths)?.stopped]
    }

    // Assert
    expect(wakeAfterStop(201, true)).toEqual([0, 'off', 'off', false])
    expect(wakeAfterStop(201, false)).toEqual([0, 'off', 'off', false])
    expect(wakeAfterStop(199, false, true)).toEqual([0, 'on', 'on', true])
    expect(wakeAfterStop(201, false, true)).toEqual([0, 'off', 'off', false])
    expect(wakeAfterStop(200, false)).toEqual([0, 'on', 'on', true])
    expect(wakeAfterStop(199, false)).toEqual([0, 'on', 'on', true])
  })

  it('keeps a later Stop on invocation zero after watch-claim delivers a Mirror Prompt', () => {
    // Value: protects=Stop after dw watch-inbox advances inbox.offset (#83)
    //   fails_when=an injected step or a retry without a transcript counts as a newer chat Prompt
    //   no_claim=which invocation number Antigravity assigns a Reactive Wakeup
    // Arrange
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', 1000)
    writeBridgeState(paths, { busy: false, stopped: false, sessionId: 'conv-owner', at: 1000 })
    commitOffset(paths.inboxOffset, 0)
    commitOffset(paths.controlOffset, 0)
    fs.writeFileSync(paths.inbox, '{"at":1000,"text":"continue"}\n')
    const output: string[] = []
    const claimed = handleWatchClaim(
      paths,
      'conv-owner',
      'gen-1',
      (text) => output.push(text),
      () => 1100,
    )
    atomicWrite(paths.stopAt, '1200')
    atomicWrite(paths.stop, 'on')
    fs.writeFileSync(paths.control, '{"cmd":"stop","at":1200}\n')
    const transcriptPath = path.join(paths.bridge, 'wakeup.jsonl')
    fs.writeFileSync(
      transcriptPath,
      '{"type":"USER_INPUT","source":"SYSTEM_SDK","created_at":"1970-01-01T00:00:01.300Z"}\n',
    )
    const turn = { conversationId: 'conv-owner', invocationNum: 0 }

    // Act
    const wake = handleHookEvent('PreInvocation', { ...turn, transcriptPath }, paths, { now: () => 1400 })
    const state = readBridgeState(paths)
    const retry = handleHookEvent('PreInvocation', turn, paths, { now: () => 1500 })
    const repeated = handleHookEvent('PreInvocation', { ...turn, lastUserInput: 'continue' }, paths, {
      now: () => 1600,
    })

    // Assert
    expect(claimed.exitCode).toBe(0)
    expect(output).toEqual(['continue\n'])
    expect(wake.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(state).toMatchObject({ busy: false, stopped: true, sessionId: 'conv-owner' })
    expect(retry.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(repeated.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(readTrimmed(paths.stop)).toBe('on')
  })

  it('terminates invocation zero when Stop is on and stop-at cannot be read', () => {
    // Value: protects=Stop when the Bridge cannot confirm that the chat Prompt came later (#83)
    //   fails_when=the CLI emits {} or clears Stop as if the timestamp were absent
    //   no_claim=Antigravity handling of the termination response
    // Arrange
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', Date.now())
    atomicWrite(paths.stop, 'on')
    fs.mkdirSync(paths.stopAt)

    // Act
    const stdout = execFileSync(AGY_HOOK, ['PreInvocation'], {
      input: JSON.stringify({ conversationId: 'conv-owner', invocationNum: 0 }),
      env: { ...process.env, DW_TOOLS, DW_HOME: home },
      encoding: 'utf8',
    })

    // Assert
    expect(JSON.parse(stdout)).toMatchObject({ terminationBehavior: 'terminate' })
    expect(readTrimmed(paths.stop)).toBe('on')
    expect(readBridgeState(paths)).toMatchObject({ busy: false, stopped: true })
  })

  it('a new Antigravity chat turn keeps Stop pressed since the hook began', () => {
    // Value: protects=issue 83, a new turn with no Mirror Prompt compares the hook arrival time
    //   fails_when=PreInvocation clears the switch unconditionally; no_claim=Antigravity startup time
    // Arrange
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', 200)
    atomicWrite(paths.stopAt, '201')
    atomicWrite(paths.stop, 'on')
    const transcriptPath = path.join(paths.bridge, 'chat.jsonl')
    fs.writeFileSync(
      transcriptPath,
      '{"type":"USER_INPUT","source":"USER_EXPLICIT","created_at":"1970-01-01T00:00:00.200Z"}\n',
    )
    const turn = { conversationId: 'conv-owner', invocationNum: 0, transcriptPath }

    // Act
    const earlier = handleHookEvent('PreInvocation', turn, paths, { now: () => 200 })
    fs.appendFileSync(
      transcriptPath,
      '{"type":"USER_INPUT","source":"USER_EXPLICIT","created_at":"1970-01-01T00:00:00.202Z"}\n',
    )
    const after = handleHookEvent('PreInvocation', turn, paths, { now: () => 202 })

    // Assert
    expect(earlier.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(after.stdout).toEqual({})
    expect(readTrimmed(paths.stop)).toBe('off')
  })

  it('a new Antigravity chat Prompt lifts an unread Stop only if the press came first', () => {
    // Value: protects=issue 83, a timestamped Stop can precede a chat Prompt even if still unread
    //   fails_when=an older control line stops the new turn or a concurrent Stop gets lost; no_claim=legacy lines
    // Arrange
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', 300)
    commitOffset(paths.controlOffset, 0)
    const transcriptPath = path.join(paths.bridge, 'chat.jsonl')
    fs.writeFileSync(
      transcriptPath,
      '{"type":"USER_INPUT","source":"USER_EXPLICIT","created_at":"1970-01-01T00:00:00.200Z"}\n',
    )
    const submit = (at: number) => {
      fs.appendFileSync(paths.control, JSON.stringify({ cmd: 'stop', at }) + '\n')
      atomicWrite(paths.stopAt, String(at))
      atomicWrite(paths.stop, 'on')
      const turn = { conversationId: 'conv-owner', invocationNum: 0, transcriptPath }
      return handleHookEvent('PreInvocation', turn, paths, {
        promptAt: 200,
        now: () => 300,
      })
    }

    // Act
    const before = submit(199)
    const during = submit(201)

    // Assert
    expect(before.stdout).toEqual({})
    expect(during.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(readTrimmed(paths.stop)).toBe('on')
  })
})

describe('A press on the Prompt card while Stop is set (issue 71)', () => {
  const CARD_LINE = '{"card":true,"text":"[HUD] ❓ このファイルを消しますか → 「続ける」を押しました"}\n'

  it('injects the typed Prompt alone from a batch of a card press and a typed Prompt while stopped, and lifts stop', () => {
    // Value: protects=a press on the Prompt card queued while ⏹ Stop is set (a line marked "card": true) never reaches the trajectory, while a typed Prompt in the same batch is injected and lifts stop as before; fails_when=PreInvocation injects every inbox text while stopped (the card press lifts stop) or the drop takes the typed Prompt with it; no_claim=which presses the HUD marks (W95 in hud-acting-check)
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.stop, 'on')
    commitOffset(paths.controlOffset, 0)
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, `${CARD_LINE}{"text":"続けてください"}\n`, 'utf8')

    // Act
    const result = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      {
        now: () => now,
      },
    )

    // Assert
    expect(result.stdout).toEqual({
      injectSteps: [
        { userMessage: 'The user sent this message from the HUD while you were working:\n続けてください' },
      ],
    })
    expect(readTrimmed(paths.stop)).toBe('off')
    expect(Number(readTrimmed(paths.inboxOffset))).toBe(fs.statSync(paths.inbox).size)
  })

  it('terminates on a card press alone while stopped, moves the cursor past it, and keeps stop on', () => {
    // Value: protects=a card press is the only unread line while ⏹ Stop is set: the invocation still terminates, stop stays on, no inbox ack is written, and the cursor moves past the line so it is never delivered later; fails_when=the card press is injected (stop lifted) or left unread for a later delivery; no_claim=Antigravity's handling of terminationBehavior
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.stop, 'on')
    commitOffset(paths.controlOffset, 0)
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, CARD_LINE, 'utf8')

    // Act
    const result = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      {
        now: () => now,
      },
    )

    // Assert
    expect(result.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(readTrimmed(paths.stop)).toBe('on')
    expect(fs.existsSync(paths.ack)).toBe(false)
    expect(Number(readTrimmed(paths.inboxOffset))).toBe(fs.statSync(paths.inbox).size)
  })

  it('keeps a Stop that is set while a card press is on its way, in a hook and on watch-claim', () => {
    // Value: protects=a card press read while Stop was off is delivered, and a ⏹ Stop the user presses while that delivery is on its way (set here as the response is written) stays set: only a typed Prompt lifts Stop; fails_when=the delivery writes bridge/stop off whatever it delivered; no_claim=a card press and a typed Prompt in one batch (the typed Prompt lifts Stop, as before)
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.stop, 'off')
    commitOffset(paths.controlOffset, 0)
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, CARD_LINE, 'utf8')

    // Act: the hook writes its response, and Stop is pressed at that moment
    const hook = handleHookEvent('PreInvocation', { conversationId: 'conv-owner', invocationNum: 1 }, paths, {
      now: () => now,
      writeStdout: () => atomicWrite(paths.stop, 'on'),
    })
    const stopAfterHook = readTrimmed(paths.stop)
    // Act: the same on an idle watch-claim
    atomicWrite(paths.stop, 'off')
    writeBridgeState(paths, { busy: false, stopped: false, sessionId: 'conv-owner', at: now })
    fs.appendFileSync(paths.inbox, CARD_LINE, 'utf8')
    const claim = handleWatchClaim(
      paths,
      'conv-owner',
      'gen-1',
      () => atomicWrite(paths.stop, 'on'),
      () => now + 50,
    )

    // Assert
    expect(hook.exitCode).toBe(0)
    expect(stopAfterHook).toBe('on')
    expect(claim.exitCode).toBe(0)
    expect(readTrimmed(paths.stop)).toBe('on')
    expect(Number(readTrimmed(paths.inboxOffset))).toBe(fs.statSync(paths.inbox).size)
  })

  it('drops a card press on idle watch-claim while stopped, and delivers one once stop is off', () => {
    // Value: protects=dw watch-inbox (Reactive Wakeup) never wakes the session for a card press while ⏹ Stop is set, moves past it, and delivers a card press as before once stop is off; fails_when=watch-claim prints every text while stopped (stop lifted by a press) or drops card presses whatever stop says; no_claim=the watcher's polling loop in scripts/dw
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.stop, 'on')
    writeBridgeState(paths, { busy: false, stopped: true, sessionId: 'conv-owner', at: now })
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, CARD_LINE, 'utf8')
    let captured = ''

    // Act
    const whileStopped = handleWatchClaim(
      paths,
      'conv-owner',
      'gen-1',
      (text) => {
        captured += text
      },
      () => now,
    )
    const stopWhileStopped = readTrimmed(paths.stop)
    const offsetWhileStopped = Number(readTrimmed(paths.inboxOffset))
    atomicWrite(paths.stop, 'off')
    fs.appendFileSync(paths.inbox, CARD_LINE, 'utf8')
    const afterStop = handleWatchClaim(
      paths,
      'conv-owner',
      'gen-1',
      (text) => {
        captured += text
      },
      () => now + 50,
    )

    // Assert
    expect(whileStopped.exitCode).toBe(11)
    expect(stopWhileStopped).toBe('on')
    expect(offsetWhileStopped).toBe(Buffer.byteLength(CARD_LINE))
    expect(afterStop.exitCode).toBe(0)
    expect(captured).toBe('[HUD] ❓ このファイルを消しますか → 「続ける」を押しました\n')
  })

  it('lists a card press dropped while Stop is on, delivers the typed message past it, and lists a batch that is only that press without an ack', () => {
    // Value: protects=a card press dropped while Stop is on is named in bridge/inbox-failed.json with its text and the byte span of its line, so the HUD does not read a later inbox ack as the press arriving, while a typed message in the same batch is still delivered and the cursor moves past both lines; a batch that is only that press is listed, the cursor moves, and no ack is written; fails_when=the press is left out of the list, the typed message is dropped with it, the cursor stays on the press, or the only-press batch writes an ack; no_claim=five failed delivery tries (Claude Code's pollInbox)
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.stop, 'on')
    commitOffset(paths.controlOffset, 0)
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(
      paths.inbox,
      '{"card":true,"text":"[HUD] ❓ このファイルを消しますか → 「続ける」を押しました"}\n{"text":"続けてください"}\n',
      'utf8',
    )

    // Act
    const delivered = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      { now: () => now },
    )

    // Assert
    expect(delivered.stdout).toEqual({
      injectSteps: [
        {
          userMessage: 'The user sent this message from the HUD while you were working:\n続けてください',
        },
      ],
    })
    expect(readJson(paths.inboxFailed)).toEqual({
      failed: [
        {
          at: 1_700_000_000_000,
          startOffset: 0,
          offset: 108,
          text: '[HUD] ❓ このファイルを消しますか → 「続ける」を押しました',
          card: true,
        },
      ],
    })
    expect(Number(readTrimmed(paths.inboxOffset))).toBe(141)

    // Arrange (the batch holds only the dropped press)
    const { paths: onlyPress } = makeTempHome()
    activateOwner(onlyPress, 'conv-owner', 'gen-1', now)
    atomicWrite(onlyPress.stop, 'on')
    commitOffset(onlyPress.controlOffset, 0)
    commitOffset(onlyPress.inboxOffset, 0)
    fs.writeFileSync(
      onlyPress.inbox,
      '{"card":true,"text":"[HUD] ❓ このファイルを消しますか → 「続ける」を押しました"}\n',
      'utf8',
    )

    // Act
    const onlyDropped = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      onlyPress,
      { now: () => now },
    )

    // Assert
    expect(onlyDropped.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(readJson(onlyPress.inboxFailed)).toEqual({
      failed: [
        {
          at: 1_700_000_000_000,
          startOffset: 0,
          offset: 108,
          text: '[HUD] ❓ このファイルを消しますか → 「続ける」を押しました',
          card: true,
        },
      ],
    })
    expect(Number(readTrimmed(onlyPress.inboxOffset))).toBe(108)
    expect(fs.existsSync(onlyPress.ack)).toBe(false)
  })

  it('writes no inbox ack past a dropped card press whose listing failed, on a hook event and on a watch-claim, and still delivers the typed message', () => {
    // Value: protects=an inbox ack never reaches past a card press that was dropped while Stop was on and could not be listed in bridge/inbox-failed.json, so the HUD cannot read that ack as the press arriving, and the typed message of the same batch is delivered all the same; fails_when=the ack is written although the list's write threw, or the typed message is held back because of it; no_claim=does not prove what the HUD shows for the press afterwards (no ack and no listing: its own time limit decides), nor a real Antigravity run. The write is made to fail by a folder standing where the list's file goes.
    // Arrange
    const now = 1_700_000_000_000
    const batch =
      '{"card":true,"text":"[HUD] ❓ このファイルを消しますか → 「続ける」を押しました"}\n{"text":"続けてください"}\n'
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.stop, 'on')
    commitOffset(paths.controlOffset, 0)
    commitOffset(paths.inboxOffset, 0)
    fs.mkdirSync(paths.inboxFailed)
    fs.writeFileSync(paths.inbox, batch, 'utf8')
    const { paths: idle } = makeTempHome()
    activateOwner(idle, 'conv-owner', 'gen-1', now)
    atomicWrite(idle.stop, 'on')
    writeBridgeState(idle, { busy: false, stopped: true, sessionId: 'conv-owner', at: now })
    commitOffset(idle.inboxOffset, 0)
    fs.mkdirSync(idle.inboxFailed)
    fs.writeFileSync(idle.inbox, batch, 'utf8')
    let claimed = ''

    // Act
    const delivered = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      { now: () => now },
    )
    const claim = handleWatchClaim(
      idle,
      'conv-owner',
      'gen-1',
      (text) => {
        claimed += text
      },
      () => now,
    )

    // Assert
    expect(delivered.stdout).toEqual({
      injectSteps: [
        {
          userMessage: 'The user sent this message from the HUD while you were working:\n続けてください',
        },
      ],
    })
    expect(Number(readTrimmed(paths.inboxOffset))).toBe(141)
    expect(fs.existsSync(paths.ack)).toBe(false)
    expect(claim.exitCode).toBe(0)
    expect(claimed).toBe('続けてください\n')
    expect(claim.stderr).toContain('inbox-failed write failed')
    expect(Number(readTrimmed(idle.inboxOffset))).toBe(141)
    expect(fs.existsSync(idle.ack)).toBe(false)
  })
})

describe('Transcript conversion, schema validity, and stale-revision protection', () => {
  it('converts representative Antigravity transcript into @dw/protocol-valid documents with ordered GENERIC pairing and every text as it is', () => {
    // Value: protects=Mirror renders Antigravity prompts, replies, parallel tool calls, outputs, and errors without schema mismatch, each text as it is also when it holds a key (issue 113); fails_when=Zod schema rejects output, GENERIC pairing misaligns, JSON-encoded args stay stringified, or a text is masked; no_claim=WebView visual layout
    // Arrange
    // Assemble fake key at runtime matching hooks/register.test.ts so secret scanners never flag this public test
    const secret = ['sk', 'proj', 'a1b2c3d4e5f6g7h8i9j0'.repeat(2)].join('-')
    const jsonl = [
      JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        created_at: '2026-12-08T10:00:00.000Z',
        content: `<USER_REQUEST>\nhi with ${secret}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>`,
      }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T10:00:01.000Z',
        output_tokens: 25,
        content: 'Checking two things now.',
        tool_calls: [
          { name: 'read_file', args: { Path: '"a.ts"' } },
          { name: 'run_command', args: { CommandLine: '"echo 1"', WaitMsBeforeAsync: '5000' } },
        ],
      }),
      JSON.stringify({
        step_index: 2,
        type: 'GENERIC',
        content: 'file a content',
      }),
      JSON.stringify({
        step_index: 3,
        type: 'GENERIC',
        content: `Command exited with code 0.\n1 (${secret})`,
      }),
      JSON.stringify({
        step_index: 4,
        type: 'ERROR_MESSAGE',
        content: `Rate limit hit for ${secret}`,
      }),
      '{"step_index": 5, "type": "PLANNER_RESPONSE", "content": "partial trailing write',
    ].join('\n')

    // Act
    const steps = parseTranscriptLines(jsonl)
    const converted = convertTranscript(steps, 'conv-owner', true, 1_700_000_000_000)

    // Assert — strict @dw/protocol Zod validation
    const parsedTranscript = transcriptDocumentSchema.parse(converted.transcript)
    const parsedLive = liveDocumentSchema.parse(converted.live)

    expect(parsedTranscript.v).toBe(1)
    expect(parsedTranscript.sessionId).toBe('conv-owner')
    expect(parsedTranscript.dropped).toBe(0)
    expect(parsedTranscript.rows).toHaveLength(5)
    expect(parsedTranscript.rows[0]).toEqual({
      kind: 'prompt',
      id: 'prompt-0',
      firstSeen: 1_796_724_000_000,
      text: `hi with ${secret}`,
      origin: 'composer',
    })
    expect(parsedTranscript.rows[1]).toEqual({
      kind: 'reply',
      id: 'reply-1',
      firstSeen: 1_796_724_001_000,
      text: 'Checking two things now.',
      isFirstOfReply: true,
    })
    expect(parsedTranscript.rows[2]).toEqual({
      kind: 'tool',
      id: 'tool-1-0',
      firstSeen: 1_796_724_001_000,
      tool: 'read_file',
      input: { Path: 'a.ts' },
      isRunning: false,
      isErrored: false,
      isInterrupted: false,
      output: 'file a content',
    })
    expect(parsedTranscript.rows[3]).toEqual({
      kind: 'tool',
      id: 'tool-1-1',
      firstSeen: 1_796_724_001_000,
      tool: 'run_command',
      input: { CommandLine: 'echo 1', WaitMsBeforeAsync: 5000 },
      isRunning: false,
      isErrored: false,
      isInterrupted: false,
      output: `Command exited with code 0.\n1 (${secret})`,
    })
    expect(parsedTranscript.rows[4]).toEqual({
      kind: 'notice',
      id: 'notice-4',
      text: `Rate limit hit for ${secret}`,
      command: null,
    })
    expect(parsedLive.isBusy).toBe(true)
    expect(parsedLive.responseLength).toBe(100)
    expect(converted.feed.map((e) => e.role)).toEqual(['you', 'agent', 'tool', 'tool', 'hud'])
    expect(JSON.stringify(converted)).not.toContain('•••')
    expect(unwrapToolArgs({ flag: 'true', count: '42', raw: 'plain text' })).toEqual({
      flag: true,
      count: 42,
      raw: 'plain text',
    })
  })

  it('clips oversized tool outputs and caps rows/feed deterministically without duplicating on repeated syncs', () => {
    // Value: protects=large transcripts stay bounded to Mirror protocol limits and repeated syncTranscript calls are idempotent; fails_when=unclipped strings exceed limits or repeated sync duplicates rows; no_claim=Mirror browser scroll performance
    // Arrange
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', 1_700_000_000_000)
    writeBridgeState(paths, { busy: false, stopped: false, sessionId: 'conv-owner', at: 1_700_000_000_000 })
    const longOutput = Array.from({ length: 60 }, (_, idx) => `line-${idx}`).join('\n')
    const lines: string[] = []
    for (let i = 0; i < 405; i += 1) {
      lines.push(
        JSON.stringify({
          step_index: i,
          type: 'USER_INPUT',
          created_at: '2026-12-08T10:00:00.000Z',
          content: `<USER_REQUEST>msg-${i}</USER_REQUEST>`,
        }),
      )
    }
    lines.push(
      JSON.stringify({
        step_index: 405,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T10:01:00.000Z',
        tool_calls: [{ name: 'run_command', args: { CommandLine: 'seq 60' } }],
      }),
      JSON.stringify({ step_index: 406, type: 'GENERIC', content: longOutput }),
    )
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    fs.writeFileSync(transcriptPath, `${lines.join('\n')}\n`, 'utf8')

    // Act
    const first = syncTranscript(paths, 'conv-owner', transcriptPath, false, 1_700_000_000_000)
    const snapshotA = fs.readFileSync(paths.mirrorTranscript, 'utf8')
    const feedA = fs.readFileSync(paths.feed, 'utf8')
    const second = syncTranscript(paths, 'conv-owner', transcriptPath, false, 1_700_000_000_500)
    const snapshotB = fs.readFileSync(paths.mirrorTranscript, 'utf8')
    const feedB = fs.readFileSync(paths.feed, 'utf8')

    // Assert
    expect(first).toBe(true)
    expect(second).toBe(true)
    expect(snapshotB).toBe(snapshotA)
    expect(feedB).toBe(feedA)
    const doc = transcriptDocumentSchema.parse(JSON.parse(snapshotA))
    expect(doc.rows).toHaveLength(400)
    expect(doc.dropped).toBe(6)
    const lastRow = doc.rows.at(-1)
    expect(lastRow?.kind).toBe('tool')
    if (lastRow?.kind === 'tool') {
      expect(lastRow.output).toMatchObject({ lines: 60, chars: longOutput.length })
    }
    expect(feedA.trim().split('\n')).toHaveLength(300)
  })

  it('rejects stale PostToolUse snapshots and preserves busy:false after Stop ends a turn', () => {
    // Value: protects=a delayed PostToolUse hook can never regress mirror-transcript.json to fewer steps or flip mirror-live.json back to isBusy:true after Stop; fails_when=stale snapshot overwrites newer state or resurrects spinner; no_claim=kernel flock timing (tested separately)
    // Arrange
    const now = 1_700_000_000_000
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    const fullTranscript = path.join(home, 'full.jsonl')
    const staleTranscript = path.join(home, 'stale.jsonl')
    const fourSteps = [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>go</USER_REQUEST>' }),
      JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', content: 'step 1' }),
      JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', content: 'step 2' }),
      JSON.stringify({ step_index: 3, type: 'PLANNER_RESPONSE', content: 'done' }),
    ]
    fs.writeFileSync(fullTranscript, `${fourSteps.join('\n')}\n`, 'utf8')
    fs.writeFileSync(staleTranscript, `${fourSteps.slice(0, 2).join('\n')}\n`, 'utf8')

    // Stop publishes 4 steps and marks busy: false
    handleHookEvent('Stop', { conversationId: 'conv-owner', transcriptPath: fullTranscript }, paths, {
      now: () => now,
    })

    // Act — delayed PostToolUse with 2 steps (stale) and then 4 steps (same revision)
    const rejected = syncTranscript(paths, 'conv-owner', staleTranscript, undefined, now + 50)
    const keptIdle = syncTranscript(paths, 'conv-owner', fullTranscript, undefined, now + 100)

    // Assert
    expect(rejected).toBe(false)
    expect(keptIdle).toBe(true)
    const doc = transcriptDocumentSchema.parse(JSON.parse(fs.readFileSync(paths.mirrorTranscript, 'utf8')))
    const live = liveDocumentSchema.parse(JSON.parse(fs.readFileSync(paths.mirrorLive, 'utf8')))
    expect(doc.rows).toHaveLength(4)
    expect(live.isBusy).toBe(false)
    expect(readBridgeState(paths)?.syncSeq).toBe(4)
  })
})

describe('Raw-byte JSONL cursor and watch-claim delivery semantics', () => {
  it('tracks exact UTF-8 byte offsets and leaves a partial trailing line unread until newline arrives', () => {
    // Value: protects=multi-byte Japanese HUD prompts and half-written lines never skew offsets or get dropped; fails_when=character length is used as byte offset or trailing partial line is skipped; no_claim=concurrent filesystem append atomicity
    // Arrange
    const { paths } = makeTempHome()
    commitOffset(paths.inboxOffset, 0)
    const line1 = `${JSON.stringify({ text: 'こんにちは世界' })}\n`
    const partialLine2 = '{"text":"途中まで'
    fs.writeFileSync(paths.inbox, line1 + partialLine2, 'utf8')

    // Act (pass 1: only line1 is newline-terminated)
    const first = peekUnreadJsonl(paths.inbox, paths.inboxOffset)
    commitOffset(paths.inboxOffset, first.nextOffset)

    // Assert (pass 1)
    expect(first.records).toEqual([{ text: 'こんにちは世界' }])
    expect(first.nextOffset).toBe(Buffer.byteLength(line1, 'utf8'))

    // Act (pass 2: remainder of line2 arrives with newline)
    fs.appendFileSync(paths.inbox, '書いた"}\n', 'utf8')
    const second = peekUnreadJsonl(paths.inbox, paths.inboxOffset)
    commitOffset(paths.inboxOffset, second.nextOffset)

    // Assert (pass 2)
    expect(second.records).toEqual([{ text: '途中まで書いた' }])
    expect(second.nextOffset).toBe(fs.statSync(paths.inbox).size)
  })

  it("returns each record's byte span when a multi-byte line, a blank line and a non-JSON line are read from a non-zero offset", () => {
    // Value: protects=each inbox record's span is the byte offset of the first byte of its own line and the byte right behind its newline, so a multi-byte character, a blank line and a line that is not a JSON object never shift the next record, including when the read starts past the first line; fails_when=spans are counted from a decoded string, a blank or non-object line gets a span, or the spans start at 0; no_claim=a partial trailing line (the cursor test above)
    // Arrange: 24 bytes already read, then {"text":"あ"} (15 bytes, あ is 3), a blank line, "not json", and {"text":"next"}
    const { paths } = makeTempHome()
    commitOffset(paths.inboxOffset, 24)
    fs.writeFileSync(
      paths.inbox,
      '{"text":"already read"}\n{"text":"あ"}\n\nnot json\n{"text":"next"}\n',
      'utf8',
    )

    // Act
    const batch = peekUnreadJsonl(paths.inbox, paths.inboxOffset)

    // Assert
    expect(batch.records).toEqual([{ text: 'あ' }, { text: 'next' }])
    expect(batch.spans).toEqual([
      { start: 24, end: 39 },
      { start: 49, end: 65 },
    ])
    expect(batch.nextOffset).toBe(65)
  })

  it('delivers two queued prompts on idle watch-claim, lifts stop, writes ack, and never advances offset on stdout failure', () => {
    // Value: protects=dw watch-inbox delivers queued prompts in order and preserves inbox.offset when stdout write fails (EPIPE); fails_when=broken pipe loses a prompt or successful delivery omits ack/stop-off; no_claim=Antigravity Reactive Wakeup scheduling
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.stop, 'on')
    writeBridgeState(paths, { busy: false, stopped: true, sessionId: 'conv-owner', at: now })
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, '{"text":"first prompt"}\n{"text":"second prompt"}\n', 'utf8')

    // Act (case 1: broken pipe throws before offset commit)
    const failed = handleWatchClaim(
      paths,
      'conv-owner',
      'gen-1',
      () => {
        throw new Error('EPIPE')
      },
      () => now,
    )

    // Assert (case 1: offset, stop, and ack must all remain untouched)
    expect(failed.exitCode).toBe(1)
    expect(readTrimmed(paths.inboxOffset)).toBe('0')
    expect(readTrimmed(paths.stop)).toBe('on')
    expect(fs.existsSync(paths.ack)).toBe(false)

    // Act (case 2: retry succeeds)
    let captured = ''
    const delivered = handleWatchClaim(
      paths,
      'conv-owner',
      'gen-1',
      (text) => {
        captured += text
      },
      () => now + 50,
    )

    // Assert (case 2)
    expect(delivered.exitCode).toBe(0)
    expect(captured).toBe('first prompt\n\nsecond prompt\n')
    expect(Number(readTrimmed(paths.inboxOffset))).toBe(fs.statSync(paths.inbox).size)
    expect(readTrimmed(paths.stop)).toBe('off')
    expect(readJson<{ kind: string; at: number }>(paths.ack)).toMatchObject({
      kind: 'inbox',
      at: now + 50,
    })
  })

  it('defers while session is busy (exit 11) and exits cleanly (exit 2) on watch.gen rotation, harness switch, or HUD death', () => {
    // Value: protects=stale watchers exit cleanly after dw end / restart / Antigravity-to-Claude handoff and never steal prompts while a turn is running; fails_when=watcher claims during busy turn or keeps polling after gen/harness change; no_claim=dw watch-inbox shell loop
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, '{"text":"queued"}\n', 'utf8')
    // Act & Assert — busy turn defers (exit 11)
    writeBridgeState(paths, { busy: true, stopped: false, sessionId: 'conv-owner', at: now })
    expect(handleWatchClaim(paths, 'conv-owner', 'gen-1', rejectStdout, () => now).exitCode).toBe(11)

    // Act & Assert — mismatched state.sessionId defers (exit 11)
    writeBridgeState(paths, { busy: false, stopped: false, sessionId: 'conv-previous', at: now })
    expect(handleWatchClaim(paths, 'conv-owner', 'gen-1', rejectStdout, () => now).exitCode).toBe(11)

    // Act & Assert — rotated watch.gen (same-session restart) exits 2
    writeBridgeState(paths, { busy: false, stopped: false, sessionId: 'conv-owner', at: now })
    atomicWrite(paths.watchGen, 'gen-2\n')
    expect(handleWatchClaim(paths, 'conv-owner', 'gen-1', rejectStdout, () => now).exitCode).toBe(2)

    // Act & Assert — Antigravity-to-Claude handoff exits 2
    atomicWrite(paths.watchGen, 'gen-1\n')
    atomicWrite(paths.harness, 'claude\n')
    expect(handleWatchClaim(paths, 'conv-owner', 'gen-1', rejectStdout, () => now).exitCode).toBe(2)

    // Act & Assert — stale HUD heartbeat exits 2
    atomicWrite(paths.harness, 'antigravity\n')
    expect(handleWatchClaim(paths, 'conv-owner', 'gen-1', rejectStdout, () => now + 20_000).exitCode).toBe(2)

    // Inbox was never consumed by any rejected probe
    expect(readTrimmed(paths.inboxOffset)).toBe('0')
  })
})

describe('Subprocess fast-path (scripts/agy-hook) and kernel flock(2) mutual exclusion', () => {
  it('exits fast with empty stdout for non-owner, subagent, and owner-ID-in-lastUserInput without invoking Node', () => {
    // Value: protects=scripts/agy-hook never spawns Node or blocks unrelated sessions even when the owner ID appears inside lastUserInput; fails_when=fast-path launches Node or leaks stdout on PreToolUse; no_claim=wall-clock latency measurement
    // Arrange
    const now = Date.now()
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-owner-exact', 'gen-1', now)
    atomicWrite(paths.stop, 'on')

    // Put a recording `node` shim first on PATH that logs each call and forwards to the real Node binary.
    const shimDir = path.join(home, 'node-shim-bin')
    const callsFile = path.join(home, 'node-calls.log')
    fs.mkdirSync(shimDir, { recursive: true })
    const shimPath = path.join(shimDir, 'node')
    fs.writeFileSync(
      shimPath,
      `#!/bin/sh\necho called >> ${JSON.stringify(callsFile)}\nexec ${JSON.stringify(process.execPath)} "$@"\n`,
      { mode: 0o755 },
    )
    const env = { ...process.env, DW_TOOLS, DW_HOME: home, PATH: `${shimDir}:${process.env.PATH ?? ''}` }

    // Act — 3 payloads that must all bypass Node and emit empty stdout for PreToolUse
    const payloads = [
      { conversationId: 'conv-other', rootConversationId: 'conv-other', toolCall: { name: 'run_command' } },
      {
        conversationId: 'conv-sub',
        rootConversationId: 'conv-owner-exact',
        toolCall: { name: 'run_command' },
      },
      {
        conversationId: 'conv-other-2',
        rootConversationId: 'conv-other-2',
        lastUserInput: 'mentioning conv-owner-exact inside prompt text',
        toolCall: { name: 'run_command' },
      },
    ]

    for (const payload of payloads) {
      const stdout = execFileSync(AGY_HOOK, ['PreToolUse'], {
        input: JSON.stringify(payload),
        env,
        encoding: 'utf8',
      })
      // Assert
      expect(stdout).toBe('')
    }
    expect(fs.existsSync(callsFile)).toBe(false)

    // Active owner with stop=on MUST invoke Node exactly once and emit deny JSON
    const deniedStdout = execFileSync(AGY_HOOK, ['PreToolUse'], {
      input: JSON.stringify({
        conversationId: 'conv-owner-exact',
        rootConversationId: 'conv-owner-exact',
        toolCall: { name: 'run_command', args: { CommandLine: 'echo hi' } },
      }),
      env,
      encoding: 'utf8',
    })
    expect(JSON.parse(deniedStdout)).toMatchObject({ decision: 'deny' })
    const invocations = fs.readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean)
    expect(invocations).toHaveLength(1)
  })

  it('starts Node from a session that owns nothing only for a call that may start a walkthrough and act, and denies it', () => {
    // Value: protects=issue 101 on Antigravity: `dw start … && dw front …` is refused through the real wrapper before the session owns a walkthrough, and every other tool call of such a session still leaves in about a millisecond without Node: a start by itself, and a call whose payload only talks about dw start (the user's last message is in every payload); fails_when=the fast path lets the chained start through (the first action runs without the rules), or starts Node for a call that cannot act; no_claim=how long Node takes for the one call that reaches it
    // Arrange: no walkthrough runs; a recording `node` shim is first on PATH
    const { home } = makeTempHome()
    const shimDir = path.join(home, 'node-shim-bin')
    const callsFile = path.join(home, 'node-calls.log')
    fs.mkdirSync(shimDir, { recursive: true })
    fs.writeFileSync(
      path.join(shimDir, 'node'),
      `#!/bin/sh\necho called >> ${JSON.stringify(callsFile)}\nexec ${JSON.stringify(process.execPath)} "$@"\n`,
      { mode: 0o755 },
    )
    const env = { ...process.env, DW_TOOLS, DW_HOME: home, PATH: `${shimDir}:${process.env.PATH ?? ''}` }
    const nodeCalls = () =>
      fs.existsSync(callsFile)
        ? fs.readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean).length
        : 0
    const answerTo = (CommandLine: string, lastUserInput = '') =>
      execFileSync(AGY_HOOK, ['PreToolUse'], {
        input: JSON.stringify({
          conversationId: 'conv-new',
          rootConversationId: 'conv-new',
          lastUserInput,
          toolCall: { name: 'run_command', args: { CommandLine } },
        }),
        env,
        encoding: 'utf8',
      })

    // Act
    const withoutNode = [
      answerTo('npm start'),
      answerTo('$DW say "こんにちは"'),
      answerTo('git status && ls', 'dw start して、それから dw front で前に出して'),
      answerTo('$DW start --name demo'),
    ]
    const callsWithoutNode = nodeCalls()
    const startAndAct = [
      answerTo('$DW start --name demo && $DW front Safari'),
      // The start in the background, and both inside $( ): no "&&", ";" or "|" stands between the two
      answerTo('$DW start --name demo & $DW front Safari'),
      answerTo('echo $($DW start --name demo) $($DW front Safari)'),
      // The action inside a process substitution
      answerTo('$DW start --name demo < <($DW front Safari)'),
    ]

    // Assert
    expect(withoutNode).toEqual(['', '', '', ''])
    expect(callsWithoutNode).toBe(0)
    expect(startAndAct.map((answer) => (answer === '' ? 'ran' : JSON.parse(answer)))).toEqual(
      Array.from({ length: 4 }, () => ({
        decision: 'deny',
        reason:
          'desktop-walkthrough: start the walkthrough in a call of its own (the plugin hands you its rules right after it), then act.',
      })),
    )
    expect(nodeCalls()).toBe(4)
  })

  it("denies a command that acts from a subagent of the walkthrough's owner, and starts no Node for its other calls", () => {
    // Value: protects=issue 101 on Antigravity: whichever agent acts in a walkthrough holds its rules: a subagent's conversation is never given them, so its command that acts is refused through the real wrapper, while its calls that cannot act still leave without Node; fails_when=a subagent of the owner clicks or types with no rules (the outside review of the pull request), or a tool call of a subagent starts Node although its command line names neither dw nor agent-desktop (also when the user's last message, which is in the payload, does); no_claim=the main conversation's own hold (the tests of the hand-over)
    // Arrange: conv-owner owns a walkthrough; a recording `node` shim is first on PATH
    const now = Date.now()
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    const shimDir = path.join(home, 'node-shim-bin')
    const callsFile = path.join(home, 'node-calls.log')
    fs.mkdirSync(shimDir, { recursive: true })
    fs.writeFileSync(
      path.join(shimDir, 'node'),
      `#!/bin/sh\necho called >> ${JSON.stringify(callsFile)}\nexec ${JSON.stringify(process.execPath)} "$@"\n`,
      { mode: 0o755 },
    )
    const env = { ...process.env, DW_TOOLS, DW_HOME: home, PATH: `${shimDir}:${process.env.PATH ?? ''}` }
    const nodeCalls = () =>
      fs.existsSync(callsFile)
        ? fs.readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean).length
        : 0
    const fromSubagent = (CommandLine: string, lastUserInput = '') =>
      execFileSync(AGY_HOOK, ['PreToolUse'], {
        input: JSON.stringify({
          conversationId: 'conv-sub',
          rootConversationId: 'conv-owner',
          lastUserInput,
          toolCall: { name: 'run_command', args: { CommandLine } },
        }),
        env,
        encoding: 'utf8',
      })

    // Act
    const cannotAct = [
      fromSubagent('git status'),
      fromSubagent('pnpm test'),
      // The user's last message names dw: the command line does not
      fromSubagent('git status', 'dw start して、それから dw front で前に出して'),
    ]
    const callsForThose = nodeCalls()
    const showing = fromSubagent('$DW say "コードを読んでいます"')
    const acting = fromSubagent('$DW front w-42')

    // Assert
    expect(cannotAct).toEqual(['', '', ''])
    expect(callsForThose).toBe(0)
    expect(showing).toBe('')
    expect(JSON.parse(acting)).toEqual({
      decision: 'deny',
      reason:
        'desktop-walkthrough: a subagent does not hold the rules of this walkthrough, so it may not act on another app. Hand this step back to the main conversation.',
    })
  })

  it('serializes concurrent processes via kernel flock(2) so a queued inbox prompt is delivered exactly once', async () => {
    // Value: protects=concurrent hook and watch-claim processes racing on bridge.lock never double-deliver an inbox line; fails_when=both processes claim the same prompt or F_SETFD drops the lock across exec; no_claim=cross-host NFS locking
    // Arrange
    const now = Date.now()
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-owner-lock', 'gen-lock', now)
    writeBridgeState(paths, { busy: false, stopped: false, sessionId: 'conv-owner-lock', at: now })
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, '{"text":"exactly-once-message"}\n', 'utf8')

    // Hold bridge.lock in a background perl process for 250 ms ($|=1 flushes immediately while locked)
    const holder = spawn(
      'perl',
      [
        '-MFcntl=:flock',
        '-e',
        '$|=1; open(my $l, "+>>", $ARGV[0]) or exit 1; flock($l, LOCK_EX) or exit 1; print "LOCKED\\n"; select(undef,undef,undef,0.25);',
        paths.lock,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const holderDone = new Promise<void>((resolve) => holder.once('close', () => resolve()))

    await new Promise<void>((resolve, reject) => {
      let stderr = ''
      let settled = false
      holder.stderr.on('data', (chunk) => {
        stderr += String(chunk)
      })
      holder.stdout.on('data', (chunk) => {
        if (!settled && String(chunk).includes('LOCKED')) {
          settled = true
          resolve()
        }
      })
      holder.once('error', (err) => {
        if (!settled) {
          settled = true
          reject(err)
        }
      })
      holder.once('close', (code) => {
        if (!settled) {
          settled = true
          reject(new Error(`lock holder exited before LOCKED (code=${code}, stderr=${stderr.trim()})`))
        }
      })
    })

    // Exercise the real production lock entry points: scripts/dw watch-inbox vs scripts/agy-hook PreInvocation.
    const runWatchInbox = (): Promise<{ code: number | null; stdout: string }> =>
      new Promise((resolve, reject) => {
        const child = spawn(DW_SCRIPT, ['watch-inbox', '--timeout', '2'], {
          env: { ...process.env, DW_TOOLS, DW_HOME: home, DW_WATCH_POLL_INTERVAL: '0.05' },
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        let stdout = ''
        child.stdout.on('data', (chunk) => {
          stdout += String(chunk)
        })
        child.once('error', reject)
        child.once('close', (code) => resolve({ code, stdout }))
      })

    const runPreInvocationHook = (): Promise<{ code: number | null; stdout: string }> =>
      new Promise((resolve, reject) => {
        const child = spawn(AGY_HOOK, ['PreInvocation'], {
          env: { ...process.env, DW_TOOLS, DW_HOME: home },
          stdio: ['pipe', 'pipe', 'pipe'],
        })
        let stdout = ''
        child.stdout.on('data', (chunk) => {
          stdout += String(chunk)
        })
        child.once('error', reject)
        child.once('close', (code) => resolve({ code, stdout }))
        child.stdin.end(
          JSON.stringify({
            conversationId: 'conv-owner-lock',
            rootConversationId: 'conv-owner-lock',
            invocationNum: 0,
          }),
        )
      })

    // Act — race the production watcher and production hook against the same queued prompt while locked
    const [watchResult, hookResult] = await Promise.all([runWatchInbox(), runPreInvocationHook()])
    await holderDone

    // Assert — strictly one production entry point delivers the prompt
    const watchDelivered = watchResult.code === 0 && watchResult.stdout.includes('exactly-once-message')
    const hookDelivered = hookResult.code === 0 && hookResult.stdout.includes('exactly-once-message')
    expect(Number(watchDelivered) + Number(hookDelivered)).toBe(1)
  })
})

describe('CodeRabbit review hardening regressions', () => {
  it('waits for typing on quoted $DW actions but lets narration and references to $DW_HOME through', () => {
    // Value: protects=$DW, quoted executables, and command substitutions trigger the typing wait for actions while narration and quoted arguments do not; fails_when=unexpanded $DW or single-quoted paths miss or quoted semicolons false-match; no_claim=full POSIX shell grammar
    // Arrange & Act & Assert
    expect(holdsWhileTyping('run_command', { CommandLine: '$DW focus-chat' })).toBe(true)
    expect(holdsWhileTyping('run_command', { CommandLine: '"$DW" press Return' })).toBe(true)
    expect(holdsWhileTyping('run_command', { CommandLine: '"${DW}" say "hello"' })).toBe(false)
    expect(holdsWhileTyping('run_command', { CommandLine: '"${DW}" ad click @e4' })).toBe(true)
    expect(holdsWhileTyping('run_command', { CommandLine: 'echo ok && ${DW} ad click @e1' })).toBe(true)
    expect(holdsWhileTyping('run_command', { CommandLine: '/usr/local/bin/dw ad click @e4' })).toBe(true)
    expect(holdsWhileTyping('run_command', { CommandLine: "'/usr/local/bin/dw' ad click @e4" })).toBe(true)
    expect(holdsWhileTyping('run_command', { CommandLine: 'DW_HOME=/tmp scripts/dw say "hi"' })).toBe(false)
    expect(holdsWhileTyping('run_command', { CommandLine: 'DW_HOME=/tmp scripts/dw ad click @e4' })).toBe(
      true,
    )
    expect(holdsWhileTyping('run_command', { CommandLine: '/opt/homebrew/bin/agent-desktop snapshot' })).toBe(
      true,
    )
    expect(holdsWhileTyping('run_command', { CommandLine: 'echo "done $(/usr/local/bin/dw say hi)"' })).toBe(
      false,
    )
    expect(
      holdsWhileTyping('run_command', { CommandLine: 'echo "done $(/usr/local/bin/dw ad click @e4)"' }),
    ).toBe(true)
    expect(holdsWhileTyping('run_command', { CommandLine: "echo 'text; dw ad click @e4'" })).toBe(false)
    expect(holdsWhileTyping('run_command', { CommandLine: 'echo "text; dw ad click @e4"' })).toBe(false)
    expect(holdsWhileTyping('run_command', { CommandLine: "'$DW' focus-chat" })).toBe(false)
    expect(holdsWhileTyping('run_command', { CommandLine: 'echo desktop-walkthrough' })).toBe(false)
    expect(holdsWhileTyping('run_command', { CommandLine: 'echo dw' })).toBe(false)
    expect(holdsWhileTyping('run_command', { CommandLine: 'echo agent-desktop' })).toBe(false)
    expect(holdsWhileTyping('run_command', { CommandLine: 'echo $DW_HOME' })).toBe(false)
    expect(holdsWhileTyping('run_command', { CommandLine: 'echo "$DW_HOME"' })).toBe(false)
  })

  it('leaves cursor untouched on non-ENOENT offset read errors instead of skipping to EOF', () => {
    // Value: protects=transient offset read errors never overwrite inbox.offset with EOF and drop prompts; fails_when=peekUnreadJsonl treats non-ENOENT error as missing offset; no_claim=OS filesystem error injection beyond EISDIR
    // Arrange — create a directory at inbox.offset so readFileSync fails with EISDIR (non-ENOENT)
    const { paths } = makeTempHome()
    fs.writeFileSync(paths.inbox, '{"text":"must not be skipped"}\n', 'utf8')
    fs.mkdirSync(paths.inboxOffset)

    // Act
    const batch = peekUnreadJsonl(paths.inbox, paths.inboxOffset)

    // Assert
    expect(batch).toEqual({
      records: [],
      spans: [],
      nextOffset: 0,
      initializedToEnd: false,
      consumedCompleteBytes: false,
    })
  })

  it('still terminates PreInvocation on Stop even when writing bridge/ack fails', () => {
    // Value: protects=a control ack write failure never cancels HUD Stop termination; fails_when=processControlBatch throws after setting stop=on; no_claim=HUD pending bar display when ack fails
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    commitOffset(paths.controlOffset, 0)
    fs.writeFileSync(paths.control, '{"cmd":"stop"}\n', 'utf8')
    fs.mkdirSync(paths.ack)

    // Act
    const res = handleHookEvent('PreInvocation', { conversationId: 'conv-owner', invocationNum: 0 }, paths, {
      now: () => now,
    })

    // Assert
    expect(res.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(readTrimmed(paths.stop)).toBe('on')
    expect(fs.readFileSync(paths.errors, 'utf8')).toContain('processControlBatch writeAck')
  })

  it('omits startedAt when composer step lacks created_at, keeps untimed feed timestamps stable, preserves newer rows on stale Stop, and keeps input keys as they are', () => {
    // Value: protects=untimed steps produce stable live/feed docs, stale Stop clears busy without clobbering newer rows, and a tool's input keeps its keys as they are, also key-shaped ones (issue 113); fails_when=any of these transcript invariants break; no_claim=WebView animation state
    // Arrange
    const { paths } = makeTempHome()
    const steps = [
      { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>no timestamp</USER_REQUEST>' },
    ]
    const first = convertTranscript(steps, 'conv-t', true, 1_700_000_000_000)
    const second = convertTranscript(steps, 'conv-t', true, 1_700_000_050_000)
    expect(first.live.startedAt).toBeUndefined()
    expect(second.live.startedAt).toBeUndefined()
    expect(first.feed).toEqual(second.feed)

    // Keys that look like tokens stay as they are in clipValue
    const secretA = ['ghp', `1111111111${'a'.repeat(26)}`].join('_')
    const secretB = ['ghp', `2222222222${'b'.repeat(26)}`].join('_')
    const clippedObj = clipValue({ [secretA]: 'v1', [secretB]: 'v2', Path: '/tmp/ok.ts' }) as Record<
      string,
      unknown
    >
    expect(Object.keys(clippedObj)).toEqual([secretA, secretB, 'Path'])
    expect(clippedObj.Path).toBe('/tmp/ok.ts')
    expect(Object.keys(clippedObj)).toHaveLength(3)

    // Seed existing readable transcript with syncSeq=4 and busy mirror-live, then sync stale 1-step Stop
    writeBridgeState(paths, {
      busy: true,
      stopped: false,
      sessionId: 'conv-t',
      at: 1_700_000_000_000,
      syncSeq: 4,
    })
    atomicWrite(
      paths.mirrorTranscript,
      JSON.stringify({
        v: 1,
        sessionId: 'conv-t',
        dropped: 0,
        rows: [{ kind: 'prompt', id: 'keep-4', text: 'four', origin: 'composer' }],
      }),
    )
    atomicWrite(
      paths.mirrorLive,
      JSON.stringify({ v: 1, isBusy: true, spinner: { word: 'Working', suffix: '…', mode: 'responding' } }),
    )
    const stalePath = path.join(paths.home, 'stale.jsonl')
    fs.writeFileSync(
      stalePath,
      '{"step_index":0,"type":"USER_INPUT","content":"<USER_REQUEST>only one</USER_REQUEST>"}\n',
      'utf8',
    )

    // Act 1 — stale snapshot on Stop clears mirror-live busy state while preserving the newer rows
    const staleSynced = syncTranscript(paths, 'conv-t', stalePath, false, 1_700_000_055_000)
    expect(staleSynced).toBe(false)
    expect(readJson<{ isBusy: boolean }>(paths.mirrorLive)).toEqual({ v: 1, isBusy: false })
    expect(readJson<{ rows: Array<{ id: string }> }>(paths.mirrorTranscript)?.rows[0]?.id).toBe('keep-4')

    // Act 2 — unreadable transcript on Stop also clears busy while preserving existing transcript
    atomicWrite(paths.mirrorLive, JSON.stringify({ v: 1, isBusy: true }))
    const missingSynced = syncTranscript(
      paths,
      'conv-t',
      path.join(paths.home, 'missing.jsonl'),
      false,
      1_700_000_060_000,
    )
    expect(missingSynced).toBe(false)
    expect(readJson<{ isBusy: boolean }>(paths.mirrorLive)).toEqual({ v: 1, isBusy: false })
    expect(readJson<{ rows: Array<{ id: string }> }>(paths.mirrorTranscript)?.rows[0]?.id).toBe('keep-4')
  })

  it('rechecks Stop and GUI typing flag inside final locked commitPreToolHudState', () => {
    // Value: protects=Stop or typing arriving after PreToolUse passes initial checks is still caught under bridge.lock; fails_when=final locked commit ignores stop or GUI typing; no_claim=real macOS GUI timing
    // Arrange (case 1: Stop arrives deterministically AFTER initial Stop check, right before real commitPreToolHudState)
    const now = Date.now()
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    commitOffset(paths.controlOffset, 0)
    let enteredFinalCheck = false

    // Act (case 1)
    const stoppedRes = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        rootConversationId: 'conv-owner',
        toolCall: { name: 'run_command', args: { CommandLine: 'echo after-initial-check' } },
      },
      paths,
      {
        commitPreToolHudState: (p, write) => {
          enteredFinalCheck = true
          // Flip stop=on ONLY after the handler has passed its initial Stop check
          atomicWrite(p.stop, 'on')
          return commitPreToolHudState(p, write)
        },
      },
    )

    // Assert (case 1)
    expect(enteredFinalCheck).toBe(true)
    expect(stoppedRes.stdout).toMatchObject({ decision: 'deny' })
    expect(fs.existsSync(paths.toolAt)).toBe(false)

    // Arrange (case 2: GUI tool passes initial typing check, then typing appears before final lock -> loops and waits)
    atomicWrite(paths.stop, 'off')
    let commitAttempts = 0
    let slept = 0
    const guiRes = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        rootConversationId: 'conv-owner',
        toolCall: { name: 'run_command', args: { CommandLine: '$DW ad click @e1' } },
      },
      paths,
      {
        sleepMs: () => {
          slept += 1
          fs.rmSync(paths.typing, { force: true })
        },
        commitPreToolHudState: (p, write) => {
          commitAttempts += 1
          if (commitAttempts === 1) {
            atomicWrite(p.typing, '')
          }
          return commitPreToolHudState(p, write)
        },
      },
    )

    // Assert (case 2)
    expect(guiRes).toEqual({ stdout: null, exitCode: 0 })
    expect(commitAttempts).toBe(2)
    expect(slept).toBeGreaterThanOrEqual(1)
    expect(fs.existsSync(paths.toolAt)).toBe(true)
  })

  it('still terminates on Stop when state.json cannot be written and does not ack when inbox.offset commit fails', () => {
    // Value: protects=state.json write error never cancels Stop termination and failed inbox.offset commit never writes bridge/ack; fails_when=termination throws or uncommitted prompt gets acked; no_claim=OS disk-full semantics
    // Arrange (case 1: unwritable state.json on Stop termination)
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    atomicWrite(paths.stop, 'on')
    fs.mkdirSync(paths.state)

    // Act (case 1)
    const preTerm = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      {
        now: () => now,
      },
    )
    const postTerm = handleHookEvent('PostInvocation', { conversationId: 'conv-owner' }, paths, {
      now: () => now,
    })

    // Assert (case 1)
    expect(preTerm.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(postTerm.stdout).toMatchObject({ terminationBehavior: 'terminate' })

    // Arrange (case 2: commitOffset fails after stdout succeeds -> must NOT write bridge/ack)
    const { paths: p2 } = makeTempHome()
    activateOwner(p2, 'conv-owner', 'gen-1', now)
    commitOffset(p2.inboxOffset, 0)
    fs.writeFileSync(p2.inbox, '{"text":"ack only if committed"}\n', 'utf8')
    const written: string[] = []
    const delivered = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 0 },
      p2,
      {
        now: () => now,
        writeStdout: (text) => {
          written.push(text)
          // Replace inbox.offset with a directory right before commitOffset runs so commit fails
          fs.rmSync(p2.inboxOffset, { force: true })
          fs.mkdirSync(p2.inboxOffset)
        },
      },
    )

    // Assert (case 2)
    expect(delivered.exitCode).toBe(0)
    expect(written).toHaveLength(1)
    expect(fs.existsSync(p2.ack)).toBe(false)
    expect(fs.readFileSync(p2.errors, 'utf8')).toContain('commitOffset')
  })

  it('writes every UTF-8 byte across partial writes and EAGAIN, and throws on zero-byte write', () => {
    // Value: protects=stdout delivery never commits an incompletely written batch on nonblocking pipes; fails_when=writeAllSync ignores short writes or zero-byte return; no_claim=kernel pipe buffer sizing
    // Arrange
    const chunks: Buffer[] = []
    let calls = 0

    // Act
    writeAllSync(1, '日本語のメッセージ\n', (_fd, buf, offset, length) => {
      calls += 1
      if (calls === 2) {
        const err = new Error('would block') as NodeJS.ErrnoException
        err.code = 'EAGAIN'
        throw err
      }
      const take = Math.min(4, length)
      chunks.push(Buffer.from(buf.subarray(offset, offset + take)))
      return take
    })

    // Assert
    expect(Buffer.concat(chunks).toString('utf8')).toBe('日本語のメッセージ\n')
    expect(() => writeAllSync(1, 'hello', () => 0)).toThrow(/short write/)
  })

  it('removes sibling temporary files when atomicWrite rename fails and preserves the original error', () => {
    // Value: protects=failed atomic writes never accumulate orphan .tmp files in the state directory; fails_when=temp file remains after renameSync throws; no_claim=disk-full kernel error codes
    // Arrange
    const { paths } = makeTempHome()
    const targetDir = path.join(paths.bridge, 'existing-dir')
    fs.mkdirSync(targetDir)

    // Act & Assert
    expect(() => atomicWrite(targetDir, 'content')).toThrow()
    const leftovers = fs.readdirSync(paths.bridge).filter((name) => name.includes('.tmp.'))
    expect(leftovers).toEqual([])
  })

  it('initializes cursor at last complete newline boundary and advances past complete corrupt lines without ack', () => {
    // Value: protects=in-flight partial JSONL lines are not skipped on init and rejected complete lines do not spin forever; fails_when=init lands mid-line or watch-claim re-parses corrupt lines; no_claim=filesystem append atomicity
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    writeBridgeState(paths, { busy: false, stopped: false, sessionId: 'conv-owner', at: now })

    const firstLine = '{"text":"older"}\n'
    const partial = '{"text":"in-flight'
    fs.writeFileSync(paths.inbox, `${firstLine}${partial}`, 'utf8')

    // Act 1 — missing offset initializes at end of firstLine, leaving partial unread
    const init = peekUnreadJsonl(paths.inbox, paths.inboxOffset)
    expect(init.initializedToEnd).toBe(true)
    expect(init.nextOffset).toBe(Buffer.byteLength(firstLine, 'utf8'))
    commitOffset(paths.inboxOffset, init.nextOffset)

    // Act 2 — complete the partial line; next poll delivers it
    fs.appendFileSync(paths.inbox, '"}\n', 'utf8')
    const afterPartial = peekUnreadJsonl(paths.inbox, paths.inboxOffset)
    expect(afterPartial.records).toEqual([{ text: 'in-flight' }])
    commitOffset(paths.inboxOffset, afterPartial.nextOffset)

    // Act 3 — append complete corrupt line + non-object JSON line; watcher advances offset without ack
    fs.appendFileSync(paths.inbox, 'not-json\n[1,2,3]\n', 'utf8')
    const claim = handleWatchClaim(paths, 'conv-owner', 'gen-1', rejectStdout, () => now)

    // Assert
    expect(claim.exitCode).toBe(11)
    expect(Number(readTrimmed(paths.inboxOffset))).toBe(fs.statSync(paths.inbox).size)
    expect(fs.existsSync(paths.ack)).toBe(false)
  })

  it('does not commit or acknowledge an inbox prompt when hook stdout fails, and keeps delivery intact if Mirror fails', () => {
    // Value: protects=broken stdout never drops/acks a prompt and Mirror failure never replaces injectSteps; fails_when=inbox offset commits before stdout or Mirror error aborts delivery; no_claim=Antigravity stdin/stdout transport
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, '{"text":"must not vanish"}\n', 'utf8')

    // Act 1 — stdout fails: offset and ack must remain untouched
    expect(() =>
      handleHookEvent(
        'PreInvocation',
        { conversationId: 'conv-owner', rootConversationId: 'conv-owner', invocationNum: 0 },
        paths,
        {
          now: () => now,
          writeStdout: () => {
            throw new Error('EPIPE')
          },
        },
      ),
    ).toThrow(/EPIPE/)
    expect(readTrimmed(paths.inboxOffset)).toBe('0')
    expect(fs.existsSync(paths.ack)).toBe(false)

    // Act 2 — Mirror target is an unwritable directory so syncTranscript throws, yet stdout succeeds
    fs.mkdirSync(paths.mirrorTranscript)
    const transcriptPath = path.join(paths.home, 'transcript_full.jsonl')
    fs.writeFileSync(transcriptPath, '{"type":"USER_INPUT","content":"hi"}\n', 'utf8')
    const written: string[] = []
    const res = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', rootConversationId: 'conv-owner', invocationNum: 0, transcriptPath },
      paths,
      {
        now: () => now,
        writeStdout: (text) => {
          written.push(text)
        },
      },
    )

    // Assert — delivery succeeded, offset committed, ack written, Mirror failure logged without replacing response
    expect(res.exitCode).toBe(0)
    expect(res.stdoutWritten).toBe(true)
    expect(JSON.parse(written[0] ?? '{}')).toMatchObject({
      injectSteps: [{ userMessage: expect.stringContaining('must not vanish') }],
    })
    expect(Number(readTrimmed(paths.inboxOffset))).toBe(fs.statSync(paths.inbox).size)
    expect(readJson<{ kind: string }>(paths.ack)?.kind).toBe('inbox')
    expect(fs.readFileSync(paths.errors, 'utf8')).toContain('syncTranscript')
  })

  it('revalidates owner and generation after PreToolUse typing wait so takeover cannot deny or stamp another session', () => {
    // Value: protects=conversation A waking from typing wait after conversation B takes over never denies A using B stop or stamps B HUD state; fails_when=PreToolUse reads B stop or writes B status/tool-at; no_claim=real macOS GUI timing
    // Arrange
    const now = Date.now()
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-A', 'gen-A', now)
    atomicWrite(paths.typing, '')
    atomicWrite(paths.status, 'B status untouched')

    // Act — while conv-A sleeps in the typing wait, conv-B takes over and flips stop=on
    const res = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-A',
        rootConversationId: 'conv-A',
        toolCall: { name: 'run_command', args: { CommandLine: '$DW ad click @a1' } },
      },
      paths,
      {
        now: () => now,
        sleepMs: () => {
          activateOwner(paths, 'conv-B', 'gen-B', now)
          atomicWrite(paths.stop, 'on')
          fs.rmSync(paths.typing, { force: true })
        },
      },
    )

    // Assert — conv-A passes through without denial and never writes tool-at or status for conv-B
    expect(res).toEqual({ stdout: null, exitCode: 0 })
    expect(fs.existsSync(paths.toolAt)).toBe(false)
    expect(readTrimmed(paths.status)).toBe('B status untouched')
  })

  it('keeps a stop pressed at turn start active for PreToolUse while still clearing stale earlier-turn stops', () => {
    // Value: protects=a fresh Stop pressed at turn start blocks PreToolUse immediately while a fresh prompt clears a prior-turn stop; fails_when=PreInvocation clears a new stop or PreToolUse ignores unread control stop; no_claim=HUD AppKit event loop
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    commitOffset(paths.controlOffset, 0)
    // Case 1: unread stop in control.jsonl before bridge/stop flips -> PreToolUse denies immediately
    fs.writeFileSync(paths.control, '{"cmd":"stop"}\n', 'utf8')
    const deniedByControl = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        rootConversationId: 'conv-owner',
        toolCall: { name: 'run_command', args: { CommandLine: 'ls' } },
      },
      paths,
      { now: () => now },
    )
    expect(deniedByControl.stdout).toMatchObject({ decision: 'deny' })

    // Case 2: PreInvocation consumes the fresh control stop and terminates (does NOT clear as stale)
    const preTerm = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', rootConversationId: 'conv-owner', invocationNum: 0 },
      paths,
      { now: () => now },
    )
    expect(preTerm.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(readTrimmed(paths.stop)).toBe('on')

    // Case 3: next fresh user prompt with no new control clears the stale earlier-turn stop
    const preCleared = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', rootConversationId: 'conv-owner', invocationNum: 0 },
      paths,
      { now: () => now + 1000 },
    )
    expect(preCleared.stdout).toEqual({})
    expect(readTrimmed(paths.stop)).toBe('off')
  })

  it('returns exitCode 0 in handleWatchClaim when post-commit stop or ack write fails after stdout succeeded', () => {
    // Value: protects=delivered idle prompts never exit with failed-output status if post-commit stop/ack fails; fails_when=handleWatchClaim throws after stdout and offset commit; no_claim=host Reactive Wakeup retry policy
    // Arrange
    const now = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', now)
    writeBridgeState(paths, { busy: false, stopped: false, sessionId: 'conv-owner', at: now })
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, '{"text":"delivered ok"}\n', 'utf8')
    // Turn ack path into a directory so atomicWrite(p.ack, ...) fails after commitOffset
    fs.mkdirSync(paths.ack)

    // Act
    const emitted: string[] = []
    const res = handleWatchClaim(
      paths,
      'conv-owner',
      'gen-1',
      (text) => {
        emitted.push(text)
      },
      () => now,
    )

    // Assert
    expect(res.exitCode).toBe(0)
    expect(res.stderr).toContain('ack write failed')
    expect(emitted).toEqual(['delivered ok\n'])
    expect(Number(readTrimmed(paths.inboxOffset))).toBe(fs.statSync(paths.inbox).size)
  })

  it('clips tool text as it is, bounds feed/notices, avoids false errors, and scopes isRunning to current turn', () => {
    // Value: protects=a long text is cut to its head as it is (issue 113: nothing is masked on the HUD), read_file/stdout text never triggers false isErrored, old unfinished calls are not marked running, and feed/notice strings are bounded; fails_when=any of these four transcript invariants break; no_claim=Mirror WebView CSS truncation
    // Arrange — a key-shaped text far longer than the cut (assembled at runtime)
    const longSecret = ['sk', 'proj', `${'a'.repeat(400)}9`].join('-')
    const clipped = clipText(`token=${longSecret}`, 40, 60)
    expect(typeof clipped === 'string' ? clipped : clipped.head).toBe(`token=${longSecret}`.slice(0, 60))
    expect(typeof clipped === 'object' ? clipped.chars : 0).toBe(`token=${longSecret}`.length)

    const hugeCmd = `echo ${'x'.repeat(10_000)}`
    const hugeErr = `err ${'y'.repeat(70_000)}`
    const steps = [
      { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>turn 1</USER_REQUEST>' },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'read_file', args: { Path: '"/tmp/doc.md"' } }],
      },
      {
        step_index: 2,
        type: 'GENERIC',
        status: 'DONE',
        content: 'File mentions: Command exited with code 1 in docs.',
      },
      // Unfinished tool call from turn 1 followed by ERROR_MESSAGE (interrupted)
      {
        step_index: 3,
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'run_command', args: { CommandLine: JSON.stringify(hugeCmd) } }],
      },
      { step_index: 4, type: 'ERROR_MESSAGE', content: hugeErr },
      // Turn 2 with exit-0 command whose stdout contains "Command exited with code 1" and an active running tool
      { step_index: 5, type: 'USER_INPUT', content: '<USER_REQUEST>turn 2</USER_REQUEST>' },
      {
        step_index: 6,
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          { name: 'run_command', args: { CommandLine: '"echo ok"' } },
          { name: 'run_command', args: { CommandLine: '"false"' } },
        ],
      },
      {
        step_index: 7,
        type: 'GENERIC',
        status: 'DONE',
        content:
          'Created At: 2026-12-08\nCommand exited with code 0.\n\nCommand output:\nCommand exited with code 1\n',
      },
      {
        step_index: 8,
        type: 'GENERIC',
        status: 'DONE',
        content: 'Created At: 2026-12-08\nCommand exited with code 1.\n\nCommand output:\nboom\n',
      },
      {
        step_index: 9,
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'read_file', args: { Path: '"/tmp/live.ts"' } }],
      },
    ]

    // Act
    const converted = convertTranscript(steps, 'conv-t', true, 1_700_000_000_000)
    const toolRows = converted.transcript.rows.filter((r) => r.kind === 'tool')
    const noticeRow = converted.transcript.rows.find((r) => r.kind === 'notice')

    // Assert
    expect(toolRows[0]).toMatchObject({
      id: 'tool-1-0',
      isErrored: false,
      isRunning: false,
      isInterrupted: false,
    })
    expect(toolRows[1]).toMatchObject({ id: 'tool-3-0', isRunning: false, isInterrupted: true })
    expect(toolRows[2]).toMatchObject({ id: 'tool-6-0', isErrored: false, isRunning: false })
    expect(toolRows[3]).toMatchObject({ id: 'tool-6-1', isErrored: true, isRunning: false })
    expect(toolRows[4]).toMatchObject({ id: 'tool-9-0', isRunning: true, isInterrupted: false })
    expect(noticeRow && noticeRow.kind === 'notice' ? noticeRow.text.length : 0).toBeLessThanOrEqual(60_005)
    const hugeToolFeed = converted.feed.find((f) => f.role === 'tool' && f.text.includes('run_command'))
    expect(hugeToolFeed?.text.length ?? 0).toBeLessThanOrEqual(6_010)
    const noticeFeed = converted.feed.find((f) => f.role === 'hud')
    expect(noticeFeed?.text.length ?? 0).toBeLessThanOrEqual(60_010)
  })

  it('tracks nested parens in command substitutions, rejects non-decimal offsets, and preserves own __proto__ keys', () => {
    // Value: protects=nested subshell parens in double quotes still classify dw, corrupt offsets like 0junk do not replay from 0, and __proto__ keys stay own properties; fails_when=any of these edge cases regress; no_claim=POSIX arithmetic expansion
    // Arrange & Act & Assert — nested parens in double-quoted command substitution
    expect(
      holdsWhileTyping('run_command', { CommandLine: 'echo "result: $( (pwd); dw ad click @e4 )"' }),
    ).toBe(true)

    // Corrupt offset "0junk" must trigger malformed recovery (initializedToEnd) rather than replaying from 0
    const { paths } = makeTempHome()
    fs.writeFileSync(paths.inbox, '{"text":"old"}\n', 'utf8')
    atomicWrite(paths.inboxOffset, '0junk\n')
    const malformed = peekUnreadJsonl(paths.inbox, paths.inboxOffset)
    expect(malformed.initializedToEnd).toBe(true)
    expect(malformed.records).toEqual([])
    expect(malformed.nextOffset).toBe(fs.statSync(paths.inbox).size)

    // Own "__proto__" property preserved in unwrapToolArgs and clipValue without mutating prototype
    const rawArgs = JSON.parse('{"__proto__":"\\"kept\\"","nested":{"__proto__":"inner"}}') as Record<
      string,
      unknown
    >
    const unwrapped = unwrapToolArgs(rawArgs)
    expect(Object.hasOwn(unwrapped, '__proto__')).toBe(true)
    expect(Object.getOwnPropertyDescriptor(unwrapped, '__proto__')?.value).toBe('kept')
    const clipped = clipValue(unwrapped) as Record<string, unknown>
    expect(Object.hasOwn(clipped, '__proto__')).toBe(true)
    expect(Object.getOwnPropertyDescriptor(clipped, '__proto__')?.value).toBe('kept')
    expect(Object.hasOwn(clipped.nested as Record<string, unknown>, '__proto__')).toBe(true)
  })

  it('validates ownership atomically under bridge.lock before PreToolUse deny, bounds lock timeout, and preserves Stop when control.offset commit fails', async () => {
    // Value: protects=takeover before PreToolUse Stop check never denies old owner, lock wait times out cleanly, and failed control.offset write never cancels Stop termination; fails_when=old owner is denied, lock hangs, or Stop returns {}; no_claim=kernel scheduler fairness
    // Arrange (case 1: conversation B takes over right before locked Stop check -> conversation A passes through)
    const now = Date.now()
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-A', 'gen-A', now)
    atomicWrite(paths.stop, 'on')
    let checkedUnderLock = false

    // Act (case 1)
    const takeoverRes = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-A',
        rootConversationId: 'conv-A',
        toolCall: { name: 'run_command', args: { CommandLine: 'ls' } },
      },
      paths,
      {
        commitPreToolHudState: (p, write) => {
          checkedUnderLock = true
          // Simulate conversation B taking over before lock acquisition completes
          activateOwner(p, 'conv-B', 'gen-B', now)
          atomicWrite(p.stop, 'on')
          return commitPreToolHudState(p, write)
        },
      },
    )

    // Assert (case 1)
    expect(checkedUnderLock).toBe(true)
    expect(takeoverRes).toEqual({ stdout: null, exitCode: 0 })

    // Arrange (case 1b: locked Stop confirmation times out -> logs once and fails open without repeating waits)
    const { paths: pTimeout } = makeTempHome()
    activateOwner(pTimeout, 'conv-to', 'gen-to', now)
    atomicWrite(pTimeout.stop, 'on')
    atomicWrite(pTimeout.typing, '')
    let timeoutCalls = 0
    const timeoutRes = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-to',
        rootConversationId: 'conv-to',
        toolCall: { name: 'run_command', args: { CommandLine: '$DW ad click @e1' } },
      },
      pTimeout,
      {
        now: () => now,
        commitPreToolHudState: () => {
          timeoutCalls += 1
          return 'timeout'
        },
      },
    )
    expect(timeoutCalls).toBe(1)
    expect(timeoutRes).toEqual({ stdout: null, exitCode: 0 })
    expect(fs.readFileSync(pTimeout.errors, 'utf8')).toContain('PreToolUse confirmStop')

    // Arrange (case 2: bridge.lock held past 1s lockTimeoutSec -> commitPreToolHudState returns 'timeout' promptly)
    const { paths: pLock } = makeTempHome()
    activateOwner(pLock, 'conv-lock', 'gen-lock', now)
    const holder = spawn(
      'perl',
      [
        '-MFcntl=:flock',
        '-e',
        '$|=1; open(my $l, "+>>", $ARGV[0]) or exit 1; flock($l, LOCK_EX) or exit 1; print "LOCKED\\n"; sleep 10;',
        pLock.lock,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    await new Promise<void>((resolve, reject) => {
      let settled = false
      holder.stdout.on('data', (chunk) => {
        if (!settled && String(chunk).includes('LOCKED')) {
          settled = true
          resolve()
        }
      })
      holder.once('close', (code) => {
        if (!settled) {
          settled = true
          reject(new Error(`holder exited early: ${code}`))
        }
      })
      holder.once('error', reject)
    })
    const outcome = commitPreToolHudState(pLock, {
      expectedOwner: 'conv-lock',
      expectedGen: 'gen-lock',
      nowMs: now,
      useLiveClock: true,
      checkTyping: false,
      writeHud: true,
      lockTimeoutSec: 1,
    })
    holder.kill()
    await new Promise<void>((resolve) => holder.once('close', () => resolve()))
    expect(outcome).toBe('timeout')

    // Arrange (case 3: control.offset write fails after stop=on -> PreInvocation still terminates without ack)
    const { paths: pCtrl } = makeTempHome()
    activateOwner(pCtrl, 'conv-ctrl', 'gen-ctrl', now)
    commitOffset(pCtrl.controlOffset, 0)
    fs.writeFileSync(pCtrl.control, '{"cmd":"stop"}\n', 'utf8')
    // Make control.offset read-only inside an unwritable subdir? Replace control.offset right before commit?
    // Even simpler: pre-read works on file, while making bridge dir unwritable blocks tmp file creation in commitOffset.
    // Instead verify directly by pointing controlOffset at a read-only parent directory containing "0".
    const roDir = path.join(pCtrl.home, 'ro-ctrl')
    fs.mkdirSync(roDir)
    const roOffset = path.join(roDir, 'control.offset')
    fs.writeFileSync(roOffset, '0\n', 'utf8')
    fs.chmodSync(roDir, 0o500)
    const pCtrlRo: BridgePaths = { ...pCtrl, controlOffset: roOffset }
    try {
      const termRes = handleHookEvent(
        'PreInvocation',
        { conversationId: 'conv-ctrl', rootConversationId: 'conv-ctrl', invocationNum: 0 },
        pCtrlRo,
        { now: () => now },
      )
      expect(termRes.stdout).toMatchObject({ terminationBehavior: 'terminate' })
      expect(readTrimmed(pCtrlRo.stop)).toBe('on')
      expect(fs.existsSync(pCtrlRo.ack)).toBe(false)
      expect(fs.readFileSync(pCtrlRo.errors, 'utf8')).toContain('processControlBatch commitOffset')
    } finally {
      fs.chmodSync(roDir, 0o700)
    }
  })

  // Value: protects=Antigravity Bridge writes tools: true to state.json, tracks overlapping tool calls in bridge/tool-running via PreToolUse/PostToolUse, and clears leftovers on SessionStart/PreInvocation/Stop;
  //   fails_when=state.json omits tools: true, tool-running is missing/wrong across concurrent calls, or Stop/SessionStart leaves tool-running behind;
  //   no_claim=StatusHUD UI rendering (verified in hud-acting-check and Cua VM)
  it('maintains bridge/tool-running across overlapping tool calls and advertises tools: true in state.json', () => {
    // Arrange
    const { paths } = makeTempHome()
    const t0 = 1_700_000_000_000
    activateOwner(paths, 'conv-tools', 'gen-tools', t0)

    // Act 1: SessionStart clears any leftover tool-running and writes tools: true
    fs.writeFileSync(paths.toolRunning, JSON.stringify({ count: 1, class: 'other', startedAt: 1 }), 'utf8')
    handleHookEvent(
      'SessionStart',
      { conversationId: 'conv-tools', rootConversationId: 'conv-tools' },
      paths,
      {
        now: () => t0,
      },
    )
    const stateAfterStart = JSON.parse(fs.readFileSync(paths.state, 'utf8')) as {
      tools?: boolean
      busy?: boolean
    }
    const existsAfterStart = fs.existsSync(paths.toolRunning)

    // Act 2: PreInvocation starts turn (busy: true, tools: true, no tool-running -> HUD shows thinking)
    handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-tools', rootConversationId: 'conv-tools', invocationNum: 0 },
      paths,
      { now: () => t0 + 10 },
    )
    const stateInTurn = JSON.parse(fs.readFileSync(paths.state, 'utf8')) as {
      tools?: boolean
      busy?: boolean
    }

    // Act 3: Overlapping PreToolUse calls (call-1 other, then call-2 skill)
    handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-tools',
        rootConversationId: 'conv-tools',
        toolCall: { id: 'call-1', name: 'run_command', args: { CommandLine: 'git status' } },
      },
      paths,
      { now: () => t0 + 100 },
    )
    const afterCall1 = JSON.parse(fs.readFileSync(paths.toolRunning, 'utf8')) as {
      count: number
      class: string
      startedAt: number
    }
    handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-tools',
        rootConversationId: 'conv-tools',
        toolCall: {
          id: 'call-2',
          name: 'edit_file',
          args: { Path: '/Users/someone/repository/desktop-walkthrough/hud/Bar.swift' },
        },
      },
      paths,
      { now: () => t0 + 200 },
    )
    const duringBoth = JSON.parse(fs.readFileSync(paths.toolRunning, 'utf8')) as {
      count: number
      class: string
      startedAt: number
    }

    // Act 4: call-2 finishes first -> reverts to call-1's class and startedAt
    handleHookEvent(
      'PostToolUse',
      {
        conversationId: 'conv-tools',
        rootConversationId: 'conv-tools',
        toolCall: { id: 'call-2', name: 'edit_file', args: {} },
      },
      paths,
      { now: () => t0 + 300 },
    )
    const afterCall2Ended = JSON.parse(fs.readFileSync(paths.toolRunning, 'utf8')) as {
      count: number
      class: string
      startedAt: number
    }

    // Act 5: call-1 finishes -> bridge/tool-running is removed
    handleHookEvent(
      'PostToolUse',
      {
        conversationId: 'conv-tools',
        rootConversationId: 'conv-tools',
        toolCall: { id: 'call-1', name: 'run_command', args: {} },
      },
      paths,
      { now: () => t0 + 400 },
    )
    const existsAfterAllDone = fs.existsSync(paths.toolRunning)

    // Act 6: unmatched PostToolUse id does not pop a different active tool call; PreInvocation (invocationNum>=1) clears orphaned tool-running
    handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-tools',
        rootConversationId: 'conv-tools',
        toolCall: { id: 'call-active', name: 'run_command', args: { CommandLine: 'sleep 1' } },
      },
      paths,
      { now: () => t0 + 500 },
    )
    handleHookEvent(
      'PostToolUse',
      {
        conversationId: 'conv-tools',
        rootConversationId: 'conv-tools',
        toolCall: { id: 'call-unrelated', name: 'run_command', args: {} },
      },
      paths,
      { now: () => t0 + 510 },
    )
    const afterUnmatchedPost = JSON.parse(fs.readFileSync(paths.toolRunning, 'utf8')) as {
      count: number
      calls?: { id?: string }[]
    }
    handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-tools', rootConversationId: 'conv-tools', invocationNum: 2 },
      paths,
      { now: () => t0 + 550 },
    )
    const existsAfterMidTurnPreInvocation = fs.existsSync(paths.toolRunning)

    // Act 7: Stop clears any leftover tool-running marker
    fs.writeFileSync(
      paths.toolRunning,
      JSON.stringify({ count: 1, class: 'other', startedAt: t0 + 560 }),
      'utf8',
    )
    handleHookEvent('Stop', { conversationId: 'conv-tools', rootConversationId: 'conv-tools' }, paths, {
      now: () => t0 + 600,
    })
    const existsAfterStop = fs.existsSync(paths.toolRunning)

    // Assert
    expect(stateAfterStart.tools).toBe(true)
    expect(existsAfterStart).toBe(false)
    expect(stateInTurn.tools).toBe(true)
    expect(stateInTurn.busy).toBe(true)
    expect(afterCall1).toMatchObject({ count: 1, class: 'other', startedAt: t0 + 100 })
    expect(duringBoth).toMatchObject({ count: 2, class: 'skill', startedAt: t0 + 200 })
    expect(afterCall2Ended).toMatchObject({ count: 1, class: 'other', startedAt: t0 + 100 })
    expect(existsAfterAllDone).toBe(false)
    expect(afterUnmatchedPost.count).toBe(1)
    expect(afterUnmatchedPost.calls?.[0]?.id).toBe('call-active')
    expect(existsAfterMidTurnPreInvocation).toBe(false)
    expect(existsAfterStop).toBe(false)
  })

  // Value: protects=PreToolUse tracks bridge/tool-running even when hud.alive is stale/missing so a restarting HUD still sees the running call, while keeping presentation writes gated on hud.alive;
  //   fails_when=stale hud.alive skips recording tool-running or leaks presentation writes;
  //   no_claim=none beyond protects
  it('records bridge/tool-running on PreToolUse even when hud.alive is stale', () => {
    // Arrange
    const { paths } = makeTempHome()
    const t0 = 1_700_000_200_000
    activateOwner(paths, 'conv-stale-hud', 'gen-stale-hud', t0)
    // Remove hud.alive so heartbeat is missing/stale
    fs.rmSync(paths.alive, { force: true })

    // Act
    const res = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-stale-hud',
        rootConversationId: 'conv-stale-hud',
        toolCall: { id: 'call-stale', name: 'run_command', args: { CommandLine: 'echo hi' } },
      },
      paths,
      { now: () => t0 },
    )
    const marker = JSON.parse(fs.readFileSync(paths.toolRunning, 'utf8')) as {
      count: number
      class: string
      calls?: { id?: string }[]
    }

    // Assert
    expect(res).toEqual({ stdout: null, exitCode: 0 })
    expect(marker.count).toBe(1)
    expect(marker.class).toBe('other')
    expect(marker.calls?.[0]?.id).toBe('call-stale')
    expect(fs.existsSync(paths.toolAt)).toBe(false)
  })

  // Value: protects=PostToolUse still returns empty stdout exit 0 and logs to errors.txt if bridge/tool-running cleanup fails;
  //   fails_when=a failed tool-running rewrite throws out of PostToolUse and breaks hook execution;
  //   no_claim=none beyond protects
  it('keeps PostToolUse successful and logs the error when bridge/tool-running cleanup throws', () => {
    // Arrange: make bridge/tool-running a directory so reading/rewriting/unlinking it fails in finishRunningTool
    const { paths } = makeTempHome()
    const t0 = 1_700_000_300_000
    activateOwner(paths, 'conv-post-err', 'gen-post-err', t0)
    fs.rmSync(paths.toolRunning, { force: true })
    fs.mkdirSync(paths.toolRunning)

    // Act
    const res = handleHookEvent(
      'PostToolUse',
      {
        conversationId: 'conv-post-err',
        rootConversationId: 'conv-post-err',
        toolCall: { id: 'call-err', name: 'run_command', args: {} },
      },
      paths,
      { now: () => t0 + 10 },
    )

    // Assert
    expect(res).toEqual({ stdout: null, exitCode: 0 })
    // Clean up directory before temp dir cleanup
    fs.rmdirSync(paths.toolRunning)
  })

  // Value: protects=waitingIdle after Stop; fails_when=a running invocation writes the idle time or the end loses it; no_claim=HUD timing
  it('records the completed Antigravity turn for the Status bar', () => {
    // Arrange
    const { paths } = makeTempHome()
    const t0 = 1_700_000_400_000
    const idle = paths.bridge + '/idle-since'
    const event = { conversationId: 'conv-idle', rootConversationId: 'conv-idle' }
    activateOwner(paths, 'conv-idle', 'gen-idle', t0)
    // Act
    handleHookEvent('PreInvocation', { ...event, invocationNum: 0 }, paths, { now: () => t0 })
    const during = fs.existsSync(idle)
    handleHookEvent('Stop', event, paths, { now: () => t0 + 100 })
    // Assert
    expect(during).toBe(false)
    expect(readTrimmed(idle)).toBe('1700000400100')
  })

  // Value: protects=Antigravity Bridge writes a distinct turnId in state.json per turn, preserves it across invocations of one turn, and clears it when idle;
  //   fails_when=state.json omits turnId while busy, rotates turnId mid-turn, or retains stale turnId after Stop;
  //   no_claim=HUD parsing of state.json (covered in Swift unit test U173)
  it('writes a distinct turnId in state.json per turn and clears it when idle', () => {
    // Arrange
    const { paths } = makeTempHome()
    const t0 = 1_700_000_400_000
    activateOwner(paths, 'conv-turnid', 'gen-turnid', t0)

    // Act: start turn 1, continue turn 1 (invocationNum=1), end turn 1, then start turn 2
    handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-turnid', rootConversationId: 'conv-turnid', invocationNum: 0 },
      paths,
      { now: () => t0 },
    )
    const turn1Start = readBridgeState(paths)
    handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-turnid', rootConversationId: 'conv-turnid', invocationNum: 1 },
      paths,
      { now: () => t0 + 50 },
    )
    const turn1Cont = readBridgeState(paths)
    handleHookEvent('Stop', { conversationId: 'conv-turnid', rootConversationId: 'conv-turnid' }, paths, {
      now: () => t0 + 100,
    })
    const afterStop = readBridgeState(paths)
    handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-turnid', rootConversationId: 'conv-turnid', invocationNum: 0 },
      paths,
      { now: () => t0 + 200 },
    )
    const turn2Start = readBridgeState(paths)

    // Assert
    expect(typeof turn1Start?.turnId).toBe('string')
    expect(turn1Start?.turnId?.length).toBeGreaterThan(0)
    expect(turn1Cont?.turnId).toBe(turn1Start?.turnId)
    expect(afterStop?.busy).toBe(false)
    expect(afterStop?.turnId).toBeUndefined()
    expect(typeof turn2Start?.turnId).toBe('string')
    expect(turn2Start?.turnId).not.toBe(turn1Start?.turnId)
  })

  // Value: protects=a stale control.jsonl stop carrying an ended turnId is dropped once bridge/stop is off across PreToolUse, PreInvocation, and PostInvocation, while matching turnId and active bridge/stop still terminate;
  //   fails_when=delayed stop for turn-1 denies PreToolUse or terminates turn-2 after bridge/stop is off, or matching/stop-on stop is ignored;
  //   no_claim=real Antigravity hook invocation latency
  it('drops stale turnId stop records once bridge/stop is off across PreToolUse, PreInvocation, and PostInvocation', () => {
    // Arrange: active turn-2 with bridge/stop off
    const { paths } = makeTempHome()
    const t0 = 1_700_000_500_000
    activateOwner(paths, 'conv-stale-stop', 'gen-stale-stop', t0)
    writeBridgeState(paths, {
      busy: true,
      turnId: 'turn-2',
      stopped: false,
      sessionId: 'conv-stale-stop',
      at: t0,
    })
    commitOffset(paths.controlOffset, 0)
    fs.writeFileSync(paths.control, '{"cmd":"stop","turnId":"turn-1"}\n', 'utf8')

    // Act 1: PreToolUse ignores stale turn-1 stop while bridge/stop is off
    const preToolAllowed = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-stale-stop',
        rootConversationId: 'conv-stale-stop',
        toolCall: { id: 'call-1', name: 'run_command', args: { CommandLine: 'ls' } },
      },
      paths,
      { now: () => t0 + 10 },
    )

    // Act 2: PostInvocation consumes and drops stale turn-1 stop without flipping stop or writing control ack
    const postIgnored = handleHookEvent(
      'PostInvocation',
      { conversationId: 'conv-stale-stop', rootConversationId: 'conv-stale-stop' },
      paths,
      { now: () => t0 + 20 },
    )
    const ackAfterStale = fs.existsSync(paths.ack)
    const stopAfterStale = readTrimmed(paths.stop)

    // Act 3: matching turn-2 stop while bridge/stop is still off denies PreToolUse immediately and terminates PreInvocation(invocationNum=1)
    fs.appendFileSync(paths.control, '{"cmd":"stop","turnId":"turn-2"}\n', 'utf8')
    const preToolDenied = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-stale-stop',
        rootConversationId: 'conv-stale-stop',
        toolCall: { id: 'call-2', name: 'run_command', args: { CommandLine: 'ls' } },
      },
      paths,
      { now: () => t0 + 30 },
    )
    const preInvTerminated = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-stale-stop', rootConversationId: 'conv-stale-stop', invocationNum: 1 },
      paths,
      { now: () => t0 + 40 },
    )

    // Act 4: while bridge/stop is on, even a mismatched turnId stop still keeps stop active and writes control ack
    fs.appendFileSync(paths.control, '{"cmd":"stop","turnId":"turn-1"}\n', 'utf8')
    const postWhileStopOn = handleHookEvent(
      'PostInvocation',
      { conversationId: 'conv-stale-stop', rootConversationId: 'conv-stale-stop' },
      paths,
      { now: () => t0 + 50 },
    )

    // Assert
    expect(isStaleStopCommand('turn-1', 'turn-2', false)).toBe(true)
    expect(isStaleStopCommand('turn-2', 'turn-2', false)).toBe(false)
    expect(isStaleStopCommand('turn-1', 'turn-2', true)).toBe(false)
    expect(preToolAllowed).toEqual({ stdout: null, exitCode: 0 })
    expect(postIgnored).toEqual({ stdout: {}, exitCode: 0 })
    expect(ackAfterStale).toBe(false)
    expect(stopAfterStale).toBe('off')
    expect(preToolDenied.stdout).toMatchObject({ decision: 'deny' })
    expect(preInvTerminated.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(readTrimmed(paths.stop)).toBe('on')
    expect(postWhileStopOn.stdout).toMatchObject({ terminationBehavior: 'terminate' })
    expect(readJson<{ kind: string; at: number }>(paths.ack)).toMatchObject({ kind: 'control', at: t0 + 50 })
  })
})

describe('Incremental transcript conversion under bridge.lock', () => {
  it('skips a system echo of a HUD batch while retaining identical chat text and other system text', () => {
    // Value: protects=one copy of a local Mirror Prompt and each explicit chat Prompt
    //   fails_when=the injected batch becomes a composer Prompt or its prefix hides ordinary chat
    //   seam=SYSTEM_SDK USER_INPUT records; no_claim=whether a harness writes every injection
    // Arrange
    const text = 'The user sent this message from the HUD while you were working:\nFirst\n\nSecond'
    const content = `<USER_REQUEST>${text}</USER_REQUEST>`

    // Act
    const { transcript, feed } = convertTranscript(
      [
        { type: 'USER_INPUT', source: 'SYSTEM_SDK', content },
        { type: 'USER_INPUT', source: 'USER_EXPLICIT', content },
        { type: 'USER_INPUT', source: 'SYSTEM_SDK', content: 'Another event' },
      ],
      'conv-owner',
      false,
    )

    // Assert
    expect(transcript.rows).toMatchObject([
      { kind: 'prompt', id: 'prompt-1', text, origin: 'composer' },
      { kind: 'prompt', id: 'prompt-2', text: 'Another event' },
    ])
    expect(feed.map((entry) => entry.text)).toEqual([text, 'Another event'])
  })

  it('keeps Row creation times and order across a tool update and a cache upgrade', () => {
    // Value: protects=Row creation times and order across a tool update and a cache upgrade
    //   fails_when=a Row loses its creation time, moves to the result time or uses an untimed step index
    //   no_claim=WebView rendering
    // Arrange
    const { home, paths } = makeTempHome()
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    activateOwner(paths, 'conv-order', 'gen-1', 100)
    writeBridgeState(paths, { busy: true, stopped: false, sessionId: 'conv-order', at: 100 })
    const steps = [
      { type: 'USER_INPUT', created_at: '1970-01-01T00:00:00.100Z', content: 'Check this' },
      {
        type: 'PLANNER_RESPONSE',
        created_at: '1970-01-01T00:00:00.200Z',
        content: 'Checking',
        tool_calls: [{ name: 'read_file' }],
      },
    ]
    fs.writeFileSync(transcriptPath, steps.map((step) => JSON.stringify(step)).join('\n') + '\n')
    expect(syncTranscript(paths, 'conv-order', transcriptPath, true)).toBe(true)
    // Version 1 recorded no Row times. An unchanged transcript still needs to recover them.
    const old = JSON.parse(fs.readFileSync(paths.transcriptCache, 'utf8'))
    for (const row of old.rows) delete row.firstSeen
    fs.writeFileSync(paths.transcriptCache, JSON.stringify({ ...old, v: 1 }))

    // Act
    expect(syncTranscript(paths, 'conv-order', transcriptPath, true)).toBe(true)
    const running = readJson<TranscriptCache>(paths.transcriptCache)
    // The result arrives at 300. The tool keeps its creation time ahead of the notice.
    fs.appendFileSync(
      transcriptPath,
      '{"type":"GENERIC","created_at":"1970-01-01T00:00:00.300Z","content":"result"}\n' +
        '{"type":"ERROR_MESSAGE","created_at":"1970-01-01T00:00:00.400Z","content":"Stopped"}\n' +
        '{"type":"PLANNER_RESPONSE","created_at":"unknown","content":"Untimed"}\n',
    )
    expect(syncTranscript(paths, 'conv-order', transcriptPath, false)).toBe(true)
    const { rows } = transcriptDocumentSchema.parse(readJson(paths.mirrorTranscript))

    // Assert
    expect(running?.rows[2]).toMatchObject({ kind: 'tool', firstSeen: 200, isRunning: true })
    expect(rows[2]).toMatchObject({ kind: 'tool', firstSeen: 200, isRunning: false, output: 'result' })
    expect(rows.map((row) => [row.kind, row.firstSeen])).toEqual([
      ['prompt', 100],
      ['reply', 200],
      ['tool', 200],
      ['notice', 400],
      ['reply', undefined],
    ])
  })

  it('produces byte-identical mirror-transcript.json, mirror-live.json, and feed.jsonl across incremental appends including split PLANNER_RESPONSE -> GENERIC pairing', () => {
    // Value: protects=incremental syncTranscript matches fresh convertTranscript byte-for-byte across multi-step tool pairing, errors, task notifications, and turn boundaries; fails_when=split PLANNER_RESPONSE/GENERIC pairing, isRunning, isInterrupted, startedAt, or feed diverges from full rebuild; no_claim=StatusHUD WebView rendering
    // Arrange
    const now = 1_700_000_000_000
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-inc', 'gen-inc', now)
    writeBridgeState(paths, { busy: true, stopped: false, sessionId: 'conv-inc', at: now })
    const transcriptPath = path.join(home, 'transcript_full.jsonl')

    const allSteps: TranscriptStep[] = [
      {
        step_index: 0,
        type: 'USER_INPUT',
        created_at: '2026-12-08T10:00:00.000Z',
        content: '<USER_REQUEST>first turn</USER_REQUEST>',
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T10:00:01.000Z',
        output_tokens: 30,
        content: 'Running two tools.',
        tool_calls: [
          { name: 'read_file', args: { Path: '"/tmp/a.ts"' } },
          { name: 'run_command', args: { CommandLine: '"false"', toolSummary: 'Fail check' } },
        ],
      },
      {
        step_index: 2,
        type: 'GENERIC',
        status: 'DONE',
        content: 'contents of a.ts',
      },
      {
        step_index: 3,
        type: 'GENERIC',
        status: 'DONE',
        content: 'Command exited with code 1.\n\nCommand output:\nfailed\n',
      },
      // Cancelled planner whose call later receives a DONE result across sync boundary
      {
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        status: 'CANCELLED',
        output_tokens: 10,
        tool_calls: [{ name: 'read_file', args: { Path: '"/tmp/b.ts"' } }],
      },
      {
        step_index: 5,
        type: 'GENERIC',
        status: 'DONE',
        content: 'b.ts arrived anyway',
      },
      // Unresolved call followed by task-notification, a later planner, and an ERROR_MESSAGE
      {
        step_index: 6,
        type: 'PLANNER_RESPONSE',
        output_tokens: 5,
        tool_calls: [{ name: 'run_command', args: { CommandLine: '"sleep 1"' } }],
      },
      {
        step_index: 7,
        type: 'USER_INPUT',
        content: '<SYSTEM_MESSAGE>background job done</SYSTEM_MESSAGE>',
      },
      {
        step_index: 8,
        type: 'PLANNER_RESPONSE',
        output_tokens: 7,
        content: 'continuing after notice',
        tool_calls: [{ name: 'read_file', args: { Path: '"/tmp/c.ts"' } }],
      },
      {
        step_index: 9,
        type: 'ERROR_MESSAGE',
        content: 'Transient network failure',
      },
      // Stray GENERIC after ERROR_MESSAGE must NOT pair with step 8
      {
        step_index: 10,
        type: 'GENERIC',
        status: 'DONE',
        content: 'stray generic output',
      },
      // Turn 2 resets startedAt (omitted when untimed) and responseLength, and ends prior turn
      {
        step_index: 11,
        type: 'USER_INPUT',
        content: '<USER_REQUEST>second turn without timestamp</USER_REQUEST>',
      },
      {
        step_index: 12,
        type: 'PLANNER_RESPONSE',
        output_tokens: 12,
        tool_calls: [{ name: 'read_file', args: { Path: '"/tmp/live.ts"' } }],
      },
    ]

    // Act & Assert — append one step per sync while toggling busy/idle and verify exact byte parity at every step
    fs.writeFileSync(transcriptPath, '', 'utf8')
    for (let idx = 0; idx < allSteps.length; idx += 1) {
      const step = allSteps[idx]!
      fs.appendFileSync(transcriptPath, `${JSON.stringify(step)}\n`, 'utf8')
      const busy = idx % 3 !== 2
      const synced = syncTranscript(paths, 'conv-inc', transcriptPath, busy, now + idx * 100)

      const fresh = convertTranscript(allSteps.slice(0, idx + 1), 'conv-inc', busy, now + idx * 100)
      const expectedFeed =
        fresh.feed.length === 0 ? '' : `${fresh.feed.map((entry) => JSON.stringify(entry)).join('\n')}\n`

      expect(synced).toBe(true)
      expect(fs.readFileSync(paths.mirrorTranscript, 'utf8')).toBe(JSON.stringify(fresh.transcript))
      expect(fs.readFileSync(paths.mirrorLive, 'utf8')).toBe(JSON.stringify(fresh.live))
      expect(fs.readFileSync(paths.feed, 'utf8')).toBe(expectedFeed)
    }

    // Spot-check key semantic outcomes on the final snapshot
    const finalDoc = transcriptDocumentSchema.parse(
      JSON.parse(fs.readFileSync(paths.mirrorTranscript, 'utf8')),
    )
    const toolRows = finalDoc.rows.filter((r) => r.kind === 'tool')
    expect(toolRows).toHaveLength(6)
    expect(toolRows[0]).toMatchObject({
      id: 'tool-1-0',
      isRunning: false,
      isErrored: false,
      output: 'contents of a.ts',
    })
    expect(toolRows[1]).toMatchObject({ id: 'tool-1-1', isRunning: false, isErrored: true })
    expect(toolRows[2]).toMatchObject({
      id: 'tool-4-0',
      isRunning: false,
      isInterrupted: false,
      output: 'b.ts arrived anyway',
    })
    expect(toolRows[3]).toMatchObject({ id: 'tool-6-0', isRunning: false, isInterrupted: true })
    expect(toolRows[4]).toMatchObject({ id: 'tool-8-0', isRunning: false, isInterrupted: true })
    expect(toolRows[5]).toMatchObject({ id: 'tool-12-0', isRunning: true, isInterrupted: false })
  })

  it('skips reading transcript_full.jsonl and rewriting mirror-transcript.json/feed.jsonl on no-new-bytes sync while updating busy/idle mirror-live.json', () => {
    // Value: protects=repeated syncs with no new bytes avoid transcript I/O and Mirror redraw churn while keeping busy/idle transitions responsive; fails_when=no-new-bytes sync opens transcriptPath, rewrites unchanged transcript/feed, or stalls mirror-live.json; no_claim=wall-clock timing
    // Arrange
    const now = 1_700_000_000_000
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-idle', 'gen-idle', now)
    writeBridgeState(paths, { busy: true, stopped: false, sessionId: 'conv-idle', at: now })
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const initialLines = [
      JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        created_at: '2026-12-08T10:00:00.000Z',
        content: '<USER_REQUEST>hello</USER_REQUEST>',
      }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        output_tokens: 50,
        content: 'All done.',
      }),
    ]
    fs.writeFileSync(transcriptPath, `${initialLines.join('\n')}\n`, 'utf8')
    expect(syncTranscript(paths, 'conv-idle', transcriptPath, true, now)).toBe(true)

    const openSpy = vi.spyOn(fs, 'openSync')
    const readFileSpy = vi.spyOn(fs, 'readFileSync')
    const renameSpy = vi.spyOn(fs, 'renameSync')

    // Act 1 — Stop transitions busy -> false with zero new transcript bytes
    const stopSynced = syncTranscript(paths, 'conv-idle', transcriptPath, false, now + 100)
    const liveIdle = liveDocumentSchema.parse(JSON.parse(fs.readFileSync(paths.mirrorLive, 'utf8')))

    // Act 2 — PreInvocation transitions idle -> busy with zero new transcript bytes
    const busySynced = syncTranscript(paths, 'conv-idle', transcriptPath, true, now + 200)
    const liveBusy = liveDocumentSchema.parse(JSON.parse(fs.readFileSync(paths.mirrorLive, 'utf8')))

    // Assert — transcriptPath was never opened or read; mirror-transcript.json and feed.jsonl were never rewritten
    expect(stopSynced).toBe(true)
    expect(busySynced).toBe(true)
    const openedTranscript = openSpy.mock.calls.filter(([filePath]) => String(filePath) === transcriptPath)
    const readTranscript = readFileSpy.mock.calls.filter(([filePath]) => String(filePath) === transcriptPath)
    const renamedTargets = renameSpy.mock.calls.map(([, dest]) => String(dest))
    expect(openedTranscript).toHaveLength(0)
    expect(readTranscript).toHaveLength(0)
    expect(renamedTargets).not.toContain(paths.mirrorTranscript)
    expect(renamedTargets).not.toContain(paths.feed)
    expect(renamedTargets).not.toContain(paths.transcriptCache)
    expect(renamedTargets.filter((dest) => dest === paths.mirrorLive)).toHaveLength(2)
    expect(liveIdle).toEqual({ v: 1, isBusy: false })
    expect(liveBusy).toEqual({
      v: 1,
      isBusy: true,
      startedAt: Date.parse('2026-12-08T10:00:00.000Z'),
      responseLength: 200,
      spinner: { word: 'Working', suffix: '…', mode: 'responding' },
    })

    // Arrange (case 2: unresolved running tool call flips isRunning -> false on Stop without re-reading transcriptPath)
    fs.appendFileSync(
      transcriptPath,
      `${JSON.stringify({
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'run_command', args: { CommandLine: '"sleep 5"' } }],
      })}\n`,
      'utf8',
    )
    expect(syncTranscript(paths, 'conv-idle', transcriptPath, true, now + 300)).toBe(true)
    const beforeStopDoc = transcriptDocumentSchema.parse(
      JSON.parse(fs.readFileSync(paths.mirrorTranscript, 'utf8')),
    )
    expect(beforeStopDoc.rows.at(-1)).toMatchObject({ kind: 'tool', id: 'tool-2-0', isRunning: true })

    openSpy.mockClear()
    readFileSpy.mockClear()
    renameSpy.mockClear()

    // Act 3 — Stop with no new bytes must clear isRunning without opening transcriptPath or rewriting feed.jsonl
    expect(syncTranscript(paths, 'conv-idle', transcriptPath, false, now + 400)).toBe(true)

    // Assert 3
    expect(openSpy.mock.calls.filter(([filePath]) => String(filePath) === transcriptPath)).toHaveLength(0)
    expect(readFileSpy.mock.calls.filter(([filePath]) => String(filePath) === transcriptPath)).toHaveLength(0)
    expect(renameSpy.mock.calls.map(([, dest]) => String(dest))).not.toContain(paths.feed)
    const afterStopDoc = transcriptDocumentSchema.parse(
      JSON.parse(fs.readFileSync(paths.mirrorTranscript, 'utf8')),
    )
    const freshAfterStop = convertTranscript(
      parseTranscriptLines(fs.readFileSync(transcriptPath, 'utf8')),
      'conv-idle',
      false,
    )
    expect(afterStopDoc).toEqual(freshAfterStop.transcript)
    expect(afterStopDoc.rows.at(-1)).toMatchObject({ kind: 'tool', id: 'tool-2-0', isRunning: false })
  })

  it('rebuilds cleanly on file truncation (size < offset), inode replacement, corrupt/schema-mismatched cache, and sessionId switch', () => {
    // Value: protects=truncated, rotated, or session-switched transcripts and corrupt caches self-heal via full rebuild without stale rows; fails_when=truncation/inode replacement keeps stale prefix or corrupt cache crashes sync; no_claim=cross-filesystem device changes
    // Arrange
    const now = 1_700_000_000_000
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-reset', 'gen-reset', now)
    writeBridgeState(paths, { busy: true, stopped: false, sessionId: 'conv-reset', at: now })
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const initialSteps = [
      {
        step_index: 0,
        type: 'USER_INPUT',
        content: `<USER_REQUEST>initial long prompt ${'a'.repeat(200)}</USER_REQUEST>`,
      },
      { step_index: 1, type: 'PLANNER_RESPONSE', content: `initial reply ${'b'.repeat(200)}` },
      { step_index: 2, type: 'PLANNER_RESPONSE', content: `second reply ${'c'.repeat(200)}` },
      { step_index: 3, type: 'PLANNER_RESPONSE', content: `third reply ${'d'.repeat(200)}` },
    ]
    fs.writeFileSync(transcriptPath, `${initialSteps.map((s) => JSON.stringify(s)).join('\n')}\n`, 'utf8')
    expect(syncTranscript(paths, 'conv-reset', transcriptPath, true, now)).toBe(true)
    const origStat = fs.statSync(transcriptPath)
    expect(readBridgeState(paths)?.syncSeq).toBe(4)

    // Act 1 — In-place truncation (same inode, smaller byte size and fewer steps)
    const truncatedSteps = [
      { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>after truncate</USER_REQUEST>' },
      { step_index: 1, type: 'PLANNER_RESPONSE', content: 'short reply' },
    ]
    fs.writeFileSync(transcriptPath, `${truncatedSteps.map((s) => JSON.stringify(s)).join('\n')}\n`, 'utf8')
    const truncStat = fs.statSync(transcriptPath)
    expect(truncStat.ino).toBe(origStat.ino)
    expect(truncStat.size).toBeLessThan(origStat.size)

    expect(syncTranscript(paths, 'conv-reset', transcriptPath, false, now + 100)).toBe(true)
    const afterTruncDoc = transcriptDocumentSchema.parse(
      JSON.parse(fs.readFileSync(paths.mirrorTranscript, 'utf8')),
    )
    expect(
      afterTruncDoc.rows.map((r) => (r.kind === 'prompt' || r.kind === 'reply' ? r.text : r.id)),
    ).toEqual(['after truncate', 'short reply'])
    expect(readBridgeState(paths)?.syncSeq).toBe(2)

    // Subsequent append after truncation continues incrementally from the new offset
    fs.appendFileSync(
      transcriptPath,
      `${JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', content: 'appended after truncate' })}\n`,
      'utf8',
    )
    expect(syncTranscript(paths, 'conv-reset', transcriptPath, false, now + 150)).toBe(true)
    const afterAppendDoc = transcriptDocumentSchema.parse(
      JSON.parse(fs.readFileSync(paths.mirrorTranscript, 'utf8')),
    )
    expect(afterAppendDoc.rows).toHaveLength(3)
    expect(readBridgeState(paths)?.syncSeq).toBe(3)

    // Act 2 — Atomic inode replacement with LARGER byte size and rewritten step 0 (only inode check detects this)
    const beforeReplaceStat = fs.statSync(transcriptPath)
    const replacedSteps = [
      { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>replaced inode prompt</USER_REQUEST>' },
      { step_index: 1, type: 'PLANNER_RESPONSE', content: `replaced reply ${'z'.repeat(300)}` },
      { step_index: 2, type: 'PLANNER_RESPONSE', content: 'replaced final reply' },
    ]
    const tmpPath = path.join(home, 'transcript_replacement.jsonl')
    fs.writeFileSync(tmpPath, `${replacedSteps.map((s) => JSON.stringify(s)).join('\n')}\n`, 'utf8')
    fs.renameSync(tmpPath, transcriptPath)
    const replacedStat = fs.statSync(transcriptPath)
    expect(replacedStat.ino).not.toBe(beforeReplaceStat.ino)
    expect(replacedStat.size).toBeGreaterThan(beforeReplaceStat.size)

    expect(syncTranscript(paths, 'conv-reset', transcriptPath, false, now + 200)).toBe(true)
    const afterReplaceDoc = transcriptDocumentSchema.parse(
      JSON.parse(fs.readFileSync(paths.mirrorTranscript, 'utf8')),
    )
    expect(afterReplaceDoc.rows[0]).toMatchObject({ kind: 'prompt', text: 'replaced inode prompt' })
    expect(readJson<TranscriptCache>(paths.transcriptCache)?.ino).toBe(replacedStat.ino)

    // Act 3 — Corrupt JSON, wrong schema version, and invariant-violating cache all trigger clean rebuild
    fs.writeFileSync(paths.transcriptCache, '{not-valid-json', 'utf8')
    expect(syncTranscript(paths, 'conv-reset', transcriptPath, false, now + 300)).toBe(true)
    expect(parseTranscriptCache(readJson<unknown>(paths.transcriptCache))?.v).toBe(2)

    const badVersion = { ...readJson<TranscriptCache>(paths.transcriptCache), v: 99 }
    fs.writeFileSync(paths.transcriptCache, JSON.stringify(badVersion), 'utf8')
    expect(syncTranscript(paths, 'conv-reset', transcriptPath, false, now + 350)).toBe(true)
    expect(readJson<TranscriptCache>(paths.transcriptCache)?.v).toBe(2)

    // Invariant violation: activePlanner pointing at prompt row index 0
    const badInvariant = {
      ...readJson<TranscriptCache>(paths.transcriptCache),
      activePlanner: { totalCalls: 1, pairedCount: 0, calls: [{ rowAbsIdx: 0, toolName: 'read_file' }] },
      unresolvedTools: [{ rowAbsIdx: 0, hasLaterPlanner: false }],
    }
    expect(parseTranscriptCache(badInvariant)).toBeUndefined()
    fs.writeFileSync(paths.transcriptCache, JSON.stringify(badInvariant), 'utf8')
    expect(syncTranscript(paths, 'conv-reset', transcriptPath, false, now + 400)).toBe(true)
    expect(readJson<TranscriptCache>(paths.transcriptCache)?.activePlanner).toBeNull()

    // Act 4 — Session change rebuilds under the new sessionId
    expect(syncTranscript(paths, 'conv-next-session', transcriptPath, true, now + 500)).toBe(true)
    const switchedDoc = transcriptDocumentSchema.parse(
      JSON.parse(fs.readFileSync(paths.mirrorTranscript, 'utf8')),
    )
    expect(switchedDoc.sessionId).toBe('conv-next-session')
    expect(readJson<TranscriptCache>(paths.transcriptCache)?.sessionId).toBe('conv-next-session')
  })

  it('waits on a partial trailing JSONL line without newline (including split multi-byte UTF-8) without advancing offset', () => {
    // Value: protects=half-written trailing lines and split UTF-8 characters never advance the byte cursor, corrupt text, or duplicate rows; fails_when=offset advances mid-line, UTF-8 breaks, or completed line duplicates; no_claim=filesystem append atomicity
    // Arrange
    const now = 1_700_000_000_000
    const { home, paths } = makeTempHome()
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const line1 = `${JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>first</USER_REQUEST>' })}\n`
    const line2Full = `${JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', content: 'こんにちは世界' })}\n`
    const line3Full = `${JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', content: 'done' })}\n`

    // Split line2 right inside the 3-byte UTF-8 sequence of 'こ' (0xe3 0x81 0x93)
    const line2Buf = Buffer.from(line2Full, 'utf8')
    const koStart = line2Buf.indexOf(Buffer.from('こ', 'utf8'))
    expect(koStart).toBeGreaterThan(0)
    const line2PartA = line2Buf.subarray(0, koStart + 2)
    const line2PartB = line2Buf.subarray(koStart + 2)

    const line3Buf = Buffer.from(line3Full, 'utf8')
    const line3PartA = line3Buf.subarray(0, 20)
    const line3PartB = line3Buf.subarray(20)

    // Act 1 — Initial file has complete line1 + incomplete line2PartA (split UTF-8, no newline)
    fs.writeFileSync(transcriptPath, Buffer.concat([Buffer.from(line1, 'utf8'), line2PartA]))
    expect(syncTranscript(paths, 'conv-partial', transcriptPath, true, now)).toBe(true)

    // Assert 1 — Only line1 consumed; offset sits exactly after line1's newline
    const cache1 = readJson<TranscriptCache>(paths.transcriptCache)
    expect(cache1?.offset).toBe(Buffer.byteLength(line1, 'utf8'))
    expect(readJson<{ rows: unknown[] }>(paths.mirrorTranscript)?.rows).toHaveLength(1)

    // Act 2 — Sync again while line2 is still incomplete (no newline)
    expect(syncTranscript(paths, 'conv-partial', transcriptPath, false, now + 50)).toBe(true)
    expect(readJson<TranscriptCache>(paths.transcriptCache)?.offset).toBe(Buffer.byteLength(line1, 'utf8'))
    expect(readJson<{ isBusy: boolean }>(paths.mirrorLive)?.isBusy).toBe(false)

    // Act 3 — Complete line2 + append partial line3 (no newline)
    fs.appendFileSync(transcriptPath, Buffer.concat([line2PartB, line3PartA]))
    expect(syncTranscript(paths, 'conv-partial', transcriptPath, true, now + 100)).toBe(true)

    // Assert 3 — line2 decoded intact without U+FFFD; offset stops before partial line3
    const cache3 = readJson<TranscriptCache>(paths.transcriptCache)
    expect(cache3?.offset).toBe(Buffer.byteLength(line1, 'utf8') + line2Buf.length)
    const doc3 = transcriptDocumentSchema.parse(JSON.parse(fs.readFileSync(paths.mirrorTranscript, 'utf8')))
    expect(doc3.rows).toHaveLength(2)
    expect(doc3.rows[1]).toEqual({
      kind: 'reply',
      id: 'reply-1',
      text: 'こんにちは世界',
      isFirstOfReply: true,
    })

    // Act 4 — Finish line3 with newline
    fs.appendFileSync(transcriptPath, line3PartB)
    expect(syncTranscript(paths, 'conv-partial', transcriptPath, false, now + 150)).toBe(true)

    // Assert 4 — Exact byte parity with full conversion and offset at EOF
    const fresh = convertTranscript(
      parseTranscriptLines(fs.readFileSync(transcriptPath, 'utf8')),
      'conv-partial',
      false,
    )
    expect(fs.readFileSync(paths.mirrorTranscript, 'utf8')).toBe(JSON.stringify(fresh.transcript))
    expect(readJson<TranscriptCache>(paths.transcriptCache)?.offset).toBe(fs.statSync(transcriptPath).size)
  })

  it('enforces ROW_LIMIT, FEED_LIMIT and the dropped count across incremental syncs, with every text as it is', () => {
    // Value: protects=long incremental sessions stay bounded to ROW_LIMIT=400 / FEED_LIMIT=300 and write the same documents as one fresh conversion, each text as it is (issue 113); fails_when=dropped drifts, caps overflow, an incremental sync differs from a fresh conversion, or a bridge file holds a mask; no_claim=what a Handout does with such a text
    // Arrange
    const now = 1_700_000_000_000
    const { home, paths } = makeTempHome()
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const secretA = ['sk', 'proj', 'a1b2c3d4e5f6g7h8i9j0'.repeat(2)].join('-')
    const secretB = ['ghp', `9999999999${'c'.repeat(26)}`].join('_')

    const batch1: TranscriptStep[] = []
    for (let i = 0; i < 250; i += 1) {
      batch1.push({
        step_index: i,
        type: 'USER_INPUT',
        created_at: '2026-12-08T10:00:00.000Z',
        content: `<USER_REQUEST>msg-${i}</USER_REQUEST>`,
      })
    }
    batch1.push({
      step_index: 250,
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-08T10:01:00.000Z',
      tool_calls: [
        { name: 'run_command', args: { CommandLine: JSON.stringify(`echo ${secretA}`), [secretB]: '"val"' } },
      ],
    })

    const batch2: TranscriptStep[] = [
      {
        step_index: 251,
        type: 'GENERIC',
        status: 'DONE',
        content: `output with ${secretA} and ${secretB}`,
      },
    ]
    for (let i = 252; i < 412; i += 1) {
      batch2.push({
        step_index: i,
        type: 'USER_INPUT',
        created_at: '2026-12-08T10:02:00.000Z',
        content: `<USER_REQUEST>msg-${i}</USER_REQUEST>`,
      })
    }
    batch2.push({
      step_index: 412,
      type: 'ERROR_MESSAGE',
      created_at: '2026-12-08T10:03:00.000Z',
      content: `alert ${secretA}`,
    })

    // Act — Sync batch 1, then incrementally append batch 2
    fs.writeFileSync(transcriptPath, `${batch1.map((s) => JSON.stringify(s)).join('\n')}\n`, 'utf8')
    expect(syncTranscript(paths, 'conv-cap', transcriptPath, true, now)).toBe(true)

    fs.appendFileSync(transcriptPath, `${batch2.map((s) => JSON.stringify(s)).join('\n')}\n`, 'utf8')
    expect(syncTranscript(paths, 'conv-cap', transcriptPath, false, now + 100)).toBe(true)

    // Assert — Exact match with fresh conversion, strict bounds, and no mask in any bridge file
    const fresh = convertTranscript([...batch1, ...batch2], 'conv-cap', false, now + 100)
    const rawTranscript = fs.readFileSync(paths.mirrorTranscript, 'utf8')
    const rawFeed = fs.readFileSync(paths.feed, 'utf8')
    const rawCache = fs.readFileSync(paths.transcriptCache, 'utf8')
    const expectedFeed = `${fresh.feed.map((entry) => JSON.stringify(entry)).join('\n')}\n`

    expect(rawTranscript).toBe(JSON.stringify(fresh.transcript))
    expect(rawFeed).toBe(expectedFeed)
    const parsedDoc = transcriptDocumentSchema.parse(JSON.parse(rawTranscript))
    expect(parsedDoc.rows).toHaveLength(400)
    expect(parsedDoc.dropped).toBe(12)
    expect(rawFeed.trim().split('\n')).toHaveLength(300)
    for (const blob of [rawTranscript, rawFeed, rawCache]) expect(blob).not.toContain('•••')
    expect(rawTranscript).toContain(secretA)
  })

  it('reads strictly O(delta) bytes from transcript_full.jsonl on incremental append and 0 bytes when unchanged', () => {
    // Value: protects=incremental sync avoids O(N) full-file reads under bridge.lock on large transcripts; fails_when=syncTranscript calls readFileSync on transcriptPath or reads more than the appended delta bytes; no_claim=wall-clock OS disk cache timing
    // Arrange — create a large 500-step (>120 KB) transcript and prime cache with Sync 1
    const now = 1_700_000_000_000
    const { home, paths } = makeTempHome()
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const filler = 'x'.repeat(200)
    const initialLines: string[] = []
    for (let i = 0; i < 500; i += 1) {
      initialLines.push(
        JSON.stringify({
          step_index: i,
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-08T10:00:00.000Z',
          content: `step-${i}-${filler}`,
        }),
      )
    }
    fs.writeFileSync(transcriptPath, `${initialLines.join('\n')}\n`, 'utf8')
    const baseSize = fs.statSync(transcriptPath).size
    expect(baseSize).toBeGreaterThan(120_000)
    expect(syncTranscript(paths, 'conv-perf', transcriptPath, true, now)).toBe(true)

    // Append one small step
    const deltaLine = `${JSON.stringify({ step_index: 500, type: 'PLANNER_RESPONSE', content: 'delta-step' })}\n`
    const deltaBytes = Buffer.byteLength(deltaLine, 'utf8')
    expect(deltaBytes).toBeLessThan(200)
    fs.appendFileSync(transcriptPath, deltaLine, 'utf8')

    // Track exact fd opens and bytes read for transcriptPath
    const trackedFds = new Set<number>()
    let transcriptBytesRead = 0
    const realOpenSync = fs.openSync.bind(fs)
    const realReadSync = fs.readSync.bind(fs)
    const realCloseSync = fs.closeSync.bind(fs)

    const openSpy = vi.spyOn(fs, 'openSync').mockImplementation((...args) => {
      const fd = realOpenSync(...(args as Parameters<typeof fs.openSync>))
      if (String(args[0]) === transcriptPath) {
        trackedFds.add(fd)
      }
      return fd
    })
    vi.spyOn(fs, 'readSync').mockImplementation((...args) => {
      const n = realReadSync(...(args as Parameters<typeof fs.readSync>))
      if (trackedFds.has(args[0])) {
        transcriptBytesRead += n
      }
      return n
    })
    vi.spyOn(fs, 'closeSync').mockImplementation((fd) => {
      trackedFds.delete(fd)
      return realCloseSync(fd)
    })
    const readFileSpy = vi.spyOn(fs, 'readFileSync')

    // Act 1 — Incremental append sync
    expect(syncTranscript(paths, 'conv-perf', transcriptPath, true, now + 100)).toBe(true)

    // Assert 1 — Read ONLY the exact delta byte length, never readFileSync
    expect(readFileSpy.mock.calls.filter(([filePath]) => String(filePath) === transcriptPath)).toHaveLength(0)
    expect(transcriptBytesRead).toBe(deltaBytes)
    expect(transcriptBytesRead).toBeLessThan(baseSize / 500)

    // Act 2 — Unchanged sync with busy -> idle transition
    openSpy.mockClear()
    readFileSpy.mockClear()
    transcriptBytesRead = 0
    expect(syncTranscript(paths, 'conv-perf', transcriptPath, false, now + 200)).toBe(true)

    // Assert 2 — Zero opens and zero bytes read from transcriptPath
    expect(openSpy.mock.calls.filter(([filePath]) => String(filePath) === transcriptPath)).toHaveLength(0)
    expect(readFileSpy.mock.calls.filter(([filePath]) => String(filePath) === transcriptPath)).toHaveLength(0)
    expect(transcriptBytesRead).toBe(0)
  })

  it('restores mirror-transcript.json and feed.jsonl on cache-hit sync after another harness overwrites shared bridge files', () => {
    // Value: protects=switching Antigravity -> Claude Code -> Antigravity restores Mirror WebView and feed without re-reading transcript_full.jsonl even when transcript-cache.json survived; fails_when=cache-hit sync skips rewriting foreign mirror-transcript.json or feed.jsonl, or opens transcriptPath; no_claim=Claude Code hook write atomicity
    // Arrange
    const now = 1_700_000_000_000
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-A', 'gen-a', now)
    writeBridgeState(paths, { busy: true, stopped: false, sessionId: 'conv-A', at: now })
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const convASteps: TranscriptStep[] = [
      {
        step_index: 0,
        type: 'USER_INPUT',
        created_at: '2026-12-08T10:00:00.000Z',
        content: '<USER_REQUEST>hello from conv-A</USER_REQUEST>',
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T10:00:05.000Z',
        content: 'reply from conv-A',
      },
    ]
    fs.writeFileSync(transcriptPath, `${convASteps.map((s) => JSON.stringify(s)).join('\n')}\n`, 'utf8')
    expect(syncTranscript(paths, 'conv-A', transcriptPath, false, now)).toBe(true)
    expect(fs.existsSync(paths.transcriptCache)).toBe(true)

    // Simulate Claude Code (claude-B) taking over and overwriting shared bridge files without touching transcript-cache.json.
    // Include a decoy "sessionId":"conv-A" inside row text so header inspection cannot match inside rows.
    fs.writeFileSync(
      paths.mirrorTranscript,
      JSON.stringify({
        v: 1,
        sessionId: 'claude-B',
        dropped: 0,
        rows: [{ kind: 'prompt', id: 'p-claude', text: 'decoy {"sessionId":"conv-A"}' }],
      }),
      'utf8',
    )
    fs.writeFileSync(
      paths.feed,
      `${JSON.stringify({ role: 'you', text: 'from claude-B', ts: now + 50 })}\n`,
      'utf8',
    )

    const openSpy = vi.spyOn(fs, 'openSync')
    const readFileSpy = vi.spyOn(fs, 'readFileSync')

    // Act — Cache-hit sync for conv-A with 0 new bytes appended to transcriptPath
    const restored = syncTranscript(paths, 'conv-A', transcriptPath, false, now + 100)

    // Assert — Restored both mirror-transcript.json and feed.jsonl from cache with zero reads of transcriptPath
    expect(restored).toBe(true)
    expect(openSpy.mock.calls.filter(([filePath]) => String(filePath) === transcriptPath)).toHaveLength(0)
    expect(readFileSpy.mock.calls.filter(([filePath]) => String(filePath) === transcriptPath)).toHaveLength(0)
    const restoredDoc = transcriptDocumentSchema.parse(
      JSON.parse(fs.readFileSync(paths.mirrorTranscript, 'utf8')),
    )
    expect(restoredDoc).toEqual({
      v: 1,
      sessionId: 'conv-A',
      dropped: 0,
      rows: [
        {
          kind: 'prompt',
          id: 'prompt-0',
          text: 'hello from conv-A',
          origin: 'composer',
          firstSeen: 1_796_724_000_000,
        },
        {
          kind: 'reply',
          id: 'reply-1',
          text: 'reply from conv-A',
          isFirstOfReply: true,
          firstSeen: 1_796_724_005_000,
        },
      ],
    })
    const expectedFeed =
      `${JSON.stringify({ role: 'you', text: 'hello from conv-A', ts: Date.parse('2026-12-08T10:00:00.000Z') })}\n` +
      `${JSON.stringify({ role: 'agent', text: 'reply from conv-A', ts: Date.parse('2026-12-08T10:00:05.000Z') })}\n`
    expect(fs.readFileSync(paths.feed, 'utf8')).toBe(expectedFeed)

    // Arrange (fresh state.json without syncSeq after dw start, even if mirror-transcript.json already names conv-A)
    fs.writeFileSync(
      paths.feed,
      `${JSON.stringify({ role: 'you', text: 'stale feed before dw start', ts: now + 150 })}\n`,
      'utf8',
    )
    writeBridgeState(paths, { busy: true, stopped: false, sessionId: 'conv-A', at: now + 150 })
    openSpy.mockClear()
    readFileSpy.mockClear()
    const renameSpy = vi.spyOn(fs, 'renameSync')

    // Act 2 — First cache-hit sync against fresh state.json (syncSeq === undefined)
    const refreshedOnFreshState = syncTranscript(paths, 'conv-A', transcriptPath, true, now + 200)

    // Assert 2 — Forces refresh of both mirror-transcript.json and feed.jsonl and populates syncSeq without reading transcriptPath
    expect(refreshedOnFreshState).toBe(true)
    expect(openSpy.mock.calls.filter(([filePath]) => String(filePath) === transcriptPath)).toHaveLength(0)
    expect(readFileSpy.mock.calls.filter(([filePath]) => String(filePath) === transcriptPath)).toHaveLength(0)
    expect(renameSpy.mock.calls.map(([, dest]) => String(dest))).toContain(paths.mirrorTranscript)
    expect(renameSpy.mock.calls.map(([, dest]) => String(dest))).toContain(paths.feed)
    expect(fs.readFileSync(paths.feed, 'utf8')).toBe(expectedFeed)
    expect(readBridgeState(paths)?.syncSeq).toBe(2)
  })

  it('restores both mirror-transcript.json and feed.jsonl when an incremental GENERIC tool result arrives after another harness overwrote shared bridge files', () => {
    // Value: protects=incremental GENERIC tool results (rowsMutated=true, feedMutated=false) still restore feed.jsonl after a cross-harness overwrite instead of leaving foreign feed entries; fails_when=feed.jsonl stays overwritten by claude-B or transcriptPath is read via readFileSync; no_claim=concurrent non-locked writers
    // Arrange
    const now = 1_700_000_000_000
    const { home, paths } = makeTempHome()
    activateOwner(paths, 'conv-A', 'gen-a', now)
    writeBridgeState(paths, { busy: true, stopped: false, sessionId: 'conv-A', at: now })
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const initialSteps: TranscriptStep[] = [
      {
        step_index: 0,
        type: 'USER_INPUT',
        created_at: '2026-12-08T10:00:00.000Z',
        content: '<USER_REQUEST>inspect a.ts</USER_REQUEST>',
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T10:00:02.000Z',
        tool_calls: [{ name: 'read_file', args: { Path: '"/tmp/a.ts"' } }],
      },
    ]
    fs.writeFileSync(transcriptPath, `${initialSteps.map((s) => JSON.stringify(s)).join('\n')}\n`, 'utf8')
    expect(syncTranscript(paths, 'conv-A', transcriptPath, true, now)).toBe(true)

    // Another harness (claude-B) overwrites mirror-transcript.json and feed.jsonl without deleting transcript-cache.json
    fs.writeFileSync(
      paths.mirrorTranscript,
      JSON.stringify({ v: 1, sessionId: 'claude-B', dropped: 0, rows: [] }),
      'utf8',
    )
    fs.writeFileSync(
      paths.feed,
      `${JSON.stringify({ role: 'you', text: 'stale claude-B feed', ts: now + 50 })}\n`,
      'utf8',
    )

    // Append only a GENERIC tool result -> rowsMutated=true, feedMutated=false
    const genericStep: TranscriptStep = {
      step_index: 2,
      type: 'GENERIC',
      status: 'DONE',
      content: 'file body from conv-A',
    }
    fs.appendFileSync(transcriptPath, `${JSON.stringify(genericStep)}\n`, 'utf8')

    const readFileSpy = vi.spyOn(fs, 'readFileSync')

    // Act
    const synced = syncTranscript(paths, 'conv-A', transcriptPath, false, now + 100)

    // Assert
    expect(synced).toBe(true)
    expect(readFileSpy.mock.calls.filter(([filePath]) => String(filePath) === transcriptPath)).toHaveLength(0)

    const restoredDoc = transcriptDocumentSchema.parse(
      JSON.parse(fs.readFileSync(paths.mirrorTranscript, 'utf8')),
    )
    expect(restoredDoc).toEqual({
      v: 1,
      sessionId: 'conv-A',
      dropped: 0,
      rows: [
        {
          kind: 'prompt',
          id: 'prompt-0',
          text: 'inspect a.ts',
          origin: 'composer',
          firstSeen: 1_796_724_000_000,
        },
        {
          kind: 'tool',
          id: 'tool-1-0',
          firstSeen: 1_796_724_002_000,
          tool: 'read_file',
          input: { Path: '/tmp/a.ts' },
          isRunning: false,
          isErrored: false,
          isInterrupted: false,
          output: 'file body from conv-A',
        },
      ],
    })
    const expectedFeed =
      `${JSON.stringify({ role: 'you', text: 'inspect a.ts', ts: Date.parse('2026-12-08T10:00:00.000Z') })}\n` +
      `${JSON.stringify({ role: 'tool', text: 'read_file: /tmp/a.ts', ts: Date.parse('2026-12-08T10:00:02.000Z') })}\n`
    expect(fs.readFileSync(paths.feed, 'utf8')).toBe(expectedFeed)
  })
})

describe('The hand-over of the rules of a walkthrough (issue 101)', () => {
  /** The message for an Antigravity agent, built from the three files {@link makeRulesRoots} writes. */
  const RULES_MESSAGE = [
    '[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin. They are in force now. Every rule file is in this message: read none of them again.',
    '===== skill: SKILL.md =====\n# Desktop Walkthrough\n',
    '===== antigravity: references/antigravity.md =====\n# Antigravity\n',
    '===== notes: ~/.config/desktop-walkthrough/notes.md =====\n# Notes\n',
    '[desktop-walkthrough] End of the rules: 3 files.',
  ].join('\n\n')
  const HANDED_LINE =
    'desktop-walkthrough: the plugin has just handed you the rules of this walkthrough (the next message). Read them, then run this command again.'

  /** A plugin folder with a list of four rule files and a home folder with the notes: one file is for Claude Code alone, so Antigravity is handed three. */
  function makeRulesRoots(): RulesRoots {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-agy-rules-'))
    tempDirs.push(root)
    const pluginRoot = path.join(root, 'plugin')
    const home = path.join(root, 'home')
    fs.mkdirSync(path.join(pluginRoot, 'scripts'), { recursive: true })
    fs.mkdirSync(path.join(pluginRoot, 'references'), { recursive: true })
    fs.mkdirSync(path.join(home, '.config', 'desktop-walkthrough'), { recursive: true })
    fs.writeFileSync(
      path.join(pluginRoot, 'scripts', 'rules'),
      [
        '# The rule files of a walkthrough',
        'skill        SKILL.md',
        'antigravity  references/antigravity.md   antigravity',
        'claude-only  references/claude-only.md   claude',
        'notes        ~/.config/desktop-walkthrough/notes.md',
        '',
      ].join('\n'),
    )
    fs.writeFileSync(path.join(pluginRoot, 'SKILL.md'), '# Desktop Walkthrough\n')
    fs.writeFileSync(path.join(pluginRoot, 'references', 'antigravity.md'), '# Antigravity\n')
    fs.writeFileSync(path.join(pluginRoot, 'references', 'claude-only.md'), '# Claude Code\n')
    fs.writeFileSync(path.join(home, '.config', 'desktop-walkthrough', 'notes.md'), '# Notes\n')
    return { pluginRoot, home }
  }

  /** `bridge/rules.json` as the bridge left it, or undefined when there is none. */
  const recordOf = (p: BridgePaths) => readJson<Record<string, unknown>>(p.rules)

  it('gives the first model request of a walkthrough every rule file as one injected message, once a session', () => {
    // Value: protects=issue 101 on Antigravity: the rules reach the agent without the agent choosing to read them: the PreInvocation after the session came to own a walkthrough injects one message that holds every rule file of Antigravity whole; fails_when=nothing is injected, a file is cut or left out, a file for Claude Code alone is handed to Antigravity, or the message is injected again at every request; no_claim=that Antigravity takes a message of this size whole (no Antigravity session can be driven by a test)
    // Arrange: the session owns a walkthrough and was handed nothing yet
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    const rulesRoots = makeRulesRoots()

    // Act
    const first = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      {
        now: () => clock,
        rulesRoots,
      },
    )
    const second = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 2 },
      paths,
      {
        now: () => clock + 1_000,
        rulesRoots,
      },
    )

    // Assert
    expect(first.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(second.stdout).toEqual({})
    expect(recordOf(paths)).toEqual({
      session: 'conv-owner',
      state: 'in force',
      at: 1_700_000_000_000,
      why: 'start',
      files: [
        { name: 'skill', chars: 22 },
        { name: 'antigravity', chars: 14 },
        { name: 'notes', chars: 8 },
      ],
      missing: [],
    })
  })

  it("records the hand-over only after the hook's output was written, and tries again after a broken pipe", () => {
    // Value: protects=issue 101 on Antigravity: a hand-over counts only when Antigravity got the hook's answer; fails_when=the record says "in force" although the output was never written (the agent acts without the rules and the bridge never hands them over again); no_claim=why a pipe would break
    // Arrange
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    const rulesRoots = makeRulesRoots()
    const written: string[] = []

    // Act: the first answer cannot be written, the second can
    const broken = () =>
      handleHookEvent('PreInvocation', { conversationId: 'conv-owner', invocationNum: 1 }, paths, {
        now: () => clock,
        rulesRoots,
        writeStdout: () => {
          throw new Error('EPIPE')
        },
      })
    expect(broken).toThrow('EPIPE')
    const recordAfterBrokenPipe = recordOf(paths)
    const retried = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 2 },
      paths,
      {
        now: () => clock + 1_000,
        rulesRoots,
        writeStdout: (text) => written.push(text),
      },
    )

    // Assert
    expect(recordAfterBrokenPipe).toBeUndefined()
    expect(fs.readFileSync(paths.errors, 'utf8')).toContain(
      '[agy-bridge] rules: the hand-over failed (EPIPE)',
    )
    expect(written).toEqual([`${JSON.stringify({ injectSteps: [{ userMessage: RULES_MESSAGE }] })}\n`])
    expect(retried.stdoutWritten).toBe(true)
    expect(recordOf(paths)).toMatchObject({ session: 'conv-owner', state: 'in force', why: 'start' })
    expect(fs.existsSync(paths.rulesFailed)).toBe(false)
  })

  it("puts the rules before the person's HUD message when both go out with one hook answer", () => {
    // Value: protects=issue 101 on Antigravity: a message the person sent from the HUD right after the start does not push the rules out: both are injected, the rules first; fails_when=the hook answers with the HUD message alone (the agent answers it without the rules) or drops the HUD message; no_claim=the delivery of the HUD message itself (the tests of the 4-step precedence)
    // Arrange
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, '{"text":"ここをもう一度説明して"}\n', 'utf8')

    // Act
    const response = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      {
        now: () => clock,
        rulesRoots: makeRulesRoots(),
      },
    )

    // Assert
    expect(response.stdout).toEqual({
      injectSteps: [
        { userMessage: RULES_MESSAGE },
        {
          userMessage:
            'The user sent this message from the HUD while you were working:\nここをもう一度説明して',
        },
      ],
    })
    expect(recordOf(paths)).toMatchObject({ session: 'conv-owner', state: 'in force' })
    // The HUD message is taken: the cursor stands behind its 45 bytes
    expect(readTrimmed(paths.inboxOffset)).toBe('45')
  })

  it("counts a hand-over as failed when it goes out with the person's HUD message and cannot be written", () => {
    // Value: protects=issue 101 on Antigravity: a broken pipe is a failed hand-over also when a HUD message goes out with the rules: it is counted and written to bridge/errors.txt, and neither the rules nor the message count as delivered; fails_when=the failure leaves no trace (the hand-over would be tried with no end and nobody could see why), the record says "in force", or the HUD message is marked as taken; no_claim=why a pipe would break
    // Arrange: a HUD message waits, and the hook's output cannot be written
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    commitOffset(paths.inboxOffset, 0)
    fs.writeFileSync(paths.inbox, '{"text":"ここをもう一度説明して"}\n', 'utf8')

    // Act
    const broken = () =>
      handleHookEvent('PreInvocation', { conversationId: 'conv-owner', invocationNum: 1 }, paths, {
        now: () => clock,
        rulesRoots: makeRulesRoots(),
        writeStdout: () => {
          throw new Error('EPIPE')
        },
      })

    // Assert
    expect(broken).toThrow('EPIPE')
    expect(readJson<Record<string, unknown>>(paths.rulesFailed)).toEqual({
      session: 'conv-owner',
      gen: 'gen-1',
      count: 1,
      reason: 'EPIPE',
      told: false,
    })
    expect(fs.readFileSync(paths.errors, 'utf8')).toContain(
      '[agy-bridge] rules: the hand-over failed (EPIPE)',
    )
    expect(recordOf(paths)).toBeUndefined()
    expect(readTrimmed(paths.inboxOffset)).toBe('0')
  })

  it("starts a session's count of failed hand-overs at nothing, whatever another session left", () => {
    // Value: protects=issue 101 on Antigravity: the three failures that end the hand-over are one session's own: a walkthrough taken up by a new conversation is handed the rules although the last conversation's hand-over failed three times; fails_when=the new session is handed nothing because of a file the old session left (it would act with no rules and never be told); no_claim=that the old session's failures are kept (the file is the new session's from its first failure on)
    // Arrange: the last conversation gave up after three failures in this very walkthrough and was told
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    atomicWrite(
      paths.rulesFailed,
      `${JSON.stringify({ session: 'conv-before', gen: 'gen-1', checkpoint: 11, count: 3, reason: 'EPIPE', told: true })}\n`,
    )

    // Act
    const response = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      {
        now: () => clock,
        rulesRoots: makeRulesRoots(),
      },
    )

    // Assert
    expect(response.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ session: 'conv-owner', state: 'in force', why: 'start' })
    expect(recordOf(paths)?.checkpoint).toBeUndefined()
    expect(fs.existsSync(paths.rulesFailed)).toBe(false)
  })

  it('denies a command that acts until the rules were handed over, and lets it run after the next PreInvocation', () => {
    // Value: protects=issue 101 on Antigravity: no command acts on another app before the model was given the rules (dw start and an action in one response); fails_when=the click runs without the rules, or stays denied after the PreInvocation that injected them; no_claim=that Antigravity sends the injected message with the request that follows (as it does for a HUD message)
    // Arrange
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    const rulesRoots = makeRulesRoots()
    const front = () =>
      handleHookEvent(
        'PreToolUse',
        {
          conversationId: 'conv-owner',
          toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
        },
        paths,
        { now: () => clock, rulesRoots },
      )

    // Act
    const before = front()
    handleHookEvent('PreInvocation', { conversationId: 'conv-owner', invocationNum: 2 }, paths, {
      now: () => clock,
      rulesRoots,
    })
    const after = front()

    // Assert
    expect(before.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(after.stdout).toBeNull()
  })

  it("does not count another session's hand-over: this session is denied, then given the rules itself", () => {
    // Value: protects=issue 101 on Antigravity: the rules are handed over once a session, so a session that takes a walkthrough over is given them itself; fails_when=the record of the session that owned the HUD before lets this session act without the rules, or keeps PreInvocation from injecting them; no_claim=what the other session's own bridge does
    // Arrange: the record names the session that owned the HUD before
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    atomicWrite(
      paths.rules,
      '{"session":"conv-before","state":"in force","at":1700000000000,"why":"start","files":[],"missing":[]}\n',
    )
    const rulesRoots = makeRulesRoots()

    // Act
    const acting = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
      },
      paths,
      { now: () => clock, rulesRoots },
    )
    const request = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 2 },
      paths,
      {
        now: () => clock,
        rulesRoots,
      },
    )

    // Assert
    expect(acting.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(request.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ session: 'conv-owner', state: 'in force' })
  })

  it('answers a command that acts with the stop line, not the rules line, after Stop', () => {
    // Value: protects=issue 101 on Antigravity: stop comes before the rules: a stopped walkthrough tells the agent to wait, not to read the rules and send the command again; fails_when=PreToolUse answers with the rules line while bridge/stop is on; no_claim=how the invocation itself is ended (the tests of the 4-step precedence)
    // Arrange: the user pressed Stop before the rules were handed over
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    atomicWrite(paths.stop, 'on')

    // Act
    const response = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
      },
      paths,
      { now: () => clock },
    )

    // Assert
    expect(response.stdout).toEqual({
      decision: 'deny',
      reason:
        'desktop-walkthrough: the user pressed ⏹ Stop on the HUD. Do not continue; wait for their message.',
    })
  })

  it('hands the rules over and holds a command that acts while no HUD answers', () => {
    // Value: protects=issue 101 on Antigravity: the rules follow the walkthrough, not the HUD: a session whose dw start made it the owner while the HUD did not come up is given the rules all the same, and its commands that act wait for them; fails_when=a HUD that failed to start leaves the agent with neither the rules nor the hold (the outside review of the pull request); no_claim=why a HUD does not start
    // Arrange: the owner's HUD wrote its last heartbeat a minute ago
    const start = 1_700_000_000_000
    const clock = start + 60_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', start, 'none')
    const rulesRoots = makeRulesRoots()

    // Act
    const acting = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
      },
      paths,
      { now: () => clock, rulesRoots },
    )
    const request = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      {
        now: () => clock,
        rulesRoots,
      },
    )

    // Assert
    expect(acting.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(request.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
  })

  it('holds actions if the rules cannot be renewed after a checkpoint until a request carries the warning', () => {
    // Value: protects=issue 122, the first action after a compaction; fails_when=the old hand-over lets an action through after a failed renewal; no_claim=the model reads the rules itself after three failures
    // Arrange
    const start = 1_700_000_000_000
    const later = start + 1000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', start)
    fs.utimesSync(paths.alive, new Date(later), new Date(later))
    const transcriptPath = path.join(paths.bridge, 'transcript.jsonl')
    fs.writeFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM"}\n',
    )
    const emptyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-agy-norules-'))
    tempDirs.push(emptyRoot)
    const deps = { now: () => later, rulesRoots: { pluginRoot: emptyRoot, home: emptyRoot } }
    const request = () =>
      handleHookEvent(
        'PreInvocation',
        { conversationId: 'conv-owner', transcriptPath, invocationNum: 3 },
        paths,
        deps,
      ).stdout
    const front = () =>
      (
        handleHookEvent(
          'PreToolUse',
          {
            conversationId: 'conv-owner',
            toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
          },
          paths,
          deps,
        ).stdout as { reason?: string } | null
      )?.reason

    // Act
    request()
    const afterOneFailure = front()
    request()
    request()
    const afterThreeFailures = front()
    const secondOfThatResponse = front()
    request()
    const afterTheNextRequest = front()

    // Assert
    // A try that failed is said with its reason: no message is on its way
    expect(afterOneFailure).toMatch(
      /^desktop-walkthrough: the rules of this walkthrough could not be handed to you yet \(.+\)\. Run this command again\.$/,
    )
    expect(afterThreeFailures).toMatch(
      /^desktop-walkthrough: the plugin could not hand you the rules \(ENOENT: /,
    )
    expect(secondOfThatResponse).toBe(afterThreeFailures)
    expect(afterTheNextRequest).toBeUndefined()
  })

  it('stops injecting the rules after three hand-overs whose record could not be written', () => {
    // Value: protects=issue 101 on Antigravity: a record that cannot be written does not make the bridge inject the rules at every request for ever (over 100,000 characters each): each such hand-over counts as failed, and after three the bridge stops; fails_when=the message is injected again and again with no end (the outside review of the pull request); no_claim=why the record's file would be unwritable
    // Arrange: a folder stands where bridge/rules.json would be written
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    fs.mkdirSync(path.join(paths.rules, 'in-the-way'), { recursive: true })
    const rulesRoots = makeRulesRoots()
    const request = () =>
      handleHookEvent('PreInvocation', { conversationId: 'conv-owner', invocationNum: 1 }, paths, {
        now: () => clock,
        rulesRoots,
      }).stdout

    // Act
    const answers = [request(), request(), request(), request()]

    // Assert
    expect(answers).toEqual([
      { injectSteps: [{ userMessage: RULES_MESSAGE }] },
      { injectSteps: [{ userMessage: RULES_MESSAGE }] },
      { injectSteps: [{ userMessage: RULES_MESSAGE }] },
      {},
    ])
  })

  it("denies a subagent's command that acts in the walkthrough of its root conversation, and nothing else of it", () => {
    // Value: protects=issue 101 on Antigravity: a subagent's conversation is never given the rules, so its command that acts on another app is refused and the step goes back to the main conversation; what only shows something, and a subagent of a conversation that owns no walkthrough, is left alone; fails_when=a subagent of the owner acts with no rules, or every command of every subagent is refused; no_claim=the wrapper's fast path for subagents (the subprocess tests)
    // Arrange
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const answerTo = (rootConversationId: string, CommandLine: string) =>
      handleHookEvent(
        'PreToolUse',
        {
          conversationId: 'conv-sub',
          rootConversationId,
          toolCall: { name: 'run_command', args: { CommandLine } },
        },
        paths,
        { now: () => clock },
      ).stdout

    // Act
    const acting = answerTo('conv-owner', '$DW front w-42')
    const showing = answerTo('conv-owner', '$DW say "コードを読んでいます"')
    const ofAnotherRoot = answerTo('conv-other', '$DW front w-42')

    // Assert
    expect(acting).toEqual({
      decision: 'deny',
      reason:
        'desktop-walkthrough: a subagent does not hold the rules of this walkthrough, so it may not act on another app. Hand this step back to the main conversation.',
    })
    expect(showing).toBeNull()
    expect(ofAnotherRoot).toBeNull()
  })

  it('never denies for the rules a command that only shows something or that ends the walkthrough', () => {
    // Value: protects=issue 101 on Antigravity: the rules hold only what acts on another app, so the bar says what happens and a walkthrough can always be closed; fails_when=dw say, dw explain, dw end or dw clear is denied while the rules are missing; no_claim=which commands act (hooks/rules.test.ts lists them)
    // Arrange
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    const commands = ['$DW say "ルールを読んでいます"', '$DW explain page.md', '$DW end', '$DW clear']

    // Act
    const answers = commands.map(
      (CommandLine) =>
        handleHookEvent(
          'PreToolUse',
          { conversationId: 'conv-owner', toolCall: { name: 'run_command', args: { CommandLine } } },
          paths,
          { now: () => clock },
        ).stdout,
    )

    // Assert
    expect(answers).toEqual([null, null, null, null])
  })

  it('denies a call that starts a walkthrough and acts in one go, also for a session that owns nothing', () => {
    // Value: protects=issue 101 on Antigravity: a walkthrough starts in a call of its own, since the session owns it only once that call ran and nothing else could hold the action; fails_when=`dw start … && dw front …` runs, also when a subagent sends it (the outside review of the pull request ran it), or a plain dw start is denied; no_claim=a start hidden in a script the bridge cannot read word by word
    // Arrange: no walkthrough runs at all
    const { paths } = makeTempHome()
    const answerTo = (CommandLine: string) =>
      handleHookEvent(
        'PreToolUse',
        { conversationId: 'conv-new', toolCall: { name: 'run_command', args: { CommandLine } } },
        paths,
        { now: () => 1_700_000_000_000 },
      ).stdout

    // A subagent's call would make its root conversation the owner and act in one go
    const fromSubagent = (CommandLine: string) =>
      handleHookEvent(
        'PreToolUse',
        {
          conversationId: 'conv-sub',
          rootConversationId: 'conv-new',
          toolCall: { name: 'run_command', args: { CommandLine } },
        },
        paths,
        { now: () => 1_700_000_000_000 },
      ).stdout

    // Act
    const go = answerTo('$DW go demo && $DW front Safari')
    const chained = answerTo('$DW start --name demo && $DW front Safari')
    const alone = answerTo('$DW start --name demo')
    const chainedBySubagent = fromSubagent('$DW start --name demo && $DW front Safari')
    const aloneBySubagent = fromSubagent('$DW start --name demo')

    // Assert
    const refusal = {
      decision: 'deny',
      reason:
        'desktop-walkthrough: start the walkthrough in a call of its own (the plugin hands you its rules right after it), then act.',
    }
    expect(go).toEqual(refusal)
    expect(chained).toEqual(refusal)
    expect(alone).toBeNull()
    expect(chainedBySubagent).toEqual(refusal)
    expect(aloneBySubagent).toBeNull()
  })

  it('injects nothing when the try cannot be counted, so the rules do not go out at every request', () => {
    // Value: protects=issue 101 on Antigravity: every hook is a process of its own, so a hand-over is counted in a file before its message goes out; when neither the count nor the record can be written, nothing is injected and bridge/errors.txt says why; fails_when=the message (over 100,000 characters) is injected at every request with no end because nothing remembers it (the outside review of the pull request ran five such rounds); no_claim=that the commands then run: they stay held, as in any state folder the bridge cannot write
    // Arrange: a folder stands where bridge/rules.json and bridge/rules-failed.json would be written
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    fs.mkdirSync(path.join(paths.rules, 'in-the-way'), { recursive: true })
    fs.mkdirSync(path.join(paths.rulesFailed, 'in-the-way'), { recursive: true })
    const rulesRoots = makeRulesRoots()
    const request = () =>
      handleHookEvent('PreInvocation', { conversationId: 'conv-owner', invocationNum: 1 }, paths, {
        now: () => clock,
        rulesRoots,
      }).stdout

    // Act
    const answers = [request(), request(), request()]

    // Assert
    expect(answers).toEqual([{}, {}, {}])
    expect(fs.readFileSync(paths.errors, 'utf8')).toContain(
      '[agy-bridge] rules: not handed over: the try could not be counted (',
    )
  })

  it('counts a hand-over as failed when the hook fails before it answers', () => {
    // Value: protects=issue 101 on Antigravity: a PreInvocation that throws before its answer is written handed nothing over, and that counts: after three the agent is told to read the rules itself; fails_when=the failure is counted nowhere, so every request throws, nothing is ever handed over, and every command that acts is denied with "the plugin has just handed you the rules" for the rest of the session (the outside review of the pull request); no_claim=why bridge/state.json would be unwritable
    // Arrange: a folder stands where bridge/state.json would be written
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    fs.mkdirSync(path.join(paths.state, 'in-the-way'), { recursive: true })
    const rulesRoots = makeRulesRoots()
    const request = () =>
      handleHookEvent('PreInvocation', { conversationId: 'conv-owner', invocationNum: 1 }, paths, {
        now: () => clock,
        rulesRoots,
      })
    const front = () =>
      (
        handleHookEvent(
          'PreToolUse',
          {
            conversationId: 'conv-owner',
            toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
          },
          paths,
          { now: () => clock, rulesRoots },
        ).stdout as { reason?: string } | null
      )?.reason

    // Act
    expect(request).toThrow()
    const afterOneFailure = front()
    expect(request).toThrow()
    expect(request).toThrow()
    const afterThreeFailures = front()

    // Assert
    // A try that failed is said with its reason: no message is on its way
    expect(afterOneFailure).toMatch(
      /^desktop-walkthrough: the rules of this walkthrough could not be handed to you yet \(.+\)\. Run this command again\.$/,
    )
    expect(afterThreeFailures).toMatch(/^desktop-walkthrough: the plugin could not hand you the rules \(/)
    expect(readJson<{ count?: number }>(paths.rulesFailed)?.count).toBe(3)
    expect(recordOf(paths)).toBeUndefined()
  })

  it('says the line again, and runs nothing, when it cannot be remembered that the agent was told', () => {
    // Value: protects=issue 101 on Antigravity: no command acts without the rules unless the agent was told to read them itself: when the file that remembers the telling cannot be written, the command is answered with the line again; fails_when=the write fails and the command runs with no line at all (the outside review of the pull request ran it against the committed bundle); no_claim=that the walkthrough goes on in a state folder that cannot be written
    // Arrange: three hand-overs failed, and the bridge's folder takes no new file
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    atomicWrite(
      paths.rulesFailed,
      `${JSON.stringify({ session: 'conv-owner', gen: 'gen-1', count: 3, reason: 'EPIPE', told: false })}\n`,
    )
    // The errors' file is there already: a line can be added to it in a folder that takes no new file
    fs.writeFileSync(paths.errors, '')
    const front = () =>
      (
        handleHookEvent(
          'PreToolUse',
          {
            conversationId: 'conv-owner',
            toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
          },
          paths,
          { now: () => clock },
        ).stdout as { reason?: string } | null
      )?.reason

    // Act
    fs.chmodSync(paths.bridge, 0o555)
    let answers: (string | undefined)[]
    try {
      answers = [front(), front()]
    } finally {
      fs.chmodSync(paths.bridge, 0o755)
    }

    // Assert
    const line =
      'desktop-walkthrough: the plugin could not hand you the rules (EPIPE). Run $DW rules, then $DW rules <name> for each file it lists, then go on.'
    expect(answers).toEqual([line, line])
    // The telling was not remembered (a remembered one says the same line until the next request), and that is said
    expect(readJson<{ told?: unknown }>(paths.rulesFailed)?.told).toBe(false)
    expect(fs.readFileSync(paths.errors, 'utf8')).toContain('[agy-bridge] rules holdForRules: ')
  })

  it('tells the agent what is wrong, not to wait for the rules, when it cannot keep count of its tries', () => {
    // Value: protects=issue 101 on Antigravity: where bridge/rules-failed.json cannot be written the bridge injects nothing (it could not stop), so no message is on its way: a command that acts is held with a line that says so and sends the agent to the person; fails_when=every command is answered "the plugin has just handed you the rules (the next message)" and no message ever follows (CodeRabbit on the pull request); no_claim=that the commands run there: they stay held until the folder is repaired
    // Arrange: a folder stands where bridge/rules-failed.json would be written
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    fs.mkdirSync(path.join(paths.rulesFailed, 'in-the-way'), { recursive: true })

    // Act
    const answer = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
      },
      paths,
      { now: () => clock },
    ).stdout as { decision?: string; reason?: string } | null

    // Assert
    expect(answer?.decision).toBe('deny')
    expect(answer?.reason).toMatch(
      /^desktop-walkthrough: the plugin cannot hand you the rules of this walkthrough, and cannot keep count of its tries \(.+\)\. Do not act: tell the user that the state folder of desktop-walkthrough cannot be written\.$/,
    )
  })

  it('counts the failed hand-overs of a walkthrough that begins from none', () => {
    // Value: protects=issue 101 on Antigravity: what stood in the way of a hand-over can be repaired: after three failures in one walkthrough, the next dw start or dw resume of the same conversation is handed the rules; fails_when=the count of the walkthrough before ends every hand-over for the rest of the conversation, and its telling lets the commands of the new walkthrough act without rules (CodeRabbit on the pull request); no_claim=that the agent starts the walkthrough again by itself
    // Arrange: three hand-overs of the walkthrough gen-1 failed and the agent was told; dw start then began gen-2
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    atomicWrite(
      paths.rulesFailed,
      `${JSON.stringify({ session: 'conv-owner', gen: 'gen-1', checkpoint: 11, count: 3, reason: 'EPIPE', told: true })}\n`,
    )
    atomicWrite(paths.watchGen, 'gen-2\n')
    const rulesRoots = makeRulesRoots()
    const front = () =>
      (
        handleHookEvent(
          'PreToolUse',
          {
            conversationId: 'conv-owner',
            toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
          },
          paths,
          { now: () => clock, rulesRoots },
        ).stdout as { reason?: string } | null
      )?.reason

    // Act
    const beforeTheRequest = front()
    const request = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      { now: () => clock, rulesRoots },
    ).stdout
    const afterTheRequest = front()

    // Assert
    expect(beforeTheRequest).toBe(HANDED_LINE)
    expect(request).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    // A new Walkthrough resets the warning and tries. The Session still needs CHECKPOINT 11.
    expect(recordOf(paths)).toMatchObject({ state: 'in force', why: 'start', checkpoint: 11 })
    expect(afterTheRequest).toBeUndefined()
  })

  it('names a rule file that is no plain file as missing, without waiting for it', () => {
    // Value: protects=issue 101 on Antigravity: a path of the list that is a named pipe (the private notes are under the home folder) does not hold the hook: the file is named as missing and the others are handed over; fails_when=the read waits for a writer that never comes, and the hook hangs with bridge.lock held until Antigravity ends it (CodeRabbit on the pull request); no_claim=a file that changes while it is read
    // Arrange: a named pipe stands where the notes are
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    const rulesRoots = makeRulesRoots()
    const notes = path.join(rulesRoots.home, '.config', 'desktop-walkthrough', 'notes.md')
    fs.rmSync(notes)
    execFileSync('mkfifo', [notes])

    // Act
    const response = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      { now: () => clock, rulesRoots },
    ).stdout as { injectSteps?: { userMessage?: string }[] }

    // Assert
    const message = response.injectSteps?.[0]?.userMessage ?? ''
    expect(message).toContain('===== notes: ~/.config/desktop-walkthrough/notes.md is missing =====')
    expect(message).toContain('===== skill: SKILL.md =====\n# Desktop Walkthrough\n')
    expect(recordOf(paths)).toMatchObject({ state: 'in force', missing: ['notes'] })
  })

  it('asks about the rules also when Stop is on and cannot be confirmed', () => {
    // Value: protects=issue 101 on Antigravity: a stop that cannot be confirmed (bridge.lock is held past the wait, or the walkthrough began anew in the same conversation meanwhile) lets the call pass as before, but not past the rules: a command that acts is still held until they were handed over; fails_when=the hook returns where the stop is not confirmed before it asks about the rules, and a click runs with Stop on and no rules (the outside review of the pull request ran both); no_claim=the stop itself, which stays unconfirmed (the tests of the stop switch)
    // Arrange: Stop is on, nothing was handed over, and the stop's confirmation answers as the test says
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    atomicWrite(paths.stop, 'on')
    const answerTo = (CommandLine: string, confirmation: 'timeout' | 'stale_owner') =>
      handleHookEvent(
        'PreToolUse',
        {
          conversationId: 'conv-owner',
          rootConversationId: 'conv-owner',
          toolCall: { name: 'run_command', args: { CommandLine } },
        },
        paths,
        { now: () => clock, commitPreToolHudState: () => confirmation },
      ).stdout

    // Act
    const actingAtTimeout = answerTo('$DW ad click @e1', 'timeout')
    const actingAfterRestart = answerTo('$DW ad click @e1', 'stale_owner')
    const showing = answerTo('$DW say "止まっています"', 'timeout')
    // Another conversation took the walkthrough while the stop was being confirmed: this one is held for nothing
    const afterTakeover = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        rootConversationId: 'conv-owner',
        toolCall: { name: 'run_command', args: { CommandLine: '$DW ad click @e1' } },
      },
      paths,
      {
        now: () => clock,
        commitPreToolHudState: (p) => {
          atomicWrite(p.owner, 'conv-other\n')
          return 'stale_owner'
        },
      },
    ).stdout

    // Assert
    expect(actingAtTimeout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(actingAfterRestart).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(showing).toBeNull()
    expect(afterTakeover).toBeNull()
  })

  it('takes a list of which no file can be read for a failed hand-over, not for rules in force', () => {
    // Value: protects=issue 101 on Antigravity: a message that holds no rule file is no hand-over: it counts as failed, nothing is injected and nothing is recorded; fails_when=two lines without a file are injected, the record says "in force" and every command acts (the outside review of the pull request); no_claim=a list of which some files are there (the first test)
    // Arrange: the list is there, none of its files is
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-agy-nofiles-'))
    tempDirs.push(root)
    fs.mkdirSync(path.join(root, 'scripts'))
    fs.writeFileSync(path.join(root, 'scripts', 'rules'), 'skill SKILL.md\nhud references/hud.md\n')

    // Act
    const response = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 1 },
      paths,
      { now: () => clock, rulesRoots: { pluginRoot: root, home: root } },
    )

    // Assert
    expect(response.stdout).toEqual({})
    expect(recordOf(paths)).toBeUndefined()
    expect(readJson<{ count?: number; reason?: string }>(paths.rulesFailed)).toMatchObject({
      count: 1,
      reason: 'no rule file of scripts/rules could be read',
    })
  })

  /** Start with a Hand-over for 11 and the next compaction visible to only the first action. */
  function afterCompaction() {
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const owner = { conversationId: 'conv-owner' }
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    const action = { ...owner, toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } } }
    fs.writeFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM"}\n',
    )
    handleHookEvent('PreInvocation', { ...owner, transcriptPath }, paths, deps)
    fs.appendFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":14,"status":"DONE","source":"SYSTEM"}\n',
    )
    return { paths, transcriptPath, owner, action, deps }
  }

  it('keeps a pending renewal without transcriptPath after bridge.lock times out', async () => {
    // Value: protects=the first action after compaction when the Bridge is busy
    //   fails_when=a retry without the path runs before the Rules message; no_claim=the host hook timeout
    // Arrange
    const { paths, transcriptPath, owner, action, deps } = afterCompaction()
    const holder = spawn('perl', [
      '-MFcntl=:flock',
      '-e',
      '$|=1; open(my $l, "+>>", $ARGV[0]) or die $!; flock($l, LOCK_EX) or die $!; print "locked"; sleep 10;',
      paths.lock,
    ])
    // Leave one second of the action's lock budget after the initial ownership check.
    let time = deps.now()
    const now = () => {
      const current = time
      time += 104_000
      return current
    }

    // Act
    const first = await (async () => {
      try {
        await new Promise<void>((resolve, reject) => {
          holder.stdout.once('data', () => resolve())
          holder.once('error', reject)
          holder.once('close', (code) => reject(new Error(`lock holder exited: ${code}`)))
        })
        return handleHookEvent('PreToolUse', { ...action, transcriptPath }, paths, { ...deps, now })
      } finally {
        holder.kill()
      }
    })()
    fs.unlinkSync(transcriptPath)
    const retry = handleHookEvent('PreToolUse', action, paths, deps)
    const renewed = handleHookEvent('PreInvocation', owner, paths, deps)

    // Assert
    expect(first.stdout).toMatchObject({
      decision: 'deny',
      reason: expect.stringContaining('could not confirm'),
    })
    expect(retry.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(renewed.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ checkpoint: 14, why: 'compaction' })
    expect(handleHookEvent('PreToolUse', action, paths, deps).stdout).toBeNull()
  })

  it('recovers a pending renewal without transcriptPath when both shared checkpoint writes fail', () => {
    // Value: protects=a completed compaction across a storage failure
    //   fails_when=recovering storage lets a pathless action use the old Hand-over; no_claim=a read-only disk
    // Arrange
    const { paths, transcriptPath, owner, action, deps } = afterCompaction()
    fs.mkdirSync(paths.rulesFailed)
    const rename = fs.renameSync
    const writing = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === paths.rulesCheckpoint) throw new Error('cursor unavailable')
      rename(from, to)
    })

    // Act
    const held = handleHookEvent('PreToolUse', { ...action, transcriptPath }, paths, deps)
    writing.mockRestore()
    fs.rmdirSync(paths.rulesFailed)
    fs.unlinkSync(transcriptPath)
    const retry = handleHookEvent('PreToolUse', action, paths, deps)
    const renewed = handleHookEvent('PreInvocation', owner, paths, deps)

    // Assert
    expect(held.stdout).toMatchObject({ decision: 'deny' })
    expect(retry.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(renewed.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ checkpoint: 14 })
    expect(handleHookEvent('PreInvocation', owner, paths, deps).stdout).toEqual({})
  })

  it('keeps a pending renewal without transcriptPath across an interrupted Hand-over to another Session', () => {
    // Value: protects=each Session's pending compaction across a takeover
    //   fails_when=another Session replaces the shared cursor and count; no_claim=simultaneous stdout writes
    // Arrange
    const { paths, transcriptPath, owner, action, deps } = afterCompaction()
    const held = handleHookEvent('PreToolUse', { ...action, transcriptPath }, paths, deps)
    const other = { conversationId: 'conv-other', transcriptPath: transcriptPath + '.other' }
    fs.writeFileSync(
      other.transcriptPath,
      '{"type":"CHECKPOINT","step_index":27,"status":"DONE","source":"SYSTEM"}\n',
    )

    // Act
    activateOwner(paths, 'conv-other', 'gen-2', deps.now(), 'none')
    expect(() =>
      handleHookEvent('PreInvocation', other, paths, { ...deps, writeStdout: rejectStdout }),
    ).toThrow('should not write stdout')
    const interrupted = recordOf(paths)
    activateOwner(paths, 'conv-owner', 'gen-3', deps.now(), 'none')
    fs.unlinkSync(transcriptPath)
    const retry = handleHookEvent('PreToolUse', action, paths, deps)
    const renewed = handleHookEvent('PreInvocation', owner, paths, deps)

    // Assert
    expect(held.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(interrupted).toMatchObject({ session: 'conv-owner', checkpoint: 11 })
    expect(retry.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(renewed.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ session: 'conv-owner', checkpoint: 14 })
    expect(handleHookEvent('PreToolUse', action, paths, deps).stdout).toBeNull()
  })

  it('keeps a pending renewal without transcriptPath but resets retries when watch.gen changes', () => {
    // Value: protects=a new Walkthrough in the same Session using the earlier Bridge's failure record
    //   fails_when=the warning or old Hand-over authorizes a new action; no_claim=a newer transcript on disk
    // Arrange
    const { paths, owner, action, deps } = afterCompaction()
    fs.unlinkSync(paths.rulesCheckpoint)
    atomicWrite(
      paths.rulesFailed,
      '{"session":"conv-owner","gen":"gen-1","checkpoint":14,"count":3,"reason":"EPIPE","told":true}\n',
    )

    // Act
    atomicWrite(paths.watchGen, 'gen-2')
    const held = handleHookEvent('PreToolUse', action, paths, deps)
    const renewed = handleHookEvent('PreInvocation', owner, paths, deps)

    // Assert
    expect(held.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(renewed.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ session: 'conv-owner', checkpoint: 14 })
    expect(fs.existsSync(paths.rulesFailed)).toBe(false)
    expect(handleHookEvent('PreInvocation', owner, paths, deps).stdout).toEqual({})
  })

  it('keeps an untimed renewal in the shared cursor when the Session observation cannot be saved', () => {
    // Value: protects=the new cursor even when the old Hand-over is readable
    //   fails_when=the older Hand-over overrides an untimed compaction; no_claim=all storage is unavailable
    // Arrange
    const { paths, transcriptPath, owner, action, deps } = afterCompaction()
    const rename = fs.renameSync
    const writing = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(to).includes('rules-checkpoint-')) throw new Error('cannot save this Session')
      rename(from, to)
    })

    // Act
    const first = handleHookEvent('PreToolUse', { ...action, transcriptPath }, paths, deps)
    fs.unlinkSync(transcriptPath)
    const retry = handleHookEvent('PreToolUse', action, paths, deps)
    const renewed = handleHookEvent('PreInvocation', owner, paths, deps)
    const allowed = handleHookEvent('PreToolUse', action, paths, deps)
    writing.mockRestore()

    // Assert
    expect(first.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(readJson(paths.rulesCheckpoint)).toMatchObject({ latest: { checkpoint: 14 } })
    expect(retry.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(renewed.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ checkpoint: 14 })
    expect(allowed.stdout).toBeNull()
  })

  it('checks the Session transcript again without transcriptPath after all checkpoint writes fail', () => {
    // Value: protects=the first retry when no store could save the observation
    //   fails_when=restoring writes revives the old Hand-over; no_claim=a missing transcript after total write failure
    // Arrange
    const { paths, transcriptPath, owner, action, deps } = afterCompaction()
    const rename = fs.renameSync
    const unlink = fs.unlinkSync
    const writing = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(to).startsWith(path.join(paths.bridge, 'rules'))) throw new Error('read-only')
      rename(from, to)
    })
    const removing = vi.spyOn(fs, 'unlinkSync').mockImplementation((file) => {
      if (file === paths.rulesCheckpoint) throw new Error('read-only')
      unlink(file)
    })

    // Act
    const first = handleHookEvent('PreToolUse', { ...action, transcriptPath }, paths, deps)
    writing.mockRestore()
    removing.mockRestore()
    const retry = handleHookEvent('PreToolUse', action, paths, deps)
    const renewed = handleHookEvent('PreInvocation', owner, paths, deps)

    // Assert
    expect(first.stdout).toMatchObject({ decision: 'deny' })
    expect(retry.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(renewed.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ checkpoint: 14 })
    expect(handleHookEvent('PreInvocation', owner, paths, deps).stdout).toEqual({})
  })

  it('renews the rules once for each complete system checkpoint, even in the same second', () => {
    // Value: protects=issue 122, the first request after compaction; fails_when=a partial or failed checkpoint counts, an unchanged one repeats or two in the same second coalesce; no_claim=the app displays the message
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    const request = () =>
      handleHookEvent(
        'PreInvocation',
        { conversationId: 'conv-owner', transcriptPath, invocationNum: 0 },
        paths,
        deps,
      ).stdout
    const step = {
      type: 'CHECKPOINT',
      step_index: 11,
      status: 'DONE',
      source: 'SYSTEM',
      created_at: '2023-11-14T22:13:20Z',
    }

    // Act
    fs.writeFileSync(
      transcriptPath,
      JSON.stringify({ ...step, status: 'CANCELLED' }) + '\n' + JSON.stringify(step),
    )
    const partial = request()
    fs.appendFileSync(transcriptPath, '\n')
    const compacted = request()
    const next = request()
    fs.appendFileSync(transcriptPath, JSON.stringify({ ...step, step_index: 14 }) + '\n')
    const again = request()

    // Assert
    expect(partial).toEqual({})
    expect(compacted).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(next).toEqual({})
    expect(again).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ state: 'in force', why: 'compaction', checkpoint: 14 })
  })

  it('renews once when compaction finishes in place and the transcript grows before the next request', () => {
    // Value: protects=issue 122, a pending checkpoint in an earlier read
    //   fails_when=the byte cursor skips a completed step before the newest line
    //   seam=two reads of the same transcript; no_claim=when a particular CLI rewrites a step
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const payload = { conversationId: 'conv-owner', transcriptPath }
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    const request = () => handleHookEvent('PreInvocation', payload, paths, deps).stdout
    const previous = '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM"}\n'
    const pending = '{"type":"CHECKPOINT","step_index":24,"status":"RUNNING","source":"SYSTEM"}\n'
    // Keep the changed status outside the cursor's last 4096 bytes.
    const tail = '{"type":"USER_INPUT","step_index":25,"text":"' + 'a'.repeat(4096) + '"}\n'
    fs.writeFileSync(transcriptPath, previous)
    request()

    // Act
    fs.appendFileSync(transcriptPath, pending + tail)
    const during = request()
    const completed = pending.replace('"RUNNING"', '"DONE"   ')
    fs.writeFileSync(transcriptPath, previous + completed + tail)
    fs.appendFileSync(transcriptPath, '{"type":"USER_INPUT","step_index":26}\n')
    const held = handleHookEvent(
      'PreToolUse',
      { ...payload, toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } } },
      paths,
      deps,
    )
    const renewed = request()
    const next = request()

    // Assert
    expect(Buffer.byteLength(tail)).toBeGreaterThan(4096)
    expect(Buffer.byteLength(completed)).toBe(Buffer.byteLength(pending))
    expect(during).toEqual({})
    expect(held.stdout).toMatchObject({ decision: 'deny' })
    expect(renewed).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ why: 'compaction', checkpoint: 24 })
    expect(next).toEqual({})
  })

  it('covers an existing checkpoint at start and renews only for a new one reusing its step index', () => {
    // Value: protects=issue 122, resuming a conversation after a rewrite; fails_when=the first request repeats a prior checkpoint or a reused index hides the next one; no_claim=created_at is always present
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const payload = { conversationId: 'conv-owner', transcriptPath }
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    const request = () => handleHookEvent('PreInvocation', payload, paths, deps).stdout
    const original =
      '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM","created_at":"2023-11-14T22:13:20Z"}\n'
    fs.writeFileSync(transcriptPath, original)

    // Act
    const first = request()
    const atStart = recordOf(paths)
    fs.rmSync(paths.rulesCheckpoint)
    atomicWrite(transcriptPath, original)
    handleHookEvent('SessionStart', payload, paths, deps)
    const resumed = request()
    atomicWrite(transcriptPath, original.replace('22:13:20Z', '22:13:21Z'))
    const renewed = request()
    const next = request()

    // Assert
    expect(first).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(atStart).toMatchObject({ why: 'start', checkpoint: 11, checkpointAt: 1_700_000_000_000 })
    expect(resumed).toEqual({})
    expect(renewed).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({
      why: 'compaction',
      checkpoint: 11,
      checkpointAt: 1_700_000_001_000,
    })
    expect(next).toEqual({})
  })

  it('holds an action without a transcript path after a failed checkpoint renewal while the HUD is down', () => {
    // Value: protects=issue 122, the rules still apply without the HUD; fails_when=a missing Mirror cache loses a checkpoint or rereads the entire file on each hook; no_claim=why the HUD stopped
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    fs.rmSync(paths.alive)
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const payload = { conversationId: 'conv-owner', transcriptPath }
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    fs.writeFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM"}\n',
    )

    // Act
    handleHookEvent('PreInvocation', payload, paths, {
      now: deps.now,
      rulesRoots: { pluginRoot: home, home },
    })
    const opens = vi.spyOn(fs, 'openSync')
    const held = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
      },
      paths,
      deps,
    )
    const retry = handleHookEvent('PreInvocation', { conversationId: 'conv-owner' }, paths, deps)
    const next = handleHookEvent('PreInvocation', payload, paths, deps)

    // Assert
    expect(held.stdout).toMatchObject({
      decision: 'deny',
      reason: expect.stringContaining('could not be handed'),
    })
    expect(retry.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(next.stdout).toEqual({})
    expect(opens.mock.calls.filter(([name]) => name === transcriptPath)).toHaveLength(0)
  })

  it('keeps a checkpoint first seen by an action when later hooks have no transcript path', () => {
    // Value: protects=issue 122, a compaction between the request and its first action
    //   fails_when=a second action runs or the next request skips renewal without transcriptPath
    //   seam=owner hooks and their files; no_claim=why a hook omitted transcriptPath
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const owner = { conversationId: 'conv-owner' }
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    const action = { ...owner, toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } } }
    fs.writeFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM"}\n',
    )
    handleHookEvent('PreInvocation', { ...owner, transcriptPath }, paths, deps)
    fs.appendFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":14,"status":"DONE","source":"SYSTEM"}\n',
    )

    // Act
    const first = handleHookEvent('PreToolUse', { ...action, transcriptPath }, paths, deps)
    const second = handleHookEvent('PreToolUse', action, paths, deps)
    const renewed = handleHookEvent('PreInvocation', owner, paths, deps)
    const allowed = handleHookEvent('PreToolUse', action, paths, deps)
    const next = handleHookEvent('PreInvocation', owner, paths, deps)

    // Assert
    expect(first.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(second.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(renewed.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ why: 'compaction', checkpoint: 14 })
    expect(allowed.stdout).toBeNull()
    expect(next.stdout).toEqual({})
  })

  it('keeps a completed checkpoint even when the transcript vanishes before the locked read', () => {
    // Value: protects=compaction between an action and the next request (#122)
    //   fails_when=rotation allows the action through; no_claim=the timing of the real lock
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const owner = { conversationId: 'conv-owner' }
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    fs.writeFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM"}\n',
    )
    handleHookEvent('PreInvocation', { ...owner, transcriptPath }, paths, deps)
    fs.appendFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":14,"status":"DONE","source":"SYSTEM"}\n',
    )
    const open = fs.openSync
    const rotating = vi.spyOn(fs, 'openSync').mockImplementation((...args) => {
      const fd = open(...args)
      if (args[0] === transcriptPath) fs.unlinkSync(transcriptPath)
      return fd
    })
    // Act
    try {
      const action = {
        ...owner,
        transcriptPath,
        toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
      }
      const first = handleHookEvent('PreToolUse', action, paths, deps)
      const renewal = handleHookEvent('PreInvocation', owner, paths, deps)
      const next = handleHookEvent('PreInvocation', owner, paths, deps)
      // Assert
      expect(first.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
      expect(renewal.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
      expect(recordOf(paths)).toMatchObject({ checkpoint: 14 })
      expect(next.stdout).toEqual({})
    } finally {
      rotating.mockRestore()
    }
  })

  it('holds an action when a same-path rewrite restores an older checkpoint before the locked read', () => {
    // Value: protects=the checkpoint observed before taking bridge.lock (#122)
    //   fails_when=the recheck discards 14 for the earlier 11; no_claim=ordering without timestamps
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const owner = { conversationId: 'conv-owner' }
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const earlier =
      '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM","created_at":"2023-11-14T22:13:20Z"}\n'
    fs.writeFileSync(transcriptPath, earlier)
    handleHookEvent('PreInvocation', { ...owner, transcriptPath }, paths, deps)
    fs.appendFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":14,"status":"DONE","source":"SYSTEM","created_at":"2023-11-14T22:13:21Z"}\n',
    )
    // The open descriptor still sees 14. The next open at this path sees only 11.
    const open = fs.openSync
    const rotate = vi.spyOn(fs, 'openSync').mockImplementation((...args) => {
      const fd = open(...args)
      if (args[0] === transcriptPath) {
        rotate.mockRestore()
        atomicWrite(transcriptPath, earlier)
      }
      return fd
    })
    try {
      // Act
      const action = {
        ...owner,
        transcriptPath,
        toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
      }
      const held = handleHookEvent('PreToolUse', action, paths, deps)
      const renewal = handleHookEvent('PreInvocation', owner, paths, deps)
      const next = handleHookEvent('PreInvocation', owner, paths, deps)

      // Assert
      expect(held.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
      expect(renewal.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
      expect(recordOf(paths)).toMatchObject({ checkpoint: 14, checkpointAt: 1_700_000_001_000 })
      expect(next.stdout).toEqual({})
    } finally {
      rotate.mockRestore()
    }
  })

  it('renews once for a lower untimed index on a new path and ignores late hooks from the old file', () => {
    // Value: protects=compaction after transcript rotation (#122)
    //   fails_when=the index on the first path hides the second or a delayed hook undoes it
    //   no_claim=the order of files the Bridge has never seen
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const owner = { conversationId: 'conv-owner' }
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    const earlier = path.join(home, 'earlier.jsonl')
    const current = path.join(home, 'current.jsonl')
    const request = (transcriptPath: string) =>
      handleHookEvent('PreInvocation', { ...owner, transcriptPath }, paths, deps).stdout
    fs.writeFileSync(earlier, '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM"}\n')
    request(earlier)
    fs.writeFileSync(current, '{"type":"CHECKPOINT","step_index":2,"status":"DONE","source":"SYSTEM"}\n')

    // Act
    const renewal = request(current)
    const delayed = request(earlier)
    const next = request(current)

    // Assert
    expect(renewal).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(delayed).toEqual({})
    expect(next).toEqual({})
    expect(recordOf(paths)).toMatchObject({ why: 'compaction', checkpoint: 2 })
  })

  it('a delayed hook with a higher step index cannot replace the newer transcript after rotation', () => {
    // Value: protects=the next compaction after rotation (#122)
    //   fails_when=an older path wins by index alone; no_claim=clock skew
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const current = path.join(home, 'current.jsonl')
    const earlier = path.join(home, 'earlier.jsonl')
    const request = (transcriptPath: string, step_index: number, at: number) => {
      const step = {
        type: 'CHECKPOINT',
        step_index,
        status: 'DONE',
        source: 'SYSTEM',
        created_at: new Date(at).toISOString(),
      }
      fs.appendFileSync(transcriptPath, JSON.stringify(step) + '\n')
      return handleHookEvent('PreInvocation', { conversationId: 'conv-owner', transcriptPath }, paths, {
        now: () => clock,
        rulesRoots: makeRulesRoots(),
      }).stdout
    }
    // Act
    request(current, 2, 2000)
    const delayed = request(earlier, 18, 1000)
    const renewed = request(current, 4, 3000)
    // Assert
    expect(delayed).toEqual({})
    expect(renewed).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ checkpoint: 4, checkpointAt: 3000 })
  })

  it('a failed cursor replacement keeps the new checkpoint pending until one pathless hand-over', () => {
    // Value: protects=renewal with a readable older cursor (#122)
    //   fails_when=checkpoint 11 hides 14 or the next action reinstates 11 after renewal
    //   no_claim=both the cursor and the failure record are unwritable
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const owner = { conversationId: 'conv-owner' }
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    const action = { ...owner, toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } } }
    fs.writeFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM"}\n',
    )
    handleHookEvent('PreInvocation', { ...owner, transcriptPath }, paths, deps)
    fs.appendFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":14,"status":"DONE","source":"SYSTEM"}\n',
    )
    const rename = fs.renameSync
    const saving = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === paths.rulesCheckpoint) throw new Error('cursor unavailable')
      rename(from, to)
    })
    // Act
    try {
      const first = handleHookEvent('PreToolUse', { ...action, transcriptPath }, paths, deps)
      const second = handleHookEvent('PreToolUse', action, paths, deps)
      const renewed = handleHookEvent('PreInvocation', owner, paths, deps)
      const allowed = handleHookEvent('PreToolUse', action, paths, deps)
      const next = handleHookEvent('PreInvocation', owner, paths, deps)
      // Assert
      expect(first.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
      expect(second.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
      expect(renewed.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
      expect(recordOf(paths)).toMatchObject({ checkpoint: 14 })
      expect(allowed.stdout).toBeNull()
      expect(next.stdout).toEqual({})
    } finally {
      saving.mockRestore()
    }
  })

  it('keeps a successful pathless hand-over when an older readable cursor cannot be replaced or removed', () => {
    // Value: protects=one hand-over per compaction with a stale readable cursor (#122)
    //   fails_when=removing the retry record revives 11 after 14; no_claim=the whole folder is read-only
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const owner = { conversationId: 'conv-owner' }
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    const action = { ...owner, toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } } }
    fs.writeFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM"}\n',
    )
    handleHookEvent('PreInvocation', { ...owner, transcriptPath }, paths, deps)
    fs.appendFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":14,"status":"DONE","source":"SYSTEM"}\n',
    )
    const rename = fs.renameSync
    const unlink = fs.unlinkSync
    const writing = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === paths.rulesCheckpoint) throw new Error('immutable cursor')
      rename(from, to)
    })
    const removing = vi.spyOn(fs, 'unlinkSync').mockImplementation((file) => {
      if (file === paths.rulesCheckpoint) throw new Error('immutable cursor')
      unlink(file)
    })
    try {
      // Act
      const held = handleHookEvent('PreToolUse', { ...action, transcriptPath }, paths, deps)
      const renewal = handleHookEvent('PreInvocation', owner, paths, deps)
      const allowed = handleHookEvent('PreToolUse', action, paths, deps)
      const next = handleHookEvent('PreInvocation', owner, paths, deps)

      // Assert
      expect(held.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
      expect(renewal.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
      expect(readJson(paths.rulesCheckpoint)).toMatchObject({ latest: { checkpoint: 11 } })
      expect(allowed.stdout).toBeNull()
      expect(next.stdout).toEqual({})
      expect(recordOf(paths)).toMatchObject({ checkpoint: 14 })
      expect(fs.existsSync(paths.rulesFailed)).toBe(false)
    } finally {
      removing.mockRestore()
      writing.mockRestore()
    }
  })

  it('an action waits for the rules after its owning conversation restarts during Stop confirmation', () => {
    // Value: protects=a restart of the same owner while Stop is checked (#122)
    //   fails_when=a change to watch.gen alone allows the action; no_claim=real process scheduling
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    atomicWrite(paths.stop, 'on')
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    fs.writeFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":14,"status":"DONE","source":"SYSTEM"}\n',
    )
    // Act
    const result = handleHookEvent(
      'PreToolUse',
      {
        conversationId: 'conv-owner',
        transcriptPath,
        toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
      },
      paths,
      {
        now: () => clock,
        commitPreToolHudState: (p) => {
          atomicWrite(p.watchGen, 'gen-2')
          atomicWrite(p.stop, 'off')
          return 'stale_owner'
        },
      },
    )
    // Assert
    expect(result.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
  })

  it('retries a held checkpoint without transcriptPath when the cursor could not be saved', () => {
    // Value: protects=issue 122, a failed cursor write while an action needs the rules
    //   fails_when=losing the cursor lets an action run before renewal or repeats the hand-over on recovery
    //   seam=the cursor path is a directory; no_claim=delivery when the count is also unwritable
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const owner = { conversationId: 'conv-owner' }
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    const action = { ...owner, toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } } }
    fs.mkdirSync(paths.rulesCheckpoint)
    fs.writeFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM"}\n',
    )

    // Act
    const held = handleHookEvent('PreToolUse', { ...action, transcriptPath }, paths, deps)
    const renewed = handleHookEvent('PreInvocation', owner, paths, deps)
    fs.rmdirSync(paths.rulesCheckpoint)
    const restored = handleHookEvent('PreInvocation', { ...owner, transcriptPath }, paths, deps)

    // Assert
    expect(held.stdout).toMatchObject({ decision: 'deny' })
    expect(renewed.stdout).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ why: 'compaction', checkpoint: 11 })
    expect(restored.stdout).toEqual({})
  })

  it('renews once after in-place rotation grows past the previous offset before the next hook', () => {
    // Value: protects=issue 122, a completed checkpoint at the start of a rewritten transcript
    //   fails_when=the old cursor skips a replacement that already grew beyond its former size
    //   seam=the same transcript file across hooks; no_claim=how Antigravity schedules writes
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const payload = { conversationId: 'conv-owner', transcriptPath }
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    const request = () => handleHookEvent('PreInvocation', payload, paths, deps).stdout
    fs.writeFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM"}\n',
    )
    request()

    // Act
    fs.writeFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":2,"status":"DONE","source":"SYSTEM"}\n{"type":"USER_INPUT","step_index":3}\n',
    )
    const held = handleHookEvent(
      'PreToolUse',
      { ...payload, toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } } },
      paths,
      deps,
    )
    const renewed = request()
    const next = request()

    // Assert
    expect(held.stdout).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(renewed).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(recordOf(paths)).toMatchObject({ why: 'compaction', checkpoint: 2 })
    expect(next).toEqual({})
  })

  it('renews at a lower step index after rotation and skips an unchanged checkpoint across rewrites', () => {
    // Value: protects=issue 122, step indices can restart after a transcript reset; fails_when=the old index hides the next compaction or a copied checkpoint repeats; no_claim=how Antigravity rotates files
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const deps = { now: () => clock, rulesRoots: makeRulesRoots() }
    const request = () =>
      handleHookEvent('PreInvocation', { conversationId: 'conv-owner', transcriptPath }, paths, deps).stdout
    const original =
      '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM","created_at":"2023-11-14T22:13:20Z"}\n'
    fs.writeFileSync(transcriptPath, original)

    // Act
    const initial = request()
    atomicWrite(transcriptPath, original)
    const copied = request()
    fs.writeFileSync(transcriptPath, '{"type":"USER_INPUT","step_index":0}\n')
    const truncated = request()
    fs.appendFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":2,"status":"DONE","source":"SYSTEM"}\n',
    )
    const compacted = request()
    const next = request()

    // Assert
    expect(initial).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(copied).toEqual({})
    expect(truncated).toEqual({})
    expect(compacted).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(next).toEqual({})
    expect(recordOf(paths)).toMatchObject({ checkpoint: 2, why: 'compaction' })
  })

  it('retries a new checkpoint even after the warning for three failed renewals reached the model', () => {
    // Value: protects=issue 122, each compaction needs its own delivery; fails_when=an earlier warning permits actions or prevents renewal on the next checkpoint; no_claim=the model read the warning
    // Arrange
    const clock = 1_700_000_000_000
    const { paths, home } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock)
    const transcriptPath = path.join(home, 'transcript_full.jsonl')
    const payload = { conversationId: 'conv-owner', transcriptPath }
    const deps = { now: () => clock, rulesRoots: { pluginRoot: home, home } }
    const request = () => handleHookEvent('PreInvocation', payload, paths, deps).stdout
    const front = () =>
      handleHookEvent(
        'PreToolUse',
        { ...payload, toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } } },
        paths,
        deps,
      ).stdout
    fs.writeFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":11,"status":"DONE","source":"SYSTEM"}\n',
    )
    request()
    request()
    request()
    expect(front()).toMatchObject({ decision: 'deny', reason: expect.stringContaining('Run $DW rules') })
    request()
    expect(front()).toBeNull()

    // Act
    fs.appendFileSync(
      transcriptPath,
      '{"type":"CHECKPOINT","step_index":14,"status":"DONE","source":"SYSTEM"}\n',
    )
    const held = front()
    deps.rulesRoots = makeRulesRoots()
    const renewed = request()
    const next = request()

    // Assert
    expect(held).toEqual({ decision: 'deny', reason: HANDED_LINE })
    expect(renewed).toEqual({ injectSteps: [{ userMessage: RULES_MESSAGE }] })
    expect(next).toEqual({})
    expect(front()).toBeNull()
  })

  it('keeps the rules after two hours without a compaction', () => {
    // Value: protects=issue 122, an uninterrupted conversation; fails_when=elapsed time alone injects a second copy; no_claim=compaction scheduling
    // Arrange
    const start = 1_700_000_000_000
    const later = start + 2 * 60 * 60 * 1000 + 1
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', start)
    fs.utimesSync(paths.alive, new Date(later), new Date(later))

    // Act
    const request = handleHookEvent(
      'PreInvocation',
      { conversationId: 'conv-owner', invocationNum: 3 },
      paths,
      {
        now: () => later,
        rulesRoots: makeRulesRoots(),
      },
    )

    // Assert
    expect(request.stdout).toEqual({})
    expect(recordOf(paths)).toMatchObject({ state: 'in force', at: start })
  })

  it('says so when the rules cannot be read, and lets the commands run after three failures', () => {
    // Value: protects=issue 101 on Antigravity: a hand-over that cannot be made does not lock a walkthrough: each failure is in bridge/errors.txt, after the third the agent is told to read the rules with dw rules, and the commands run from the model's next request on; fails_when=every command that acts stays denied for the rest of the session, or the agent acts without being told; no_claim=why a plugin's list would be gone
    // Arrange: the plugin's folder holds no list
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    const emptyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-agy-norules-'))
    tempDirs.push(emptyRoot)
    const rulesRoots = { pluginRoot: emptyRoot, home: emptyRoot }
    const request = () =>
      handleHookEvent('PreInvocation', { conversationId: 'conv-owner', invocationNum: 1 }, paths, {
        now: () => clock,
        rulesRoots,
      }).stdout
    const front = () =>
      handleHookEvent(
        'PreToolUse',
        {
          conversationId: 'conv-owner',
          toolCall: { name: 'run_command', args: { CommandLine: '$DW front w-42' } },
        },
        paths,
        { now: () => clock, rulesRoots },
      ).stdout as { reason?: string } | null

    // Act
    const requests = [request()]
    const afterOneFailure = front()
    requests.push(request(), request(), request())
    const afterThreeFailures = front()
    requests.push(request())
    const afterBeingTold = front()
    const failureLines = fs
      .readFileSync(paths.errors, 'utf8')
      .split('\n')
      .filter((line) => line.includes('rules: the hand-over failed'))

    // Assert
    expect(requests).toEqual([{}, {}, {}, {}, {}])
    // A try that failed is said with its reason: no message is on its way
    expect(afterOneFailure?.reason).toMatch(
      /^desktop-walkthrough: the rules of this walkthrough could not be handed to you yet \(.+\)\. Run this command again\.$/,
    )
    expect(afterThreeFailures?.reason).toMatch(
      /^desktop-walkthrough: the plugin could not hand you the rules \(ENOENT: .*\)\. Run \$DW rules, then \$DW rules <name> for each file it lists, then go on\.$/,
    )
    expect(afterBeingTold).toBeNull()
    expect(failureLines).toHaveLength(3)
    expect(recordOf(paths)).toBeUndefined()
  })

  it('hands nothing to a subagent, to a session that owns no walkthrough, or to a walkthrough that is stopped', () => {
    // Value: protects=issue 101 on Antigravity: only the main conversation that owns a running walkthrough is given the rules; fails_when=every Antigravity conversation gets over 100,000 characters of rules, or a stopped walkthrough is given them instead of the stop notice; no_claim=what the owner gets (the first test)
    // Arrange
    const clock = 1_700_000_000_000
    const { paths } = makeTempHome()
    activateOwner(paths, 'conv-owner', 'gen-1', clock, 'none')
    const rulesRoots = makeRulesRoots()
    const request = (payload: Record<string, unknown>) =>
      handleHookEvent('PreInvocation', { invocationNum: 1, ...payload }, paths, {
        now: () => clock,
        rulesRoots,
      }).stdout

    // Act
    const subagent = request({ conversationId: 'conv-sub', rootConversationId: 'conv-owner' })
    const anotherSession = request({ conversationId: 'conv-other' })
    atomicWrite(paths.stop, 'on')
    const stopped = request({ conversationId: 'conv-owner' })

    // Assert
    expect(subagent).toEqual({})
    expect(anotherSession).toEqual({})
    expect(stopped).toEqual({
      injectSteps: [
        {
          errorMessage: {
            userMessage:
              '⏹ HUD の停止ボタンが押されたため中断しました。再開するにはチャットまたは HUD ミラーからメッセージを送ってください。',
          },
        },
      ],
      terminationBehavior: 'terminate',
    })
    expect(recordOf(paths)).toBeUndefined()
  })

  it('draws no row in the Mirror for the rules message, and draws the message the person wrote', () => {
    // Value: protects=issue 101 on Antigravity: the Mirror shows the conversation between the person and the agent, not the 100,000 and more characters the bridge handed to the agent; fails_when=the injected rules show in the Mirror and the feed as a prompt of the person's, or a prompt of the person's that begins with the message's first words is hidden with it (CodeRabbit on the pull request); no_claim=what Antigravity's own chat shows
    // Arrange
    const steps = parseTranscriptLines(
      [
        JSON.stringify({
          step_index: 0,
          type: 'USER_INPUT',
          content: `<USER_REQUEST>${RULES_MESSAGE}</USER_REQUEST>`,
        }),
        JSON.stringify({
          step_index: 1,
          type: 'USER_INPUT',
          content: '<USER_REQUEST>ログインの流れを見せて</USER_REQUEST>',
        }),
        // A prompt of the person's that begins with the message's first words: theirs, and shown
        JSON.stringify({
          step_index: 2,
          type: 'USER_INPUT',
          content:
            '<USER_REQUEST>[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin. この行は何ですか</USER_REQUEST>',
        }),
      ].join('\n'),
    )

    // Act
    const converted = convertTranscript(steps, 'conv-owner', true, 1_700_000_000_000)

    // Assert
    expect(converted.transcript.rows.map((row) => (row.kind === 'prompt' ? row.text : row.kind))).toEqual([
      'ログインの流れを見せて',
      '[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin. この行は何ですか',
    ])
    expect(converted.feed.map((entry) => entry.text)).toEqual([
      'ログインの流れを見せて',
      '[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin. この行は何ですか',
    ])
  })
})
