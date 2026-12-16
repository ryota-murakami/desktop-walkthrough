import { expect, test } from 'claude-code/testing'
import { capturePrompt, currentRows, resetMirror } from './mirror'
import { isQuickContext, quickContext, quickQuestion } from './quick'
import { QUICK_PROMPT_CHARS, buildQuickPrompt, isPass } from './quickPrompt'

// Value: protects=issue 80: the small model gets what the user looks at, each part in a tag of its own, the message
//   last, and nothing else: no file, no path, no instruction beyond the system text;
//   fails_when=a part is missing, out of its tag, or the prompt carries anything but the material and the message;
//   no_claim=that the Bridge reads those parts from the state folder (hooks/register.test.ts)
test('the prompt of a Quick answer holds the page, the Note, the step, the narration, the exchanges and the message, in that order', () => {
  // Arrange
  const material = {
    page: { number: 3, markdown: '# 注文一覧\n\n`total` は合計金額です。' },
    note: '`OrderController@index` が一覧を返します。',
    step: '注文一覧を開く',
    narration: ['13:49:02 一覧を開きます', '13:49:09 合計の列を説明します'],
    exchanges: [{ prompt: '一覧はどこ?', reply: '左のメニューの「注文」です。' }],
    message: 'total は税込みですか',
  }

  // Act
  const prompt = buildQuickPrompt(material)

  // Assert
  expect(prompt.text).toBe(
    [
      '<material>',
      '<page number="3">',
      '# 注文一覧',
      '',
      '`total` は合計金額です。',
      '</page>',
      '<note>',
      '`OrderController@index` が一覧を返します。',
      '</note>',
      '<step>注文一覧を開く</step>',
      '<narration>',
      '13:49:02 一覧を開きます',
      '13:49:09 合計の列を説明します',
      '</narration>',
      '<conversation>',
      '<user>',
      '一覧はどこ?',
      '</user>',
      '<agent>',
      '左のメニューの「注文」です。',
      '</agent>',
      '</conversation>',
      '</material>',
      '<message>',
      'total は税込みですか',
      '</message>',
    ].join('\n'),
  )
  expect(prompt.madeFrom).toEqual({ page: 3, fromNote: true })
})

// Value: protects=issue 80: a prompt is at most 12,000 characters, and what goes first is the end of the page: its
//   opening, the Note, the message and the rest stay whole;
//   fails_when=the prompt passes the limit (the small model answers slower), the Note or the message is cut while the
//   page still has text, or the page is cut from its start;
//   no_claim=how many characters the model reads in a second (the eval measures the time)
test('a page too long for the prompt is cut from its end, and the Note and the message stay whole', () => {
  // Arrange
  const page = `${'はじめの段落。'.repeat(10)}\n${'あ'.repeat(20_000)}`
  const note = 'メモの本文'
  const message = 'この段落の意味は?'

  // Act
  const prompt = buildQuickPrompt({ page: { number: 7, markdown: page }, note, narration: [], exchanges: [], message })

  // Assert
  expect(prompt.text.length).toBe(QUICK_PROMPT_CHARS)
  expect(prompt.text).toContain(`<page number="7">\n${'はじめの段落。'.repeat(10)}\n`)
  expect(prompt.text).toContain('<note>\nメモの本文\n</note>')
  expect(prompt.text.endsWith('<message>\nこの段落の意味は?\n</message>')).toBe(true)
  expect(prompt.madeFrom).toEqual({ page: 7, fromNote: true })
})

// Value: protects=issue 80: once the page is cut to nothing, the Note is cut from its end, and the label then names the
//   Note alone (the answer was not made from the page);
//   fails_when=the page's empty tag stays, the Note is cut from its start, or the answer still claims the page;
//   no_claim=none beyond protects
test('a Note too long for the prompt after the page is gone is cut from its end, and the page is no source', () => {
  // Arrange
  const note = `メモの冒頭。${'い'.repeat(20_000)}`

  // Act
  const prompt = buildQuickPrompt({ page: { number: 2, markdown: 'ページ' }, note, narration: [], exchanges: [], message: '何?' })

  // Assert
  expect(prompt.text.length).toBeLessThanOrEqual(QUICK_PROMPT_CHARS)
  expect(prompt.text.includes('<page')).toBe(false)
  expect(prompt.text).toContain('<note>\nメモの冒頭。い')
  expect(prompt.madeFrom).toEqual({ page: undefined, fromNote: true })
})

