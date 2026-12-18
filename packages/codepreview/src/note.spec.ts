// The Stepper of explainer/note.html (issue 81): the page's own script, run in jsdom with the data dw note --step writes
// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest'

import {
  byId,
  mountNotePage,
  pressMarks,
  pressStep,
  stepperRows,
  unmountNotePage,
  type NoteData,
  type NoteStepRow,
} from './notePage'

afterEach(() => {
  unmountNotePage()
})

/** How many of the messages the page posted say that a Note is understood. */
const understoodIn = (posted: unknown[]): number =>
  posted.filter((message) => JSON.stringify(message).includes('"understood"')).length

/** An explained step with a place the agent named (`--place`). */
const explained = (n: number, name: string, place = ''): NoteStepRow => ({
  n,
  name,
  place,
  checked: true,
  state: 'explained',
  markdown: `${name} の説明`,
})

/** A step the agent planned and has not explained yet. */
const planned = (n: number, name: string): NoteStepRow => ({
  n,
  name,
  place: '',
  checked: true,
  state: 'planned',
})

/** The third Note of a Call Stack of five frames, as `dw note --step --planned` writes it. */
const threeOfFive = (): NoteData => ({
  id: 'note-3',
  markdown: 'Rule::exists の説明',
  steps: {
    current: 3,
    view: 3,
    selection: null,
    total: 5,
    rows: [
      explained(1, 'OrderController::store', 'OrderController.php:42-58'),
      explained(2, 'StoreOrderRequest::rules', 'StoreOrderRequest.php:21-34'),
      { ...explained(3, 'Rule::exists', 'StoreOrderRequest.php:27'), state: 'current' },
      planned(4, 'OrderService::create'),
      planned(5, 'OrderRepository::save'),
    ],
  },
})

/** A run of `count` explained steps with nothing planned, the last one current, the Note written for step `view`. */
const runOf = (count: number, current = count, view = current): NoteData => ({
  id: `note-${count}`,
  markdown: `Frame${view} の説明`,
  steps: {
    current,
    view,
    selection: null,
    total: null,
    rows: Array.from({ length: count }, (_, index) => {
      const n = index + 1
      const row = explained(n, `Frame${n}`, `Frame${n}.php:${n * 10}`)
      return n === current ? { ...row, state: 'current' as const } : row
    }),
  },
})

describe('the first size sent to the Note panel', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  // Value: protects=plain text and cached images cost no extra wait; no_claim=the size WebKit computes
  test('sends a size immediately when all images have already finished', () => {
    // Arrange
    const content = document.createElement('div')
    content.innerHTML = '<img>'
    vi.spyOn(document, 'images', 'get').mockReturnValue(content.getElementsByTagName('img'))

    // Act
    const { posted } = mountNotePage({ id: 'cached', markdown: 'Image' })

    // Assert
    expect(posted).toEqual([{ type: 'size', id: 'cached', height: 0 }])
  })

  // Value: protects=the first size includes every image that loads before the deadline, even after a broken image
  test('waits until every pending image loads or fails', () => {
    // Arrange
    vi.useFakeTimers()
    const content = document.createElement('div')
    content.innerHTML = '<img src="fail"><img src="slow">'
    const images = content.getElementsByTagName('img')
    vi.spyOn(document, 'images', 'get').mockReturnValue(images)

    // Act
    const { posted } = mountNotePage({ id: 'pictures', markdown: 'Two images' })
    images[0]?.dispatchEvent(new Event('error'))
    vi.advanceTimersByTime(120)
    expect(posted).toEqual([])
    images[1]?.dispatchEvent(new Event('load'))

    // Assert
    expect(posted).toEqual([{ type: 'size', id: 'pictures', height: 0 }])
    vi.advanceTimersByTime(300)
    expect(posted).toHaveLength(1)
  })

  // Value: protects=a stalled image cannot use up the wait for the HUD to show the Note
  test('sends the first size at 300 ms even if an image never finishes', () => {
    // Arrange
    vi.useFakeTimers()
    const content = document.createElement('div')
    content.innerHTML = '<img src="slow">'
    vi.spyOn(document, 'images', 'get').mockReturnValue(content.getElementsByTagName('img'))

    // Act
    const { posted } = mountNotePage({ id: 'slow', markdown: 'One image' })
    vi.advanceTimersByTime(299)
    expect(posted).toEqual([])
    vi.advanceTimersByTime(1)

    // Assert
    expect(posted).toEqual([{ type: 'size', id: 'slow', height: 0 }])
  })
})

