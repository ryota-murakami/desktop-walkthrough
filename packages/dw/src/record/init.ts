import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { dayOf, hourMinute } from '../os/clock.ts'
import { isFile, writes } from '../os/files.ts'

/**
 * Makes a folder a Record: its pages/, its journal, and a README that says what it holds and how to perform the
 * walkthrough again. What is there already stays. A journal or a README that cannot be written is said, and the pages go on.
 *
 * Called by dw go and dw start for the walkthrough they start, and by dw record for the name it gives.
 */
export function initRecord(dw: Dw, record: string): void {
  const name = path.basename(record)
  const now = dw.now()
  const began = `${dayOf(now)} ${hourMinute(now)}`
  mkdirSync(path.join(record, 'pages'), { recursive: true })
  const journal = path.join(record, 'journal.md')
  if (!isFile(journal)) {
    writes(journal, dw.err, () => writeFileSync(journal, `# 記録：${name}\n\n開始 ${began}\n`))
  }
  const readme = path.join(record, 'README.md')
  if (isFile(readme)) return
  const text = `# ${name}

desktop-walkthrough が記録したウォークスルーです（開始 ${began}）。

| ファイル | 内容 |
| --- | --- |
| \`handout.html\` | 共有用：全ページを Explainer と同じ見た目で 1 ファイルにまとめたもの（\`dw handout\` で作る） |
| \`handbook.md\` | Explainer に出した全ページの Markdown を、読む順に 1 本につないだもの（原文のまま） |
| \`pages/\` | Explainer のページ 1 枚ずつの Markdown |
| \`journal.md\` | 時系列の記録：章、操作の説明、実行したコマンドと結果、確認とその答え |

## もう一度見せるには

エージェントに「${record} のウォークスルーをもう一度見せて」と頼みます。
エージェントは journal.md の順に同じ操作を行い、pages/ のページを同じ順に表示します。

<!-- ここから下に、このウォークスルーに固有の前提・準備・片付けをエージェントが書き足す -->
`
  writes(readme, dw.err, () => writeFileSync(readme, text))
}
