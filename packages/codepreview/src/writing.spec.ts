// A page whose text comes in one character at a time (setting 文を1文字ずつ表示), on a clock the spec holds
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { EXPLAINER_PAGE, NOTE_PAGE, inlineScripts, readText } from './pages'
import { loadWriting } from './writing'

/** The part of the text that has no colour yet: what the script hands to the CSS Custom Highlight API. */
let unseen: Range | undefined
/** The callbacks waiting for the next frame. */
let frames: FrameRequestCallback[]
/** When the last frame was, in seconds after the first. */
let drawnUntil: number

/** jsdom draws nothing: these stand in for the highlights, the frames and the places of the text. */
beforeEach(() => {
  unseen = undefined
  frames = []
  drawnUntil = 0
  vi.useFakeTimers()
  vi.stubGlobal(
    'Highlight',
    class {
      constructor(readonly range: Range) {}
    },
  )
  vi.stubGlobal('CSS', {
    highlights: {
      set: (_name: string, highlight: { range: Range }) => void (unseen = highlight.range),
      delete: () => void (unseen = undefined),
    },
  })
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback))
  // Everything is in view, but an element with data-below and its text
  const place = (element: Element | null) =>
    element?.closest('details:not([open]) p')
      ? new DOMRect(0, 0, 0, 0)
      : new DOMRect(0, element?.closest('[data-below]') ? innerHeight + 10 : 10, 100, 20)
  /** In an element with data-lines ten characters stand in a line of 20 px, from 50 px above the window's end on. */
  const placeOfLines = (range: Range) => {
    const first = Math.floor(range.startOffset / 10)
    const last = Math.floor((range.endOffset - 1) / 10)
    return new DOMRect(0, innerHeight - 50 + first * 20, 100, (last - first + 1) * 20)
  }
  vi.stubGlobal(
    'DOMRect',
    class {
      constructor(
        readonly left: number,
        readonly top: number,
        readonly width: number,
        readonly height: number,
      ) {}
      get bottom() {
        return this.top + this.height
      }
    },
  )
  Range.prototype.getBoundingClientRect = function () {
    const element = this.startContainer.parentElement
    return element?.closest('[data-lines]') ? placeOfLines(this) : place(element)
  }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return place(this)
  })
  history.replaceState(null, '', '?dw-write')
})

afterEach(() => {
  document.documentElement.className = ''
  document.body.innerHTML = ''
  history.replaceState(null, '', location.pathname)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
})

/** Puts a text into the page as its main script does, after the writing script was read. */
function write(html: string, options?: { viewEnd: number }) {
  const { startWriting } = loadWriting()
  document.body.innerHTML = `<main>${html}</main>`
  const root = document.querySelector('main')!
  return { root, writing: startWriting(root, options) }
}

/** Draws the frame `seconds` after the first one, and nothing between it and the one before. */
function onlyFrameAt(seconds: number) {
  for (const callback of frames.splice(0)) callback(1000 + seconds * 1000)
  drawnUntil = seconds
}

/** Draws frames 50 ms apart up to `seconds` after the first one. */
function frameAt(seconds: number) {
  for (let next = drawnUntil + 0.05; next < seconds; next += 0.05) onlyFrameAt(next)
  onlyFrameAt(seconds)
}

/** The text the reader sees: what lies before the part without colour. */
function seen(root: Element): string {
  if (!unseen) return root.textContent
  const range = document.createRange()
  range.setStart(root, 0)
  range.setEnd(unseen.startContainer, unseen.startOffset)
  return range.toString()
}

const isHidden = (selector: string) => document.querySelector(selector)!.classList.contains('dw-later')

