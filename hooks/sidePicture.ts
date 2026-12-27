// Pictures of the window in front for a Side question (issue 321). A terminal is one text to accessibility, and some windows say
// nothing at all: there the copy gets a picture and answers with a place in it. The Bridge takes them, as Screen Recording is the
// terminal's leave; the HUD says which window, and compares two of them before it points.
import type { EngineInterface } from 'claude-code'

/** A window as the HUD tells of it. */
export type SideWindow = { number: number; title: string; frame: [number, number, number, number] }

/** A picture that the copy sees: its size in pixels, and the window's place in points. */
export type SidePicture = { window: SideWindow; width: number; height: number; file: string; data: string; at: number }

/** The longest side of a picture, in pixels: more is made smaller by the API. */
const LONGEST_SIDE_PX = 1568
/** A picture this old goes with a question without a new one. */
const FRESH_MS = 1_000
/** How long a question waits for its picture. */
const LONGEST_WAIT_MS = 1_000
/** While a question is written, a picture is taken this long after the one before. */
const AGAIN_AFTER_MS = 500
/** Nobody writes one question for longer. */
const LONGEST_DRAFT_MS = 120_000
/** Pictures go when none was used for this long. The words of three places are read by then. */
const STAY_MS = 20_000
/** Questions whose pictures are kept apart: the one that is answered, and spoken ones beside it. */
const QUESTIONS = 4

/**
 * Takes a window's picture, makes it smaller, and says its size and its bytes. `$1` is the window's number, `$2` the file.
 * Only the owner may read what is written: it shows whatever is on the screen.
 */
const TAKE = `umask 077
/usr/sbin/screencapture -x -o -l "$1" -t jpg "$2.part.jpg" &&
/usr/bin/sips -Z ${LONGEST_SIDE_PX} -s formatOptions 60 "$2.part.jpg" >/dev/null &&
/bin/mv "$2.part.jpg" "$2" &&
/usr/bin/sips -g pixelWidth -g pixelHeight "$2" &&
/usr/bin/base64 -i "$2"`

const P = {
  /** The question that is being written: its pictures follow each other until it goes out. */
  draft: undefined as { id: string; window: SideWindow } | undefined,
  isPreparing: false,
  newest: undefined as SidePicture | undefined,
  taking: undefined as Promise<SidePicture | undefined> | undefined,
  /** The last questions that a picture went with. Each has two files of its own: another one's must not change them. */
  asked: [] as { id: string; window: SideWindow; place: number }[],
  count: 0,
  turn: 0,
  /** How often one was taken or asked for. */
  uses: 0,
  isWatched: false,
  /** Whether a question is still answered whose picture is needed ({@link keepPicturesWhile}). */
  isNeeded: () => false,
}

/** The signs that programs turn in a terminal's title while they work: Braille dots, stars, a dot, a circle, a line. */
const TURNING_SIGN = /^[\u2800-\u28FF\u2722-\u274B·∙*◐-◓|/\\-]\s+/u
/** A title without the sign that turns before it. `.env` keeps its dot, and `🔒 Notes` its lock. */
const plain = (title: string): string => title.replace(TURNING_SIGN, '')

const isSameWindow = (one: SideWindow, other: SideWindow): boolean =>
  one.number === other.number && plain(one.title) === plain(other.title) && one.frame.join() === other.frame.join()

const files = (bridge: string, place: number) => ({
  file: `${bridge}/side-window-asked-${place}.jpg`,
  now: `${bridge}/side-window-now-${place}.jpg`,
})
/**
 * A picture that only its bytes are wanted of: its file goes at once, so that none is left when the plugin is reloaded a moment
 * later. A name of its own for each: one may be taken while others are still read.
 */
async function takeBytes($: EngineInterface, bridge: string, window: SideWindow): Promise<SidePicture | undefined> {
  const file = `${bridge}/side-window-draft-${Date.now()}-${(P.turn += 1)}.jpg`
  const picture = await take($, bridge, window, file)
  await Promise.all([file, `${file}.part.jpg`].map((one) => $.fs.remove(one).catch(() => undefined)))
  return picture
}

/** Reads a window out of a line of the HUD; undefined when it says none. */
export function windowOf(value: unknown): SideWindow | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { number, title, frame } = value as Partial<SideWindow>
  if (typeof number !== 'number' || !Number.isInteger(number) || number <= 0 || typeof title !== 'string') return undefined
  if (!Array.isArray(frame) || frame.length !== 4 || !frame.every(Number.isFinite)) return undefined
  return { number, title, frame }
}

/** Keep the pictures as long as this says so. Told once by side.ts, which knows the questions. */
export function keepPicturesWhile(isNeeded: () => boolean): void {
  P.isNeeded = isNeeded
}

async function take($: EngineInterface, bridge: string, window: SideWindow, file: string): Promise<SidePicture | undefined> {
  const at = Date.now()
  watch($, bridge)
  try {
    const { exitCode, stdout } = await $.process.run(['/bin/sh', '-c', TAKE, 'sh', String(window.number), file], { timeoutMs: 3_000 })
    const size = /pixelWidth: (\d+)\s+pixelHeight: (\d+)\s+([A-Za-z0-9+/=\s]+)$/.exec(stdout)
    if (exitCode !== 0 || !size) return undefined
    return { window, width: Number(size[1]), height: Number(size[2]), file, data: size[3]!.replaceAll(/\s/g, ''), at }
  } catch {
    // The window is gone, or the leave for it: the question goes without
    return undefined
  }
}

