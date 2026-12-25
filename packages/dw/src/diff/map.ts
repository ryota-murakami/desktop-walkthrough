import { objectOf } from '../os/json.ts'

/** A file that an action uses, as the agent wrote it. */
export interface ActionFile {
  path: string
  /** What it does in the action */
  role: string
  /** A text of the line to show first */
  at?: string
}

/** One action of a Diff Walkthrough: what the agent does in the app, and the files it uses. */
export interface DiffAction {
  title: string
  spec: string
  files: ActionFile[]
}

/** The actions, or what is wrong with them, one line for each mistake. */
export type ActionMap = { actions: DiffAction[] } | { problems: string[] }

const isText = (value: unknown): value is string => typeof value === 'string' && /\S/.test(value)
/** A path and a title stand in lists of lines. The other texts may hold a tab or a line break. */
const isLine = (value: unknown): value is string => isText(value) && !/\p{Cc}/u.test(value)

/** Reads the file of actions that the agent wrote. Every mistake is named with its place, so that one round corrects all. */
export function readActions(text: string): ActionMap {
  const values = jsonValues(text)
  if (!values) return { problems: ['not JSON'] }
  if (values.length !== 1) return { problems: [`one JSON object, not ${values.length}`] }
  const steps = objectOf(values[0])?.['steps']
  if (!Array.isArray(steps) || steps.length === 0)
    return { problems: ['steps: a list with at least one action'] }
  const problems: string[] = []
  const actions = steps.map((step, at) => readAction(step, `steps[${at}]`, problems))
  return problems.length > 0 ? { problems } : { actions }
}

function readAction(value: unknown, at: string, problems: string[]): DiffAction {
  const action: DiffAction = { title: '', spec: '', files: [] }
  const step = objectOf(value)
  if (!step) {
    problems.push(`${at}: an object`)
    return action
  }
  const { title, spec, files } = step
  if (isLine(title)) action.title = title
  else problems.push(`${at}.title: a text on one line`)
  if (isText(spec)) action.spec = spec
  else problems.push(`${at}.spec: a text`)
  if (!Array.isArray(files) || files.length === 0) {
    problems.push(`${at}.files: a list with at least one file`)
    return action
  }
  action.files = files.map((file, index) => readFile(file, `${at}.files[${index}]`, problems))
  const paths = files.map((file) => objectOf(file)?.['path']).filter((one) => typeof one === 'string')
  for (const twice of new Set(paths.filter((one, index) => paths.indexOf(one) !== index)))
    problems.push(`${at}.files: ${twice} is there twice`)
  return action
}

function readFile(value: unknown, at: string, problems: string[]): ActionFile {
  const file: ActionFile = { path: '', role: '' }
  const given = objectOf(value)
  if (!given) {
    problems.push(`${at}: an object`)
    return file
  }
  if (isLine(given['path'])) file.path = given['path']
  else problems.push(`${at}.path: a text on one line`)
  if (isText(given['role'])) file.role = given['role']
  else problems.push(`${at}.role: a text`)
  if (isText(given['at'])) file.at = given['at']
  else if ('at' in given) problems.push(`${at}.at: a text, or left out`)
  return file
}

/** The JSON values that stand one after another in a text; undefined when something in it is no JSON. */
function jsonValues(text: string): unknown[] | undefined {
  const values: unknown[] = []
  for (const part of topLevelParts(text)) {
    try {
      values.push(JSON.parse(part))
    } catch {
      return undefined
    }
  }
  return values
}

/** Cuts a text behind each object or list that closes at its outermost level. */
function topLevelParts(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (const { 0: token, index } of text.matchAll(/"(?:[^"\\]|\\[^])*"|[[\]{}]/g)) {
    if (token === '{' || token === '[') depth++
    else if (token === '}' || token === ']') depth--
    else continue
    if (depth !== 0 || token === '{' || token === '[') continue
    parts.push(text.slice(start, index + 1))
    start = index + 1
  }
  return [...parts, text.slice(start)].filter((part) => part.trim() !== '')
}
