import { expect, test } from 'claude-code/testing'
import { actionRefusal, actsOnAnApp, simpleCommands, startsAWalkthrough } from './commands'
import { isRulesMessage, parseRulesList, parseRulesRecord, rulePath, rulesFor, rulesMessage, rulesState } from './rules'

// Value: protects=issue 101: the message the bridges hand to the agent holds every rule file whole, each under the
//   line that names it, in the list's order, between the plugin's own first and last line;
//   fails_when=a file is cut, two files change places, a file's line names another file, or the last line counts
//   wrongly;
//   no_claim=that a bridge hands the message over (hooks/register.test.ts) or that a model follows it
test('the rules message holds every file whole, in order, between the first and the last line of the plugin', () => {
  // Arrange
  const texts = [
    { file: { name: 'this-mac', path: 'references/this-mac.md' }, text: '# This Mac\n\nOne display.\n' },
    { file: { name: 'notes', path: '~/.config/desktop-walkthrough/notes.md' }, text: '# Notes\nno line end' },
  ]

  // Act
  const message = rulesMessage(texts)

  // Assert
  expect(message).toEqual({
    text: [
      '[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin. They are in force now. Every rule file is in this message: read none of them again.',
      '===== this-mac: references/this-mac.md =====\n# This Mac\n\nOne display.\n',
      '===== notes: ~/.config/desktop-walkthrough/notes.md =====\n# Notes\nno line end\n',
      '[desktop-walkthrough] End of the rules: 2 files.',
    ].join('\n\n'),
    files: [
      { name: 'this-mac', chars: 25 },
      { name: 'notes', chars: 19 },
    ],
    missing: [],
  })
})

// Value: protects=issue 101: a rule file that is gone does not stop the hand-over: the agent gets the others and is
//   told which one it did not get, in the first line too;
//   fails_when=a missing file empties the message, is passed over in silence, is counted as handed over, or the
//   first line still says that every rule file is in the message (CodeRabbit on the pull request);
//   no_claim=that the bridge also writes the name into bridge/errors.txt (hooks/register.test.ts)
test('a rule file that could not be read is named in the message, and the others are handed over', () => {
  // Arrange
  const texts = [
    { file: { name: 'notes', path: '~/.config/desktop-walkthrough/notes.md' }, text: undefined },
    { file: { name: 'hud', path: 'references/hud.md' }, text: '# The HUD\n' },
  ]

  // Act
  const message = rulesMessage(texts)

  // Assert
  expect(message).toEqual({
    text: [
      '[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin. They are in force now. 1 rule file could not be read and is named below as missing (notes); every other rule file is in this message: read none of those again.',
      '===== notes: ~/.config/desktop-walkthrough/notes.md is missing =====',
      '===== hud: references/hud.md =====\n# The HUD\n',
      '[desktop-walkthrough] End of the rules: 1 file.',
    ].join('\n\n'),
    files: [{ name: 'hud', chars: 10 }],
    missing: ['notes'],
  })
})

// Value: protects=issue 101: a text is taken for the rules message only when it begins as the message does and ends
//   with its last line, so the Mirror hides the message a bridge handed over and nothing a person wrote;
//   fails_when=a person's prompt that begins with the message's first words (a question about that line) is taken
//   for the message and dropped from the Mirror (CodeRabbit on the pull request), or the message itself is not
//   recognised, with every file or with one missing;
//   no_claim=that the Antigravity bridge asks this function (packages/agy-bridge's bridge.spec.ts)
test('the rules message is told from a prompt of the person that begins with its first words', () => {
  // Arrange
  const whole = rulesMessage([{ file: { name: 'hud', path: 'references/hud.md' }, text: '# The HUD\n' }]).text
  const withOneMissing = rulesMessage([
    { file: { name: 'notes', path: '~/.config/desktop-walkthrough/notes.md' }, text: undefined },
    { file: { name: 'hud', path: 'references/hud.md' }, text: '# The HUD\n' },
  ]).text
  const question = '[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin. What does this line mean?'

  // Act
  const answers = [isRulesMessage(whole), isRulesMessage(withOneMissing), isRulesMessage(question), isRulesMessage('次へ')]

  // Assert
  expect(answers).toEqual([true, true, false, false])
})

