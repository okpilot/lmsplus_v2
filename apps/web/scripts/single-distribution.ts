import type { Database } from '@repo/db/types'
import type { SupabaseClient } from '@supabase/supabase-js'

type Db = SupabaseClient<Database>
type Distribution = { configId: string; topicId: string; questionCount: number }

async function findFirstDistribution(db: Db, dist: Distribution): Promise<string | null> {
  const { data, error } = await db
    .from('exam_config_distributions')
    .select('id')
    .eq('exam_config_id', dist.configId)
    .eq('topic_id', dist.topicId)
    .is('subtopic_id', null)
    .order('id')
    .limit(1)
  if (error) throw new Error(`Distribution lookup: ${error.message}`)
  return data[0]?.id ?? null
}

async function updateDistribution(db: Db, id: string, questionCount: number): Promise<void> {
  const { data, error } = await db
    .from('exam_config_distributions')
    .update({ question_count: questionCount })
    .eq('id', id)
    .select('id')
  if (error) throw new Error(`Distribution update: ${error.message}`)
  if (!data.length) throw new Error('Distribution update: no rows updated')
}

async function insertDistribution(db: Db, dist: Distribution): Promise<string> {
  const { data, error } = await db
    .from('exam_config_distributions')
    .insert({
      exam_config_id: dist.configId,
      topic_id: dist.topicId,
      subtopic_id: null,
      question_count: dist.questionCount,
    })
    .select('id')
    .single()
  if (error) throw new Error(`Distribution: ${error.message}`)
  return data.id
}

// exam_config_distributions has no deleted_at: hard delete by design (docs/database.md §3).
async function pruneDistributions(db: Db, configId: string, keptId: string): Promise<void> {
  const { error } = await db
    .from('exam_config_distributions')
    .delete()
    .eq('exam_config_id', configId)
    .neq('id', keptId)
    .select('id')
  if (error) throw new Error(`Distribution prune: ${error.message}`)
}

/** Leaves exactly one distribution row on the exam config: the given topic and count. */
export async function ensureSingleDistribution(db: Db, dist: Distribution): Promise<void> {
  const existingId = await findFirstDistribution(db, dist)
  if (existingId) await updateDistribution(db, existingId, dist.questionCount)
  const keptId = existingId ?? (await insertDistribution(db, dist))
  await pruneDistributions(db, dist.configId, keptId)
}
