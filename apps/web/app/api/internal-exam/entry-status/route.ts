import { createServerSupabaseClient } from '@repo/db/server'
import { cookies } from 'next/headers'
import {
  asNullableString,
  asSittingStatus,
  asString,
} from '@/app/app/internal-exam/_utils/coerce-row'
import { guardRouteRequest, NO_STORE } from '@/lib/auth/guard-route-request'

export const dynamic = 'force-dynamic'

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE })
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

function toEntryStatuses(data: unknown) {
  const out: { id: string; admitted: boolean; sittingStatus: 'scheduled' | 'open' }[] = []
  const list: unknown[] = Array.isArray(data) ? data : []
  for (const raw of list) {
    if (!isRecord(raw)) continue
    if (asNullableString(raw.sitting_id) === null) continue
    const status = asSittingStatus(raw.sitting_status)
    if (status !== 'scheduled' && status !== 'open') continue
    const id = asString(raw.id)
    if (id === '') continue
    out.push({ id, admitted: raw.admitted === true, sittingStatus: status })
  }
  return out
}

function isUnauthenticated(error: { message: string; code?: string }): boolean {
  return (
    error.message === 'not_authenticated' || error.code === 'PGRST301' || error.code === 'PGRST303'
  )
}

export async function GET(_request: Request) {
  const supabase = await createServerSupabaseClient()
  const guard = await guardRouteRequest(supabase, await cookies())
  if (!guard.ok) return guard.response

  const { data, error } = await supabase.rpc('list_my_active_internal_exam_codes')
  if (error) {
    if (isUnauthenticated(error)) return json({ error: 'unauthenticated' }, 401)
    if (error.message === 'user not found or inactive') return json({ error: 'inactive' }, 403)
    console.error('[entry-status] rpc failed:', error.message)
    return json({ error: 'server_error' }, 500)
  }
  return json(toEntryStatuses(data))
}
