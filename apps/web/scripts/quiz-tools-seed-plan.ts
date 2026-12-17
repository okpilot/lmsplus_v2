/**
 * A saved session freezes its question ids; a re-run that mints different ids
 * must refresh it. True when the stored ids are not an array of strings or differ
 * from the expected ids in length, order or any id.
 */
export function savedSessionDrifted(storedIds: unknown, expectedIds: readonly string[]): boolean {
  if (!Array.isArray(storedIds)) return true
  if (storedIds.length !== expectedIds.length) return true
  return storedIds.some((id, i) => typeof id !== 'string' || id !== expectedIds[i])
}
