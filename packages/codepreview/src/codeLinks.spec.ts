// A document with links and a window that the script listens to, as the explainer's web view has them
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'

import { loadCodeLinks, readLinkRows } from './codeLinks'

const { isCodeLinkHref, startCodeLinks } = loadCodeLinks()

/** A box of a link, in CSS pixels of the viewport. */
type Box = { left: number; top: number; width: number; height: number }

/** A link the page draws: its `href` as written and where it is (two boxes when it is broken over two lines). */
type PageLink = { href: string; boxes: Box[] }

/** What the HUD hears from the page, in order. */
let posted: unknown[]

/** `post` as the page's main script gives it to `startCodeLinks`: the HUD's message channel, written down. */
const post = (message: unknown) => {
  posted.push(message)
}

/** The registrations of the script's listeners on the window, so that one spec's listeners do not outlive it. */
let addListener: MockInstance<typeof window.addEventListener>

beforeEach(() => {
  posted = []
  addListener = vi.spyOn(window, 'addEventListener')
})

afterEach(() => {
  // Take the listeners that startCodeLinks put on the window off again
  for (const [type, listener, options] of addListener.mock.calls) {
    removeEventListener(type, listener, options)
  }
  addListener.mockRestore()
  vi.useRealTimers()
  Reflect.deleteProperty(document, 'elementFromPoint')
  document.body.innerHTML = ''
})

/**
 * Draw links into the document and stand in for the two things jsdom does not have: where the links
 * are (`getClientRects`, `getBoundingClientRect`) and what is at a point (`document.elementFromPoint`).
 *
 * @param links - Each link's `href` attribute and boxes.
 * @returns The link elements in the order given, and the element of the plain text around them.
 */
