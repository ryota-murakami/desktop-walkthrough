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
  /** The first word after the program, if any (a redirection is no word of the program's). */
  firstArg?: string
  /** Every word after the program, in order, quotes taken off: a quoted sentence is one word, a redirection is none. */
  words: string[]
}

/**
 * Split a shell command into its simple commands, respecting single quotes, double quotes, backslash escapes,
 * `$(...)` and backtick command substitutions. The program of a simple command is its first word that is not a
 * `VAR=value` assignment, a redirection (`2>/dev/null cmd`, `> out cmd`) or a word the shell reads before a command
 * (`then cmd`, `do cmd`, `! cmd`, `{ cmd`).
 *
 * The body of a here-document whose delimiter is quoted (`<<'EOF'`, `<<"EOF"`, `<<\EOF`) is text the shell
 * passes on as it is: it holds no command and is skipped, so a file or a commit message that only names commands
 * is none.
 *
 * What it does not read: the lines of a here-document with a plain delimiter are taken for commands (the shell
 * expands them, so a substitution in them does run), a substitution ends the command it stands in (the words after
 * it start another), and a program made at run time (`eval "$x"`, an alias, a function) is not followed.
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
  let tokens: Array<{ value: string; singleQuoted: boolean; quoted: boolean; startsPlain: boolean }> = []
  let cur = ''
  let hasToken = false
  let curSingleQuoted = false
  let curHadOther = false
  // Whether a quote or a backslash took part in the word, whether its first character was written plain, and
  // whether its last one was: a keyword and a redirection count only where the shell would read them as such
  let curQuoted = false
  let curStartsPlain = false
  let curEndsPlain = false
  let inSingle = false
  let inDouble = false
  // True between a backtick that opened a substitution inside double quotes and the one that closes it
  let backtickResumesDouble = false
  // Track command substitutions launched from inside double quotes along with nested paren depth
  // so an inner `(pwd)` does not restore double quoting before the substitution's matching `)`.
  const subshellFrames: Array<{ resumeDouble: boolean; parenDepth: number }> = []
  // The here-documents with a quoted delimiter that the line being read has opened: their bodies begin after the
  // line's end and are skipped there
  let literalHeredocs: Array<{ delimiter: string; stripTabs: boolean }> = []

  const flushToken = (): void => {
    if (!hasToken) return
    tokens.push({
      value: cur,
      singleQuoted: curSingleQuoted && !curHadOther,
      quoted: curQuoted,
      startsPlain: curStartsPlain,
    })
    cur = ''
    hasToken = false
    curSingleQuoted = false
    curHadOther = false
    curQuoted = false
    curStartsPlain = false
    curEndsPlain = false
  }

  const flushCommand = (): void => {
    flushToken()
    // The program is the first word that is not an environment assignment (VAR=val), a redirection, or a word
    // the shell reads before a command
    let idx = 0
    while (idx < tokens.length) {
      const tok = tokens[idx]!
      if (!tok.singleQuoted && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tok.value)) {
        idx += 1
        continue
      }
      if (!tok.quoted && SHELL_KEYWORDS.has(tok.value)) {
        idx += 1
        continue
      }
      // `> out cmd`: the operator alone takes the next word as its target
      if (!tok.quoted && REDIRECTION_ALONE.test(tok.value)) {
        idx += 2
        continue
      }
      // `2>/dev/null cmd`, `2>&1 cmd`: the operator and its target in one word
      if (tok.startsPlain && REDIRECTION_WITH_TARGET.test(tok.value)) {
        idx += 1
        continue
      }
      break
    }
    const exeTok = tokens[idx]
    if (exeTok) {
      // The words the program gets: the shell takes a redirection out wherever it stands (`dw 2>/dev/null front w-42`)
      const words: string[] = []
      for (let at = idx + 1; at < tokens.length; at += 1) {
        const tok = tokens[at]!
        if (!tok.quoted && REDIRECTION_ALONE.test(tok.value)) {
          at += 1
          continue
        }
        if (tok.startsPlain && REDIRECTION_WITH_TARGET.test(tok.value)) continue
        words.push(tok.value)
      }
      result.push({
        exe: exeTok.value,
        exeSingleQuoted: exeTok.singleQuoted,
        ...(words.length > 0 ? { firstArg: words[0]! } : {}),
        words,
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
        curEndsPlain = false
      }
      continue
    }
    if (inDouble) {
      if (ch === '"') {
        inDouble = false
      } else if (ch === '`') {
        // A backtick substitution inside double quotes: its command is read by itself, then the quotes go on
        flushCommand()
        inDouble = false
        backtickResumesDouble = true
      } else if (ch === '\\' && i + 1 < command.length) {
        i += 1
        // A backslash before a newline joins the two lines: the shell drops both
        if (command[i] !== '\n') {
          cur += command[i]!
          hasToken = true
          curHadOther = true
          curEndsPlain = false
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
        curEndsPlain = false
      }
      continue
    }
    if (ch === "'") {
      inSingle = true
      hasToken = true
      curSingleQuoted = true
      curQuoted = true
      continue
    }
    if (ch === '"') {
      inDouble = true
      hasToken = true
      curHadOther = true
      curQuoted = true
      continue
    }
    if (ch === '`') {
      // A backtick opens or closes a substitution: the command inside is read by itself
      flushCommand()
      if (backtickResumesDouble) {
        backtickResumesDouble = false
        inDouble = true
        hasToken = true
        curHadOther = true
        curQuoted = true
      }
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
      curQuoted = true
      curEndsPlain = false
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
    // `2>&1`, `>&2`, `&>file`: this `&` belongs to a redirection and ends no command
    if (ch === '&' && ((curEndsPlain && /[<>]$/.test(cur)) || command[i + 1] === '>')) {
      // `front&>/dev/null`: the redirection ends the word it is written against
      if (hasToken && !(curEndsPlain && /[<>]$/.test(cur))) flushToken()
      if (!hasToken) curStartsPlain = true
      cur += ch
      hasToken = true
      curHadOther = true
      curEndsPlain = true
      continue
    }
    // `>|file`: the pipe character belongs to the redirection and ends no command
    if (ch === '|' && curEndsPlain && cur.endsWith('>')) {
      cur += ch
      continue
    }
    // `<<'EOF'`, `<<-"EOF"`, `<< \EOF`: a here-document whose delimiter is quoted in any part. Its body is noted
    // here and skipped at the line's end; the operator and its word are read on as the redirection they are
    if (ch === '<' && command[i + 1] === '<' && command[i + 2] !== '<' && command[i - 1] !== '<') {
      const opened = quotedHeredoc(command, i + 2)
      if (opened !== undefined) literalHeredocs.push(opened)
    }
    if (ch === ';' || ch === '&' || ch === '|' || ch === '\n') {
      flushCommand()
      if (ch === '\n' && literalHeredocs.length > 0) {
        // The bodies follow one another: each ends with the line that holds its delimiter alone
        for (const heredoc of literalHeredocs) i = endOfHeredoc(command, i + 1, heredoc)
        literalHeredocs = []
      }
      continue
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      flushToken()
      continue
    }
    // `front>/dev/null`, `"front">/dev/null`: a redirection written against a word ends that word. A plain number
    // before it is its descriptor (`2>`), and `>`, `<` or `&` before it belong to the same operator (`>>`, `&>`)
    if ((ch === '>' || ch === '<') && hasToken) {
      const isDescriptor = !curQuoted && /^[0-9]+$/.test(cur)
      const continuesOperator = curEndsPlain && /[<>&]$/.test(cur)
      if (!isDescriptor && !continuesOperator) flushToken()
    }
    if (!hasToken) curStartsPlain = true
    cur += ch
    hasToken = true
    curHadOther = true
    curEndsPlain = true
  }
  flushCommand()
  return result
}

/**
 * Read the delimiter of a here-document, and say whether the shell takes its body as it is.
 *
 * @param command - The command line.
 * @param from - The index right behind `<<`.
 * @returns The delimiter (quotes taken off) and whether leading tabs are stripped (`<<-`), when the delimiter is
 *   quoted in any part; undefined for a plain delimiter, whose body the shell expands.
 */
