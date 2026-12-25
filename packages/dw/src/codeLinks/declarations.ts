import { declarationPattern, declares, type Declares } from './declarationForms.ts'
import { percentEncoded } from './links.ts'
import type { PlainName } from './names.ts'
import { checkTime, git, SearchEnded, type Reading } from './reading.ts'

/** A line that declares a name. */
interface Place {
  path: string
  line: number
  indent: number
  /** The type a method names itself, as in Go and Kotlin; undefined for one that stands inside its type */
  receiver: string | undefined
}

/** What the lines of a repository at one commit declare. */
interface Declared {
  types: Map<string, Place[]>
  functions: Map<string, Place[]>
  members: Map<string, Place[]>
  /** For each file, the lines at which a type that the text names starts */
  starts: Map<string, { type: string; line: number; indent: number }[]>
}

/** Texts, and built or foreign code: a class that only a text shows is no declaration */
const NOT_SEARCHED = [
  ...['*.md', '*.mdx', '*.txt', '*.min.*'].map((form) => `:(exclude)${form}`),
  ...['dist', 'vendor', 'node_modules'].map((folder) => `:(exclude,glob)**/${folder}/**`),
]
const COPIES = /(?:^|\/)(?:dist|vendor|node_modules)\//

/** Where each function has a word of its own, "name(…) {" is a call with a block */
const HAS_FUNCTION_WORD = /\.(?:swift|kts?|rb|php|py|go|rs)$/

/** `func (q *OrderQueue) Push(`, `fun OrderView.title(`, `def OrderBox.empty` */
const RECEIVER =
  /^[ \t]*func[ \t]*\([ \t]*(?:\w+[ \t]+)?\*?(\w+)|^[ \t]*(?:@?\w+(?:\([^)\n]*\))?[ \t]+)*fun[ \t]+(?:<[^>\n]*>[ \t]*)?([A-Z]\w*)\.|^[ \t]*def[ \t]+([A-Z]\w*)\./

/** A declaration starts its line: the rest of a built file of one line does not matter */
const LINE_START = 400

/** The repository and the commit that names are looked for in. */
export interface Searched {
  clone: string
  /** `<owner>/<repo>` */
  repository: string
  commit: string
  /** The files of this repository that the text links */
  linked: ReadonlySet<string>
}

/** What a commit says of the names: the link to write or how often each is declared, and the names it does not declare. */
export interface Found {
  said: string[]
  left: PlainName[]
}

/**
 * Looks for the declarations of names in a repository at a commit, in its clone.
 *
 * A name is said as the link to write: to its one declaration, or to the one in a file the text links. A name with several
 * gets their number, as only the writer knows which is meant. A product, a flag or a function of a framework is declared
 * in no linked repository, so none is said and no list of them is needed.
 *
 * Called by `plainNamesReport` for each commit the text links. Throws `SearchEnded` when git fails or the time is over.
 */
export async function lookFor(reading: Reading, names: readonly PlainName[], at: Searched): Promise<Found> {
  const declared = await declarationsOf(reading, names, at)
  const paths = names.some(({ kind }) => kind === 'file') ? await pathsOf(reading, at) : []
  const found: Found = { said: [], left: [] }
  for (const name of names) {
    checkTime(reading)
    const places = name.kind === 'file' ? filesNamed(name.name, paths) : placesOf(name, declared)
    if (places.length === 0) {
      found.left.push(name)
      continue
    }
    const near = places.filter(({ path }) => at.linked.has(path))
    const [one] = near.length === 1 ? near : places
    if (near.length !== 1 && places.length > 1) {
      const several =
        name.kind === 'file' ? `${places.length} files have this name` : `declared in ${places.length} places`
      found.said.push(`\`${name.written}\`: ${several}`)
      continue
    }
    const lines = name.kind === 'file' ? name.lines : `#L${one!.line}`
    const url = `https://github.com/${at.repository}/blob/${at.commit}/${percentEncoded(one!.path)}${lines}`
    found.said.push(`[\`${name.written}\`](${url})`)
  }
  return found
}

