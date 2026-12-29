import { getAdminClient } from './supabase'

/** Marker prefix on `question_comments.body` for rows created by the comments E2E spec. */
export const E2E_COMMENT_MARKER = '[E2E_COMMENT]'

/** Really deletes the marked comments (`docs/database.md` §3). Zero marked rows is a no-op. */
export async function cleanupE2eComments(): Promise<void> {
  const { data, error } = await getAdminClient()
    .from('question_comments')
    .delete()
    .like('body', `${E2E_COMMENT_MARKER}%`)
    .select('id')
  if (error) throw new Error(`cleanupE2eComments: ${error.message}`)
  const count = data?.length ?? 0
  if (count > 0) console.log(`cleanupE2eComments: deleted ${count} comment(s)`)
}
