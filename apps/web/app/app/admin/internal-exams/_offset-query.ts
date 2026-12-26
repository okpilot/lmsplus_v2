import { adminClient } from '@repo/db/admin'
import { isPastEndPage } from '@/lib/utils/past-end-page'

/** The PostgREST query-builder calls that the codes list and the attempts list use. */
export type OffsetChainBuilder = {
  select: {
    (cols: string): OffsetChainBuilder
    (cols: string, opts: { count: 'exact'; head?: boolean }): OffsetChainBuilder
  }
  eq: (col: string, val: unknown) => OffsetChainBuilder
  is: (col: string, val: null) => OffsetChainBuilder
  not: (col: string, op: string, val: unknown) => OffsetChainBuilder
  or: (filters: string, opts?: { referencedTable?: string }) => OffsetChainBuilder
  lte: (col: string, val: unknown) => OffsetChainBuilder
  gt: (col: string, val: unknown) => OffsetChainBuilder
  order: (col: string, opts: { ascending: boolean }) => OffsetChainBuilder
  range: (from: number, to: number) => OffsetChainBuilder
}

export type OffsetClient = { from: (table: string) => OffsetChainBuilder }

/**
 * Service role, because both lists embed the `users` row of each student. RLS applies to embedded
 * rows too, and `users_select` shows a user-scoped client only its own row.
 */
export const offsetAdminClient = adminClient as unknown as OffsetClient

type QueryContext = { tag: string; failMessage: string }

/**
 * Runs a `head: true, count: 'exact'` select and returns the row count. Logs the raw
 * error server-side and throws a generic message on failure. Used count-first by the
 * codes list and as the recount after a past-end page read by the attempts list
 * (PostgREST returns 416 + a null count for an out-of-range `.range()` request).
 */
export async function runOffsetCount(
  builder: OffsetChainBuilder,
  ctx: QueryContext,
): Promise<number> {
  const { count, error } = (await (builder as unknown as PromiseLike<{
    count: number | null
    error: { message: string } | null
  }>)) ?? { count: null, error: null }
  if (error) {
    console.error(`[${ctx.tag}] count error:`, error.message)
    throw new Error(ctx.failMessage)
  }
  return count ?? 0
}

/**
 * Runs a data select and returns the rows as a typed array. Logs the raw error and
 * throws a generic message on failure; a non-array payload degrades to `[]`. The
 * `Array.isArray` guard pairs with the element-type cast (code-style.md §5).
 */
export async function runOffsetRows<T>(
  builder: OffsetChainBuilder,
  ctx: QueryContext,
): Promise<T[]> {
  const { data, error } = (await (builder as unknown as PromiseLike<{
    data: unknown
    error: { message: string } | null
  }>)) ?? { data: null, error: null }
  if (error) {
    console.error(`[${ctx.tag}] DB error:`, error.message)
    throw new Error(ctx.failMessage)
  }
  return Array.isArray(data) ? (data as T[]) : []
}

/**
 * Runs a data select that carries `count: 'exact'` and returns the rows with the total.
 * `pastEnd` is true when the requested range starts at or past the end (PGRST103, or
 * empty rows with a positive count; see `isPastEndPage`) and carries the response count,
 * 0 when PGRST103 returns a null count; any other error is logged server-side and thrown
 * as the generic message.
 */
export async function runOffsetPage<T>(
  builder: OffsetChainBuilder,
  ctx: QueryContext,
): Promise<{ rows: T[]; count: number; pastEnd: boolean }> {
  const { data, count, error } = (await (builder as unknown as PromiseLike<{
    data: unknown
    count: number | null
    error: { message: string; code?: string } | null
  }>)) ?? { data: null, count: null, error: null }
  if (isPastEndPage({ data, count, error })) return { rows: [], count: count ?? 0, pastEnd: true }
  if (error) {
    console.error(`[${ctx.tag}] DB error:`, error.message)
    throw new Error(ctx.failMessage)
  }
  return { rows: Array.isArray(data) ? (data as T[]) : [], count: count ?? 0, pastEnd: false }
}
