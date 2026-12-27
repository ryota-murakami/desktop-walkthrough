import path from 'node:path'

import { readObject, textOf } from './os/json.ts'

/**
 * The version of the plugin in a folder. Called by dw doctor, and by a launch for the About window of the HUD.
 *
 * @param folder - The plugin's folder.
 * @returns `version` of its .claude-plugin/plugin.json, or '?' when the file cannot be read or has none.
 * @example
 * pluginVersion('/plugins/desktop-walkthrough') // => '0.22.50'
 */
export function pluginVersion(folder: string): string {
  return textOf(readObject(path.join(folder, '.claude-plugin/plugin.json'))?.['version']) || '?'
}
