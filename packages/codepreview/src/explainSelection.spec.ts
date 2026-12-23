// What the Explainer's page tells the HUD about a selection to explain (issue 239)
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest'

import { mountExplainerPage, unmountExplainerPage } from './explainerPage'
import { loadExplainSelection } from './explainSelection'

/** What the HUD hears from the page, in order. */
let posted: Record<string, unknown>[]
let addListener: MockInstance<typeof window.addEventListener>
let addDocumentListener: MockInstance<typeof document.addEventListener>

/** A flowchart as mermaid draws it, with boxes and lines where a spec can drag: ② Cart → ③ Rule, ② Cart → ④ Log. */
const FLOWCHART = `
  <div class="diagram" data-source="flowchart LR; B --> C" data-box="0,100,600,200"><svg>
    <g class="cluster" data-box="10,110,580,180"><g class="cluster-label" data-box="250,112,60,16"><text>サーバー</text></g></g>
    <path data-edge="true" data-id="L_B_C_0" data-line="160,150,400,150"></path>
    <path data-edge="true" data-id="L_B_D_0" data-line="110,170,110,240"></path>
    <g class="edgeLabels"><g class="edgeLabel" data-box="250,142,60,16"><g class="label" data-id="L_B_C_0">check()</g></g></g>
    <g class="node" data-box="60,130,100,40">② Cart</g>
    <g class="node" data-box="400,130,100,40">③ Rule</g>
    <g class="node" data-box="60,240,100,40"><foreignObject><div>④ Log<br>file</div></foreignObject></g>
  </svg></div>`

/** A sequence diagram: 利用者 sends POST /orders to サーバー. */
const SEQUENCE = `
  <div class="diagram" data-source="sequenceDiagram" data-box="0,100,600,200"><svg>
    <g data-et="participant" data-id="U"><text class="actor" data-box="40,110,80,30">利用者</text></g>
    <g data-et="participant" data-id="S"><text class="actor" data-box="340,110,80,30">サーバー</text></g>
    <text class="messageText" data-box="150,180,120,16">POST /orders</text>
    <line data-et="message" data-from="U" data-to="S" data-line="80,205,380,205"></line>
    <text class="noteText" data-box="340,230,80,16">在庫を確認</text>
  </svg></div>`

beforeEach(() => {
  posted = []
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame'] })
  addListener = vi.spyOn(window, 'addEventListener')
  addDocumentListener = vi.spyOn(document, 'addEventListener')
  // jsdom lays nothing out: an element is where its data-box says, a line where its data-line does
  const numbers = (text: string | null) =>
    (text ?? '0,0,0,0').split(',').map(Number) as [number, number, number, number]
  Element.prototype.getBoundingClientRect = function (this: Element) {
    // The dragged area is where its style puts it in its diagram
    if (this instanceof HTMLElement && this.className === 'dw-area') {
      const own = (this.parentElement as Element).getBoundingClientRect()
      const [x, y, w, h] = [this.style.left, this.style.top, this.style.width, this.style.height].map(
        parseFloat,
      )
      return new DOMRect(own.left + (x ?? 0), own.top + (y ?? 0), w, h)
    }
    const [left, top, width, height] = numbers(this.getAttribute('data-box'))
    return new DOMRect(left, top, width, height)
  }
  Object.defineProperties(Element.prototype, {
    clientWidth: {
      configurable: true,
      get: function (this: Element) {
        return this.getBoundingClientRect().width
      },
    },
    clientHeight: {
      configurable: true,
      get: function (this: Element) {
        return this.getBoundingClientRect().height
      },
    },
  })
  Object.assign(SVGElement.prototype, {
    getScreenCTM: () => null,
    getTotalLength(this: Element) {
      const [x1, y1, x2, y2] = numbers(this.getAttribute('data-line'))
      return Math.hypot(x2 - x1, y2 - y1)
    },
    getPointAtLength(this: SVGPathElement, at: number) {
      const [x1, y1, x2, y2] = numbers(this.getAttribute('data-line'))
      const part = at / this.getTotalLength()
      const point = { x: x1 + (x2 - x1) * part, y: y1 + (y2 - y1) * part }
      return { ...point, matrixTransform: () => point }
    },
  })
  vi.stubGlobal(
    'DOMRect',
    class {
      right: number
      bottom: number
      constructor(
        public left: number,
        public top: number,
        public width: number,
        public height: number,
      ) {
        this.right = left + width
        this.bottom = top + height
      }
    },
  )
  Range.prototype.getClientRects = () => [new DOMRect(40, 60, 80, 20)] as unknown as DOMRectList
})