// Value: protects=issue 101: scripts/rules is read as it is written: a name, a path and the harness of a file one
//   harness alone is given, with comments and blank lines passed over;
//   fails_when=a comment line becomes a rule file, a file loses its harness, or the order changes;
//   no_claim=that scripts/dw reads the same list the same way (scripts/dw-check)
test('the list of rule files is read line by line: a name, a path and a harness, comments passed over', () => {
  // Arrange
  const list = [
    '# The rule files of a walkthrough',
    'skill                SKILL.md',
    'antigravity          references/antigravity.md                        antigravity',
    '',
    'notes                ~/.config/desktop-walkthrough/notes.md   # private',
    'nameonly',
  ].join('\n')

  // Act
  const files = parseRulesList(list)

  // Assert
  expect(files).toEqual([
    { name: 'skill', path: 'SKILL.md' },
    { name: 'antigravity', path: 'references/antigravity.md', harness: 'antigravity' },
    { name: 'notes', path: '~/.config/desktop-walkthrough/notes.md' },
  ])
})

// Value: protects=issue 101: references/antigravity.md is handed to an Antigravity agent and to no other, and a
//   path of the list is found under the home folder or under the plugin's folder;
//   fails_when=a Claude Code agent is handed Antigravity's file, Antigravity is not, or ~ is read as a folder
//   named "~" inside the plugin;
//   no_claim=that the files exist there (dw doctor)
test('a file for Antigravity alone goes to Antigravity only, and a path under ~ is under the home folder', () => {
  // Arrange
  const files = parseRulesList('skill SKILL.md\nantigravity references/antigravity.md antigravity\nnotes ~/.config/desktop-walkthrough/notes.md\n')

  // Act
  const forClaude = rulesFor(files, 'claude').map((file) => file.name)
  const forAntigravity = rulesFor(files, 'antigravity').map((file) => file.name)
  const paths = files.map((file) => rulePath(file, '/plugin', '/Users/owner'))

  // Assert
  expect(forClaude).toEqual(['skill', 'notes'])
  expect(forAntigravity).toEqual(['skill', 'antigravity', 'notes'])
  expect(paths).toEqual([
    '/plugin/SKILL.md',
    '/plugin/references/antigravity.md',
    '/Users/owner/.config/desktop-walkthrough/notes.md',
  ])
})

// Value: protects=issue 101: bridge/rules.json is the one memory of a hand-over: its own session reads its state,
//   and another session's record, a broken file and no file all mean that nothing was handed over;
//   fails_when=a session takes another session's hand-over for its own (it would act without the rules), or a
//   broken record stops the bridge;
//   no_claim=when the bridge writes the record (hooks/register.test.ts)
test('a record of another session, a broken record and no record count as nothing handed over', () => {
  // Arrange
  const written = '{"session":"sess-1","state":"in force","at":1700000000000,"why":"compaction","files":[{"name":"hud","chars":10}],"missing":["notes"]}'

  // Act
  const record = parseRulesRecord(written)
  const states = [
    rulesState(record, 'sess-1'),
    rulesState(record, 'sess-2'),
    rulesState(parseRulesRecord('{"session":"sess-1","state":"read"'), 'sess-1'),
    rulesState(parseRulesRecord('{"session":"sess-1","state":"read","at":1}'), 'sess-1'),
    rulesState(undefined, 'sess-1'),
  ]

  // Assert
  expect(record).toEqual({
    session: 'sess-1',
    state: 'in force',
    at: 1700000000000,
    why: 'compaction',
    files: [{ name: 'hud', chars: 10 }],
    missing: ['notes'],
  })
  expect(states).toEqual(['in force', 'none', 'none', 'none', 'none'])
})

