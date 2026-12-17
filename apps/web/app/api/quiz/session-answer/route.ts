import { createServerSupabaseClient } from '@repo/db/server'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { guardRouteRequest, isUnauthenticatedError, NO_STORE } from '@/lib/auth/guard-route-request'

export const dynamic = 'force-dynamic'

const QuerySchema = z.object({
  sessionId: z.tuple([z.uuid()]),
  questionId: z.tuple([z.uuid()]),
})

const ProgressPayload = z.object({
  status: z.enum(['open', 'saved', 'ended', 'discarded']),
  mode: z.string(),
  answers: z.array(z.object({ question_id: z.string(), answer: z.unknown() })),
})

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE })
}

export async function GET(request: Request) {
  const supabase = await createServerSupabaseClient()
  const guard = await guardRouteRequest(supabase, await cookies())
  if (!guard.ok) return guard.response

  const params = new URL(request.url).searchParams
  const query = QuerySchema.safeParse({
    sessionId: params.getAll('sessionId'),
    questionId: params.getAll('questionId'),
  })
  if (!query.success) return json({ error: 'invalid_request' }, 400)

  const { data, error } = await supabase.rpc('get_quiz_progress', {
    p_session_id: query.data.sessionId[0],
  })
  if (error) {
    if (isUnauthenticatedError(error)) return json({ error: 'unauthenticated' }, 401)
    if (error.message === 'session_not_found' || error.message === 'user_not_found_or_inactive') {
      return json({ error: 'not_found' }, 404)
    }
    console.error('[session-answer] progress RPC failed:', error.message)
    return json({ error: 'server_error' }, 500)
  }

  const progress = ProgressPayload.safeParse(data)
  if (!progress.success) {
    console.error('[session-answer] progress shape:', progress.error.message)
    return json({ error: 'server_error' }, 500)
  }
  if (progress.data.mode === 'discovery') return json({ error: 'not_found' }, 404)
  const questionId = query.data.questionId[0].toLowerCase()
  const row = progress.data.answers.find((a) => a.question_id === questionId)
  return json({ status: progress.data.status, answer: row?.answer ?? null })
}