afterEach(() => {
  for (const [type, listener, options] of addListener.mock.calls) removeEventListener(type, listener, options)
  for (const [type, listener, options] of addDocumentListener.mock.calls)
    document.removeEventListener(type, listener, options)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  getSelection()?.removeAllRanges()
  document.body.innerHTML = ''
})

/** Draw a page and start the script on it. */
function startOn(html: string) {
  document.body.innerHTML = `<main id="content">${html}</main>`
  const content = document.getElementById('content') as HTMLElement
  const onArea = vi.fn<() => void>()
  loadExplainSelection().startExplainSelection((message) => posted.push(message as Record<string, unknown>), {
    content,
    selectedText: () => String(getSelection()),
    onArea,
  })
  return { content, onArea }
}

const mouse = (type: string, x: number, y: number, target: Element, buttons = 0) =>
  target.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, buttons }),
  )

/** Press in an element, move over the points and let go at the last one; the browser's click follows. */
function dragIn(target: Element, ...points: [number, number][]) {
  const [first = [0, 0], ...rest] = points
  const last = rest[rest.length - 1] ?? first
  mouse('mousedown', first[0], first[1], target, 1)
  for (const [x, y] of rest) mouse('mousemove', x, y, target, 1)
  mouse('mouseup', last[0], last[1], target)
  mouse('click', last[0], last[1], target)
  vi.runAllTimers()
}

/** Select a word of an element's text as a drag over it does. */
function selectIn(element: Element, word: string) {
  const text = [...element.childNodes].find((node) => node.textContent?.includes(word)) as Text
  mouse('mousedown', 40, 60, element, 1)
  const at = text.data.indexOf(word)
  getSelection()?.setBaseAndExtent(text, at, text, at + word.length)
  mouse('mouseup', 120, 60, element)
  vi.runAllTimers()
}

const found = (query: string) => document.querySelector(query) as Element

// Value: protects=issue 239: a selected text reaches the HUD once, with the heading, the paragraph and the links it is in;
// fails_when=it is told while the button is down, twice, or without one of them; no_claim=the HUD's button
test('a text the reader selects is told with its heading, its paragraph and its links', () => {
  // Arrange
  startOn(`<h1>Cart の合計</h1><h2>値の流れ</h2>
    <p>前の段落。</p><p id="p">割引を部分適用した関数 <a href="https://github.com/acme/shop/blob/main/a.ts#L1">f</a> を渡す。</p><h2>次</h2>`)

  // Act: the browser says that the selection changed while the button is down
  const text = found('#p').firstChild as Text
  mouse('mousedown', 40, 60, found('#p'), 1)
  getSelection()?.setBaseAndExtent(text, 3, text, 7)
  document.dispatchEvent(new Event('selectionchange'))
  vi.runAllTimers()
  const whileHeld = [...posted]
  mouse('mouseup', 120, 60, found('#p'))
  vi.runAllTimers()

  // Assert
  expect(whileHeld).toEqual([])
  expect(posted).toEqual([
    {
      type: 'explainSelection',
      kind: 'text',
      text: '部分適用',
      heading: '値の流れ',
      around: '割引を部分適用した関数 f を渡す。',
      links: [],
      source: '',
      place: [120, 60, 20, false],
    },
  ])
})

