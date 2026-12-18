import type { createServerSupabaseClient } from '@repo/db/server'
import { VFR_RT_P3_PER_SUBTOPIC, type VfrRtParts } from '@/lib/vfr-rt/parts-config'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

type PartPool = { topicCode: string; found: boolean; need: number; have: number }
type SubtopicPool = { code: string; name: string; need: number; have: number }

export type VfrRtPools = {
  total: number
  p1: PartPool
  p2: PartPool
  p3: { topicCode: string; found: boolean; subtopics: SubtopicPool[] }
}

type PoolTarget = { organizationId: string; subjectId: string; parts: VfrRtParts }

// Question types per part, as start_vfr_rt_exam_session draws them.
const P1_TYPES = ['short_answer']
const P2_TYPES = ['dialog_fill']
const P3_TYPES = ['multiple_choice', 'ordering', 'diagram_label']

type CountFilter = { organizationId: string; subjectId: string; topicId: string; types: string[] }

async function countQuestions(
  supabase: SupabaseClient,
  filter: CountFilter,
  subtopicId?: string,
): Promise<number | null> {
  let query = supabase
    .from('questions')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', filter.organizationId)
    .eq('subject_id', filter.subjectId)
    .eq('topic_id', filter.topicId)
    .eq('status', 'active')
    .is('deleted_at', null)
    .in('question_type', filter.types as never)
  if (subtopicId) query = query.eq('subtopic_id', subtopicId)
  const { count, error } = await query
  return error ? null : (count ?? 0)
}

async function readTopicIds(supabase: SupabaseClient, target: PoolTarget) {
  const { parts, subjectId } = target
  const codes = [parts.p1.topicCode, parts.p2.topicCode, parts.p3TopicCode]
  const { data, error } = await supabase
    .from('easa_topics')
    .select('id, code')
    .eq('subject_id', subjectId)
    .in('code', codes)
    .is('deleted_at', null)
  if (error) return null
  const idOf = (code: string) => data?.find((t) => t.code === code)?.id ?? null
  return { p1: idOf(parts.p1.topicCode), p2: idOf(parts.p2.topicCode), p3: idOf(parts.p3TopicCode) }
}

async function readSubtopics(supabase: SupabaseClient, p3TopicId: string | null) {
  if (!p3TopicId) return []
  const { data, error } = await supabase
    .from('easa_subtopics')
    .select('id, code, name')
    .eq('topic_id', p3TopicId)
    .is('deleted_at', null)
    .order('sort_order')
    .order('code')
  return error ? null : (data ?? [])
}

/**
 * Pool sizes the VFR RT start RPC draws from, for one organisation. Null when a read fails
 * (logged once).
 */
export async function getVfrRtPools(
  supabase: SupabaseClient,
  target: PoolTarget,
): Promise<VfrRtPools | null> {
  const { organizationId, subjectId, parts } = target
  const ids = await readTopicIds(supabase, target)
  const subs = ids ? await readSubtopics(supabase, ids.p3) : null
  if (!ids || !subs) return failed('topic or subtopic read')

  const base = { organizationId, subjectId }
  const countPart = (topicId: string | null, types: string[]) =>
    topicId ? countQuestions(supabase, { ...base, topicId, types }) : Promise.resolve(0)
  const [h1, h2, ...subHave] = await Promise.all([
    countPart(ids.p1, P1_TYPES),
    countPart(ids.p2, P2_TYPES),
    ...subs.map((s) =>
      ids.p3
        ? countQuestions(supabase, { ...base, topicId: ids.p3, types: P3_TYPES }, s.id)
        : Promise.resolve(0),
    ),
  ])
  if (h1 === null || h2 === null || subHave.includes(null)) return failed('question count')

  return {
    total: parts.p1.need + parts.p2.need + VFR_RT_P3_PER_SUBTOPIC * subs.length,
    p1: { topicCode: parts.p1.topicCode, found: ids.p1 !== null, need: parts.p1.need, have: h1 },
    p2: { topicCode: parts.p2.topicCode, found: ids.p2 !== null, need: parts.p2.need, have: h2 },
    p3: {
      topicCode: parts.p3TopicCode,
      found: ids.p3 !== null,
      subtopics: subs.map((s, i) => ({
        code: s.code,
        name: s.name,
        need: VFR_RT_P3_PER_SUBTOPIC,
        have: subHave[i] ?? 0,
      })),
    },
  }
}

function failed(what: string): null {
  console.error(`[getVfrRtPools] ${what} read error`)
  return null
}

export function vfrRtPartLine(part: 1 | 2, pool: PartPool): string {
  return `Part ${part} (${pool.topicCode}): ${pool.have} questions, ${pool.need} needed.`
}

export function vfrRtSubtopicLine(s: SubtopicPool): string {
  return `Part 3, ${s.code} ${s.name}: ${s.have} questions, ${s.need} needed.`
}

function partShortfall(part: 1 | 2, pool: PartPool): string[] {
  if (!pool.found) return [`Topic ${pool.topicCode} for Part ${part} is missing.`]
  return pool.have < pool.need ? [`Short: ${vfrRtPartLine(part, pool)}`] : []
}

/** Texts for every pool that stops the exam from starting; empty when all pools are full. */
export function vfrRtShortfalls(pools: VfrRtPools): string[] {
  const { p3 } = pools
  const p3Lines = !p3.found
    ? [`Topic ${p3.topicCode} for Part 3 is missing.`]
    : p3.subtopics.length === 0
      ? [`Part 3 (${p3.topicCode}) has no sub-topics. Add at least one.`]
      : p3.subtopics.filter((s) => s.have < s.need).map((s) => `Short: ${vfrRtSubtopicLine(s)}`)
  return [...partShortfall(1, pools.p1), ...partShortfall(2, pools.p2), ...p3Lines]
}
