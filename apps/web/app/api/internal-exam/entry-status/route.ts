import { createServerSupabaseClient } from '@repo/db/server'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { guardRouteRequest, NO_STORE } from '@/lib/auth/guard-route-request'
import { isSittingStatus } from '@/lib/utils/sitting-status'

export const dynamic = 'force-dynamic'

const RowSchema = z.object({
  id: z.string().uuid(),
  sitting_id: z.string().uuid().nullable(),
  sitting_status: z.string().nullable(),
  admitted: z.boolean(),
})

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE })
}

function toEntryStatuses(data: unknown) {
  const out: { id: string; admitted: boolean; sittingStatus: 'scheduled' | 'open' }[] = []
  for (const raw of Array.isArray(data) ? data : []) {
    const parsed = RowSchema.safeParse(raw)
    if (!parsed.success) {
      console.error('[entry-status] malformed row')
      continue
    }
    const { id, sitting_id, sitting_status, admitted } = parsed.data
    if (sitting_id === null) continue
    if (!isSittingStatus(sitting_status)) {
      console.error('[entry-status] unknown sitting status')
      continue
    }
    if (sitting_status !== 'scheduled' && sitting_status !== 'open') continue
    out.push({ id, admitted, sittingStatus: sitting_status })
  }
  return out
}

export async function GET(_request: Request) {
  const supabase = await createServerSupabaseClient()
  const guard = await guardRouteRequest(supabase, await cookies())
  if (!guard.ok) return guard.response

  const { data, error } = await supabase.rpc('list_my_active_internal_exam_codes')
  if (error) {
    if (error.message === 'user not found or inactive') return json({ error: 'inactive' }, 403)
    console.error('[entry-status] rpc failed:', error.message)
    return json({ error: 'server_error' }, 500)
  }
  return json(toEntryStatuses(data))
}