// Value: protects=issue 101: the rules hold the commands that act on another app and never the ones that begin or
//   end a walkthrough, so a walkthrough can start before its rules are handed over and can always be closed;
//   fails_when=dw start, dw resume, dw end or dw clear is held for the rules, or a command that sends a key, a
//   click or a focus change is not: also one written with a redirection between dw and its command or against
//   it, behind a program that runs another (arch, command, sudo, nice bash -c), or as a Note whose --code stands
//   behind a substitution (the outside review of the pull request ran each of these past the hold); or the name
//   of a test, which is one word of its runner's, or a look for where a program is (command -v agent-desktop)
//   is taken for a command;
//   no_claim=that the bridge asks this function before a command runs (hooks/register.test.ts); a program made at
//   run time (a script file, an alias), and what acts without dw or agent-desktop (open -a Safari)
test('a command that acts on another app is held for the rules, and one that begins or ends a walkthrough is not', () => {
  // Arrange
  const acting = [
    '$DW front w-42',
    '$DW press cmd+s --in w-42',
    '$DW ad click @e1',
    '$DW note answer.md --code src/a.ts:1-3 --in w-42',
    '$DW note answer.md --local https://github.com/acme/shop/blob/main/a.ts --title --code a.ts:3 --in w-42',
    '$DW term run "pnpm test"',
    '$DW debug show fe --title "送信" --meaning m.md',
    '/opt/homebrew/bin/agent-desktop press Return',
    'bash -c "dw front w-42"',
    '$DW say "前に出します" && $DW front w-42',
    '$DW 2>/dev/null front w-42',
    '$DW front>/dev/null w-42',
    '$DW note "$(cat note.md)" --code src/a.ts:1 --in w-42',
    '$DW note "$(cat note.md)" "--code" src/a.ts:1 --in w-42',
    '/usr/bin/arch -arm64 agent-desktop press Return',
    'command "$DW" front; echo done',
    'command "$DW" 2>/dev/null front w-42',
    '$DW "front">/dev/null w-42',
    '$DW front&>/dev/null w-42',
    'sudo -u me /opt/homebrew/bin/agent-desktop click @e1',
    'nice bash -c "dw front w-42"',
    'bash -c "$DW 2>/dev/null front w-42"',
    '$DW >|/tmp/dw-out front w-42',
    'eval "$DW" 2>/dev/null front w-42',
    // A shell whose text is not behind -c: looked for in the text
    'bash <<< "dw front w-42"',
    // A here-document's operator written alone takes its delimiter with it
    '$DW << EOF front w-42',
    '$DW <<- EOF front w-42',
    // The commands behind a here-document's body are read, and so is the body a shell is given to run
    "cat > notes.md <<'EOF'\nIt's a note\nEOF\n$DW front w-42",
    'bash <<EOF\n$DW front w-42\nEOF',
    // Issue 103: an apostrophe in a body behind a plain delimiter opens no quote, and its substitutions run
    "cat > notes.md <<EOF\nIt's a note\nEOF\n$DW front w-42",
    'cat <<EOF\n$($DW front w-42)\nEOF',
    // Issue 103: a wrapper's program is found behind the wrapper's own words
    'sudo -E bash -c "dw front w-42"',
    'sudo -u me env LANG=C "$DW" press Return --in w-42',
  ]
  const notActing = [
    '$DW start --name demo',
    '$DW resume demo',
    '$DW end',
    '$DW clear',
    '$DW say "次は dw press Return を使います"',
    '$DW explain page.md',
    '$DW note answer.md --keep',
    'bash -c "dw end"',
    '$DW note answer.md --keep --title "about the --codec"',
    '$DW say "a>b" 2>/dev/null',
    // The name of a test is one word of the runner's, not a command
    'pnpm test --grep "dw front w-42"',
    'nice pnpm test --grep "dw front w-42"',
    'command echo "$DW front w-42"',
    // A shell's name among the words of a program that prints them
    "printf '%s\\n' bash -c 'dw front w-42'",
    // A look for where a program is runs nothing
    'command -v agent-desktop',
    'command -V "$DW"',
    // The body of a here-document with a quoted delimiter is text: a file or a commit message that names commands
    "cat > notes.md <<'EOF'\n$DW front w-42\nagent-desktop click @e1\nEOF",
    'git commit -F - <<\'EOF\'\nfix: "dw front" and $($DW front w-42) are refused\nEOF',
    'cat <<-"EOF" > notes.md\n\t$DW press cmd+s --in w-42\n\tEOF',
    // Issue 103: the same for a plain delimiter; a Note whose title says --code behind a substitution; a
    // sentence elsewhere on a line whose shell text is read; a word of another program
    'cat > notes.md <<EOF\n$DW front w-42\nagent-desktop click @e1\nEOF',
    '$DW note "$(cat a.md)" --keep --title "about --code"',
    // A title value can be the exact flag name. A sourced file cannot turn a separate sentence into a click.
    '$DW note "$(cat a.md)" --title "--code"',
    '$DW note answer.md --local https://github.com/acme/shop/blob/main/a.ts --code',
    'source .envrc; $DW say "agent-desktop で確認します"',
    "env -i printf '%s\\n' dw front",
    "bash -c 'printf ready'; printf '%s\\n' 'dw front w-42'",
    "env printf '%s\\n' dw front",
  ]

  // Act
  const actingResults = acting.map((command) => actsOnAnApp(command))
  const notActingResults = notActing.map((command) => actsOnAnApp(command))

  // Assert
  expect(actingResults).toEqual(acting.map(() => true))
  expect(notActingResults).toEqual(notActing.map(() => false))
})

