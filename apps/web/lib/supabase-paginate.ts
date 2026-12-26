/** The most rows that PostgREST returns in one response: `max_rows` in supabase/config.toml. */
export const POSTGREST_MAX_ROWS = 1000

type CountResult = { count: number | null; error: { message: string } | null }
type PageResult<T> = { data: T[] | null; error: { message: string } | null }

/**
 * Turns the payload of one `.range()` page into the result that fetchAllRows needs. A page without
 * rows is `[]`, so a payload that is not an array, `null` too, is an error. fetchAllRows calls this
 * for every page; a caller calls it too when the error must name its `source`.
 */
export function toPageResult<T>(
  pageData: unknown,
  pageError: { message: string } | null,
  source: string,
): PageResult<T> {
  if (pageError) return { data: null, error: pageError }
  if (!Array.isArray(pageData)) {
    const got = pageData === null ? 'null' : typeof pageData
    return { data: null, error: { message: `${source}: expected an array, got ${got}` } }
  }
  return { data: pageData as T[], error: null }
}

// A union on `error`, so that a check of `error` makes `total` a number. With `number | null` the
// caller would write `?? 0`, and that is the mistake that resolveTotal prevents.
type TotalResult = { total: number; error: null } | { total: null; error: { message: string } }

/**
 * The exact number of rows to page over. A null count means that the response had no usable
 * Content-Range; it never means "0 rows", because PostgREST answers an empty set with a total of 0.
 * To read null as 0 would return an empty list as a SUCCESS.
 */
async function resolveTotal(getCount: () => PromiseLike<CountResult>): Promise<TotalResult> {
  const { count, error } = await getCount()
  if (error) return { total: null, error }
  if (count === null) {
    return { total: null, error: { message: 'fetchAllRows: count query returned no exact count' } }
  }
  return { total: count, error: null }
}

/**
 * Returns an error when a page does not hold as many rows as its range, else `null`. The count
 * already said that the rows exist, so a short page is an inconsistent read. To accept it would
 * return a list with lost rows and no error, which this pager exists to prevent.
 */
function checkPageCardinality(
  rowCount: number,
  from: number,
  to: number,
): { message: string } | null {
  const expected = to - from + 1
  if (rowCount === expected) return null
  return {
    message: `fetchAllRows page [${from}, ${to}]: expected ${expected} rows, got ${rowCount}`,
  }
}

/**
 * Fetches ALL rows of a query that can pass the `max_rows` limit of PostgREST. The count comes
 * first, because it says how many rows each page must have.
 *
 * @param getCount the exact total: a `.select('*', { count: 'exact', head: true })` query, or the
 *   count of a query that the caller already ran.
 * @param getPage the same filtered query, in an order without ties, with `.range(from, to)`.
 * @param pageSize at most `POSTGREST_MAX_ROWS`, which is the default.
 * @returns `data` is never null. On an error `data` is `[]` and `error` is set: an invalid
 *   pageSize, a failed count, no exact count, a failed page, a page that is not an array, or a page
 *   with the wrong number of rows. If `getCount` or `getPage` REJECTS, this function rejects too:
 *   each caller decides what to do with a transport fault.
 */
export async function fetchAllRows<T>(
  getCount: () => PromiseLike<CountResult>,
  getPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  pageSize = POSTGREST_MAX_ROWS,
): Promise<{ data: T[]; error: { message: string } | null }> {
  // Guard before the loop: pageSize <= 0 never advances `from`, hanging the request path;
  // pageSize above the cap silently truncates at PostgREST's max_rows. Fail fast either way.
  if (!Number.isInteger(pageSize) || pageSize <= 0 || pageSize > POSTGREST_MAX_ROWS) {
    return {
      data: [],
      error: { message: `Invalid pageSize: expected integer 1..${POSTGREST_MAX_ROWS}` },
    }
  }

  const counted = await resolveTotal(getCount)
  if (counted.error !== null) return { data: [], error: counted.error }

  const total = counted.total
  const all: T[] = []
  for (let from = 0; from < total; from += pageSize) {
    const to = Math.min(from + pageSize, total) - 1
    const { data, error } = await getPage(from, to)
    // toPageResult passes a real page error through unchanged and turns any non-array
    // payload — `null` included — into one, so it covers both rejection paths here.
    const page = toPageResult<T>(data, error, `fetchAllRows page [${from}, ${to}]`)
    // Discard partial pages on error: callers treat an errored read as a failed (empty)
    // section + log it, so returning the accumulated rows would masquerade as a complete
    // result (e.g. a silently truncated GDPR export). Completeness is all-or-nothing per read.
    if (page.error) return { data: [], error: page.error }
    const rows = page.data ?? []
    const shortPage = checkPageCardinality(rows.length, from, to)
    if (shortPage !== null) return { data: [], error: shortPage }
    all.push(...rows)
  }
  return { data: all, error: null }
}