function quotedHeredoc(command: string, from: number): { delimiter: string; stripTabs: boolean } | undefined {
  let at = from
  const stripTabs = command[at] === '-'
  if (stripTabs) at += 1
  while (command[at] === ' ' || command[at] === '\t') at += 1
  let delimiter = ''
  let isQuoted = false
  while (at < command.length && !/[\s;&|()<>]/.test(command[at]!)) {
    const ch = command[at]!
    if (ch === "'" || ch === '"') {
      const close = command.indexOf(ch, at + 1)
      if (close === -1) return undefined
      delimiter += command.slice(at + 1, close)
      isQuoted = true
      at = close + 1
    } else if (ch === '\\' && at + 1 < command.length) {
      delimiter += command[at + 1]!
      isQuoted = true
      at += 2
    } else {
      delimiter += ch
      at += 1
    }
  }
  return isQuoted && delimiter !== '' ? { delimiter, stripTabs } : undefined
}

/**
 * Find where the body of a here-document ends.
 *
 * @param command - The command line.
 * @param from - The index of the body's first character.
 * @param heredoc - The delimiter, and whether leading tabs are stripped.
 * @returns The index of the new line that ends the delimiter's line, or of the command's end when the delimiter's
 *   line is the last or is missing: the scan goes on behind it.
 */
