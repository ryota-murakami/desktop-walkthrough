import { expect, test } from 'vitest'

import { stepOfCheck, tree, write } from '../testing/tree.ts'
import { masksOnlyForAHandout } from './masks.ts'

const RULE =
  "values are masked only for a Handout (issue 113): take the mask out, or make the Handout's form in packages/debug"

/** A tree as the rule wants it. */
const CLEAN = {
  'packages/handout/src/builder/scan.ts': ["import { findSecrets } from '../../../../hooks/secrets'"],
  'packages/debug/src/values.ts': ["import { maskSecrets } from '../../../hooks/secrets'"],
  'packages/debug/src/pausePage.spec.ts': ["import { maskSecrets } from '../../../hooks/secrets'"],
  'hooks/secrets.test.ts': ["import { findSecrets, maskSecrets } from './secrets'"],
  'hooks/mirror.ts': ['export function rowText(text: string) { return text }'],
  'packages/dw/src/note/shown.ts': ['export const shown = 1'],
  'hud/CodePreview.swift': ['let text = raw'],
}

// Value: protects=the owner's rule of issue 113: only the Handout's builder, the two files of packages/debug that make a
//   Pause's Handout form and the masker's own tests import the masker; an import anywhere else and a masker of dw's or the
//   HUD's own fail, each with its line
//   fails_when=either kind of line is found and not told, or an allowed import fails the step
//   why_new=this repository holds no such line (CodeRabbit on the pull request)
test("scripts/check passes a tree where only the Handout's side imports the masker, and names an import in the Bridge and a masker of dw's or the HUD's", () => {
  // Arrange
  const clean = tree(CLEAN)
  const bridge = tree(CLEAN)
  write(bridge, {
    'hooks/mirror.ts': [
      "import { maskSecrets } from './secrets'",
      'export function rowText(text: string) { return maskSecrets(text) }',
    ],
  })
  const dw = tree(CLEAN)
  write(dw, { 'packages/dw/src/note/shown.ts': ['export const mask_secrets = (text: string) => text'] })
  const hud = tree(CLEAN)
  write(hud, { 'hud/CodePreview.swift': ['let text = maskCodeSecrets(raw)'] })
  // Act and assert
  expect(masksOnlyForAHandout(clean)).toEqual([])
  expect(masksOnlyForAHandout(bridge)).toEqual([
    "hooks/mirror.ts:1:import { maskSecrets } from './secrets'",
    RULE,
  ])
  expect(masksOnlyForAHandout(dw)).toEqual([
    'packages/dw/src/note/shown.ts:1:export const mask_secrets = (text: string) => text',
    RULE,
  ])
  expect(masksOnlyForAHandout(hud)).toEqual(['hud/CodePreview.swift:1:let text = maskCodeSecrets(raw)', RULE])
})

// Value: protects=the same rule for dw in TypeScript, which writes its imports with .ts (issue 309)
//   fails_when=a module of packages/dw imports the masker or has one of its own, and the step passes
test('scripts/check names a module of packages/dw that imports the masker or has one of its own', () => {
  // Arrange
  const root = tree(CLEAN)
  write(root, {
    'packages/dw/src/note/shown.ts': [
      "import { maskSecrets } from '../../../../hooks/secrets.ts'",
      'const maskSecretsOfInput = maskSecrets',
    ],
  })
  // Act and assert
  expect(masksOnlyForAHandout(root)).toEqual([
    "packages/dw/src/note/shown.ts:1:import { maskSecrets } from '../../../../hooks/secrets.ts'",
    'packages/dw/src/note/shown.ts:2:const maskSecretsOfInput = maskSecrets',
    RULE,
  ])
  expect(stepOfCheck("masks: only the Handout's builder and a Pause's Handout form import the masker")).toBe(
    masksOnlyForAHandout,
  )
})
