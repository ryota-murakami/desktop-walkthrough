const two = (value: number): string => String(value).padStart(2, '0')

/** `HH:MM:SS` in this Mac's time zone, as the journal and narration.log write it. */
export function clockTime(ms: number): string {
  const at = new Date(ms)
  return `${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`
}

/** `HH:MM` in this Mac's time zone. */
export function hourMinute(ms: number): string {
  return clockTime(ms).slice(0, 5)
}

/** `YYYY-MM-DD` in this Mac's time zone. */
export function dayOf(ms: number): string {
  const at = new Date(ms)
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
}

/** `YYYYMMDD-HHMMSS` in this Mac's time zone: the name of a folder made at that moment. */
export function folderTime(ms: number): string {
  return `${dayOf(ms).replaceAll('-', '')}-${clockTime(ms).replaceAll(':', '')}`
}
