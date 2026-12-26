import { fetchAllRows, toPageResult } from '@/lib/supabase-paginate'

type SessionIdRow = { session_id: string }

/**
 * The PostgREST calls that `fetchAnsweredItemCounts` needs. A structural type, so that both
 * `adminClient` and the result of `createServerSupabaseClient()` fit.
 */
type AnswerCountChain = {
  select: {
    (cols: string): AnswerCountChain
    (cols: string, opts: { count: 'exact'; head: boolean }): AnswerCountChain
  }
  in: (col: string, vals: string[]) => AnswerCountChain
  order: (col: string, opts: { ascending: boolean }) => AnswerCountChain
  range: (from: number, to: number) => AnswerCountChain
}

export type AnswerCountClient = { from: (table: string) => AnswerCountChain }

/**
 * The count half of the paged read. Its filter MUST equal the filter of `pageAnswerRows`.
 * `fetchAllRows` finds only one kind of difference: a count that is too high gives a short page and
 * an error. A count that is too low gives full pages, no error and lost rows.
 */
function countAnswerRows(
  client: AnswerCountClient,
  sessionIds: string[],
): PromiseLike<{ count: number | null; error: { message: string } | null }> {
  return client
    .from('quiz_session_answers')
    .select('*', { count: 'exact', head: true })
    .in('session_id', sessionIds) as unknown as PromiseLike<{
    count: number | null
    error: { message: string } | null
  }>
}

/** The page half. Same filter as `countAnswerRows`; `.order('id')` keeps paging deterministic. */
async function pageAnswerRows(
  client: AnswerCountClient,
  sessionIds: string[],
  range: { from: number; to: number },
) {
  const { data, error } = await (client
    .from('quiz_session_answers')
    .select('session_id')
    .in('session_id', sessionIds)
    .order('id', { ascending: true })
    .range(range.from, range.to) as unknown as PromiseLike<{
    data: unknown
    error: { message: string } | null
  }>)
  return toPageResult<SessionIdRow>(data, error, 'quiz_session_answers')
}

/**
 * Counts the answered ITEMS of each session: a question gives one row per blank, slot or zone, so
 * this can be more than the number of questions. A session without answers is not in the Map: treat
 * a missing key as 0.
 *
 * It must page: the answers of 25 sessions can pass the `max_rows` limit of PostgREST, and one read
 * would then count too few without an error.
 *
 * **The caller chooses the client, and this is a security decision.** Admin lists pass
 * `adminClient`, because they read the sessions of other students. The student list `/app/reports`
 * must pass the client of `createServerSupabaseClient()`: RLS limits it to the student's own
 * answers, and `adminClient` would bypass that. There is no default, so that a student path cannot
 * get the service role by accident.
 */
export async function fetchAnsweredItemCounts(
  sessionIds: string[],
  client: AnswerCountClient,
): Promise<{ data: Map<string, number>; error: { message: string } | null }> {
  if (sessionIds.length === 0) return { data: new Map(), error: null }

  const { data: rows, error } = await fetchAllRows<SessionIdRow>(
    () => countAnswerRows(client, sessionIds),
    (from, to) => pageAnswerRows(client, sessionIds, { from, to }),
  )
  // Never a partial Map on error — a truncated count would silently under-state a
  // denominator, the exact defect class this helper exists to prevent.
  if (error) return { data: new Map(), error }

  const counts = new Map<string, number>()
  for (const row of rows) {
    counts.set(row.session_id, (counts.get(row.session_id) ?? 0) + 1)
  }
  return { data: counts, error: null }
}
