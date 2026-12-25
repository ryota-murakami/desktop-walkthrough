import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { environment, placeIn, startHudStandIn, writeState, type Place } from './prepare.ts'
import { ways } from './ways.ts'

// Every way does what bash does: exit status, output and each file of the state folder and the Record, times replaced.
// Run it before measure.ts: a way that does less work would look fast

interface Case {
  name: string
  args: string[]
  env?: Record<string, string>
  arrange?: (place: Place) => void
}

const cases: Case[] = [
  { name: 'a line during a walkthrough', args: ['say', '注文の一覧を開きます。確認のためです'] },
  { name: 'several words', args: ['say', '注文を', '開きます'] },
  { name: 'no section', args: ['say', 'x'], arrange: (place) => rmSync(`${place.state}/step`) },
  { name: 'a line over 70 characters', args: ['say', 'あ'.repeat(71)] },
  { name: 'an empty 「」', args: ['say', '「 」を開きます'] },
  { name: 'an empty 『』', args: ['say', '『』を開きます'] },
  { name: 'a line that starts with a counter', args: ['say', ' 行目を開きます'] },
  { name: 'a line that starts with を', args: ['say', 'を開きます'] },
  { name: 'a line that starts with a particle', args: ['say', 'の一覧を開きます'] },
  { name: 'は行 is no particle', args: ['say', 'は行を開きます'] },
  { name: 'Stop is on', args: ['say', 'x'], arrange: (place) => writeFileSync(`${place.state}/bridge/stop`, 'on\n') },
  { name: 'another session', args: ['say', 'x'], env: { CLAUDE_CODE_SESSION_ID: 'other' } },
  { name: 'no walkthrough', args: ['say', 'x'], arrange: (place) => {
    for (const file of ['bridge/owner', 'hud.pid', 'record_dir']) rmSync(`${place.state}/${file}`)
    rmSync(`${place.state}/timing`, { recursive: true })
  } },
  { name: 'a Caption is on screen', args: ['say', 'x'], arrange: (place) => writeFileSync(`${place.state}/bridge/caption.json`, '{}') },
  { name: 'the status line is a folder', args: ['say', 'x'], arrange: (place) => {
    rmSync(`${place.state}/status.txt`)
    writeFileSync(`${place.state}/activity-narration`, '')
    spawnSync('/bin/mkdir', [`${place.state}/status.txt`])
  } },
  { name: 'the journal is a link', args: ['say', 'x'], arrange: (place) => {
    rmSync(`${place.record}/journal.md`)
    spawnSync('/bin/ln', ['-s', '/dev/null', `${place.record}/journal.md`])
  } },
]

/** Every file under the state and the Record with its mode and its words, clock times and milliseconds replaced. */
function snapshot(place: Place): string {
  const lines: string[] = []
  for (const root of [place.state, place.config]) {
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true }).sort((a, b) => join(a.parentPath, a.name).localeCompare(join(b.parentPath, b.name)))) {
      const path = join(entry.parentPath, entry.name)
      if (!entry.isFile()) { lines.push(`${path} ${entry.isDirectory() ? 'folder' : 'link'}`); continue }
      const text = readFileSync(path, 'utf8').replace(/\b\d\d:\d\d:\d\d\b/g, 'TIME').replace(/^\d{13}\t/gm, 'MS\t')
      lines.push(`${path} ${(statSync(path).mode & 0o777).toString(8)} ${path.endsWith('index.html') ? text.length : JSON.stringify(text)}`)
    }
  }
  return lines.join('\n')
}

const root = process.argv[2] ?? ''
const place = placeIn(root)
if (!existsSync(place.plugin)) throw new Error('run measure.ts --prepare first')
const hud = startHudStandIn()
let different = 0
let compared = 0
try {
  for (const one of cases) {
    let expected: string | undefined
    for (const way of ways(place)) {
      writeState(place, hud.pid)
      one.arrange?.(place)
      const [program, ...before] = way.command
      const result = spawnSync(program!, [...before, ...one.args], { env: environment(place, way.findsFolder, one.env), encoding: 'utf8' })
      const outcome = `status ${result.status}\nstdout ${result.stdout}\nstderr ${result.stderr}\n${snapshot(place)}`
      // The first way is bash: what every other one has to match
      if (expected === undefined) { expected = outcome; console.log(`${one.name}: bash ends with ${result.status}`); continue }
      compared++
      if (outcome === expected) continue
      different++
      const was = expected.split('\n')
      console.log(`  ✗ ${way.size}, ${way.name}\n${outcome.split('\n').filter((line) => !was.includes(line)).map((line) => `      ${line.slice(0, 300)}`).join('\n')}`)
    }
  }
} finally {
  hud.stop()
}
console.log(`${cases.length} cases, ${compared} comparisons with bash, ${different} different`)
process.exitCode = different === 0 ? 0 : 1