function endOfHeredoc(command: string, from: number, heredoc: { delimiter: string; stripTabs: boolean }): number {
  let lineStart = from
  while (lineStart <= command.length) {
    const newline = command.indexOf('\n', lineStart)
    const lineEnd = newline === -1 ? command.length : newline
    const line = command.slice(lineStart, lineEnd)
    if ((heredoc.stripTabs ? line.replace(/^\t+/, '') : line) === heredoc.delimiter) return lineEnd
    if (newline === -1) break
    lineStart = newline + 1
  }
  return command.length
}

/** Words the shell reads before a command without their being its program. */
const SHELL_KEYWORDS: ReadonlySet<string> = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{'])

/** A redirection operator written alone: its target is the next word (`>`, `2>`, `>>`, `<`, `<<`, `<<-`, `&>`). */
const REDIRECTION_ALONE = /^(?:[0-9]*(?:>>|>\||>&|<&|<<<|<<-|<<|<>|>|<)|&>>?)$/

/** A redirection written in one word with its target (`2>/dev/null`, `2>&1`, `>out.txt`, `>|out.txt`, `&>log`). */
const REDIRECTION_WITH_TARGET = /^(?:[0-9]*[<>]|&>)/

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
 * Terminal and the IDE, and those that close the HUD or start it anew (`go`, `start`, `resume`, `end`, `clear`), which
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
  'pause',
  'keycast',
  'layout',
  'focus-chat',
  'go',
  'start',
  'resume',
  'end',
  'clear',
])

/**
 * Programs that run the program named among their own words (`command "$DW" front w-42`, `sudo -u u dw front`,
 * `xargs "$DW" start --name`): the command they run is read off those words ({@link unwrapped}).
 */
const WRAPPERS: ReadonlySet<string> = new Set([
  'sudo',
  'env',
  'command',
  'exec',
  'nohup',
  'time',
  'arch',
  'nice',
  'caffeinate',
  'timeout',
  'gtimeout',
  'xargs',
  'npx',
  'bunx',
  'pnpm',
])

