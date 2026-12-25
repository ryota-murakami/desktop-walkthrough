import path from 'node:path'

/** The folder of this repository: every check reads the tree that its own source stands in. */
export const ROOT = path.resolve(import.meta.dirname, '../../../..')
