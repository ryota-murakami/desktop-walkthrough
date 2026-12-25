import { start, UsageError } from './lib/command.ts'
import { ROOT } from './lib/root.ts'
import { checkHudCases, type HudCase, readHudCases, SUITES } from './static/hudCases.ts'

const USAGE = `hud-cases — the test cases of the HUD, read out of hud-tests/: each one's id, title, place and what it protects.

Why it exists: the developer's guide held a list of the cases, written by hand, 134 KB of it. Every new test changed
it, two branches that added one collided there, and nobody saw a row that no longer said what its test does (issue 266).
The tests say it themselves. This prints it and writes nothing. scripts/check runs the same check as --check.

Usage: scripts/hud-cases                      every case, a line each: <suite>/<id>, the title, the file and the line
       scripts/hud-cases W41                  one case whole: its title, its place and its \`// Value:\` comment. An id that
       scripts/hud-cases acting/W41           two suites have shows both, unless the suite is named
       scripts/hud-cases --grep <words>       the cases whose title or comment holds the words, in capitals or not
       scripts/hud-cases --free W acting      the id for a new case of that suite: the highest number and one
       scripts/hud-cases --check              what is wrong: an id twice in a suite, a case without a title, a suite without
                                              a case. The cases without a \`// Value:\` comment are counted, and pass
       scripts/hud-cases -h | --help          this text
The suites: unit, acting, preview, preview-pointer, mirror-pointer. The ids: U and V unit, W acting and preview, R captures,
P the real pointer, S what a run sets up.

Exit: 0 done; 1 --check found something, or no case has that id or those words; 2 usage
`

await start({ name: 'hud-cases', usage: USAGE, run })

function run([command, ...words]: string[]): number {
  if (command === '--check') {
    const notes: string[] = []
    const problems = checkHudCases(ROOT, (line) => notes.push(line))
    say(...problems, ...notes)
    return problems.length === 0 ? 0 : 1
  }
  const { cases } = readHudCases(ROOT)
  if (command === undefined) {
    say(...cases.map(oneLine))
    return 0
  }
  if (command === '--grep') return grep(cases, words.join(' ').toLowerCase())
  if (command === '--free') {
    say(freeId(cases, words))
    return 0
  }
  const [, suite, id] = /^(?:([a-z-]+)\/)?([A-Z]\d+)$/.exec(command) ?? []
  if (id === undefined || words.length > 0) throw new UsageError(`unknown argument: ${command}`)
  if (suite !== undefined && !SUITES.some((one) => one === suite))
    throw new UsageError(`there is no suite ${suite}`)
  const found = cases.filter((one) => one.id === id && (suite === undefined || one.suite === suite))
  if (found.length === 0) {
    process.stderr.write(`hud-cases: no case ${command}\n`)
    return 1
  }
  say(found.map(whole).join('\n\n'))
  return 0
}

function grep(cases: readonly HudCase[], asked: string): number {
  if (asked === '') throw new UsageError('--grep takes the words to look for')
  const found = cases.filter((one) =>
    `${one.title ?? ''}\n${one.value.replaceAll(/\s+/g, ' ')}`.toLowerCase().includes(asked),
  )
  say(...found.map(oneLine))
  return found.length > 0 ? 0 : 1
}

function freeId(cases: readonly HudCase[], [letter = '', suite, ...more]: string[]): string {
  if (!/^[A-Z]$/.test(letter) || !SUITES.some((one) => one === suite) || more.length > 0) {
    throw new UsageError('--free takes a letter and a suite: --free W acting')
  }
  const taken = cases
    .filter((one) => one.suite === suite && one.id.startsWith(letter))
    .map((one) => Number(one.id.slice(1)))
  return `${letter}${Math.max(0, ...taken) + 1}`
}

function oneLine(one: HudCase): string {
  return `${one.suite}/${one.id}\t${one.title ?? '(no title)'}\t${one.file}:${one.line}`
}

function whole(one: HudCase): string {
  const value = one.value === '' ? '(no // Value: comment)' : one.value
  return `${one.suite}/${one.id}  ${one.title ?? '(no title)'}\n${one.file}:${one.line}\n${value}`
}

function say(...lines: string[]): void {
  for (const line of lines) process.stdout.write(`${line}\n`)
}
