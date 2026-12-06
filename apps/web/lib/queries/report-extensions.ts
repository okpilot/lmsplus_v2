import type { Database } from '@repo/db/database'
import type { createServerSupabaseClient } from '@repo/db/server'

type Row = Database['public']['Functions']['list_invigilation_report_extensions']['Returns'][number]
type AuthClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

export type ReportExtension = Readonly<{
  id: string
  addedMinutes: number
  grantedByName: string
  grantedAt: string
  reason: string
}>

export function toReportExtension(row: Row): ReportExtension {
  return {
    id: row.id,
    addedMinutes: Math.round(row.added_seconds / 60),
    grantedByName: row.granted_by_name,
    grantedAt: row.created_at,
    reason: row.reason,
  }
}

export async function fetchReportExtensions(
  supabase: AuthClient,
  sessionId: string,
): Promise<{ data: ReportExtension[]; error: { message: string } | null }> {
  const { data, error } = await supabase.rpc('list_invigilation_report_extensions', {
    p_session_id: sessionId,
  })
  if (error) return { data: [], error }
  return { data: (data ?? []).map(toReportExtension), error: null }
}

export type ReportExtensionsResult = Readonly<
  { status: 'ok'; extensions: readonly ReportExtension[] } | { status: 'failed' }
>

export async function loadReportExtensions(
  supabase: AuthClient,
  sessionId: string,
  tag: string,
): Promise<ReportExtensionsResult> {
  const { data, error } = await fetchReportExtensions(supabase, sessionId)
  if (!error) return { status: 'ok', extensions: data }
  if (error.message === 'sitting_not_found') return { status: 'ok', extensions: [] }
  console.error(`[${tag}] RPC error:`, error.message)
  return { status: 'failed' }
}
