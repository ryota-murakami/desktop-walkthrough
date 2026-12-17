import { expect, test } from 'vitest'

import {
  excerpt,
  forTwoReaders,
  handoutExcerpt,
  noteMarkdown,
  pageForms,
  pageMarkdown,
  stepsBlock,
  type PauseSnapshot,
} from './pausePage'

/** A file of `count` lines: `line 1` … `line <count>`. */
function fileOf(count: number): string {
  return `${Array.from({ length: count }, (_unused, index) => `line ${index + 1}`).join('\n')}\n`
}

const snapshot: PauseSnapshot = {
  n: 3,
  session: 'fe',
  file: '/web/src/CartForm.tsx',
  shownFile: 'src/CartForm.tsx',
  line: 10,
  label: 'onSubmit (CartForm.tsx:10)',
  valueLines: ['count = 3', 'coupon = "WELCOME10"'],
  handoutValueLines: ['count = 3', 'coupon = "WELCOME10"'],
}

/**
 * A page's text as one reader gets it: the other reader's blocks and the marker lines left out, as
 * `explain_filter` of scripts/dw leaves them out when it builds the page for the HUD or for a Handout.
 */
function textFor(audience: 'hud' | 'handout', page: string): string {
  const other = audience === 'hud' ? 'handout' : 'hud'
  return page
    .replace(new RegExp(`<!-- ${other}-only -->\\n[\\s\\S]*?<!-- /${other}-only -->\\n?`, 'g'), '')
    .replace(/<!-- \/?(?:hud|handout)-only -->\n?/g, '')
}

// Value: protects=the code of a Pause page is the paused line with up to six lines before and after, and the row the values hang on is the paused line's;
//   fails_when=the row is off by one at a file's first or last lines, or a line outside the file is shown;
//   no_claim=none beyond protects
test('the excerpt and the row of the paused line at the start, the middle and the end of a file', () => {
  // Arrange
  const source = fileOf(20)

  // Act
  const atStart = excerpt(source, 2)
  const inMiddle = excerpt(source, 10)
  const atEnd = excerpt(source, 20)
  const pastEnd = excerpt(source, 21)

  // Assert
  expect(atStart).toEqual({ code: fileOf(8).trimEnd(), row: 2 })
  expect(inMiddle?.code.split('\n')).toEqual([
    'line 4',
    'line 5',
    'line 6',
    'line 7',
    'line 8',
    'line 9',
    'line 10',
    'line 11',
    'line 12',
    'line 13',
    'line 14',
    'line 15',
    'line 16',
  ])
  expect(inMiddle?.row).toBe(7)
  expect(atEnd?.code.split('\n').at(-1)).toBe('line 20')
  expect(atEnd?.row).toBe(7)
  expect(pastEnd).toBeNull()
})

// Value: protects=a frame's label reaches the page as the debugger wrote it: PHP's `__invoke` and `{closure}` are code, not Markdown, and a frame without a label leaves no empty mark;
//   fails_when=the label is written as plain text (`__invoke` turns bold and loses its underscores), or an empty label leaves `（・be）`;
//   no_claim=that the HUD draws inline code this way (the page template has its own tests in packages/codepreview)
test('the position line keeps a frame label as code, and leaves an empty one out', () => {
  // Arrange
  const phpFrame = {
    ...snapshot,
    session: 'be',
    label: 'CartController.php:42, App\\Http\\CartController->__invoke()',
  }
  const noLabel = { ...snapshot, session: 'be', label: '' }
  const page = { meaning: '', title: 't', source: null, picture: null }

  // Act
  const withLabel = pageMarkdown({
    ...page,
    snapshot: { ...phpFrame, valueLines: [], handoutValueLines: [] },
  })
  const withoutLabel = pageMarkdown({
    ...page,
    snapshot: { ...noLabel, valueLines: [], handoutValueLines: [] },
  })

  // Assert
  expect(withLabel).toBe(
    '**止まった位置** `src/CartForm.tsx:10`（`CartController.php:42, App\\Http\\CartController->__invoke()`・be）\n',
  )
  expect(withoutLabel).toBe('**止まった位置** `src/CartForm.tsx:10`（be）\n')
})

