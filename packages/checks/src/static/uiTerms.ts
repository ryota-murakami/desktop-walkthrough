import { filesOf, filesUnder, isTest, lineAt, textOf } from '../lib/files.ts'
import { codeLines } from './source.ts'

const RULES = 'hud/UITermRules.swift'
/** The one writer of `toolTip`: `helpText` stands there. */
const HELP_TEXT = 'hud/UITerm.swift'
/** The component that takes a name as its property. */
const COMPONENT = 'packages/mirror/src/UITerm.tsx'

/** A name the Mirror gives one of its parts: the attribute, or the component. */
const IN_THE_MIRROR = /data-ui-term="([^"]*)"|<UITerm\s+name="([^"]*)"/g
/** The same with something else than a name written out, which this check could not read. */
const NOT_WRITTEN_OUT = /data-ui-term=\{|<UITerm\s+name=\{/g
/** The table of a page of explainer/: each name with the selector of its part. */
const TABLE = /window\.dwUITerms(?:Through)? = \{([^}]*)\}/g

/**
 * Finds a name of a part of the HUD that GLOSSARY.md does not have, a name no view carries, and a tooltip written past the
 * UI term label.
 *
 * Why: the label tells the user what a part is called, so that they and the agent mean the same part (issue 356). A name
 * made up in the code would be one that no document knows. And a `toolTip` of a view's own would lie over the label.
 */
export function uiTermsFromTheGlossary(root: string): string[] {
  const glossary = new Set(
    [...textOf(root, 'GLOSSARY.md').matchAll(/\*\*([^*\n]+)\*\*/g)].map(([, name]) => name!),
  )
  const swift = filesOf(root, 'hud', '.swift').map((file) => ({ file, code: codeLines(textOf(root, file)) }))
  const names = [
    ...(swift.find(({ file }) => file === RULES)?.code ?? [])
      .filter((line) => /^\s*case /.test(line))
      .join('\n')
      .matchAll(/\b([a-z]\w*) = "([^"]+)"(?=[,\n]|$)/g),
  ].map(([, id, name]) => ({ id: id!, name: name! }))
  if (names.length === 0) throw new Error(`${RULES}: no name of a part is read there`)

  const pages = filesOf(root, 'explainer', '.html').map((file) => ({ file, text: textOf(root, file) }))
  const mirror = [
    ...filesUnder(
      root,
      'packages/mirror/src',
      (file) => file.endsWith('.tsx') && !isTest(file) && file !== COMPONENT,
    ),
  ].map((file) => ({ file, text: codeLines(textOf(root, file)).join('\n') }))

  const unknown = (place: string, name: string) =>
    glossary.has(name)
      ? []
      : [`${place}: "${name}" is no name of GLOSSARY.md: write its entry there, or use the name it has`]
  const elsewhere = swift
    .filter(({ file }) => file !== RULES)
    .map(({ code }) => code.join('\n'))
    .join('\n')

  return [
    ...names.flatMap(({ id, name }) => [
      ...unknown(RULES, name),
      ...(new RegExp(`\\.${id}\\b`).test(elsewhere)
        ? []
        : [`${RULES}: no view of hud/ has the name "${name}" (.${id})`]),
    ]),
    ...pages.flatMap(({ file, text }) =>
      [...text.matchAll(TABLE)].flatMap((table) =>
        [...table[1]!.matchAll(/'([^'\n]+)': '/g)].flatMap((entry) =>
          unknown(
            `${file}:${lineAt(text, table.index + table[0].indexOf(table[1]!) + entry.index)}`,
            entry[1]!,
          ),
        ),
      ),
    ),
    // Read as a whole: a tag can go over several lines
    ...mirror.flatMap(({ file, text }) => [
      ...[...text.matchAll(IN_THE_MIRROR)].flatMap((found) =>
        unknown(`${file}:${lineAt(text, found.index)}`, found[1] ?? found[2] ?? ''),
      ),
      ...[...text.matchAll(NOT_WRITTEN_OUT)].map(
        ({ index }) =>
          `${file}:${lineAt(text, index)}: write the name of the part out, so that this check reads it`,
      ),
    ]),
    ...swift
      .filter(({ file }) => file !== HELP_TEXT)
      .flatMap(({ file, code }) =>
        code.flatMap((line, at) =>
          /\btoolTip\b/.test(line)
            ? [`${file}:${at + 1}: write helpText: a toolTip lies over the UI term label`]
            : [],
        ),
      ),
  ]
}
