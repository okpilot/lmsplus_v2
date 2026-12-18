import type { AdminClient } from './exam-config-readiness'

/** Subject code by id. No `deleted_at` filter: the callers guard on identity. `ok: false` = read error (logged). */
export async function getSubjectCode(
  supabase: AdminClient,
  subjectId: string,
): Promise<{ ok: true; code: string | null } | { ok: false }> {
  const { data, error } = await supabase
    .from('easa_subjects')
    .select('code')
    .eq('id', subjectId)
    .maybeSingle()
  if (error) {
    console.error('[getSubjectCode] Read error:', error.message)
    return { ok: false }
  }
  return { ok: true, code: data?.code ?? null }
}
