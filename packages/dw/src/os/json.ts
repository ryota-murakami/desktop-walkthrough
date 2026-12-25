import { readJson } from './files.ts'

/** A JSON value as an object whose fields the caller checks; undefined when it is none (a list, a text, null). */
export function objectOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** The fields of a JSON object, none for any other value: the caller checks each field it takes. */
export function fieldsOf(value: unknown): Record<string, unknown> {
  return objectOf(value) ?? {}
}

/** The JSON object of a file; undefined when the file cannot be read or holds anything else. */
export function readObject(file: string): Record<string, unknown> | undefined {
  return objectOf(readJson(file))
}

/** A field that is a text, '' for any other. */
export function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