function drawPage(links: PageLink[]) {
  document.body.innerHTML = '<p id="text">plain text</p>'
  const text = document.getElementById('text') as HTMLElement
  const anchors = links.map(({ href, boxes }) => {
    const anchor = document.createElement('a')
    anchor.setAttribute('href', href)
    anchor.textContent = 'link'
    const rects = boxes.map((box) => ({ ...box, right: box.left + box.width, bottom: box.top + box.height }))
    const left = Math.min(...rects.map((rect) => rect.left))
    const top = Math.min(...rects.map((rect) => rect.top))
    const right = Math.max(...rects.map((rect) => rect.right))
    const bottom = Math.max(...rects.map((rect) => rect.bottom))
    Object.assign(anchor, {
      getClientRects: () => rects,
      getBoundingClientRect: () => ({ left, top, right, bottom, width: right - left, height: bottom - top }),
    })
    text.append(anchor)
    return anchor
  })
  document.elementFromPoint = (x, y) =>
    anchors.find((anchor) =>
      Array.from(anchor.getClientRects()).some(
        (rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom,
      ),
    ) ?? text
  return { anchors, text }
}

/** The three links most specs use: two code links side by side, and a pull request. */
const TWO_CODE_LINKS_AND_A_PULL = [
  {
    href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
    boxes: [{ left: 120, top: 340, width: 80, height: 20 }],
  },
  {
    href: 'https://github.com/acme/shop/blob/main/src/b.ts#L2-L4',
    boxes: [{ left: 300, top: 340, width: 60, height: 20 }],
  },
  {
    href: 'https://github.com/acme/shop/pull/12',
    boxes: [{ left: 500, top: 340, width: 40, height: 20 }],
  },
] satisfies PageLink[]

describe('which links the HUD is told about', () => {
  const rows = readLinkRows()

  // Value: protects=every link that the shared list of links calls a code link reaches the HUD, which
  // decides what to show; fails_when=the start-of-form check refuses a form the HUD accepts (a commit,
  // a tag or a branch; a path with brackets or percent escapes; lines; ?plain=1; a capital in the
  // owner), so the preview never opens for that link; no_claim=that the HUD accepts them (its own
  // tests read the same list), and nothing about the list's `other` rows: this check reads the start
  // of the form only, so the HUD is the one that refuses `a/../b.ts`
  test('every code row of the shared list of links is accepted', () => {
    // Arrange
    const codeUrls = rows.filter((row) => row.kind === 'code').map((row) => row.url)

    // Act
    const refused = codeUrls.filter((url) => !isCodeLinkHref(url))

    // Assert
    expect(refused).toEqual([])
    expect(codeUrls).toContain(
      'https://github.com/acme/shop/blob/0123456789abcdef0123456789abcdef01234567/src/board/Board.tsx#L289-L307',
    )
    expect(codeUrls.length).toBeGreaterThanOrEqual(20)
  })

  // Value: protects=a file on a host that is not GitHub over https is never told to the HUD, so the
  // HUD fetches nothing for it; fails_when=the http row or the gitlab row of the shared list is
  // accepted; no_claim=the other rows that are no code links (the next test lists them)
  test('the http row and the gitlab row of the shared list of links are refused', () => {
    // Arrange
    const insecure = rows.find((row) => row.url.startsWith('http://github.com/'))
    const otherHost = rows.find((row) => row.url.startsWith('https://gitlab.com/'))

    // Act
    const answers = [insecure, otherHost].map((row) =>
      row === undefined ? 'row missing' : isCodeLinkHref(row.url),
    )

    // Assert
    expect(answers).toEqual([false, false])
  })

  // Value: protects=a link to something that is not a file at a ref (a pull request, a commit, a
  // folder, a blame view, another site that only mentions GitHub, a link inside the page) is not told
  // to the HUD; fails_when=any of them is accepted, so hovering it asks the HUD for code that does not
  // exist; no_claim=that the HUD refuses what is accepted (it reads the whole form)
  test.each([
    { what: 'a pull request', url: 'https://github.com/acme/shop/pull/12' },
    { what: 'a commit', url: 'https://github.com/acme/shop/commit/0123456789abcdef0123456789abcdef01234567' },
    { what: 'a folder', url: 'https://github.com/acme/shop/tree/main/src' },
    { what: 'a blame view', url: 'https://github.com/acme/shop/blame/main/src/a.ts#L1' },
    { what: 'a file over http', url: 'http://github.com/acme/shop/blob/main/src/a.ts' },
    { what: 'a file on another host', url: 'https://gitlab.com/acme/shop/blob/main/src/a.ts' },
    {
      what: 'another site that mentions GitHub',
      url: 'https://example.com/?to=https://github.com/acme/shop/blob/main/a.ts',
    },
    { what: 'a link inside the page', url: '#section' },
    { what: 'an empty link', url: '' },
  ])('$what is not a code link', ({ url }) => {
    // Arrange: the case

    // Act
    const accepted = isCodeLinkHref(url)

    // Assert
    expect(accepted).toBe(false)
  })

  // Value: protects=a link element with no href attribute (getAttribute gives null) is no code link
  // and the question does not throw; fails_when=null or a non-string is accepted or makes it throw;
  // no_claim=nothing about strings
  test.each([{ value: null }, { value: undefined }, { value: 42 }])(
    '$value is not a code link',
    ({ value }) => {
      // Arrange: the case

      // Act
      const accepted = isCodeLinkHref(value)

      // Assert
      expect(accepted).toBe(false)
    },
  )
})

describe('the link under the pointer is told to the HUD with its box', () => {
  // Value: protects=a code link under the pointer reaches the HUD with its `href` and its box in CSS
  // pixels of the viewport; fails_when=nothing is posted, the box is not the link's, or a field is
  // missing; no_claim=where a real link is (getClientRects, getBoundingClientRect and elementFromPoint
  // are stand-ins: jsdom has no layout) and that the HUD gets the message (`post` writes it down)
  test('the pointer on a code link posts its href and its box', () => {
    // Arrange
    drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)

    // Act
    codeLinks.at(130, 350)

    // Assert
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        rect: [120, 340, 80, 20],
      },
    ])
  })

  // Value: protects=the box is sent in tenths of a pixel, so a box that shifts by a hundredth of a
  // pixel is not a new link for the HUD; fails_when=the numbers go out unrounded, or round to
  // whole pixels; no_claim=how the HUD uses the box
  test('the box is rounded to tenths of a pixel', () => {
    // Arrange
    drawPage([
      {
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        boxes: [{ left: 120.04, top: 340.26, width: 80.54, height: 19.96 }],
      },
    ])
    const codeLinks = startCodeLinks(post)

    // Act
    codeLinks.at(130, 350)

    // Assert
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        rect: [120, 340.3, 80.5, 20],
      },
    ])
  })

  // Value: protects=the HUD hears nothing more while the pointer moves inside the same link; fails_when=
  // every pointer move posts again (the HUD would redraw its panel on every move); no_claim=that a
  // real pointer's moves reach `at` (the page's main script does that through dwPointer)
  test('moving inside the same link posts no second message', () => {
    // Arrange
    drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)

    // Act
    codeLinks.at(130, 350)
    codeLinks.at(150, 352)
    codeLinks.at(199, 341)

    // Assert
    expect(posted).toHaveLength(1)
  })

  // Value: protects=going from one code link to another tells the HUD about the second, once, and
  // going back tells it about the first again; fails_when=the second link is not told (the panel keeps
  // the first link's code), or a link is told twice; no_claim=nothing about the HUD's panel
  test('moving to another code link posts one message for it', () => {
    // Arrange
    drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)

    // Act
    codeLinks.at(130, 350)
    codeLinks.at(320, 350)
    codeLinks.at(330, 350)
    codeLinks.at(130, 350)

    // Assert
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        rect: [120, 340, 80, 20],
      },
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/b.ts#L2-L4',
        rect: [300, 340, 60, 20],
      },
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        rect: [120, 340, 80, 20],
      },
    ])
  })

  // Value: protects=the pointer on the text inside a link (a code span, an emphasis) counts as on the
  // link, and the box is the link's; fails_when=only the anchor element itself is taken for the link;
  // no_claim=nothing about which elements pages put in links
  test('the pointer on an element inside a link is on the link', () => {
    // Arrange
    const { anchors } = drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const inner = document.createElement('code')
    inner.textContent = 'Board.tsx'
    anchors[0]?.replaceChildren(inner)
    document.elementFromPoint = () => inner
    const codeLinks = startCodeLinks(post)

    // Act
    codeLinks.at(130, 350)

    // Assert
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        rect: [120, 340, 80, 20],
      },
    ])
  })

  // Value: protects=a link broken over two lines is told once per box, with the box the pointer is in
  // (the HUD puts its panel by that box); fails_when=the box that holds both lines is sent, the first
  // box is sent whichever line the pointer is on, or moving to the second line posts nothing;
  // no_claim=that a real broken link has these boxes
  test('a link broken over two lines is told once for each line the pointer goes to', () => {
    // Arrange
    drawPage([
      {
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        boxes: [
          { left: 400, top: 100, width: 200, height: 20 },
          { left: 20, top: 120, width: 90, height: 20 },
        ],
      },
    ])
    const codeLinks = startCodeLinks(post)

    // Act
    codeLinks.at(450, 110)
    codeLinks.at(500, 112)
    codeLinks.at(50, 130)
    codeLinks.at(60, 131)

    // Assert
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        rect: [400, 100, 200, 20],
      },
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        rect: [20, 120, 90, 20],
      },
    ])
  })

  // Value: protects=a pointer that is on a link but in none of its boxes (the gap between two lines)
  // gets the box that holds the whole link; fails_when=no box is found and the message carries no
  // rect or throws; no_claim=that a browser reports a link there (elementFromPoint is a stand-in that
  // answers with the link)
  test('a pointer in the gap between the lines of a broken link gets the box around the link', () => {
    // Arrange
    const { anchors } = drawPage([
      {
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        boxes: [
          { left: 400, top: 100, width: 200, height: 20 },
          { left: 20, top: 130, width: 90, height: 20 },
        ],
      },
    ])
    document.elementFromPoint = () => anchors[0] ?? null
    const codeLinks = startCodeLinks(post)

    // Act
    codeLinks.at(300, 125)

    // Assert
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        rect: [20, 100, 580, 50],
      },
    ])
  })
})

