import path from 'node:path'

import type { Dw } from '../dw.ts'
import { readText } from '../os/files.ts'
import type { StepperData } from './steps.ts'

/** The scripts a Note shares with the pages: where each stands in the Note's template, and its two marks in the page's. */
const SHARED = [
  {
    place: '<!--DW_CODE_LINKS-->',
    begin: '<!-- hud: code links begin -->',
    end: '<!-- hud: code links end -->',
  },
  { place: '<!--DW_WRITING-->', begin: '<!-- hud: writing begin -->', end: '<!-- hud: writing end -->' },
] as const

/** What a Note's page holds. */
export interface NotePage {
  id: string
  markdown: string
  /** The run, when the Note is a step of one */
  steps?: StepperData
}

/**
 * The HTML of a Note: explainer/note.html with the Note's data, and with the scripts for code links and for text written
 * out that the pages carry between two marks each in explainer/page.html (@dw/codepreview holds the marks to their
 * places). Undefined without them.
 *
 * The data is JSON inside a <script>: `<` is escaped, so no text can end that element.
 *
 * @param kept - The page lies one folder down, in explain/kept: a <base> points its libraries at explain/vendor (issue 78).
 */
export function notePage(dw: Dw, note: NotePage, kept: boolean): string | undefined {
  const template = readText(path.join(dw.paths.plugin, 'explainer/note.html'))
  const lines = (readText(path.join(dw.paths.plugin, 'explainer/page.html')) ?? '').split('\n')
  const scripts = SHARED.map(({ place, begin, end }) => {
    const [first, last] = [lines.indexOf(begin), lines.indexOf(end)]
    return { place, text: first === -1 || last < first ? undefined : lines.slice(first + 1, last) }
  })
  if (template === undefined || scripts.some(({ text }) => text === undefined)) return undefined
  const data = JSON.stringify(note).replaceAll('<', String.raw`\u003c`)
  return template
    .split('\n')
    .flatMap((line) => {
      const script = scripts.find(({ place }) => line.includes(place))
      if (script?.text) return script.text
      if (line.includes('<!--DW_DATA-->')) return [data]
      return kept && line.includes('<meta charset="utf-8">') ? [line, '<base href="../">'] : [line]
    })
    .join('\n')
}
