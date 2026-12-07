/** Escapes `%`, `_` and `\` so they match literally, and drops `*`: PostgREST rewrites `*` to `%` in like/ilike values whether escaped or not. */
export function escapeLike(value: string): string {
  return value.replaceAll('*', '').replaceAll(/[%_\\]/g, String.raw`\$&`)
}