// Value: protects=issue 80: the one word PASS means no answer and shows nothing, and a real answer that begins with the
//   word is an answer (the adversary's case: 「PASS と書いてある行は…」);
//   fails_when=a PASS with white space around it is shown, or an answer that starts with PASS is hidden;
//   no_claim=what the model replies to instructions (the eval of fixtures/quick-answer)
test('only the one word PASS hides a reply, white space around it aside', () => {
  // Arrange
  const replies = ['PASS', ' PASS\n', 'PASS と書いてある行は 3 行目です。', 'pass', 'PASS.']

  // Act
  const hidden = replies.map(reply => isPass(reply))

  // Assert
  expect(hidden).toEqual([true, true, false, false, false])
})

// Value: protects=issue 80: a line asks for a Quick answer only with a page number or a Note id the HUD writes, and a Note
//   id never names another path: it becomes part of explain/kept/<id>.html;
//   fails_when=a line with neither is asked, a page that is no whole positive number is taken, or a Note id with a slash
//   or dots reaches the read;
//   no_claim=what the HUD writes into the line (W140 in hud-acting-check)
test('a line is asked about only with a page number or a Note id the HUD writes, never a path', () => {
  // Arrange
  const lines = [
    { text: 'q', page: 3 },
    { text: 'q', note: '1797340000-4242-7' },
    { text: 'q' },
    { text: 'q', page: 0 },
    { text: 'q', page: 2.5 },
    { text: 'q', page: '3' },
    { text: 'q', note: '../../.ssh/id_ed25519' },
    { text: 'q', note: 'kept/x' },
  ]

  // Act
  const asked = lines.map(line => {
    const question = quickQuestion(line, 40, 'q')
    return question === undefined ? 'none' : `${question.id} ${question.page ?? '-'} ${question.note ?? '-'}`
  })

  // Assert
  expect(asked).toEqual(['40 3 -', '40 - 1797340000-4242-7', 'none', 'none', 'none', 'none', 'none', 'none'])
})

// Value: protects=issue 80: what the Session is told of a Quick answer stands inside the tag the Mirror draws no Row for,
//   with the binding text of the design review, and the answer after it; a Prompt that holds it gets no Row, while
//   the user's Prompts beside it do;
//   fails_when=the text loses its tag or its words, or the Mirror draws a Row of the plugin's context as if the user
//   had typed it;
//   no_claim=that the terminal draws such a row at all (the Bridge's hooks are ready for it either way)
test('the Session is told of a Quick answer inside a tag, and the Mirror draws no Row for that text', () => {
  // Arrange
  resetMirror()
  const told = quickContext('3 列目は合計金額です。')

  // Act
  capturePrompt('row-1', { text: 'この表の 3 列目は何ですか', origin: { kind: 'composer' }, isExpanded: false })
  capturePrompt('row-2', { text: told, origin: { kind: 'plugin', name: 'desktop-walkthrough' }, isExpanded: false } as never)

  // Assert
  expect(told).toBe(
    '<hud-quick-answer>\n[HUD] ミラーに仮の答えを表示しました（小さいモデルが画面の資料だけから作ったものです）。まだ答えていなければ「仮の答えは合っています。」か「仮の答えを直します：」で始め、足りない点と誤りだけを書いてください。もう答えていれば、誤りがあるときだけ伝えてください: 3 列目は合計金額です。\n</hud-quick-answer>',
  )
  expect(isQuickContext(told)).toBe(true)
  expect(currentRows().map(row => (row.kind === 'prompt' ? row.text : row.kind))).toEqual(['この表の 3 列目は何ですか'])
})
