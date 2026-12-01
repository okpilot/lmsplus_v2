import type { Database } from '@repo/db/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from '@/lib/supabase-paginate'
import type { GdprExportPayload } from './types'

type Supabase = SupabaseClient<Database>
type NoteAbout = NonNullable<GdprExportPayload['exam_attempt_notes']>[number]
type NoteAuthored = NonNullable<GdprExportPayload['exam_attempt_notes_authored']>[number]
type IncidentAuthored = NonNullable<GdprExportPayload['exam_sitting_incidents']>[number]

const NOTE_ABOUT_COLS = 'id, session_id, author_id, note, created_at, edited_at, deleted_at'
const NOTE_AUTHORED_COLS = 'id, session_id, created_at, edited_at, deleted_at'
const INCIDENT_COLS = 'id, sitting_id, category, created_at, edited_at, deleted_at'

/**
 * Staff notes about the subject, soft-deleted rows included. Admin client only: both tables are
 * deny-all to `authenticated`, and the service role bypasses RLS, so every read is org-scoped.
 */
export function fetchAttemptNotesAbout(supabase: Supabase, userId: string, organizationId: string) {
  return fetchAllRows<NoteAbout>(
    () =>
      supabase
        .from('exam_attempt_notes')
        .select('*', { count: 'exact', head: true })
        .eq('student_id', userId)
        .eq('organization_id', organizationId),
    (from, to) =>
      supabase
        .from('exam_attempt_notes')
        .select(NOTE_ABOUT_COLS)
        .eq('student_id', userId)
        .eq('organization_id', organizationId)
        .order('created_at')
        .order('id')
        .range(from, to),
  )
}

/** Notes the subject wrote: metadata only, no text and no student key (Art. 15(4)). */
export function fetchAttemptNotesAuthored(
  supabase: Supabase,
  userId: string,
  organizationId: string,
) {
  return fetchAllRows<NoteAuthored>(
    () =>
      supabase
        .from('exam_attempt_notes')
        .select('*', { count: 'exact', head: true })
        .eq('author_id', userId)
        .eq('organization_id', organizationId),
    (from, to) =>
      supabase
        .from('exam_attempt_notes')
        .select(NOTE_AUTHORED_COLS)
        .eq('author_id', userId)
        .eq('organization_id', organizationId)
        .order('created_at')
        .order('id')
        .range(from, to),
  )
}

/** Incidents the subject logged: metadata only, no text (Art. 15(4)). */
export function fetchIncidentsAuthored(supabase: Supabase, userId: string, organizationId: string) {
  return fetchAllRows<IncidentAuthored>(
    () =>
      supabase
        .from('exam_sitting_incidents')
        .select('*', { count: 'exact', head: true })
        .eq('author_id', userId)
        .eq('organization_id', organizationId),
    (from, to) =>
      supabase
        .from('exam_sitting_incidents')
        .select(INCIDENT_COLS)
        .eq('author_id', userId)
        .eq('organization_id', organizationId)
        .order('created_at')
        .order('id')
        .range(from, to),
  )
}