/** Programs that run a text as a command line (`bash -c "dw front w-42"`): what they run is looked for in the text. */
const SHELLS: ReadonlySet<string> = new Set(['eval', 'sh', 'bash', 'zsh'])

/** A word's last path component: the program's name of `/opt/homebrew/bin/agent-desktop`. */
function baseName(word: string): string {
  return word.slice(word.lastIndexOf('/') + 1)
}

/**
 * The command a wrapper runs, read off the wrapper's own words: `command "$DW" front w-42` is `$DW front w-42`.
 *
 * The first word that names `dw` or `agent-desktop` is the program, whatever options of the wrapper stand before
 * it; a wrapper whose words name neither is returned as it is. A quoted sentence is one word, so the name of a
 * test (`pnpm test --grep "dw start && dw front"`) is no command.
 *
 * @param cmd - A simple command.
 * @returns The command the wrapper runs, or `cmd` itself.
 */
function unwrapped(cmd: SimpleCommand): SimpleCommand {
  if (!WRAPPERS.has(baseName(cmd.exe))) return cmd
  // `command -v agent-desktop` asks where a program is: it runs nothing
  if (baseName(cmd.exe) === 'command' && (cmd.firstArg === '-v' || cmd.firstArg === '-V')) return cmd
  const at = cmd.words.findIndex((word) => /^\$\{?DW\}?$/.test(word) || baseName(word) === 'dw' || baseName(word) === 'agent-desktop')
  if (at === -1) return cmd
  const words = cmd.words.slice(at + 1)
  return {
    exe: cmd.words[at]!,
    exeSingleQuoted: false,
    ...(words.length > 0 ? { firstArg: words[0]! } : {}),
    words,
  }
}

/**
 * The texts a simple command hands to a shell to run: the word behind `-c` of `sh`, `bash` or `zsh` (also behind a
 * wrapper: `nice bash -c "…"`), and the words of `eval` put together.
 *
 * @param cmd - A simple command.
 * @returns The texts, none for a command that runs no shell on a text.
 */
function shellTexts(cmd: SimpleCommand): string[] {
  // Only a shell, or a wrapper that may run one, hands a text over: `printf '%s' bash -c "…"` prints its words
  const program = baseName(cmd.exe)
  if (program !== 'eval' && !SHELLS.has(program) && !WRAPPERS.has(program)) return []
  const all = [cmd.exe, ...cmd.words]
  const texts: string[] = []
  for (const [at, word] of all.entries()) {
    const name = baseName(word)
    if (name === 'eval') {
      texts.push(all.slice(at + 1).join(' '))
      break
    }
    if (!SHELLS.has(name)) continue
    // `-c`, also among other letters of one option (`-lc`): the word behind it is the text
    const option = all.findIndex((candidate, index) => index > at && /^-[A-Za-z]*c[A-Za-z]*$/.test(candidate))
    if (option !== -1 && all[option + 1] !== undefined) texts.push(all[option + 1]!)
    break
  }
  return texts
}

/**
 * The simple commands of a command line, each wrapper replaced by the command it runs ({@link unwrapped}), with
 * the commands of every text a shell is given to run (`bash -c "…"`, `eval "…"`) read the same way.
 *
 * @param command - The command line.
 * @param depth - How many shells deep this text stands; a text more than three deep is not read.
 * @returns The commands, a shell's own before those of its text.
 */
function commandsOf(command: string, depth = 0): SimpleCommand[] {
  const commands: SimpleCommand[] = []
  for (const cmd of simpleCommands(command)) {
    commands.push(unwrapped(cmd))
    if (depth >= 3) continue
    for (const text of shellTexts(cmd)) commands.push(...commandsOf(text, depth + 1))
  }
  return commands
}

/** The `dw` commands that begin or end a walkthrough: they wait for a user who types, and no rule holds them. */
const LIFECYCLE_SUBCOMMANDS: ReadonlySet<string> = new Set(['go', 'start', 'resume', 'end', 'clear'])

