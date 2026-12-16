/**
 * A shell command of a walkthrough, read the way the shell reads it: which program each simple command runs, and
 * with which words.
 *
 * Why it is a file of its own: both bridges decide from a command's text whether it acts on another app (and so
 * waits while the user types). A pattern over the raw text took words inside a quoted sentence for a command
 * (`dw say "use dw press next"` waited) and missed a program called by its path (`/opt/homebrew/bin/agent-desktop`).
 * The Claude Code hooks (register.ts) and the Antigravity bridge (packages/agy-bridge, which bundles this file at
 * build time) read commands with the one scanner here, so both follow one rule.
 */

/** One simple shell command, as the quote-aware scanner found it. */
export interface SimpleCommand {
  /** The program's word, outer quotes taken off. */
  exe: string
  /** True when the whole word was in single quotes (no variable is expanded in it). */
  exeSingleQuoted: boolean
  /** The first word after the program, if any. */
  firstArg?: string
  /** Every word after the program, in order, quotes taken off: a quoted sentence is one word. */
  words: string[]
}

/**
 * Split a shell command into its simple commands, respecting single quotes, double quotes, backslash escapes and
 * `$(...)` command substitutions. Leading `VAR=value` words are skipped.
 *
 * @param command - The command line as the agent wrote it.
 * @returns The simple commands in the order they appear; a substitution's commands come before the rest of the
 *   command that holds it.
 *
 * @example
 * simpleCommands('cd a && "$DW" say "use dw press"')
 * // [{ exe: 'cd', … }, { exe: '$DW', firstArg: 'say', words: ['say', 'use dw press'], … }]
 */
export function simpleCommands(command: string): SimpleCommand[] {
  const result: SimpleCommand[] = []
  let tokens: Array<{ value: string; singleQuoted: boolean }> = []
  let cur = ''
  let hasToken = false
  let curSingleQuoted = false
  let curHadOther = false
  let inSingle = false
  let inDouble = false
  // Track command substitutions launched from inside double quotes along with nested paren depth
  // so an inner `(pwd)` does not restore double quoting before the substitution's matching `)`.
  const subshellFrames: Array<{ resumeDouble: boolean; parenDepth: number }> = []

  const flushToken = (): void => {
    if (!hasToken) return
    tokens.push({ value: cur, singleQuoted: curSingleQuoted && !curHadOther })
    cur = ''
    hasToken = false
    curSingleQuoted = false
    curHadOther = false
  }

  const flushCommand = (): void => {
    flushToken()
    // Skip leading VAR=val environment assignments to reach the actual executable token.
    let idx = 0
    while (idx < tokens.length) {
      const tok = tokens[idx]!
      if (!tok.singleQuoted && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tok.value)) {
        idx += 1
        continue
      }
      break
    }
    const exeTok = tokens[idx]
    if (exeTok) {
      const argTok = tokens[idx + 1]
      result.push({
        exe: exeTok.value,
        exeSingleQuoted: exeTok.singleQuoted,
        ...(argTok ? { firstArg: argTok.value } : {}),
        words: tokens.slice(idx + 1).map((tok) => tok.value),
      })
    }
    tokens = []
  }

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!
    if (inSingle) {
      if (ch === "'") {
        inSingle = false
      } else {
        cur += ch
        hasToken = true
      }
      continue
    }
    if (inDouble) {
      if (ch === '"') {
        inDouble = false
      } else if (ch === '\\' && i + 1 < command.length) {
        i += 1
        // A backslash before a newline joins the two lines: the shell drops both
        if (command[i] !== '\n') {
          cur += command[i]!
          hasToken = true
          curHadOther = true
        }
      } else if (ch === '$' && command[i + 1] === '(') {
        flushCommand()
        subshellFrames.push({ resumeDouble: true, parenDepth: 1 })
        inDouble = false
        i += 1
      } else {
        cur += ch
        hasToken = true
        curHadOther = true
      }
      continue
    }
    if (ch === "'") {
      inSingle = true
      hasToken = true
      curSingleQuoted = true
      continue
    }
    if (ch === '"') {
      inDouble = true
      hasToken = true
      curHadOther = true
      continue
    }
    if (ch === '\\' && i + 1 < command.length) {
      i += 1
      // A backslash before a newline joins the two lines: the shell drops both, so the next word is not
      // a word that starts with a newline (which hid the program after `&& \`)
      if (command[i] === '\n') continue
      cur += command[i]!
      hasToken = true
      curHadOther = true
      continue
    }
    if (ch === '(') {
      const top = subshellFrames[subshellFrames.length - 1]
      if (top) top.parenDepth += 1
      flushCommand()
      continue
    }
    if (ch === ')') {
      flushCommand()
      const top = subshellFrames[subshellFrames.length - 1]
      if (top) {
        top.parenDepth -= 1
        if (top.parenDepth === 0) {
          subshellFrames.pop()
          inDouble = top.resumeDouble
        }
      }
      continue
    }
    if (ch === ';' || ch === '&' || ch === '|' || ch === '\n') {
      flushCommand()
      continue
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      flushToken()
      continue
    }
    cur += ch
    hasToken = true
    curHadOther = true
  }
  flushCommand()
  return result
}

