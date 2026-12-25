import { createHash } from 'node:crypto'

import type { DiffFile, DiffRecord } from './store.ts'

/** The lines of a file's diff that a page holds at most. */
const MOST_LINES = 400

/** One file on a Diff page, as `diffPage` of explainer/page.html draws it. */
interface PageFile {
  path: string
  previous: string | null
  additions: number
  deletions: number
  role: string
  /** An earlier action showed it */
  again: boolean
  /** Its Code link; null for a removed file, and for one of which nothing can be shown */
  link: string | null
  /** Its place in the pull request's Diff on GitHub */
  url: string
  lines: string[] | null
  /** How many lines of its diff stand above and below those */
  above: number
  below: number
  /** The line to show first, counted from the first of `lines` */
  focus: number
}

/** The Diff page of one action. */
export interface DiffPage {
  title: string
  spec: string
  /** How many files the pull request has, how many were shown before, how many are excluded */
  total: number
  before: number
  excluded: number
  /** When the first file comes out, in ms, and the seconds each one has */
  startedAt: number
  pace: number
  files: PageFile[]
}

/** The Diff page of action N, from 1. Undefined when the action uses a file that diff.json does not hold. */
export function diffPage(
  diff: DiffRecord,
  n: number,
  startedAt: number,
  pace = diff.pace,
): DiffPage | undefined {
  const step = diff.steps[n - 1]
  if (!step) return undefined
  const files = step.files.map(({ path, role, at }) => {
    const file = diff.files.find((one) => one.path === path)
    return file && pageFile(diff, file, role, at)
  })
  if (!files.every((file) => file !== undefined)) return undefined
  return {
    title: step.title,
    spec: step.spec,
    total: diff.files.length,
    before: diff.shown.length,
    excluded: diff.excluded.length,
    startedAt,
    pace,
    files,
  }
}

function pageFile({ pr, shown }: DiffRecord, file: DiffFile, role: string, at?: string): PageFile {
  const all = file.patch?.split('\n')
  const focus = all ? firstLine(all, at) : 0
  const from = all ? Math.max(0, Math.min(focus - Math.floor(MOST_LINES / 2), all.length - MOST_LINES)) : 0
  // A file that is gone has no code to read, and neither has one that only changed its mode
  const isEmpty = file.patch === null && file.previous === null && file.additions + file.deletions === 0
  return {
    path: file.path,
    previous: file.previous,
    additions: file.additions,
    deletions: file.deletions,
    role,
    again: shown.includes(file.path),
    link:
      file.status === 'removed' || isEmpty
        ? null
        : `https://github.com/${pr.owner}/${pr.repo}/blob/${pr.head}/${file.path.split('/').map(inUrl).join('/')}`,
    // GitHub's name for a file in a pull request's Diff is the digest of its path
    url: `${pr.url}/files#diff-${createHash('sha256').update(file.path).digest('hex')}`,
    lines: all?.slice(from, from + MOST_LINES) ?? null,
    above: from,
    below: all ? Math.max(0, all.length - from - MOST_LINES) : 0,
    focus: focus - from,
  }
}

/** The line named by AT, best one that the new side has; else the first change. */
function firstLine(lines: readonly string[], at = ''): number {
  const named = at === '' ? [] : [...lines.keys()].filter((index) => lines[index]!.includes(at))
  const [found] = [...named.filter((index) => !lines[index]!.startsWith('-')), ...named]
  return (
    found ??
    Math.max(
      0,
      lines.findIndex((line) => /^[-+]/.test(line)),
    )
  )
}

const inUrl = (segment: string): string =>
  encodeURIComponent(segment).replace(/[!'()*]/g, (one) => `%${one.charCodeAt(0).toString(16).toUpperCase()}`)

/**
 * The Markdown of a Diff page: one fenced block with the page's data on one line.
 *
 * Every `/` of a text is written `\/`, but in the files' own Code links: dw then reads the code of no link that a diff
 * happens to hold.
 */
export function diffMarkdown(page: DiffPage): string {
  const data = JSON.stringify(page)
    .replaceAll('/', String.raw`\/`)
    .replace(
      /("link":")((?:[^"\\]|\\.)*)"/g,
      (_all, name: string, link: string) => `${name}${link.replaceAll(String.raw`\/`, '/')}"`,
    )
  return `\`\`\`diff-page\n${data}\n\`\`\`\n`
}
