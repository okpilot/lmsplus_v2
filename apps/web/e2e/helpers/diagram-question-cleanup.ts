import { getAdminClient } from './supabase'

/** Marker prefix on `questions.question_text` for rows created by the diagram E2E spec. */
export const E2E_DIAGRAM_MARKER = '[E2E_DIAGRAM_MARKER]'

/** Soft-delete marked diagram questions. Zero marked rows is a no-op. */
export async function cleanupE2eDiagramQuestions(): Promise<void> {
  const { data, error } = await getAdminClient()
    .from('questions')
    .update({ deleted_at: new Date().toISOString() })
    .like('question_text', `${E2E_DIAGRAM_MARKER}%`)
    .is('deleted_at', null)
    .select('id')
  if (error) throw new Error(`cleanupE2eDiagramQuestions: ${error.message}`)
  const count = data?.length ?? 0
  if (count > 0) console.log(`cleanupE2eDiagramQuestions: soft-deleted ${count} question(s)`)
}
