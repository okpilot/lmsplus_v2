import type { SupabaseClient } from '@supabase/supabase-js'

export type RosterRow = { id: string; total_count: number } & Record<string, unknown>

const RPC = 'get_admin_dashboard_students'
const PAGE_SIZE = 100
const MAX_PAGES = 200

function isRosterRow(v: unknown): v is RosterRow {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  return typeof r.id === 'string' && typeof r.total_count === 'number'
}

/** Pages get_admin_dashboard_students until total_count rows are fetched; throws on error, bad shape, changing total_count, duplicate ids or fetched < total_count. */
export async function fetchFullRoster(
  client: Pick<SupabaseClient, 'rpc'>,
  extra: Record<string, unknown> = {},
  pageSize = PAGE_SIZE,
): Promise<RosterRow[]> {
  const rows: RosterRow[] = []
  let total: number | null = null
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await client.rpc(RPC, {
      ...extra,
      p_limit: pageSize,
      p_offset: rows.length,
    })
    if (error) throw new Error(`${RPC} page ${page}: ${error.message}`)
    if (!Array.isArray(data)) throw new Error(`${RPC} page ${page}: bad shape`)
    if (data.length === 0) break
    for (const row of data) {
      if (!isRosterRow(row)) throw new Error(`${RPC} page ${page}: bad row shape`)
      if (total !== null && row.total_count !== total)
        throw new Error(`${RPC} page ${page}: total_count changed ${total} -> ${row.total_count}`)
      total = row.total_count
      rows.push(row)
    }
    if (total !== null && rows.length >= total) break
  }
  if (total === null) return rows
  if (rows.length < total) throw new Error(`${RPC}: fetched ${rows.length} of ${total}`)
  if (new Set(rows.map((r) => r.id)).size !== rows.length)
    throw new Error(`${RPC}: duplicate ids across pages`)
  return rows
}
