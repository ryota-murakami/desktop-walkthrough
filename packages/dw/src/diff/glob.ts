/**
 * Whether a path matches a glob of --exclude, as a shell matches one: `*` stands for any text, `/` too, `?` for one
 * character, `[a-z]` and `[!a-z]` for one of a set, and a backslash takes the next character as it is.
 *
 * Two stars and a slash at the start also stand for no folder at all. Called by dw diff open for each file of the pull
 * request.
 */
export function matchesGlob(file: string, glob: string): boolean {
  if (globPattern(glob).test(file)) return true
  return glob.startsWith('**/') && globPattern(glob.slice('**/'.length)).test(file)
}

const literal = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/-]/g, String.raw`\$&`)

function globPattern(glob: string): RegExp {
  const parts = /\\([^])|\*+|\?|\[([!^]?)(\]?[^\]]*)\]|([^])/g
  const pattern = glob.replace(parts, (part, escaped?: string, not?: string, set?: string) => {
    if (escaped !== undefined) return literal(escaped)
    if (part.startsWith('*')) return '[^]*'
    if (part === '?') return '[^]'
    if (set !== undefined) return `[${not ? '^' : ''}${set.replace(/[\\\][^]/g, String.raw`\$&`)}]`
    return literal(part)
  })
  try {
    return new RegExp(`^${pattern}$`)
  } catch {
    // A set that is none, such as [z-a], matches nothing
    return /(?!)/
  }
}