// Value: protects=a selection over a link and a diagram carries the link's address and the diagram's source;
// fails_when=either is left out; no_claim=none beyond protects
test('a text that goes over a link and a diagram brings the address and the source', () => {
  // Arrange
  startOn(
    `<p id="p">関数 <a href="https://example.org/f">f</a> と <a href="#here">g</a></p>${FLOWCHART}<p id="q">図のあと</p>`,
  )
  const [from, to] = [found('#p').firstChild as Text, found('#q').firstChild as Text]

  // Act
  getSelection()?.setBaseAndExtent(from, 0, to, 2)
  document.dispatchEvent(new Event('selectionchange'))
  vi.runAllTimers()

  // Assert
  expect(posted).toMatchObject([
    {
      kind: 'text',
      links: ['https://example.org/f'],
      source: 'flowchart LR; B --> C',
      around: '関数 f と g\n…\n図のあと',
    },
  ])
})

// Value: protects=a triple click, which takes the start of the next block along, asks about its own paragraph alone;
// fails_when=the next block's heading, diagram or place comes with it; no_claim=where WebKit ends such a selection
test('a selection that ends before the first letter of the next block leaves that block out', () => {
  // Arrange
  startOn(`<h2>この段落の見出し</h2><p id="p">段落です。</p><h2>次の見出し</h2>
    <div class="diagram" data-source="flowchart LR"><button class="rd-mark">印</button>
    <svg><style>.node { fill: red }</style><g class="node"><text id="t">サーバー</text></g></svg></div>`)
  // What ends in the paragraph is drawn at 60 px, what goes on into the diagram ends at 300
  Range.prototype.getClientRects = function (this: Range) {
    const isOwn = found('#p').contains(this.endContainer)
    return [new DOMRect(40, isOwn ? 60 : 300, 80, 20)] as unknown as DOMRectList
  }

  // Act
  getSelection()?.setBaseAndExtent(
    found('#p').firstChild as Text,
    0,
    found('h2:nth-of-type(2)').firstChild as Text,
    0,
  )
  document.dispatchEvent(new Event('selectionchange'))
  vi.runAllTimers()

  // Assert
  expect(posted).toMatchObject([
    {
      kind: 'text',
      heading: 'この段落の見出し',
      around: '段落です。',
      source: '',
      place: [120, 60, 20, false],
    },
  ])
})

// Value: protects=the last paragraph of a page can be asked about by a triple click, and a drag from above the title asks
// about the page's own words; fails_when=a selection that touches something outside the content is thrown away, or brings
// the section's name along
test('a selection that reaches out of the content asks about what it holds of the content', () => {
  // Arrange
  const { content } = startOn(
    '<h1>Cart の合計</h1>\n<p id="p">最初の <b>段落</b> <i>です</i>。</p>\n<p id="q">最後の段落です。</p>',
  )
  const section = document.createElement('div')
  section.textContent = '値の流れ'
  content.before(section)
  const frame = document.createElement('div')
  document.body.append(frame)

  // Act: what a triple click on the last paragraph selects
  getSelection()?.setBaseAndExtent(found('#q').firstChild as Text, 0, frame, 0)
  document.dispatchEvent(new Event('selectionchange'))
  vi.runAllTimers()
  // Act: from the first paragraph back to the page's corner
  getSelection()?.setBaseAndExtent(found('#p').lastChild as Text, 1, section.firstChild as Text, 0)
  document.dispatchEvent(new Event('selectionchange'))
  vi.runAllTimers()

  // Assert
  expect(posted).toMatchObject([
    { kind: 'text', text: '最後の段落です。', around: '最後の段落です。' },
    { kind: 'text', text: 'Cart の合計\n最初の 段落 です。' },
  ])
})

