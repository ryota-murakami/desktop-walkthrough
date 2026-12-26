/**
 * A shell command of a walkthrough, read the way the shell reads it: which program each simple command runs, and
 * with which words.
 *
 * Claude Code's `tool.call` hook needs to know whether the command acts on another app while the user
 * types. Matching the raw text held quoted examples (`dw say "use dw press next"`) and missed programs
 * called by path (`/opt/homebrew/bin/agent-desktop`).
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
  /** The shell can run this command repeatedly in a loop. */
  inLoop?: true
  /** This command redirects stdout or stderr to /dev/null. */
  discardsOutput?: true
}

/** One word of a command as the scanner read it. */
interface Word {
  value: string
  /** True when the whole word was in single quotes. */
  singleQuoted: boolean
  /** True when a quote or a backslash took part in the word. */
  quoted: boolean
  /** True when this word contains an unquoted redirection operator. */
  redirect: boolean
}

/** A substitution that is open (`$(…)`, `<(…)`, a backtick), with the command it stands in as it was read so far. */
interface Substitution {
  /** The surrounding list resumes after the substitution. */
  listStart: number
  /** Nesting in the surrounding command, restored after the substitution. */
  loopDepth: number
  kind: 'paren' | 'backtick'
  /** Placeholder in the enclosing word, including the operator for `$(…)`, `<(…)` and `>(…)`. */
  mark: string
  /** True when the substitution stands inside double quotes (or a here-document's body): they go on behind it. */
  resumeDouble: boolean
  /** How many parentheses are open inside a `$(…)`; the substitution ends when the count is back at zero. */
  parenDepth: number
  /** True for `$((…))` and `((…))`: `<<` in it is a shift, and opens no here-document. */
  arithmetic: boolean
  /** For each `case` that is open inside it, the count of open parentheses it stands at: a `)` there ends a pattern. */
  caseAt: number[]
  tokens: Word[]
  keywordPosition: boolean
  cur: string
  curSingleQuoted: boolean
  curHadOther: boolean
  curQuoted: boolean
  curRedirect: boolean
}

/** Foreground waits and action refusals follow only the input of the command that will receive it. */
interface ShellInput {
  /** Index of the receiving command. A trailing & can remove it before the body arrives. */
  at?: number
  redirected?: boolean
  text?: string
  pipe?: ScannedCommand
}

type ScannedCommand = SimpleCommand & {
  input?: ShellInput
  /** Where its redirections write, quotes taken off: a file, or `&1` for a descriptor. */
  writesTo?: string[]
  /** What it prints goes into the next command. */
  isPiped?: true
  /** Its standard input is a file. */
  readsAFile?: true
}

/** The body of a here-document that the shell passes on as it is, and the command that reads it ({@link proseBodies}). */
interface LiteralBody {
  /** The index of its first character, and the index right behind its last one. */
  range: [number, number]
  reader: ScannedCommand
}

/** A here-document that the line being read has opened: its body begins after the line's end. */
interface Heredoc {
  input?: ShellInput
  /** True inside a loop, an `if`, a group or a function: what the command prints may go on from there. */
  isInGroup: boolean
  otherDescriptor?: boolean
  delimiter: string
  /** True for `<<-`: leading tabs are stripped from the body's lines and from the delimiter's line. */
  stripTabs: boolean
  /** True when the delimiter is quoted in any part: the shell passes the body on as it is. */
  literal: boolean
  /** How many substitutions were open where it was written: its body begins at the end of that command's line. */
  depth: number
}

/** What {@link scanned} read of a command line. */
interface Scanned {
  commands: ScannedCommand[]
  /** True when a single or a double quote was still open at the text's end. */
  endsInsideAQuote: boolean
  /** Where the comments of the line stand: for each, the index of its `#` and the index right behind it. */
  comments: Array<[number, number]>
  /** The bodies behind a quoted delimiter, of commands that stand in no substitution and no group. Read with the scope `all`. */
  literalBodies: LiteralBody[]
}

/**
 * Split a shell command into its simple commands, respecting single quotes, double quotes, `$'…'` strings,
 * backslash escapes, comments, `$(...)`, `<(...)` and backtick substitutions. The program of a simple command is
 * its first word that is not a `VAR=value` assignment, a redirection (`2>/dev/null cmd`, `> out cmd`) or a word
 * the shell reads before a command (`then cmd`, `do cmd`, `! cmd`, `{ cmd`).
 *
 * A substitution is read by itself and does not end the command it stands in: the word that holds it has `$(…)`
 * in its place (what the substitution puts there is known at run time only), and the words behind it stay with
 * that command, so `dw note "$(cat a.md)" --code a.ts:3` is one `dw note` with its `--code`, and
 * `"$(git rev-parse --show-toplevel)/scripts/dw" front w-42` is the `dw` it names.
 *
 * The body of a here-document is no command line. With a quoted delimiter (`<<'EOF'`, `<<"EOF"`, `<<\EOF`) the
 * shell passes it on as it is, and all of it is skipped. With a plain delimiter (`<<EOF`) the shell expands it:
 * only its `$(…)` and backtick substitutions are read. A file or a commit message that only names commands is
 * none, and an apostrophe in such a text, or in a comment, opens no quote.
 *
 * What it does not read: a here-document with a plain delimiter whose delimiter's line is missing is taken for
 * no here-document, so its lines are read as commands; and a program made at run time (`eval "$x"`, an alias, a
 * function, a script file) is not followed.
 *
 * @param command - The command line as the agent wrote it.
 * @returns The simple commands; a substitution's commands come before the command that holds it.
 *
 * @example
 * simpleCommands('cd a && "$DW" say "use dw press"')
 * // [{ exe: 'cd', … }, { exe: '$DW', firstArg: 'say', words: ['say', 'use dw press'], … }]
 */
export function simpleCommands(command: string): SimpleCommand[] {
  return scanned(command).commands
}

/**
 * Read a command line ({@link simpleCommands}), and say whether the text ended inside a quote.
 *
 * Why the second: the shell refuses a line that ends inside a quote, so such a line either does not run, or this
 * reader took a quote where the shell takes none, and what stands behind it was not read as commands. The caller
 * then looks at the text itself ({@link matchesCommand}).
 *
 * @param command - The command line as the agent wrote it, or the body of a here-document.
 * @param scope - Bridge decisions read known program paths in parameter defaults. Only waits ignore background jobs.
 * @param isBody - True for the body of a here-document with a plain delimiter: the shell expands it like a text
 *   in double quotes in which a double quote is a character like any other, so only its substitutions hold
 *   commands.
 * @param loopDepth - Inherit a surrounding loop when scanning substitutions in a here-document.
 * @returns The simple commands, and whether a quote was still open at the text's end.
 */
