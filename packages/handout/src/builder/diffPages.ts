import { findSecrets, maskSecrets } from '../../../../hooks/secrets'
import { collectReadableText } from '../utils/collectReadableText'

/** The one ```diff-page block `dw diff show` writes: its JSON is a single line. */
const DIFF_PAGE_BLOCK = /^```diff-page\n([^\n]*)\n```$/gm

/** What stands in the place of a diff whose secret shape is not on one line (a private key). */
const LEFT_OUT = '秘密情報の形があるため、この diff は載せていません'

/**
 * A page's Markdown without the lines of its Diff page's diffs, for the scan of the page sources.
 *
 * Why it exists: the agent can take a value out of a page it wrote, and the scan stops the export
 * until it does. The lines of a diff come from the pull request and stand in JSON that dw wrote, so
 * nobody could take a value out, and one test fixture shaped like a token would stop the whole
 * Record (issue 228). {@link maskDiffLines} masks those lines instead. Every other text of the block
 * (its title, its files' roles) stays and is scanned. Called by `scanForSecrets`.
 *
 * @param markdown - The page's source.
 * @returns The source with the same number of lines; one without a Diff page as it is.
 *
 * @example
 * withoutDiffLines('```diff-page\n{"files":[{"path":"a.ts","lines":["+token"]}]}\n```')
 * // '```diff-page\n{"files":[{"path":"a.ts","lines":null}]}\n```'
 */
export function withoutDiffLines(markdown: string): string {
  return markdown.replace(DIFF_PAGE_BLOCK, (block, json: string) => {
    try {
      return block.replace(json, () =>
        JSON.stringify(JSON.parse(json), (key: string, value: unknown) => (key === 'lines' ? null : value)),
      )
    } catch {
      // Not dw's block: scanned as it is written
      return block
    }
  })
}

/**
 * Mask the secret shapes in the diffs of a rendered Diff page.
 *
 * Why it exists: a Handout leaves the machine, and a diff can hold a value shaped like a secret. The
 * user sees every line on the HUD as it is; only the colleague's copy is masked (issue 113). Called by
 * {@link buildHandout} for every page, before the scan of the page as rendered, which still stops the
 * export on whatever is left.
 *
 * @param html - A page's content as page.html drew it in Handout mode.
 * @returns `html`: the content, unchanged without a secret shape; `masked`: how many lines or whole
 *   diffs were masked.
 *
 * @example
 * maskDiffLines('<section class="diff-page"><pre class="diff-lines"><span>+a = 1</span></pre></section>').masked // 0
 */
export function maskDiffLines(html: string): { html: string; masked: number } {
  const holder = document.createElement('template')
  holder.innerHTML = html
  let masked = 0
  for (const lines of holder.content.querySelectorAll('.diff-page .diff-lines')) {
    for (const line of lines.children) {
      const text = line.textContent ?? ''
      const shown = maskSecrets(text)
      if (shown === text) continue
      line.textContent = shown
      masked += 1
    }
    // A shape over several lines is found only in the text as a whole, the way the scan reads it
    const whole = document.createDocumentFragment()
    whole.append(lines.cloneNode(true))
    if (findSecrets(collectReadableText(whole)).length > 0) {
      const note = document.createElement('span')
      note.className = 'diff-rest'
      note.textContent = LEFT_OUT
      lines.replaceChildren(note)
      masked += 1
    }
  }
  return masked === 0 ? { html, masked } : { html: holder.innerHTML, masked }
}
