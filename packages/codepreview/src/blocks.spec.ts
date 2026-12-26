// The blocks of an Explainer page as an Annotation counts them (`@p2.b3`, issue 319), on a page laid out by hand
// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'

import { EXPLAINER_PAGE, inlineScripts, readText } from './pages'

interface BlockPlace {
  rect: number[]
  inView: boolean
}
interface Blocks {
  at(number: number): BlockPlace | null
  show(number: number): BlockPlace | null
  list(): (BlockPlace & { index: number; kind: string; text: string })[]
}

/** The function of explainer/page.html, run as the web view runs it. */
function startBlocks(content: Element): Blocks {
  const [source] =
    /^function startBlocks[\s\S]*?^}/m.exec(inlineScripts(readText(EXPLAINER_PAGE)).join('\n')) ?? []
  return new Function('content', `${source}\nreturn startBlocks(content)`)(content)
}

const MARK = '<button class="rd-mark rd-ui"></button>'
const PAGE = `<h2>割引の計算</h2>
<div class="rd-block" data-top="60" data-height="20">${MARK}<p>合計を返します。</p></div>
<div class="rd-block" data-top="100" data-height="48">${MARK}<ul><li>会員は 10% 引き</li></ul></div>
<div class="rd-block" data-top="900" data-height="110">${MARK}<pre>def total</pre></div>
<div class="rd-block" data-top="1100" data-height="80">${MARK}<div class="table-wrap"><table></table></div></div>
<div class="rd-block" data-top="1300" data-height="700">${MARK}<div class="diagram">図</div></div>
<div class="rd-block" data-top="2900" data-height="20">${MARK}<p>終わりです。</p></div>`

/** The page in a window 768 px high. jsdom lays nothing out: each block says where its text is, and its mark lies left of it. */
function page() {
  document.body.innerHTML = `<main>${PAGE}</main>`
  let scrolled = 0
  vi.stubGlobal('scrollTo', (_x: number, y: number) => void (scrolled = y))
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrolled)
  vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(3000)
  const placeOf = (element: Element | null) => {
    const block = element?.closest<HTMLElement>('.rd-block')
    const isMark = Boolean(element?.closest('.rd-mark'))
    const top = Number(block?.dataset['top']) - scrolled
    const height = isMark ? 18 : Number(block?.dataset['height'])
    return { left: isMark ? 0 : 24, top, width: isMark ? 18 : 412, height, bottom: top + height }
  }
  Range.prototype.getBoundingClientRect = function () {
    const { startContainer } = this
    return placeOf(
      startContainer instanceof Element ? startContainer : startContainer.parentElement,
    ) as DOMRect
  }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return placeOf(this) as DOMRect
  })
  return { blocks: startBlocks(document.querySelector('main')!) }
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

// Value: protects=issue 319: words beside a block of a page stand beside its text; fails_when=a heading is counted, the
//   reading mark is taken for the block (it was: the words lay over the code), or a block out of view counts as seen;
//   seam=boxes made up by the spec; no_claim=WebKit's layout (the VM's film)
test('a block of a page is counted as the reading marks count it, and is where its text is', () => {
  // Arrange
  const { blocks } = page()
  // Act and assert
  expect(blocks.at(1)).toEqual({ rect: [24, 60, 412, 20], inView: true })
  expect(blocks.at(3)).toEqual({ rect: [24, 900, 412, 110], inView: false })
  expect([blocks.at(0), blocks.at(7)]).toEqual([null, null])
})

// Value: protects=a Side question is told what each block says and which are in view; fails_when=a kind or a text is lost
test('the list of blocks says what each one is and says', () => {
  // Arrange
  const { blocks } = page()
  // Act
  const list = blocks.list().map(({ index, kind, text, inView }) => `${index} ${kind} ${text} ${inView}`)
  // Assert
  expect(list).toEqual([
    '1 paragraph 合計を返します。 true',
    '2 list 会員は 10% 引き true',
    '3 code def total false',
    '4 table  false',
    '5 diagram 図 false',
    '6 paragraph 終わりです。 false',
  ])
})

// Value: protects=the block that is explained comes into view softly, and the arrow sets off to where it will stand
//   fails_when=it jumps, a block higher than the window is shown from its middle, the page's end is passed, or the place said
//   beforehand is not the one it stands at; seam=a page that scrolls in the spec's own hands
test('a block glides to the middle of the window, a high one to its top, and the place is said beforehand', () => {
  // Arrange
  const { blocks } = page()
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'performance'] })
  const places: number[] = []
  const show = (number: number) => {
    const said = blocks.show(number)?.rect[1]
    vi.advanceTimersByTime(120)
    places.push(Math.round(scrollY))
    vi.advanceTimersByTime(400)
    return { said, stands: blocks.at(number)?.rect[1], scrolled: scrollY }
  }
  // Act and assert: 110 px of the third one in the middle of 768 px
  expect(show(3)).toEqual({ said: 329, stands: 329, scrolled: 571 })
  expect(places[0]).toBeGreaterThan(100)
  expect(places[0]).toBeLessThan(471)
  // 700 px of 768: in the middle it would begin at 34 px
  expect(show(5)).toEqual({ said: 0, stands: 0, scrolled: 1300 })
  // Above the page's beginning and below its end nothing is scrolled
  expect(show(1)).toEqual({ said: 60, stands: 60, scrolled: 0 })
  expect(show(6)).toEqual({ said: 668, stands: 668, scrolled: 2232 })
})

// Value: protects=the page is the reader's: their wheel ends the glide; fails_when=the page pulls against the wheel
test("the reader's wheel ends the glide", () => {
  // Arrange
  const { blocks } = page()
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'performance'] })
  blocks.show(3)
  vi.advanceTimersByTime(100)
  const place = scrollY
  // Act
  dispatchEvent(new Event('wheel'))
  vi.advanceTimersByTime(400)
  // Assert
  expect(place).toBeGreaterThan(0)
  expect(scrollY).toBe(place)
})