// Value: protects=a Pause page is valid for dw explain: the meaning, the paused position, the code in its language, a values fence (source: run) whose rows are the paused line's, and the picture;
//   fails_when=the values sit on another row than the paused line, the fence lacks `source: run`, or the image path is not ../images/;
//   no_claim=that the HUD draws it (the page template has its own tests in packages/codepreview)
test('a page holds the meaning, the position, the code with its values on the paused row, and the picture', () => {
  // Arrange
  const page = {
    meaning: 'カートの中身をサーバーに送る。\n',
    title: '1/3 送信ボタン',
    snapshot,
    source: fileOf(20),
    picture: 'pause-20261209-231500-3.png',
  }

  // Act
  const markdown = pageMarkdown(page)

  // Assert
  expect(markdown).toBe(
    [
      'カートの中身をサーバーに送る。',
      '',
      '**止まった位置** `src/CartForm.tsx:10`（`onSubmit (CartForm.tsx:10)`・fe）',
      '',
      '```tsx',
      'line 4',
      'line 5',
      'line 6',
      'line 7',
      'line 8',
      'line 9',
      'line 10',
      'line 11',
      'line 12',
      'line 13',
      'line 14',
      'line 15',
      'line 16',
      '```',
      '',
      '```values',
      'source: run',
      '7: count = 3',
      '7: coupon = "WELCOME10"',
      '```',
      '',
      '<img src="../images/pause-20261209-231500-3.png" alt="1/3 送信ボタン のときのブラウザ" width="860">',
      '',
    ].join('\n'),
  )
})

// Value: protects=a Pause without values has no values fence, and one without a picture no image line;
//   fails_when=an empty values fence (dw explain reports it as a problem) or a broken image line is written;
//   no_claim=none beyond protects
test('a page without values and without a picture has no values fence and no image', () => {
  // Arrange
  const page = {
    meaning: '何も持たない行。',
    title: '2/3',
    snapshot: { ...snapshot, valueLines: [], handoutValueLines: [] },
    source: fileOf(20),
    picture: null,
  }

  // Act
  const markdown = pageMarkdown(page)

  // Assert
  expect(markdown).not.toContain('```values')
  expect(markdown).not.toContain('<img')
  expect(markdown.endsWith('line 16\n```\n')).toBe(true)
})

// Value: protects=when the local file cannot be read (a file of the server's, a built chunk) the page has no code and no fence, and the values follow the position as a list;
//   fails_when=the values are dropped, or a values fence is written with no code block above it (dw explain reports an orphan block);
//   no_claim=none beyond protects
test('a page for a file that cannot be read lists the values under the position', () => {
  // Arrange
  const page = { meaning: 'サーバー側の処理。', title: '3/3', snapshot, source: null, picture: null }

  // Act
  const markdown = pageMarkdown(page)

  // Assert
  expect(markdown).toBe(
    [
      'サーバー側の処理。',
      '',
      '**止まった位置** `src/CartForm.tsx:10`（`onSubmit (CartForm.tsx:10)`・fe）',
      '',
      '- `count = 3`',
      '- `coupon = "WELCOME10"`',
      '',
    ].join('\n'),
  )
})

// Value: protects=text from the program cannot break the page: code that holds a fence gets a longer one, a frame label like <anonymous> and a title with quotes are escaped;
//   fails_when=a ``` line in the source ends the code block early, or `<anonymous>` is read as a tag and vanishes;
//   no_claim=the Explainer's own sanitizing of the page
test('code with a fence in it, a label with angle brackets and a title with quotes stay text', () => {
  // Arrange
  const page = {
    meaning: 'Markdown を組み立てる。',
    title: '"引用" <b>',
    snapshot: {
      ...snapshot,
      file: '/web/docs.md',
      shownFile: 'docs.md',
      line: 2,
      label: '<anonymous>',
      valueLines: [],
      handoutValueLines: [],
    },
    source: 'intro\n```js\nconst x = 1\n```\n',
    picture: 'p.png',
  }

  // Act
  const markdown = pageMarkdown(page)

  // Assert
  // Inside inline code the angle brackets are text as they are
  expect(markdown).toContain('（`<anonymous>`・fe）')
  expect(markdown).toContain('````\nintro\n```js\nconst x = 1\n```\n````')
  expect(markdown).toContain('alt="&quot;引用&quot; &lt;b&gt; のときのブラウザ"')
})