// Value: protects=issue 101: a call that starts a walkthrough is recognised, so that the bridge can refuse an
//   action chained to it (the session does not own the walkthrough before that call);
//   fails_when=dw start or dw resume among a call's commands is missed (also behind command, xargs or bash -c,
//   with a quoted name, with ";" right behind it, or with a redirection before it, also one written ">|" and one
//   inside a shell's text: CodeRabbit ran both past the check), or a sentence that only names
//   dw start is taken for one: on the bar, as the name of a test a session that owns nothing runs (pnpm test
//   --grep "dw start && dw front", also behind nice), or in a commit message written through a here-document with
//   a quoted delimiter (a session that works on this very repository would be refused its commit);
//   no_claim=a start inside a script file
test('a call that starts or resumes a walkthrough is told from one that only names the command', () => {
  // Arrange
  const commands = [
    '$DW start --name demo',
    '$DW doctor && $DW resume demo',
    '~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.21.1/scripts/dw start --name demo; $DW front w-42',
    'command "$DW" start; "$DW" front w-42',
    'command "$DW" "start" --name demo',
    'bash -c "dw start --name demo && dw front w-42"',
    'bash -c "dw start; dw front w-42"',
    'command "$DW" 2>/dev/null start; "$DW" front w-42',
    "printf 'demo\\n' | xargs \"$DW\" start --name && \"$DW\" front w-42",
    'bash -c "$DW 2>/dev/null start --name demo; agent-desktop press Return"',
    '$DW >|/tmp/dw-out start --name demo; agent-desktop press Return',
    'bash -lc "cd /tmp && $DW start --name demo"',
    'bash <<< "dw start; dw front w-42"',
    '$DW say "dw start は済んでいます"',
    '$DW end',
    'pnpm test --grep "dw start && dw front w-42"',
    'nice pnpm test --grep "dw start && dw front w-42"',
    // A commit message that names the commands, in a here-document with a quoted delimiter
    'git commit -F - <<\'EOF\'\ndw start --name demo && dw front w-42 is refused\n$(dw start) $(dw front w-42)\nEOF',
  ]
  // Issue 103: behind a plain delimiter the body's lines are text, and its substitutions run
  const plainBody = [
    'git commit -F - <<EOF\ndw start --name demo && dw front w-42 is refused\nEOF',
    'cat <<EOF\n$(dw start --name demo)\nEOF',
    "env printf '%s\\n' dw start",
  ]

  // Act
  const results = commands.map((command) => startsAWalkthrough(command))
  const plainBodyResults = plainBody.map((command) => startsAWalkthrough(command))

  // Assert
  expect(results).toEqual([true, true, true, true, true, true, true, true, true, true, true, true, true, false, false, false, false, false])
  expect(plainBodyResults).toEqual([false, true, false])
})

