/** The checks of the Rule files: what a walkthrough's agent is handed, and what they tell it to do. */
import { existsSync, lstatSync, readlinkSync } from 'node:fs'
import path from 'node:path'

import { filesIn, type Line, lineAsFound, linesOf, textOf } from '../lib/files.ts'
import { DW_SOURCES } from './dwSources.ts'

/** Guides under references/ that are no rule of a walkthrough. */
const NO_RULES = ['references/developing.md', 'references/incidents.md']

/** One line of scripts/rules. */
interface RuleFile {
  name: string
  /** Its path in the plugin, or under `~`: that one is this Mac's, and no check of the tree reads it. */
  file: string
}

/** The lines of scripts/rules without their comments. */
function ruleFiles(root: string): RuleFile[] {
  return linesOf(textOf(root, 'scripts/rules')).flatMap((line) => {
    const [name = '', file = ''] = line.replace(/#.*/, '').trim().split(/\s+/)
    return name && file ? [{ name, file }] : []
  })
}

/** The Rule files that are the plugin's own, with their lines. */
function pluginRules(root: string): { file: string; lines: string[] }[] {
  return ruleFiles(root)
    .filter(({ file }) => !file.startsWith('~') && !file.startsWith('/'))
    .map(({ file }) => ({ file, lines: linesOf(textOf(root, file)) }))
}

/**
 * Finds what keeps a guide from the agent: a file scripts/rules names that is not there, a guide under references/ that it
 * forgets, and a line of SKILL.md that sends the agent to such a file.
 *
 * Why: the Bridge sends the listed files as one message. A pointer in SKILL.md alone left rules unread (issue 101).
 */
export function rulesReachTheAgent(root: string): string[] {
  if (!existsSync(path.join(root, 'scripts/rules'))) {
    return ['scripts/rules is missing: the list of the rule files the plugin hands to the agent']
  }
  const rules = ruleFiles(root)
  const found = [
    ...rules
      .filter(({ file }) => !/^(?:~\/|\/)/.test(file) && !existsSync(path.join(root, file)))
      .map(({ name, file }) => `scripts/rules: '${name}' names ${file}, which is not there`),
    ...filesIn(root, 'references', '.md')
      .filter((guide) => !NO_RULES.includes(guide) && !rules.some(({ file }) => file === guide))
      .map((guide) => `${guide} is in no line of scripts/rules: the plugin hands it to no agent`),
    ...linesOf(textOf(root, 'SKILL.md')).flatMap((text, at) =>
      /(?:\b[Rr]ead\b|\b[Ss]ee\b|→).*references\//.test(text)
        ? [lineAsFound({ file: 'SKILL.md', number: at + 1, text })]
        : [],
    ),
  ]
  if (found.length === 0) return []
  return [
    ...found,
    'the plugin hands the rules to the agent (issue 101): name the file in scripts/rules, and take the pointer out of SKILL.md',
  ]
}

/** A command that starts or takes up a walkthrough behind the back of dw go. */
const INNER_START = /(?:^|[^A-Za-z0-9_-])(?:\$DW|dw) (?:start|resume)(?:\s|$)/

/**
 * Finds a Rule file that shows dw start or dw resume as a command: in a code span, or on a line of a fenced block.
 *
 * Why: `dw go` is the one start command an agent is given (issue 80). It runs the two others itself.
 */
export function oneStartCommand(root: string): string[] {
  const found = pluginRules(root).flatMap(({ file, lines }) => {
    let fenced = false
    return lines.flatMap((text, at) => {
      if (/^\s*(?:```|~~~)/.test(text)) {
        fenced = !fenced
        return []
      }
      // A fenced block shows its lines as commands without a code span
      const shown = fenced ? INNER_START.test(text) : codeSpans(text).some((span) => INNER_START.test(span))
      return shown ? [lineAsFound({ file, number: at + 1, text })] : []
    })
  })
  if (found.length === 0) return []
  return [
    ...found,
    'dw go starts a walkthrough and resumes a record (issue 80): name it in place of dw start and dw resume',
  ]
}

/**
 * The code spans of a line as CommonMark reads them: a run of n backticks opens one, and the next run of exactly n closes
 * it. An opening run that nothing closes is plain text.
 */
function codeSpans(line: string): string[] {
  const runs = [...line.matchAll(/`+/g)]
  const spans: string[] = []
  for (let at = 0; at < runs.length; at++) {
    const open = runs[at]!
    const close = runs.findIndex((run, other) => other > at && run[0].length === open[0].length)
    if (close === -1) continue
    spans.push(line.slice(open.index + open[0].length, runs[close]!.index))
    at = close
  }
  return spans
}

/**
 * Finds a line of a Rule file that has the agent write a fact into the plugin's own folder, within one sentence.
 *
 * Why: the plugin runs from a copy that the next version replaces, so the fact would be gone (issue 223). Six of six
 * answers edited references/this-mac.md there. The dots of "e.g.", "i.e." and of a file's name end no sentence.
 */
export function factsOutliveAnUpdate(root: string): string[] {
  const writesIntoThePlugin =
    /\b(?:write|append|add|correct|put|record|edit|change|update)\b(?:(?!(?<!e\.g)(?<!i\.e)\.(?:\s|$)).)*(?:`?references\/|\bthis file\b)/i
  const found = pluginRules(root).flatMap(({ file, lines }) =>
    lines.flatMap((line, at) => (writesIntoThePlugin.test(line) ? [`${file}:${at + 1}: ${line}`] : [])),
  )
  if (found.length === 0) return []
  return [
    ...found,
    "the next version replaces the plugin's folder: send the agent to ~/.config/desktop-walkthrough/notes.md",
  ]
}

/**
 * Finds a message of dw that tells the agent to run dw start or dw resume, also glued to Japanese text (issue 182). A
 * comment is no message, and neither is the usage line of dw resume itself.
 */
export function messagesNameDwGo(root: string): string[] {
  const lines = DW_SOURCES.flatMap((source) => source.linesOfCode(root))
  if (lines.length === 0) return ['no source of dw is there: no message was read']
  const found = lines.filter(namesInnerStart)
  if (found.length === 0) return []
  return [
    ...found.map(lineAsFound),
    'dw go starts a walkthrough and resumes a record (issue 80): name it in place of dw start and dw resume',
  ]
}

function namesInnerStart({ text }: Line): boolean {
  return (
    /(?:^|[^A-Za-z0-9_-])dw (?:start|resume)(?:[^A-Za-z0-9_-]|$)/.test(text) &&
    !text.includes('usage: dw resume <record name>')
  )
}

/** Finds what keeps the skill from the one manual: skills/desktop-walkthrough/SKILL.md is a link to SKILL.md. */
export function skillManual(root: string): string[] {
  const skill = 'skills/desktop-walkthrough/SKILL.md'
  const link = path.join(root, skill)
  if (!lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() || !existsSync(link)) {
    return [`${skill} must be a symlink to ../../SKILL.md`]
  }
  const target = readlinkSync(link)
  if (target !== '../../SKILL.md') return [`${skill} points to '${target}' (must be '../../SKILL.md')`]
  // The user writes questions in the Mirror: a button of a card for them costs a round trip through the chat (issue 61)
  if (/もっと詳しく|質問・中断/.test(textOf(root, 'SKILL.md'))) {
    return [
      'SKILL.md names a button for questions (もっと詳しく, 質問・中断): questions come from the mirror',
    ]
  }
  return []
}
