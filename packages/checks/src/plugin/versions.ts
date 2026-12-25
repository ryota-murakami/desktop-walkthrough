/** A version of three numbers. */
export type Version = readonly [number, number, number]

/** Reads `1.2.3`; undefined for anything else. */
export function readVersion(text: string): Version | undefined {
  const [, major, minor, patch] = /^([0-9]+)\.([0-9]+)\.([0-9]+)$/.exec(text) ?? []
  return patch === undefined ? undefined : [Number(major), Number(minor), Number(patch)]
}

/** Below 0 when the first one is lower, above 0 when it is higher. */
export function compareVersions(one: Version, other: Version): number {
  return one[0] - other[0] || one[1] - other[1] || one[2] - other[2]
}

/** The version that a manifest's text holds in its own field, or undefined for a text that is no manifest with one. */
export function versionOf(manifest: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(manifest)
    if (typeof parsed !== 'object' || parsed === null || !('version' in parsed)) return undefined
    return typeof parsed.version === 'string' ? parsed.version : undefined
  } catch {
    return undefined
  }
}
