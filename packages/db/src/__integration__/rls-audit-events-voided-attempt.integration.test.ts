// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { DEVICE, secondsAgo, WRONG_MC } from './finish-fixture'
import { fixtureSuffix } from './fixture-suffix'
import { seedQuestions, seedReferenceData } from './seed'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

/**
 * A student reads no score, correct count or pass result of a voided attempt in the own event log
 * (R-ASSESS-04, R-ASSESS-08). Staff and the service role read everything; nothing is deleted.
 */
const admin = getAdminClient()
const suffix = fixtureSuffix()
const PW = 'test-pass-123'
const TIME_LIMIT = 1800
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>
type Row = Record<string, unknown>
type Res = { data: unknown; error: { message: string } | null }
type Student = { id: string; client: Client }
type Ending = 'finish' | 'complete_overdue' | 'settle'
type EventRow = { id: string; event_type: string; metadata: Row }

function must<T = Row>(r: Res, label: string): T {
  expect(r.error, label).toBeNull()
  expect(r.data, label).not.toBeNull()
  return r.data as T
}

const hasResult = (e: EventRow) => 'score' in e.metadata

describe('own event log of a voided attempt', () => {
  let org = ''
  let adminId = ''
  let adminClient: Client
  let subjectId = ''
  let questionIds: string[] = []
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  const userIds: string[] = []
  let n = 0

  async function mkStudent(): Promise<Student> {
    const email = `ev-s${++n}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId: org, email, password: PW, role: 'student' })
    userIds.push(id)
    return { id, client: await getAuthenticatedClient({ email, password: PW }) }
  }

  /** The events of one attempt as the given client reads them. */
  async function eventsOf(c: Client, session: string): Promise<EventRow[]> {
    const r = await c
      .from('audit_events')
      .select('id, event_type, metadata')
      .eq('resource_id', session)
    return must<EventRow[]>(r as Res, 'events read')
  }

  async function eventById(c: Client, id: string): Promise<EventRow[]> {
    const r = await c.from('audit_events').select('id, event_type, metadata').eq('id', id)
    return must<EventRow[]>(r as Res, 'event read by id')
  }

  async function wholeRow(id: string): Promise<Row> {
    return must(await admin.from('audit_events').select('*').eq('id', id).single(), 'whole row')
  }

  async function scoredCount(c: Client, session: string): Promise<number | null> {
    const r = await c
      .from('audit_events')
      .select('*', { count: 'exact', head: true })
      .eq('resource_id', session)
      .not('metadata->>score', 'is', null)
    expect(r.error, 'scored count').toBeNull()
    return r.count
  }

  /** A real attempt: open sitting, admitted entry, code, start, answers, and one of the three ends. */
  async function takeExam(
    s: Student,
    ending: Ending,
    answer: unknown = { selected_option_id: 'b' },
  ) {
    const now = new Date().toISOString()
    const sitting = must<{ id: string }>(
      await admin
        .from('exam_sittings')
        .insert({
          organization_id: org,
          scheduled_at: now,
          started_at: now,
          started_by: adminId,
          mode: 'remote',
          invigilator_id: adminId,
          created_by: adminId,
        })
        .select('id')
        .single(),
      'sitting',
    ).id
    must(
      await admin
        .from('exam_sitting_candidates')
        .insert({ organization_id: org, sitting_id: sitting, user_id: s.id })
        .select('id')
        .single(),
      'candidate',
    )
    const entry = must<{ id: string }>(
      await admin
        .from('exam_sitting_entries')
        .insert({
          organization_id: org,
          sitting_id: sitting,
          user_id: s.id,
          subject_id: subjectId,
          id_checked_at: now,
          id_checked_by: adminId,
          admitted_at: now,
          admitted_by: adminId,
        })
        .select('id')
        .single(),
      'entry',
    ).id
    const code = `EV${suffix}${++n}`.slice(0, 30)
    must(
      await admin
        .from('internal_exam_codes')
        .insert({
          code,
          subject_id: subjectId,
          student_id: s.id,
          issued_by: adminId,
          organization_id: org,
          sitting_entry_id: entry,
          expires_at: new Date(Date.now() + 7_200_000).toISOString(),
        })
        .select('id')
        .single(),
      'code',
    )
    const started = await s.client.rpc('start_internal_exam_session', {
      p_code: code,
      p_declaration_version: 'remote-v1',
    })
    expect(started.error, 'start').toBeNull()
    const session = must<{ id: string }>(
      await admin
        .from('quiz_sessions')
        .select('id')
        .eq('student_id', s.id)
        .is('ended_at', null)
        .single(),
      'started session',
    ).id
    for (const q of questionIds) {
      const saved = await s.client.rpc('save_quiz_answer', {
        p_session_id: session,
        p_question_id: q,
        p_answer: answer,
        p_time_spent_ms: 1000,
        p_device_id: DEVICE,
      })
      expect(saved.error, 'save_quiz_answer').toBeNull()
    }
    if (ending === 'finish') {
      const r = await s.client.rpc('finish_quiz_session', {
        p_session_id: session,
        p_device_id: DEVICE,
      })
      expect(r.error, 'finish').toBeNull()
    } else {
      must(
        await admin
          .from('quiz_sessions')
          .update({ started_at: secondsAgo(TIME_LIMIT + 300) })
          .eq('id', session)
          .select('id')
          .single(),
        'backdate',
      )
      const r =
        ending === 'complete_overdue'
          ? await s.client.rpc('complete_overdue_exam_session', { p_session_id: session })
          : await adminClient.rpc('get_invigilation_sitting', { p_sitting_id: sitting })
      expect(r.error, ending).toBeNull()
    }
    const ended = must<{ ended_at: string | null }>(
      await admin.from('quiz_sessions').select('ended_at').eq('id', session).single(),
      'ended session',
    )
    expect(ended.ended_at, 'the attempt ended').not.toBeNull()
    return session
  }

  /** Ends a finished attempt as misconduct, which voids it (the real admin path). */
  async function voidAttempt(session: string) {
    const r = await adminClient.rpc('end_finished_attempt_misconduct', {
      p_session_id: session,
      p_text: 'Copied notes',
    })
    expect(r.error, 'void').toBeNull()
    const s = must<{ voided_at: string | null }>(
      await admin.from('quiz_sessions').select('voided_at').eq('id', session).single(),
      'voided session',
    )
    expect(s.voided_at, 'the attempt is voided').not.toBeNull()
  }

  type Snapshot = {
    student: Student
    session: string
    eventType: string
    resultId: string
    studentRead: EventRow[]
    adminRead: EventRow[]
    row: Row
    scored: number | null
  }

  async function snapshot(student: Student, session: string, eventType: string): Promise<Snapshot> {
    const stored = must<EventRow[]>(
      await admin
        .from('audit_events')
        .select('id, event_type, metadata')
        .eq('resource_id', session)
        .eq('event_type', eventType),
      'stored result event',
    ).filter(hasResult)
    expect(stored, `one ${eventType} event with a result`).toHaveLength(1)
    const resultId = (stored[0] as EventRow).id
    return {
      student,
      session,
      eventType,
      resultId,
      studentRead: await eventById(student.client, resultId),
      adminRead: await eventById(adminClient, resultId),
      row: await wholeRow(resultId),
      scored: await scoredCount(student.client, session),
    }
  }

  let completed: Snapshot
  let ownExpiry: Snapshot
  let settled: Snapshot
  let keptSession = ''
  let keptResultId = ''
  let startEventId = ''
  let noSessionEventId = ''

  beforeAll(async () => {
    org = await createTestOrg({ admin, name: `ev ${suffix}`, slug: `ev-${suffix}` })
    const email = `ev-adm-${suffix}@test.local`
    adminId = await createTestUser({ admin, orgId: org, email, password: PW, role: 'admin' })
    userIds.push(adminId)
    adminClient = await getAuthenticatedClient({ email, password: PW })
    refs = await seedReferenceData({
      admin,
      subjectCode: `EV${suffix}`,
      subjectName: `Ev ${suffix}`,
      topicCode: `EV${suffix}-01`,
      topicName: `Ev Topic ${suffix}`,
    })
    subjectId = refs.subjectId
    questionIds = (
      await seedQuestions({
        admin,
        orgId: org,
        createdBy: adminId,
        subjectId,
        topicId: refs.topicId,
        count: 2,
      })
    ).questionIds
    const cfg = must<{ id: string }>(
      await admin
        .from('exam_configs')
        .insert({
          organization_id: org,
          subject_id: subjectId,
          enabled: true,
          total_questions: 2,
          time_limit_seconds: TIME_LIMIT,
          pass_mark: 75,
        })
        .select('id')
        .single(),
      'exam_config',
    )
    const dist = await admin.from('exam_config_distributions').insert({
      exam_config_id: cfg.id,
      topic_id: refs.topicId,
      subtopic_id: null,
      question_count: 2,
    })
    expect(dist.error, 'distribution').toBeNull()

    const s = await mkStudent()
    // A failed attempt first: the student may sit the same subject again.
    keptSession = await takeExam(s, 'finish', WRONG_MC)
    const voidedSession = await takeExam(s, 'finish')
    const auth = await s.client.rpc('record_auth_event', {
      p_event_type: 'user.password_changed',
      p_resource_id: s.id,
    })
    expect(auth.error, 'record_auth_event').toBeNull()
    const s2 = await mkStudent()
    const expiredSession = await takeExam(s2, 'complete_overdue')
    const s3 = await mkStudent()
    const settledSession = await takeExam(s3, 'settle')

    completed = await snapshot(s, voidedSession, 'internal_exam.completed')
    ownExpiry = await snapshot(s2, expiredSession, 'internal_exam.expired')
    settled = await snapshot(s3, settledSession, 'internal_exam.expired')

    const kept = (await eventsOf(s.client, keptSession)).filter(hasResult)
    expect(kept, 'result event of the kept attempt').toHaveLength(1)
    keptResultId = (kept[0] as EventRow).id
    const start = (await eventsOf(s.client, voidedSession)).filter(
      (e) => e.event_type === 'internal_exam.started',
    )
    expect(start, 'start event of the voided attempt').toHaveLength(1)
    startEventId = (start[0] as EventRow).id
    const other = must<Array<{ id: string }>>(
      await s.client
        .from('audit_events')
        .select('id')
        .eq('actor_id', s.id)
        .eq('event_type', 'user.password_changed'),
      'event without a session',
    )
    expect(other).toHaveLength(1)
    noSessionEventId = (other[0] as { id: string }).id

    await voidAttempt(voidedSession)
    await voidAttempt(expiredSession)
    await voidAttempt(settledSession)
  }, 180_000)

  afterAll(async () => {
    await cleanupTestData({ admin, orgId: org, userIds })
    await cleanupReferenceData({ admin, refs: [refs] })
  }, 120_000)

  const resultOf = (metadata: Row) => ({
    score: metadata.score,
    correct_count: metadata.correct_count,
    passed: metadata.passed,
  })

  it('AC1: the student reads the result of a finished exam before the void and no such event after it', async () => {
    expect(completed.studentRead.map((e) => resultOf(e.metadata))).toEqual([
      { score: 100, correct_count: 2, passed: true },
    ])

    expect(await eventById(completed.student.client, completed.resultId)).toEqual([])
    const left = await eventsOf(completed.student.client, completed.session)
    expect(left.filter(hasResult)).toEqual([])
  })

  it('AC2: the student no longer reads the expiry event of an attempt the student completed after the deadline, once voided', async () => {
    expect(ownExpiry.studentRead.map((e) => resultOf(e.metadata))).toEqual([
      { score: 100, correct_count: 2, passed: true },
    ])

    expect(await eventById(ownExpiry.student.client, ownExpiry.resultId)).toEqual([])
  })

  it('AC2: the student no longer reads the expiry event of an attempt that a staff read settled, once voided', async () => {
    expect(settled.studentRead.map((e) => resultOf(e.metadata))).toEqual([
      { score: 100, correct_count: 2, passed: true },
    ])

    expect(await eventById(settled.student.client, settled.resultId)).toEqual([])
  })

  it('AC3: the student still reads the start event of the voided attempt', async () => {
    const read = await eventById(completed.student.client, startEventId)
    expect(read.map((e) => e.event_type)).toEqual(['internal_exam.started'])
  })

  it('AC3: the student still reads the result of another attempt that is not voided', async () => {
    const read = await eventById(completed.student.client, keptResultId)
    expect(read.map((e) => resultOf(e.metadata))).toEqual([
      { score: 0, correct_count: 0, passed: false },
    ])
  })

  it('AC3: the student still reads an own event that belongs to no attempt', async () => {
    const read = await eventById(completed.student.client, noSessionEventId)
    expect(read.map((e) => e.event_type)).toEqual(['user.password_changed'])
  })

  it.each([
    { key: 'score', value: 100 },
    { key: 'correct_count', value: 2 },
    { key: 'passed', value: true },
  ])(
    'the student reads no own event of the voided attempt that has only $key, and reads the same event of another attempt',
    async ({ key, value }) => {
      const metadata = { [key]: value }
      const addEvent = async (session: string) =>
        must<{ id: string }>(
          await admin
            .from('audit_events')
            .insert({
              organization_id: org,
              actor_id: completed.student.id,
              actor_role: 'student',
              event_type: 'internal_exam.completed',
              resource_type: 'quiz_session',
              resource_id: session,
              metadata,
            })
            .select('id')
            .single(),
          'added event',
        ).id
      const voidedEvent = await addEvent(completed.session)
      const keptEvent = await addEvent(keptSession)

      expect((await eventById(admin, voidedEvent)).map((e) => e.metadata)).toEqual([metadata])
      expect(await eventById(completed.student.client, voidedEvent)).toEqual([])
      const kept = await eventById(completed.student.client, keptEvent)
      expect(kept.map((e) => e.metadata)).toEqual([metadata])
    },
  )

  it('AC4: an administrator of the organisation reads the event with its result before and after the void', async () => {
    for (const snap of [completed, ownExpiry, settled]) {
      expect(snap.adminRead, snap.eventType).toHaveLength(1)
      expect(resultOf((snap.adminRead[0] as EventRow).metadata)).toEqual({
        score: 100,
        correct_count: 2,
        passed: true,
      })
      expect(await eventById(adminClient, snap.resultId), snap.eventType).toEqual(snap.adminRead)
    }
  })

  it('AC5: the stored event is unchanged by the void', async () => {
    for (const snap of [completed, ownExpiry, settled]) {
      expect(await wholeRow(snap.resultId), snap.eventType).toEqual(snap.row)
    }
  })

  it('AC7: a count of the attempt events filtered on the score is 1 before the void and 0 after it', async () => {
    expect(completed.scored).toBe(1)

    expect(await scoredCount(completed.student.client, completed.session)).toBe(0)
  })

  it('AC1: the student does not read the event when the voided attempt also has deleted_at set', async () => {
    const at = new Date().toISOString()
    const del = await admin
      .from('quiz_sessions')
      .update({ deleted_at: at })
      .eq('id', settled.session)
      .select('id')
    expect(del.data).toEqual([{ id: settled.session }])

    expect(settled.studentRead).toHaveLength(1)
    expect(await eventById(settled.student.client, settled.resultId)).toEqual([])
  })
})
