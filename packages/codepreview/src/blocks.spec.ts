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
<div class="rd-block" data-top="1300" data-height="300">${MARK}<div class="diagram">図</div></div>`

/** The page in a window 768 px high. jsdom lays nothing out: each block says where its text is, and its mark lies left of it. */
function page() {
  document.body.innerHTML = `<main>${PAGE}</main>`
  const scrolled: string[] = []
  const placeOf = (element: Element | null) => {
    const block = element?.closest<HTMLElement>('.rd-block')
    const isMark = Boolean(element?.closest('.rd-mark'))
    const top = Number(block?.dataset['top'])
    const height = isMark ? 18 : Number(block?.dataset['height'])
    return { left: isMark ? 0 : 24, top, width: isMark ? 18 : 412, height, bottom: top + height }
  }
  Range.prototype.getBoundingClientRect = function () {
    const { startContainer } = this
    return placeOf(
      startContainer instanceof Element ? startContainer : startContainer.parentElement,
    ) as DOMRect
  }
  Element.prototype.scrollIntoView = function (options) {
    scrolled.push(`${this.textContent} ${JSON.stringify(options)}`)
  }
  return { blocks: startBlocks(document.querySelector('main')!), scrolled }
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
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
  expect([blocks.at(0), blocks.at(6)]).toEqual([null, null])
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
  ])
})

// Value: protects=the block that is explained comes into view softly; fails_when=it jumps, or a block higher than the window
//   is shown from its middle, without its beginning
test('a block is scrolled to the middle of the window, and a high one to its top', () => {
  // Arrange
  const { blocks, scrolled } = page()
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.textContent === '図' ? 700 : 110
  })
  // Act
  blocks.show(3)
  blocks.show(5)
  // Assert
  expect(scrolled).toEqual([
    'def total {"block":"center","behavior":"smooth"}',
    '図 {"block":"start","behavior":"smooth"}',
  ])
})