describe('a page that is written out', () => {
  // Value: protects=the text comes at 73 characters a second by the clock; fails_when=the pace follows the number of
  // frames; no_claim=what WebKit paints (jsdom has no highlights): the VM's video shows it
  test('after half a second 36 characters are there', () => {
    // Arrange
    const { root } = write(`<p>${'あ'.repeat(100)}</p>`)

    // Act
    frameAt(0)
    const atTheStart = seen(root).length
    frameAt(0.5)

    // Assert
    expect(atTheStart).toBe(0)
    expect(seen(root)).toBe('あ'.repeat(36))
  })

  // Value: protects=a page that holds the drawing up for a moment is still written out; fails_when=all that was due in that
  // time comes in one go (the film showed a heading and a line at once); no_claim=how long a page holds it up
  test('a frame that comes a second late brings a tenth of a second of text', () => {
    const { root } = write(`<p>${'あ'.repeat(100)}</p>`)

    onlyFrameAt(0)
    onlyFrameAt(1)

    expect(seen(root)).toHaveLength(7)
  })

  // Value: protects=an emoji of several code points and a が of two come whole; fails_when=the writing counts code units, so
  // that half a character shows for a frame; no_claim=how the font draws them
  test('a character made of several code points comes in one piece', () => {
    const { root } = write('<p>👨‍👩‍👧か\u3099ん</p>')

    frameAt(0)
    frameAt(1.5 / 73)

    expect(seen(root)).toBe('👨‍👩‍👧')
  })

  // Value: protects=a list item's number, the ground of a word of code, a table row and a picture wait for their turn; fails_when=numbers and grounds of
  // lines to come stand on the page without their text; no_claim=their look
  test('a list number, a word of code, a table row and a diagram are hidden until the writing reaches them', () => {
    write(
      `<ol><li id="one">${'あ'.repeat(73)}</li><li id="two">い<code id="code">う</code></li></ol><table><tr id="row"><td>う</td></tr></table><div class="diagram"><svg><text>図</text></svg></div><p>え</p>`,
    )

    frameAt(0)
    const before = ['#one', '#two', '#code', '#row', '.diagram'].map(isHidden)
    frameAt(1.005)
    const after = ['#one', '#two', '#code', '#row', '.diagram'].map(isHidden)

    expect(before).toEqual([false, true, true, true, true])
    expect(after).toEqual([false, false, true, true, true])
  })

  // Value: protects=code comes line by line, 5 a second; fails_when=a long code block takes as long as prose, or shows half a
  // line; no_claim=the colours of the code
  test('a code block comes at five lines a second', () => {
    const { root } = write('<pre><code>one\ntwo\nthree\nfour</code></pre>')

    frameAt(0)
    const first = seen(root)
    frameAt(0.41)

    expect(first).toBe('one')
    expect(seen(root)).toBe('one\ntwo\nthree')
  })

  // Value: protects=coloured code comes line by line too; fails_when=a line break that stands alone between two coloured
  // words is passed over, so that the whole block is there at once; no_claim=highlight.js itself
  test('a line break between two coloured words of code ends a line', () => {
    const { root } = write('<pre><code><span>one</span>\n<span>two</span>\n<span>three</span></code></pre>')

    frameAt(0)
    const first = seen(root)
    frameAt(0.21)

    expect(first).toBe('one')
    expect(seen(root)).toBe('one\ntwo')
  })

  // Value: protects=no pause for text that is not drawn; fails_when=the writing stands still while it passes what a closed
  // <details> holds; no_claim=WebKit's box of such a text
  test('what a closed details element holds takes no time', () => {
    const { root } = write(`<details><summary>あ</summary><p>${'い'.repeat(300)}</p></details><p>うえ</p>`)

    frameAt(0)
    frameAt(2.5 / 73)

    expect(seen(root)).toHaveLength(302)
    expect(seen(root).endsWith('う')).toBe(true)
  })

  // Value: protects=the writing ends at the last text in view; fails_when=a reader who scrolls down finds an empty page;
  // no_claim=the exact edge of the window
  test('what lies below the window is there as soon as the text in view is written', () => {
    const { root, writing } = write(`<p>${'あ'.repeat(10)}</p><p data-below>${'い'.repeat(500)}</p>`)

    frameAt(0)
    frameAt(0.2)

    expect(writing.isWriting()).toBe(false)
    expect(seen(root)).toHaveLength(510)
  })

  // Value: protects=a long Note is written out to its end; fails_when=the text ends where the panel ended before it had its
  // height, so that the rest comes at once (it did: the panel is 240 pt high while its page is laid out);
  // no_claim=the panel's height (W371)
  test('a Note goes on below the height its panel had when it began', () => {
    const { root, writing } = write('<p>あい</p><p data-below>うえお</p>', { viewEnd: Infinity })

    frameAt(0)
    frameAt(3.5 / 73)

    expect(writing.isWriting()).toBe(true)
    expect(seen(root)).toBe('あいう')
  })

  // Value: protects=a paragraph that goes on below the window is done with its last line in view; fails_when=the reader who
  // has read all they see waits for text they cannot see; no_claim=WebKit's own boxes
  test('a paragraph that crosses the window’s end is whole when its part in view is written', () => {
    const { root, writing } = write(`<p data-lines>${'あ'.repeat(500)}</p>`)

    frameAt(0)
    frameAt(29 / 73)
    const during = writing.isWriting()
    frameAt(30.5 / 73)

    expect(during).toBe(true)
    expect(writing.isWriting()).toBe(false)
    expect(seen(root)).toHaveLength(500)
  })

  // Value: protects=WebKit draws each letter again once it is written, and the page is left as it was; fails_when=the last
  // letter of a line stays unseen (it did, on macOS 26), or the style that asks for the drawing stays on the page;
  // no_claim=the drawing itself, which only a film shows
  test('each text is asked to be drawn again as it is written, and nothing of that is left at the end', () => {
    const { root, writing } = write('<p id="a">あい</p><p id="b">うえ</p>')
    const asked = (id: string) => document.getElementById(id)!.getAttribute('style') ?? ''

    frameAt(0)
    frameAt(1.5 / 73)
    const during = [asked('a'), asked('b')]
    frameAt(2.5 / 73)
    const first = asked('a')
    writing.finish()
    const atTheEnd = root.getAttribute('style') ?? ''
    onlyFrameAt(1)

    expect(during).toEqual([expect.stringContaining('text-stroke-color'), ''])
    expect(first).not.toBe(during[0])
    expect(atTheEnd).toContain('text-stroke-color')
    expect(root.outerHTML).not.toContain('text-stroke-color')
  })

  // Value: protects=nobody waits for the writing; fails_when=a click, a key, a wheel or a scroll leaves text unseen;
  // no_claim=the hover on a code link, which the page's own script asks for
  test.each(['pointerdown', 'keydown', 'wheel', 'scroll'])('%s shows the rest at once', (type) => {
    const { root, writing } = write(`<ul><li>${'あ'.repeat(100)}</li><li id="last">い</li></ul>`)
    frameAt(0)

    document.body.dispatchEvent(new Event(type, { bubbles: true }))

    expect(writing.isWriting()).toBe(false)
    expect(seen(root)).toHaveLength(101)
    expect(isHidden('#last')).toBe(false)
  })
})