// Value: protects=the Note of a Pause is the meaning, then 値 and the values as inline code; a value that holds a backtick stays inside its code span;
//   fails_when=the values are missing from the Note, or a backtick in a value ends the code span early;
//   no_claim=where the HUD places the Note: live check L3
test('a note holds the meaning and the values as inline code', () => {
  // Arrange
  const withValues = { meaning: 'カートを送る。\n', valueLines: ['count = 3', 'tpl = `a`'] }
  const withoutValues = { meaning: 'カートを送る。\n', valueLines: [] }

  // Act
  const note = noteMarkdown(withValues)
  const bare = noteMarkdown(withoutValues)

  // Assert
  expect(note).toBe('カートを送る。\n\n**値**\n\n- `count = 3`\n- `` tpl = `a` ``\n')
  expect(bare).toBe('カートを送る。\n')
})

// Value: protects=a credential written in the source beside the paused line is masked in the code a Handout gets, like one among the values, and the HUD's code is the file as it is;
//   fails_when=the Handout's excerpt is copied as it is (a token in the file reaches a Handout), or the HUD's excerpt is masked;
//   no_claim=which shapes count as a secret (hooks/secrets.ts decides; a GitHub token shape is used here)
test('a secret-shaped text in the code around the paused line is masked for a Handout and shown to the HUD', () => {
  // Arrange: built here so that no token-shaped text stands in this file
  const tokenShaped = `ghp_${'a1B2c3D4e5F6'.repeat(3)}`
  const source = ['const a = 1', `const key = '${tokenShaped}'`, 'send(a, key)'].join('\n')

  // Act
  const page = pageMarkdown({
    meaning: '送る。',
    title: '送信',
    snapshot: {
      n: 1,
      session: 'fe',
      file: '/web/a.ts',
      shownFile: 'a.ts',
      line: 3,
      label: 'send()',
      valueLines: [],
      handoutValueLines: [],
    },
    source,
    picture: null,
  })

  // Assert
  expect(textFor('handout', page)).not.toContain(tokenShaped)
  expect(textFor('handout', page)).toContain("const key = 'ghp_•••'")
  expect(textFor('hud', page)).toContain(`const key = '${tokenShaped}'`)
  expect(page).toContain('const a = 1')
  expect(page).toContain('send(a, key)')
})

// Value: protects=a private key written in the source is masked line by line from where it begins in the file: an excerpt that starts inside the key shows none of it; and a frame label with a line break stays one line of code;
//   fails_when=the key's first line lies above the excerpt and its body is copied into the page; or a label with a blank line ends the code span and the rest is read as Markdown;
//   no_claim=a key that is not between BEGIN and END lines
test('a private key that begins above the excerpt is masked for a Handout, and a label keeps to one line', () => {
  // Arrange: the key's BEGIN line is 8 lines above the paused line (the excerpt reaches 6 lines up)
  const body = ['bGluZTE=', 'bGluZTI=', 'bGluZTM=']
  const source = [
    'const pem = `',
    `-----BEGIN ${'PRIVATE'} KEY-----`,
    ...body,
    `-----END ${'PRIVATE'} KEY-----`,
    '`',
    'const a = 1',
    'const b = 2',
    'send(a, b)',
  ].join('\n')

  // Act
  const page = pageMarkdown({
    meaning: '送る。',
    title: '送信',
    snapshot: {
      n: 1,
      session: 'fe',
      file: '/web/a.ts',
      shownFile: 'a.ts',
      line: 10,
      label: 'send\n\n<b>x</b>',
      valueLines: [],
      handoutValueLines: [],
    },
    source,
    picture: null,
  })

  // Assert
  for (const line of body) expect(textFor('handout', page)).not.toContain(line)
  // The excerpt reaches six lines up: the key's last two lines are in it, and the HUD shows the file as it is
  expect(textFor('hud', page)).toContain('bGluZTI=\nbGluZTM=')
  expect(page).toContain('send(a, b)')
  expect(page).toContain('`send <b>x</b>`')
})

