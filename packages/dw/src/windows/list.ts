import type { Dw, Frame } from '../dw.ts'
import { answerOf, desktop } from './desktop.ts'

/** A window as agent-desktop lists it. */
export interface DesktopWindow {
  /** `w-<number>` */
  id: string
  app: string
  /** Undefined for a window whose process agent-desktop does not name */
  pid: number | undefined
  title: string
  /** Undefined when agent-desktop does not say */
  focused: boolean | undefined
  /** False on another desktop and in the Dock; undefined when agent-desktop does not say */
  visible: boolean | undefined
  /** Undefined when one of its four numbers is missing */
  frame: Frame | undefined
}

/** A window this low is a panel or a strip, and none that `dw` can show. */
const LOWEST = 100

/**
 * The windows of the Mac; undefined when agent-desktop gave no whole list. A call that fails can still have written a part.
 *
 * @param options.short - Take low windows too, as an exact look at one window needs.
 * @param options.evenFailed - Take what a call that failed did write: enough to learn the app of a window.
 * @param options.of - The window the caller asks about: while `dw act` places windows, that one's app alone is asked.
 */
export async function listWindows(
  dw: Dw,
  options: { short?: boolean; of?: string; evenFailed?: boolean } = {},
): Promise<DesktopWindow[] | undefined> {
  const app = options.of === undefined ? undefined : dw.call.appOfWindow.get(options.of)
  const { status, stdout } = await desktop(dw, ['list-windows', ...(app ? ['--app', app] : [])], {
    stderr: 'ignore',
  })
  const answer = status === 0 || options.evenFailed ? answerOf(stdout) : undefined
  if (!answer || (answer['ok'] === false && !options.evenFailed) || !Array.isArray(answer['data']))
    return undefined
  return answer['data']
    .filter((one) => typeof one === 'object' && one !== null)
    .filter((one) => options.short || heightOf(one) > LOWEST)
    .map(windowOf)
}

/** The height alone: a window whose origin is missing is still one that can have the focus. */
function heightOf(value: object): number {
  const bounds = 'bounds' in value ? value.bounds : undefined
  const height = typeof bounds === 'object' && bounds !== null && 'height' in bounds ? bounds.height : 0
  return typeof height === 'number' ? height : 0
}

function windowOf(value: object): DesktopWindow {
  const {
    id,
    app_name: app,
    pid,
    title,
    is_focused: focused,
    visible,
    bounds,
  } = value as Record<string, unknown>
  return {
    id: String(id ?? ''),
    app: String(app ?? ''),
    pid: typeof pid === 'number' ? pid : undefined,
    title: typeof title === 'string' ? title : '',
    focused: typeof focused === 'boolean' ? focused : undefined,
    visible: typeof visible === 'boolean' ? visible : undefined,
    frame: frameOf(bounds),
  }
}

const isNumber = (one: unknown): one is number => typeof one === 'number' && Number.isFinite(one)

/** A rectangle out of agent-desktop's JSON; undefined unless it has four finite numbers. */
export function frameOf(value: unknown): Frame | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { x, y, width, height } = value as Record<string, unknown>
  return isNumber(x) && isNumber(y) && isNumber(width) && isNumber(height)
    ? { x, y, width, height }
    : undefined
}

/** Whether a text names a window (`w-12`), and no app. */
export function isWindowId(target: string): boolean {
  return /^w-[0-9]+$/.test(target)
}
