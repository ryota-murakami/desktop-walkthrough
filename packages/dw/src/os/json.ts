/** The fields of a JSON object, none for any other value: the caller checks each field it takes. */
export function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/** A string field, '' for anything else. */
export function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