// Value: protects=a secret whose key stands on the line above its value is masked in the page's code, as it would be on one line (the Handout's form);
//   fails_when=the code is masked one line at a time: `"token":` on one line and the credential on the next reach a Handout;
//   no_claim=a value more than one line below its key
test('a credential on the line below its key is masked for a Handout', () => {
  // Arrange: built here so that no credential-shaped text stands in this file
  const credential = `${'a1B2c3D4'.repeat(2)}`
  const source = [
    'const config = {',
    '  "token":',
    `    "${credential}",`,
    '  "retries": 3,',
    '}',
    'send(config)',
  ].join('\n')

  // Act
  const page = pageMarkdown({
    meaning: '送る。',
    title: '送信',
    snapshot: {
      n: 1,
      session: 'fe',
      file: '/web/a.ts',
      shownFile: 'a.ts',
      line: 6,
      label: 'send()',
      valueLines: [],
      handoutValueLines: [],
    },
    source,
    picture: null,
  })

  // Assert
  expect(textFor('handout', page)).not.toContain(credential)
  expect(textFor('hud', page)).toContain(credential)
  expect(page).toContain('"retries": 3,')
})

// Value: protects=a credential on the line below its key is masked also when that line holds a second credential the masker finds by itself;
//   fails_when=the two lines are read together only when the value's line was left as it was: the second credential is masked and the first one reaches a Handout;
//   no_claim=a value more than one line below its key
test('a credential below its key is masked for a Handout beside a second credential on its line', () => {
  // Arrange: built here so that no credential-shaped text stands in this file
  const first = 'a1B2c3D4'.repeat(2)
  const second = 'x9Y8z7W6'.repeat(2)
  const source = [
    'const config = {',
    '  "token":',
    `    "${first}", "apiKey": "${second}",`,
    '}',
    'send(config)',
  ].join('\n')

  // Act
  const page = pageMarkdown({
    meaning: '送る。',
    title: '送信',
    snapshot: { ...snapshot, line: 5, valueLines: [], handoutValueLines: [] },
    source,
    picture: null,
  })

  // Assert
  expect(textFor('handout', page)).not.toContain(first)
  expect(textFor('handout', page)).not.toContain(second)
  expect(textFor('handout', page)).toContain('    "•••", "apiKey": "•••",')
  expect(page).toContain('send(config)')
})

// Value: protects=a secret-shaped text quoted in the Pause's explanation is masked in what a Handout gets, like the values, and the HUD's page and the Note show it as written;
//   fails_when=the `--meaning` text is copied as it is into the Handout's form (a token quoted from the paused program reaches a Handout), or the Note is masked;
//   no_claim=a secret with no shape the masker knows
test('a credential quoted in the meaning is masked for a Handout, and the HUD and the Note show it', () => {
  // Arrange: built here so that no credential-shaped text stands in this file
  const credential = `ghp_${'a1B2c3D4'.repeat(3)}`
  const meaning = `ここで \`${credential}\` を送る。`

  // Act
  const page = pageMarkdown({
    meaning,
    title: '送信',
    snapshot: { ...snapshot, valueLines: [], handoutValueLines: [] },
    source: null,
    picture: null,
  })
  const note = noteMarkdown({ meaning, valueLines: [] })

  // Assert
  expect(textFor('handout', page)).not.toContain(credential)
  expect(textFor('handout', page)).toContain('ここで `ghp_•••` を送る。')
  expect(textFor('hud', page)).toContain(`ここで \`${credential}\` を送る。`)
  expect(note).toBe(`ここで \`${credential}\` を送る。\n`)
})

// Value: protects=a Pause page is built for code that holds one very long line of backtick runs (generated code);
//   fails_when=the runs are spread into the arguments of one call: beyond what a call takes, building the page throws RangeError and neither the page nor the Note is written;
//   no_claim=how the Explainer draws such a line
test('code with hundreds of thousands of backtick runs still gets its page', () => {
  // Arrange
  const source = `${'` '.repeat(600_000)}\nsend()\n`

  // Act
  const page = pageMarkdown({
    meaning: '送る。',
    title: '送信',
    snapshot: { ...snapshot, line: 2, valueLines: [], handoutValueLines: [] },
    source,
    picture: null,
  })

  // Assert
  expect(page).toContain('\n```tsx\n` ` ')
  expect(page).toContain('\nsend()\n```\n')
})

