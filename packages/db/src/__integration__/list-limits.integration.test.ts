import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData, clearActiveSessions } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { requireRpcResult } from './guards'
import {
  type ProgressFixture,
  progressRows,
  setupProgressFixture,
  startPractice,
} from './quiz-progress-fixture'
import { DIAGRAM_MAPPING, ORDER_ITEMS } from './quiz-progress-questions'
import { seedQuestions, seedReferenceData } from './seed'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

const PASSWORD = 'test-pass-123'
const DEVICE = '11111111-1111-4111-8111-111111111111'

type Refs = Awaited<ReturnType<typeof seedReferenceData>>

const times = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value)
/** A list of `count` ids with `real` as the last one; the others match nothing. */
const idsWith = (count: number, real: string) => [
  ...Array.from({ length: count - 1 }, () => randomUUID()),
  real,
]

/** Org + admin + student + one subject with a topic, a subtopic and three questions. */
async function setupScope(tag: string) {
  const admin = getAdminClient()
  const suffix = fixtureSuffix()
  const orgId = await createTestOrg({ admin, name: `${tag} ${suffix}`, slug: `${tag}-${suffix}` })
  const userIds: string[] = []
  const mk = async (role: 'admin' | 'student') => {
    const email = `${role}-${tag}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId, email, password: PASSWORD, role })
    userIds.push(id)
    return { id, client: await getAuthenticatedClient({ email, password: PASSWORD }) }
  }
  const adminUser = await mk('admin')
  const student = await mk('student')
  const refs: Refs = await seedReferenceData({
    admin,
    subjectCode: `${tag}${suffix}`,
    subjectName: `${tag} Subject ${suffix}`,
    topicCode: `${tag}${suffix}-01`,
    topicName: `${tag} Topic ${suffix}`,
    subtopicCode: `${tag}${suffix}-01-A`,
    subtopicName: `${tag} Subtopic ${suffix}`,
  })
  if (!refs.subtopicId) throw new Error('setupScope: no subtopic')
  const { questionIds } = await seedQuestions({
    admin,
    orgId,
    createdBy: adminUser.id,
    subjectId: refs.subjectId,
    topicId: refs.topicId,
    subtopicId: refs.subtopicId,
    count: 3,
  })
  return {
    admin,
    orgId,
    adminUser,
    student,
    refs,
    subtopicId: refs.subtopicId,
    questionIds,
    teardown: async () => {
      await cleanupTestData({ admin, orgId, userIds })
      await cleanupReferenceData({ admin, refs: [refs] })
    },
  }
}

type Scope = Awaited<ReturnType<typeof setupScope>>

describe('list maximums of the question pool and the start of a quiz', () => {
  let s: Scope

  beforeAll(async () => {
    s = await setupScope('LLP')
  })
  afterAll(async () => {
    await s?.teardown()
  })
  beforeEach(async () => {
    await clearActiveSessions({ admin: s.admin, orgId: s.orgId })
  })

  const args = (over: Record<string, unknown>) => ({
    p_subject_id: s.refs.subjectId,
    p_topic_ids: null,
    p_subtopic_ids: null,
    p_filters: [],
    ...over,
  })

  /** Number of questions that the function gives for these lists. */
  async function poolSize(fn: string, over: Record<string, unknown>): Promise<number> {
    const { data, error } = await s.student.client.rpc(fn, args(over))
    expect(error).toBeNull()
    expect(data).not.toBeNull()
    const rows = data as Array<{ n?: number | string }>
    return rows.reduce((sum, row) => sum + Number(row.n ?? 1), 0)
  }

  async function traces() {
    const sessions = await s.admin.from('quiz_sessions').select('id').eq('student_id', s.student.id)
    const events = await s.admin.from('audit_events').select('id').eq('actor_id', s.student.id)
    expect(sessions.error).toBeNull()
    expect(events.error).toBeNull()
    return { sessions: sessions.data?.length, events: events.data?.length }
  }

  describe.each(['_filtered_question_pool', 'get_filtered_question_counts'])('%s', (fn) => {
    it('gives rows for 500 topic ids and none for 501', async () => {
      expect(await poolSize(fn, { p_topic_ids: idsWith(500, s.refs.topicId) })).toBe(3)
      expect(await poolSize(fn, { p_topic_ids: idsWith(501, s.refs.topicId) })).toBe(0)
    })

    it('gives rows for 500 subtopic ids and none for 501', async () => {
      expect(await poolSize(fn, { p_subtopic_ids: idsWith(500, s.subtopicId) })).toBe(3)
      expect(await poolSize(fn, { p_subtopic_ids: idsWith(501, s.subtopicId) })).toBe(0)
    })

    it('gives rows for four filters and none for five', async () => {
      expect(await poolSize(fn, { p_filters: times(4, 'unseen') })).toBe(3)
      expect(await poolSize(fn, { p_filters: times(5, 'unseen') })).toBe(0)
    })
  })

  it('get_random_question_ids gives no id for 501 topic ids', async () => {
    const draw = (topicIds: string[]) =>
      poolSize('get_random_question_ids', { p_topic_ids: topicIds, p_count: 3 })
    expect(await draw([s.refs.topicId])).toBe(3)
    expect(await draw(idsWith(501, s.refs.topicId))).toBe(0)
  })

  describe.each([
    ['start_practice_quiz', 'question_ids'],
    ['start_discovery', 'questions'],
  ] as const)('%s', (fn, key) => {
    const start = (over: Record<string, unknown>) =>
      s.student.client.rpc(fn, args({ p_count: 3, ...over }))
    const drawn = (data: unknown) =>
      requireRpcResult<Record<string, unknown[]>>(data, fn)[key]?.length

    /** Proves that the real topic gives questions, then removes that session. */
    async function control() {
      const ok = await start({ p_topic_ids: [s.refs.topicId] })
      expect(ok.error).toBeNull()
      expect(drawn(ok.data)).toBe(3)
      await clearActiveSessions({ admin: s.admin, orgId: s.orgId })
    }

    it('gives an empty result and starts nothing for 501 topic ids', async () => {
      await control()
      const before = await traces()
      const { data, error } = await start({ p_topic_ids: idsWith(501, s.refs.topicId) })
      expect(error).toBeNull()
      expect(requireRpcResult<Record<string, unknown>>(data, fn)).toMatchObject({
        session_id: null,
        [key]: [],
      })
      expect(await traces()).toEqual(before)
    })

    it('refuses five filters and accepts four', async () => {
      await control()
      const before = await traces()
      const refused = await start({ p_filters: times(5, 'all') })
      expect(refused.error?.message).toBe('invalid_input')
      expect(await traces()).toEqual(before)

      const accepted = await start({ p_filters: times(4, 'all') })
      expect(accepted.error).toBeNull()
      expect(drawn(accepted.data)).toBe(3)
    })
  })

  describe('get_quiz_questions', () => {
    const read = (ids: string[] | null) =>
      s.student.client.rpc('get_quiz_questions', { p_question_ids: ids })

    it('refuses 501 ids and gives the question for 500', async () => {
      const real = s.questionIds[0]!
      const accepted = await read(idsWith(500, real))
      expect(accepted.error).toBeNull()
      expect(accepted.data).toHaveLength(1)

      const refused = await read(idsWith(501, real))
      expect(refused.error?.message).toBe('too_many_questions')
      expect(refused.data).toBeNull()
    })

    it.each([
      ['no list', null],
      ['an empty list', []],
    ])('gives no row and no error for %s', async (_label, ids) => {
      const { data, error } = await read(ids)
      expect(error).toBeNull()
      expect(data).toEqual([])
    })
  })
})

describe('list maximum of save_quiz_position', () => {
  let f: ProgressFixture

  beforeAll(async () => {
    f = await setupProgressFixture('llpos')
  })
  afterAll(async () => {
    await f?.teardown()
  })
  beforeEach(async () => {
    await clearActiveSessions({ admin: f.admin, orgId: f.orgId })
  })

  async function position(sessionId: string) {
    const { data, error } = await f.admin
      .from('quiz_sessions')
      .select('current_index, pinned_question_ids')
      .eq('id', sessionId)
      .single()
    expect(error).toBeNull()
    return data
  }

  it('refuses 501 pinned ids without a change and stores one pin for 500 equal ids', async () => {
    const sessionId = await startPractice(f, 'quick_quiz', f.mcIds.slice(0, 3))
    const pin = f.mcIds[0]!
    const save = (index: number, pins: string[]) =>
      f.student.rpc('save_quiz_position', {
        p_session_id: sessionId,
        p_current_index: index,
        p_pinned_question_ids: pins,
        p_device_id: DEVICE,
      })
    const before = await position(sessionId)

    const refused = await save(2, times(501, pin))
    expect(refused.error?.message).toBe('too_many_questions')
    expect(await position(sessionId)).toEqual(before)

    expect((await save(1, times(500, pin))).error).toBeNull()
    expect(await position(sessionId)).toEqual({ current_index: 1, pinned_question_ids: [pin] })
  })
})

const blanks = (count: number, index = 0) =>
  times(count, { blank_index: index, response_text: 'cleared' })
const orderIds = ORDER_ITEMS.map((item) => item.id)

describe('list maximums of an answer', () => {
  let f: ProgressFixture

  beforeAll(async () => {
    f = await setupProgressFixture('llans')
  })
  afterAll(async () => {
    await f?.teardown()
  })
  beforeEach(async () => {
    await clearActiveSessions({ admin: f.admin, orgId: f.orgId })
  })

  const lists = [
    {
      name: 'blanks',
      param: 'p_blank_answers',
      id: () => f.dialogId,
      right: blanks(1),
      list: (count: number): unknown[] => blanks(count),
    },
    {
      name: 'order items',
      param: 'p_order',
      id: () => f.orderingId,
      right: orderIds,
      list: (count: number): unknown[] => times(count, orderIds[0]),
    },
    {
      name: 'mapping pairs',
      param: 'p_mapping',
      id: () => f.diagramId,
      right: DIAGRAM_MAPPING,
      list: (count: number): unknown[] => times(count, DIAGRAM_MAPPING[0]),
    },
  ]
  const keyOf = { p_blank_answers: 'blanks', p_order: 'order', p_mapping: 'mapping' } as Record<
    string,
    string
  >

  const start = (questionId: string) => startPractice(f, 'quick_quiz', [questionId])
  const check = (sessionId: string, questionId: string, over: Record<string, unknown>) =>
    f.student.rpc('check_non_mc_answer', {
      p_question_id: questionId,
      p_session_id: sessionId,
      ...over,
    })
  const save = (sessionId: string, questionId: string, answer: unknown) =>
    f.student.rpc('save_quiz_answer', {
      p_session_id: sessionId,
      p_question_id: questionId,
      p_answer: answer,
      p_time_spent_ms: 1000,
      p_device_id: DEVICE,
    })

  describe.each(lists)('$name', ({ param, id, right, list }) => {
    it('check_non_mc_answer refuses 51 and stores nothing', async () => {
      const sessionId = await start(id())
      const { data, error } = await check(sessionId, id(), { [param]: list(51) })
      expect(error?.message).toBe('invalid_answer')
      expect(data).toBeNull()
      expect(await progressRows(f, sessionId)).toHaveLength(0)
    })

    it('check_non_mc_answer grades 50 and the right answer', async () => {
      const sessionId = await start(id())
      expect((await check(sessionId, id(), { [param]: list(50) })).error).toBeNull()
      const { data, error } = await check(sessionId, id(), { [param]: right })
      expect(error).toBeNull()
      expect(data).toMatchObject({ is_correct: true })
    })

    it('check_non_mc_answer keeps answer_type_mismatch for a value that is no list', async () => {
      const sessionId = await start(id())
      const { error } = await check(sessionId, id(), { [param]: 1 })
      expect(error?.message).toBe('answer_type_mismatch')
    })

    it('save_quiz_answer refuses 51 and stores 50', async () => {
      const sessionId = await start(id())
      const key = keyOf[param]!

      const refused = await save(sessionId, id(), { [key]: list(51) })
      expect(refused.error?.message).toBe('invalid_answer')
      expect(await progressRows(f, sessionId)).toHaveLength(0)

      expect((await save(sessionId, id(), { [key]: list(50) })).error).toBeNull()
      const rows = await progressRows(f, sessionId)
      expect(rows).toHaveLength(1)
      expect(rows[0]?.answer).toEqual({ [key]: list(50) })
    })
  })

  it('check_non_mc_answer refuses 51 blanks before it grades them', async () => {
    const sessionId = await start(f.dialogId)
    const { error } = await check(sessionId, f.dialogId, { p_blank_answers: blanks(51, 7) })
    expect(error?.message).toBe('invalid_answer')
  })

  describe('the size of an answer that is checked', () => {
    const longBlanks = (index: number) =>
      times(50, { blank_index: index, response_text: 'x'.repeat(3000) })

    it('refuses a short answer of 140,000 characters, stores nothing, and grades 500', async () => {
      const sessionId = await start(f.shortId)
      const refused = await check(sessionId, f.shortId, { p_response_text: 'x'.repeat(140_000) })
      expect(refused.error?.message).toBe('invalid_answer')
      expect(refused.data).toBeNull()
      expect(await progressRows(f, sessionId)).toHaveLength(0)

      const graded = await check(sessionId, f.shortId, { p_response_text: 'x'.repeat(500) })
      expect(graded.error).toBeNull()
      expect(graded.data).toMatchObject({ is_correct: false })
      expect(await progressRows(f, sessionId)).toHaveLength(1)
    })

    it('refuses 50 blanks of 3,000 characters each and stores nothing', async () => {
      const sessionId = await start(f.dialogId)
      const { data, error } = await check(sessionId, f.dialogId, {
        p_blank_answers: longBlanks(0),
      })
      expect(error?.message).toBe('invalid_answer')
      expect(data).toBeNull()
      expect(await progressRows(f, sessionId)).toHaveLength(0)
    })

    it('grades and stores a short answer whose stored form is exactly 131,072 bytes', async () => {
      const sessionId = await start(f.shortId)
      // {"response_text": "..."} adds 21 bytes to the text.
      const { data, error } = await check(sessionId, f.shortId, {
        p_response_text: 'x'.repeat(131_051),
      })
      expect(error).toBeNull()
      expect(data).toMatchObject({ is_correct: false })
      expect(await progressRows(f, sessionId)).toHaveLength(1)
    })

    it('refuses blanks for their size from 131,073 bytes and not at 131,072', async () => {
      const sessionId = await start(f.dialogId)
      // {"blanks": [{"blank_index": 7, "response_text": "..."}]} adds 53 bytes to the text.
      // Blank 7 does not exist, so an answer that reaches the grading is refused for its index.
      const send = (length: number) =>
        check(sessionId, f.dialogId, {
          p_blank_answers: [{ blank_index: 7, response_text: 'x'.repeat(length) }],
        })

      expect((await send(131_019)).error?.message).toBe('invalid_blank_index')
      expect((await send(131_020)).error?.message).toBe('invalid_answer')
      expect(await progressRows(f, sessionId)).toHaveLength(0)
    })

    it('refuses long blanks for their size before it grades them', async () => {
      const sessionId = await start(f.dialogId)
      const { error } = await check(sessionId, f.dialogId, { p_blank_answers: longBlanks(7) })
      expect(error?.message).toBe('invalid_answer')
      expect(await progressRows(f, sessionId)).toHaveLength(0)
    })
  })

  it('check_non_mc_answer refuses 51 mapping items that are no objects for their number', async () => {
    const sessionId = await start(f.diagramId)
    const { error } = await check(sessionId, f.diagramId, { p_mapping: times(51, 1) })
    expect(error?.message).toBe('invalid_answer')
    expect(await progressRows(f, sessionId)).toHaveLength(0)
  })

  it('save_quiz_answer refuses blanks that are no list', async () => {
    const sessionId = await start(f.dialogId)
    const { error } = await save(sessionId, f.dialogId, { blanks: 1 })
    expect(error?.message).toBe('invalid_answer')
    expect(await progressRows(f, sessionId)).toHaveLength(0)
  })
})

describe('list maximums of the admin functions', () => {
  let s: Scope
  let courseId: string

  beforeAll(async () => {
    s = await setupScope('LLA')
    const { data, error } = await s.admin.from('courses').select('id').eq('code', 'ATPL_A').single()
    if (error) throw new Error(`course lookup: ${error.message}`)
    courseId = data.id as string
  })
  afterAll(async () => {
    await s?.teardown()
  })

  async function enrolments(): Promise<string[]> {
    const { data, error } = await s.admin
      .from('course_enrolments')
      .select('course_id')
      .eq('user_id', s.student.id)
      .is('deleted_at', null)
    expect(error).toBeNull()
    return (data ?? []).map((row) => row.course_id as string).sort()
  }

  it('set_user_enrolments refuses 21 ids without a change and accepts 20', async () => {
    const enrol = (client: SupabaseClient, count: number) =>
      client.rpc('set_user_enrolments', {
        p_user_id: s.student.id,
        p_course_ids: times(count, courseId),
      })
    const before = await enrolments()
    expect(before).not.toHaveLength(0)

    const refused = await enrol(s.adminUser.client, 21)
    expect(refused.error?.message).toBe('invalid_input')
    expect(await enrolments()).toEqual(before)
    expect((await enrol(s.student.client, 21)).error?.message).toBe('not_admin')

    expect((await enrol(s.adminUser.client, 20)).error).toBeNull()
    expect(await enrolments()).toEqual([courseId])
  })

  async function distributions() {
    const { data, error } = await s.admin
      .from('exam_config_distributions')
      .select('question_count, exam_configs!inner(organization_id, subject_id)')
      .eq('exam_configs.organization_id', s.orgId)
      .eq('exam_configs.subject_id', s.refs.subjectId)
    expect(error).toBeNull()
    return (data ?? []).map((row) => row.question_count as number)
  }

  it('upsert_exam_config refuses 201 rows without a change and accepts 200', async () => {
    const upsert = (client: SupabaseClient, rows: number, questionCount = 1) =>
      client.rpc('upsert_exam_config', {
        p_subject_id: s.refs.subjectId,
        p_enabled: false,
        p_total_questions: rows * questionCount,
        p_time_limit_seconds: 1800,
        p_pass_mark: 75,
        p_distributions: times(rows, {
          topic_id: s.refs.topicId,
          subtopic_id: '',
          question_count: questionCount,
        }),
      })
    expect((await upsert(s.adminUser.client, 1, 7)).error).toBeNull()
    expect(await distributions()).toEqual([7])

    const refused = await upsert(s.adminUser.client, 201)
    expect(refused.error?.message).toBe('invalid_input')
    expect(await distributions()).toEqual([7])
    expect((await upsert(s.student.client, 201)).error?.message).toBe('admin access required')

    expect((await upsert(s.adminUser.client, 200)).error).toBeNull()
    expect(await distributions()).toHaveLength(200)
  })
})
