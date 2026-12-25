import { Ended } from '../gui/ending.ts'
import { complain } from '../gui/print.ts'

const USAGE =
  'usage: scripts/dw-bench [--session [--playground]|--pause] [--runs N] [--model MODEL] [--effort LEVEL] [--read SECONDS] [--out DIR] [--press click|file]'

/** What scripts/dw-bench was asked to measure. */
export interface BenchOptions {
  /** The commands' share alone; with an idle `dw pause` prepared instead of a Note; or a real session as the agent. */
  mode: 'commands' | 'pause' | 'session'
  /** Playground is pressed on the first reading card of each session, before its 次へ. */
  playground: boolean
  /** The measured runs after the warm-up. */
  runs: number
  /** Where the results go; a new folder when left out. */
  out: string | undefined
  press: 'click' | 'file'
  model: string
  effort: string
  /** How many seconds the first page is read before 次へ. */
  readSeconds: number
  /** The limits of a step of a session, in seconds: the first card, and each one after it. */
  firstSeconds: number
  laterSeconds: number
  warmUp: boolean
}

/** Ends the bench with 2 before it built or started anything, and says why. */
export function notRun(why: string): never {
  return refuse(`dw-bench: not run: ${why}`)
}

function refuse(line: string): never {
  complain(line)
  throw new Ended(2)
}

const VALUES = ['--runs', '--out', '--press', '--model', '--effort', '--read'] as const
const FLAGS = ['--pause', '--session', '--playground'] as const

function matching(name: string, text: string, pattern: RegExp, what: string): string {
  return pattern.test(text) ? text : refuse(`dw-bench: ${name} takes ${what}`)
}

/** Reads the arguments and the bench's variables. Ends the bench with 2 for one it does not take. */
export function readOptions(args: readonly string[]): BenchOptions {
  const values = new Map<string, string>()
  const flags = new Set<string>()
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (VALUES.some((one) => one === word)) {
      values.set(word, args[++at] || refuse(`dw-bench: ${word} takes a value\n${USAGE}`))
    } else if (FLAGS.some((one) => one === word)) flags.add(word)
    else refuse(USAGE)
  }
  const word = /^[A-Za-z0-9._-]+$/
  const seconds = (name: string, usual: string): number => {
    const text = process.env[name] || usual
    return Number(matching(name, text, /^[1-9][0-9]*$/, 'a positive number of seconds'))
  }
  const runs = matching('--runs', values.get('--runs') ?? '10', /^[1-9][0-9]?$/, 'a number from 1 to 99')
  const press = matching('--press', values.get('--press') ?? 'click', /^(?:click|file)$/, 'click or file')
  const options: BenchOptions = {
    mode: 'commands',
    playground: flags.has('--playground'),
    runs: Number(runs),
    out: values.get('--out'),
    press: press === 'click' ? 'click' : 'file',
    model: matching('--model', values.get('--model') ?? 'opus', word, 'a model name'),
    effort: matching('--effort', values.get('--effort') ?? 'max', word, 'a level'),
    readSeconds: Number(matching('--read', values.get('--read') ?? '20', /^[0-9]+$/, 'a number of seconds')),
    firstSeconds: seconds('DW_BENCH_FIRST_S', '300'),
    laterSeconds: seconds('DW_BENCH_LATER_S', '180'),
    warmUp: process.env['DW_BENCH_NO_WARMUP'] !== '1',
  }
  const [session, pause] = [flags.has('--session'), flags.has('--pause')]
  if (session && pause) notRun('cannot combine --session and --pause')
  if (options.playground && !session) {
    notRun(
      "--playground needs --session: only a session's agent arms the card again after a Playground press",
    )
  }
  if (session) options.mode = 'session'
  if (pause) options.mode = 'pause'
  return options
}
