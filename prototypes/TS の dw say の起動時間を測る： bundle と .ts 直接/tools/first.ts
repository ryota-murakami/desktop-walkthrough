import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { environment, placeIn, startHudStandIn, writeState } from './prepare.ts'
import { ways } from './ways.ts'

// The first `dw say` of a new version: each round copies the files to a new folder, runs once, then a second time.
// The bytes are in the disk cache, so this is what macOS and the runtime do for a file they have not run yet

const place = placeIn(process.argv[2] ?? '')
const ROUNDS = 8
const wanted = ['bash scripts/dw', 'Node, bundle', 'Bun, bundle', 'bun compile, executable', 'bun compile --no-compile-runtime']
const hud = startHudStandIn()
const rows = new Map<string, { first: number[]; second: number[] }>()
try {
  writeState(place, hud.pid)
  const env = environment(place)
  for (let round = 0; round < ROUNDS; round++) {
    for (const way of ways(place).filter((one) => wanted.includes(one.name) && one.size !== 'say alone')) {
      const folder = `${place.root}/first-${process.pid}-${round}`
      mkdirSync(folder, { recursive: true })
      const command = way.command.map((word) => {
        if (!word.startsWith(place.plugin)) return word
        const copy = `${folder}/${word.slice(place.plugin.length + 1).replaceAll('/', '-')}`
        // Read and write, not clonefile: the copy is a file of its own, as a download is
        spawnSync('/bin/dd', [`if=${word}`, `of=${copy}`, 'bs=1m'], { stdio: 'ignore' })
        spawnSync('/bin/chmod', ['755', copy])
        return copy
      })
      const [program, ...before] = command
      const took = [0, 1].map(() => {
        const began = process.hrtime.bigint()
        const result = spawnSync(program!, [...before, 'say', '注文の一覧を開きます'], { env, stdio: 'ignore' })
        if (result.status !== 0) throw new Error(`${way.name} ended with ${result.status}`)
        return Number(process.hrtime.bigint() - began) / 1e6
      })
      const row = rows.get(way.name) ?? { first: [], second: [] }
      row.first.push(took[0]!)
      row.second.push(took[1]!)
      rows.set(way.name, row)
    }
  }
} finally {
  hud.stop()
  for (let round = 0; round < ROUNDS; round++) rmSync(`${place.root}/first-${process.pid}-${round}`, { recursive: true, force: true })
}
const median = (list: number[]) => list.toSorted((a, b) => a - b)[Math.ceil(list.length / 2) - 1]!.toFixed(0)
console.log('| way (whole dw) | first run of a new file, median | slowest | second run, median |\n| --- | --- | --- | --- |')
for (const [name, { first, second }] of rows) console.log(`| ${name} | ${median(first)} | ${Math.max(...first).toFixed(0)} | ${median(second)} |`)