describe('a Note that is no step of a run', () => {
  // Value: protects=a plain `dw note` looks as it did before issue 81: no Stepper, no line about an earlier
  // step, 理解した on show; fails_when=the Stepper's frame or its rule is drawn for a Note without steps;
  // no_claim=the panel's height (the web view reports it; W-cases of hud-tests/acting/Notes.swift)
  test('shows its text with no Stepper above it', () => {
    // Arrange
    const data: NoteData = { id: 'plain-1', markdown: '一つだけの説明' }

    // Act
    mountNotePage(data)

    // Assert
    expect(byId('stepper').hidden).toBe(true)
    expect(byId('viewing').hidden).toBe(true)
    expect(byId('understood').hidden).toBe(false)
    expect(byId('content').textContent).toBe('一つだけの説明')
  })
})

describe('the Stepper says where the explanation is in the run', () => {
  // Value: protects=issue 81: at the third Note of a Call Stack the reader sees the two steps explained before
  // it, the current one marked, and the two still to come, each with its place in the code;
  // fails_when=a step is missing or out of order, the current step is not marked (class and aria-current), or
  // a step to come is offered as a button; no_claim=the colours and sizes (the stylesheet; the screenshots of
  // the pull request), and that dw wrote these rows (scripts/dw-check)
  test('three explained of five planned: five rows in running order, the third marked current, the last two no buttons', () => {
    // Arrange
    const data = threeOfFive()

    // Act
    mountNotePage(data)

    // Assert
    expect(byId('stepper').hidden).toBe(false)
    expect(byId('stepper-count').textContent).toBe('ステップ 3/5')
    expect(stepperRows()).toEqual([
      {
        text: '1 OrderController::store OrderController.php:42-58',
        tag: 'button',
        classes: ['explained'],
        current: false,
      },
      {
        text: '2 StoreOrderRequest::rules StoreOrderRequest.php:21-34',
        tag: 'button',
        classes: ['explained'],
        current: false,
      },
      { text: '3 Rule::exists StoreOrderRequest.php:27', tag: 'div', classes: ['current'], current: true },
      { text: '4 OrderService::create', tag: 'div', classes: ['planned'], current: false },
      { text: '5 OrderRepository::save', tag: 'div', classes: ['planned'], current: false },
    ])
    expect(byId('content').textContent).toBe('Rule::exists の説明')
  })

  // Value: protects=a row that a press does something on says so by a mark (›), since the Note's page cannot light
  // a row under the pointer (its panel never takes the keyboard, so it hears of the pointer only at a press): the
  // explained steps have the mark, the current step and the steps to come have none; with an earlier step shown,
  // the current step's row has it (a press goes back) and the shown one has none;
  // fails_when=an explained step looks like the rows no press does anything on, or a row keeps the mark while a
  // press on it changes nothing; no_claim=the mark's look (the stylesheet)
  test('the rows a press does something on end with ›: the explained steps, and the current one while another shows', () => {
    // Arrange
    mountNotePage(threeOfFive())
    const atStepThree = pressMarks()

    // Act
    pressStep(1)

    // Assert
    expect(atStepThree).toEqual(['›', '›', '', '', ''])
    expect(pressMarks()).toEqual(['', '›', '›', '', ''])
  })

  // Value: protects=a run that was not planned shows no total it does not know; fails_when=the count reads
  // "3/null" or "3/3" for a run whose end nobody named; no_claim=none beyond protects
  test('a run with nothing planned counts the current step without a total', () => {
    // Arrange
    const data = runOf(3)

    // Act
    mountNotePage(data)

    // Assert
    expect(byId('stepper-count').textContent).toBe('ステップ 3')
  })

  // Value: protects=the first Note of a run is not topped by a list of one row: the count and the place are one
  // line; fails_when=a one-row list is drawn under the count, or the place is lost with the list;
  // no_claim=none beyond protects
  test('one step and nothing planned: the count with the place, and no list', () => {
    // Arrange
    const data = runOf(1)

    // Act
    mountNotePage(data)

    // Assert
    expect(byId('stepper-count').textContent).toBe('ステップ 1 ・ Frame1.php:10')
    expect(byId('stepper-rows').hidden).toBe(true)
    expect(stepperRows()).toEqual([])
  })

  // Value: protects=a place whose lines the IDE did not read back is not shown as sure; fails_when=the row of
  // such a step shows the place alone, as for lines that were read back; no_claim=how dw decides it
  // (code_mark's read-back, scripts/dw-check)
  test('a place the IDE did not read back says 未確認', () => {
    // Arrange
    const data = threeOfFive()
    const second = data.steps?.rows[1]
    if (second !== undefined) second.checked = false

    // Act
    mountNotePage(data)

    // Assert
    expect(stepperRows()[1]?.text).toBe('2 StoreOrderRequest::rules StoreOrderRequest.php:21-34 未確認')
  })

  // Value: protects=a step's name is the agent's words and may hold code with angle brackets (`Map<K, V>::get`):
  // it is drawn as text; fails_when=a name is set as HTML, so that an element named in it is made;
  // no_claim=the Note's own text (marked renders it as Markdown, as before)
  test('a name with markup in it is drawn as text, and makes no element', () => {
    // Arrange
    const data = threeOfFive()
    const first = data.steps?.rows[0]
    if (first !== undefined) first.name = '<img src=x onerror=alert(1)> Map<K, V>::get'

    // Act
    mountNotePage(data)

    // Assert
    expect(document.querySelector('#stepper img')).toBeNull()
    expect(stepperRows()[0]?.text).toBe(
      '1 <img src=x onerror=alert(1)> Map<K, V>::get OrderController.php:42-58',
    )
  })
})