describe('a page that is not written out', () => {
  // Value: protects=every page of today: no ?dw-write, nothing hidden; fails_when=the script hides a page nobody asked it
  // for; no_claim=when the HUD asks (Explainer and Note tests)
  test('without ?dw-write the whole text is there from the start', () => {
    history.replaceState(null, '', location.pathname)

    const { root, writing } = write('<p>あいう</p>')

    expect(writing.isWriting()).toBe(false)
    expect(seen(root)).toBe('あいう')
    expect(document.documentElement.className).toBe('')
  })

  // Value: protects=a Diff page, whose files come out by a clock of their own; fails_when=its lines wait for two clocks;
  // no_claim=that clock (diffPage.spec.ts)
  test('a Diff page is there whole, though the HUD asked', () => {
    const { root, writing } = write('<div class="diff-page"><p>1 / 5 ファイル</p></div>')

    expect(writing.isWriting()).toBe(false)
    expect(seen(root)).toBe('1 / 5 ファイル')
    expect(document.documentElement.className).toBe('')
  })

  // Value: protects=no flash of the whole text before the writing; fails_when=the page is seen while its diagrams are
  // drawn; no_claim=the CSS that hides it, which the next test reads
  test('from the first line of the script the page is hidden, and 3 seconds later it shows whole', () => {
    const { startWriting } = loadWriting()
    document.body.innerHTML = '<main><p>あ</p></main>'
    const wasHidden = document.documentElement.classList.contains('dw-writing')

    vi.advanceTimersByTime(3000)
    const writing = startWriting(document.querySelector('main')!)

    expect(wasHidden).toBe(true)
    expect(document.documentElement.classList.contains('dw-writing')).toBe(false)
    expect(writing.isWriting()).toBe(false)
  })

  // Value: protects=a page and a Note both hide the same way; fails_when=one of the two templates loses the rule for the
  // highlight or for the hidden page; no_claim=that WebKit follows them
  test.each([
    ['explainer/page.html', EXPLAINER_PAGE],
    ['explainer/note.html', NOTE_PAGE],
  ])('%s has the style of the text that is not written yet', (_name, file) => {
    const page = readText(file)

    expect(page).toContain('::highlight(dw-unwritten) { color: transparent;')
    expect(page).toMatch(/\.dw-writing #content.*\.dw-later.* \{ visibility: hidden; \}/)
  })

  // Value: protects=a Note starts the writing and a page starts it after `rendered`; fails_when=`rendered` waits for the
  // writing, or a Handout is written out; no_claim=the message's own words
  test('the page reports itself drawn before it is written out, and a Handout never is', () => {
    const main = inlineScripts(readText(EXPLAINER_PAGE)).at(-1)!

    expect(main).toMatch(
      /post\(report\);\n[^\n]*\n\s*if \(!handout\) window\.dwWriting = startWriting\(content\);/,
    )
    expect(inlineScripts(readText(NOTE_PAGE))[0]).toContain(
      'writing = window.dwWriting = startWriting(content, { viewEnd: Infinity })',
    )
  })
})
