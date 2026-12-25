import { rmSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { lineAsFound } from '../lib/files.ts'
import { ROOT } from '../lib/root.ts'
import { stepOfCheck, tree, write } from '../testing/tree.ts'
import {
  factsOutliveAnUpdate,
  messagesNameDwGo,
  oneStartCommand,
  rulesReachTheAgent,
  skillManual,
} from './rules.ts'

// Value: protects=the hand-over is whole (issue 101): a guide that the list forgets would reach no agent, a listed file that
//   is gone would be handed over as "missing", and a pointer in SKILL.md would bring back the rule nobody followed
//   fails_when=one of the three passes, or the step fails on a file under ~, developing.md, incidents.md or the sentence
//   about writing a new fact
//   no_claim=that the Bridge hands the files over (hooks/register.test.ts)
test('scripts/check passes a tree whose guides are all in scripts/rules, and names a guide the list forgets, a listed file that is gone and a pointer in SKILL.md', () => {
  // Arrange
  const files = {
    'scripts/rules': [
      '# The rule files',
      'skill        SKILL.md',
      'hud          references/hud.md   # the HUD',
      'notes        ~/.config/desktop-walkthrough/notes.md',
    ],
    'SKILL.md': [
      '# Manual',
      'Write a fact about this Mac into `references/this-mac.md`.',
      'The thread is spread over the screen.',
    ],
    'references/hud.md': '# hud\n',
    'references/developing.md': '# developing\n',
    'references/incidents.md': '# incidents\n',
  }
  const clean = tree(files)
  const forgotten = tree({ ...files, 'references/records.md': '# Records\n' })
  const gone = tree(files)
  rmSync(path.join(gone, 'references/hud.md'))
  const pointer = tree({
    ...files,
    'SKILL.md': [
      ...files['SKILL.md'],
      'Read `references/hud.md` first.',
      'A Handout that fails → `references/handout.md`.',
    ],
  })
  const rule =
    'the plugin hands the rules to the agent (issue 101): name the file in scripts/rules, and take the pointer out of SKILL.md'
  // Act and assert
  expect(rulesReachTheAgent(clean)).toEqual([])
  expect(rulesReachTheAgent(forgotten)).toEqual([
    'references/records.md is in no line of scripts/rules: the plugin hands it to no agent',
    rule,
  ])
  expect(rulesReachTheAgent(gone)).toEqual([
    "scripts/rules: 'hud' names references/hud.md, which is not there",
    rule,
  ])
  expect(rulesReachTheAgent(pointer)).toEqual([
    'SKILL.md:4:Read `references/hud.md` first.',
    'SKILL.md:5:A Handout that fails → `references/handout.md`.',
    rule,
  ])
  expect(rulesReachTheAgent(ROOT)).toEqual([])
  expect(
    stepOfCheck(
      'rules: every guide of a walkthrough is in scripts/rules, and SKILL.md sends the agent to no file',
    ),
  ).toBe(rulesReachTheAgent)
})

// Value: protects=what a walkthrough learns (issue 223): the next version replaces the plugin's folder, so no Rule file
//   sends the agent there with a fact
//   fails_when=such a line passes because a dot stands before the name ("e.g.", the end of a file's name), a sentence of
//   its own about a guide is taken for one, or a file under ~ is read
//   no_claim=what a model does with the rule (fixtures/skill-evals)
test("scripts/check passes rule files that send a fact to notes.md, and names each line that sends one into the plugin's folder", () => {
  // Arrange
  const files = {
    'scripts/rules': [
      '# The rule files',
      'skill        SKILL.md',
      'this-mac     references/this-mac.md',
      'notes        ~/.config/notes.md',
    ],
    'SKILL.md': ['# Manual', 'Append a fact to `~/.config/notes.md`. The guides are in `references/`.'],
    'references/this-mac.md': [
      '# This Mac',
      'An app update can make any of it wrong. This file comes with the plugin.',
    ],
    '~/.config/notes.md': 'Add to this file.\n',
  }
  const clean = tree(files)
  const lost = tree({
    ...files,
    'SKILL.md': [
      ...files['SKILL.md'],
      'Add it (e.g. a keymap) to `references/this-mac.md`.',
      'Append it to `notes.md` and `references/this-mac.md`.',
    ],
    'references/this-mac.md': [...files['references/this-mac.md'], 'When a fact fails, correct this file.'],
  })
  // Act and assert
  expect(factsOutliveAnUpdate(clean)).toEqual([])
  expect(factsOutliveAnUpdate(lost)).toEqual([
    'SKILL.md:3: Add it (e.g. a keymap) to `references/this-mac.md`.',
    'SKILL.md:4: Append it to `notes.md` and `references/this-mac.md`.',
    'references/this-mac.md:3: When a fact fails, correct this file.',
    "the next version replaces the plugin's folder: send the agent to ~/.config/desktop-walkthrough/notes.md",
  ])
  expect(factsOutliveAnUpdate(ROOT)).toEqual([])
  expect(stepOfCheck('rules: what a walkthrough learns goes into a file the next version keeps')).toBe(
    factsOutliveAnUpdate,
  )
})

// Value: protects=issue 80: an agent is given one way to start and to resume, dw go; dw start and dw resume are its inner
//   steps and stand in no Rule file as a command to run
//   fails_when=one of them is shown anywhere in a code span or as a line of a fenced block and the step passes, or the step
//   fails on dw go, on a case's label that quotes the words, on the words in prose behind a code span, or on a file under ~
//   no_claim=what dw go does
test('scripts/check passes rule files that name dw go alone, and names a line that shows dw start or dw resume as a command', () => {
  // Arrange
  const files = {
    'scripts/rules': [
      '# The rule files',
      'skill        SKILL.md',
      'records      references/records.md',
      'notes        ~/.config/desktop-walkthrough/notes.md',
    ],
    'SKILL.md': ['# Manual', 'Run `$DW go "<name>"` alone in the first shell call.'],
    'references/records.md': [
      '# Records',
      '`dw go` creates it with a header.',
      'dw-check: "dw resume brings the pictures back".',
      '```sh',
      '$DW go "demo"',
      '```',
    ],
  }
  const withLines = (file: 'SKILL.md' | 'references/records.md', ...lines: string[]): string =>
    tree({ ...files, [file]: [...files[file], ...lines] })
  const rule =
    'dw go starts a walkthrough and resumes a record (issue 80): name it in place of dw start and dw resume'
  // Act and assert
  expect(oneStartCommand(withLines('SKILL.md', 'Each `dw go` runs dw start or dw resume inside.'))).toEqual(
    [],
  )
  expect(
    oneStartCommand(
      withLines('references/records.md', '| `$DW start --name <name>` | starts a walkthrough |'),
    ),
  ).toEqual(['references/records.md:7:| `$DW start --name <name>` | starts a walkthrough |', rule])
  expect(oneStartCommand(withLines('SKILL.md', 'The chat takes `dw resume <record>`.'))).toEqual([
    'SKILL.md:3:The chat takes `dw resume <record>`.',
    rule,
  ])
  expect(
    oneStartCommand(
      withLines('references/records.md', '```sh', '$DW front w-3 && $DW start --name demo', '```'),
    ),
  ).toEqual(['references/records.md:8:$DW front w-3 && $DW start --name demo', rule])
  expect(
    oneStartCommand(withLines('references/records.md', 'Run `$DW front w-3 && $DW start --name demo`.')),
  ).toEqual(['references/records.md:7:Run `$DW front w-3 && $DW start --name demo`.', rule])
  expect(oneStartCommand(ROOT)).toEqual([])
  expect(stepOfCheck('only this Mac: dw go is the one start command the rule files name')).toBe(
    oneStartCommand,
  )
})

// Value: protects=issue 80: no message of dw names dw start or dw resume as a command to run, as nine messages did
//   fails_when=a line outside a comment names one again, also glued to Japanese text or in one that holds "usage:"
//   (issue 182); why_new=the message cases quote the messages they check, and the step of the Rule files reads no dw
//   no_claim=the help text, which lists the two as commands in a comment, and a command named by a variable
test('no line of scripts/dw outside its comments tells the agent to run dw start or dw resume, also glued to Japanese text', () => {
  // Arrange
  const bash = tree({
    'scripts/dw': [
      '  echo "まずdw startを実行してください" >&2',
      '  die "usage: run dw resume first"',
      '  # dw start writes the owner',
      '  [ -n "$name" ] || die "usage: dw resume <record name> (dw records lists them)"',
    ],
  })
  const typescript = tree({
    'packages/dw/src/go/command.ts': [
      '/** dw start writes the owner. */',
      "dw.err('まずdw startを実行してください') // not dw resume",
      "die('usage: run dw resume first')",
      "if (name === '') die('usage: dw resume <record name> (dw records lists them)')",
    ],
    'packages/dw/src/go/go.spec.ts': ["expect(output).toContain('dw start')"],
  })
  // Act
  const found = [bash, typescript].map((root) => messagesNameDwGo(root))
  // Assert
  expect(found[0]?.slice(0, -1)).toEqual([
    lineAsFound({ file: 'scripts/dw', number: 1, text: '  echo "まずdw startを実行してください" >&2' }),
    lineAsFound({ file: 'scripts/dw', number: 2, text: '  die "usage: run dw resume first"' }),
  ])
  expect(found[1]?.slice(0, -1)).toEqual([
    "packages/dw/src/go/command.ts:2:dw.err('まずdw startを実行してください') ",
    "packages/dw/src/go/command.ts:3:die('usage: run dw resume first')",
  ])
  expect(messagesNameDwGo(ROOT)).toEqual([])
  expect(stepOfCheck('dw: no message tells the agent to run dw start or dw resume')).toBe(messagesNameDwGo)
})

/** A tree whose skill is a link to TARGET. */
function linked(target: string, manual: string): string {
  const root = tree({
    'SKILL.md': manual,
    'README.md': '# Readme\n',
    'skills/desktop-walkthrough/other': '',
  })
  symlinkSync(target, path.join(root, 'skills/desktop-walkthrough/SKILL.md'))
  return root
}

// Value: protects=Claude Code reads the one manual through skills/desktop-walkthrough/SKILL.md, and a question comes from
//   the Mirror, not from a button of a card (issue 61)
//   fails_when=the link is a copy or points elsewhere, or SKILL.md names such a button, and the step passes
//   why_new=nothing ran this step on a broken tree
test('scripts/check names a skill that is no link to SKILL.md, a link to another file and a button for questions', () => {
  // Arrange
  const copied = tree({ 'SKILL.md': '# Manual\n' })
  write(copied, { 'skills/desktop-walkthrough/SKILL.md': '# Manual\n' })
  // Act and assert
  expect(skillManual(linked('../../SKILL.md', '# Manual\n'))).toEqual([])
  expect(skillManual(copied)).toEqual([
    'skills/desktop-walkthrough/SKILL.md must be a symlink to ../../SKILL.md',
  ])
  expect(skillManual(linked('../../README.md', '# Manual\n'))).toEqual([
    "skills/desktop-walkthrough/SKILL.md points to '../../README.md' (must be '../../SKILL.md')",
  ])
  expect(skillManual(linked('../../SKILL.md', '「もっと詳しく」\n'))).toEqual([
    'SKILL.md names a button for questions (もっと詳しく, 質問・中断): questions come from the mirror',
  ])
})
