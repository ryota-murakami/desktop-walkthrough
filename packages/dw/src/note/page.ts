import path from 'node:path'

import type { Dw } from '../dw.ts'
import { readText } from '../os/files.ts'
import type { StepperData } from './steps.ts'

const LINKS_BEGIN = '<!-- hud: code links begin -->'
const LINKS_END = '<!-- hud: code links end -->'

/** What a Note's page holds. */
export interface NotePage {
  id: string
  markdown: string
  /** The run, when the Note is a step of one */
  steps?: StepperData
}

/**
 * The HTML of a Note: explainer/note.html with the Note's data, and with the script for code links that the pages carry
 * between two marks in explainer/page.html (@dw/codepreview holds the marks to their places). Undefined without them.
 *
 * The data is JSON inside a <script>: `<` is escaped, so no text can end that element.
 *
 * @param kept - The page lies one folder down, in explain/kept: a <base> points its libraries at explain/vendor (issue 78).
 */
export function notePage(dw: Dw, note: NotePage, kept: boolean): string | undefined {
  const template = readText(path.join(dw.paths.plugin, 'explainer/note.html'))
  const lines = (readText(path.join(dw.paths.plugin, 'explainer/page.html')) ?? '').split('\n')
  const [begin, end] = [lines.indexOf(LINKS_BEGIN), lines.indexOf(LINKS_END)]
  if (template === undefined || begin === -1 || end < begin) return undefined
  const links = lines.slice(begin + 1, end)
  const data = JSON.stringify(note).replaceAll('<', String.raw`\u003c`)
  return template
    .split('\n')
    .flatMap((line) => {
      if (line.includes('<!--DW_CODE_LINKS-->')) return links
      if (line.includes('<!--DW_DATA-->')) return [data]
      return kept && line.includes('<meta charset="utf-8">') ? [line, '<base href="../">'] : [line]
    })
    .join('\n')
}
