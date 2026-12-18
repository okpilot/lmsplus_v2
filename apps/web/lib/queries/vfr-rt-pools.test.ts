import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getVfrRtPools, type VfrRtPools, vfrRtShortfalls } from './vfr-rt-pools'

type Call = [method: string, ...args: unknown[]]
type Err = { message: string }

const ORG = 'org-1'
const SUBJECT = 'subj-rt'
const PARTS = {
  p1: { topicCode: 'P1_ACRONYMS', need: 8 },
  p2: { topicCode: 'P2_DIALOG', need: 9 },
  p3TopicCode: 'P3_MC',
}
const TOPICS = [
  { id: 't1', code: 'P1_ACRONYMS' },
  { id: 't2', code: 'P2_DIALOG' },
  { id: 't3', code: 'P3_MC' },
]
const SUBTOPICS = [
  { id: 's-num', code: 'P3_NUMBERS', name: 'Numbers' },
  { id: 's-emg', code: 'P3_EMERGENCY', name: 'Emergency' },
]

type World = {
  topics?: { id: string; code: string }[]
  subtopics?: { id: string; code: string; name: string }[]
  // key: `${topicId}` or `${topicId}/${subtopicId}`
  counts?: Record<string, number>
  failTable?: string
}

function eqValue(calls: Call[], column: string): unknown {
  return calls.find((c) => c[0] === 'eq' && c[1] === column)?.[2]
}

function resolveFor(table: string, calls: Call[], world: World, single: boolean) {
  const error: Err | null = world.failTable === table ? { message: 'boom' } : null
  if (table === 'easa_topics') {
    const codeEq = eqValue(calls, 'code')
    const codeIn = calls.find((c) => c[0] === 'in' && c[1] === 'code')?.[2] as string[] | undefined
    const rows = (world.topics ?? TOPICS).filter((t) =>
      codeEq !== undefined ? t.code === codeEq : (codeIn ?? []).includes(t.code),
    )
    return { data: single ? (rows[0] ?? null) : rows, error, count: null }
  }
  if (table === 'easa_subtopics') {
    return { data: world.subtopics ?? SUBTOPICS, error, count: null }
  }
  const topicId = eqValue(calls, 'topic_id') as string
  const sub = eqValue(calls, 'subtopic_id') as string | undefined
  const key = sub ? `${topicId}/${sub}` : topicId
  return { data: null, error, count: world.counts?.[key] ?? 0 }
}

function makeClient(world: World) {
  const perTable: Record<string, Call[][]> = {}
  const from = vi.fn((table: string) => {
    const calls: Call[] = []
    perTable[table] = [...(perTable[table] ?? []), calls]
    const proxy: unknown = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === 'then') {
            return (resolve: (v: unknown) => void) =>
              resolve(resolveFor(table, calls, world, false))
          }
          if (prop === 'maybeSingle' || prop === 'single') {
            return () => Promise.resolve(resolveFor(table, calls, world, true))
          }
          return (...args: unknown[]) => {
            calls.push([String(prop), ...args])
            return proxy
          }
        },
      },
    )
    return proxy
  })
  return { client: { from } as never, perTable }
}