describe('a press on an explained step shows that step again', () => {
  // Value: protects=issue 81: the reader goes back to an earlier step's text with one press, sees which step is
  // on screen, and the current step stays marked; fails_when=the text does not change, the line that names the
  // shown step and the way back is missing, or the highlight moves off the current step;
  // no_claim=that the editor's selection stays (dw moves nothing at a press: there is no code that could)
  test('the first step pressed: its text shows, a line names it and the way back, the third stays current', () => {
    // Arrange
    mountNotePage(threeOfFive())

    // Act
    pressStep(1)

    // Assert
    expect(byId('content').textContent).toBe('OrderController::store の説明')
    expect(byId('viewing').hidden).toBe(false)
    expect(byId('viewing-text').textContent).toBe('ステップ 1 を表示中')
    expect(byId('viewing-back').textContent).toBe('現在のステップ 3 に戻る')
    expect(stepperRows().slice(0, 3)).toEqual([
      {
        text: '1 OrderController::store OrderController.php:42-58',
        tag: 'div',
        classes: ['explained', 'shown'],
        current: false,
      },
      {
        text: '2 StoreOrderRequest::rules StoreOrderRequest.php:21-34',
        tag: 'button',
        classes: ['explained'],
        current: false,
      },
      { text: '3 Rule::exists StoreOrderRequest.php:27', tag: 'button', classes: ['current'], current: true },
    ])
    expect(byId('stepper-live').textContent).toBe('ステップ 1「OrderController::store」を表示中')
  })

  // Value: protects=理解した belongs to the current step: while an earlier step's text is on screen it is not
  // offered, a press that reaches it says nothing to the HUD, and the HUD's own restore (a settings change)
  // does not bring it back; fails_when=the reader marks the current Note understood while reading step 1;
  // no_claim=what the HUD does with an "understood" message (hud/Reading.swift)
  test('while the first step shows, 理解した is hidden, posts nothing when pressed, and stays hidden after restore', () => {
    // Arrange
    const page = mountNotePage(threeOfFive())
    pressStep(1)

    // Act
    byId('understood').querySelector('button')?.click()
    page.restore({ enabled: true })

    // Assert
    expect(byId('understood').hidden).toBe(true)
    expect(page.posted.filter((message) => JSON.stringify(message).includes('understood'))).toEqual([])
  })

  // Value: protects=one press comes back: the current step's text, no line about an earlier step, and 理解した
  // works again for the Note it belongs to; fails_when=the way back leaves the earlier text, the line, or a
  // 理解した that stays hidden or posts another id; no_claim=none beyond protects
  test('the way back shows the current step, and 理解した then posts the Note id', () => {
    // Arrange
    const page = mountNotePage(threeOfFive())
    pressStep(1)

    // Act
    byId('viewing-back').click()
    byId('understood').querySelector('button')?.click()

    // Assert
    expect(byId('content').textContent).toBe('Rule::exists の説明')
    expect(byId('viewing').hidden).toBe(true)
    expect(byId('understood').hidden).toBe(false)
    expect(page.posted).toContainEqual({ type: 'understood', id: 'note-3' })
    expect(byId('stepper-live').textContent).toBe('現在のステップ 3「Rule::exists」に戻りました')
  })

  // Value: protects=the settings can still hide 理解した for good: coming back from an earlier step does not
  // show a control the reader turned off; fails_when=the way back sets it visible whatever restore said;
  // no_claim=none beyond protects
  test('with 理解した turned off in the settings, the way back leaves it hidden', () => {
    // Arrange
    const page = mountNotePage(threeOfFive())
    page.restore({ enabled: false })
    pressStep(2)

    // Act
    byId('viewing-back').click()

    // Assert
    expect(byId('understood').hidden).toBe(true)
  })

  // Value: protects=while the editor shows the lines dw marked for another step, the line says whose selection
  // that is, so the reader does not take it for the shown step's; when the shown step is the one whose lines are
  // marked, it says nothing of the editor;
  // fails_when=the line names the shown step only while the editor shows another step's lines, or claims a
  // selection for a step whose lines are the ones on show; no_claim=that the editor does hold that selection
  test('the editor shows the lines of step 3: step 2 shown says so, and step 3 itself says nothing of the editor', () => {
    // Arrange
    const data = threeOfFive()
    if (data.steps !== undefined) data.steps.selection = 3
    mountNotePage(data)

    // Act
    pressStep(2)
    const earlier = byId('viewing-text').textContent
    byId('viewing-back').click()

    // Assert
    expect(earlier).toBe('ステップ 2 を表示中（エディタの選択はステップ 3 のまま）')
    expect(byId('viewing').hidden).toBe(true)
  })

  // Value: protects=a Note written for an earlier step (dw note --replace 2 while step 12 is current) opens on
  // that step's text, says so, and 理解した is for that text: it shows there, hides once the reader goes on to the
  // current step (whose text is not this Note's), and a press on it then says nothing to the HUD;
  // fails_when=it opens as if its text were the current step's, or 理解した pressed while step 12 shows marks the
  // corrected Note of step 2 as understood; no_claim=that dw sets view (scripts/dw-check)
  test('a Note written for the second of twelve steps: 理解した is offered for the second, not for the twelfth', () => {
    // Arrange
    const data = runOf(12, 12, 2)

    // Act
    const page = mountNotePage(data)
    const opened = [
      byId('content').textContent,
      byId('viewing-text').textContent,
      byId('viewing-back').textContent,
      byId('understood').hidden,
    ]
    byId('viewing-back').click()
    byId('understood').querySelector('button')?.click()
    const onTheTwelfth = [byId('content').textContent, byId('understood').hidden, understoodIn(page.posted)]
    pressStep(2)
    byId('understood').querySelector('button')?.click()

    // Assert
    expect(opened).toEqual(['Frame2 の説明', 'ステップ 2 を表示中', '現在のステップ 12 に戻る', false])
    expect(onTheTwelfth).toEqual(['Frame12 の説明', true, 0])
    expect(page.posted).toContainEqual({ type: 'understood', id: 'note-12' })
  })

  // Value: protects=after dw note --replace 2 --code the editor shows the lines of step 2: back on the current
  // step 12 the line still says whose lines the editor shows, and offers no way back (the reader is there);
  // fails_when=the line goes with the way back, so step 12's text shows beside lines that are step 2's with no
  // word about it; no_claim=that the editor does hold that selection
  test('the editor shows the lines of step 2: back on step 12 the line says so, without the way back', () => {
    // Arrange
    const data = runOf(12, 12, 2)
    if (data.steps !== undefined) data.steps.selection = 2
    mountNotePage(data)
    const opened = byId('viewing-text').textContent

    // Act
    byId('viewing-back').click()

    // Assert
    expect(opened).toBe('ステップ 2 を表示中')
    expect(byId('viewing').hidden).toBe(false)
    expect(byId('viewing-text').textContent).toBe('エディタの選択はステップ 2 のまま')
    expect(byId('viewing-back').hidden).toBe(true)
  })

  // Value: protects=after a press the list is drawn anew: the focus goes to the way back, and to the current
  // step's row once back, so VoiceOver is not left at the page's start;
  // fails_when=the focus is on the page's body after a press; no_claim=what VoiceOver reads (tried by ear)
  test('a press moves the focus to the way back, and the way back moves it to the current step', () => {
    // Arrange
    mountNotePage(threeOfFive())

    // Act
    pressStep(1)
    const afterPress = document.activeElement?.id
    byId('viewing-back').click()

    // Assert
    expect(afterPress).toBe('viewing-back')
    expect(document.activeElement?.getAttribute('data-step')).toBe('3')
  })
})

