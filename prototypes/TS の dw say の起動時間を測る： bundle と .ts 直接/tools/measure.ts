import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { environment, placeIn, prepare, startHudStandIn, writeState } from './prepare.ts'
import { ways, type Way } from './ways.ts'

// node tools/measure.ts <scratch folder> --prepare     make the copy of the plugin and build
// node tools/measure.ts <scratch folder> [runs] [out]  time each way, all ways in turn, in a new order each round

const [root = '', second = '100', out] = process.argv.slice(2)
if (second === '--prepare') {
  prepare(root)
  process.exit(0)
}
const runs = Number(second)
const place = placeIn(root)
const all: Way[] = [
  ...ways(place),
  { name: '/usr/bin/true', size: 'baseline', command: ['/usr/bin/true'] },
]
const hud = startHudStandIn()
const times = new Map(all.map((way) => [way, [] as number[]]))
// From dw.in to dw.out: the part dw timing and scripts/dw-bench count as "dw + HUD"
const logged = new Map(all.map((way) => [way, [] as number[]]))
const before = loadavg()[0]!
try {
  writeState(place, hud.pid)
  // Three rounds first that count for nothing: the files are then in the disk cache for every way
  for (let round = -3; round < runs; round++) {
    const order = all.map((way) => ({ way, at: Math.random() })).sort((a, b) => a.at - b.at)
    for (const { way } of order) {
      const [program, ...first] = way.command
      const env = environment(place, way.findsFolder)
      const began = process.hrtime.bigint()
      const result = spawnSync(program!, [...first, 'say', '注文の一覧を開きます。確認のためです'], { env, stdio: 'ignore' })
      const took = Number(process.hrtime.bigint() - began) / 1e6
      if (result.status !== 0) throw new Error(`${way.size}, ${way.name} ended with ${result.status}`)
      if (round < 0) continue
      times.get(way)!.push(took)
      if (way.size === 'baseline') continue
      const [marked, ended] = readFileSync(`${place.state}/timing/dw.tsv`, 'utf8').trimEnd().split('\n').slice(-2).map((line) => Number(line.split('\t')[0]))
      logged.get(way)!.push(ended! - marked!)
    }
  }
} finally {
  hud.stop()
}
// Nearest rank, as scripts/dw-bench takes its 95th percentile
const rank = (sorted: number[], part: number) => sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)]!
console.log(`${runs} runs each, load average ${before.toFixed(1)} before and ${loadavg()[0]!.toFixed(1)} after\n`)
console.log('| size | way | fastest | median | p95 | dw.in to dw.out, median |\n| --- | --- | --- | --- | --- | --- |')
for (const [way, list] of times) {
  const sorted = list.toSorted((a, b) => a - b)
  console.log(`| ${way.size} | ${way.name} | ${sorted[0]!.toFixed(1)} | ${rank(sorted, 0.5).toFixed(1)} | ${rank(sorted, 0.95).toFixed(1)} | ${way.size === 'baseline' ? '' : rank(logged.get(way)!.toSorted((a, b) => a - b), 0.5)} |`)
}
if (out) writeFileSync(out, JSON.stringify([...times].map(([way, list]) => ({ size: way.size, name: way.name, ms: list, logged: logged.get(way) })), null, 1))
