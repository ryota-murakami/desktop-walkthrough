/** A window's title at one moment. */
export interface Titled {
  id: string
  app: string
  title: string
}

/** A title from before that says nothing about the page: empty, or a word for loading. */
const LOADING = /^(?:loading|untitled|読み込み中|無題)?[.…]*$/u
/** The address of a page, which its title takes the place of once the page has loaded. */
const ADDRESS =
  /^(?:[a-z]+:\/\/\S+|(?:localhost|[\p{L}\p{M}\p{N}_-]+(?:\.[\p{L}\p{M}\p{N}_-]+)+)(?::[0-9]+)?\/\S*|(?:localhost|[0-9]+(?:\.[0-9]+){3})(?::[0-9]+)?)$/iu

/**
 * One line for each window that shows something else than when the card came: the user looked at another tab or file in
 * it, and the agent's first action would go there (issue 244).
 *
 * What a title changes by itself does not count (`plain`), and a title from before that was an address or a word for
 * loading says nothing about the page. Called by `arrangeScreen` once the screen is as asked.
 */
export function changedTitles(before: readonly Titled[], now: readonly Titled[]): string[] {
  const lines: string[] = []
  for (const [at, was] of before.entries()) {
    const is = now[at]
    const old = plain(was)
    if (!is || LOADING.test(old) || ADDRESS.test(was.title) || old === plain(is)) continue
    const line = `note: ${was.id} shows something else than when the card came: 「${was.title}」 → 「${is.title}」. Bring it back before the first action`
    lines.push(line.replace(/[\n\r]+/g, ' '))
  }
  return lines
}

const upTo = (text: string, end: string): string => text.split(end, 1)[0]!

/**
 * A title without what it changes by itself: a count of unread messages, Terminal's program and size, a mark in front
 * (unsaved, a spinner), TextEdit's Edited, the app's name at the end.
 */
function plain({ app, title }: Titled): string {
  let text = upTo(upTo(upTo(title, ` - ${app}`), ` — ${app}`), ' — Edited')
  // Terminal names the running program after the folder: it ends and changes while the card is open
  if (app === 'Terminal') text = upTo(text, ' — ')
  return (
    text
      .replace(/(^|\s)\([0-9][0-9,.]*\+?\)(?=\s|$)/gu, '$1')
      .replace(/[0-9]+ ?[×✕] ?[0-9]+/gu, '')
      .replace(/[0-9]+\+? (?:new|unread) (?:item|message|notification)s?|(?:新着|未読) ?[0-9]+ ?件/giu, '')
      .replace(/^(?:[^\p{L}\p{N}]+\s+|[•●*✱]+)/u, '')
      // A dash or a bar that stands alone once the count beside it is gone
      .replace(/(?:^|\s)[-–—|·•●*!✱]+(?=\s|$)/gu, ' ')
      .replace(/\s+/gu, ' ')
      .replace(/[A-Z]/g, (letter) => letter.toLowerCase())
      .replace(/^ /, '')
      .replace(/ $/, '')
  )
}