// Value: protects=issue 81: the page of the second Pause of a chapter starts with where it is: the count, the first Pause's step, its own step marked, the planned steps still to come;
//   fails_when=the list is missing, the current step is not marked, a planned step that was explained is listed twice, or the total is shown for a run that has no plan;
//   no_claim=that scripts/dw hands the run over (scripts/dw-check), and how the Explainer draws the list
test('the page of a Pause that is step 2 of 3 starts with the count and the three steps, the second marked', () => {
  // Arrange
  const steps = {
    current: 2,
    steps: [
      { n: 1, name: '1/3 送信', place: 'CartForm.tsx:10' },
      { n: 2, name: '2/3 検証', place: 'StoreOrderRequest.php:27' },
    ],
    planned: ['送信', '検証', '保存'],
  }

  // Act
  const page = pageMarkdown({
    meaning: '検証する。',
    title: '2/3 検証',
    snapshot,
    source: null,
    picture: null,
    steps,
  })

  // Assert
  expect(
    page.startsWith(
      '**ステップ 2/3**\n\n<ol>\n<li>1/3 送信 <code>CartForm.tsx:10</code></li>\n<li><strong>2/3 検証</strong> <code>StoreOrderRequest.php:27</code>（現在）</li>\n<li>保存（これから）</li>\n</ol>\n\n検証する。',
    ),
  ).toBe(true)
})

// Value: protects=a run nobody planned shows no total, and a Pause shown with --no-step has a page as before issue 81;
//   fails_when=the count reads "1/0", or a page without steps starts with an empty list;
//   no_claim=none beyond protects
test('a run without a plan counts without a total, and a page without steps starts with the meaning', () => {
  // Arrange
  const unplanned = { current: 1, steps: [{ n: 1, name: '送信', place: null }], planned: [] }

  // Act
  const block = stepsBlock(unplanned)
  const pageWithoutSteps = pageMarkdown({
    meaning: '送る。',
    title: '送信',
    snapshot,
    source: null,
    picture: null,
  })

  // Assert
  expect(block).toBe('**ステップ 1**\n\n<ol>\n<li><strong>送信</strong>（現在）</li>\n</ol>')
  expect(pageWithoutSteps.startsWith('送る。\n\n**止まった位置**')).toBe(true)
})

