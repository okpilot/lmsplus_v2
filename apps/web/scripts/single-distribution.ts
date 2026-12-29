import type { Database } from '@repo/db/types'
import type { SupabaseClient } from '@supabase/supabase-js'

type Db = SupabaseClient<Database>
type Distribution = { configId: string; topicId: string; questionCount: number }

async function moveDistribution(db: Db, id: string, dist: Distribution): Promise<void> {
  const { data, error } = await db
    .from('exam_config_distributions')
    .update({ topic_id: dist.topicId, subtopic_id: null, question_count: dist.questionCount })
    .eq('id', id)
    .select('id')
  if (error) throw new Error(`Distribution update: ${error.message}`)
  if (!data.length) throw new Error('Distribution update: no rows updated')
}

async function insertDistribution(db: Db, dist: Distribution): Promise<void> {
  const { error } = await db.from('exam_config_distributions').insert({
    exam_config_id: dist.configId,
    topic_id: dist.topicId,
    subtopic_id: null,
    question_count: dist.questionCount,
  })
  if (error) throw new Error(`Distribution insert: ${error.message}`)
}

/** Gives the exam config one distribution row with this topic and count. Stops when it has more. */
export async function ensureSingleDistribution(db: Db, dist: Distribution): Promise<void> {
  const { data, error } = await db
    .from('exam_config_distributions')
    .select('id')
    .eq('exam_config_id', dist.configId)
  if (error) throw new Error(`Distribution lookup: ${error.message}`)
  if (data.length > 1) {
    throw new Error(
      `The exam config has ${data.length} distributions. Run \`pnpm supabase db reset\`, or in the app put all questions of this subject on one topic (all other topics 0) and save. Then run the seed again.`,
    )
  }
  const row = data[0]
  if (row) await moveDistribution(db, row.id, dist)
  else await insertDistribution(db, dist)
}
