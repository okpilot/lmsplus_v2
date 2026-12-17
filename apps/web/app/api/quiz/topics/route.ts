import { createServerSupabaseClient } from '@repo/db/server'
import * as Sentry from '@sentry/nextjs'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { guardRouteRequest, isUnauthenticatedError, NO_STORE } from '@/lib/auth/guard-route-request'
import { getTopicsWithSubtopics } from '@/lib/queries/quiz-subject-queries'

export const dynamic = 'force-dynamic'

const QuerySchema = z.object({ subjectId: z.uuid() }).strict()

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE })
}

function isPostgrestError(value: unknown): value is { message: string; code?: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'message' in value &&
    typeof value.message === 'string' &&
    (!('code' in value) || typeof value.code === 'string')
  )
}

function parseQuery(params: URLSearchParams) {
  const parsed = QuerySchema.safeParse(Object.fromEntries(params))
  const repeated = [...params.keys()].length !== Object.keys(Object.fromEntries(params)).length
  return parsed.success && !repeated ? parsed.data : null
}

export async function GET(request: Request) {
  const supabase = await createServerSupabaseClient()
  const guard = await guardRouteRequest(supabase, await cookies())
  if (!guard.ok) return guard.response

  const query = parseQuery(new URL(request.url).searchParams)
  if (!query) return json({ error: 'invalid_input' }, 400)

  try {
    return json({ topics: await getTopicsWithSubtopics(query.subjectId) })
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined
    if (isPostgrestError(cause) && isUnauthenticatedError(cause)) {
      return json({ error: 'unauthenticated' }, 401)
    }
    console.error('[quiz-topics] query error:', error instanceof Error ? error.message : error)
    Sentry.captureException(error)
    return json({ error: 'server_error' }, 500)
  }
}