describe('what the HUD is told when the pointer is not on a code link', () => {
  // Value: protects=the HUD hears that there is no link once, when the pointer leaves a code link for
  // plain text, and nothing more while it stays off links; fails_when=the HUD is never told (its panel
  // stays open on the text), or it is told on every move; no_claim=the panel closing (the HUD's job)
  test('leaving a code link for plain text posts href null once', () => {
    // Arrange
    drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)
    codeLinks.at(130, 350)
    posted = []

    // Act
    codeLinks.at(250, 350)
    codeLinks.at(260, 355)
    codeLinks.at(270, 360)

    // Assert
    expect(posted).toEqual([{ type: 'codeLink', href: null }])
  })

  // Value: protects=a pointer that leaves the page (the HUD calls `at()` with no point) tells the HUD
  // there is no link; fails_when=the pointer's absence is not told and the panel stays;
  // no_claim=that the HUD calls it when the pointer leaves the explainer's panel
  test('the pointer gone from the page posts href null once', () => {
    // Arrange
    drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)
    codeLinks.at(130, 350)
    posted = []

    // Act
    codeLinks.at()
    codeLinks.at()

    // Assert
    expect(posted).toEqual([{ type: 'codeLink', href: null }])
  })

  // Value: protects=a pointer that was never on a code link never makes the HUD hear anything, so a
  // page without code links costs nothing; fails_when=href null is posted before any link was told;
  // no_claim=nothing about links
  test('moving over plain text before any link posts nothing', () => {
    // Arrange
    drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)

    // Act
    codeLinks.at(10, 10)
    codeLinks.at()

    // Assert
    expect(posted).toEqual([])
  })

  // Value: protects=a pull request link is not told to the HUD, so no preview opens for it; fails_when=
  // a link that is no code link is posted as if it were one; no_claim=nothing about code links
  test('the pointer on a pull request link posts nothing', () => {
    // Arrange
    drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)

    // Act
    codeLinks.at(510, 350)
    codeLinks.at(520, 352)

    // Assert
    expect(posted).toEqual([])
  })

  // Value: protects=going from a code link straight to a link that is no code link closes the preview
  // (the HUD hears href null); fails_when=the HUD keeps the first link's panel while the pointer rests
  // on a pull request; no_claim=nothing about the panel
  test('moving from a code link to a pull request link posts href null', () => {
    // Arrange
    drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)
    codeLinks.at(130, 350)
    posted = []

    // Act
    codeLinks.at(510, 350)

    // Assert
    expect(posted).toEqual([{ type: 'codeLink', href: null }])
  })

  // Value: protects=the HUD is told the link's `href` as it is written in the page, so what the HUD
  // reads (and refuses, like a/../b.ts) is what the author wrote and not what a browser made of it;
  // fails_when=the resolved `href` property is read (the browser folds a/../b.ts into b.ts before the
  // HUD can refuse it); no_claim=that the HUD refuses it (its tests read the shared list)
  test('the href posted is the attribute as written, with a/../b.ts not resolved', () => {
    // Arrange
    const { anchors } = drawPage([
      {
        href: 'https://github.com/acme/shop/blob/main/a/../b.ts',
        boxes: [{ left: 120, top: 340, width: 80, height: 20 }],
      },
    ])
    const codeLinks = startCodeLinks(post)

    // Act
    codeLinks.at(130, 350)

    // Assert
    expect(anchors[0]?.href).toBe('https://github.com/acme/shop/blob/main/b.ts')
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/a/../b.ts',
        rect: [120, 340, 80, 20],
      },
    ])
  })
})

