/**
 * Parses a URL search parameter value into a positive integer page number.
 * Returns 1 for any invalid input (non-string, non-integer, zero, negative, or NaN).
 * Capped at MAX_PAGE so (page - 1) * pageSize stays within INT for the INT-offset RPCs (pageSize <= 100).
 */
export const MAX_PAGE = 1_000_000

export function parsePageParam(value: string | string[] | undefined): number {
  if (typeof value !== 'string') return 1
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_PAGE) : 1
}
