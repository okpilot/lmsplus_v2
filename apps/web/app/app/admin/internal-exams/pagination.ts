/** Offset-pagination page size for the admin Codes/Attempts tables. */
export const PAGE_SIZE = 25

/**
 * Returns the page, or 1 when it is not a positive integer: another value gives invalid
 * `.range(from, to)` bounds. There is no upper limit here: the callers snap a page past the end to
 * the last page with data.
 */
export function clampPage(page?: number): number {
  if (typeof page !== 'number' || !Number.isInteger(page) || page <= 0) return 1
  return page
}