// Value: protects=a step's name is the agent's words: markup in it is shown as text on the page, and a secret-shaped value in it is masked for a Handout like the page's other text;
//   fails_when=a name is put into the list as HTML, or a key in a name reaches the Handout's form of the list;
//   no_claim=the sanitizer of the Explainer page, and the Note's Stepper (packages/codepreview/src/note.spec.ts)
test('a step name with markup is escaped, and a secret-shaped value in it is masked for a Handout', () => {
  // Arrange: the value is put together here, so that no scanner takes this file for a leak
  const shaped = ['sk', 'ant', 'api03', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('-')
  const run = {
    current: 1,
    steps: [{ n: 1, name: `<b>fetch</b> with ${shaped}`, place: null }],
    planned: [],
  }

  // Act
  const block = stepsBlock(run)
  const forHandout = stepsBlock(run, 'handout')

  // Assert
  expect(block).toContain(`&lt;b&gt;fetch&lt;/b&gt; with ${shaped}`)
  expect(forHandout).toBe(
    '**ステップ 1**\n\n<ol>\n<li><strong>&lt;b&gt;fetch&lt;/b&gt; with sk-ant-•••</strong>（現在）</li>\n</ol>',
  )
})

// Value: protects=a step's name of several lines is one line in the list: a blank line inside the list would end its HTML block, and the Markdown after it would be drawn (a bold "beta" in place of the name as stored);
//   fails_when=the name's line ends reach the page; no_claim=the Explainer's Markdown renderer itself
test('a step name with a blank line in it is one line of the list', () => {
  // Arrange
  const run = {
    current: 1,
    steps: [{ n: 1, name: 'alpha\n\n**beta**', place: 'A.php:1\r\nB' }],
    planned: ['alpha', 'next\nstep'],
  }

  // Act
  const block = stepsBlock(run)

  // Assert
  expect(block).toBe(
    '**ステップ 1/2**\n\n<ol>\n<li><strong>alpha **beta**</strong> <code>A.php:1 B</code>（現在）</li>\n<li>next step（これから）</li>\n</ol>',
  )
})

// Value: protects=issue 113: a page is one file for two readers. A page that reads the same for both is written once, so
//   a page with nothing to mask is what it was before; a page that a mask changes is written as the HUD's form in a
//   hud-only block and the Handout's form in a handout-only block, each marker on a line of its own;
//   fails_when=the markers are written around a page whose forms are equal (every page would double), a form shares
//   a line with a marker (dw would read the marker as text and show both), or the Handout's form comes first;
//   no_claim=that dw's filter gives each reader exactly their form for every text (scripts/dw checks each page it
//   shows, `debug_page_for_readers`; scripts/dw-check holds that check)
test('a page is written once when both readers get the same, and as a marked pair when a mask changes it', () => {
  // Arrange / Act
  const once = forTwoReaders(['count = 3\n', 'count = 3\n'])
  const pair = forTwoReaders(['key = abc\n', 'key = •••\n'])

  // Assert
  expect(once).toBe('count = 3\n')
  expect(pair).toBe(
    '<!-- hud-only -->\n\nkey = abc\n\n<!-- /hud-only -->\n\n<!-- handout-only -->\n\nkey = •••\n\n<!-- /handout-only -->\n',
  )
})

// Value: protects=issue 113, criterion 3: at a Pause the user sees a value as it is, and a Handout gets it masked. The
//   whole page is written once for each reader, and the first marker stands above every free text: a code fence the
//   meaning leaves open then swallows the closing marker, and dw refuses the page, where a marker further down would
//   itself be taken for code and both forms would reach a Handout (the outside review of the pull request);
//   fails_when=the page holds one form only (the HUD shows `•••`, or a Handout shows the value), the page begins with
//   free text and a marker follows it, or a values fence is parted from its code;
//   no_claim=the mask's own rules (values.spec.ts) and what a Handout does with the page (scripts/handout-check)
test('a value that a mask changes is on the page as it is for the HUD and masked for a Handout', () => {
  // Arrange: a session id as the debugger read it, and what a Handout shows for it
  const forms = pageForms({
    meaning: 'カートを送る。',
    title: '送信',
    snapshot: {
      ...snapshot,
      line: 2,
      valueLines: ['count = 3', 'session = "alice-42"'],
      handoutValueLines: ['count = 3', 'session = •••'],
    },
    source: 'const a = 1\nsend(a)\n',
    picture: null,
  })
  const page = forms.page

  // Assert: the two forms are what scripts/dw compares its filter's output with
  expect(forms.hud).toBe(
    [
      'カートを送る。',
      '**止まった位置** `src/CartForm.tsx:2`（`onSubmit (CartForm.tsx:10)`・fe）',
      '```tsx\nconst a = 1\nsend(a)\n```\n\n```values\nsource: run\n2: count = 3\n2: session = "alice-42"\n```',
    ].join('\n\n') + '\n',
  )
  expect(forms.handout).toBe(
    [
      'カートを送る。',
      '**止まった位置** `src/CartForm.tsx:2`（`onSubmit (CartForm.tsx:10)`・fe）',
      '```tsx\nconst a = 1\nsend(a)\n```\n\n```values\nsource: run\n2: count = 3\n2: session = •••\n```',
    ].join('\n\n') + '\n',
  )
  expect(page).toBe(
    [
      '<!-- hud-only -->',
      'カートを送る。',
      '**止まった位置** `src/CartForm.tsx:2`（`onSubmit (CartForm.tsx:10)`・fe）',
      '```tsx\nconst a = 1\nsend(a)\n```\n\n```values\nsource: run\n2: count = 3\n2: session = "alice-42"\n```',
      '<!-- /hud-only -->',
      '<!-- handout-only -->',
      'カートを送る。',
      '**止まった位置** `src/CartForm.tsx:2`（`onSubmit (CartForm.tsx:10)`・fe）',
      '```tsx\nconst a = 1\nsend(a)\n```\n\n```values\nsource: run\n2: count = 3\n2: session = •••\n```',
      '<!-- /handout-only -->',
    ].join('\n\n') + '\n',
  )
})

// Value: protects=a meaning saved with CR LF line ends gives forms with LF line ends: dw's filter drops the carriage
//   returns, and a form that kept them would differ from what the filter gives its reader by those bytes alone, so the
//   page would be shown masked for no reason (the outside review of the pull request);
//   fails_when=a carriage return of the meaning reaches a form;
//   no_claim=a carriage return inside a value or the paused file's lines (the excerpt splits on CR LF already)
test('a meaning with CR LF line ends gives forms with LF line ends', () => {
  // Arrange / Act
  const forms = pageForms({
    meaning: '一行目\r\n二行目\r\n',
    title: '送信',
    snapshot: { ...snapshot, valueLines: ['session = "alice-42"'], handoutValueLines: ['session = •••'] },
    source: null,
    picture: null,
  })

  // Assert
  expect([forms.hud.includes('\r'), forms.handout.includes('\r'), forms.page.includes('\r')]).toEqual([
    false,
    false,
    false,
  ])
  expect(forms.hud.startsWith('一行目\n二行目\n\n**止まった位置**')).toBe(true)
})

// Value: protects=a title of several lines is one line in the picture's words: a line of its own in the page could read
//   as a code fence or a marker and change what the page's markers mean (the outside review of the pull request);
//   fails_when=the title's line breaks reach the page;
//   no_claim=other text of several lines (the label is inline code, the step names are one line each)
test("a title of several lines is one line in the picture's words", () => {
  // Arrange / Act
  const page = pageMarkdown({
    meaning: 'カートを送る。',
    title: '送信\n~~~\n確認',
    snapshot: { ...snapshot, valueLines: [], handoutValueLines: [] },
    source: null,
    picture: 'pause-1.png',
  })

  // Assert
  expect(page.split('\n').at(-2)).toBe(
    '<img src="../images/pause-1.png" alt="送信 ~~~ 確認 のときのブラウザ" width="860">',
  )
})

// Value: protects=a plan's step names are masked for a Handout as one text, as dw masked the plan's file before issue
//   113: a key on one line of the plan and its value on the next are read together, so the value does not reach a
//   Handout under a name of its own; the HUD's steps show the names as they are;
//   fails_when=each planned name is masked by itself (the value's line alone has no shape a rule knows);
//   no_claim=names of steps already explained (each is masked by itself, as before)
test("a plan's names are masked together for a Handout, and shown as they are to the HUD", () => {
  // Arrange: built here so that no credential-shaped text stands in this file
  const value = `"${'a1b2c3d4'.repeat(2)}"`
  const run = {
    current: 1,
    steps: [{ n: 1, name: 'Initialize', place: null }],
    planned: ['Initialize', '"token":', value, 'Finish'],
  }

  // Act
  const forHud = stepsBlock(run)
  const forHandout = stepsBlock(run, 'handout')

  // Assert
  expect(forHud).toBe(
    `**ステップ 1/4**\n\n<ol>\n<li><strong>Initialize</strong>（現在）</li>\n<li>&quot;token&quot;:（これから）</li>\n<li>${value.replace(/"/g, '&quot;')}（これから）</li>\n<li>Finish（これから）</li>\n</ol>`,
  )
  expect(forHandout).toBe(
    '**ステップ 1/4**\n\n<ol>\n<li><strong>Initialize</strong>（現在）</li>\n<li>&quot;token&quot;:（これから）</li>\n<li>&quot;•••&quot;（これから）</li>\n<li>Finish（これから）</li>\n</ol>',
  )
})

// Value: protects=the excerpt the HUD shows is the file's own lines, and the one a Handout gets has the same rows;
//   fails_when=the HUD's excerpt is masked, or the two excerpts differ in their rows (a values fence would hang on
//   another line for one reader);
//   no_claim=which shapes count as a secret (hooks/secrets.ts)
test('the excerpt for the HUD is the file as it is, and the one for a Handout has the same rows', () => {
  // Arrange: built here so that no token-shaped text stands in this file
  const tokenShaped = `ghp_${'a1B2c3D4e5F6'.repeat(3)}`
  const source = ['const a = 1', `const key = '${tokenShaped}'`, 'send(a, key)'].join('\n')

  // Act
  const forHud = excerpt(source, 3)
  const forHandout = handoutExcerpt(source, 3)

  // Assert
  expect(forHud).toEqual({ code: `const a = 1\nconst key = '${tokenShaped}'\nsend(a, key)`, row: 3 })
  expect(forHandout).toEqual({ code: "const a = 1\nconst key = 'ghp_•••'\nsend(a, key)", row: 3 })
})