/**
 * In a command that cannot be read word by word: `dw` by its name or by the manual's `$DW` / `${DW}`, up to its
 * first argument, with the quotes that may close the one and open the other.
 */
const DW_IN_TEXT = `(?:(?:^|[\\s;&|(/"'\`])dw|\\$\\{?DW\\}?)["']?\\s+["']?`

/** Where a `dw` command's name ends in such text: at a blank, at a quote, at what ends a command, or at the text's end. */
const NAME_END = `(?=[\\s;&|)"'\`<>]|$)`

/**
 * In a command that cannot be read word by word: the pattern for text that looks like one of the given `dw`
 * commands, or like `agent-desktop`. `dw` is found by its name or by the manual's `$DW` / `${DW}` (so
 * `command "$DW" front w-42` is found), with the quote that closes it.
 *
 * Called twice below, so that the two patterns are built from one list of commands.
 *
 * @param subcommands - The `dw` commands to find (`note` with `--code` is always among them).
 * @returns The pattern.
 */
function actingText(subcommands: Iterable<string>): RegExp {
  const names = [...subcommands].join('|')
  return new RegExp(`agent-desktop|${DW_IN_TEXT}(?:(?:${names})${NAME_END}|wait-user["']?\\s[^;&|\\n]*--then(?:[\\s="']|$)|note["']?\\s[^;&|\\n]*--code(?:[\\s="']|$))`)
}

/** Text that looks like a command that waits while the user types. */
const ACTING_TEXT = actingText(HELD_SUBCOMMANDS)

/** Text that looks like a command that acts on another app: {@link ACTING_TEXT} without the commands that begin or end a walkthrough. */
const APP_ACTING_TEXT = actingText([...HELD_SUBCOMMANDS].filter((name) => !LIFECYCLE_SUBCOMMANDS.has(name)))

/** Text that looks like `dw go`, `dw start` or `dw resume`, in a command that cannot be read word by word. */
const STARTING_TEXT = new RegExp(`${DW_IN_TEXT}(?:go|start|resume)${NAME_END}`)

/** True when the simple command acts on another app, or closes the HUD or starts it anew. */
function actsOnAnotherApp(cmd: SimpleCommand): boolean {
  if (isAgentDesktopExecutable(cmd)) return true
  if (!isDwExecutable(cmd)) return false
  if (HELD_SUBCOMMANDS.has(cmd.firstArg ?? '')) return true
  // A prepared step can resume the debugger or select code in the IDE on the press.
  if (cmd.firstArg === 'wait-user' && cmd.words.includes('--then')) return true
  // A Note takes no keyboard, except with --code, which marks the lines in the IDE with keys
  return cmd.firstArg === 'note' && cmd.words.some((word) => word === '--code' || word.startsWith('--code='))
}

/**
 * True when what the simple command runs is not in its words: a variable as the program, a shell that is given a
 * text (`bash -c "…"`, `eval "…"`), or a wrapper that runs such a shell (`nice bash -c "…"`).
 */
function runsText(cmd: SimpleCommand): boolean {
  if (isDwExecutable(cmd)) return false
  if (!cmd.exeSingleQuoted && cmd.exe.startsWith('$')) return true
  const name = baseName(cmd.exe)
  if (SHELLS.has(name)) return true
  return WRAPPERS.has(name) && cmd.words.some((word) => SHELLS.has(baseName(word)))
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
 *   `code`, `term`, `debug`, `keycast`, `layout`, `focus-chat`, `go`, `start`, `resume`, `end`, `clear`, or `note` with a
 *   `--code` word
 * - True: the same behind a program that runs the program named among its words (`command "$DW" front w-42`,
 *   `sudo agent-desktop click @e1`)
 * - True: a command whose program cannot be read off its words (`$AD click`, `bash -c "…"`) and whose text names
 *   `agent-desktop` or an acting `dw` command: a click must not slip through while the user types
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
  if (commandsOf(command).some(actsOnAnotherApp)) return true
  return simpleCommands(command).some(runsText) && ACTING_TEXT.test(command)
}

