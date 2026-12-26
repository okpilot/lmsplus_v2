import type { Database } from '@repo/db/database'
import type { createServerSupabaseClient } from '@repo/db/server'
import { fetchAllRows, POSTGREST_MAX_ROWS, toPageResult } from '@/lib/supabase-paginate'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>
type Functions = Database['public']['Functions']
type SetofFn = {
  [K in keyof Functions]: Functions[K]['Returns'] extends readonly unknown[] ? K : never
}[keyof Functions]
type RpcArgs<F extends SetofFn> = Functions[F]['Args']
type ArgsField<F extends SetofFn> = [RpcArgs<F>] extends [never]
  ? { args?: undefined }
  : { args: RpcArgs<F> }
type RpcRow<F extends SetofFn> = Functions[F]['Returns'][number]

/**
 * The exact number of rows of an RPC, for paging. fetchAllRows also refuses a null count, but the
 * error here names the RPC.
 */
async function fetchExactCount<F extends SetofFn>(
  supabase: SupabaseClient,
  fn: F,
  args?: RpcArgs<F>,
): Promise<{ count: number | null; error: { message: string } | null }> {
  const { count, error } = await supabase.rpc(fn, args, { count: 'exact', head: true })
  if (error) return { count: null, error }
  if (count === null) {
    return { count: null, error: { message: `${fn}: count query returned no exact count` } }
  }
  return { count, error: null }
}

/**
 * Fetches ALL rows of a set-returning RPC that can pass the `max_rows` limit of PostgREST, for
 * example an answer-key RPC with one row per blank, slot or zone.
 *
 * It first tries ONE call without paging, because most results are far below the limit. Exactly
 * `POSTGREST_MAX_ROWS` rows can be a cut result, so it then counts and pages.
 * It does NOT use the first rows as page 0: that call has no `ORDER BY`, so together with ordered
 * pages it could repeat or lose rows.
 *
 * A payload that is not an array is an error: as `[]` it would give a report without answer keys
 * and without an error.
 */
export async function fetchAllRpcRows<F extends SetofFn>(
  opts: { supabase: SupabaseClient; fn: F; orderColumns: string[] } & ArgsField<F>,
): Promise<{ data: RpcRow<F>[]; error: { message: string } | null }>
export async function fetchAllRpcRows<F extends SetofFn>(opts: {
  supabase: SupabaseClient
  fn: F
  args?: RpcArgs<F>
  orderColumns: string[]
}): Promise<{ data: RpcRow<F>[]; error: { message: string } | null }> {
  const { supabase, fn, args, orderColumns } = opts
  const { data, error } = await supabase.rpc(fn, args)
  if (error) return { data: [], error }
  const first = toPageResult<RpcRow<F>>(data, null, fn)
  if (first.error) return { data: [], error: first.error }
  const rows = first.data ?? []
  if (rows.length < POSTGREST_MAX_ROWS) return { data: rows, error: null }

  return fetchAllRows<RpcRow<F>>(
    () => fetchExactCount(supabase, fn, args),
    async (from, to) => {
      let query = supabase.rpc(fn, args)
      for (const column of orderColumns) {
        query = query.order(column, { ascending: true, nullsFirst: true })
      }
      const { data: pageData, error: pageError } = await query.range(from, to)
      return toPageResult<RpcRow<F>>(pageData, pageError, fn)
    },
  )
}
