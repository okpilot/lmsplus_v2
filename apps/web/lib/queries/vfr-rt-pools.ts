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

type Read<T> = { ok: true; value: T } | { ok: false; message: string }

// Question types per part, as start_vfr_rt_exam_session draws them.
const P1_TYPES = ['short_answer']
const P2_TYPES = ['dialog_fill']
const P3_TYPES = ['multiple_choice', 'ordering', 'diagram_label']

type CountFilter = { organizationId: string; subjectId: string; topicId: string; types: string[] }

async function countQuestions(
  supabase: SupabaseClient,
  filter: CountFilter,
  subtopicId?: string,
): Promise<Read<number>> {
  let query = supabase
    .from('questions')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', filter.organizationId)
    .eq('subject_id', filter.subjectId)
    .eq('topic_id', filter.topicId)
    .eq('status', 'active')
    .is('deleted_at', null)
    .in('question_type', filter.types)
  if (subtopicId) query = query.eq('subtopic_id', subtopicId)
  const { count, error } = await query
  return error ? { ok: false, message: error.message } : { ok: true, value: count ?? 0 }
}

type TopicIds = { p1: string | null; p2: string | null; p3: string | null }

async function readTopicIds(supabase: SupabaseClient, target: PoolTarget): Promise<Read<TopicIds>> {
  const { parts, subjectId } = target
  const codes = [parts.p1.topicCode, parts.p2.topicCode, parts.p3TopicCode]
  const { data, error } = await supabase
    .from('easa_topics')
    .select('id, code')
    .eq('subject_id', subjectId)
    .in('code', codes)
    .is('deleted_at', null)
  if (error) return { ok: false, message: error.message }
  const idOf = (code: string) => data?.find((t) => t.code === code)?.id ?? null
  const value = {
    p1: idOf(parts.p1.topicCode),
    p2: idOf(parts.p2.topicCode),
    p3: idOf(parts.p3TopicCode),
  }
  return { ok: true, value }
}

type SubtopicRow = { id: string; code: string; name: string }

async function readSubtopics(
  supabase: SupabaseClient,
  p3TopicId: string | null,
): Promise<Read<SubtopicRow[]>> {
  if (!p3TopicId) return { ok: true, value: [] }
  const { data, error } = await supabase
    .from('easa_subtopics')
    .select('id, code, name')
    .eq('topic_id', p3TopicId)
    .is('deleted_at', null)
    .order('sort_order')
    .order('code')
  return error ? { ok: false, message: error.message } : { ok: true, value: data ?? [] }
}

type Haves = { h1: number; h2: number; subHave: number[] }

async function readHaves(
  supabase: SupabaseClient,
  target: PoolTarget,
  topics: { ids: TopicIds; subs: SubtopicRow[] },
): Promise<Read<Haves>> {
  const { ids, subs } = topics
  const base = { organizationId: target.organizationId, subjectId: target.subjectId }
  const countPart = (topicId: string | null, types: string[]) =>
    topicId
      ? countQuestions(supabase, { ...base, topicId, types })
      : Promise.resolve<Read<number>>({ ok: true, value: 0 })
  const results = await Promise.all([
    countPart(ids.p1, P1_TYPES),
    countPart(ids.p2, P2_TYPES),
    ...subs.map((s) =>
      ids.p3
        ? countQuestions(supabase, { ...base, topicId: ids.p3, types: P3_TYPES }, s.id)
        : Promise.resolve<Read<number>>({ ok: true, value: 0 }),
    ),
  ])
  const counts: number[] = []
  for (const r of results) {
    if (!r.ok) return r
    counts.push(r.value)
  }
  const [h1 = 0, h2 = 0, ...subHave] = counts
  return { ok: true, value: { h1, h2, subHave } }
}

/**
 * Pool sizes the VFR RT start RPC draws from, for one organisation. Null when a read fails
 * (logged once).
 */
export async function getVfrRtPools(
  supabase: SupabaseClient,
  target: PoolTarget,
): Promise<VfrRtPools | null> {
  const { parts } = target
  const ids = await readTopicIds(supabase, target)
  if (!ids.ok) return failed('topic read', ids.message)
  const subsRead = await readSubtopics(supabase, ids.value.p3)
  if (!subsRead.ok) return failed('subtopic read', subsRead.message)
  const subs = subsRead.value
  const haves = await readHaves(supabase, target, { ids: ids.value, subs })
  if (!haves.ok) return failed('question count', haves.message)
  const { h1, h2, subHave } = haves.value

  return {
    total: parts.p1.need + parts.p2.need + VFR_RT_P3_PER_SUBTOPIC * subs.length,
    p1: {
      topicCode: parts.p1.topicCode,
      found: ids.value.p1 !== null,
      need: parts.p1.need,
      have: h1,
    },
    p2: {
      topicCode: parts.p2.topicCode,
      found: ids.value.p2 !== null,
      need: parts.p2.need,
      have: h2,
    },
    p3: {
      topicCode: parts.p3TopicCode,
      found: ids.value.p3 !== null,
      subtopics: subs.map((s, i) => ({
        code: s.code,
        name: s.name,
        need: VFR_RT_P3_PER_SUBTOPIC,
        have: subHave[i] ?? 0,
      })),
    },
  }
}

function failed(what: string, message: string): null {
  console.error(`[getVfrRtPools] ${what} read error:`, message)
  return null
}

export function vfrRtPartLine(part: 1 | 2, pool: PartPool): string {
  return `Part ${part} (${pool.topicCode}): ${pool.have} questions, ${pool.need} needed.`
}

export function vfrRtSubtopicLine(s: SubtopicPool): string {
  return `Part 3, ${s.code} ${s.name}: ${s.have} questions, ${s.need} needed.`
}

export type VfrRtShortfall = { kind: 'missing' | 'short' | 'noSubtopics'; text: string }

function partShortfall(part: 1 | 2, pool: PartPool): VfrRtShortfall[] {
  if (!pool.found) {
    return [{ kind: 'missing', text: `Topic ${pool.topicCode} for Part ${part} is missing.` }]
  }
  return pool.have < pool.need
    ? [{ kind: 'short', text: `Short: ${vfrRtPartLine(part, pool)}` }]
    : []
}

/** Every pool that stops the exam from starting; empty when all pools are full. */
export function vfrRtShortfalls(pools: VfrRtPools): VfrRtShortfall[] {
  const { p3 } = pools
  let p3Lines: VfrRtShortfall[]
  if (!p3.found) {
    p3Lines = [{ kind: 'missing', text: `Topic ${p3.topicCode} for Part 3 is missing.` }]
  } else if (p3.subtopics.length === 0) {
    const text = `Part 3 (${p3.topicCode}) has no sub-topics. Add at least one.`
    p3Lines = [{ kind: 'noSubtopics', text }]
  } else {
    p3Lines = p3.subtopics
      .filter((s) => s.have < s.need)
      .map((s) => ({ kind: 'short', text: `Short: ${vfrRtSubtopicLine(s)}` }))
  }
  return [...partShortfall(1, pools.p1), ...partShortfall(2, pools.p2), ...p3Lines]
}
