import { getAdminClient } from './supabase'

const BUCKET = 'question-images'

/** Removes the files from the store of the question images (service role). A missing file is fine. */
export async function removeQuestionImages(paths: string[]): Promise<void> {
  if (paths.length === 0) return
  const { error } = await getAdminClient().storage.from(BUCKET).remove(paths)
  if (error) throw new Error(`${BUCKET}: ${error.message}`)
}
