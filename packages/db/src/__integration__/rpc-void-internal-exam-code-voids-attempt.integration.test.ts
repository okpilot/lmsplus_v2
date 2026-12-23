import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { RESERVED_VOID_REASONS } from '../schema'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { DEVICE, RIGHT } from './finish-fixture'
import { fixtureSuffix } from './fixture-suffix'
import { psql } from './psql'
import { seedTypedQuestions, type TypedQuestionIds } from './quiz-progress-questions'
import { seedReferenceData } from './seed'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

const admin = getAdminClient()
const PW = 'test-pass-123'
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>
type Row = Record<string, unknown>

const must = <T = Row>(
  r: { data: unknown; error: { message: string } | null },
  label: string,
): T => {
  expect(r.error, label).toBeNull()
  expect(r.data, label).toEqual(expect.anything())
  return r.data as T
}

/** #1781: voiding a live internal-exam attempt = void (no grading, no student progress, voided_at set). */
describe('RPC: void_internal_exam_code voids a live attempt (voided_at, nothing graded)', () => {
  const suffix = fixtureSuffix()
  let org = ''
  let otherOrg = ''
  let adminId = ''
  let subjectId = ''
  let q: TypedQuestionIds
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  let a1c: Client
  let otherAdminC: Client
  const userIds: string[] = []
  const otherUserIds: string[] = []
  let n = 0

  async function mkUser(o: string, t: string, role: 'admin' | 'student', ids: string[]) {
    const email = `vv-${t}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId: o, email, password: PW, role })
    ids.push(id)
    return { id, email }
  }

  beforeAll(async () => {
    org = await createTestOrg({ admin, name: `vv ${suffix}`, slug: `vv-${suffix}` })
    otherOrg = await createTestOrg({ admin, name: `vvo ${suffix}`, slug: `vvo-${suffix}` })
    const a = await mkUser(org, 'a1', 'admin', userIds)
    adminId = a.id
    a1c = await getAuthenticatedClient({ email: a.email, password: PW })
    const oa = await mkUser(otherOrg, 'oa', 'admin', otherUserIds)
    otherAdminC = await getAuthenticatedClient({ email: oa.email, password: PW })
    refs = await seedReferenceData({
      admin,
      subjectCode: `VV${suffix}`,
      subjectName: `Vv ${suffix}`,
      topicCode: `VV${suffix}-01`,
      topicName: `Vv Topic ${suffix}`,
    })
    subjectId = refs.subjectId
    q = await seedTypedQuestions({ admin, orgId: org, adminId, refs })
  }, 120_000)
  afterAll(async () => {
    await cleanupTestData({ admin, orgId: org, userIds })
    await cleanupTestData({ admin, orgId: otherOrg, userIds: otherUserIds })
    await cleanupReferenceData({ admin, refs: [refs] })
  }, 120_000)

  type World = {
    studentId: string
    client: Client
    session: string
    code: string
    sitting: string
    entry: string
  }

  /** Fresh student + internal_exam session + consumed sitting code. */
  async function world(o: { ended?: boolean; answers?: number; questionIds?: unknown } = {}) {
    const s = await mkUser(org, `s${++n}`, 'student', userIds)
    const client = await getAuthenticatedClient({ email: s.email, password: PW })
    const day = new Date()
    day.setUTCHours(9, 0, 0, 0)
    const sitting = must<{ id: string }>(
      await admin
        .from('exam_sittings')
        .insert({
          organization_id: org,
          scheduled_at: new Date(day.getTime() + 86_400_000).toISOString(),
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
        .insert({ organization_id: org, sitting_id: sitting, user_id: s.id, subject_id: subjectId })
        .select('id')
        .single(),
      'entry',
    ).id
    const qids = o.questionIds ?? q.mcIds.slice(0, 3)
    const session = must<{ id: string }>(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: org,
          student_id: s.id,
          mode: 'internal_exam',
          subject_id: subjectId,
          config: { pass_mark: 75, question_ids: qids },
          total_questions: Array.isArray(qids) ? qids.length : 0,
          started_at: new Date(Date.now() - 600_000).toISOString(),
          ended_at: o.ended ? new Date().toISOString() : null,
        })
        .select('id')
        .single(),
      'session',
    ).id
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
          code: `VV${suffix}${++n}`,
          subject_id: subjectId,
          student_id: s.id,
          issued_by: adminId,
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
    return { studentId: s.id, client, session, code, sitting, entry } satisfies World
  }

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
  const session = async (id: string) =>
    must<Row>(
      await admin
        .from('quiz_sessions')
        .select('ended_at, voided_at, score_percentage, passed, correct_count')
        .eq('id', id)
        .single(),
      'session row',
    )
  const codeRow = async (id: string) =>
    must<Row>(
      await admin
        .from('internal_exam_codes')
        .select('voided_at, voided_by, void_reason')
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
  const setScore = async (id: string, score: number, passed: boolean) => {
    const r = must<Row>(
      await admin
        .from('quiz_sessions')
        .update({ score_percentage: score, passed })
        .eq('id', id)
        .select('score_percentage, passed')
        .single(),
      'set score',
    )
    expect(r).toEqual({ score_percentage: score, passed })
  }
  const patchCode = async (id: string, values: Record<string, unknown>) =>
    must<Row>(
      await admin
        .from('internal_exam_codes')
        .update(values)
        .eq('id', id)
        .select('consumed_at, consumed_session_id, voided_at, voided_by, void_reason')
        .single(),
      'patch code',
    )
  const unconsume = async (id: string) => {
    const r = await patchCode(id, { consumed_at: null, consumed_session_id: null })
    expect(r.consumed_at).toBeNull()
    expect(r.consumed_session_id).toBeNull()
  }
  const voidIt = (c: Client, code: string, reason = 'misconduct') =>
    c.rpc('void_internal_exam_code', { p_code_id: code, p_reason: reason })

  const expectVoidedRow = async (id: string) => {
    const s = await session(id)
    expect(s.ended_at).not.toBeNull()
    expect(s.voided_at).not.toBeNull()
    expect(s.score_percentage).toBeNull()
    expect(s.passed).toBeNull()
    expect(s.correct_count).toBe(0)
  }

  it('AC1: voiding a live attempt with saved answers writes no student_responses, fsrs_cards or quiz_session_answers and keeps progress rows', async () => {
    const w = await world({ answers: 2 })
    const before = await footprint(w)
    expect(before.progress).toBe(2)
    const r = await voidIt(a1c, w.code)
    expect(r.error).toBeNull()
    expect(await footprint(w)).toEqual(before)
  })

  it('AC2: the voided session is ended, voided_at set, score and passed NULL, correct_count 0', async () => {
    const w = await world({ answers: 2 })
    expect((await voidIt(a1c, w.code)).error).toBeNull()
    await expectVoidedRow(w.session)
  })

  it('AC3: code void fields set, session_ended true, one code_voided audit and one expired audit with metadata admin_voided', async () => {
    const w = await world({ answers: 1 })
    const r = await voidIt(a1c, w.code, 'cheating')
    expect(r.error).toBeNull()
    const first: unknown = Array.isArray(r.data) ? r.data[0] : r.data
    expect(first).toEqual(expect.objectContaining({ session_ended: true }))
    const c = await codeRow(w.code)
    expect(c.voided_at).not.toBeNull()
    expect(c.voided_by).toBe(adminId)
    expect(c.void_reason).toBe('cheating')
    const cv = await audits('internal_exam.code_voided', w.code)
    expect(cv).toHaveLength(1)
    expect(cv[0]?.metadata).toEqual(expect.objectContaining({ session_ended: true }))
    const ex = await audits('internal_exam.expired', w.session)
    expect(ex).toHaveLength(1)
    expect(ex[0]?.metadata).toEqual({ reason: 'admin_voided' })
  })

  it('AC4: a live attempt with 0 saved answers is voided the same way', async () => {
    const w = await world({ answers: 0 })
    const r = await voidIt(a1c, w.code)
    expect(r.error).toBeNull()
    await expectVoidedRow(w.session)
    const ex = await audits('internal_exam.expired', w.session)
    expect(ex).toHaveLength(1)
    expect(ex[0]?.metadata).toEqual({ reason: 'admin_voided' })
  })

  it('AC5: malformed config.question_ids does not stop the void', async () => {
    const w = await world({ questionIds: 'not-an-array' })
    const r = await voidIt(a1c, w.code)
    expect(r.error).toBeNull()
    await expectVoidedRow(w.session)
  })

  it('AC6: an unconsumed code is voided without touching a session or writing an expired audit', async () => {
    const s = await mkUser(org, `s${++n}`, 'student', userIds)
    const liveSession = must<{ id: string }>(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: org,
          student_id: s.id,
          mode: 'internal_exam',
          subject_id: subjectId,
          config: { pass_mark: 75, question_ids: q.mcIds.slice(0, 3) },
          total_questions: 3,
          started_at: new Date(Date.now() - 600_000).toISOString(),
        })
        .select('id')
        .single(),
      'live session',
    ).id
    const liveBefore = await session(liveSession)
    expect(liveBefore.ended_at).toBeNull()
    expect(liveBefore.voided_at).toBeNull()
    const code = must<{ id: string }>(
      await admin
        .from('internal_exam_codes')
        .insert({
          code: `VV${suffix}${++n}`,
          subject_id: subjectId,
          student_id: s.id,
          issued_by: adminId,
          organization_id: org,
          expires_at: new Date(Date.now() + 7_200_000).toISOString(),
        })
        .select('id')
        .single(),
      'code',
    ).id
    const r = await voidIt(a1c, code)
    expect(r.error).toBeNull()
    const first: unknown = Array.isArray(r.data) ? r.data[0] : r.data
    expect(first).toEqual(expect.objectContaining({ session_ended: false }))
    expect((await codeRow(code)).voided_at).not.toBeNull()
    expect(await session(liveSession)).toEqual(liveBefore)
    expect(await audits('internal_exam.expired', liveSession)).toHaveLength(0)
  })

  describe('AC7: refusals unchanged', () => {
    it('second void of a voided consumed code -> code_voided', async () => {
      const w = await world()
      expect((await voidIt(a1c, w.code)).error).toBeNull()
      expect((await voidIt(a1c, w.code)).error?.message).toBe('code_voided')
    })

    it('unused sitting code -> sitting_code', async () => {
      const w = await world()
      await unconsume(w.code)
      expect((await voidIt(a1c, w.code)).error?.message).toBe('sitting_code')
    })

    it('finished attempt -> cannot_void_finished_attempt and the finished row is unchanged', async () => {
      const w = await world({ ended: true })
      await setScore(w.session, 80, true)
      const before = await session(w.session)
      expect((await voidIt(a1c, w.code)).error?.message).toBe('cannot_void_finished_attempt')
      expect(await session(w.session)).toEqual(before)
      expect(before.voided_at).toBeNull()
      expect((await codeRow(w.code)).voided_at).toBeNull()
    })

    it.each([...RESERVED_VOID_REASONS, '  sitting_cancelled '])(
      'reason %j -> invalid_input and the session stays open',
      async (reason) => {
        const w = await world()
        expect((await voidIt(a1c, w.code, reason)).error?.message).toBe('invalid_input')
        const s = await session(w.session)
        expect(s.ended_at).toBeNull()
        expect(s.voided_at).toBeNull()
      },
    )

    it.each(['attempt_ended_technical', '  attempt_ended_technical  '])(
      '3.16a AC2: reserved token %j -> invalid_input, code and session unchanged',
      async (reason) => {
        const w = await world()
        expect((await voidIt(a1c, w.code, reason)).error?.message).toBe('invalid_input')
        const s = await session(w.session)
        expect(s.ended_at).toBeNull()
        expect(s.voided_at).toBeNull()
        expect((await codeRow(w.code)).voided_at).toBeNull()
      },
    )

    it('non-admin -> not_admin', async () => {
      const w = await world()
      expect((await voidIt(w.client, w.code)).error?.message).toBe('not_admin')
    })

    it('cross-org admin -> code_not_found', async () => {
      const w = await world()
      expect((await voidIt(otherAdminC, w.code)).error?.message).toBe('code_not_found')
    })
  })

  it('AC8: grants — anon none, authenticated only on the public RPCs, no student write to voided_at', async () => {
    const fn = (sig: string, role: string) =>
      `has_function_privilege('${role}', '${sig}', 'EXECUTE')`
    const { out, err } = psql(
      `SELECT ${[
        fn('public.void_internal_exam_code(uuid,text)', 'anon'),
        fn('public.void_internal_exam_code(uuid,text)', 'authenticated'),
        fn('public.list_my_internal_exam_history()', 'anon'),
        fn('public.list_my_internal_exam_history()', 'authenticated'),
        fn('public._grade_session_progress(uuid,uuid,uuid,text)', 'anon'),
        fn('public._grade_session_progress(uuid,uuid,uuid,text)', 'authenticated'),
        fn('public._score_graded_session(uuid,text,jsonb,int)', 'anon'),
        fn('public._score_graded_session(uuid,text,jsonb,int)', 'authenticated'),
        `has_column_privilege('authenticated','public.quiz_sessions','voided_at','UPDATE')`,
      ].join(', ')};`,
    )
    expect(err).toBe('')
    expect(out).toBe('f|t|f|t|f|f|f|f|f')
  })

  it('AC8: a student UPDATE of voided_at fails with 42501', async () => {
    const w = await world()
    const r = await w.client
      .from('quiz_sessions')
      .update({ voided_at: new Date().toISOString() })
      .eq('id', w.session)
    expect(r.error?.code).toBe('42501')
  })

  describe('AC9: quiz_sessions_voided_internal_exam constraint', () => {
    it('rejects voided_at on a non-internal_exam row', async () => {
      const s = await mkUser(org, `s${++n}`, 'student', userIds)
      const sid = must<{ id: string }>(
        await admin
          .from('quiz_sessions')
          .insert({
            organization_id: org,
            student_id: s.id,
            mode: 'mock_exam',
            config: { question_ids: [], pass_mark: 75 },
            total_questions: 0,
            started_at: new Date(Date.now() - 600_000).toISOString(),
            ended_at: new Date().toISOString(),
          })
          .select('id')
          .single(),
        'mock session',
      ).id
      const r = await admin
        .from('quiz_sessions')
        .update({ voided_at: new Date().toISOString() })
        .eq('id', sid)
      expect(r.error?.message).toContain('quiz_sessions_voided_internal_exam')
    })

    it('rejects voided_at on a live internal_exam row', async () => {
      const w = await world()
      const r = await admin
        .from('quiz_sessions')
        .update({ voided_at: new Date().toISOString() })
        .eq('id', w.session)
      expect(r.error?.message).toContain('quiz_sessions_voided_internal_exam')
    })
  })

  it('AC10: finish_quiz_session after a void replays null / null / 0 / expired and changes nothing', async () => {
    const w = await world({ answers: 2 })
    expect((await voidIt(a1c, w.code)).error).toBeNull()
    const beforeFp = await footprint(w)
    const beforeRow = await session(w.session)
    const r = await w.client.rpc('finish_quiz_session', {
      p_session_id: w.session,
      p_device_id: DEVICE,
    })
    expect(r.error).toBeNull()
    expect(r.data).toEqual(
      expect.objectContaining({
        score_percentage: null,
        passed: null,
        answered_count: 0,
        expired: true,
      }),
    )
    expect(await footprint(w)).toEqual(beforeFp)
    expect(await session(w.session)).toEqual(beforeRow)
    expect(beforeRow.voided_at).not.toBeNull()
  })

  it('AC11: list_my_internal_exam_history returns voided_at for a voided row and NULL for a finished row', async () => {
    const w = await world({ answers: 1 })
    expect((await voidIt(a1c, w.code)).error).toBeNull()
    const hist = await w.client.rpc('list_my_internal_exam_history')
    const rows = must<Row[]>(hist, 'history')
    const v = rows.find((x) => x.id === w.session)
    expect(v?.voided_at).not.toBeNull()
    expect(v?.voided_at).toBeDefined()
    expect(v?.score_percentage).toBeNull()
    expect(v?.passed).toBeNull()

    const f = await world({ ended: true })
    await setScore(f.session, 90, true)
    const rows2 = must<Row[]>(await f.client.rpc('list_my_internal_exam_history'), 'history 2')
    const fin = rows2.find((x) => x.id === f.session)
    expect(fin).toBeDefined()
    expect(fin?.voided_at).toBeNull()
  })

  it('AC12: pass gate does not raise, pair state not passed with the voided attempt uncounted, roster voided_attempt', async () => {
    const w = await world({ answers: 1 })
    expect((await voidIt(a1c, w.code)).error).toBeNull()
    const gate = psql(`SELECT private.sitting_pass_gate('${org}','${w.studentId}','${subjectId}');`)
    expect(gate.err).toBe('')
    const pair = psql(
      `SELECT state || '|' || attempt_count FROM private.sitting_pair_state('${org}','${w.sitting}',ARRAY['${w.studentId}']::uuid[],ARRAY['${subjectId}']::uuid[]);`,
    )
    expect(pair.err).toBe('')
    expect(pair.out).not.toMatch(/^passed\|/)
    expect(pair.out.endsWith('|0')).toBe(true)
    const roster = must<Row[]>(
      await a1c.rpc('list_exam_sitting_roster', { p_sitting_id: w.sitting }),
      'roster',
    )
    const person = roster.find((p) => p.user_id === w.studentId)
    const entries = (person?.entries ?? []) as Row[]
    expect(entries.find((e) => e.subject_id === subjectId)?.status).toBe('voided_attempt')
  })

  it('AC13: get_admin_dashboard_students average score excludes the voided session', async () => {
    const w = await world({ answers: 1 })
    expect((await voidIt(a1c, w.code)).error).toBeNull()
    const rows = must<Row[]>(
      await a1c.rpc('get_admin_dashboard_students', { p_limit: 200, p_offset: 0 }),
      'dashboard students',
    )
    const mine = rows.find((r) => r.id === w.studentId)
    expect(mine).toBeDefined()
    expect(mine?.avg_score).toBeNull()
  })

  describe('AC14: backfill of pre-existing voided attempts', () => {
    const migrationSql = () => {
      const dir = join(__dirname, '../../../../supabase/migrations')
      const files = readdirSync(dir).filter((f) =>
        f.endsWith('_quiz_sessions_voided_at_void_attempt.sql'),
      )
      expect(files, 'migration file').toHaveLength(1)
      const sql = readFileSync(join(dir, files[0] as string), 'utf8')
      const m = /UPDATE\s+public\.quiz_sessions\s+qs[\s\S]*?;/i.exec(sql)
      expect(m, 'backfill UPDATE statement').not.toBeNull()
      return `${(m?.[0] ?? '').replace(/;\s*$/, '')}\n  AND qs.organization_id = '${org}';`
    }
    const legacy = async (w: World) => {
      const r = must<Row>(
        await admin
          .from('quiz_sessions')
          .update({ ended_at: new Date().toISOString(), score_percentage: 0, passed: false })
          .eq('id', w.session)
          .select('ended_at, score_percentage, passed')
          .single(),
        'legacy session',
      )
      expect(r.ended_at).not.toBeNull()
      expect(r.score_percentage).toBe(0)
      expect(r.passed).toBe(false)
    }
    const voidCodeDirect = async (id: string) => {
      const r = await patchCode(id, {
        voided_at: new Date().toISOString(),
        voided_by: adminId,
        void_reason: 'old',
      })
      expect(r.voided_at).not.toBeNull()
      expect(r.voided_by).toBe(adminId)
      expect(r.void_reason).toBe('old')
    }

    it('backfills a consumed+voided ended session, leaves unvoided-code and unconsumed rows alone', async () => {
      const sql = migrationSql()
      const voided = await world({ ended: true })
      await legacy(voided)
      await voidCodeDirect(voided.code)
      const finished = await world({ ended: true })
      await setScore(finished.session, 80, true)
      const unconsumed = await world({ ended: true })
      await legacy(unconsumed)
      await unconsume(unconsumed.code)
      await voidCodeDirect(unconsumed.code)

      const run = psql(sql)
      expect(run.err).toBe('')

      const v = await session(voided.session)
      expect(v.voided_at).toBe(v.ended_at)
      expect(v.score_percentage).toBeNull()
      expect(v.passed).toBeNull()
      expect(v.correct_count).toBe(0)
      const f = await session(finished.session)
      expect(f.voided_at).toBeNull()
      expect(f.score_percentage).toBe(80)
      expect(f.passed).toBe(true)
      const u = await session(unconsumed.session)
      expect(u.voided_at).toBeNull()
      expect(u.passed).toBe(false)
    })
  })
})