describe('a page that moves under a pointer that stands still', () => {
  // Value: protects=after the page scrolls under a resting pointer, the link now under it is told to
  // the HUD 350 ms after the last scroll, not before, and a scroll that goes on keeps waiting;
  // fails_when=the link is read on every scroll event (the HUD is told of every link that passes),
  // never read again (the panel shows the old link), or read too early; no_claim=a real scroll (the
  // scroll event is dispatched on the window by hand, the clock is faked and elementFromPoint answers
  // with whatever the spec set)
  test('the link under a resting pointer is read again 350 ms after the last scroll', () => {
    // Arrange
    vi.useFakeTimers()
    const { anchors } = drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)
    codeLinks.at(130, 350)
    posted = []

    // Act
    dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(200)
    // The page has moved: the second code link is now under the pointer. Another scroll comes.
    document.elementFromPoint = () => anchors[1] ?? null
    dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(349)
    const beforeTheWaitIsOver = [...posted]
    vi.advanceTimersByTime(1)

    // Assert: starting a scroll clears the pending link immediately so no preview opens mid-scroll,
    // and the link under the pointer is reported 350 ms after the last scroll
    expect(beforeTheWaitIsOver).toEqual([{ type: 'codeLink', href: null }])
    expect(posted).toEqual([
      { type: 'codeLink', href: null },
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/b.ts#L2-L4',
        rect: [300, 340, 60, 20],
      },
    ])
  })

  // Value: protects=a resized window reads the link under the pointer at once; fails_when=a resize
  // leaves the panel on a link that has moved away; no_claim=a real resize (the event is dispatched
  // by hand and elementFromPoint is a stand-in)
  test('the link under a resting pointer is read again at once when the window is resized', () => {
    // Arrange
    const { anchors } = drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)
    codeLinks.at(130, 350)
    posted = []
    document.elementFromPoint = () => anchors[1] ?? null

    // Act
    dispatchEvent(new Event('resize'))

    // Assert
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/b.ts#L2-L4',
        rect: [300, 340, 60, 20],
      },
    ])
  })

  // Value: protects=a delayed browser scroll event fired after at(x, y) already sampled the link at its
  // post-scroll box (e.g. scrollIntoView followed immediately by dwPointer) does not wipe out the fresh
  // link, while a real scroll that moves the link's box clears it immediately; fails_when=scroll clears
  // told unconditionally even when unchanged, or fails to clear when the link shifted under the pointer
  test('a delayed scroll event leaves an unchanged link intact, while shifting the link box clears it immediately', () => {
    // Arrange
    vi.useFakeTimers()
    let top = 340
    const { anchors } = drawPage([
      {
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        boxes: [{ left: 120, top, width: 80, height: 20 }],
      },
    ])
    Object.assign(anchors[0] as HTMLElement, {
      getClientRects: () => [{ left: 120, top, width: 80, height: 20, right: 200, bottom: top + 20 }],
      getBoundingClientRect: () => ({ left: 120, top, width: 80, height: 20, right: 200, bottom: top + 20 }),
    })
    const codeLinks = startCodeLinks(post)
    codeLinks.at(130, 350)
    posted = []

    // Act 1: async scroll event fires right after scrollIntoView + dwPointer with the link at the same box
    dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(350)
    const afterUnchangedScroll = [...posted]

    // Act 2: real user scroll shifts the link upward under the resting pointer
    top = 335
    dispatchEvent(new Event('scroll'))
    const duringShift = [...posted]
    vi.advanceTimersByTime(350)

    // Assert
    expect(afterUnchangedScroll).toEqual([])
    expect(duringShift).toEqual([{ type: 'codeLink', href: null }])
    expect(posted).toEqual([
      { type: 'codeLink', href: null },
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        rect: [120, 335, 80, 20],
      },
    ])
  })

  // Value: protects=a scroll before the pointer was ever on the page asks the browser nothing and posts
  // nothing; fails_when=the missing pointer is read as a point and the HUD hears a link;
  // no_claim=nothing about links
  test('a scroll before the pointer has been on the page posts nothing', () => {
    // Arrange
    vi.useFakeTimers()
    drawPage(TWO_CODE_LINKS_AND_A_PULL)
    startCodeLinks(post)

    // Act
    dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(1000)

    // Assert
    expect(posted).toEqual([])
  })
})

