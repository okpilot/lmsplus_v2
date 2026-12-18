export const VFR_RT_SUBJECT_CODE = 'RT'
export const VFR_RT_TIME_LIMIT_SECONDS = 1800
export const VFR_RT_PART_PASS_MARK = 75
// Part 3 draws this many questions per subtopic (start_vfr_rt_exam_session v_p3_per_sub).
export const VFR_RT_P3_PER_SUBTOPIC = 2

export const DEFAULT_PART1_COUNT = 8
export const DEFAULT_PART2_COUNT = 9
export const DEFAULT_PART1_TOPIC = 'P1_ACRONYMS'
export const DEFAULT_PART2_TOPIC = 'P2_DIALOG'
export const DEFAULT_PART3_TOPIC = 'P3_MC'

export type VfrRtParts = {
  p1: { topicCode: string; need: number }
  p2: { topicCode: string; need: number }
  p3TopicCode: string
}

type Parsed<T> = { ok: true; value: T } | { ok: false }

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function partField(config: unknown, part: string, field: string): unknown {
  if (!isRecord(config)) return undefined
  const p = config[part]
  return isRecord(p) ? p[field] : undefined
}

/** Absent/null → fallback. Present → positive integer (number or integer string) else not ok. */
export function parseCount(raw: unknown, fallback: number): Parsed<number> {
  if (raw === undefined || raw === null) return { ok: true, value: fallback }
  const n = typeof raw === 'string' && /^\s*\d+\s*$/.test(raw) ? Number(raw) : raw
  if (typeof n === 'number' && Number.isInteger(n) && n > 0) return { ok: true, value: n }
  return { ok: false }
}

/** Absent/null → fallback. Present → non-empty string else not ok. */
export function parseTopicCode(raw: unknown, fallback: string): Parsed<string> {
  if (raw === undefined || raw === null) return { ok: true, value: fallback }
  if (typeof raw === 'string' && raw.length > 0) return { ok: true, value: raw }
  return { ok: false }
}

export function readPartCount(parts: unknown, part: string, fallback: number): Parsed<number> {
  return parseCount(partField(parts, part, 'count'), fallback)
}

export function readPartTopic(parts: unknown, part: string, fallback: string): Parsed<string> {
  return parseTopicCode(partField(parts, part, 'topic_code'), fallback)
}

/** Part sizes and topic codes start_vfr_rt_exam_session reads from parts_config; null when invalid. */
export function resolveVfrRtParts(partsConfig: unknown): VfrRtParts | null {
  const c1 = readPartCount(partsConfig, 'part1', DEFAULT_PART1_COUNT)
  const c2 = readPartCount(partsConfig, 'part2', DEFAULT_PART2_COUNT)
  const t1 = readPartTopic(partsConfig, 'part1', DEFAULT_PART1_TOPIC)
  const t2 = readPartTopic(partsConfig, 'part2', DEFAULT_PART2_TOPIC)
  const t3 = readPartTopic(partsConfig, 'part3', DEFAULT_PART3_TOPIC)
  if (!c1.ok || !c2.ok || !t1.ok || !t2.ok || !t3.ok) return null
  return {
    p1: { topicCode: t1.value, need: c1.value },
    p2: { topicCode: t2.value, need: c2.value },
    p3TopicCode: t3.value,
  }
}
