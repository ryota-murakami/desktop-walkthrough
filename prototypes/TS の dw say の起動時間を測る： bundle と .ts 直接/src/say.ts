import { appendFileSync, closeSync, openSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { ensureHud } from './hud.ts'
import { stopGate } from './session.ts'
import { BRIDGE, DW_HOME, Exit, clock, isFile, isFolder, isWritable, leftOut, plainOrAbsent, readText } from './state.ts'

const COUNTERS = ['行目', '列目', '番目', '件目', '個目', '回目', '枚目', '段目', 'つ目', 'ページ目', '文字目']
const PARTICLE = /^[にへとでのがはも][\u{4E00}-\u{9FFF}\u{30A1}-\u{30FA}A-Za-z0-9\u{FF10}-\u{FF19}\u{FF21}-\u{FF3A}\u{FF41}-\u{FF5A}「『（("“]/u

/**
 * `say_rejected` of scripts/dw: a line with a value missing is no sentence the owner can read.
 *
 * @returns What is missing, or undefined when the line may be shown.
 */
export function sayRejected(raw: string): string | undefined {
  const bare = raw.replace(/[ \t\n\v\f\r　]/g, '')
  if (bare.includes('「」')) return 'empty 「」'
  if (bare.includes('『』')) return 'empty 『』'
  const line = raw.replace(/^[ \t\n　]+/, '')
  const counter = COUNTERS.find((word) => line.startsWith(word))
  if (counter) return `starts with ${counter}`
  if (line.startsWith('を')) return 'starts with を'
  // は行 names a row of the kana table. Its first character is part of the noun
  if (!line.startsWith('は行') && PARTICLE.test(line)) return 'starts with a particle'
  return undefined
}

/** `write_status` of scripts/dw: the HUD reads text and mtime from one descriptor, so the whole file is replaced. */
function writeStatus(text: string): void {
  const path = `${DW_HOME}/status.txt`
  const staged = `${DW_HOME}/.status.${process.pid}`
  try {
    if (!plainOrAbsent(path) || (isFile(path) && !isWritable(path))) throw new Error('not a plain file')
    writeFileSync(staged, `${text}\n`, { flag: 'wx', mode: 0o600 })
    renameSync(staged, path)
  } catch {
    rmSync(staged, { force: true })
    throw new Exit(1, `dw: the line was not shown (${path} could not be written)`)
  }
}

/** `mark_narration` of scripts/dw: `touch` on the file whose age the bar reads. */
function markNarration(): void {
  const path = `${DW_HOME}/activity-narration`
  const now = new Date()
  try {
    utimesSync(path, now, now)
  } catch {
    closeSync(openSync(path, 'a'))
  }
}

/** `journal` of scripts/dw: one line in the journal of the Record of this walkthrough. */
function journal(line: string): void {
  const folder = (readText(`${DW_HOME}/record_dir`) ?? '').replace(/\n+$/, '')
  if (folder === '' || !isFolder(folder)) return
  const file = `${folder}/journal.md`
  if (!plainOrAbsent(file)) {
    process.stderr.write(`dw: ${file} is a link or not a plain file: the journal line was not written (put the record's own journal.md there)\n`)
    return
  }
  appendFileSync(file, `- ${clock()} ${line}\n`)
}

/** `cmd_say` of scripts/dw without `--near`. Called by main.ts for `dw say`. */
export function say(args: string[], pluginFolder: string): void {
  stopGate()
  if (args[0] === '--near') leftOut('--near (the Caption waits for the HUD)')
  const sentence = args.join(' ')
  const detail = sayRejected(sentence)
  if (detail) throw new Exit(1, `dw: the line was not shown: a value is missing (${detail}). Say it again with the value in it`)
  const length = [...sentence].length
  if (length > 70) {
    process.stderr.write(`dw say: this line has ${length} characters and the bar shows about 70. The user can open the whole line.\n`)
  }
  ensureHud(pluginFolder)
  markNarration()
  const step = (readText(`${DW_HOME}/step`) ?? '').replace(/\n+$/, '')
  const text = `${step === '' ? '' : `【${step}】 `}${sentence}`
  writeStatus(text)
  appendFileSync(`${DW_HOME}/narration.log`, `${clock()} ${text}\n`)
  if (!process.env['DW_JOURNAL_SKIP']) journal(`▶ ${sentence}`)
  rmSync(`${BRIDGE}/caption.json`, { force: true })
}