// Value: protects=issue 103: a substitution is read by itself and does not end the command it stands in: the words
//   behind it stay with that command, the word that held it has a mark in its place, and a here-document's body
//   adds no command but those of its substitutions;
//   fails_when=the words behind a substitution become a command of their own (a Note lost its --code, and
//   `echo "$(date) agent-desktop click"` was a click), the substitution's own command is lost, or a body's lines
//   come back as commands;
//   no_claim=what the three questions asked of these commands answer (the list tests above and in
//   hooks/register.test.ts)
test('a substitution is read by itself, and the words behind it stay with the command it stands in', () => {
  // Arrange
  const lines = [
    '"$DW" note "$(cat x.md)" --code a.ts:3',
    'echo `date` に dw press',
    '"$(git rev-parse --show-toplevel)/scripts/dw" front w-42',
    'diff <(sort a.txt) b.txt',
    'cat > p.md <<EOF\ndw front w-42\n$(date +%F)\nEOF\n$DW explain p.md',
    'echo "open $(echo "inner $(date)" never closed',
    'echo "$( (date) ) x" y',
  ]

  // Act
  const read = lines.map((line) => simpleCommands(line).map((cmd) => [cmd.exe, ...cmd.words]))

  // Assert
  expect(read).toEqual([
    [
      ['cat', 'x.md'],
      ['$DW', 'note', '$(…)', '--code', 'a.ts:3'],
    ],
    [['date'], ['echo', '$(…)', 'に', 'dw', 'press']],
    [
      ['git', 'rev-parse', '--show-toplevel'],
      ['$(…)/scripts/dw', 'front', 'w-42'],
    ],
    [
      ['sort', 'a.txt'],
      ['diff', '<(…)', 'b.txt'],
    ],
    [['cat'], ['date', '+%F'], ['$DW', 'explain', 'p.md']],
    // A substitution that is never closed still stands in a command
    [['date'], ['echo', 'inner $(…)', 'never', 'closed'], ['echo', 'open $(…)']],
    // A parenthesis inside a substitution does not end it
    [['date'], ['echo', '$(…) x', 'y']],
  ])
})

// Value: protects=issue 80: rules reach the agent before a prepared step can act;
//   fails_when=a deferred Pause slips past the rules or a label alone holds a reading card;
//   no_claim=which Pause the debugger reaches
test('starting a Pause or arming a prepared step needs the rules, reading alone does not', () => {
  // Arrange
  const commands = [
    '$DW pause s --at src/a.ts:10',
    '$DW wait-user --read page --then pause s --at src/a.ts:10',
    '$DW wait-user --read page --then note chapter.md',
    "echo 'dw wait-user --read page --then pause s' | sh",
    '$DW wait-user --read page --button "--then"',
    '$DW wait-user --read page',
  ]

  // Act
  const actions = commands.map((command) => actsOnAnApp(command))

  // Assert
  expect(actions).toEqual([true, true, true, true, false, false])
})

// Value: protects=the arguments actually passed to dw, including a process substitution.
//   fails_when=the scanner drops a generated path or keeps a redirect target. no_claim=executing the shell
test('process substitutions occupy their argument position unless they feed a redirect', () => {
  // Arrange
  const line = 'diff <(sort a) >(tee b) < <(cat c)'
  // Act
  const commands = simpleCommands(line)
  // Assert
  expect(commands.map(command => [command.exe, ...command.words])).toEqual([
    ['sort', 'a'], ['tee', 'b'], ['cat', 'c'], ['diff', '<(…)', '>(…)'],
  ])
})

// Value: protects=issue 136, every dw command keeps both outputs visible.
//   fails_when=the first redirect wins or an append gets through. no_claim=dynamic file names
test('dw output checks follow the final destinations of stdout and stderr in shell order', () => {
  // Arrange
  const redirects = [
    '>/dev/null 1>&2', '2>/dev/null 2>&1', '&>/dev/null >out 2>err', '2>&1 >out',
    '>/dev/null 2>&1 >out', '1>>/dev/null', '2>> /dev/null', '>> /dev/null', '&>>/dev/null',
    '3>/dev/null 1>&3', '3>/dev/null', '2>&1 >/dev/null 1>out', '2>err >/dev/null 1>&2',
  ]
  // Act
  const refused = redirects.map(redirect => actionRefusal('dw windows ' + redirect) !== undefined)
  // Assert
  expect(refused).toEqual([false, false, false, false, true, true, true, true, true, true, false, false, false])
})
