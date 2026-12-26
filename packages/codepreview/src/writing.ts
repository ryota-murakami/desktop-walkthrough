import { EXPLAINER_PAGE, WRITING_BEGIN, WRITING_END, readText, scriptBetween } from './pages'

/** A text that is being written out. */
export type Writing = { isWriting(): boolean; finish(): void }

/** What the script between the "writing" markers of explainer/page.html defines for a page and a Note. */
export type WritingScript = {
  startWriting(root: Element, options?: { rate?: number; codeLines?: number; viewEnd?: number }): Writing
}

/**
 * The script of explainer/page.html that writes a text out one character at a time, run as the web view runs it: it looks
 * at the address first, for what the HUD asked.
 *
 * Called inside a DOM environment, after the spec has set the address.
 *
 * @returns The script's function.
 * @throws When page.html holds no script between its markers.
 */
export function loadWriting(): WritingScript {
  const script = scriptBetween(readText(EXPLAINER_PAGE), WRITING_BEGIN, WRITING_END)
  return new Function(`${script}\nreturn { startWriting }`)() as WritingScript
}
