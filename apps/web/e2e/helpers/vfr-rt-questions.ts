import type { SupabaseClient } from '@supabase/supabase-js'
import { seedVfrRtPool, type VfrRtPool } from '../redteam/helpers/seed-vfr-rt-pool'

/**
 * Seeds the VFR RT question pool only. `seedVfrRtPool` also ensures an enabled exam_configs row;
 * a row it created is soft-deleted again, so the UI under test can create it. A pre-existing row
 * is left untouched.
 */
export async function seedVfrRtQuestions(opts: {
  admin: SupabaseClient
  orgId: string
  adminUserId: string
}): Promise<VfrRtPool> {
  const pool = await seedVfrRtPool(opts)
  if (!pool.configCreated) return pool
  const { data, error } = await opts.admin
    .from('exam_configs')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', pool.configId)
    .is('deleted_at', null)
    .select('id')
  if (error) throw new Error(`seedVfrRtQuestions exam_config: ${error.message}`)
  if (!data?.length) throw new Error('seedVfrRtQuestions: created exam_config vanished')
  return pool
}