function hasFilter(calls: Call[], column: string, value: string): boolean {
  return calls.some(
    (c) =>
      (c[0] === 'eq' && c[1] === column && c[2] === value) ||
      (c[0] === 'in' && c[1] === column && Array.isArray(c[2]) && c[2].includes(value)),
  )
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('getVfrRtPools', () => {
  it('counts the question pool per part and per Part 3 subtopic', async () => {
    const { client } = makeClient({
      counts: { t1: 5, t2: 9, 't3/s-num': 2, 't3/s-emg': 1 },
    })
    const pools = await getVfrRtPools(client, {
      organizationId: ORG,
      subjectId: SUBJECT,
      parts: PARTS,
    })
    expect(pools).toEqual({
      total: 8 + 9 + 2 * 2,
      p1: { topicCode: 'P1_ACRONYMS', found: true, need: 8, have: 5 },
      p2: { topicCode: 'P2_DIALOG', found: true, need: 9, have: 9 },
      p3: {
        topicCode: 'P3_MC',
        found: true,
        subtopics: [
          { code: 'P3_NUMBERS', name: 'Numbers', need: 2, have: 2 },
          { code: 'P3_EMERGENCY', name: 'Emergency', need: 2, have: 1 },
        ],
      },
    })
  })

  it('derives the total from the configured part sizes and the live subtopic count', async () => {
    const { client } = makeClient({
      subtopics: [SUBTOPICS[0] as (typeof SUBTOPICS)[number]],
      counts: { t1: 20, t2: 12, 't3/s-num': 2 },
    })
    const pools = await getVfrRtPools(client, {
      organizationId: ORG,
      subjectId: SUBJECT,
      parts: {
        ...PARTS,
        p1: { topicCode: 'P1_ACRONYMS', need: 20 },
        p2: { topicCode: 'P2_DIALOG', need: 12 },
      },
    })
    expect(pools?.total).toBe(20 + 12 + 2 * 1)
  })

  it('filters every question count by organisation, status, deletion and question type', async () => {
    const { client, perTable } = makeClient({ counts: { t1: 8, t2: 9 } })
    await getVfrRtPools(client, { organizationId: ORG, subjectId: SUBJECT, parts: PARTS })
    const questionQueries = perTable.questions ?? []
    expect(questionQueries).toHaveLength(2 + SUBTOPICS.length)
    for (const calls of questionQueries) {
      expect(hasFilter(calls, 'organization_id', ORG)).toBe(true)
      expect(hasFilter(calls, 'status', 'active')).toBe(true)
      expect(calls).toContainEqual(['is', 'deleted_at', null])
    }
    const types = (topicId: string) =>
      questionQueries.filter((calls) => hasFilter(calls, 'topic_id', topicId))
    expect(types('t1').every((calls) => hasFilter(calls, 'question_type', 'short_answer'))).toBe(
      true,
    )
    expect(types('t2').every((calls) => hasFilter(calls, 'question_type', 'dialog_fill'))).toBe(
      true,
    )
    for (const type of ['multiple_choice', 'ordering', 'diagram_label']) {
      expect(types('t3').every((calls) => hasFilter(calls, 'question_type', type))).toBe(true)
    }
    expect(types('t1')).toHaveLength(1)
    expect(types('t3')).toHaveLength(SUBTOPICS.length)
  })

  it('reports a missing topic as not found with no pool', async () => {
    const { client } = makeClient({ topics: [TOPICS[1], TOPICS[2]] as never })
    const pools = await getVfrRtPools(client, {
      organizationId: ORG,
      subjectId: SUBJECT,
      parts: PARTS,
    })
    expect(pools?.p1).toEqual({ topicCode: 'P1_ACRONYMS', found: false, need: 8, have: 0 })
  })

  it.each(['easa_topics', 'easa_subtopics', 'questions'])(
    'returns null and logs when the %s read fails',
    async (failTable) => {
      const { client } = makeClient({ failTable, counts: { t1: 8 } })
      const pools = await getVfrRtPools(client, {
        organizationId: ORG,
        subjectId: SUBJECT,
        parts: PARTS,
      })
      expect(pools).toBeNull()
      expect(console.error).toHaveBeenCalledTimes(1)
      expect(console.error).toHaveBeenCalledWith(expect.any(String), 'boom')
    },
  )
})

function full(): VfrRtPools {
  return {
    total: 21,
    p1: { topicCode: 'P1_ACRONYMS', found: true, need: 8, have: 8 },
    p2: { topicCode: 'P2_DIALOG', found: true, need: 9, have: 9 },
    p3: {
      topicCode: 'P3_MC',
      found: true,
      subtopics: [
        { code: 'P3_NUMBERS', name: 'Numbers', need: 2, have: 2 },
        { code: 'P3_EMERGENCY', name: 'Emergency', need: 2, have: 2 },
      ],
    },
  }
}

const texts = (pools: VfrRtPools) => vfrRtShortfalls(pools).map((s) => s.text)

describe('vfrRtShortfalls', () => {
  it('returns nothing when every pool is full', () => {
    expect(vfrRtShortfalls(full())).toEqual([])
  })

  it('tags each shortfall with its kind', () => {
    const short = full()
    short.p1.have = 1
    expect(vfrRtShortfalls(short).map((s) => s.kind)).toEqual(['short'])
    const missing = full()
    missing.p2 = { topicCode: 'P2_Q', found: false, need: 9, have: 0 }
    expect(vfrRtShortfalls(missing).map((s) => s.kind)).toEqual(['missing'])
    const none = full()
    none.p3.subtopics = []
    expect(vfrRtShortfalls(none).map((s) => s.kind)).toEqual(['noSubtopics'])
  })

  it.each([
    [5, 'Short: Part 1 (P1_ACRONYMS): 5 questions, 8 needed.'],
    [0, 'Short: Part 1 (P1_ACRONYMS): 0 questions, 8 needed.'],
  ])('names the Part 1 pool when it holds %i questions', (have, line) => {
    const pools = full()
    pools.p1.have = have
    expect(texts(pools)).toEqual([line])
  })

  it.each([
    [3, 12, 'Short: Part 2 (P2_X): 3 questions, 12 needed.'],
    [8, 9, 'Short: Part 2 (P2_X): 8 questions, 9 needed.'],
  ])('names the Part 2 pool holding %i of %i', (have, need, line) => {
    const pools = full()
    pools.p2 = { topicCode: 'P2_X', found: true, need, have }
    expect(texts(pools)).toEqual([line])
  })

  it('names a Part 3 subtopic with fewer than two questions', () => {
    const pools = full()
    ;(pools.p3.subtopics[1] as { have: number }).have = 1
    expect(texts(pools)).toEqual(['Short: Part 3, P3_EMERGENCY Emergency: 1 questions, 2 needed.'])
    ;(pools.p3.subtopics[0] as { have: number }).have = 0
    expect(texts(pools)).toEqual([
      'Short: Part 3, P3_NUMBERS Numbers: 0 questions, 2 needed.',
      'Short: Part 3, P3_EMERGENCY Emergency: 1 questions, 2 needed.',
    ])
  })

  it('reports a Part 3 topic with no sub-topics', () => {
    const pools = full()
    pools.p3.subtopics = []
    expect(texts(pools)).toEqual(['Part 3 (P3_MC) has no sub-topics. Add at least one.'])
  })

  it('reports a missing topic', () => {
    const pools = full()
    pools.p1 = { topicCode: 'P1_ACRONYMS', found: false, need: 8, have: 0 }
    expect(texts(pools)).toEqual(['Topic P1_ACRONYMS for Part 1 is missing.'])
    const pools2 = full()
    pools2.p2 = { topicCode: 'P2_Q', found: false, need: 9, have: 0 }
    expect(texts(pools2)).toEqual(['Topic P2_Q for Part 2 is missing.'])
  })
})