// Value: protects=the agent is asked about what the reader sees; fails_when=the words, a link or a diagram inside a folded
// <details> come along, or its summary is missing; no_claim=a drag that stays inside the content (WebKit's own text)
test('a selection over a folded part leaves out what it hides', () => {
  // Arrange
  const { content } = startOn(`<p id="p">最初の段落です。</p>
    <details><summary>たたんだ所の見出し</summary><p>隠れた文と <a href="https://example.org/f">f</a></p>${FLOWCHART}</details>
    <details open><summary>開いた所</summary><p>見えている文。</p></details><p id="q">最後の段落です。</p>`)
  const frame = document.createElement('div')
  content.after(frame)

  // Act
  getSelection()?.setBaseAndExtent(found('#p').firstChild as Text, 0, frame, 0)
  document.dispatchEvent(new Event('selectionchange'))
  vi.runAllTimers()

  // Assert
  expect(posted).toMatchObject([
    {
      text: '最初の段落です。\nたたんだ所の見出し\n開いた所\n見えている文。\n最後の段落です。',
      links: [],
      source: '',
    },
  ])
})

// Value: protects=the button goes with the selection; fails_when=the HUD is not told, or is told again at every click
test('the HUD hears once that the selection is gone', () => {
  // Arrange
  startOn('<p id="p">割引を部分適用した関数。</p>')
  selectIn(found('#p'), '部分適用')
  posted = []

  // Act
  getSelection()?.removeAllRanges()
  dragIn(found('#p'), [10, 10])
  dragIn(found('#p'), [10, 10])

  // Assert
  expect(posted).toEqual([{ type: 'explainSelection', kind: null }])
})

// Value: protects=issue 239: a drag in a diagram selects the nodes and arrows it touches, with how they belong together,
// and dims the others; fails_when=a neighbour comes along, a group counts for what is in it, or an arrow between two
// selected nodes is missing; no_claim=mermaid's real drawing (the headless and the VM runs)
test('a drag over two nodes of a diagram selects them and the arrow between them', () => {
  // Arrange
  const { onArea } = startOn(`<h2>値の流れ</h2>${FLOWCHART}`)

  // Act: over the lower halves of the two nodes, past the arrow and its label
  dragIn(found('.diagram'), [120, 160], [300, 165], [420, 168])

  // Assert
  expect(posted).toEqual([
    { type: 'selection', text: '② Cart\n③ Rule\n② Cart →「check()」→ ③ Rule', isArea: true },
    {
      type: 'explainSelection',
      kind: 'diagram',
      text: '② Cart\n③ Rule\n② Cart →「check()」→ ③ Rule',
      parts: ['② Cart', '③ Rule'],
      arrows: ['② Cart →「check()」→ ③ Rule'],
      heading: '値の流れ',
      source: 'flowchart LR; B --> C',
      place: [500, 150, 20, false],
    },
  ])
  expect(onArea).toHaveBeenCalledTimes(1)
  expect([...document.querySelectorAll('.dw-untouched')].map((part) => part.textContent)).toContain(
    '④ Logfile',
  )
  expect(found('.node').classList.contains('dw-untouched')).toBe(false)
})

// Value: protects=an arrow alone can be asked about; fails_when=only boxes count, or its ends are not named
test('a drag over an arrow alone selects the arrow with its two ends', () => {
  // Arrange
  startOn(FLOWCHART)

  // Act
  dragIn(found('.diagram'), [100, 190], [105, 200], [125, 215])

  // Assert
  expect(posted.at(-1)).toMatchObject({ kind: 'diagram', parts: [], arrows: ['② Cart → ④ Log file'] })
})

// Value: protects=a quick, straight or backward drag asks as well as a careful one: the button stands where it ended;
// fails_when=an area without width or height has no place, a line passes between two points of an arrow, or the button
// stands at the other end
test('a straight line drawn backwards over an arrow selects it and ends where it was let go', () => {
  // Arrange
  startOn(FLOWCHART)

  // Act: up along x = 201, across the arrow from ② Cart to ③ Rule
  dragIn(found('.diagram'), [201, 172], [201, 165], [201, 128])

  // Assert
  expect(posted.at(-1)).toMatchObject({
    arrows: ['② Cart →「check()」→ ③ Rule'],
    place: [201, 128, 20, false],
  })

  // Act: from ③ Rule back to ② Cart
  dragIn(found('.diagram'), [420, 168], [300, 160], [120, 150])

  // Assert
  expect(posted.at(-1)).toMatchObject({ parts: ['② Cart', '③ Rule'], place: [60, 130, 20, true] })
})

