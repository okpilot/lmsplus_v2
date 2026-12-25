// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { DEVICE, RIGHT } from './finish-fixture'
import { fixtureSuffix } from './fixture-suffix'
import { psql } from './psql'
import { seedTypedQuestions, type TypedQuestionIds } from './quiz-progress-questions'
import { seedReferenceData } from './seed'
import {
  createTestOrg,
  createTestUser,
  getAdminClient,
  getAnonClient,
  getAuthenticatedClient,
} from './setup'

const admin = getAdminClient()
const PW = 'test-pass-123'
const BAD = '00000000-0000-4000-a000-0000000000ff'
const TECH = 'attempt_ended_technical'
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>
type Row = Record<string, unknown>
type Kind = 'misconduct' | 'technical'
type SittingState = 'scheduled' | 'open' | 'closed'

const must = <T = Row>(
  r: { data: unknown; error: { message: string } | null },
  label: string,
): T => {
  expect(r.error, label).toBeNull()
  expect(r.data, label).toEqual(expect.anything())
  return r.data as T
}

/** #1778 PR 3.16b: end_internal_attempt + quiz_sessions.end_reason columns + invigilation roster columns. */
describe('RPC: end_internal_attempt', () => {
  const suffix = fixtureSuffix()
  let org = ''
  let otherOrg = ''
  let subjectId = ''
  let q: TypedQuestionIds
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  const ids: Record<string, string> = {}
  const clients: Record<string, Client> = {}
  const userIds: string[] = []
  const otherUserIds: string[] = []
  const anon = getAnonClient()
  let n = 0

  async function mkUser(
    o: string,
    t: string,
    role: 'admin' | 'instructor' | 'student',
    l: string[],
  ) {
    const email = `ea-${t}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId: o, email, password: PW, role })
    l.push(id)
    ids[t] = id
    clients[t] = await getAuthenticatedClient({ email, password: PW })
    return { id, email }
  }

  beforeAll(async () => {
    org = await createTestOrg({ admin, name: `ea ${suffix}`, slug: `ea-${suffix}` })
    otherOrg = await createTestOrg({ admin, name: `eao ${suffix}`, slug: `eao-${suffix}` })
    await mkUser(org, 'a1', 'admin', userIds)
    await mkUser(org, 'i1', 'instructor', userIds)
    await mkUser(org, 'i2', 'instructor', userIds)
    await mkUser(org, 'i3', 'instructor', userIds)
    await mkUser(otherOrg, 'b1', 'admin', otherUserIds)
    await mkUser(otherOrg, 'bi1', 'instructor', otherUserIds)
    refs = await seedReferenceData({
      admin,
      subjectCode: `EA${suffix}`,
      subjectName: `Ea ${suffix}`,
      topicCode: `EA${suffix}-01`,
      topicName: `Ea Topic ${suffix}`,
    })
    subjectId = refs.subjectId
    q = await seedTypedQuestions({ admin, orgId: org, adminId: ids.a1 as string, refs })
  }, 120_000)
  afterAll(async () => {
    const errors: unknown[] = []
    const attempt = async (fn: () => Promise<void>): Promise<boolean> => {
      try {
        await fn()
        return true
      } catch (e) {
        errors.push(e)
        return false
      }
    }
    const a = await attempt(() => cleanupTestData({ admin, orgId: org, userIds }))
    const b = await attempt(() =>
      cleanupTestData({ admin, orgId: otherOrg, userIds: otherUserIds }),
    )
    if (a && b) await attempt(() => cleanupReferenceData({ admin, refs: [refs] }))
    if (errors.length > 0) throw new AggregateError(errors, 'afterAll cleanup failed')
  }, 120_000)

  type World = {
    studentId: string
    client: Client
    session: string
    code: string
    sitting: string
    entry: string
  }

  /** Fresh student + internal_exam session + consumed code in a sitting invigilated by i1. */
  async function world(
    o: {
      state?: SittingState
      answers?: number
      ended?: boolean
      mode?: string
      invigilator?: string
    } = {},
  ): Promise<World> {
    const s = await mkUser(org, `s${++n}`, 'student', userIds)
    const state = o.state ?? 'open'
    const day = new Date()
    day.setUTCHours(23, 0, 0, 0)
    const row: Row = {
      organization_id: org,
      scheduled_at: day.toISOString(),
      mode: 'remote',
      invigilator_id: o.invigilator ?? ids.i1,
      created_by: ids.a1,
    }
    if (state !== 'scheduled') {
      row.started_at = new Date(Date.now() - 5000).toISOString()
      row.started_by = ids.a1
    }
    if (state === 'closed') {
      row.closed_at = new Date(Date.now() - 4000).toISOString()
      row.closed_by = ids.a1
    }
    const sitting = must<{ id: string }>(
      await admin.from('exam_sittings').insert(row).select('id').single(),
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
        .insert({ organization_id: org, sitting_id: sitting, user_id: s.id, subject_id: subjectId })
        .select('id')
        .single(),
      'entry',
    ).id
    const qids = q.mcIds.slice(0, 3)
    const session = must<{ id: string }>(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: org,
          student_id: s.id,
          mode: o.mode ?? 'internal_exam',
          subject_id: subjectId,
          config: { pass_mark: 75, question_ids: qids },
          total_questions: qids.length,
          started_at: new Date(Date.now() - 600_000).toISOString(),
          ended_at: o.ended ? new Date().toISOString() : null,
        })
        .select('id')
        .single(),
      'session',
    ).id
    const client = clients[`s${n}`] as Client
    for (let i = 0; i < (o.answers ?? 0); i++) {
      const r = await client.rpc('save_quiz_answer', {
        p_session_id: session,
        p_question_id: q.mcIds[i],
        p_answer: RIGHT.mc,
        p_time_spent_ms: 1000,
        p_device_id: DEVICE,
      })
      expect(r.error, 'save answer').toBeNull()
    }
    const code = must<{ id: string }>(
      await admin
        .from('internal_exam_codes')
        .insert({
          code: `EA${suffix}${++n}`,
          subject_id: subjectId,
          student_id: s.id,
          issued_by: ids.a1,
          organization_id: org,
          sitting_entry_id: entry,
          expires_at: new Date(Date.now() + 7_200_000).toISOString(),
          consumed_at: new Date().toISOString(),
          consumed_session_id: session,
        })
        .select('id')
        .single(),
      'code',
    ).id
    return { studentId: s.id, client, session, code, sitting, entry }
  }

  const end = (
    c: Client | typeof anon,
    session: string,
    reason: unknown,
    text: unknown = 'Seen with phone',
  ) => c.rpc('end_internal_attempt', { p_session_id: session, p_reason: reason, p_text: text })
  const count = async (table: string, col: string, id: string) => {
    const r = await admin.from(table).select('*', { count: 'exact', head: true }).eq(col, id)
    expect(r.error, table).toBeNull()
    return r.count
  }
  const footprint = async (w: World) => ({
    responses: await count('student_responses', 'student_id', w.studentId),
    fsrs: await count('fsrs_cards', 'student_id', w.studentId),
    answers: await count('quiz_session_answers', 'session_id', w.session),
    progress: await count('quiz_session_progress', 'session_id', w.session),
  })
  const sessionRow = async (id: string) =>
    must<Row>(
      await admin
        .from('quiz_sessions')
        .select(
          'ended_at, voided_at, score_percentage, passed, correct_count, end_reason, end_reason_text',
        )
        .eq('id', id)
        .single(),
      'session row',
    )
  const codeRow = async (id: string) =>
    must<Row>(
      await admin
        .from('internal_exam_codes')
        .select('voided_at, voided_by, void_reason, consumed_at')
        .eq('id', id)
        .single(),
      'code row',
    )
  const audits = async (type: string, resourceId: string) =>
    must<Row[]>(
      await admin
        .from('audit_events')
        .select('metadata')
        .eq('event_type', type)
        .eq('resource_id', resourceId),
      'audits',
    )
  const roster = async (c: Client, sitting: string) =>
    must<Row[]>(
      await c.rpc('list_invigilation_roster', { p_sitting_id: sitting, p_limit: 50, p_offset: 0 }),
      'roster',
    )
  const expectVoidedRow = async (id: string, kind: Kind, text: string) => {
    const s = await sessionRow(id)
    expect(s.ended_at).not.toBeNull()
    expect(s.voided_at).not.toBeNull()
    expect(s.score_percentage).toBeNull()
    expect(s.passed).toBeNull()
    expect(s.correct_count).toBe(0)
    expect(s.end_reason).toBe(kind)
    expect(s.end_reason_text).toBe(text)
  }

  it('AC1: the invigilating instructor ends a running attempt as misconduct; session void, reason and trimmed text stored', async () => {
    const w = await world({ answers: 1 })
    const r = await end(clients.i1 as Client, w.session, 'misconduct', '  Seen with phone  ')
    expect(r.error).toBeNull()
    await expectVoidedRow(w.session, 'misconduct', 'Seen with phone')
  })

  it('AC2: technical end voids the session and the consumed code with attempt_ended_technical; pass gate, pair_state, live counts exclude it', async () => {
    const w = await world({ answers: 1 })
    expect((await end(clients.i1 as Client, w.session, 'technical', 'Power cut')).error).toBeNull()
    await expectVoidedRow(w.session, 'technical', 'Power cut')
    const c = await codeRow(w.code)
    expect(c.voided_at).not.toBeNull()
    expect(c.voided_by).toBe(ids.i1)
    expect(c.void_reason).toBe(TECH)
    const pair = psql(
      `SELECT attempt_count FROM private.sitting_pair_state('${org}', '${w.sitting}', ARRAY['${w.studentId}']::uuid[], ARRAY['${subjectId}']::uuid[]);`,
    )
    expect(pair.err).toBe('')
    expect(pair.out).toBe('0')
    const live = psql(
      `SELECT running || ':' || finished FROM private.sitting_live_counts('${w.sitting}');`,
    )
    expect(live.out).toBe('0:0')
  })

  it('AC3: misconduct leaves the consumed code unvoided; attempt still counts; roster shows voided_attempt', async () => {
    const w = await world({ answers: 1 })
    expect((await end(clients.i1 as Client, w.session, 'misconduct')).error).toBeNull()
    const c = await codeRow(w.code)
    expect(c.voided_at).toBeNull()
    expect(c.void_reason).toBeNull()
    expect(c.consumed_at).not.toBeNull()
    const pair = psql(
      `SELECT attempt_count || ':' || attempt_taken FROM private.sitting_pair_state('${org}', '${w.sitting}', ARRAY['${w.studentId}']::uuid[], ARRAY['${subjectId}']::uuid[]);`,
    )
    expect(pair.out).toBe('1:true')
    const row = (await roster(clients.i1 as Client, w.sitting)).filter(
      (r) => r.session_id === w.session,
    )
    expect(row).toHaveLength(1)
    expect(row[0]?.status).toBe('voided_attempt')
  })

  it.each(['misconduct', 'technical'] as const)(
    'AC4: ending a %s attempt writes no student_responses, fsrs_cards or quiz_session_answers and keeps progress rows',
    async (kind) => {
      const w = await world({ answers: 2 })
      const before = await footprint(w)
      expect(before.progress).toBe(2)
      expect((await end(clients.i1 as Client, w.session, kind)).error).toBeNull()
      expect(await footprint(w)).toEqual(before)
    },
  )

  it('AC5: admin ends any org attempt', async () => {
    const w = await world()
    expect((await end(clients.a1 as Client, w.session, 'misconduct')).error).toBeNull()
    expect((await sessionRow(w.session)).voided_at).not.toBeNull()
  })

  it('AC5: other-sitting invigilator, unassigned instructor and org-B staff get an identical sitting_not_found; no write, no audit', async () => {
    const w = await world()
    const other = await world({ invigilator: ids.i2 })
    expect(
      (await admin.from('exam_sittings').select('invigilator_id').eq('id', other.sitting).single())
        .data,
    ).toMatchObject({ invigilator_id: ids.i2 })
    const msgs: (string | undefined)[] = []
    for (const who of ['i2', 'i3', 'b1', 'bi1']) {
      const r = await end(clients[who] as Client, w.session, 'misconduct')
      msgs.push(r.error?.message)
    }
    expect(msgs).toEqual(Array(4).fill('sitting_not_found'))
    const s = await sessionRow(w.session)
    expect(s.ended_at).toBeNull()
    expect(s.end_reason).toBeNull()
    expect(await audits('internal_exam.attempt_ended', w.session)).toHaveLength(0)
  })

  it('AC6: student and anon cannot call it', async () => {
    const w = await world()
    const s = await end(w.client, w.session, 'misconduct')
    expect(s.error?.message).toBe('not_staff')
    const a = await end(anon, w.session, 'misconduct')
    expect(a.error).not.toBeNull()
    expect(a.error?.message === 'not_staff' || a.error?.code === '42501').toBe(true)
    expect((await sessionRow(w.session)).ended_at).toBeNull()
  })

  it('AC6/AC18: student and staff direct UPDATE of end_reason / end_reason_text is denied (42501) and authenticated/anon hold no UPDATE grant', async () => {
    const w = await world()
    for (const c of [w.client, clients.i1 as Client, clients.a1 as Client]) {
      for (const col of ['end_reason', 'end_reason_text']) {
        const r = await c
          .from('quiz_sessions')
          .update({ [col]: 'misconduct' })
          .eq('id', w.session)
        expect(r.error?.code, col).toBe('42501')
      }
    }
    for (const role of ['authenticated', 'anon']) {
      for (const col of ['end_reason', 'end_reason_text']) {
        const r = psql(
          `SELECT has_column_privilege('${role}', 'public.quiz_sessions', '${col}', 'UPDATE');`,
        )
        expect(r.err).toBe('')
        expect(r.out, `${role}.${col}`).toBe('f')
      }
    }
    expect((await sessionRow(w.session)).end_reason).toBeNull()
  })

  it('AC7: finished, already ended, already voided (admin void) sessions give attempt_not_running', async () => {
    const fin = await world({ ended: true })
    expect((await end(clients.i1 as Client, fin.session, 'misconduct')).error?.message).toBe(
      'attempt_not_running',
    )
    const twice = await world()
    expect((await end(clients.i1 as Client, twice.session, 'technical')).error).toBeNull()
    expect((await end(clients.i1 as Client, twice.session, 'misconduct')).error?.message).toBe(
      'attempt_not_running',
    )
    const voided = await world()
    const v = await clients.a1?.rpc('void_internal_exam_code', {
      p_code_id: voided.code,
      p_reason: 'lost code',
    })
    expect(v?.error).toBeNull()
    expect((await end(clients.i1 as Client, voided.session, 'misconduct')).error?.message).toBe(
      'attempt_not_running',
    )
    expect(await audits('internal_exam.attempt_ended', fin.session)).toHaveLength(0)
  })

  const LIMIT = 1800
  const EXTRA = 300
  async function backdated(age: number) {
    const w = await world()
    const r = await admin
      .from('quiz_sessions')
      .update({
        time_limit_seconds: LIMIT,
        extra_seconds: EXTRA,
        started_at: new Date(Date.now() - age * 1000).toISOString(),
        ended_at: null,
      })
      .eq('id', w.session)
    expect(r.error, 'backdate').toBeNull()
    return w
  }

  it('AC7: overdue-but-unfinished technical end gives attempt_not_running; no write, no audit, code unchanged', async () => {
    const w = await backdated(LIMIT + EXTRA + 60)
    const codeBefore = await codeRow(w.code)
    const r = await end(clients.i1 as Client, w.session, 'technical')
    expect(r.error?.message).toContain('attempt_not_running')
    const s = await sessionRow(w.session)
    expect(s.voided_at).toBeNull()
    expect(s.end_reason).toBeNull()
    expect(await codeRow(w.code)).toEqual(codeBefore)
    expect(codeBefore.voided_at).toBeNull()
    expect(await audits('internal_exam.attempt_ended', w.session)).toHaveLength(0)
  })

  it('AC7/F6: an invigilator misconduct end on an overdue-but-unfinished attempt gives attempt_not_running; no write, no audit', async () => {
    const w = await backdated(LIMIT + EXTRA + 60)
    const r = await end(clients.i1 as Client, w.session, 'misconduct')
    expect(r.error?.message).toContain('attempt_not_running')
    const s = await sessionRow(w.session)
    expect(s.ended_at).toBeNull()
    expect(s.voided_at).toBeNull()
    expect(s.end_reason).toBeNull()
    expect(await audits('internal_exam.attempt_ended', w.session)).toHaveLength(0)
  })

  it('AC7/F6: an admin misconduct end on an overdue-but-unfinished attempt succeeds; session voided, code unvoided', async () => {
    const w = await backdated(LIMIT + EXTRA + 60)
    const r = await end(clients.a1 as Client, w.session, 'misconduct')
    expect(r.error).toBeNull()
    const s = await sessionRow(w.session)
    expect(s.voided_at).not.toBeNull()
    expect(s.end_reason).toBe('misconduct')
    expect((await codeRow(w.code)).voided_at).toBeNull()
    expect(await audits('internal_exam.attempt_ended', w.session)).toHaveLength(1)
  })

  it('AC7 control: a session at the deadline (inside the 30 s grace) can still be ended', async () => {
    const w = await backdated(LIMIT + EXTRA)
    const r = await end(clients.i1 as Client, w.session, 'technical')
    expect(r.error).toBeNull()
    expect((await sessionRow(w.session)).end_reason).toBe('technical')
  })

  it('AC8: unknown, NULL, soft-deleted and non-internal_exam sessions give sitting_not_found', async () => {
    const i1 = clients.i1 as Client
    expect((await end(i1, BAD, 'misconduct')).error?.message).toBe('sitting_not_found')
    const nul = await end(i1, null as unknown as string, 'misconduct')
    expect(['sitting_not_found', 'invalid_input']).toContain(nul.error?.message)
    const del = await world()
    must(
      await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', del.session)
        .select('id')
        .single(),
      'soft delete',
    )
    expect((await end(i1, del.session, 'misconduct')).error?.message).toBe('sitting_not_found')
    const quick = await world({ mode: 'quick_quiz' })
    expect((await end(i1, quick.session, 'misconduct')).error?.message).toBe('sitting_not_found')
  })

  it('AC9: a reason other than misconduct/technical, or empty/whitespace/501-char text, gives invalid_input and writes nothing', async () => {
    const w = await world()
    const i1 = clients.i1 as Client
    const cases: [unknown, unknown][] = [
      ['cheating', 'x'],
      [null, 'x'],
      ['misconduct', ''],
      ['misconduct', '   '],
      ['misconduct', 'x'.repeat(501)],
      ['misconduct', null],
    ]
    for (const [reason, text] of cases) {
      const r = await end(i1, w.session, reason, text)
      expect(r.error?.message, `${String(reason)}/${String(text)?.length}`).toBe('invalid_input')
    }
    const s = await sessionRow(w.session)
    expect(s.ended_at).toBeNull()
    expect(s.end_reason).toBeNull()
    const ok = await end(i1, w.session, 'misconduct', 'x'.repeat(500))
    expect(ok.error).toBeNull()
  })

  it('AC10: a closed sitting succeeds, scheduled gives sitting_not_open, soft-deleted gives sitting_not_found', async () => {
    const i1 = clients.i1 as Client
    const closed = await world({ state: 'closed' })
    expect((await end(i1, closed.session, 'misconduct')).error).toBeNull()
    const sched = await world({ state: 'scheduled' })
    expect((await end(i1, sched.session, 'misconduct')).error?.message).toBe('sitting_not_open')
    const gone = await world()
    must(
      await admin
        .from('exam_sittings')
        .update({ deleted_at: new Date().toISOString(), deleted_by: ids.a1 })
        .eq('id', gone.sitting)
        .select('id')
        .single(),
      'soft delete sitting',
    )
    expect((await end(i1, gone.session, 'misconduct')).error?.message).toBe('sitting_not_found')
  })

  it('AC11: end vs finish_quiz_session race has exactly one winner; finish after end returns the voided result, end after finish gives attempt_not_running', async () => {
    const w = await world({ answers: 1 })
    const [e, f] = await Promise.all([
      end(clients.i1 as Client, w.session, 'misconduct'),
      w.client.rpc('finish_quiz_session', { p_session_id: w.session, p_device_id: DEVICE }),
    ])
    const s = await sessionRow(w.session)
    expect(s.ended_at).not.toBeNull()
    if (e.error === null) {
      expect(f.error).toBeNull()
      expect(f.data).toMatchObject({ passed: null })
      expect(s.voided_at).not.toBeNull()
      expect(s.score_percentage).toBeNull()
      expect(s.end_reason).toBe('misconduct')
    } else {
      expect(e.error.message).toBe('attempt_not_running')
      expect(f.error).toBeNull()
      expect(s.voided_at).toBeNull()
      expect(s.end_reason).toBeNull()
    }
    const ended = await world({ answers: 1 })
    expect((await end(clients.i1 as Client, ended.session, 'misconduct')).error).toBeNull()
    const after = await ended.client.rpc('finish_quiz_session', {
      p_session_id: ended.session,
      p_device_id: DEVICE,
    })
    expect(after.error).toBeNull()
    expect(after.data).toMatchObject({ passed: null })
    const row = await sessionRow(ended.session)
    expect(row.voided_at).not.toBeNull()
    expect(row.score_percentage).toBeNull()
    const finished = await world({ answers: 1 })
    const fin = await finished.client.rpc('finish_quiz_session', {
      p_session_id: finished.session,
      p_device_id: DEVICE,
    })
    expect(fin.error).toBeNull()
    expect((await end(clients.i1 as Client, finished.session, 'misconduct')).error?.message).toBe(
      'attempt_not_running',
    )
  })

  it('AC12: the student cannot save an answer after the attempt is ended', async () => {
    const w = await world({ answers: 1 })
    expect((await end(clients.i1 as Client, w.session, 'technical')).error).toBeNull()
    const before = await footprint(w)
    const r = await w.client.rpc('save_quiz_answer', {
      p_session_id: w.session,
      p_question_id: q.mcIds[1],
      p_answer: RIGHT.mc,
      p_time_spent_ms: 1000,
      p_device_id: DEVICE,
    })
    expect(r.error).not.toBeNull()
    expect(await footprint(w)).toEqual(before)
  })

  it('AC13: attempt_ended audit carries sitting_id, student_id, reason and no text; technical also writes code_voided', async () => {
    const m = await world()
    expect(
      (await end(clients.i1 as Client, m.session, 'misconduct', 'SECRETTEXT-m')).error,
    ).toBeNull()
    const a = await audits('internal_exam.attempt_ended', m.session)
    expect(a).toHaveLength(1)
    expect(a[0]?.metadata).toEqual({
      sitting_id: m.sitting,
      student_id: m.studentId,
      reason: 'misconduct',
    })
    expect(await audits('internal_exam.code_voided', m.code)).toHaveLength(0)
    const t = await world()
    expect(
      (await end(clients.i1 as Client, t.session, 'technical', 'SECRETTEXT-t')).error,
    ).toBeNull()
    const ta = await audits('internal_exam.attempt_ended', t.session)
    expect(ta[0]?.metadata).toEqual({
      sitting_id: t.sitting,
      student_id: t.studentId,
      reason: 'technical',
    })
    const cv = await audits('internal_exam.code_voided', t.code)
    expect(cv).toHaveLength(1)
    expect(cv[0]?.metadata).toEqual({
      reason: TECH,
      was_consumed: true,
      session_ended: true,
      sitting_id: t.sitting,
      student_id: t.studentId,
    })
    const all = psql(
      `SELECT count(*) FROM public.audit_events WHERE metadata::text LIKE '%SECRETTEXT%';`,
    )
    expect(all.out).toBe('0')
  })

  it('AC14: CHECKs reject end_reason without voided_at, text without reason, and 501-char text (23514)', async () => {
    const w = await world()
    const base = `UPDATE public.quiz_sessions SET `
    const where = ` WHERE id = '${w.session}';`
    const noVoid = psql(`${base}end_reason = 'misconduct', end_reason_text = 'x'${where}`)
    expect(noVoid.err).toContain('violates check constraint')
    const noReason = psql(
      `${base}ended_at = now(), voided_at = now(), correct_count = 0, end_reason_text = 'x'${where}`,
    )
    expect(noReason.err).toContain('violates check constraint')
    const longText = psql(
      `${base}ended_at = now(), voided_at = now(), correct_count = 0, end_reason = 'misconduct', end_reason_text = repeat('x', 501)${where}`,
    )
    expect(longText.err).toContain('violates check constraint')
    const badReason = psql(
      `${base}ended_at = now(), voided_at = now(), correct_count = 0, end_reason = 'other', end_reason_text = 'x'${where}`,
    )
    expect(badReason.err).toContain('violates check constraint')
  })

  it('F2: end_reason CHECKs are declared NOT VALID, then validated by a later migration', () => {
    const names = [
      'quiz_sessions_end_reason_chk',
      'quiz_sessions_end_reason_text_chk',
      'quiz_sessions_end_reason_voided_chk',
    ]
    const dir = resolve(__dirname, '../../../../supabase/migrations')
    const create = readFileSync(resolve(dir, '20261130000600_invigilation_end_attempt.sql'), 'utf8')
    let validate = ''
    try {
      validate = readFileSync(resolve(dir, '20261130000610_validate_end_reason_checks.sql'), 'utf8')
    } catch {
      validate = ''
    }
    for (const name of names) {
      expect(create, `${name} NOT VALID`).toMatch(
        new RegExp(
          `CONSTRAINT\\s+${name}\\b(?:(?!ADD\\s+CONSTRAINT|;)[\\s\\S])*?NOT\\s+VALID`,
          'i',
        ),
      )
      expect(validate, `${name} VALIDATE`).toMatch(
        new RegExp(`VALIDATE\\s+CONSTRAINT\\s+${name}\\b`, 'i'),
      )
    }
    const list = names.map((n) => `'${n}'`).join(',')
    const r = psql(
      `SELECT count(*) FILTER (WHERE convalidated) || '/' || count(*) FROM pg_constraint WHERE conrelid = 'public.quiz_sessions'::regclass AND conname IN (${list});`,
    )
    expect(r.err).toBe('')
    expect(r.out).toBe('3/3')
  })

  it('AC16: admin void of a technical-ended code gives code_voided; of a misconduct-ended code gives cannot_void_finished_attempt', async () => {
    const t = await world()
    expect((await end(clients.i1 as Client, t.session, 'technical')).error).toBeNull()
    const rt = await clients.a1?.rpc('void_internal_exam_code', {
      p_code_id: t.code,
      p_reason: 'again',
    })
    expect(rt?.error?.message).toBe('code_voided')
    const m = await world()
    expect((await end(clients.i1 as Client, m.session, 'misconduct')).error).toBeNull()
    const rm = await clients.a1?.rpc('void_internal_exam_code', {
      p_code_id: m.code,
      p_reason: 'again',
    })
    expect(rm?.error?.message).toBe('cannot_void_finished_attempt')
  })

  it('AC18: a second end leaves the stored reason and text unchanged; only end_internal_attempt writes the columns', async () => {
    const w = await world()
    expect((await end(clients.i1 as Client, w.session, 'misconduct', 'first')).error).toBeNull()
    const r = await end(clients.a1 as Client, w.session, 'technical', 'second')
    expect(r.error?.message).toBe('attempt_not_running')
    const s = await sessionRow(w.session)
    expect(s.end_reason).toBe('misconduct')
    expect(s.end_reason_text).toBe('first')
    const stripped = (src: string) =>
      `regexp_replace(regexp_replace(${src}, '/\\*.*?\\*/', '', 'g'), '--[^\n]*', '', 'g')`
    const writesEndReason = (src: string) =>
      `(${stripped(src)} ~* '\\mUPDATE\\s+(public\\.)?quiz_sessions\\M[^;]*\\mSET\\M[^;]*\\mend_reason(_text)?\\s*=' OR ${stripped(src)} ~* '\\mINSERT\\s+INTO\\s+(public\\.)?quiz_sessions\\s*\\([^)]*\\mend_reason')`
    const fixtures = psql(
      `SELECT ${writesEndReason("$f$SELECT 1 FROM quiz_sessions WHERE end_reason = 'x'$f$")} || ',' || ${writesEndReason("$f$/* UPDATE quiz_sessions SET end_reason = 'x' */ SELECT 1$f$")} || ',' || ${writesEndReason("$f$UPDATE quiz_sessions SET end_reason = 'x' WHERE id = y$f$")} || ',' || ${writesEndReason("$f$INSERT INTO quiz_sessions (id, end_reason) VALUES (1, 'x')$f$")};`,
    )
    expect(fixtures.err).toBe('')
    expect(fixtures.out).toBe('false,false,true,true')
    const writers = psql(
      `SELECT n.nspname || '.' || p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public','private') AND ${writesEndReason('p.prosrc')} ORDER BY 1;`,
    )
    expect(writers.err).toBe('')
    expect(writers.out.split('\n').filter(Boolean)).toEqual([
      'public.end_finished_attempt_misconduct',
      'public.end_internal_attempt',
    ])
    const ro = psql(
      `SELECT p.prosrc ~* '\\m(update|insert)\\M' FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'list_invigilation_roster';`,
    )
    expect(ro.out).toBe('f')
  })

  it('AC20: the invigilation roster has 27 columns ending note_count, end_reason, end_reason_text, end_actor, ended_at, email, code, code_expires_at, code_emailed_at, extra_seconds; set only for ended-by-invigilator rows', async () => {
    const i1 = clients.i1 as Client
    const w = await world()
    const running = await world()
    expect((await end(i1, w.session, 'misconduct', 'Phone')).error).toBeNull()
    const rows = await roster(i1, w.sitting)
    const mine = rows.find((r) => r.session_id === w.session) as Row
    const keys = Object.keys(mine)
    expect(keys).toHaveLength(27)
    expect(keys.slice(-10)).toEqual([
      'note_count',
      'end_reason',
      'end_reason_text',
      'end_actor',
      'ended_at',
      'email',
      'code',
      'code_expires_at',
      'code_emailed_at',
      'extra_seconds',
    ])
    expect(mine.end_reason).toBe('misconduct')
    expect(mine.end_reason_text).toBe('Phone')
    const other = (await roster(i1, running.sitting)).find(
      (r) => r.session_id === running.session,
    ) as Row
    expect(other.end_reason).toBeNull()
    expect(other.end_reason_text).toBeNull()
    const acl = psql(
      `SELECT has_function_privilege('public', p.oid, 'EXECUTE') || ':' || has_function_privilege('anon', p.oid, 'EXECUTE') || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') FROM pg_proc p WHERE p.proname IN ('list_invigilation_roster', 'end_internal_attempt') ORDER BY p.proname;`,
    )
    expect(acl.out.split('\n')).toEqual(['false:false:true', 'false:false:true'])
  })

  it.each([
    ['misconduct', 'misconduct', false],
    ['technical', 'technical', true],
  ] as const)(
    'AC21: a %s end is one voided_attempt roster row, in neither live bucket nor the summary running count',
    async (kind, reason, codeVoided) => {
      const w = await world({ answers: 1 })
      expect((await end(clients.i1 as Client, w.session, kind)).error).toBeNull()
      const rows = (await roster(clients.i1 as Client, w.sitting)).filter(
        (r) => r.session_id === w.session,
      )
      expect(rows).toHaveLength(1)
      expect(rows[0]?.status).toBe('voided_attempt')
      expect(rows[0]?.end_reason).toBe(reason)
      expect((await codeRow(w.code)).voided_at !== null).toBe(codeVoided)
      const live = psql(
        `SELECT running || ':' || finished FROM private.sitting_live_counts('${w.sitting}');`,
      )
      expect(live.out).toBe('0:0')
      const sum = must<Row | Row[]>(
        await (clients.a1 as Client).rpc('get_exam_sitting_summary', { p_sitting_id: w.sitting }),
        'summary',
      )
      expect(Number((Array.isArray(sum) ? sum[0] : sum)?.attempts_running)).toBe(0)
    },
  )

  /** #1778 PR 3.16c: admin sitting roster reports invigilator ends as voided_attempt. */
  const adminEntries = async (sitting: string): Promise<Row[]> => {
    const rows = must<Row[]>(
      await (clients.a1 as Client).rpc('list_exam_sitting_roster', {
        p_sitting_id: sitting,
        p_q: null,
        p_limit: 50,
        p_offset: 0,
        p_show: 'all',
      }),
      'admin roster',
    )
    return rows.flatMap((r) => r.entries as Row[])
  }

  it('C1: admin roster shows misconduct end as voided_attempt with end_reason and attempt_number; technical as voided_attempt with NULL attempt_number', async () => {
    const m = await world({ answers: 1 })
    expect((await end(clients.i1 as Client, m.session, 'misconduct')).error).toBeNull()
    const me = (await adminEntries(m.sitting)).filter((e) => e.session_id === m.session)
    expect(me).toHaveLength(1)
    expect(me[0]?.status).toBe('voided_attempt')
    expect(me[0]?.end_reason).toBe('misconduct')
    expect(me[0]?.attempt_number).toEqual(expect.any(Number))
    const t = await world({ answers: 1 })
    expect((await end(clients.i1 as Client, t.session, 'technical')).error).toBeNull()
    const te = (await adminEntries(t.sitting)).filter((e) => e.session_id === t.session)
    expect(te).toHaveLength(1)
    expect(te[0]?.status).toBe('voided_attempt')
    expect(te[0]?.end_reason).toBe('technical')
    expect(te[0]?.attempt_number).toBeNull()
  })

  it('C1: admin-voided entry is voided_attempt with end_reason null', async () => {
    const w = await world({ answers: 1 })
    const r = await (clients.a1 as Client).rpc('void_internal_exam_code', {
      p_code_id: w.code,
      p_reason: 'proctor error',
    })
    expect(r.error).toBeNull()
    const e = (await adminEntries(w.sitting)).filter((x) => x.session_id === w.session)
    expect(e).toHaveLength(1)
    expect(e[0]?.status).toBe('voided_attempt')
    expect(e[0]?.end_reason).toBeNull()
  })

  it('C1: list_exam_sitting_roster keeps ACL (PUBLIC/anon false, authenticated true), one overload, and reads end_reason', () => {
    const acl = psql(
      `SELECT count(*) || ':' || bool_and(NOT has_function_privilege('public', p.oid, 'EXECUTE')) || ':' || bool_and(NOT has_function_privilege('anon', p.oid, 'EXECUTE')) || ':' || bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')) || ':' || bool_and(p.prosrc ~ 'end_reason') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'list_exam_sitting_roster';`,
    )
    expect(acl.err).toBe('')
    expect(acl.out).toBe('1:true:true:true:true')
  })

  it.each(['misconduct', 'technical'] as const)(
    'C2: a %s end is exactly one voided_attempt admin-roster entry, no running/finished entry, and in neither live bucket',
    async (kind) => {
      const w = await world({ answers: 1 })
      expect((await end(clients.i1 as Client, w.session, kind)).error).toBeNull()
      const e = (await adminEntries(w.sitting)).filter((x) => x.session_id === w.session)
      expect(e.map((x) => x.status)).toEqual(['voided_attempt'])
      const live = psql(
        `SELECT running || ':' || finished FROM private.sitting_live_counts('${w.sitting}');`,
      )
      expect(live.out).toBe('0:0')
    },
  )

  /** #1778 PR 3.16c C4: list_exam_sittings entries_finished excludes ended and voided attempts. */
  const countOf = async (sitting: string, col: 'entries_finished' | 'entries_ended') => {
    const rows = must<Row[]>(
      await (clients.a1 as Client).rpc('list_exam_sittings', {
        p_scope: 'open',
        p_limit: 200,
        p_offset: 0,
      }),
      'list sittings',
    )
    const found = rows.find((r) => r.id === sitting)
    expect(found).toBeDefined()
    return Number(found?.[col])
  }
  const finishedCount = (sitting: string) => countOf(sitting, 'entries_finished')
  const endedCount = (sitting: string) => countOf(sitting, 'entries_ended')

  it.each(['misconduct', 'technical'] as const)(
    'C4: a %s-ended session is not counted in list_exam_sittings entries_finished',
    async (kind) => {
      const w = await world({ answers: 1 })
      expect(await finishedCount(w.sitting)).toBe(0)
      expect((await end(clients.i1 as Client, w.session, kind)).error).toBeNull()
      expect(await finishedCount(w.sitting)).toBe(0)
    },
  )

  it('C4: an admin-voided session is not counted in entries_finished', async () => {
    const w = await world({ answers: 1 })
    const r = await (clients.a1 as Client).rpc('void_internal_exam_code', {
      p_code_id: w.code,
      p_reason: 'proctor error',
    })
    expect(r.error).toBeNull()
    expect(await finishedCount(w.sitting)).toBe(0)
  })

  it('C4: a normally finished session is still counted in entries_finished', async () => {
    const w = await world({ answers: 1 })
    const fin = await w.client.rpc('finish_quiz_session', {
      p_session_id: w.session,
      p_device_id: DEVICE,
    })
    expect(fin.error).toBeNull()
    expect(await finishedCount(w.sitting)).toBe(1)
  })

  it.each(['misconduct', 'technical'] as const)(
    'C4: a %s-ended session counts entries_ended 1 and entries_finished 0',
    async (kind) => {
      const w = await world({ answers: 1 })
      expect(await endedCount(w.sitting)).toBe(0)
      expect((await end(clients.i1 as Client, w.session, kind)).error).toBeNull()
      expect(await endedCount(w.sitting)).toBe(1)
      expect(await finishedCount(w.sitting)).toBe(0)
    },
  )

  it('C4: an admin-voided session counts entries_ended 1 and entries_finished 0', async () => {
    const w = await world({ answers: 1 })
    const r = await (clients.a1 as Client).rpc('void_internal_exam_code', {
      p_code_id: w.code,
      p_reason: 'proctor error',
    })
    expect(r.error).toBeNull()
    expect(await endedCount(w.sitting)).toBe(1)
    expect(await finishedCount(w.sitting)).toBe(0)
  })

  it('C4: a normally finished session counts entries_ended 0', async () => {
    const w = await world({ answers: 1 })
    const fin = await w.client.rpc('finish_quiz_session', {
      p_session_id: w.session,
      p_device_id: DEVICE,
    })
    expect(fin.error).toBeNull()
    expect(await finishedCount(w.sitting)).toBe(1)
    expect(await endedCount(w.sitting)).toBe(0)
  })

  it('C4: list_exam_sittings keeps ACL (PUBLIC/anon false, authenticated true) and one overload', () => {
    const acl = psql(
      `SELECT count(*) || ':' || bool_and(NOT has_function_privilege('public', p.oid, 'EXECUTE')) || ':' || bool_and(NOT has_function_privilege('anon', p.oid, 'EXECUTE')) || ':' || bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'list_exam_sittings';`,
    )
    expect(acl.err).toBe('')
    expect(acl.out).toBe('1:true:true:true')
  })
})