/** One picture for a question that is being written, at a time: a second one asked for meanwhile is the same. */
function takeDraft($: EngineInterface, bridge: string, window: SideWindow): Promise<SidePicture | undefined> {
  P.taking ??= takeBytes($, bridge, window).then((picture) => {
    P.taking = undefined
    if (picture) P.newest = picture
    return picture
  })
  return P.taking
}

/** A question is being written over a window whose list says too little: have a picture of it ready when it goes out. */
export async function preparePictures($: EngineInterface, bridge: string, id: string, window: SideWindow): Promise<void> {
  P.draft = { id, window }
  // The loop of the question before may still wait for its next look
  if (P.isPreparing) return
  P.isPreparing = true
  const began = Date.now()
  try {
    while (P.draft && Date.now() - began < LONGEST_DRAFT_MS) {
      await takeDraft($, bridge, P.draft.window)
      await $.clock.sleep(AGAIN_AFTER_MS)
    }
  } catch {
    // The plugin is unloaded: its clock has stopped
  }
  P.isPreparing = false
  P.draft = undefined
}

/** The question went out, or was given up. The newest picture stays for it. */
export function endPictures(): void {
  P.draft = undefined
}

/**
 * The window of a spoken question at this moment. Nobody else gets this picture: it may be of words that were no question, and
 * a written one takes its own.
 */
export async function pictureNow($: EngineInterface, bridge: string, window: SideWindow): Promise<SidePicture | undefined> {
  return takeBytes($, bridge, window)
}

/** A window for a written question about it; undefined when there is no picture in time. */
export async function pictureOf($: EngineInterface, bridge: string, window: SideWindow): Promise<SidePicture | undefined> {
  const isRight = (picture: SidePicture | undefined): picture is SidePicture =>
    picture !== undefined && isSameWindow(picture.window, window) && Date.now() - picture.at <= FRESH_MS
  const late = $.clock.sleep(LONGEST_WAIT_MS).then(() => undefined)
  // One under way may be of the window before
  if (P.taking) await Promise.race([P.taking, late])
  const picture = isRight(P.newest) ? P.newest : await Promise.race([takeDraft($, bridge, window), late])
  return isRight(picture) ? picture : undefined
}

/**
 * Gives the picture that goes out with a question a file of its own, for the HUD to compare with: pictures for the next question
 * are taken while this one is still answered. Undefined when it cannot be written.
 */
export async function keepPicture($: EngineInterface, bridge: string, id: string, picture: SidePicture): Promise<SidePicture | undefined> {
  const place = (P.count = (P.count + 1) % QUESTIONS)
  const { file } = files(bridge, place)
  try {
    // From the bytes that the copy sees: the file they were read from may hold the next picture by now
    const { exitCode } = await $.process.run(['/bin/sh', '-c', 'umask 077; /usr/bin/base64 -D -o "$1"', 'sh', file], { stdin: picture.data, timeoutMs: 1_000 })
    if (exitCode !== 0) return undefined
  } catch {
    return undefined
  }
  P.asked = [...P.asked.slice(1 - QUESTIONS), { id, window: picture.window, place }]
  P.uses += 1
  return { ...picture, file }
}

/** Where the second picture for a question lies once it is taken. */
export function nowFile(picture: SidePicture): string {
  return picture.file.replace('-asked-', '-now-')
}

/**
 * Take the window of a question once more, for the HUD to compare with what the copy saw. A terminal scrolls on.
 *
 * Called when the copy points into its picture, and for the HUD's line `look` before each further place: the words before it
 * were read meanwhile.
 */
export async function lookAgain($: EngineInterface, bridge: string, id: string): Promise<void> {
  const asked = P.asked.find((each) => each.id === id)
  if (!asked) return
  await take($, bridge, asked.window, files(bridge, asked.place).now)
}

/** Nothing of the user's screen stays on the disk: whatever became of a question, its pictures go some time after their last use. */
function watch($: EngineInterface, bridge: string): void {
  P.uses += 1
  if (P.isWatched) return
  P.isWatched = true
  let seen = P.uses
  const look = (): void => {
    if (seen !== P.uses || P.isPreparing || P.isNeeded()) {
      seen = P.uses
      return void $.clock.after(STAY_MS, look)
    }
    P.isWatched = false
    void forgetPictures($, bridge)
  }
  $.clock.after(STAY_MS, look)
}

async function forgetPictures($: EngineInterface, bridge: string): Promise<void> {
  P.newest = undefined
  P.asked = []
  const all = Array.from({ length: QUESTIONS }, (_, place) => Object.values(files(bridge, place))).flat()
  await Promise.all(all.flatMap((file) => [file, `${file}.part.jpg`]).map((file) => $.fs.remove(file).catch(() => undefined)))
}