describe('a long run is folded, and never hides where the reader is', () => {
  // Value: protects=twelve steps do not push the text out of the Note: the first, the step before the current
  // one and the current one show, the nine between are one row that names them;
  // fails_when=all twelve rows are drawn, or the range's numbers are wrong; no_claim=the height in points
  test('twelve steps, the twelfth current: the first, one row for 2 to 10, the eleventh and the twelfth', () => {
    // Arrange
    const data = runOf(12)

    // Act
    mountNotePage(data)

    // Assert
    expect(stepperRows().map((row) => row.text)).toEqual([
      '1 Frame1 Frame1.php:10',
      '… 2〜10 を表示',
      '11 Frame11 Frame11.php:110',
      '12 Frame12 Frame12.php:120',
    ])
    expect(byId('stepper-fold').hidden).toBe(true)
  })

  // Value: protects=the folded rows are one press away, and たたむ folds them again;
  // fails_when=the range's row does nothing, the unfolded list offers no way to fold, or folding loses the
  // current step; no_claim=none beyond protects
  test('a press on the range shows all twelve rows, and たたむ folds them to four again', () => {
    // Arrange
    mountNotePage(runOf(12))

    // Act
    document.querySelector<HTMLElement>('#stepper-rows .gap')?.click()
    const unfolded = stepperRows().length
    const foldOffered = !byId('stepper-fold').hidden
    byId('stepper-fold').click()

    // Assert
    expect(unfolded).toBe(12)
    expect(foldOffered).toBe(true)
    expect(stepperRows()).toHaveLength(4)
    expect(stepperRows()[3]?.current).toBe(true)
  })

  // Value: protects=unfolding and folding keep the focus in the Stepper: the pressed row is gone with the redraw,
  // so the focus goes to たたむ after unfolding, and to the folded range's row after folding (VoiceOver is not
  // sent back to the page's start);
  // fails_when=the focus is on the page's body after either press; no_claim=what VoiceOver reads (by ear)
  test('unfolding moves the focus to たたむ, and folding moves it to the folded range', () => {
    // Arrange
    mountNotePage(runOf(12))

    // Act
    document.querySelector<HTMLElement>('#stepper-rows .gap')?.click()
    const afterUnfold = document.activeElement?.id
    byId('stepper-fold').click()

    // Assert
    expect(afterUnfold).toBe('stepper-fold')
    expect(document.activeElement?.classList.contains('gap')).toBe(true)
  })

  // Value: protects=the step whose text is on screen is never inside a folded range: the reader always sees
  // which row the text belongs to; fails_when=step 5's row is folded into "2〜10" while its text shows;
  // no_claim=none beyond protects
  test('the fifth of twelve shown: its row stays out of the folded ranges on both sides of it', () => {
    // Arrange
    const data = runOf(12, 12, 5)

    // Act
    mountNotePage(data)

    // Assert
    expect(stepperRows().map((row) => row.text)).toEqual([
      '1 Frame1 Frame1.php:10',
      '… 2〜4 を表示',
      '5 Frame5 Frame5.php:50',
      '… 6〜10 を表示',
      '11 Frame11 Frame11.php:110',
      '12 Frame12 Frame12.php:120',
    ])
    expect(stepperRows()[2]?.classes).toEqual(['explained', 'shown'])
  })

  // Value: protects=a range of one step is drawn as that step: a row that says "2〜2" would take the same line
  // and hide a name; fails_when=step 2 of eight is folded alone; no_claim=none beyond protects
  test('eight steps, the fourth current: the second is drawn itself, the sixth and seventh are one row', () => {
    // Arrange
    const data = runOf(8, 4)

    // Act
    mountNotePage(data)

    // Assert
    expect(stepperRows().map((row) => row.text)).toEqual([
      '1 Frame1 Frame1.php:10',
      '2 Frame2 Frame2.php:20',
      '3 Frame3 Frame3.php:30',
      '4 Frame4 Frame4.php:40',
      '5 Frame5 Frame5.php:50',
      '… 6〜7 を表示',
      '8 Frame8 Frame8.php:80',
    ])
  })

  // Value: protects=seven steps are the most that show without folding; fails_when=a run of seven is folded
  // (the issue's Call Stack of five to seven frames would lose rows); no_claim=none beyond protects
  test('seven steps show as seven rows', () => {
    // Arrange
    const data = runOf(7)

    // Act
    mountNotePage(data)

    // Assert
    expect(stepperRows()).toHaveLength(7)
  })
})
