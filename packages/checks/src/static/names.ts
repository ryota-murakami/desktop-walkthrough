import { filesUnder, isTest, lineAsFound, linesOf, readIn, textOf } from '../lib/files.ts'
import { trackedFiles } from '../lib/git.ts'

/** A name that GLOSSARY.md took away, and the one that stands for it now. */
interface OldName {
  pattern: RegExp
  now: string
  /** Files it is looked for in, when not in all of them. */
  only?: RegExp
}

const OLD_NAMES: readonly OldName[] = [
  { pattern: /prompt[ -]?cards?\b/i, now: 'Dialog' },
  { pattern: /reading[ -]cards?\b/i, now: 'Next dialog' },
  { pattern: /\bAsk(?:Prompt|Notification)\b/, now: 'Dialog, DialogNotification' },
  { pattern: /wait-user (?:--\S+ )*--read\b/, now: 'dw wait-user --next' },
  { pattern: /\bask (?:--\S+ )*--banner\b/i, now: 'dw ask --note' },
  {
    // The Clear banner, the effect "banner" that draws it, the refused option and macOS's own .banner keep the word
    pattern: /(?<!clear[ -]|[.-])\b(?!(?<=["'])banner["'])banners?\b/i,
    now: 'Note',
    only: /^(?:hud-tests\/|packages\/(?:dw|checks)\/src\/|references\/|SKILL\.md$|README\.md$)/,
  },
  {
    pattern: /\bpopups?\b/i,
    now: 'Note',
    only: /^(?:hud\/Note.*\.swift|hud-tests\/acting\/Notes\.swift|explainer\/note\.html|packages\/dw\/src\/(?:note\/.*|usage)\.ts)$/,
  },
  {
    pattern: /メモ/,
    now: 'Note',
    only: /^(?:hud\/.*\.swift|packages\/dw\/src\/note\/(?!.*\.spec\.).*\.ts)$/,
  },
]

/**
 * Where an old name stands on purpose: what happened under it, decisions of their time, built files, the entry of the
 * glossary that says what a thing was called, and this check with its samples.
 */
const HISTORY =
  /^(?:docs\/adr\/|references\/incidents\.md$|packages\/[^/]+\/dist\/|GLOSSARY\.md$|packages\/checks\/src\/static\/names(?:\.spec)?\.ts$)/

/** The names that stand for an option, not for a surface. */
const OPTIONS = ['dw wait-user --next', 'dw ask --note']

/** The command that refuses the old options names them, with its tests and the manual's questions about the mistake. */
const REFUSES_THE_OLD_OPTION =
  /^(?:packages\/dw\/src\/ask\/(?:arguments|ask\.spec)\.ts|fixtures\/skill-evals\/(?:answers|tasks)\.json)$/

/** The first two cells of a row of references/pitfalls.md: what happened, and why. The rule after them is of today. */
const incidentCells = /^\|[^|]*\|[^|]*\|/

/**
 * Finds a name that a surface had once in a file of today: `Prompt card` for the Dialog, `reading card` for the Next dialog,
 * `メモ` on the screen, `banner` and `popup` for the Note.
 *
 * Why: a thing has one name in the code, on the screen and in the manual (the owner's rule). With two the user cannot say
 * which one they mean, and the agent looks for a surface that is not there.
 */
export function oneNameForEachSurface(root: string): string[] {
  const files = trackedFiles(root, [])
  if (typeof files === 'string') return [files]
  if (!files.includes('GLOSSARY.md')) return ['GLOSSARY.md is not there: it names the surfaces']
  const found = files
    .filter((file) => !HISTORY.test(file) && /\.(?:md|ts|tsx|mjs|swift|json|html|sh)$|^scripts\//.test(file))
    .flatMap((file) =>
      linesOf(readIn(root, file) ?? '').flatMap((line, at) => {
        const text = file === 'references/pitfalls.md' ? line.replace(incidentCells, '') : line
        const old = OLD_NAMES.find(({ pattern, only }) => (only?.test(file) ?? true) && pattern.test(text))
        if (old === undefined || (OPTIONS.includes(old.now) && REFUSES_THE_OLD_OPTION.test(file))) return []
        return [`${lineAsFound({ file, number: at + 1, text: line.slice(0, 160) })} (now: ${old.now})`]
      }),
    )
  return found.length === 0
    ? []
    : [...found, 'a surface has one name, the one of GLOSSARY.md (issue 354): use the new one']
}

/** What the screen called a surface or a part until issue 382, and its headword in GLOSSARY.md. */
const ON_THE_SCREEN: readonly (readonly [old: string, now: string])[] = [
  ['ステータスバー', 'Status bar'],
  ['ミラー', 'Mirror'],
  ['解説パネル', 'Explainer'],
  ['説明バナー', 'Note'],
  ['注釈', 'Annotation'],
  ['ダイアログ', 'Dialog'],
  ['確認の枠', 'Dialog'],
  ['コード表示', 'Code preview'],
  ['回答欄', 'Answers area'],
  ['すぐ質問', 'Side question'],
  ['入力欄', 'Input box'],
  ['実演', 'Demonstration'],
  ['キー表示', 'Key display'],
  ['読んだ印', 'Reading mark'],
  ['状態アイコン', 'Menu bar item'],
  ['フラッシュ', 'Flash'],
]

/** Where the words of the screen are written. */
const WRITES_THE_SCREEN = ['hud', 'explainer', 'packages/mirror/src', 'packages/dw/src', 'hooks']

/** The words by which `dw handout` finds a page that speaks of the HUD: pages of older Records have the old ones. */
const FINDS_OLD_PAGES = 'packages/dw/src/explain/filter.ts'

/**
 * Finds a surface or a part that the screen calls by another name than GLOSSARY.md, and an entry of GLOSSARY.md with a second
 * name for the screen.
 *
 * Why: the owner and the agent talk about what is on the screen. A 注釈 there that was an Annotation in the code was not
 * understood as the same thing (issue 382). Words that ordinary sentences use too (設定, 回答, 枠) are not looked for.
 */
export function namesOnTheScreen(root: string): string[] {
  const secondNames = linesOf(textOf(root, 'GLOSSARY.md')).flatMap((line, at) =>
    line.startsWith('_On screen_')
      ? [`GLOSSARY.md:${at + 1}: the headword is the name on the screen too: write _Label_ or _Avoid_`]
      : [],
  )
  const files = WRITES_THE_SCREEN.flatMap((folder) =>
    filesUnder(root, folder, (file) => /\.(?:swift|html|tsx?)$/.test(file) && !isTest(file)),
  )
  const oldNames = files
    .filter((file) => file !== FINDS_OLD_PAGES)
    .flatMap((file) =>
      linesOf(textOf(root, file)).flatMap((text, at) =>
        ON_THE_SCREEN.filter(([old]) => text.includes(old)).map(
          ([old, now]) => `${lineAsFound({ file, number: at + 1, text })} (${old} is ${now})`,
        ),
      ),
    )
  return [...secondNames, ...oldNames]
}
