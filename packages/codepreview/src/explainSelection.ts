import { EXPLAINER_PAGE, EXPLAIN_BEGIN, EXPLAIN_END, readText, scriptBetween } from './pages'

/** What the script between the "explain" markers of explainer/page.html defines for the page. */
export type ExplainSelection = {
  /** Tell `post` what the reader selected on the page, and where that ends. */
  startExplainSelection(
    post: (message: unknown) => void,
    options: { content: Element; selectedText: () => string; onArea?: () => void },
  ): void
}

/**
 * The script of explainer/page.html that says what is selected, run as the web view runs it.
 *
 * Called inside a DOM environment: the function it returns listens to the window.
 *
 * @returns The script's function.
 * @throws When page.html holds no script between its markers.
 */
export function loadExplainSelection(): ExplainSelection {
  const script = scriptBetween(readText(EXPLAINER_PAGE), EXPLAIN_BEGIN, EXPLAIN_END)
  return new Function(`${script}\nreturn { startExplainSelection }`)() as ExplainSelection
}
