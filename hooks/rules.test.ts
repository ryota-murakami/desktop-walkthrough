import { expect, test } from 'claude-code/testing'
import {
  actionRefusal,
  actsOnAnApp,
  simpleCommands,
  startsAWalkthrough,
  startStandsInAFile,
  waitsWhileTyping,
} from './commands'
import { parseRulesList, parseRulesRecord, rulePath, rulesMessage } from './rules'

// Value: protects=issue 101: the Rules message holds every Rule file whole, each under the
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
  const message = rulesMessage(texts, '/plugins/desktop-walkthrough/0.21.2')

  // Assert
  expect(message).toEqual({
    text: [
      '[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin in /plugins/desktop-walkthrough/0.21.2. They are in force now. Every rule file is in this message: read none of them again.',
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
  const message = rulesMessage(texts, '/plugins/desktop-walkthrough/0.21.2')

  // Assert
  expect(message).toEqual({
    text: [
      '[desktop-walkthrough] The rules of this walkthrough, handed to you by the plugin in /plugins/desktop-walkthrough/0.21.2. They are in force now. 1 rule file could not be read and is named below as missing (notes); every other rule file is in this message: read none of those again.',
      '===== notes: ~/.config/desktop-walkthrough/notes.md is missing =====',
      '===== hud: references/hud.md =====\n# The HUD\n',
      '[desktop-walkthrough] End of the rules: 1 file.',
    ].join('\n\n'),
    files: [{ name: 'hud', chars: 10 }],
    missing: ['notes'],
  })
})

// Value: protects=issue 101: the Bridge reads the names and paths from scripts/rules in order.
//   fails_when=a comment or a name without a path becomes a Rule file, or the order changes.
//   no_claim=that dw reads the same list the same way (packages/dw)
test('the Bridge reads Rule files in order and skips comments, blank lines and names without paths', () => {
  // Arrange
  const list = [
    '# The rule files of a walkthrough',
    'skill                SKILL.md',
    'hud                  references/hud.md',
    '',
    'notes                ~/.config/desktop-walkthrough/notes.md   # private',
    'nameonly',
  ].join('\n')

  // Act
  const files = parseRulesList(list)

  // Assert
  expect(files).toEqual([
    { name: 'skill', path: 'SKILL.md' },
    { name: 'hud', path: 'references/hud.md' },
    { name: 'notes', path: '~/.config/desktop-walkthrough/notes.md' },
  ])
})

// Value: protects=issue 101: Rule files resolve under the plugin or the home folder.
//   fails_when=the Bridge reads ~ as a folder inside the plugin.
//   no_claim=that the files exist there (dw doctor)
test('the Bridge reads guides from the plugin and private notes from the home folder', () => {
  // Arrange
  const files = parseRulesList('skill SKILL.md\nhud references/hud.md\nnotes ~/.config/desktop-walkthrough/notes.md\n')

  // Act
  const paths = files.map((file) => rulePath(file, '/plugin', '/Users/owner'))

  // Assert
  expect(paths).toEqual([
    '/plugin/SKILL.md',
    '/plugin/references/hud.md',
    '/Users/owner/.config/desktop-walkthrough/notes.md',
  ])
})

// Value: protects=issue 101: the Bridge reads older records and keeps the Row when present.
//   fails_when=a broken record counts as a Hand-over or a valid record loses its Row.
//   no_claim=when a Session can reuse the record (hooks/register.test.ts)
test('a Hand-over survives unknown fields and a missing Row id, while a broken record counts as no Hand-over', () => {
  // Arrange
  const written = '{"session":"sess-1","state":"in force","at":1700000000000,"why":"compaction","files":[{"name":"hud","chars":10}],"missing":["notes"],"row":"row-1","extra":2}'

  // Act
  const record = parseRulesRecord(written)
  const earlier = parseRulesRecord('{"session":"sess-1","state":"handed","at":1700000000000}')
  const truncated = parseRulesRecord('{"session":"sess-1","state":"read"')
  const invalid = parseRulesRecord('{"session":"sess-1","state":"read","at":1}')

  // Assert
  expect(record).toEqual({
    session: 'sess-1',
    state: 'in force',
    at: 1700000000000,
    why: 'compaction',
    files: [{ name: 'hud', chars: 10 }],
    missing: ['notes'],
    row: 'row-1',
  })
  expect(earlier).toEqual({ session: 'sess-1', state: 'handed', at: 1700000000000, why: 'start', files: [], missing: [] })
  expect(truncated).toBeUndefined()
  expect(invalid).toBeUndefined()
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
    // Issue 244: after the press it brings the windows to the front and places them itself
    '$DW act "Show the orders" --left w-42 --right explainer',
    '$DW act "Show the orders" --full w-42',
    // Issue 300: what the shell makes of the window's word is not always seen here, so the rules come first whatever it is
    '$DW act "Show the orders" --full "$window"',
    '$DW act "Show the orders" --full w-*',
    'echo w-42 | xargs -I WIN "$DW" act "Show the orders" --full WIN',
  ]
  const notActing = [
    '$DW act "Close the window" --as-is "it only closes"',
    '$DW act --end',
    // Issue 300: a Diff page takes no keyboard
    '$DW diff show 2',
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

/** A text that names a start and an action, as a note about this plugin does, with a line of its own for each. */
const PROSE = 'dw go demo\n$DW press Return\n'

/** The same calls with the action written as `dw press` too: a program in a variable makes the check careful by itself. */
const inBothSpellings = (calls: string[]) =>
  calls.flatMap((call) => [call, call.replaceAll('$DW press', 'dw press')])

/** What the three questions of the Bridge answer about a call: it starts a walkthrough, it acts, it waits for the user's typing. */
const answersOf = (command: string) => [
  startsAWalkthrough(command),
  actsOnAnApp(command),
  waitsWhileTyping(command),
]

// Value: protects=issue 265: a note, a commit's text or a script for Python that names dw go and dw press is no
//   walkthrough, whatever else the call runs: the agent that develops this plugin was refused 41 such calls in a week;
//   fails_when=a program in a variable, or a shell with a file and a redirection, makes the whole call's text count again;
//   no_claim=a script that Python runs itself
test('a text that no shell gets to run starts and acts in nothing', () => {
  // Arrange
  const calls = [
    `cat > notes.md <<'EOF'\n${PROSE}EOF`,
    `cat > notes.md <<'EOF'\n${PROSE}EOF\n"$LOG" "wrote the notes"`,
    `cat > notes.md <<'EOF'\n${PROSE}EOF\nbash other.sh > out.txt`,
    `cat <<\\EOF >> docs/notes.md 2>/dev/null\n${PROSE}EOF\n"$LOG" done`,
    `tee -a docs/notes.md <<"EOF"\n${PROSE}EOF\nbash other.sh > out.txt`,
    `cat > "\${DOCS}/notes.md" <<'EOF'\n${PROSE}EOF\n"$LOG" "wrote $DOCS"`,
    `cat > "$DOCS/notes.md" <<'EOF'\n${PROSE}EOF\nfor f in *.sh; do bash -n "$f"; done; "$LOG" done`,
    `cat <<'EOF'\n${PROSE}EOF\n"$LOG" done`,
    `python3 - <<'PY'\nprint("""${PROSE}""")\nPY\nbash other.sh > out.txt`,
    `python3 - <<'PY'\nopen("scripts/check").write("""${PROSE}""")\nPY\nbash -n scripts/check && "$LOG" done`,
    `python3 - <<'PY'\nprint("""${PROSE}""")\nPY\nbash -c 'bash other.sh' > out.txt`,
    `cat > one.md <<'A'\n${PROSE}A\ncat > two.md <<'B'\n${PROSE}B\n"$LOG" done`,
  ]
  // Act
  const answers = calls.map(answersOf)
  // Assert
  expect(answers).toEqual(calls.map(() => [false, false, false]))
})

// Value: protects=issue 101 and issue 265: a here-document that a shell gets to run is still read: written to a file
//   that the call runs, piped or handed to a shell, expanded by the shell, or in a place where nobody can tell;
//   fails_when=a walkthrough starts and acts in one call, before the plugin could hand over its rules, because the start
//   was taken for a note;
//   no_claim=a file run by its own path (./a.sh), which the check has never read
test('a here-document that a shell may run still starts and acts', () => {
  // Arrange
  const calls = [
    `cat > a.sh <<'EOF'\n${PROSE}EOF\nbash a.sh`,
    `cat > /tmp/x/a.sh <<'EOF'\n${PROSE}EOF\ncd /tmp/x && source a.sh > out.txt`,
    `tee a.sh <<'EOF' | bash\n${PROSE}EOF`,
    `cat <<'EOF' | bash\n${PROSE}EOF`,
    `bash <<'EOF'\n${PROSE}EOF`,
    `cat <<EOF\n$(dw go demo)\n$($DW press Return)\nEOF`,
    // The file's name stands in a variable
    `cat > "$F" <<'EOF'\n${PROSE}EOF\nbash "$F"`,
    `cat <<'EOF' | "$SHELL"\n${PROSE}EOF`,
    `F=a; cat > "$F.md" <<'EOF'\n${PROSE}EOF\nbash a.md > out.txt`,
    `F=a.md; cat > a.md <<'EOF'\n${PROSE}EOF\n"$SHELL" "$F"`,
    `F=a.sh; cat > "$F" <<'EOF'\n${PROSE}EOF\nbash a.sh > out.txt`,
    `cat > /tmp/x/a.sh <<'EOF'\n${PROSE}EOF\nfor f in /tmp/x/*; do bash "$f"; done`,
    // Two files, of which one is run; and a file that another file of the call runs
    `tee notes.md a.sh <<'EOF'\n${PROSE}EOF\nbash a.sh > out.txt`,
    `cat > a.sh <<'A'\nsource b.sh\nA\ncat > b.sh <<'B'\n${PROSE}B\nbash a.sh > out.txt`,
    `bash <<'A' > out.txt\nsource b.sh\nA\ncat > b.sh <<'B'\n${PROSE}B`,
    // What a group or a substitution prints goes on from there
    `{ cat <<'EOF'\n${PROSE}EOF\n} | bash`,
    `if true; then cat <<'EOF'\n${PROSE}EOF\nfi | bash`,
    `bash -c "$(cat <<'EOF'\n${PROSE}EOF\n)"`,
    // Python writes the script that the call runs
    `python3 - <<'PY'\nopen("a.sh", "w").write("""${PROSE}""")\nPY\nbash a.sh > out.txt`,
    `python3 - <<'PY'\nopen("a.sh", "w").write("""${PROSE}""")\nPY\nbash -c "cd . && bash a.sh"; "$LOG" done`,
    `python3 - <<'PY' | bash\nprint("""${PROSE}""")\nPY`,
    // Programs that may hand it to a shell elsewhere
    `ssh other <<'EOF' > out.txt\n${PROSE}EOF\n"$LOG" done`,
    `"$RUN" <<'EOF'\n${PROSE}EOF`,
  ]
  // Act
  const passed = inBothSpellings(calls).filter((command) => answersOf(command).includes(false))
  // Assert
  expect(passed).toEqual([])
})

// Value: protects=issue 101 and issue 265: the ways an ordinary shell line runs a file or a text without its name standing
//   behind bash: through its input, a pipe, xargs, eval, a pattern, a second script, a variable, a name that Python makes
//   up, a function, another spelling. The review of issue 265 let each of them through a check that knew the usual ways;
//   fails_when=one of them is taken for a note, so that a walkthrough starts and acts before its rules are there;
//   why_new=the test above has the plain ways; no_claim=a file run by its own path, and what Python runs itself
test('a text that reaches a shell by a side way still starts and acts', () => {
  // Arrange
  const script = `<<'EOF'\n${PROSE}EOF`
  const python = `python3 - <<'PY'\nopen("one.sh", "w").write("""${PROSE}""")\nPY`
  const calls = [
    ...[
      'bash < one.sh',
      '"$SHELL" < one.sh',
      'env "$SHELL" one.sh',
      'cat one.sh | "$SHELL"',
      "$SHELL <<'E'\nbash one.sh\nE",
      'cat one.sh | bash',
      '"$SHELL" one.sh; "$LOG" x',
      'zsh -c "$(cat one.sh)"',
      'bash < "$S.sh"',
    ].map((run) => `${python}\n${run}`),
    ...[
      'cat d/*.sh | bash',
      'ls d/*.sh | xargs -n1 bash',
      'ls d | xargs -I{} bash d/{}',
      'eval "$(cat d/*.sh)"',
      "bash -c 'cat d/* | bash'",
      'find d -exec bash {} \\; ; "$LOG" x',
      'source <(cat d/*)',
      'bash < d/notes.md',
    ].flatMap((run) => [`cat > d/one.sh ${script}\n${run}`, `cat > d/notes.md ${script}\n${run}`]),
    `cat > d/one.sh ${script}\n"$SHELL" d/*.sh`,
    `cat > part1 ${script}\ncat part* > all.sh; bash all.sh`,
    `cat > part1.txt ${script}\ncat part* > all.sh; bash all.sh`,
    `cat > two.txt ${script}\nmv *.txt one.sh; bash one.sh > out`,
    `cat > two.txt ${script}\ncp two.{txt,bak} d; bash d/other > out`,
    `cat > d/one.md ${script}\ncat > run.sh <<'E'\nfor f in d/*; do bash "$f"; done\nE\nbash run.sh > out`,
    `cat > d/one.md ${script}\ncat > run.sh <<'E'\ncd d; ls | xargs -n1 bash\nE\nbash run.sh > out`,
    `cat > d/one.md ${script}\nbash <<'E' > out\nfor f in d/*; do bash "$f"; done\nE`,
    `cat > a.md <<'A'\nsource b.md\nA\ncat > b.md ${script}\nbash a.md > out`,
    `cat > part1.txt ${script}\nbash -c "cat part* > all; bash all" > out`,
    `part=part1; cat > part1.txt ${script}\ncat "$part.txt" > all.sh; bash all.sh`,
    `part=part1; cat > part1.txt ${script}\ncat "$part"* > all.sh; bash all.sh`,
    `RUN=bash; F=notes; cat > notes.md ${script}\n"$RUN" < "$F.md"`,
    `cat > notes.md ${script}\n"$LOG" x; ./notes.md`,
    `RUN=bash; F=notes; cat > notes.md ${script}\n"$RUN" "$F.md"`,
    `cat > notes.md ${script}\nbash -c 'source notes."md"' > out.txt`,
    `cat > notes.md ${script}\nbash -c "bash -c 'source no\\"te\\"s.md'" > out.txt`,
    `tee -- -steps.sh ${script}\nbash ./-steps.sh > out`,
    // The code that writes the script stands among Python's words, and the here-document is its data
    `python3 -c 'open("one.sh", "w").write(sys.stdin.read())' ${script}\nbash one.sh > out`,
    `python3 tools/unpack.py ${script}\nbash one.sh > out`,
    `cat > Makefile ${script}\n"$MAKE" all`,
    // Python takes the file's name from elsewhere, or makes it up
    `python3 - one.sh <<'PY'\nopen(sys.argv[1], "w").write("""${PROSE}""")\nPY\nbash one.sh > out`,
    `python3 - <<'PY'\nfor n in (1, 2): open(f"step{n}.sh", "w").write("""${PROSE}""")\nPY\nbash step1.sh > out`,
    `python3 - <<'PY'\nPath("one").with_suffix(".sh").write_text("""${PROSE}""")\nPY\nbash one.sh > out`,
    `python3 - <<'PY'\nPath("one").with_suffix(".sh").write_text("""${PROSE}""")\nPY\n"$SHELL" one.sh`,
    `python3 - > one.sh <<'PY'\nprint("""${PROSE}""")\nPY\nbash one.sh > out`,
    `python3 - <<'PY'\nopen("two.sh", "w").write("""${PROSE}""")\nPY\ncat > one.sh <<'E'\nsource two.sh\nE\nbash one.sh > out`,
    // The output goes on without a pipe behind the command
    `function steps {\ncat ${script}\n}\nsteps | bash`,
    `steps() {\ncat ${script}\n}\nsteps | bash`,
    `steps() cat ${script}\nsteps | bash`,
    `time -p { cat ${script}\n} | bash`,
    `{\ncat ${script}\n} > one.sh\nbash one.sh > out`,
    `function steps {\ncat ${script}\n}\nsteps > one.sh; bash one.sh > out`,
    `time -p { cat ${script}\n} > one.sh\nbash one.sh > out`,
    `T=$(cat ${script}\n); "$SHELL" -c "$T"`,
    `select x in a; do cat ${script}\ndone | bash`,
    `exec > one.sh; cat ${script}\nbash one.sh`,
    // Other ways to write a redirection, a name and a delimiter
    ...['>! one.sh', '>!one.sh', '1<> one.sh', '>! one.md', '1<>one.md'].map(
      (target) => `cat ${target} ${script}\nbash one.${target.endsWith('md') ? 'md' : 'sh'} > out`,
    ),
    `cat > "my steps.md" ${script}\nbash my\\ steps.md > out`,
    `cat > my\\ steps.md ${script}\nbash "my steps.md" > out`,
    `cat > Steps.md ${script}\nbash steps.md > out`,
    `cat > steps.md ${script}\nbash st""eps.md > out`,
    `tee steps.{md,txt} ${script}\nbash steps.md > out`,
    `cat > steps.md ${script}\nbash steps.{md,} > out`,
    `"$LOG" x\ncat <<"E\\$F"\nnote\nE$F\n${PROSE}`,
    `"$LOG" x\ncat <<'NEVER'\n${PROSE}`,
  ]
  // Act
  const passed = inBothSpellings(calls).filter((command) => answersOf(command).includes(false))
  // Assert
  expect(passed).toEqual([])
})

// Value: protects=issue 265: the check runs on every Bash call of every session, so no text makes it slow or ends it with
//   an error, however its here-documents name one another or its shells stand in one another;
//   fails_when=a chain of files is followed one round for each (47 s for 2000 of them), or a text in a text without end;
//   no_claim=the time of an ordinary call (under a millisecond)
test('a call with thousands of here-documents or shells in shells is read in a moment', () => {
  // Arrange
  const chain = Array.from(
    { length: 2000 },
    (_, at) => `cat > f${at}.md <<'E'\nsource f${at + 1}.md\nE\n`,
  ).join('')
  const many = Array.from({ length: 5000 }, (_, at) => `cat > f${at}.md <<'E'\nnote\nE\n`).join('')
  const calls = [
    `${chain}bash f0.md > out; dw go x; $DW press y`,
    `${many}"$LOG" dw go`,
    `cat > a.md <<'E'\nnote\nE\n${'eval '.repeat(20_000)}dw go; $DW press y`,
  ]
  const began = Date.now()
  // Act
  const answers = calls.map(answersOf)
  const elapsedMs = Date.now() - began
  // Assert
  expect(answers[0]).toEqual([true, true, true])
  expect(answers[2]).toEqual([true, true, true])
  expect(elapsedMs).toBeLessThan(5000)
})

// Value: protects=issue 265: a call that is refused for what stands in a file it writes is told how to go on: write, then
//   run; any other one is not, as there the words would point at a file that is not there;
//   fails_when=the sentence comes with a plain dw go && dw front, or is missing for the script an agent writes and runs;
//   no_claim=that the agent follows it
test('the start that stands in a file the call writes is told from one the call runs itself', () => {
  // Arrange
  const calls = [
    `cat > a.sh <<'EOF'\n${PROSE}EOF\nbash a.sh`,
    `cat > "$F" <<'EOF'\n${PROSE}EOF\nbash "$F"`,
    '$DW go demo && $DW front w-42',
    `cat > notes.md <<'EOF'\n${PROSE}EOF\n$DW go demo && $DW front w-42`,
    `cat <<'EOF' | bash\n${PROSE}EOF`,
    `cat > a.sh <<'EOF'\ndw press Return\nEOF\ndw go demo; bash a.sh`,
  ]
  // Act
  const answers = calls.map(startStandsInAFile)
  // Assert
  expect(answers).toEqual([true, true, false, false, false, false])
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