/**
 * True for a shell command that acts on another app: what the rules of a walkthrough must be in force for.
 *
 * Why it exists: the bridges hand the rules of a walkthrough to the agent as a message (issue 101), and a command
 * that acts is held until the request that carries that message was sent. {@link waitsWhileTyping} also holds the
 * commands that begin or end a walkthrough (`dw start`, `dw resume`, `dw end`, `dw clear`): those must run without
 * the rules, or a walkthrough could neither begin nor be closed.
 * Called by the `tool.call` hook of register.ts and by the Antigravity bridge's `PreToolUse`, before a command runs.
 *
 * @param command - The command's text.
 * @returns True for a command {@link waitsWhileTyping} holds for another reason than beginning or ending a walkthrough.
 *
 * @example
 * actsOnAnApp('$DW front w-42')              // true
 * actsOnAnApp('$DW start --name demo')       // false
 * actsOnAnApp('$DW end')                     // false
 * actsOnAnApp('$DW say "次は dw press です"')   // false
 */
export function actsOnAnApp(command: string): boolean {
  const commands = commandsOf(command)
  if (commands.some((cmd) => actsOnAnotherApp(cmd) && !beginsOrEndsAWalkthrough(cmd))) return true
  // A substitution ends the command it stands in, so `dw note "$(cat a.md)" --code …` loses its --code: a Note in
  // a command whose text names --code anywhere is held (one refused call too many costs a second try)
  if (commands.some((cmd) => isDwExecutable(cmd) && cmd.firstArg === 'note') && /--code(?:["'\s=]|$)/.test(command)) return true
  return simpleCommands(command).some(runsText) && APP_ACTING_TEXT.test(command)
}

/**
 * True for a shell command that begins a walkthrough: `dw go`, `dw start` or `dw resume` among its simple commands.
 *
 * Why it exists: the session that runs it becomes the walkthrough's owner inside that call, so a command that acts
 * in the same call is checked before anyone owns the walkthrough. The bridges refuse the two together.
 * Called by the `tool.call` hook of register.ts and by the Antigravity bridge's `PreToolUse`.
 *
 * @param command - The command's text.
 * @returns True when one of its simple commands is `dw go`, `dw start` or `dw resume`, also behind a program that runs the
 *   program named among its words (`command`, `env`, `xargs`), or when a shell is given a text (`bash -c "…"`)
 *   that looks like one of the two.
 *
 * @example
 * startsAWalkthrough('$DW start --name demo && $DW front w-42')          // true
 * startsAWalkthrough('command "$DW" start --name demo && "$DW" front x') // true
 * startsAWalkthrough('$DW say "dw start は済んでいます"')                   // false
 */
export function startsAWalkthrough(command: string): boolean {
  // Asked of every Bash call of every session: a command without either word is not read word by word
  if (!/\b(?:go|start|resume)\b/.test(command)) return false
  if (commandsOf(command).some((cmd) => isDwExecutable(cmd) && (cmd.firstArg === 'go' || cmd.firstArg === 'start' || cmd.firstArg === 'resume'))) {
    return true
  }
  // A program whose command is not in its words (a variable as the program, a shell whose text is not behind
  // -c): the text is looked at, as for a command that acts. A test runner's own argument
  // (`pnpm test --grep "dw start && dw front"`) is no such text
  return simpleCommands(command).some(runsText) && STARTING_TEXT.test(command)
}

/** True when the simple command is `dw start`, `dw resume`, `dw end` or `dw clear`. */
function beginsOrEndsAWalkthrough(cmd: SimpleCommand): boolean {
  return isDwExecutable(cmd) && LIFECYCLE_SUBCOMMANDS.has(cmd.firstArg ?? '')
}
