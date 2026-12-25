import { existsSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { addToPage, exportRecord, goldenRecord, htmlOf, makeRendererScratch, SIGNATURE } from './testing.ts'

describe('debugger-style values (issue 16)', () => {
  // Value: protects=issue 16, criterion 9: a Handout shows the values of a code block and where they come from
  //   fails_when=the sanitizer drops the values or their source, the block stays as text, or its CSS is not in the file
  //   no_claim=what the colleague's browser copies (packages/handout/src/controller/controller.spec.ts)
  test('a Handout shows code-block values with source label and strips the raw values block', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'values-block')
    addToPage(
      record,
      1,
      `
\`\`\`ts
export function applyCoupon(cart: Cart, code: string): Cart {
  const coupon = coupons.find(c => c.code === code);
  if (!coupon || coupon.expiresAt < now()) return cart;
  return { ...cart, total: cart.total - coupon.amount };
}
\`\`\`
\`\`\`values
source: run
1: cart = {id: 1042, total: 5400, items: 3}   code = "SPRING10"
2: coupon = {code: "SPRING10", amount: 540, expiresAt: 2027-03-31}
4: → {id: 1042, total: 4860, items: 3}
\`\`\`
`,
    )
    // Act
    const { status } = await exportRecord(scratch, 'values-block')
    // Assert
    const html = htmlOf(path.join(record, 'handout.html'))
    expect(status).toBe(0)
    for (const part of [
      'class="val"',
      'class="val-sr"',
      'title="',
      '--val-fg:',
      '値：実行時の値',
      'has-values',
    ]) {
      expect(html).toContain(part)
    }
    expect(html).not.toContain('language-values')
  })

  // Value: protects=issue 16, criterion 10: a value the debugger read is looked at like any text
  //   fails_when=the lines of a values block are left out of the scan, or the line quotes the value
  //   no_claim=which shapes count (hooks/secrets.ts)
  test('a secret shape in a values line stops with HANDOUT_SECRET and never prints the value', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'values-secret')
    addToPage(
      record,
      1,
      `\n\`\`\`ts\nconst url = buildSignedUrl(req);\n\`\`\`\n\`\`\`values\nsource: run\n1: url = "https://docs.test/a?signature=${SIGNATURE}"\n\`\`\`\n`,
    )
    // Act
    const { status, stdout, output } = await exportRecord(scratch, 'values-secret')
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain('HANDOUT_SECRET')
    expect(output).not.toContain(SIGNATURE)
    expect(existsSync(path.join(record, 'handout.html'))).toBe(false)
  })

  // Value: protects=issue 16, criterion 20 and eng decision 4: values of a file that the page does not show
  //   fails_when=the block is gone in a Handout, or loses the link to the file or its line numbers
  //   no_claim=the Code preview in the HUD (hud-preview-check W44)
  test('an @ values block renders inline in a Handout with path link, source label, and L<row> rows', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'values-at')
    addToPage(
      record,
      1,
      `
\`\`\`values
@ https://github.com/acme/shop/blob/0123456789abcdef0123456789abcdef01234567/src/cart/checkout.ts
source: test
112: cart.items.length = 3
113: limit = 50
\`\`\`
`,
    )
    // Act
    const { status } = await exportRecord(scratch, 'values-at')
    // Assert
    const html = htmlOf(path.join(record, 'handout.html'))
    expect(status).toBe(0)
    for (const part of [
      'class="val-block"',
      'src/cart/checkout.ts</a>',
      '値：テストの値',
      'L112  cart.items.length = 3',
      'L113  limit = 50',
    ]) {
      expect(html).toContain(part)
    }
  })
})
