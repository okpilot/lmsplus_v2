import { createServerSupabaseClient } from '@repo/db/server'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { guardRouteRequest, isUnauthenticatedError, NO_STORE } from '@/lib/auth/guard-route-request'

export const dynamic = 'force-dynamic'

const QuerySchema = z.object({ sessionId: z.uuid() }).strict()

const TOKEN_RESPONSES: Record<string, [number, string]> = {
  not_staff: [403, 'forbidden'],
  invalid_input: [400, 'invalid_input'],
  sitting_not_found: [404, 'not_found'],
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE })
}

function parseQuery(params: URLSearchParams) {
  const parsed = QuerySchema.safeParse(Object.fromEntries(params))
  const repeated = [...params.keys()].length !== Object.keys(Object.fromEntries(params)).length
  return parsed.success && !repeated ? parsed.data : null
}

type NoteRow = {
  id: string
  note: string
  author_id: string
  author_name: string
  created_at: string
  edited_at?: string | null
  edited_by_name?: string | null
  total_count?: number | string | null
}

function toNotesBody(rows: NoteRow[]) {
  return {
    notes: rows.map((r) => ({
      id: r.id,
      text: r.note,
      authorId: r.author_id,
      authorName: r.author_name,
      createdAt: r.created_at,
      editedAt: r.edited_at ?? null,
      editedByName: r.edited_by_name ?? null,
    })),
    totalCount: Number(rows[0]?.total_count ?? 0),
  }
}

export async function GET(request: Request) {
  const supabase = await createServerSupabaseClient()
  // The invigilator of a running exam sends this request. A new notice must not stop it.
  const guard = await guardRouteRequest(supabase, await cookies(), {
    acceptPreviousConsent: true,
  })
  if (!guard.ok) return guard.response

  const query = parseQuery(new URL(request.url).searchParams)
  if (!query) return json({ error: 'invalid_input' }, 400)

  const { data, error } = await supabase.rpc('list_attempt_notes', {
    p_session_id: query.sessionId,
  })
  if (error) {
    if (isUnauthenticatedError(error)) return json({ error: 'unauthenticated' }, 401)
    const known = TOKEN_RESPONSES[error.message]
    if (known) return json({ error: known[1] }, known[0])
    console.error('[attempt-notes] rpc failed:', error.message)
    return json({ error: 'server_error' }, 500)
  }
  return json(toNotesBody(data ?? []))
}