function scanned(command: string, scope?: 'all' | 'foreground' | 'fallback', isBody = false, loopDepth = 0): Scanned {
  // Only the two decisions without a text fallback follow literal scripts and group redirects.
  const followInput = scope === 'all' || scope === 'foreground'
  const result: ScannedCommand[] = []
  // Tokens survive nested substitutions and identify which command owns a redirection.
  const inputs = new Map<Word[], ShellInput>()
  // A trailing & backgrounds the entire list joined by pipelines, && or ||.
  let listStart = 0
  let tokens: Word[] = []
  let keywordPosition = true
  let cur = ''
  let hasToken = false
  let curSingleQuoted = false
  let curHadOther = false
  // A keyword and a redirection count only where the shell would read them as such.
  let curQuoted = false
  let curRedirect = false
  let curEndsPlain = false
  let inSingle = false
  let inDouble = isBody
  let bodyEndsInsideAQuote = false
  const substitutions: Substitution[] = []
  let heredocs: Heredoc[] = []
  const comments: Array<[number, number]> = []
  const literalBodies: LiteralBody[] = []
  const missingFrom = new Map<string, number>()
  // Bound repeated searches for malformed input. Each miss scans to the end of the command.
  let failedLooks = 0
  // A trailing redirect applies to the commands inside the group.
  const groups: { end: string; first: number; listStart: number; depth: number; forHeader?: Word[] }[] = []
  let closedGroup: number | undefined

  /** Match a loop or group's closer only in its own shell, never across a substitution. */
  const closeGroup = (end: string): void => {
    const group = groups.at(-1)
    if (group?.end !== end || group.depth !== substitutions.length) return
    groups.pop()
    closedGroup = group.first
    listStart = group.listStart
    if (end === 'done') loopDepth -= 1
  }

  const flushToken = (): void => {
    if (!hasToken) return
    // Only a reserved word in command position opens or closes a loop. In particular, dw say done does not.
    if (
      !curQuoted &&
      (/^(?:for|while|until|done|[{}])$/.test(cur) || (followInput && /^(?:if|fi|case|esac)$/.test(cur))) &&
      keywordPosition
    ) {
      if (cur === 'done' || cur === '}' || cur === 'fi' || cur === 'esac') closeGroup(cur)
      else {
        const end = cur === '{' ? '}' : cur === 'if' ? 'fi' : cur === 'case' ? 'esac' : 'done'
        if (end === 'done') loopDepth += 1
        groups.push({
          end,
          first: result.length,
          listStart,
          depth: substitutions.length,
          ...(cur === 'for' ? { forHeader: tokens } : {}),
        })
        listStart = result.length
      }
    }
    // Track the prefix once. Nested groups can put thousands of openers before the first program.
    keywordPosition = keywordPosition && !curQuoted && (cur === 'time' || SHELL_KEYWORDS.has(cur))
    tokens.push({
      value: cur,
      singleQuoted: curSingleQuoted && !curHadOther,
      quoted: curQuoted,
      redirect: curRedirect,
    })
    cur = ''
    hasToken = false
    curSingleQuoted = false
    curHadOther = false
    curQuoted = false
    curRedirect = false
    curEndsPlain = false
  }

  const flushCommand = (): void => {
    flushToken()
    const discardsOutput = discardsShellOutput(tokens)
    if (closedGroup !== undefined && discardsOutput) {
      for (let at = closedGroup; at < result.length; at += 1) result[at]!.discardsOutput = true
    }
    closedGroup = undefined
    // The program is the first word that is not an environment assignment (VAR=val), a redirection, or a word
    // the shell reads before a command
    let idx = 0
    while (idx < tokens.length) {
      const tok = tokens[idx]!
      if (!tok.singleQuoted && ASSIGNMENT.test(tok.value)) {
        idx += 1
        continue
      }
      if (!tok.quoted && SHELL_KEYWORDS.has(tok.value)) {
        idx += 1
        continue
      }
      // `function f { cmd; }`: the word and the function's name stand before the first command of its body
      if (!tok.quoted && tok.value === 'function') {
        idx += 2
        continue
      }
      // `> out cmd`: the operator alone takes the next word as its target
      if (!tok.quoted && REDIRECTION_ALONE.test(tok.value)) {
        idx += 2
        continue
      }
      // `2>/dev/null cmd`, `2>&1 cmd`: the operator and its target in one word
      if (tok.redirect && REDIRECTION_WITH_TARGET.test(tok.value)) {
        idx += 1
        continue
      }
      break
    }
    const exeTok = tokens[idx]
    if (exeTok) {
      const top = substitutions[substitutions.length - 1]
      if (top?.kind === 'paren' && !exeTok.quoted) {
        // `esac` ends the `case` that is open at this depth of the substitution: a `)` there closes again
        if (exeTok.value === 'esac' && top.caseAt[top.caseAt.length - 1] === top.parenDepth) top.caseAt.pop()
        // `case x in`: until its `esac`, a `)` at this depth ends a pattern, also one on a later line
        if (exeTok.value === 'case' && tokens.some((tok, at) => at > idx && !tok.quoted && tok.value === 'in')) {
          top.caseAt.push(top.parenDepth)
        }
      }
      // The words the program gets: the shell takes a redirection out wherever it stands (`dw 2>/dev/null front w-42`)
      const words: string[] = []
      for (let at = idx + 1; at < tokens.length; at += 1) {
        const tok = tokens[at]!
        if (!tok.quoted && REDIRECTION_ALONE.test(tok.value)) {
          at += 1
          continue
        }
        if (tok.redirect && REDIRECTION_WITH_TARGET.test(tok.value)) continue
        words.push(tok.value)
      }
      let input = inputs.get(tokens)
      if (followInput) {
        // The last stdin redirect overrides a pipeline or earlier here-document.
        const at = tokens.findLastIndex((word) => word.redirect && /^0?</.test(word.value))
        const stdin = tokens[at]
        if (stdin && /^0?<<</.test(stdin.value)) {
          // A here string is one word. A quoted empty word can sit right against the operator.
          input ??= {}
          const separate = !stdin.quoted && REDIRECTION_ALONE.test(stdin.value)
          input.text = separate ? (tokens[at + 1]?.value ?? '') : stdin.value.replace(/^0?<<</, '')
        }
        if (input) {
          input.at = result.length
          input.redirected = !!stdin && !/^0?<<(?!<)/.test(stdin.value)
        }
      }
      result.push({
        ...(input ? { input } : {}),
        ...(followInput ? { writesTo: redirectionTargets(tokens) } : {}),
        ...(followInput && tokens.some((token) => token.redirect && /^0?<(?!<)/.test(token.value))
          ? { readsAFile: true }
          : {}),
        exe: exeTok.value,
        exeSingleQuoted: exeTok.singleQuoted,
        ...(loopDepth > 0 ? { inLoop: true } : {}),
        ...(discardsOutput ? { discardsOutput: true } : {}),
        ...(words.length > 0 ? { firstArg: words[0]! } : {}),
        words,
      })
    }
    tokens = []
    keywordPosition = true
  }

  /** Begin a substitution: the command read so far is kept, and the substitution's commands are read by themselves. */
  const openSubstitution = (kind: Substitution['kind'], mark: string, resumeDouble: boolean, arithmetic = false): void => {
    substitutions.push({
      listStart,
      loopDepth,
      kind,
      mark,
      resumeDouble,
      parenDepth: 1,
      arithmetic,
      caseAt: [],
      tokens,
      keywordPosition,
      cur,
      curSingleQuoted,
      curHadOther,
      curQuoted,
      curRedirect,
    })
    // The shell expands a for list once, before the first iteration. Outer loops still repeat it.
    if (groups.at(-1)?.forHeader === tokens) loopDepth -= 1
    listStart = result.length
    tokens = []
    keywordPosition = true
    cur = ''
    hasToken = false
    curSingleQuoted = false
    curHadOther = false
    curQuoted = false
    curRedirect = false
    curEndsPlain = false
    inDouble = false
  }

  /** End the innermost substitution: its last command is done, and the word it stands in goes on behind it. */
  const closeSubstitution = (): void => {
    flushCommand()
    const frame = substitutions.pop()!
    loopDepth = frame.loopDepth
    listStart = frame.listStart
    // A here-document that was opened inside it and never got its body goes with it
    heredocs = heredocs.filter((heredoc) => heredoc.depth <= substitutions.length)
    tokens = frame.tokens
    keywordPosition = frame.keywordPosition
    cur = frame.cur + frame.mark
    curRedirect = frame.curRedirect
    hasToken = true
    curSingleQuoted = frame.curSingleQuoted
    curHadOther = true
    curQuoted = frame.curQuoted
    curEndsPlain = false
    inDouble = frame.resumeDouble
  }

  /** A backtick ends the backtick substitution that is open, or begins one. */
  const backtick = (insideDouble: boolean): void => {
    if (substitutions[substitutions.length - 1]?.kind === 'backtick') closeSubstitution()
    else openSubstitution('backtick', '$(…)', insideDouble)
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
    // Read a complete path default before stripping quotes. Escaped and single-quoted dollars never reach here.
    // Keep the ordinary argument checks, including after a wrapper. A directory such as ${ROOT:-/opt}/bin
    // still leaves the program name to the scanner.
    if (scope && !cur && ch === '$' && command[i + 1] === '{') {
      const path = /\$\{[A-Za-z_][A-Za-z0-9_]*:?-([^{}"'\x60\\;&|<>()]+)\}(?=["'\s;&|<>)]|$)/y
      path.lastIndex = i
      const fallback = path.exec(command)?.[1]
      if (fallback && (namesDw(fallback) || namesAgentDesktop(fallback))) {
        cur = fallback
        hasToken = true
        curHadOther = true
        curEndsPlain = false
        i = path.lastIndex - 1
        continue
      }
    }
    if (inDouble) {
      // In a here-document's body a double quote is a character like any other
      if (ch === '"' && !(isBody && substitutions.length === 0)) {
        inDouble = false
      } else if (ch === '`') {
        // A backtick substitution inside double quotes: its command is read by itself, then the quotes go on
        backtick(true)
      } else if (ch === '\\' && i + 1 < command.length) {
        i += 1
        // A backslash before a newline joins the two lines: the shell drops both
        if (command[i] !== '\n') {
          // Double quotes preserve escapes such as \n for printf to read.
          if (followInput && !/["$`\\]/.test(command[i]!)) cur += '\\'
          cur += command[i]!
          hasToken = true
          curHadOther = true
          curEndsPlain = false
        }
      } else if (ch === '$' && command[i + 1] === '(') {
        openSubstitution('paren', '$(…)', true, command[i + 2] === '(')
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
      backtick(false)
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
    // `# …` where a word would begin: a comment to the line's end. An apostrophe in it opens no quote
    if (ch === '#' && !hasToken) {
      const newline = command.indexOf('\n', i)
      let end = newline === -1 ? command.length : newline
      // The shell takes a backtick substitution's text up to its closing backtick first: a comment in it ends there
      if (substitutions.some((frame) => frame.kind === 'backtick')) {
        const closing = command.indexOf('`', i)
        if (closing !== -1 && closing < end) end = closing
      }
      comments.push([i, end])
      i = end - 1
      continue
    }
    // `$'It\'s'`, `$'a\nb'`: a string in which a backslash keeps a quote inside and writes a new line
    if (ch === '$' && command[i + 1] === "'") {
      const string = ansiCString(command, i + 2)
      cur += string.value
      hasToken = true
      curHadOther = true
      curQuoted = true
      curEndsPlain = false
      i = string.end
      continue
    }
    if (ch === '$' && command[i + 1] === '(') {
      openSubstitution('paren', '$(…)', false, command[i + 2] === '(')
      i += 1
      continue
    }
    // The generated path is an argument unless a separate redirect consumes it.
    if ((ch === '<' || ch === '>') && command[i + 1] === '(') {
      openSubstitution('paren', ch + '(…)', false)
      i += 1
      continue
    }
    if (ch === '(') {
      // `((x << 2))`, `if ((x << 2)); then`: arithmetic, in which `<<` opens no here-document
      if (!hasToken && command[i + 1] === '(') {
        openSubstitution('paren', '', false, true)
        continue
      }
      const top = substitutions[substitutions.length - 1]
      if (top?.kind === 'paren') top.parenDepth += 1
      flushCommand()
      groups.push({ end: ')', first: result.length, listStart, depth: substitutions.length })
      listStart = result.length
      continue
    }
    if (ch === ')') {
      flushToken()
      const top = substitutions[substitutions.length - 1]
      if (top?.kind === 'paren') {
        flushCommand()
        // `$(case x in a) …;; esac)`: the parenthesis behind a pattern does not end the substitution
        if (top.caseAt[top.caseAt.length - 1] === top.parenDepth) continue
        top.parenDepth -= 1
        if (top.parenDepth === 0) closeSubstitution()
        else closeGroup(')')
        continue
      }
      flushCommand()
      closeGroup(')')
      continue
    }
    // `2>&1`, `>&2`, `&>file`: this `&` belongs to a redirection and ends no command
    if (ch === '&' && ((curEndsPlain && /[<>]$/.test(cur)) || command[i + 1] === '>')) {
      // `front&>/dev/null`: the redirection ends the word it is written against
      if (hasToken && !(curEndsPlain && /[<>]$/.test(cur))) flushToken()
      curRedirect = true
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
    // `<<EOF`, `<<'EOF'`, `<<-"EOF"`, `<< \EOF`: a here-document. Its body is noted here and passed over at the
    // end of this command's line; the operator and its word are read on as the redirection they are
    if (
      ch === '<' &&
      command[i + 1] === '<' &&
      command[i + 2] !== '<' &&
      command[i - 1] !== '<' &&
      !substitutions.some((frame) => frame.arithmetic)
    ) {
      const opened = heredocAt(command, i + 2)
      if (opened !== undefined) {
        const input = followInput ? (inputs.get(tokens) ?? {}) : undefined
        if (input) inputs.set(tokens, input)
        const otherDescriptor = !curQuoted && /^[1-9]\d*$/.test(cur)
        const isInGroup = groups.length > 0
        heredocs.push({ ...opened, ...(input ? { input } : {}), isInGroup, otherDescriptor, depth: substitutions.length })
      }
    }
    if (ch === ';' || ch === '&' || ch === '|' || ch === '\n') {
      const endsList = ch === ';' || (ch === '\n' && (hasToken || tokens.length > 0 || closedGroup !== undefined))
      const before = result.length
      const previous = tokens
      // A newline after a pipe can start here-document bodies before the receiving command.
      // Keep its empty token list so the next word still has the pipe's input.
      if (ch !== '\n' || endsList) flushCommand()
      if (followInput) {
        // Only an actual pipe supplies the next command. A redirect can take stdout elsewhere.
        const pipe = result.at(-1)
        if (ch === '|' && command[i + 1] !== '|' && pipe && result.length > before) pipe.isPiped = true
        if (
          ch === '|' &&
          command[i + 1] !== '|' &&
          pipe &&
          result.length > before &&
          !previous.some((word) => word.redirect && /^(?:1?>|&>)/.test(word.value))
        ) {
          inputs.set(tokens, { pipe })
        }
      }
      // Keep |& and && together. Only the wait check drops background jobs.
      if (followInput && (ch === '&' || ch === '|') && command[i + 1] === '&') i += 1
      else if (scope === 'foreground') {
        if (ch === '&') result.splice(listStart)
        else if (endsList) listStart = result.length
      }
      // The bodies of this command's here-documents follow one another: each ends with the line that holds its
      // delimiter alone. A new line inside a substitution is not the end of the line of the command around it
      const due = ch === '\n' ? heredocs.filter((heredoc) => heredoc.depth === substitutions.length) : []
      if (due.length > 0) {
        heredocs = heredocs.filter((heredoc) => heredoc.depth !== substitutions.length)
        for (const heredoc of due) {
          const key = `${heredoc.stripTabs ? '-' : ''}${heredoc.delimiter}`
          const knownMissingFrom = heredoc.literal ? undefined : missingFrom.get(key)
          const isKnownMissing =
            !heredoc.literal && ((knownMissingFrom !== undefined && i + 1 >= knownMissingFrom) || failedLooks >= 64)
          const body = isKnownMissing ? undefined : bodyOfHeredoc(command, i + 1, heredoc)
          if (body === undefined) {
            if (!isKnownMissing) {
              failedLooks += 1
              missingFrom.set(key, i + 1)
            }
            break
          }
          // A backgrounded command is already gone. Its expansions cannot hold up the foreground.
          const input = heredoc.input
          if (input?.at !== undefined && result[input.at]?.input !== input) {
            i = body.resume
            continue
          }
          if (input && !input.redirected && !heredoc.otherDescriptor) input.text = command.slice(i + 1, body.end)
          const reader = input?.at === undefined ? undefined : result[input.at]
          // A body whose delimiter never comes may be a misread one: what stands there is looked at
          const isWhole = heredoc.literal && body.end < body.resume
          if (reader && isWhole && heredoc.depth === 0 && !heredoc.isInGroup) {
            literalBodies.push({ range: [i + 1, body.end], reader })
          }
          // The shell expands a body behind a plain delimiter: what it runs there are the substitutions
          if (!heredoc.literal) {
            const inBody = scanned(command.slice(i + 1, body.end), scope, true, loopDepth)
            for (const inner of inBody.commands) result.push(inner)
            if (inBody.endsInsideAQuote) bodyEndsInsideAQuote = true
            for (const [from, to] of inBody.comments) comments.push([i + 1 + from, i + 1 + to])
          }
          i = body.resume
        }
        // A background job on the following line cannot discard the preceding body's substitutions.
        if (scope === 'foreground' && endsList) listStart = result.length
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
    if (ch === '>' || ch === '<') curRedirect = true
    cur += ch
    hasToken = true
    curHadOther = true
    curEndsPlain = true
  }
  const endsInsideAQuote = bodyEndsInsideAQuote || inSingle || (inDouble && !(isBody && substitutions.length === 0))
  // A substitution that is never closed still stands in a command: that command is read to the text's end
  while (substitutions.length > 0) closeSubstitution()
  // What is left of a body is its text, which is no command
  if (!isBody) flushCommand()
  return { commands: result, endsInsideAQuote, comments, literalBodies }
}

/** What a backslash and a letter stand for in a `$'…'` string. */
const ANSI_C_ESCAPES: Readonly<Record<string, string>> = {
  n: '\n',
  t: '\t',
  r: '\r',
  a: '\x07',
  b: '\b',
  e: '\x1b',
  E: '\x1b',
  f: '\f',
  v: '\v',
}

/**
 * Read a `$'…'` string as the shell does: `\n` is a new line (so `bash -c $'set -e\nagent-desktop click @e1'`
 * has two commands), `\'` a quote that stays inside, `\x41`, `\101` and `\u0041` the character they name.
 *
 * @param command - The command line.
 * @param from - The index right behind `$'`.
 * @returns The string's text, and the index of the quote that closes it (the command's end when none does).
 */
function ansiCString(command: string, from: number): { value: string; end: number } {
  let value = ''
  let at = from
  while (at < command.length && command[at] !== "'") {
    if (command[at] !== '\\' || at + 1 >= command.length) {
      value += command[at]!
      at += 1
      continue
    }
    const rest = command.slice(at + 1, at + 10)
    const coded = /^(?:x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3}))/.exec(rest)
    if (coded) {
      const point = Number.parseInt(coded[1] ?? coded[2] ?? coded[3] ?? coded[4]!, coded[4] === undefined ? 16 : 8)
      value += point <= 0x10ffff ? String.fromCodePoint(point) : ''
      at += 1 + coded[0].length
    } else if (rest[0] === 'c' && rest.length > 1) {
      at += 3
    } else {
      value += ANSI_C_ESCAPES[rest[0]!] ?? rest[0]!
      at += 2
    }
  }
  return { value, end: at }
}

/**
 * Read the delimiter of a here-document, and say whether the shell takes its body as it is.
 *
 * @param command - The command line.
 * @param from - The index right behind `<<`.
 * @returns The delimiter (quotes taken off), whether leading tabs are stripped (`<<-`), and whether the delimiter
 *   is quoted in any part (the shell then passes the body on as it is); undefined when no delimiter follows.
 */
function heredocAt(
  command: string,
  from: number,
): Pick<Heredoc, 'delimiter' | 'stripTabs' | 'literal'> | undefined {
  let at = from
  const stripTabs = command[at] === '-'
  if (stripTabs) at += 1
  while (command[at] === ' ' || command[at] === '\t') at += 1
  let delimiter = ''
  let literal = false
  while (at < command.length && !/[\s;&|()<>]/.test(command[at]!)) {
    const ch = command[at]!
    if (ch === '$' && command[at + 1] === "'") {
      // Decode the same delimiter the shell will look for, including $'EOF'.
      const string = ansiCString(command, at + 2)
      if (string.end === command.length) return undefined
      delimiter += string.value
      literal = true
      at = string.end + 1
    } else if (ch === "'" || ch === '"') {
      const close = command.indexOf(ch, at + 1)
      if (close === -1) return undefined
      delimiter += command.slice(at + 1, close)
      literal = true
      at = close + 1
    } else if (ch === '\\' && at + 1 < command.length) {
      delimiter += command[at + 1]!
      literal = true
      at += 2
    } else {
      delimiter += ch
      at += 1
    }
  }
  // Two empty quotes name a blank line. Only a missing word means there is no delimiter.
  return delimiter === '' && !literal ? undefined : { delimiter, stripTabs, literal }
}

/** True when a line ends with a backslash that joins it to the next line: an odd count of them. */
function endsWithAJoiningBackslash(line: string): boolean {
  let count = 0
  for (let at = line.length - 1; at >= 0 && line[at] === '\\'; at -= 1) count += 1
  return count % 2 === 1
}

/**
 * Find the body of a here-document.
 *
 * @param command - The command line.
 * @param from - The index of the body's first character.
 * @param heredoc - The delimiter, whether leading tabs are stripped, and whether the body is taken as it is.
 * @returns `end`: the index where the delimiter's line begins (the body's end); `resume`: the index of the new
 *   line that ends the delimiter's line, or of the command's end: the scan goes on behind it. When no line holds
 *   the delimiter: for a quoted delimiter the rest of the command is the body, as the shell takes it; for a plain
 *   one undefined, since `<<` then was most likely no here-document.
 */
function bodyOfHeredoc(command: string, from: number, heredoc: Omit<Heredoc, 'depth'>): { end: number; resume: number } | undefined {
  /** The index of the new line that ends the line which begins at `start`, or the command's length. */
  const endOfLine = (start: number): number => {
    const newline = command.indexOf('\n', start)
    return newline === -1 ? command.length : newline
  }
  let lineStart = from
  while (lineStart <= command.length) {
    let lineEnd = endOfLine(lineStart)
    let line = command.slice(lineStart, lineEnd)
    // Behind a plain delimiter the shell joins a line that ends with a backslash to the next one before it
    // looks for the delimiter (`EO\` and `F` on two lines are the delimiter EOF)
    if (!heredoc.literal && lineEnd < command.length && endsWithAJoiningBackslash(line)) {
      // Combine each physical line once, even when many consecutive lines end in a backslash.
      const parts = []
      do {
        parts.push(line.slice(0, -1))
        const nextEnd = endOfLine(lineEnd + 1)
        line = command.slice(lineEnd + 1, nextEnd)
        lineEnd = nextEnd
      } while (lineEnd < command.length && endsWithAJoiningBackslash(line))
      line = parts.join('') + line
    }
    if ((heredoc.stripTabs ? line.replace(/^\t+/, '') : line) === heredoc.delimiter) return { end: lineStart, resume: lineEnd }
    if (lineEnd >= command.length) break
    lineStart = lineEnd + 1
  }
  return heredoc.literal ? { end: command.length, resume: command.length } : undefined
}

/** A variable assignment before a shell command or the program given to env. */
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

/** Words the shell reads before a command without their being its program. */
const SHELL_KEYWORDS: ReadonlySet<string> = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', 'coproc'])

/** A redirection operator written alone: its target is the next word (`>`, `2>`, `>>`, `<`, `<<`, `<<-`, `&>`). */
const REDIRECTION_ALONE = /^(?:[0-9]*(?:>>|>\||>&|<&|<<<|<<-|<<|<>|>|<)|&>>?)$/

/** A redirection written in one word with its target (`2>/dev/null`, `2>&1`, `>out.txt`, `>|out.txt`, `&>log`). */
const REDIRECTION_WITH_TARGET = /^(?:[0-9]*[<>]|&>)/

/**
 * Detect a direct stdout or stderr discard while the scanner still has the redirection words.
 * A quoted operator is text. The target itself may be quoted, joined to the operator or a separate word.
 */
function discardsShellOutput(tokens: Word[]): boolean {
  // A copied descriptor keeps its destination even if a later redirect changes the original.
  const discarded = new Set<number>()
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at]!
    if (!token.redirect) continue
    const redirect = /^(\d*)(>>|>\||>&|>|<&|&>>?)/.exec(token.value)
    if (!redirect) continue
    const [, descriptor, operator] = redirect
    const target = !token.quoted && token.value === redirect[0] ? tokens[++at]?.value : token.value.slice(redirect[0].length)
    if (!target) continue
    const copy = (operator === '>&' || operator === '<&') && /^\d+-?$/.test(target)
    const source = copy ? Number.parseInt(target, 10) : undefined
    const drops = source === undefined ? target === '/dev/null' : discarded.has(source)
    // Bash's &>, &>> and >&file write both streams. >&2 duplicates stderr onto stdout.
    const both = operator === '&>' || operator === '&>>' || (operator === '>&' && !descriptor && !copy && target !== '-')
    const fd = descriptor ? Number(descriptor) : operator === '<&' ? 0 : 1
    for (const output of both ? [1, 2] : [fd]) {
      if (drops) discarded.add(output)
      else discarded.delete(output)
    }
    if (source !== undefined && target.endsWith('-')) discarded.delete(source)
  }
  return discarded.has(1) || discarded.has(2)
}

/** A word's last path component: the program's name of `/opt/homebrew/bin/agent-desktop`. */
function baseName(word: string): string {
  return word.slice(word.lastIndexOf('/') + 1)
}

/** True when a word names `dw`: by its name, by its path, or by the manual's `$DW` / `${DW}`. */
function namesDw(word: string): boolean {
  return /^\$\{?DW\}?$/.test(word) || baseName(word) === 'dw'
}

/** True when a word names `agent-desktop`: by its name or its path, also with a version (`npx agent-desktop@1.4.1`). */
function namesAgentDesktop(word: string): boolean {
  return /^agent-desktop(?:@[A-Za-z0-9._-]+)?$/.test(baseName(word))
}

/** True when the program's word runs `dw`: by its name, by its path, or by the manual's `$DW` / `${DW}`. */
function isDwExecutable(cmd: SimpleCommand): boolean {
  if (cmd.exeSingleQuoted) return baseName(cmd.exe) === 'dw'
  return namesDw(cmd.exe)
}

/** True when the program's word runs `agent-desktop`, by its name or by its path. */
function isAgentDesktopExecutable(cmd: SimpleCommand): boolean {
  return namesAgentDesktop(cmd.exe)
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

/** The words of a package runner that stand before the program it runs (`pnpm exec dw front`, `pnpm dlx agent-desktop`). */
const RUNNER_WORDS: ReadonlySet<string> = new Set(['exec', 'dlx'])

/** True when a word names a program this reader knows: `dw`, `agent-desktop`, a shell, or a wrapper. */
function namesAKnownProgram(word: string): boolean {
  const name = baseName(word)
  return namesDw(word) || namesAgentDesktop(word) || SHELLS.has(name) || WRAPPERS.has(name)
}

/**
 * What a program's word looks like: a name (`printf`, `git-lfs`), a path (`/usr/bin/env`, `./run.sh`, `~/bin/x`),
 * or a variable or a substitution (`$AD`, `$(…)/bin/x`). `VAR=value`, a time (`.5s`, `10`), a brace and a format
 * are none.
 */
const LOOKS_LIKE_A_PROGRAM = /^(?:[A-Za-z_][A-Za-z0-9_.+-]*|(?:\.{1,2}|~)?\/.+|\$.*)$/

/**
 * Which of a wrapper's words is the program it runs.
 *
 * The words before the program are the wrapper's own: its options (`-u`), what may be an option's value (the word
 * right behind an option: `sudo -u me`), a package runner's `exec` or `dlx`, and what cannot be a program's name:
 * `VAR=value` (`env LANG=C`), a number or a time (`timeout 5`, `timeout .5s`), a brace or a word the shell reads
 * before a command (`time { …; }`, `time while …`). The first other word is the program. A word that names a
 * program this reader knows is the program also right behind an option (`sudo -E bash -c …`,
 * `caffeinate -i dw front`): no such command is passed over as an option's value.
 *
 * @param wrapper - The wrapper's name.
 * @param words - The wrapper's words.
 * @returns The index of the program's word, or -1 when the wrapper runs none of its words.
 */
function wrappedProgramAt(wrapper: string, words: string[]): number {
  let behindOption = false
  for (const [at, word] of words.entries()) {
    // In env DW=/repo/scripts/dw printf ok the assignment names a path, and printf runs.
    if (wrapper === 'env' && ASSIGNMENT.test(word)) {
      behindOption = false
      continue
    }
    if (namesAKnownProgram(word)) return at
    if (word.startsWith('-')) {
      // A switch with no value leaves the next word as the program, even when that word is printf.
      behindOption = !(
        word === '--' ||
        word.includes('=') ||
        wrapper === 'command' ||
        (wrapper === 'env' && /^-[0iv]+$/.test(word)) ||
        (wrapper === 'sudo' && word === '-E')
      )
      continue
    }
    const wasBehindOption = behindOption
    behindOption = false
    if (wasBehindOption) continue
    if ((wrapper === 'pnpm' || wrapper === 'npx' || wrapper === 'bunx') && RUNNER_WORDS.has(word)) continue
    if (SHELL_KEYWORDS.has(word) || !LOOKS_LIKE_A_PROGRAM.test(word)) continue
    return at
  }
  return -1
}

/**
 * The command a wrapper runs, read off the wrapper's own words: `command "$DW" front w-42` is `$DW front w-42`,
 * `sudo -u me env LANG=C dw front w-42` is `dw front w-42`, and `env printf '%s\n' dw front` is the `printf` it is.
 *
 * A quoted sentence is one word, so the name of a test (`pnpm test --grep "dw start && dw front"`) is no command.
 *
 * @param cmd - A simple command.
 * @param depth - How many wrappers deep this command stands; more than five are not followed.
 * @returns The command the wrapper runs, or `cmd` itself when it is no wrapper or runs none of its words.
 */
function unwrapped(cmd: SimpleCommand, depth = 0): SimpleCommand {
  const wrapper = baseName(cmd.exe)
  if (!WRAPPERS.has(wrapper) || depth > 5) return cmd
  // `command -v agent-desktop` asks where a program is: it runs nothing
  if (wrapper === 'command' && (cmd.firstArg === '-v' || cmd.firstArg === '-V')) return cmd
  const at = wrappedProgramAt(wrapper, cmd.words)
  if (wrapper === 'env') {
    // `env -S "dw front w-42" x`: env splits the text into the command's first words, and the words behind it
    // are passed on as they are
    const split = envSplit(cmd.words, at)
    const first = split === undefined ? undefined : simpleCommands(split.text)[0]
    if (split !== undefined && first === undefined) return cmd
    if (split !== undefined && first !== undefined) {
      const splitWords = [...first.words, ...split.rest]
      return unwrapped(
        { exe: first.exe, exeSingleQuoted: false, ...(splitWords.length > 0 ? { firstArg: splitWords[0]! } : {}), words: splitWords },
        depth + 1,
      )
    }
  }
  if (at === -1) return cmd
  return unwrapped(commandAt(cmd, at), depth + 1)
}

/** Read only the program and arguments a wrapper or shell passes to a script, leaving out its own options. */
function commandAt(cmd: SimpleCommand, at: number): SimpleCommand {
  const words = cmd.words.slice(at + 1)
  return {
    exe: cmd.words[at]!,
    exeSingleQuoted: false,
    ...(words.length > 0 ? { firstArg: words[0]! } : {}),
    words,
  }
}

/**
 * The text `env -S` splits into a command, and the words behind it.
 *
 * @param words - env's words.
 * @param programAt - The index of the word env would run without `-S` ({@link wrappedProgramAt}), or -1: `-S` counts
 *   only before it, among env's own options (`env agent-desktop type '-Save as draft'` has none).
 * @returns The text and the words behind it; undefined when `-S` is not among env's options.
 */
function envSplit(words: string[], programAt: number): { text: string; rest: string[] } | undefined {
  const ownWords = programAt === -1 ? words.length : programAt
  for (let at = 0; at < ownWords; at += 1) {
    const word = words[at]!
    const joined = /^(?:-S|--split-string=)(.+)$/.exec(word)
    if (joined) return { text: joined[1]!, rest: words.slice(at + 1) }
    if ((word === '-S' || word === '--split-string') && words[at + 1] !== undefined) {
      return { text: words[at + 1]!, rest: words.slice(at + 2) }
    }
  }
  return undefined
}

/**
 * What a command hands to a shell to run: the first word behind the options of `sh`, `bash` or `zsh` when `-c`
 * is among them (also among other letters of one option: `-lc`), and the words of `eval` put together.
 *
 * The options are read as the shell reads them: `-o` and `-O` take the next word. Without `-c` the shell reads a
 * file or its input, and with `-s` it may read its input besides.
 *
 * @param run - A simple command, its wrappers taken off ({@link unwrapped}).
 * @param requireExecution - A wait or action requires execution. A shell with -n only checks syntax.
 * @returns `texts`: the texts (none for a command that is no shell); `readsMore`: true for a shell that reads a
 *   file or its input. fileAt points to the script when the shell reads a file.
 */
function shellTexts(run: SimpleCommand, requireExecution: boolean): { texts: string[]; readsMore: boolean; fileAt?: number } {
  const program = baseName(run.exe)
  if (program === 'eval') return { texts: [run.words.join(' ')], readsMore: false }
  if (!SHELLS.has(program)) return { texts: [], readsMore: false }
  let hasCommandOption = false
  let readsInput = false
  for (let at = 0; at < run.words.length; at += 1) {
    const word = run.words[at]!
    const isOptions = /^[-+][A-Za-z]+$/.test(word)
    // The first word that is no option: the text behind -c, or the file the shell reads
    if (!isOptions && !word.startsWith('--')) {
      if (hasCommandOption) return { texts: [word], readsMore: readsInput }
      return { texts: [], readsMore: true, ...(!readsInput && word !== '-' ? { fileAt: at } : {}) }
    }
    if (word === '--rcfile' || word === '--init-file') at += 1
    if (!isOptions) continue
    if (requireExecution && word.startsWith('-') && word.includes('n')) return { texts: [], readsMore: false }
    if (word.startsWith('-') && word.includes('c')) hasCommandOption = true
    if (word.startsWith('-') && word.includes('s')) readsInput = true
    // `-o pipefail`, `-O extglob`: the option's name is the next word
    if (/[oO]$/.test(word)) at += 1
  }
  return { texts: [], readsMore: true }
}

/** Recover literal script input for a shell. An unrelated argument is never a script. */
function scriptInput(input: ShellInput): string | undefined {
  if (input.text !== undefined) return input.text
  if (!input.pipe || input.redirected) return
  const source = unwrapped(input.pipe)
  const name = baseName(source.exe)
  if (name === 'echo') return source.words.slice(source.firstArg === '-n' ? 1 : 0).join(' ')
  if (name === 'printf') {
    const [format, ...values] = source.firstArg === '--' ? source.words.slice(1) : source.words
    // A single %s repeats for every argument. Only a newline in the format separates commands.
    if (format === '%s') return values.join('')
    if (format === '%s\\n' || format === '%s\n') return values.join('\n') + '\n'
    // A literal format ignores extra arguments. Skip options like -v and other conversions.
    if (format && !format.startsWith('-') && !/%|\\[^n]/.test(format)) return format.replaceAll('\\n', '\n')
  }
  if (name === 'cat' && source.words.length === 0) return input.pipe.input?.text
}

/**
 * Check what the shell runs for the typing, rules and walkthrough start decisions.
 *
 * Read each nested command once. A script path passes only its own words to the text check. A variable can
 * name a program set elsewhere in this call, and a shell can read input or a file made by another command.
 * In those cases keep the full call available for the check, with comments removed.
 *
 * @param command - The Bash call as the agent wrote it.
 * @param matches - The decision for a program and its actual arguments.
 * @param matchesText - The conservative text check for typing and rules. Omit for syntax-only decisions.
 * @param scope - Only a foreground job can make the agent wait for the user.
 */
function matchesCommand(
  command: string,
  matches: (cmd: SimpleCommand, inLoop: boolean, discardsOutput: boolean) => boolean,
  matchesText?: (text: string) => boolean,
  scope: 'all' | 'foreground' = 'all',
): boolean {
  const scanScope = matchesText ? 'fallback' : scope
  const outer = scanned(command, scanScope)
  const mayFeedScript = /[<>|]/.test(command)
  let checkWholeCall = false

  // The shell's -c argument and eval text have their own command boundaries.
  const visit = (line: Scanned, depth: number, repeated = false, redirected = false): boolean => {
    if (line.endsInsideAQuote) checkWholeCall = true
    for (const cmd of line.commands) {
      const run = unwrapped(cmd)
      // A wrapper or shell hands its loop and redirections to the program it runs.
      const inLoop = repeated || cmd.inLoop === true
      const discardsOutput = redirected || cmd.discardsOutput === true
      if (matches(run, inLoop, discardsOutput)) return true
      if (isDwExecutable(run) || isAgentDesktopExecutable(run)) continue

      const name = baseName(run.exe)
      if (!run.exeSingleQuoted && name.includes('$')) checkWholeCall = true
      const source = name === 'source' || name === '.'
      if (!source && !SHELLS.has(name)) continue
      const shell = shellTexts(run, !matchesText)
      if (source || shell.readsMore) {
        const at = source ? (run.firstArg === '--' ? 1 : 0) : shell.fileAt
        const file = at === undefined ? undefined : run.words[at]
        // Bash and source pass the words after scripts/dw as its arguments. Quoted examples stay arguments.
        if (at !== undefined && file && namesDw(file)) {
          if (matches(commandAt(run, at), inLoop, discardsOutput)) return true
          continue
        }
        // A shell reading its standard input interprets that input with its own command boundaries.
        if (cmd.input && !source && (at === undefined || file === '/dev/stdin')) {
          const script = scriptInput(cmd.input)
          if (script !== undefined) shell.texts.push(script)
        }
        // With no redirect or pipeline, a fixed file gets only the words on this invocation.
        if (file && !file.includes('$') && !file.startsWith('/dev/') && !mayFeedScript) {
          if (matchesText?.(run.words.join(' '))) return true
        } else {
          checkWholeCall = true
        }
      }
      // Keep a bound on recursive shell parsing. Text beyond it still gets the conservative check.
      if (depth >= (scope === 'foreground' ? 16 : 3)) checkWholeCall = true
      else if (shell.texts.some((text) => visit(scanned(text, scanScope), depth + 1, inLoop, discardsOutput))) return true
    }
    return false
  }
  return visit(outer, 0) || (checkWholeCall && matchesText !== undefined && matchesText(textToLookAt(command)))
}

/** What `dw act` takes to name the screen a demonstration starts from: one of the values, in this order of options. */
const ACT_SCREENS: ReadonlySet<string> = new Set(['--left --right', '--full', '--as-is'])

/** The Explainer beside the window, with its share of the screen or without (`explainer:25`): only `--right` takes it. */
const EXPLAINER_SIDE = /^explainer(?::[1-9][0-9])?$/

/** Whether the shell puts a part of the word in at run time (`"$id"`, a substitution): its value cannot be read here. */
function isMadeAtRunTime(word: string): boolean {
  return word.includes('$')
}

/**
 * Whether `dw act` finds the windows that `--left` and `--right`, or `--full`, name: each a window's id, and no window twice.
 * A word the shell makes at run time counts as an id, so that no card is missed.
 * Called by {@link actOpensACard}.
 *
 * @param values - The value of each option that was given.
 */
function actNamesWindows(values: ReadonlyMap<string, string>): boolean {
  const right = values.get('--right')
  const windows = [values.get('--left'), right !== undefined && EXPLAINER_SIDE.test(right) ? undefined : right, values.get('--full')]
    .filter((window) => window !== undefined)
  if (!windows.every((window) => /^w-[0-9]+$/.test(window) || isMadeAtRunTime(window))) return false
  return windows.length < 2 || windows[0] !== windows[1] || isMadeAtRunTime(windows[0]!)
}

/**
 * Whether `dw act` opens its Prompt card for these arguments, as `actArguments` (packages/dw/src/act/arguments.ts) reads them:
 * one text for the card and one screen, with windows that can be there. `--end` only dismisses the demonstration, and a call
 * that names no such screen is refused before a card. packages/dw/src/readAlike.spec.ts holds the two together (issue 300).
 * Called by {@link waitsForUser}.
 *
 * @param args - The words after `act`.
 */
function actOpensACard(args: readonly string[]): boolean {
  const values = new Map<string, string>()
  let text = ''
  for (let index = 0; index < args.length; index++) {
    const word = args[index]
    if (word === '--left' || word === '--right' || word === '--full' || word === '--as-is') {
      // Each option takes the next word as its value, whatever it looks like
      index += 1
      const value = args[index]
      if (!value) return false
      values.set(word, value)
    } else {
      if (!word || word.startsWith('--') || text) return false
      text = word
    }
  }
  const screen = ['--left', '--right', '--full', '--as-is'].filter((option) => values.has(option)).join(' ')
  return text !== '' && ACT_SCREENS.has(screen) && actNamesWindows(values)
}

/** Whether the arguments of `dw act` open its card and name windows, which it moves itself after the press (issue 244). */
function actMovesWindows(args: readonly string[]): boolean {
  return actOpensACard(args) && !args.includes('--as-is')
}

/**
 * Identify a foreground Prompt card for the Status bar and the current Answer.
 * classifyTool calls this only for foreground Bash calls. The shell can still start a background job.
 */
export function waitsForUser(command: string): boolean {
  return matchesCommand(
    command,
    (cmd) => {
      if (!isDwExecutable(cmd)) return false
      if (cmd.firstArg === 'ask' || cmd.firstArg === 'wait-user') return true
      return cmd.firstArg === 'act' && actOpensACard(cmd.words.slice(1))
    },
    undefined,
    'foreground',
  )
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
 * @param subcommands - The `dw` commands to find.
 * @returns The pattern.
 */
function actingText(subcommands: Iterable<string>): RegExp {
  const names = [...subcommands].join('|')
  return new RegExp(`agent-desktop|${DW_IN_TEXT}(?:${names})${NAME_END}`)
}

const NOTE_TEXT = new RegExp(`${DW_IN_TEXT}note["']?\\s`, 'g')
const WAIT_TEXT = new RegExp(`${DW_IN_TEXT}wait-user["']?\\s`, 'g')

/**
 * Detect the flag that makes a Note or reading card act when a shell command is ambiguous.
 * Keep both scans moving forward even when a line names the same command thousands of times.
 *
 * @param command - A global pattern that matches the start of the command.
 * @param flag - A global pattern for the option that arms the command.
 */
function looksLikeActionWithFlag(text: string, command: RegExp, flag: RegExp): boolean {
  const commandEnd = /[;&|\n]/g
  let flagAt = -1
  let endAt = -1
  for (const match of text.matchAll(command)) {
    const from = match.index + match[0].length
    if (flagAt < from) {
      flag.lastIndex = from
      const found = flag.exec(text)
      if (found === null) return false
      flagAt = found.index
    }
    if (endAt !== text.length && endAt < from) {
      commandEnd.lastIndex = from
      endAt = commandEnd.exec(text)?.index ?? text.length
    }
    if (flagAt < endAt) return true
  }
  return false
}

/** Text that looks like an action, apart from Notes and reading cards with a specific option. */
const ACTING_TEXT = actingText(HELD_SUBCOMMANDS)

/** Text that looks like a command that acts on another app: {@link ACTING_TEXT} without the commands that begin or end a walkthrough. */
const APP_ACTING_TEXT = actingText([...HELD_SUBCOMMANDS].filter((name) => !LIFECYCLE_SUBCOMMANDS.has(name)))

/**
 * A command line's text as the patterns for a line that cannot be read look at it: without its comments (a
 * comment that names a command is none), without a here-document's body that no shell gets ({@link proseBodies}), and
 * with the lines a backslash joins put together (`dw \` and `front w-42` on two lines are `dw front w-42`).
 *
 * @param command - The command line.
 */
function textToLookAt(command: string): string {
  const line = scanned(command, 'all')
  return without(command, [
    ...line.comments,
    ...proseBodies(command, line).map((body) => body.range),
  ]).replace(/\\\n/g, '')
}

/** The text with the given ranges cut out. They may come in any order, and none reaches into another. */
function without(text: string, ranges: ReadonlyArray<[number, number]>): string {
  let rest = ''
  let from = 0
  for (const [start, end] of ranges.toSorted((one, other) => one[0] - other[0])) {
    rest += text.slice(from, start)
    from = end
  }
  return rest + text.slice(from)
}

/**
 * Where the redirections of a command write, quotes taken off: a file, or `&1` for a descriptor. A redirection that is
 * not understood gives an empty name, which no caller takes for a file it knows.
 */
function redirectionTargets(tokens: Word[]): string[] {
  const targets: string[] = []
  tokens.forEach((token, at) => {
    if (!token.redirect || /^[0-9]*<(?:<<|<-?)?[^<>]*$/.test(token.value)) return
    const operator = /^(?:[0-9]*|&)>>?\|?/.exec(token.value)
    const joined = operator ? token.value.slice(operator[0].length) : undefined
    // `> file`: the operator stands alone, and the next word is its target
    if (joined === '' || joined === '&') targets.push(joined + (tokens[at + 1]?.value ?? ''))
    else targets.push(joined ?? '')
  })
  return targets
}

/** The programs that hand a here-document on as it is, to a file or to the screen. */
const COPIERS: ReadonlySet<string> = new Set(['cat', 'tee'])

/**
 * The programs that read a here-document as a script of their own language, when no other script is named to them
 * ({@link readsItsScript}). What they run themselves is not followed.
 */
const INTERPRETERS: ReadonlySet<string> = new Set(['python3', 'node', 'perl', 'ruby'])

/** A name that the shell can take in one way only: no variable, no pattern, no substitution, and nothing to quote. */
const FIXED_NAME = /^[^\s$*?[\]{}()`\\~'"!<>|&;]+$/

/** The files that hold a text or a program of another language. A file with another ending may be a script of a shell. */
const PROSE_FILE =
  /\.(?:md|txt|log|json|jsonl|toml|ya?ml|xml|svg|html|css|csv|tsv|tsx?|jsx?|m[jt]s|py|swift|tla|cfg|diff|patch)$/i

/** What in a script for Python, Node, Perl or Ruby may write a file. Rather too much than too little. */
const WRITES_A_FILE = /open\s*\(|write|copy|rename|replace|move|dump|path|fs\b|shutil|>/i

/**
 * What sends the output of a command somewhere without a pipe behind it: a function, a coprocess, a loop of `select`,
 * a group behind `time -p`, an alias, a trap.
 */
const PASSES_OUTPUT_ON =
  /(?:^|[;&|(\n])\s*(?:function|coproc|select|alias|trap)\b|(?:^|[;&|\n])\s*[\w-]+\s*\(\s*\)|\btime\s+-p\b/

/** How often {@link proseBodies} looks again after a body stayed, and how many bodies it looks at: more than any real call has. */
const PROSE_ROUNDS = 4
const PROSE_BODIES = 64

/** True for `python3 <<'PY'` and `python3 - <<'PY'`: with `-c`, `-e` or a file the here-document is data of another script. */
function readsItsScript(command: ScannedCommand): boolean {
  return INTERPRETERS.has(baseName(command.exe)) && (command.firstArg ?? '-') === '-'
}

/** The files a command writes: its redirections, and the words of `tee`. The screen and /dev/null are none. */
function filesWritten(command: ScannedCommand): string[] {
  const redirected = (command.writesTo ?? []).filter(
    (target) => !/^&[12]$|^\/dev\/(?:null|stdout|stderr)$/.test(target),
  )
  if (baseName(command.exe) !== 'tee') return redirected
  // Behind `--` a word that begins with a dash is a file too
  const optionsEnd = command.words.indexOf('--')
  const isFile = (word: string, at: number) => !word.startsWith('-') || (optionsEnd !== -1 && at > optionsEnd)
  return [...redirected, ...command.words.filter(isFile)]
}

/**
 * The bodies of here-documents that no shell gets to run: a note, a source file, a script for Python.
 *
 * Why it exists: a call that holds one program which cannot be read off its words is looked at as text, and a note that
 * names `dw go` and `dw press` was taken for a walkthrough that starts and acts in one call (issue 265).
 * {@link textToLookAt} leaves these bodies out. A body goes only when everything else in the call is understood: what
 * each shell runs, and where the text goes. In doubt all of them stay, as a click must not slip through.
 *
 * @param command - The command line.
 * @param line - The same line, read with the scope `all`.
 * @returns The bodies behind a quoted delimiter that
 * - `cat` or `tee` prints, or writes into a file that is no script by its name and that nothing else in the call names
 * - `python3`, `node`, `perl` or `ruby` reads, when it writes no file or no shell of the call runs one
 *
 * @example
 * // cat > notes.md <<'EOF' … EOF, then "$LOG" "wrote the notes"  => the note
 * // cat > a.sh <<'EOF' … EOF, then bash other.sh > out.txt       => none
 */
function proseBodies(command: string, line: Scanned): LiteralBody[] {
  if (line.literalBodies.length > PROSE_BODIES) return []
  let prose = line.literalBodies.filter(({ reader }) => {
    const program = baseName(reader.exe)
    return (
      !reader.isPiped &&
      (COPIERS.has(program) || readsItsScript(reader)) &&
      filesWritten(reader).every((file) => FIXED_NAME.test(baseName(file)) && PROSE_FILE.test(file))
    )
  })
  for (let round = 0; round < PROSE_ROUNDS && prose.length > 0; round += 1) {
    const staying = prose
    const rest = without(command, [...line.comments, ...staying.map((body) => body.range)])
    // `exec > file` sends what every later command prints there
    if (PASSES_OUTPUT_ON.test(rest) || line.commands.some(({ exe, writesTo }) => exe === 'exec' && writesTo?.length)) return []
    // A file that stays may run: what it runs counts too
    const written = line.literalBodies.filter(
      (body) => !staying.includes(body) && COPIERS.has(baseName(body.reader.exe)),
    )
    const read = [line, ...written.map((body) => scanned(command.slice(...body.range), 'all'))].map((one) => whatShellsRun(one))
    if (read.includes(undefined)) return []
    const commands = read.flatMap((one) => one?.lines ?? []).flatMap((one) => one.commands)
    const runsAScript = read.some((one) => one !== undefined && one.files > 0)
    // A program in a variable may be a shell: one that reads a file here could run any of them
    const inVariables = commands.map((one) => ({ ...one, ...unwrapped(one) })).filter(({ exe }) => exe.includes('$'))
    if (inVariables.some(({ readsAFile }) => readsAFile)) return []
    const words = commands.flatMap((one) => [...one.words, ...(one.writesTo ?? [])])
    // What may name the file without its name: a pattern, and a variable when something may run a file at all
    const mayRun = runsAScript || inVariables.some((one) => one.input !== undefined || one.words.some(hasVariableName))
    const patterns = words.filter(
      (word) => /[*?[{]/.test(baseName(word).replaceAll(/\$\{[^}]*\}/g, '')) || (mayRun && hasVariableName(word)),
    )
    prose = staying.filter(({ range, reader }) => {
      const names = filesWritten(reader).map((file) => baseName(file).toLowerCase())
      if (!names.every((name) => isNamedOnce(name, rest.toLowerCase(), words, patterns))) return false
      const text = command.slice(...range)
      return !readsItsScript(reader) || !WRITES_A_FILE.test(text) || !(runsAScript || handsAFileOn(line, text))
    })
    if (prose.length === staying.length) return prose
  }
  return []
}

/** True for a word whose last part, the file's name, holds a variable or a substitution. */
const hasVariableName = (word: string): boolean => /[$`]/.test(baseName(word))

/** True when a file's name stands in the call where it is written, and nowhere else, also in no pattern that reaches it. */
function isNamedOnce(name: string, rest: string, words: string[], patterns: string[]): boolean {
  const inWords = words.map((word) => baseName(word).toLowerCase())
  return (
    rest.split(name).length === 2 &&
    inWords.filter((word) => word.includes(name)).length === 1 &&
    !patterns.some((word) => patternOf(baseName(word).toLowerCase()).test(name))
  )
}

/** A shell's pattern, or a word with a variable or a substitution in it, as a regular expression that matches at least what it may become. */
function patternOf(word: string): RegExp {
  const parts = word.split(/\$\{[^}]*\}?|\$\(…\)|\$\w+|`…`|\[[^\]]*\]?|\{[^}]*\}?|[*?$`]+/)
  return new RegExp(`^${parts.map((part) => part.replace(/[\\^$.|+()]/g, '\\$&')).join('.*')}$`)
}

/** True when a program in a variable gets a file that the text names, a script or an input: it may be a shell. */
function handsAFileOn(line: Scanned, text: string): boolean {
  return line.commands.some((command) => {
    const { exe, words } = unwrapped(command)
    if (!exe.includes('$')) return false
    const isHanded = (word: string) => /\.(?:sh|bash|zsh|command)$/i.test(word) || text.includes(baseName(word) || word)
    return command.input !== undefined || command.readsAFile === true || words.some(isHanded)
  })
}

/**
 * What the shells of a line run.
 *
 * @param line - The line, read with the scope `all`.
 * @param depth - How many texts of a shell (`-c`, `eval`, its input) this line stands in.
 * @returns `files`: how many files they run; `lines`: the line and every text that one of them gets, read as lines.
 *   Undefined when a shell runs something whose name or text the line does not show: a variable, a pattern, a pipe, a
 *   file as its input, a shell among another program's words (`find -exec bash`).
 */
function whatShellsRun(line: Scanned, depth = 0): { files: number; lines: Scanned[] } | undefined {
  let files = 0
  const lines = [line]
  for (const command of line.commands) {
    const run = unwrapped(command)
    const program = baseName(run.exe)
    const isSource = program === 'source' || program === '.'
    if (!isSource && !SHELLS.has(program)) {
      if (run.words.some((word) => SHELLS.has(baseName(word))) || (depth > 0 && !FIXED_NAME.test(run.exe))) return undefined
      continue
    }
    const shell = isSource ? { texts: [], readsMore: true, fileAt: run.firstArg === '--' ? 1 : 0 } : shellTexts(run, true)
    const texts = [...shell.texts]
    const file = shell.fileAt === undefined ? undefined : run.words[shell.fileAt]
    if (file !== undefined && !file.startsWith('/dev/')) {
      if (!FIXED_NAME.test(baseName(file))) return undefined
      files += 1
    } else if (shell.readsMore) {
      const text = command.input && scriptInput(command.input)
      if (text === undefined) return undefined
      texts.push(text)
    }
    for (const text of texts) {
      // The same bound as matchesCommand's: a text in a text in a text
      const inner = depth < 3 ? scanned(text, 'all') : undefined
      const found = inner && !inner.endsInsideAQuote ? whatShellsRun(inner, depth + 1) : undefined
      if (found === undefined) return undefined
      files += found.files
      lines.push(...found.lines)
    }
  }
  return { files, lines }
}

/** True when the text looks like a command the pattern names, a Note that opens code or a prepared step. */
function looksActing(text: string, pattern: RegExp): boolean {
  return (
    pattern.test(text) ||
    (text.includes('--code') && looksLikeActionWithFlag(text, NOTE_TEXT, /--code(?:[\s"']|$)/g)) ||
    (text.includes('--then') && looksLikeActionWithFlag(text, WAIT_TEXT, /--then(?:[\s"']|$)/g))
  )
}

/**
 * True for `dw diff show`, which asks dw's gate before it shows its page: the page's files come out by the clock, and a user
 * who types would miss them. It takes no keyboard, so no rule holds it. Called by {@link waitsWhileTyping}.
 */
function showsADiffPage(cmd: SimpleCommand): boolean {
  return isDwExecutable(cmd) && cmd.firstArg === 'diff' && cmd.words[1] === 'show'
}

/** Text that looks like `dw diff show`, in a command that cannot be read word by word. */
const DIFF_PAGE_TEXT = new RegExp(`${DW_IN_TEXT}diff["']?\\s+["']?show${NAME_END}`)

/** Text that looks like `dw go`, `dw start` or `dw resume`, in a command that cannot be read word by word. */
const STARTING_TEXT = new RegExp(`${DW_IN_TEXT}(?:go|start|resume)${NAME_END}`)

/** dw note takes one value after each of these options. Keep in sync with packages/dw/src/note/options.ts. */
const NOTE_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '--title', '--anchor', '--width', '--in', '--match', '--step', '--replace', '--place', '--planned', '--step-key', '--step-expect',
])

/** True when the simple command acts on another app, or closes the HUD or starts it anew. */
function actsOnAnotherApp(cmd: SimpleCommand): boolean {
  if (isAgentDesktopExecutable(cmd)) return true
  if (!isDwExecutable(cmd)) return false
  if (HELD_SUBCOMMANDS.has(cmd.firstArg ?? '')) return true
  // A prepared step can resume the debugger. A feedback button can have the same name as its flag.
  if (cmd.firstArg === 'wait-user') {
    for (let at = 1; at < cmd.words.length; at += 1) {
      const word = cmd.words[at]!
      if (word === '--button' || word === '--ok' || word === '--no') at += 1
      else if (word === '--then' || /\$\{[^}]*--then/.test(word)) return true
    }
    return false
  }
  // A Note takes no keyboard, except with --code, which marks the lines in the IDE with keys. An expansion
  // that holds the flag may put it there at run time (`${ref:+--code "$ref"}`). dw note refuses `--code=…`
  if (cmd.firstArg !== 'note') return false
  for (let at = 1; at < cmd.words.length; at += 1) {
    const word = cmd.words[at]!
    // Skip both --local values. A file name or a title can be the exact flag name.
    if (word === '--local') at += 2
    else if (NOTE_VALUE_OPTIONS.has(word)) at += 1
    else if (word === '--code' || /\$\{[^}]*--code(?!=)/.test(word)) return true
  }
  return false
}

/**
 * The Bridge checks the owner's shell command after Stop and before dispatch. Looping a GUI action
 * or discarding dw output hides failures such as the paste that stayed in the Name Box (#136).
 *
 * @returns How to retry, or undefined when the call can proceed. Never echo command arguments.
 */
export function actionRefusal(command: string): string | undefined {
  if (!command) return undefined
  const refused = matchesCommand(command, (cmd, inLoop, discardsOutput) => {
    if (!isDwExecutable(cmd)) return false
    if (discardsOutput) return true
    return inLoop && (cmd.firstArg === 'press' || cmd.firstArg === 'click-xy' || cmd.firstArg === 'ad')
  })
  if (!refused) return undefined
  return 'desktop-walkthrough: Run one GUI action per call. Keep dw output visible. Read the result and verify the target before continuing.'
}

/**
 * True for a shell command that acts on another app, that closes the HUD or starts it anew, or that shows a page which
 * goes by the clock: only such a command waits while the user types a message.
 *
 * Why it exists: the wait once held every command with `dw` or `desktop-walkthrough` in its text. A line on the bar
 * (`dw say`), a page (`dw explain`), a Note (`dw note`) and even a file written into the record folder waited while
 * the user typed, and the answer to their question was not shown (issue 96; 41 s and 7 s of a 64 s wait measured
 * on 2026-12-16). What only shows something on the HUD takes no keyboard and does not wait.
 * The `tool.call` hook in register.ts checks this before a command runs.
 *
 * @param command - The command's text.
 * @returns
 * - True: a simple command that runs `agent-desktop`, or `dw` with `ad`, `press`, `click-xy`, `front`, `stage`,
 *   `code`, `term`, `debug`, `pause`, `keycast`, `layout`, `focus-chat`, `go`, `start`, `resume`, `end`, `clear`,
 *   `note` with `--code`, `wait-user` with `--then` or `diff show`
 * - True: the same behind a program that runs the program named among its words (`command "$DW" front w-42`,
 *   `sudo agent-desktop click @e1`), in a shell's text (`bash -c "…"`, `eval "…"`), and inside a substitution
 * - True: a command line that runs something which cannot be read off its words ({@link matchesCommand}:
 *   `$AD click`, `bash script.sh`, `… | sh`) and whose text names `agent-desktop` or an acting `dw` command: a
 *   click must not slip through while the user types
 * - False: every other command, also one that only names such a command inside a quoted sentence, in the body of
 *   a here-document, or as a word of another program (`env printf '%s\n' dw front`), or a file of the skill
 *
 * @example
 * waitsWhileTyping('$DW ad click @e1')                                  // true
 * waitsWhileTyping('/opt/homebrew/bin/agent-desktop press Return')      // true
 * waitsWhileTyping('$DW say "次は dw press Return を使います"')            // false
 * waitsWhileTyping('cat >> ~/.config/desktop-walkthrough/x/README.md')  // false
 */
export function waitsWhileTyping(command: string): boolean {
  return matchesCommand(
    command,
    (cmd) => actsOnAnotherApp(cmd) || showsADiffPage(cmd),
    (text) => looksActing(text, ACTING_TEXT) || DIFF_PAGE_TEXT.test(text),
  )
}

/**
 * True for a shell command that acts on another app: what the rules of a walkthrough must be in force for.
 *
 * The Bridge sends the Rules message to the agent (issue 101), and a command
 * that acts is held until the request that carries that message was sent. {@link waitsWhileTyping} also holds the
 * commands that begin or end a walkthrough (`dw start`, `dw resume`, `dw end`, `dw clear`): those must run without
 * the rules, or a walkthrough could neither begin nor be closed. And it holds `dw diff show`, which acts on no app.
 * The `tool.call` hook in register.ts checks this before a command runs.
 *
 * @param command - The command's text.
 * @returns True for a command {@link waitsWhileTyping} holds because it acts on another app,
 *   and for `dw act` with windows, whose card may come up while the user types.
 *
 * @example
 * actsOnAnApp('$DW front w-42')              // true
 * actsOnAnApp('$DW act "Orders" --full w-42') // true
 * actsOnAnApp('$DW start --name demo')       // false
 * actsOnAnApp('$DW end')                     // false
 * actsOnAnApp('$DW say "次は dw press です"')   // false
 */
export function actsOnAnApp(command: string): boolean {
  return matchesCommand(
    command,
    (cmd) =>
      (actsOnAnotherApp(cmd) && !beginsOrEndsAWalkthrough(cmd)) ||
      (isDwExecutable(cmd) && cmd.firstArg === 'act' && actMovesWindows(cmd.words.slice(1))),
    (text) => looksActing(text, APP_ACTING_TEXT),
  )
}

/**
 * True for a shell command that begins a walkthrough: `dw go`, `dw start` or `dw resume` among its simple commands.
 *
 * Why it exists: the session that runs it becomes the walkthrough's owner inside that call, so a command that acts
 * in the same call is checked before anyone owns the walkthrough. The `tool.call` hook in register.ts
 * refuses the two together.
 *
 * @param command - The command's text.
 * @returns True when one of its simple commands is `dw go`, `dw start` or `dw resume`, also behind a program that runs the
 *   program named among its words (`command`, `env`, `xargs`) and in a shell's text (`bash -c "…"`), or when the
 *   line runs something that cannot be read off its words and its text looks like one of them.
 *
 * @example
 * startsAWalkthrough('$DW start --name demo && $DW front w-42')          // true
 * startsAWalkthrough('command "$DW" start --name demo && "$DW" front x') // true
 * startsAWalkthrough('$DW say "dw start は済んでいます"')                   // false
 */
export function startsAWalkthrough(command: string): boolean {
  // Asked of every Bash call of every session: a command without any of these words is not read word by word
  if (!/\b(?:go|start|resume)\b/.test(command)) return false
  return matchesCommand(
    command,
    (cmd) => isDwExecutable(cmd) && (cmd.firstArg === 'go' || cmd.firstArg === 'start' || cmd.firstArg === 'resume'),
    (text) => STARTING_TEXT.test(text),
  )
}

/**
 * True when a call starts a walkthrough only in what it writes into files. The `tool.call` hook in register.ts says so when it refuses the call.
 *
 * @param command - The text of a call that {@link startsAWalkthrough} and {@link actsOnAnApp} are both true for.
 *
 * @example
 * // cat > a.sh <<'EOF' … EOF, then bash a.sh  => true, when dw go and dw press stand in a.sh
 * startStandsInAFile('$DW go demo && $DW front w-42') // false
 */
export function startStandsInAFile(command: string): boolean {
  const written = scanned(command, 'all').literalBodies.filter(
    ({ reader }) => COPIERS.has(baseName(reader.exe)) && filesWritten(reader).length > 0,
  )
  if (written.length === 0) return false
  const rest = without(
    command,
    written.map((body) => body.range),
  )
  return !startsAWalkthrough(rest)
}

/** True when the simple command is `dw start`, `dw resume`, `dw end` or `dw clear`. */
function beginsOrEndsAWalkthrough(cmd: SimpleCommand): boolean {
  return isDwExecutable(cmd) && LIFECYCLE_SUBCOMMANDS.has(cmd.firstArg ?? '')
}
