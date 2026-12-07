/** Escapes `%`, `_` and `\` so they match literally; maps `*` to `_` (any one character) because PostgREST rewrites `*` to `%` in like/ilike values whether escaped or not. */
export function escapeLike(value: string): string {
  return value.replaceAll(/[%_\\]/g, String.raw`\$&`).replaceAll('*', '_')
}