/** True when the program's word runs `dw`: by its name, by its path, or by the manual's `$DW` / `${DW}`. */
export function isDwExecutable(cmd: SimpleCommand): boolean {
  if (!cmd.exeSingleQuoted && /^\$\{?DW\}?$/.test(cmd.exe)) return true
  return cmd.exe.slice(cmd.exe.lastIndexOf('/') + 1) === 'dw'
}

/** True when the program's word runs `agent-desktop`, by its name or by its path. */
export function isAgentDesktopExecutable(cmd: SimpleCommand): boolean {
  return cmd.exe.slice(cmd.exe.lastIndexOf('/') + 1) === 'agent-desktop'
}

/**
 * The `dw` commands that wait for a user who types: those that bring a window forward, send keys or clicks, or drive
 * Terminal and the IDE, and those that close the HUD or start it anew (`start`, `resume`, `end`, `clear`), which
 * would take the Mirror's Input box away with the text being typed in it.
 */
const HELD_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'ad',
  'press',
  'click-xy',
  'front',
  'stage',
  'code',
  'term',
  'debug',
  'keycast',
  'layout',
  'focus-chat',
  'start',
  'resume',
  'end',
  'clear',
])

/** Programs that run another command given to them as words or as text: what they run cannot be read off the words. */
const OPAQUE_PROGRAMS: ReadonlySet<string> = new Set([
  'eval',
  'sh',
  'bash',
  'zsh',
  'sudo',
  'env',
  'command',
  'exec',
  'nohup',
  'time',
  'xargs',
  'npx',
  'bunx',
  'pnpm',
])

/**
 * In a command that cannot be read word by word: text that looks like a command that waits. `dw` is found by its
 * name or by the manual's `$DW` / `${DW}` (so `command "$DW" front w-42` waits), with the quote that closes it.
 */
const ACTING_TEXT =
  /agent-desktop|(?:(?:^|[\s;&|(/"'`])dw|\$\{?DW\}?)["']?\s+(?:(?:ad|press|click-xy|front|stage|code|term|debug|keycast|layout|focus-chat|start|resume|end|clear)(?:\s|$)|note\s[^;&|\n]*--code(?:[\s=]|$))/

/** True when the simple command acts on another app, or closes the HUD or starts it anew. */
function actsOnAnotherApp(cmd: SimpleCommand): boolean {
  if (isAgentDesktopExecutable(cmd)) return true
  if (!isDwExecutable(cmd)) return false
  if (HELD_SUBCOMMANDS.has(cmd.firstArg ?? '')) return true
  // A Note takes no keyboard, except with --code, which marks the lines in the IDE with keys
  return cmd.firstArg === 'note' && cmd.words.some((word) => word === '--code' || word.startsWith('--code='))
}

/** True when what the simple command runs is not in its words: a variable as the program, or a program that runs another. */
function isOpaque(cmd: SimpleCommand): boolean {
  if (isDwExecutable(cmd)) return false
  if (!cmd.exeSingleQuoted && cmd.exe.startsWith('$')) return true
  return OPAQUE_PROGRAMS.has(cmd.exe.slice(cmd.exe.lastIndexOf('/') + 1))
}

/**
 * True for a shell command that acts on another app, or that closes the HUD or starts it anew: only such a command
 * waits while the user types a message.
 *
 * Why it exists: the wait once held every command with `dw` or `desktop-walkthrough` in its text. A line on the bar
 * (`dw say`), a page (`dw explain`), a Note (`dw note`) and even a file written into the record folder waited while
 * the user typed, and the answer to their question was not shown (issue 96; 41 s and 7 s of a 64 s wait measured
 * on 2026-12-16). What only shows something on the HUD takes no keyboard and does not wait.
 * Called by the `tool.call` hook of register.ts and by the Antigravity bridge's `PreToolUse`, before a command runs.
 *
 * @param command - The command's text.
 * @returns
 * - True: a simple command that runs `agent-desktop`, or `dw` with `ad`, `press`, `click-xy`, `front`, `stage`,
 *   `code`, `term`, `debug`, `keycast`, `layout`, `focus-chat`, `start`, `resume`, `end`, `clear`, or `note` with a
 *   `--code` word
 * - True: a command whose program cannot be read off its words (`$AD click`, `bash -c "…"`, `sudo …`) and whose
 *   text names `agent-desktop` or an acting `dw` command: a click must not slip through while the user types
 * - False: every other command, also one that only names such a command inside a quoted sentence, or a file of
 *   the skill
 *
 * @example
 * waitsWhileTyping('$DW ad click @e1')                                  // true
 * waitsWhileTyping('/opt/homebrew/bin/agent-desktop press Return')      // true
 * waitsWhileTyping('$DW say "次は dw press Return を使います"')            // false
 * waitsWhileTyping('cat >> ~/.config/desktop-walkthrough/x/README.md')  // false
 */
export function waitsWhileTyping(command: string): boolean {
  const commands = simpleCommands(command)
  if (commands.some(actsOnAnotherApp)) return true
  return commands.some(isOpaque) && ACTING_TEXT.test(command)
}