describe('a press names its link', () => {
  /** The mouse-down a real click starts with, on an element of the page. */
  const press = (element: Element | null | undefined, x: number, y: number) =>
    element?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x, clientY: y }))

  // Value: protects=issue 218: a link that a scroll brought under a resting pointer is told to the HUD at the
  // mouse-down, before the 350 ms after the scroll are over, so the click that follows is decided from it;
  // fails_when=the page reports links only on a pointer move and 350 ms after a scroll, or reports the press as an
  // ordinary report (the HUD would then open a preview over the editor), or reports the same link once more when
  // the 350 ms are over; why_new=the specs above wait for the 350 ms, no spec pressed a button; seam=none;
  // no_claim=that the message reaches the HUD before the click is decided (the pointer check clicks a real page)
  test('a link that a scroll brought under a resting pointer is reported at the mouse-down, before the 350 ms are over', () => {
    // Arrange: the pointer rests on plain text, and the page scrolls until the second link is under it
    vi.useFakeTimers()
    const { anchors } = drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)
    codeLinks.at(20, 20)
    document.elementFromPoint = () => anchors[1] ?? null
    dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(100)
    const beforeThePress = [...posted]

    // Act
    press(anchors[1], 310, 350)
    const atThePress = [...posted]
    vi.advanceTimersByTime(1000)

    // Assert
    const reported = {
      type: 'codeLink',
      href: 'https://github.com/acme/shop/blob/main/src/b.ts#L2-L4',
      rect: [300, 340, 60, 20],
      pressed: true,
    }
    expect(beforeThePress).toEqual([])
    expect(atThePress).toEqual([reported])
    // Once the 350 ms are over, the link is read again and has not changed
    expect(posted).toEqual([reported])
  })

  // Value: protects=issue 218: a page that still scrolls between the press and the release (a scroll event reaches the
  // page late) takes the pressed link back, and the click names it again before the HUD is asked what it opens;
  // fails_when=the page reports the mouse-down alone: the HUD then holds no link at the click, and it opens GitHub;
  // why_new=the spec above scrolls before the press; seam=none; no_claim=that WebKit asks after the click's message
  // (measured: 400 of 400 clicks on macOS 26 and 27)
  test('a click on a link that moved under the pointer after the press names that link again', () => {
    // Arrange: the press on the second link, which a late scroll event then finds 5 px higher
    vi.useFakeTimers()
    const { anchors } = drawPage(TWO_CODE_LINKS_AND_A_PULL)
    startCodeLinks(post)
    const link = anchors[1]
    press(link, 310, 350)
    document.elementFromPoint = () => link ?? null
    if (link) link.getClientRects = () => [new DOMRect(300, 335, 60, 20)] as unknown as DOMRectList
    dispatchEvent(new Event('scroll'))
    const afterTheScroll = posted.at(-1)
    posted = []

    // Act
    link?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 310, clientY: 350 }))

    // Assert
    expect(afterTheScroll).toEqual({ type: 'codeLink', href: null })
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/b.ts#L2-L4',
        rect: [300, 335, 60, 20],
        pressed: true,
      },
    ])
  })

  // Value: protects=issue 218: while the page scrolls a little after a press (the button still held, or the scroll goes on after
  // the click), the pressed link stays a pressed one as long as the pointer is on it, so its preview does not open over the
  // editor or under the held button; once the pointer left the link, it is an ordinary link again;
  // fails_when=the report after the scroll names the link without the press (the HUD forgot the press with the link the scroll
  // took back, and opens the preview 0.3 s later), or a pressed link never shows its preview again;
  // why_new=the spec above ends at the click, before the page has read the link again; seam=none;
  // no_claim=that the HUD opens no preview then (W72 of scripts/hud-preview-check)
  test('a pressed link that a scroll moves under the pointer is still reported as pressed after the scroll, until the pointer leaves it', () => {
    // Arrange: the press on the second link, which the scroll then moves 5 px up
    vi.useFakeTimers()
    const { anchors } = drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)
    const link = anchors[1]
    press(link, 310, 350)
    document.elementFromPoint = () => link ?? null
    if (link) link.getClientRects = () => [new DOMRect(300, 335, 60, 20)] as unknown as DOMRectList
    posted = []

    // Act
    dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(350)
    const afterTheScroll = [...posted]
    posted = []
    codeLinks.at()
    codeLinks.at(310, 350)

    // Assert
    const reported = {
      type: 'codeLink',
      href: 'https://github.com/acme/shop/blob/main/src/b.ts#L2-L4',
      rect: [300, 335, 60, 20],
    }
    expect(afterTheScroll).toEqual([
      { type: 'codeLink', href: null },
      { ...reported, pressed: true },
    ])
    expect(posted).toEqual([{ type: 'codeLink', href: null }, reported])
  })

  // Value: protects=a press on a link the HUD was told of already is told again: the HUD has to hear the press itself
  // to keep the preview away while the reader goes to the editor; fails_when=the page drops the report because the link
  // and its box have not changed; why_new=an unchanged link posts nothing on a move (above), and a press is no move;
  // seam=none; no_claim=what the HUD does with it (scripts/hud-unit)
  test('a press on the link under the pointer is reported although the HUD was told of that link', () => {
    // Arrange
    const { anchors } = drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)
    codeLinks.at(130, 350)
    posted = []

    // Act
    press(anchors[0], 130, 350)

    // Assert
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        rect: [120, 340, 80, 20],
        pressed: true,
      },
    ])
  })

  // Value: protects=a press inside a link (the manual writes each name as code in a link) is the link's, with the box of
  // the row that was pressed when the link is broken over two; fails_when=the pressed element alone is asked for an
  // href, or the box is the one around both rows (the preview then sits level with neither);
  // why_new=the same is held above for a pointer move only; seam=none; no_claim=none beyond protects
  test('a press on the code inside a link that is broken over two lines is the link, with the box of that line', () => {
    // Arrange
    const { anchors } = drawPage([
      {
        href: 'https://github.com/acme/shop/blob/main/src/long.ts#L3',
        boxes: [
          { left: 400, top: 100, width: 100, height: 20 },
          { left: 40, top: 120, width: 60, height: 20 },
        ],
      },
    ])
    const inner = document.createElement('code')
    anchors[0]?.append(inner)
    startCodeLinks(post)

    // Act
    press(inner, 50, 130)

    // Assert
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/long.ts#L3',
        rect: [40, 120, 60, 20],
        pressed: true,
      },
    ])
  })

  // Value: protects=a press on anything that is no code link tells the HUD nothing; fails_when=a pull request or plain
  // text is reported as the pressed link, or a press there makes the HUD forget the link it holds;
  // why_new=no spec pressed a button; seam=none; no_claim=what the browser opens for the pull request
  test('a press on a pull request or on plain text posts nothing, and the HUD keeps the link it was told of', () => {
    // Arrange: the HUD holds the first link
    const { anchors, text } = drawPage(TWO_CODE_LINKS_AND_A_PULL)
    startCodeLinks(post).at(130, 350)
    const held = [...posted]
    posted = []

    // Act
    press(anchors[2], 510, 350)
    press(text, 10, 10)

    // Assert
    expect(held).toHaveLength(1)
    expect(posted).toEqual([])
  })
})

