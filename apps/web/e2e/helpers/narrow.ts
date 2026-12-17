/**
 * Narrow `T | null | undefined` to `T`, or throw with `label` so a missing row fails
 * with a clear message. `expect(x).toBeDefined()` does not narrow the type.
 */
export function must<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) throw new Error(`${label}: expected a value`)
  return value
}

/**
 * A to-one PostgREST embed. Untyped clients infer an array; the row holds an object or null.
 * Returns the object, the first array element, or null.
 */
export function embedOne<T>(embed: T | T[] | null | undefined): T | null {
  if (Array.isArray(embed)) return embed[0] ?? null
  return embed ?? null
}
