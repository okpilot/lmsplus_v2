import { createServerSupabaseClient } from '@repo/db/server'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { fetchQuestionComments } from '@/app/app/quiz/actions/comment-queries'
import { guardRouteRequest, isUnauthenticatedError, NO_STORE } from '@/lib/auth/guard-route-request'

export const dynamic = 'force-dynamic'

const QuerySchema = z.object({ questionId: z.uuid() }).strict()

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE })
}

function parseQuery(params: URLSearchParams) {
  const parsed = QuerySchema.safeParse(Object.fromEntries(params))
  const repeated = [...params.keys()].length !== Object.keys(Object.fromEntries(params)).length
  return parsed.success && !repeated ? parsed.data : null
}

export async function GET(request: Request) {
  const supabase = await createServerSupabaseClient()
  // The page of a running quiz or exam sends this request. A new notice must not stop it.
  const guard = await guardRouteRequest(supabase, await cookies(), {
    acceptPreviousConsent: true,
  })
  if (!guard.ok) return guard.response

  const query = parseQuery(new URL(request.url).searchParams)
  if (!query) return json({ error: 'invalid_input' }, 400)

  const { data, error } = await fetchQuestionComments(supabase, query.questionId)
  if (error) {
    if (isUnauthenticatedError(error)) return json({ error: 'unauthenticated' }, 401)
    console.error('[quiz-comments] read failed:', error.message)
    return json({ error: 'server_error' }, 500)
  }
  return json({ comments: data })
}
