import path from 'node:path'

import type { Dw } from '../dw.ts'
import { readPlain } from '../os/files.ts'

/**
 * Whether a switch of the HUD's settings card is on, as the HUD keeps it in settings.json.
 *
 * Called by the commands that do something else when the user switched a surface off (or did not switch it on).
 *
 * @param id - The id of the setting in `SettingsStore.registry` (hud/Settings.swift).
 * @param usual - The default of the registry: what counts when the file or the value is absent or cannot be read.
 * @returns The value the user chose, else `usual`.
 * @example
 * settingOn(dw, 'text.stream', false) // => false until the user has texts written out
 */
export function settingOn(dw: Dw, id: string, usual: boolean): boolean {
  const found = readPlain(path.join(dw.paths.home, 'settings.json'))
  if (found.kind !== 'read') return usual
  try {
    const settings: unknown = JSON.parse(found.bytes.toString('utf8'))
    if (typeof settings !== 'object' || settings === null) return usual
    const chosen: unknown = Reflect.get(settings, id)
    if (typeof chosen === 'boolean') return chosen
    // The HUD writes 1 and 0, and reads a number from 0.5 up as on
    return typeof chosen === 'number' ? chosen >= 0.5 : usual
  } catch {
    return usual
  }
}
