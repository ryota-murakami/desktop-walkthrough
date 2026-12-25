import { vi } from 'vitest'

import { NOTE_PAGE, bodyWithoutScripts, inlineScripts, readText, styleOf } from './pages'

/** One row of a Note's Stepper, as `dw note --step` writes it into the page's data (`stepperData` in packages/dw). */
export type NoteStepRow = {
  n: number
  name: string
  place: string
  /** `false`: `dw` marked the lines in the IDE but could not read them back. */
  checked: boolean
  state: 'current' | 'explained' | 'planned'
  markdown?: string
}

/** What `dw note` puts in place of the page's DW_DATA line. */
export type NoteData = {
  id: string
  markdown: string
  steps?: {
    current: number
    /** The step this Note was written for (after `dw note --replace` not the current one). */
    view: number
    /** The step whose lines the editor shows, when `dw` marked them for the step written last; else `null`. */
    selection: number | null
    total: number | null
    rows: NoteStepRow[]
  }
}

/** The Note's page, loaded into the specs' DOM, and what the HUD sees of it. */
export type MountedNotePage = {
  /** Every message the page posted on the `dw` channel, in order. */
  posted: unknown[]
  /** `window.dwNote.restore`, as the page defines it. */
  restore(state: { done?: boolean; enabled?: boolean }): void
}

/**
 * Load explainer/note.html into the DOM of the spec with a Note's data and run its script, as the
 * HUD's Note does.
 *
 * Why it exists: the Stepper is drawn by the page's own script from the data `dw note --step`
 * embeds, so the specs need the page with that data. The HUD's side is stood in for: the `dw`
 * message channel and `ResizeObserver` (jsdom has none). `window.marked` and `window.hljs` are left
 * out, so a text shows as it was written, which is what the specs compare.
 *
 * @param data - The Note's data, as `dw note` writes it.
 * @returns What the page posted, and its `restore`.
 * @throws When note.html does not hold exactly one inline script, or it defines no `window.dwNote`.
 */
export function mountNotePage(data: NoteData): MountedNotePage {
  unmountNotePage()
  const page = readText(NOTE_PAGE)
  const scripts = inlineScripts(page)
  if (scripts.length !== 1) throw new Error(`note.html has ${scripts.length} inline scripts, not one`)
  document.head.innerHTML = `<style>${styleOf(page)}</style>`
  document.body.innerHTML = bodyWithoutScripts(page)
  // The data element, as dw writes it: JSON with "<" escaped so no text can end the element
  const holder = document.createElement('script')
  holder.id = 'dw-data'
  holder.type = 'application/json'
  holder.textContent = JSON.stringify(data).replace(/</g, '\\u003c')
  document.body.append(holder)

  const posted: unknown[] = []
  vi.stubGlobal('webkit', {
    messageHandlers: { dw: { postMessage: (message: unknown) => posted.push(message) } },
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  )
  new Function(scripts[0] ?? '')()
  const dwNote: unknown = Reflect.get(globalThis, 'dwNote')
  const restore: unknown =
    typeof dwNote === 'object' && dwNote !== null ? Reflect.get(dwNote, 'restore') : undefined
  if (typeof restore !== 'function') {
    unmountNotePage()
    throw new Error('the page defines no window.dwNote.restore')
  }
  return { posted, restore: (state) => void Reflect.apply(restore, dwNote, [state]) }
}

/** Take the page, its globals and the stand-ins away again. */
export function unmountNotePage(): void {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(globalThis, 'dwNote')
  document.head.innerHTML = ''
  document.body.innerHTML = ''
}

/** The Stepper's rows as the reader sees them, top to bottom: each row's text, with its place. */
export function stepperRows(): { text: string; tag: string; classes: string[]; current: boolean }[] {
  return Array.from(document.querySelectorAll('#stepper-rows .step'), (row) => ({
    // The row's words: those for VoiceOver alone (`.sr`) and the mark of a row that can be pressed (`.go`) are left out
    text: Array.from(
      row.querySelectorAll(':scope > span:not(.sr):not(.go)'),
      (part) => part.textContent ?? '',
    ).join(' '),
    tag: row.tagName.toLowerCase(),
    classes: Array.from(row.classList).filter((name) => name !== 'step'),
    current: row.getAttribute('aria-current') === 'step',
  }))
}

/** For each row of the Stepper, top to bottom: `›` when the row shows that a press does something, else empty. */
export function pressMarks(): string[] {
  return Array.from(
    document.querySelectorAll('#stepper-rows .step'),
    (row) => row.querySelector(':scope > .go')?.textContent ?? '',
  )
}

/** An element of the page by its id. */
export function byId(id: string): HTMLElement {
  const element = document.getElementById(id)
  if (element === null) throw new Error(`the page has no #${id}`)
  return element
}

/** Press the row of step `n`, as a click of the reader's does. */
export function pressStep(n: number): void {
  const row = document.querySelector<HTMLElement>(`#stepper-rows [data-step="${n}"]`)
  if (row === null) throw new Error(`the Stepper shows no row for step ${n}`)
  row.click()
}