/** Asks git for the lines that declare one of the names, and reads what each one declares. */
async function declarationsOf(
  reading: Reading,
  names: readonly PlainName[],
  { clone, commit }: Searched,
): Promise<Declared> {
  const declared: Declared = {
    types: new Map(),
    functions: new Map(),
    members: new Map(),
    starts: new Map(),
  }
  const inLines = names.filter(({ kind }) => kind !== 'file')
  const wanted = new Map<string, Declares>()
  for (const { name, types } of inLines) for (const one of [name, ...types]) wanted.set(one, declares(one))
  if (wanted.size === 0) return declared
  const given = await git(reading, clone, [
    'grep',
    ...'--no-color --no-column --full-name -I -n -z -P -e'.split(' '),
    declarationPattern(wanted.keys()),
    commit,
    '--',
    ...NOT_SEARCHED,
  ])
  // 1 is no match. From a search that ended with an error, a first line would pass for the only declaration
  if (given.status > 1) throw new SearchEnded('git failed')
  // The types the text names; "Order()" names one too
  const typed = new Set(
    inLines.flatMap(({ kind, name, types }) =>
      kind === 'type' || (kind === 'call' && startsLarge(name)) ? [...types, name] : types,
    ),
  )
  for (const row of given.stdout.split('\n')) {
    checkTime(reading)
    // <commit>:<path>, the line's number and the line, between NULs
    const [file = '', number, ...rest] = row.split('\0')
    if (number === undefined || rest.length === 0) continue
    const path = file.slice(file.indexOf(':') + 1)
    readLine(declared, path, Number(number), rest.join('\0').slice(0, LINE_START), wanted, typed)
  }
  return declared
}

/** Adds what one line declares. */
function readLine(
  { types, functions, members, starts }: Declared,
  path: string,
  line: number,
  text: string,
  wanted: ReadonlyMap<string, Declares>,
  typed: ReadonlySet<string>,
): void {
  const indent = /^[ \t]*/.exec(text)![0].length
  const [, go, kotlin, ruby] = RECEIVER.exec(text) ?? []
  const place: Place = { path, line, indent, receiver: go ?? kotlin ?? ruby }
  for (const [name, is] of wanted) {
    if (!text.includes(name)) continue
    const isType = is.type.test(text)
    if (isType) add(types, name, place)
    if (typed.has(name) && (isType || is.owner.test(text))) add(starts, path, { type: name, line, indent })
    const isFunction = is.function.test(text) || (!HAS_FUNCTION_WORD.test(path) && is.block.test(text))
    if (isFunction) add(functions, name, place)
    else if (is.member.test(text)) add(members, name, place)
  }
}

function add<Value>(to: Map<string, Value[]>, key: string, value: Value): void {
  const there = to.get(key)
  if (there) there.push(value)
  else to.set(key, [value])
}

const startsLarge = (name: string): boolean => /^[A-Z]/.test(name)

/** The declarations a name can mean. */
function placesOf({ kind, name, types: before }: PlainName, declared: Declared): Place[] {
  const { types, functions, members } = declared
  // A component can be a function
  if (kind === 'type') return once(types.get(name) ?? functions.get(name) ?? [])
  const places = [...(functions.get(name) ?? []), ...(kind === 'member' ? (members.get(name) ?? []) : [])]
  // Order() makes one: the type is what it names
  if (before.length === 0 && kind === 'call' && startsLarge(name)) places.push(...(types.get(name) ?? []))
  if (before.length === 0) return once(places)
  // A qualified name counts when each type before it is declared too, and it stands in the last one
  if (before.some((type) => !types.has(type))) return []
  return once(places.filter((place) => typeAround(place, declared) === before.at(-1)))
}

/**
 * The type that a declaration stands in: the one it names itself, else the nearest above that is indented less, as a type
 * that ended inside it is not. Only the types that the text names are seen.
 */
function typeAround({ path, line, indent, receiver }: Place, { starts }: Declared): string | undefined {
  if (receiver !== undefined) return receiver
  return starts.get(path)?.findLast((start) => start.line < line && start.indent < indent)?.type
}

function once(places: Place[]): Place[] {
  return [...new Map(places.map((place) => [`${place.path}\t${place.line}`, place])).values()]
}

/** Every file of the commit. */
async function pathsOf(reading: Reading, { clone, commit }: Searched): Promise<string[]> {
  const { status, stdout } = await git(reading, clone, ['ls-tree', '-r', '--name-only', '-z', commit])
  if (status !== 0) throw new SearchEnded('git failed')
  return stdout.split('\0')
}

/** The files a name can mean: the one with this path, else each one that ends with it. */
function filesNamed(name: string, paths: readonly string[]): Place[] {
  // Built and foreign copies are no file the text means, unless it writes their folder
  const isMeant = (path: string): boolean => COPIES.test(name) || !COPIES.test(path)
  const named = paths.filter((path) => (path === name || path.endsWith(`/${name}`)) && isMeant(path))
  const files = named.includes(name) ? [name] : named
  return files.map((path) => ({ path, line: 0, indent: 0, receiver: undefined }))
}