// Value: protects=a drag over a large diagram keeps up with the pointer (it took 0.6 s a move with ninety arrows), and is
// right after the page scrolled under it; fails_when=the arrows are read again at every move, or are looked for where
// they were when the drag began; no_claim=how long real diagrams take
test('a drag reads the arrows once and finds them after a scroll', () => {
  // Arrange
  startOn(FLOWCHART)
  const line = found('path[data-id="L_B_D_0"]')
  const read = vi.spyOn(SVGElement.prototype as SVGPathElement, 'getPointAtLength')
  const holder = found('.diagram')
  mouse('mousedown', 300, 190, holder, 1)
  mouse('mousemove', 310, 200, holder, 1)
  const once = read.mock.calls.length

  // Act: the drawing moves 100 px to the right, and the drag goes over the place the arrow has now
  found('svg').setAttribute('data-box', '100,0,0,0')
  mouse('mousemove', 205, 210, holder, 1)
  mouse('mouseup', 205, 210, holder)
  vi.runAllTimers()

  // Assert
  expect(line.classList.contains('dw-untouched')).toBe(false)
  expect(posted.at(-1)).toMatchObject({ arrows: ['② Cart → ④ Log file'] })
  expect([once > 0, read.mock.calls.length - once]).toEqual([true, 0])
})

// Value: protects=sequence diagrams, whose messages mermaid draws as loose texts and lines; fails_when=a message is
// told without who sends it to whom, or a note under the drag is left out
test('a drag over a message of a sequence diagram names who sends it to whom', () => {
  // Arrange
  startOn(SEQUENCE)

  // Act
  dragIn(found('.diagram'), [200, 185], [300, 220], [360, 236])

  // Assert
  expect(posted.at(-1)).toMatchObject({
    parts: ['在庫を確認'],
    arrows: ['利用者 →「POST /orders」→ サーバー'],
  })
})

// Value: protects=a click still changes the diagram's size, and a drag does not; fails_when=the drag's own click reaches
// the diagram, or a click is swallowed after it
test('a click in a diagram stays a click, and the click that ends a drag does not', () => {
  // Arrange
  startOn(FLOWCHART)
  const clicked = vi.fn<() => void>()
  found('.diagram').addEventListener('click', clicked)

  // Act and assert
  dragIn(found('.diagram'), [120, 160], [122, 161])
  expect([clicked.mock.calls.length, posted.length]).toEqual([1, 0])
  dragIn(found('.diagram'), [120, 160], [300, 165])
  expect(clicked).toHaveBeenCalledTimes(1)
  posted = []
  dragIn(found('.diagram'), [120, 160])
  expect(clicked).toHaveBeenCalledTimes(2)
  // Command-C has nothing of the diagram any more either
  expect(posted).toEqual([
    { type: 'selection', text: '' },
    { type: 'explainSelection', kind: null },
  ])
  expect(document.querySelector('.dw-area, .dw-untouched')).toBeNull()
})

// Value: protects=Command-C while a diagram is dragged: the text selected before is gone from the page, and the HUD hears it
// with the press; fails_when=the HUD keeps that text until the button is let go: the report that it is gone comes 60 ms
// later and is not sent while an area is drawn (selectionReportScript in hud/Explainer.swift, issue 255), and a copy then
// takes the old text or empties the pasteboard; no_claim=the HUD's copy (W327)
test('a press in a diagram takes the text selected before from Command-C at once', () => {
  // Arrange
  startOn(`<p id="p">割引を部分適用した関数。</p>${FLOWCHART}`)
  selectIn(found('#p'), '部分適用')
  posted = []

  // Act: pressed and moved, not let go, and no time passes
  mouse('mousedown', 120, 160, found('.diagram'), 1)
  mouse('mousemove', 300, 165, found('.diagram'), 1)

  // Assert
  expect(document.querySelector('.dw-area')).not.toBeNull()
  expect(posted).toEqual([
    { type: 'explainSelection', kind: null },
    { type: 'selection', text: '' },
  ])
})

