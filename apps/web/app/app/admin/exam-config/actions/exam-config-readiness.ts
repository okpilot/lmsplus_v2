import type { ActionResult } from '@/lib/action-result'
import type { requireAdmin } from '@/lib/auth/require-admin'
import { getVfrRtPools, vfrRtShortfalls } from '@/lib/queries/vfr-rt-pools'
import { resolveVfrRtParts, VFR_RT_SUBJECT_CODE } from '@/lib/vfr-rt/parts-config'
import { VFR_RT_TEXT } from '@/lib/vfr-rt/texts'
import { getSubjectCode } from './exam-config-subject'

export type AdminClient = Awaited<ReturnType<typeof requireAdmin>>['supabase']

async function checkDistributionTotal(
  supabase: AdminClient,
  config: { id: string; total_questions: number },
): Promise<ActionResult | null> {
  const { data: distributions, error: distErr } = await supabase
    .from('exam_config_distributions')
    .select('question_count')
    .eq('exam_config_id', config.id)

  if (distErr) {
    console.error('[toggleExamConfig] Distribution read error:', distErr.message)
    return { success: false, error: 'Failed to check question distribution' }
  }

  const totalDistributed = (distributions ?? []).reduce((sum, d) => sum + d.question_count, 0)
  if (totalDistributed !== config.total_questions) {
    return {
      success: false,
      error: `Distribution total (${totalDistributed}) does not match total questions (${config.total_questions})`,
    }
  }
  return null
}

type VfrRtReadiness = { ok: true; total: number } | { ok: false; error: string }

/** VFR RT can be enabled when every pool the start RPC draws from is full. `total` is the live question count. */
export async function checkVfrRtReadiness(
  supabase: AdminClient,
  target: { organizationId: string; subjectId: string; partsConfig: unknown },
): Promise<VfrRtReadiness> {
  const parts = resolveVfrRtParts(target.partsConfig)
  if (!parts) {
    return { ok: false, error: VFR_RT_TEXT.partsInvalid }
  }
  const pools = await getVfrRtPools(supabase, {
    organizationId: target.organizationId,
    subjectId: target.subjectId,
    parts,
  })
  if (!pools) return { ok: false, error: VFR_RT_TEXT.poolsUnreadable }
  const shortfalls = vfrRtShortfalls(pools)
  if (shortfalls.length > 0) {
    const texts = shortfalls.map((s) => s.text).join(' ')
    return { ok: false, error: `Cannot turn on exam mode. ${texts}` }
  }
  return { ok: true, total: pools.total }
}

/** Returns a failure result when the config cannot be enabled, null when ready. */
export async function checkEnableReadiness(
  supabase: AdminClient,
  organizationId: string,
  subjectId: string,
): Promise<ActionResult | null> {
  const { data: config, error: configErr } = await supabase
    .from('exam_configs')
    .select('id, total_questions, parts_config')
    .eq('organization_id', organizationId)
    .eq('subject_id', subjectId)
    .is('deleted_at', null)
    .maybeSingle()

  if (configErr) {
    console.error('[toggleExamConfig] Config read error:', configErr.message)
    return { success: false, error: 'Failed to check exam configuration' }
  }
  if (!config) {
    return { success: false, error: 'Configure exam parameters before enabling' }
  }
  const subject = await getSubjectCode(supabase, subjectId)
  if (!subject.ok) return { success: false, error: 'Failed to check exam configuration' }
  if (subject.code === VFR_RT_SUBJECT_CODE) {
    const rt = await checkVfrRtReadiness(supabase, {
      organizationId,
      subjectId,
      partsConfig: config.parts_config,
    })
    return rt.ok ? null : { success: false, error: rt.error }
  }
  return checkDistributionTotal(supabase, config)
}