describe('code links carry debugger values attached to their address', () => {
  // Value: protects=issue 16, criteria 6 and 15: resting on a link whose address (without fragment) matches an @ values block posts values and source; a link to another file posts neither key;
  //   fails_when=values or source are omitted on a matching link, leaked onto another file's link, or fail to match when #L… is present;
  //   no_claim=how the HUD validates or renders the posted values (Swift unit tests and dwCode.spec.ts)
  test('posts values and source for a matching address and omits them for another file', () => {
    // Arrange
    const checkout =
      'https://github.com/acme/shop/blob/0123456789abcdef0123456789abcdef01234567/src/cart/checkout.ts'
    const other =
      'https://github.com/acme/shop/blob/0123456789abcdef0123456789abcdef01234567/src/cart/other.ts'
    drawPage([
      {
        href: `${checkout}#L110-L115`,
        boxes: [{ left: 100, top: 200, width: 120, height: 20 }],
      },
      {
        href: `${other}#L1-L5`,
        boxes: [{ left: 300, top: 200, width: 120, height: 20 }],
      },
    ])
    const byAddress = new Map([
      [
        checkout,
        {
          values: [
            [112, 'cart.items.length = 3'],
            [113, 'limit = 50'],
          ] as [number, string][],
          source: 'test',
        },
      ],
    ])
    const codeLinks = startCodeLinks(post, byAddress)

    // Act
    codeLinks.at(120, 210)
    codeLinks.at(320, 210)

    // Assert
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: `${checkout}#L110-L115`,
        rect: [100, 200, 120, 20],
        values: [
          [112, 'cart.items.length = 3'],
          [113, 'limit = 50'],
        ],
        source: 'test',
      },
      {
        type: 'codeLink',
        href: `${other}#L1-L5`,
        rect: [300, 200, 120, 20],
      },
    ])
    expect('values' in (posted[1] as Record<string, unknown>)).toBe(false)
    expect('source' in (posted[1] as Record<string, unknown>)).toBe(false)
  })
})

describe('keyboard focus and recheck', () => {
  test('focusing a code link posts it without a pointer and blurring clears it', () => {
    // Arrange
    const { anchors } = drawPage(TWO_CODE_LINKS_AND_A_PULL)
    startCodeLinks(post)

    // Act
    anchors[0]?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    anchors[0]?.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))

    // Assert
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        rect: [120, 340, 80, 20],
      },
      { type: 'codeLink', href: null },
    ])
  })

  test('recheck reposts the link under the pointer after previews are switched back on', () => {
    // Arrange
    drawPage(TWO_CODE_LINKS_AND_A_PULL)
    const codeLinks = startCodeLinks(post)
    codeLinks.at(130, 350)
    posted = []

    // Act
    codeLinks.recheck()

    // Assert
    expect(posted).toEqual([
      {
        type: 'codeLink',
        href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
        rect: [120, 340, 80, 20],
      },
    ])
  })
})
