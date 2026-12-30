import { createServerSupabaseClient } from '@repo/db/server'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { guardRouteRequest, isUnauthenticatedError, NO_STORE } from '@/lib/auth/guard-route-request'

export const dynamic = 'force-dynamic'

const QuerySchema = z.object({ sessionId: z.tuple([z.uuid()]) })

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE })
}

export async function GET(request: Request) {
  const supabase = await createServerSupabaseClient()
  // The page of a running exam sends this request. A new notice must not stop it.
  const guard = await guardRouteRequest(supabase, await cookies(), {
    acceptPreviousConsent: true,
  })
  if (!guard.ok) return guard.response

  const query = QuerySchema.safeParse({
    sessionId: new URL(request.url).searchParams.getAll('sessionId'),
  })
  if (!query.success) return json({ error: 'invalid_request' }, 400)

  const { data, error } = await supabase
    .from('quiz_sessions')
    .select('id, extra_seconds, ended_at, mode')
    .eq('id', query.data.sessionId[0])
    .eq('student_id', guard.user.id)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) {
    if (isUnauthenticatedError(error)) return json({ error: 'unauthenticated' }, 401)
    console.error('[session-status] select failed:', error.message)
    return json({ error: 'server_error' }, 500)
  }
  if (data?.mode !== 'internal_exam') return json({ error: 'not_found' }, 404)
  return json({ extraSeconds: data.extra_seconds, ended: data.ended_at !== null, now: Date.now() })
}
