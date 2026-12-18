import { requireAdmin } from '@/lib/auth/require-admin'
import {
  getVfrRtPools,
  type VfrRtPools,
  type VfrRtShortfall,
  vfrRtShortfalls,
} from '@/lib/queries/vfr-rt-pools'
import { resolveVfrRtParts, VFR_RT_SUBJECT_CODE } from '@/lib/vfr-rt/parts-config'
import type { SubjectWithConfig } from './types'

/** Display data for the VFR RT dialog. It authorises nothing: the actions read everything again. */
export type VfrRtConfigView = {
  subjectId: string
  partsValid: boolean
  /** Null only when `partsValid` is false. */
  pools: VfrRtPools | null
  shortfalls: VfrRtShortfall[]
}

/** Null when RT is not listed or a read fails (logged). */
export async function getVfrRtConfigView(
  subjects: SubjectWithConfig[],
): Promise<VfrRtConfigView | null> {
  const subject = subjects.find((s) => s.code === VFR_RT_SUBJECT_CODE)
  if (!subject) return null

  const { supabase, organizationId } = await requireAdmin()
  const { data: config, error } = await supabase
    .from('exam_configs')
    .select('parts_config')
    .eq('organization_id', organizationId)
    .eq('subject_id', subject.id)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error('[getVfrRtConfigView] Config read error:', error.message)
    return null
  }

  const parts = resolveVfrRtParts(config?.parts_config ?? {})
  if (!parts) return { subjectId: subject.id, partsValid: false, pools: null, shortfalls: [] }

  const pools = await getVfrRtPools(supabase, { organizationId, subjectId: subject.id, parts })
  if (!pools) return null
  return { subjectId: subject.id, partsValid: true, pools, shortfalls: vfrRtShortfalls(pools) }
}