// Value: protects=a drag over nothing asks nothing; fails_when=the area stays, or an empty selection shows the button
test('a drag over an empty part of a diagram selects nothing', () => {
  // Arrange
  startOn(FLOWCHART)

  // Act
  dragIn(found('.diagram'), [300, 190], [350, 220])

  // Assert
  expect(posted).toEqual([{ type: 'selection', text: '' }])
  expect(document.querySelector('.dw-area')).toBeNull()
})

// Value: protects=no area and no dimmed diagram without a button: a part without a name cannot be asked about;
// fails_when=the area stays although the HUD shows nothing for it
test('a drag over a part without a name selects nothing', () => {
  // Arrange
  startOn(`<div class="diagram" data-box="0,100,600,200"><svg><g class="node" data-box="60,130,14,14"></g>
    <g class="node" data-box="60,240,100,40">下書き</g></svg></div>`)

  // Act
  dragIn(found('.diagram'), [50, 120], [60, 130], [80, 150])

  // Assert
  expect(posted).toEqual([{ type: 'selection', text: '' }])
  expect(document.querySelector('.dw-area, .dw-untouched')).toBeNull()
})

// Value: protects=a selection dragged to another app can still be asked about; fails_when=the page waits for a release
// that the system took
test('a text that was dragged away and is still selected is told again', () => {
  // Arrange
  startOn('<p id="p">割引を部分適用した関数。</p>')
  selectIn(found('#p'), '部分適用')
  posted = []

  // Act
  mouse('mousedown', 60, 70, found('#p'), 1)
  dispatchEvent(new Event('dragend'))
  vi.runAllTimers()

  // Assert
  expect(posted).toMatchObject([{ kind: null }, { kind: 'text', text: '部分適用' }])
})

// Value: protects=the word a Control-click takes can be asked about: the menu takes the release of that click;
// fails_when=the page waits for a release that never comes
test('a word that a Control-click selects is told without a release', () => {
  // Arrange
  startOn('<p id="p">割引を部分適用した関数。</p>')
  const text = found('#p').firstChild as Text

  // Act
  found('#p').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, ctrlKey: true }))
  getSelection()?.setBaseAndExtent(text, 3, text, 7)
  document.dispatchEvent(new Event('selectionchange'))
  vi.runAllTimers()

  // Assert
  expect(posted).toMatchObject([{ kind: 'text', text: '部分適用' }])
})

// Value: protects=the button moves with the page and goes while its place is out of sight; fails_when=it stands still
test('the end of the selection is told again when the page scrolls, and as none out of sight', () => {
  // Arrange
  startOn('<p id="p">割引を部分適用した関数。</p>')
  selectIn(found('#p'), '部分適用')
  posted = []

  // Act
  Range.prototype.getClientRects = () => [new DOMRect(40, 20, 80, 20)] as unknown as DOMRectList
  dispatchEvent(new Event('scroll'))
  dispatchEvent(new Event('scroll'))
  vi.runAllTimers()
  Range.prototype.getClientRects = () => [new DOMRect(40, -30, 80, 20)] as unknown as DOMRectList
  dispatchEvent(new Event('scroll'))
  vi.runAllTimers()

  // Assert
  expect(posted).toEqual([
    { type: 'explainPlace', place: [120, 20, 20, false] },
    { type: 'explainPlace', place: null },
  ])
})

// Value: protects=a stacked page says first what it explains, as text; fails_when=the words are missing, become HTML, or
// stand on a page of its own; no_claim=its look
test('a stacked page begins with what was selected', () => {
  // Arrange, act
  vi.useRealTimers()
  mountExplainerPage('<h1>x</h1>', { over: 4, asked: 'Array<T> の <b>T</b>' })
  const stacked = document.getElementById('asked')?.textContent
  mountExplainerPage('<h1>x</h1>')
  const own = document.getElementById('asked')
  unmountExplainerPage()

  // Assert
  expect([stacked, own]).toEqual(['選んだ所：Array<T> の <b>T</b>', null])
})
