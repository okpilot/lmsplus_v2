import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { DEVICE, RIGHT, WRONG_MC } from './finish-fixture'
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
const FN = 'end_finished_attempt_misconduct'
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>
type SittingState = 'scheduled' | 'open' | 'closed'

type Row = Record<string, unknown>
type Res = { data: unknown; error: { message: string } | null }
const isRow = (d: unknown): d is Row => typeof d === 'object' && d !== null && !Array.isArray(d)
const must = (r: Res, label: string): unknown => {
  expect(r.error, label).toBeNull()
  expect(r.data, label).not.toBeNull()
  return r.data
}
const one = (r: Res, label: string): Row => {
  const d = must(r, label)
  if (!isRow(d)) throw new Error(`${label}: expected row`)
  return d
}
const rows = (r: Res, label: string): Row[] => {
  const d = must(r, label)
  if (!Array.isArray(d)) throw new Error(`${label}: expected array`)
  const out = d.filter(isRow)
  if (out.length !== d.length) throw new Error(`${label}: non-object element`)
  return out
}
const str = (v: unknown, label: string): string => {
  if (typeof v !== 'string') throw new Error(`${label}: expected string`)
  return v
}
const idOf = (r: Res, label: string): string => str(one(r, label).id, `${label}.id`)
const bool = (v: unknown, label: string): boolean | null => {
  if (v === null || typeof v === 'boolean') return v
  throw new Error(`${label}: expected boolean or null`)
}

/** #1778 PR 3.16e: admin ends a FINISHED internal-exam attempt as misconduct. */
describe(`RPC: ${FN}`, () => {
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
    const email = `ef-${t}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId: o, email, password: PW, role })
    l.push(id)
    ids[t] = id
    clients[t] = await getAuthenticatedClient({ email, password: PW })
    return { id, email }
  }

  beforeAll(async () => {
    org = await createTestOrg({ admin, name: `ef ${suffix}`, slug: `ef-${suffix}` })
    otherOrg = await createTestOrg({ admin, name: `efo ${suffix}`, slug: `efo-${suffix}` })
    await mkUser(org, 'a1', 'admin', userIds)
    await mkUser(org, 'a2', 'admin', userIds)
    await mkUser(org, 'a3', 'admin', userIds)
    await mkUser(org, 'i1', 'instructor', userIds)
    await mkUser(otherOrg, 'b1', 'admin', otherUserIds)
    refs = await seedReferenceData({
      admin,
      subjectCode: `EF${suffix}`,
      subjectName: `Ef ${suffix}`,
      topicCode: `EF${suffix}-01`,
      topicName: `Ef Topic ${suffix}`,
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
  type Opts = {
    state?: SittingState
    /** finished: student finishes via finish_quiz_session (default true) */
    finish?: boolean
    /** exam answers; default all right (passed) */
    answer?: 'right' | 'wrong'
    /** practice answers saved + finished BEFORE the exam session exists: [mc index, right?] */
    practiceBefore?: Array<[number, boolean]>
    mode?: string
  }

  const finishRpc = (c: Client, session: string) =>
    c.rpc('finish_quiz_session', { p_session_id: session, p_device_id: DEVICE })

  /** Practice session for a student, answered and finished through the student RPCs. */
  async function practice(studentId: string, client: Client, list: Array<[number, boolean]>) {
    const qids = list.map(([i]) => q.mcIds[i])
    const session = idOf(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: org,
          student_id: studentId,
          mode: 'quick_quiz',
          subject_id: subjectId,
          config: { question_ids: qids },
          total_questions: qids.length,
          started_at: new Date(Date.now() - 900_000).toISOString(),
        })
        .select('id')
        .single(),
      'practice session',
    )
    for (const [i, right] of list) {
      const r = await client.rpc('save_quiz_answer', {
        p_session_id: session,
        p_question_id: q.mcIds[i],
        p_answer: right ? RIGHT.mc : WRONG_MC,
        p_time_spent_ms: 1000,
        p_device_id: DEVICE,
      })
      expect(r.error, 'practice answer').toBeNull()
    }
    expect((await finishRpc(client, session)).error, 'practice finish').toBeNull()
    return session
  }

  /** Fresh student + internal_exam session + consumed code in an open sitting; finished by default. */
  async function world(o: Opts = {}): Promise<World> {
    const s = await mkUser(org, `s${++n}`, 'student', userIds)
    const client = clients[`s${n}`] as Client
    if (o.practiceBefore) await practice(s.id, client, o.practiceBefore)
    const state = o.state ?? 'open'
    const day = new Date()
    day.setUTCHours(23, 0, 0, 0)
    const row: Row = {
      organization_id: org,
      scheduled_at: day.toISOString(),
      mode: 'remote',
      invigilator_id: ids.i1,
      created_by: ids.a1,
    }
    if (state !== 'scheduled') {
      row.started_at = new Date(Date.now() - 5000).toISOString()
      row.started_by = ids.a1
    }
    const sitting = idOf(
      await admin.from('exam_sittings').insert(row).select('id').single(),
      'sitting',
    )
    must(
      await admin
        .from('exam_sitting_candidates')
        .insert({ organization_id: org, sitting_id: sitting, user_id: s.id })
        .select('id')
        .single(),
      'candidate',
    )
    const entry = idOf(
      await admin
        .from('exam_sitting_entries')
        .insert({ organization_id: org, sitting_id: sitting, user_id: s.id, subject_id: subjectId })
        .select('id')
        .single(),
      'entry',
    )
    const qids = q.mcIds.slice(0, 3)
    const finish = o.finish ?? true
    const session = idOf(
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
        })
        .select('id')
        .single(),
      'session',
    )
    if (finish || o.answer) {
      for (let i = 0; i < 3; i++) {
        const r = await client.rpc('save_quiz_answer', {
          p_session_id: session,
          p_question_id: q.mcIds[i],
          p_answer: o.answer === 'wrong' ? WRONG_MC : RIGHT.mc,
          p_time_spent_ms: 1000,
          p_device_id: DEVICE,
        })
        expect(r.error, 'save answer').toBeNull()
      }
    }
    const code = idOf(
      await admin
        .from('internal_exam_codes')
        .insert({
          code: `EF${suffix}${++n}`,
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
    )
    if (finish) {
      const f = await finishRpc(client, session)
      expect(f.error, 'finish').toBeNull()
    }
    if (state === 'closed') {
      must(
        await admin
          .from('exam_sittings')
          .update({ closed_at: new Date().toISOString(), closed_by: ids.a1 })
          .eq('id', sitting)
          .select('id')
          .single(),
        'close sitting',
      )
    }
    return { studentId: s.id, client, session, code, sitting, entry }
  }

  const end = (c: Client | typeof anon, session: unknown, text: unknown = 'Copied notes') =>
    c.rpc(FN, { p_session_id: session, p_text: text } as never)
  const endAdmin = (session: string, text: unknown = 'Copied notes') =>
    end(clients.a1 as Client, session, text)
  const sessionRow = async (id: string) =>
    one(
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
    one(
      await admin
        .from('internal_exam_codes')
        .select('voided_at, voided_by, void_reason, consumed_at')
        .eq('id', id)
        .single(),
      'code row',
    )
  const audits = async (type: string, resourceId: string) =>
    rows(
      await admin
        .from('audit_events')
        .select('metadata, actor_role, actor_id')
        .eq('event_type', type)
        .eq('resource_id', resourceId),
      'audits',
    )
  const auditCount = async (resourceId: string) => {
    const r = await admin
      .from('audit_events')
      .select('*', { count: 'exact', head: true })
      .eq('resource_id', resourceId)
    expect(r.error).toBeNull()
    return r.count
  }
  const rowsOf = async (table: string, col: string, id: string) =>
    rows(await admin.from(table).select('*').eq(col, id).order('id'), table)
  const fsrs = async (studentId: string) => {
    const cards = rows(
      await admin
        .from('fsrs_cards')
        .select('question_id, last_was_correct')
        .eq('student_id', studentId),
      'fsrs',
    )
    return new Map(
      cards.map((r) => [
        str(r.question_id, 'fsrs.question_id'),
        bool(r.last_was_correct, 'fsrs.last_was_correct'),
      ]),
    )
  }
  const pair = (w: World) =>
    psql(
      `SELECT attempt_count || ':' || (passed_at IS NOT NULL) FROM private.sitting_pair_state('${org}', '${w.sitting}', ARRAY['${w.studentId}']::uuid[], ARRAY['${subjectId}']::uuid[]);`,
    )
  const finishedCount = (sitting: string) =>
    psql(`SELECT finished FROM private.sitting_live_counts('${sitting}');`).out
  const expectVoided = async (id: string, text: string) => {
    const s = await sessionRow(id)
    expect(s.voided_at).not.toBeNull()
    expect(s.score_percentage).toBeNull()
    expect(s.passed).toBeNull()
    expect(s.correct_count).toBe(0)
    expect(s.end_reason).toBe('misconduct')
    expect(s.end_reason_text).toBe(text)
  }
  const expectUntouched = async (w: World, before: Row) => {
    expect(await sessionRow(w.session)).toEqual(before)
    expect((await codeRow(w.code)).voided_at).toBeNull()
  }

  it('AC1: admin voids a finished passed attempt of an open sitting; ended_at kept, score removed, trimmed text stored, code untouched', async () => {
    const w = await world()
    const before = await sessionRow(w.session)
    const codeBefore = await codeRow(w.code)
    expect(before.passed).toBe(true)
    expect(before.voided_at).toBeNull()
    const r = await endAdmin(w.session, '  copied notes  ')
    expect(r.error).toBeNull()
    await expectVoided(w.session, 'copied notes')
    expect((await sessionRow(w.session)).ended_at).toBe(before.ended_at)
    const c = await codeRow(w.code)
    expect(c.consumed_at).toBe(codeBefore.consumed_at)
    expect(c.voided_at).toBeNull()
    expect(c.voided_by).toBeNull()
    expect(c.void_reason).toBeNull()
  })

  it('AC2: same result on a closed sitting and on a finished failed attempt', async () => {
    const closed = await world({ state: 'closed' })
    expect((await sessionRow(closed.session)).passed).toBe(true)
    expect((await endAdmin(closed.session, 'closed one')).error).toBeNull()
    await expectVoided(closed.session, 'closed one')
    const failed = await world({ answer: 'wrong' })
    expect((await sessionRow(failed.session)).passed).toBe(false)
    expect((await endAdmin(failed.session, 'failed one')).error).toBeNull()
    await expectVoided(failed.session, 'failed one')
    expect((await codeRow(failed.code)).voided_at).toBeNull()
  })

  it('AC3: derived rows kept; fsrs last_was_correct recomputed from counted responses (a) wrong->false, (b) exam-only->NULL, (c) later practice kept; discovery counts follow', async () => {
    const w = await world({ practiceBefore: [[0, false]] })
    const [q0, q1, q2] = [q.mcIds[0] as string, q.mcIds[1] as string, q.mcIds[2] as string]
    await practice(w.studentId, w.client, [[2, false]])
    const cardsBefore = await fsrs(w.studentId)
    expect(cardsBefore.get(q0)).toBe(true)
    expect(cardsBefore.get(q1)).toBe(true)
    expect(cardsBefore.get(q2)).toBe(false)
    const discovery = async () => {
      const r = rows(await w.client.rpc('get_discovery_counts'), 'discovery')
      const sum = (k: string) => r.reduce((a, x) => a + Number(x[k]), 0)
      return { incorrect: sum('n_incorrect'), unseen: sum('n_unseen') }
    }
    const dBefore = await discovery()
    const sr = await rowsOf('student_responses', 'student_id', w.studentId)
    const qsa = await rowsOf('quiz_session_answers', 'session_id', w.session)
    expect(sr.length).toBeGreaterThan(0)
    expect(qsa.length).toBeGreaterThan(0)
    const active = one(
      await admin.from('users').select('last_active_at').eq('id', w.studentId).single(),
      'user',
    ).last_active_at
    expect((await endAdmin(w.session)).error).toBeNull()
    expect(await rowsOf('student_responses', 'student_id', w.studentId)).toEqual(sr)
    expect(await rowsOf('quiz_session_answers', 'session_id', w.session)).toEqual(qsa)
    expect(
      one(await admin.from('users').select('last_active_at').eq('id', w.studentId).single(), 'user')
        .last_active_at,
    ).toBe(active)
    const cards = await fsrs(w.studentId)
    expect(cards.get(q0)).toBe(false)
    expect(cards.has(q1)).toBe(true)
    expect(cards.get(q1)).toBeNull()
    expect(cards.get(q2)).toBe(false)
    const dAfter = await discovery()
    expect(dAfter.incorrect).toBe(dBefore.incorrect + 1)
    expect(dAfter.unseen).toBe(dBefore.unseen + 1)
  })

  it('AC4: pass gate, pair state, live counts, rosters, history and subject scores follow the voided attempt; the attempt still counts', async () => {
    const w = await world()
    expect(pair(w).out).toBe('1:true')
    expect(finishedCount(w.sitting)).toBe('1')
    const gate = () =>
      psql(`SELECT private.sitting_pass_gate('${org}', '${w.studentId}', '${subjectId}');`)
    expect(gate().err).toContain('already_passed')
    const scoresBefore = rows(
      await w.client.rpc('get_subject_scores', { p_student_id: w.studentId }),
      'scores',
    )
    expect(scoresBefore.some((r) => r.subject_id === subjectId)).toBe(true)
    expect((await endAdmin(w.session)).error).toBeNull()
    expect(gate().err).toBe('')
    expect(pair(w).out).toBe('1:false')
    expect(finishedCount(w.sitting)).toBe('0')
    const inv = rows(
      await (clients.i1 as Client).rpc('list_invigilation_roster', {
        p_sitting_id: w.sitting,
        p_limit: 50,
        p_offset: 0,
      }),
      'inv roster',
    ).find((r) => r.session_id === w.session)
    expect(inv, 'inv roster entry').toBeDefined()
    expect(inv?.status).toBe('voided_attempt')
    expect(inv?.end_reason).toBe('misconduct')
    expect(inv, 'inv roster entry').toHaveProperty('score', null)
    const adm = rows(
      await (clients.a1 as Client).rpc('list_exam_sitting_roster', { p_sitting_id: w.sitting }),
      'admin roster',
    )
    expect(JSON.stringify(adm)).toContain('voided_attempt')
    expect(JSON.stringify(adm)).toContain('misconduct')
    const hist = rows(await w.client.rpc('list_my_internal_exam_history'), 'history')
    const h = hist.find((r) => r.id === w.session)
    expect(h, 'history row for the session').toBeDefined()
    expect(h?.end_reason).toBe('misconduct')
    expect(h?.score_percentage ?? null).toBeNull()
    expect(h?.passed ?? null).toBeNull()
    const scoresAfter = rows(
      await w.client.rpc('get_subject_scores', { p_student_id: w.studentId }),
      'scores',
    )
    expect(scoresAfter.some((r) => r.subject_id === subjectId)).toBe(false)
  })

  it('AC5: instructor, student, soft-deleted admin and anon are refused; no write, no audit', async () => {
    const w = await world()
    const before = await sessionRow(w.session)
    const auditsBefore = await auditCount(w.session)
    expect((await end(clients.i1 as Client, w.session)).error?.message).toBe('not_admin')
    expect((await end(w.client, w.session)).error?.message).toBe('not_admin')
    const a = await end(anon, w.session)
    expect(a.error?.code).toBe('42501')
    must(
      await admin
        .from('users')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', ids.a3 as string)
        .select('id')
        .single(),
      'soft delete admin',
    )
    expect((await end(clients.a3 as Client, w.session)).error?.message).toBe('not_admin')
    await expectUntouched(w, before)
    expect(await auditCount(w.session)).toBe(auditsBefore)
  })

  it('AC6: org-B admin and unknown id give the same sitting_not_found; null session invalid_input; soft-deleted, non-internal_exam and legacy sessions sitting_not_found', async () => {
    const w = await world()
    const before = await sessionRow(w.session)
    const foreign = await end(clients.b1 as Client, w.session)
    const unknown = await endAdmin('00000000-0000-4000-a000-0000000000ff')
    expect(foreign.error?.message).toBe('sitting_not_found')
    expect(unknown.error?.message).toBe('sitting_not_found')
    expect(foreign.error?.message).toBe(unknown.error?.message)
    expect((await endAdmin(null as unknown as string)).error?.message).toBe('invalid_input')
    const del = await world()
    must(
      await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', del.session)
        .select('id')
        .single(),
      'soft delete session',
    )
    expect((await endAdmin(del.session)).error?.message).toBe('sitting_not_found')
    const quick = await world({ mode: 'quick_quiz', finish: false })
    expect((await endAdmin(quick.session)).error?.message).toBe('sitting_not_found')
    const legacy = await world()
    must(
      await admin
        .from('internal_exam_codes')
        .update({ sitting_entry_id: null })
        .eq('id', legacy.code)
        .select('id')
        .single(),
      'legacy code',
    )
    expect((await endAdmin(legacy.session)).error?.message).toBe('sitting_not_found')
    await expectUntouched(w, before)
  })

  it('AC7: running and overdue-unfinished attempts give attempt_not_finished; row and code unchanged', async () => {
    const running = await world({ finish: false })
    const rb = await sessionRow(running.session)
    expect((await endAdmin(running.session)).error?.message).toBe('attempt_not_finished')
    await expectUntouched(running, rb)
    const overdue = await world({ finish: false })
    must(
      await admin
        .from('quiz_sessions')
        .update({
          time_limit_seconds: 1800,
          extra_seconds: 0,
          started_at: new Date(Date.now() - 7200_000).toISOString(),
        })
        .eq('id', overdue.session)
        .select('id')
        .single(),
      'backdate',
    )
    const ob = await sessionRow(overdue.session)
    expect((await endAdmin(overdue.session)).error?.message).toBe('attempt_not_finished')
    await expectUntouched(overdue, ob)
  })

  it('AC8: already voided (admin void, technical end, misconduct end of a running attempt, second call) gives attempt_voided; stored reason and text unchanged', async () => {
    const a1 = clients.a1 as Client
    const i1 = clients.i1 as Client
    const viaVoid = await world({ finish: false })
    expect(
      (await a1.rpc('void_internal_exam_code', { p_code_id: viaVoid.code, p_reason: 'lost' }))
        .error,
    ).toBeNull()
    const technical = await world({ finish: false })
    expect(
      (
        await i1.rpc('end_internal_attempt', {
          p_session_id: technical.session,
          p_reason: 'technical',
          p_text: 'Power cut',
        })
      ).error,
    ).toBeNull()
    const running = await world({ finish: false })
    expect(
      (
        await i1.rpc('end_internal_attempt', {
          p_session_id: running.session,
          p_reason: 'misconduct',
          p_text: 'Phone',
        })
      ).error,
    ).toBeNull()
    const twice = await world()
    expect((await endAdmin(twice.session, 'first')).error).toBeNull()
    for (const w of [viaVoid, technical, running, twice]) {
      const before = await sessionRow(w.session)
      const r = await endAdmin(w.session, 'second')
      expect(r.error?.message).toBe('attempt_voided')
      expect(await sessionRow(w.session)).toEqual(before)
    }
    expect((await sessionRow(twice.session)).end_reason_text).toBe('first')
  })

  it('AC9: NULL, empty, whitespace-only and 501-char text give invalid_input; 500 chars succeeds', async () => {
    const w = await world()
    const before = await sessionRow(w.session)
    for (const t of [null, '', '   ', 'x'.repeat(501)]) {
      expect((await endAdmin(w.session, t)).error?.message, String(t?.length)).toBe('invalid_input')
    }
    await expectUntouched(w, before)
    expect((await endAdmin(w.session, 'x'.repeat(500))).error).toBeNull()
    await expectVoided(w.session, 'x'.repeat(500))
  })

  it('AC10: soft-deleted sitting gives sitting_not_found; scheduled sitting holding a finished attempt gives sitting_not_open', async () => {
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
    expect((await endAdmin(gone.session)).error?.message).toBe('sitting_not_found')
    const sched = await world({ state: 'scheduled', finish: false })
    must(
      await admin
        .from('quiz_sessions')
        .update({ ended_at: new Date().toISOString() })
        .eq('id', sched.session)
        .select('id')
        .single(),
      'finish on scheduled',
    )
    expect((await endAdmin(sched.session)).error?.message).toBe('sitting_not_open')
  })

  it('AC11: exactly one attempt_ended audit {sitting_id, student_id, reason, was_finished}, actor admin; no code_voided/completed/expired; refusals add none', async () => {
    const w = await world()
    const completedBefore = await audits('internal_exam.completed', w.session)
    const total = await auditCount(w.session)
    expect((await endAdmin(w.session, 'SECRETTEXT-f')).error).toBeNull()
    const a = await audits('internal_exam.attempt_ended', w.session)
    expect(a).toHaveLength(1)
    expect(a[0]?.metadata).toEqual({
      sitting_id: w.sitting,
      student_id: w.studentId,
      reason: 'misconduct',
      was_finished: true,
    })
    expect(a[0]?.actor_role).toBe('admin')
    expect(a[0]?.actor_id).toBe(ids.a1)
    expect(await audits('internal_exam.code_voided', w.code)).toHaveLength(0)
    expect(await audits('internal_exam.completed', w.session)).toHaveLength(completedBefore.length)
    expect(await audits('internal_exam.expired', w.session)).toHaveLength(0)
    expect(await auditCount(w.session)).toBe((total ?? 0) + 1)
    const afterOk = await auditCount(w.session)
    expect((await endAdmin(w.session)).error?.message).toBe('attempt_voided')
    expect((await end(clients.i1 as Client, w.session)).error?.message).toBe('not_admin')
    expect(await auditCount(w.session)).toBe(afterOk)
    expect(
      psql(`SELECT count(*) FROM public.audit_events WHERE metadata::text LIKE '%SECRETTEXT%';`)
        .out,
    ).toBe('0')
  })

  it('AC12: two admins race with one winner; void_internal_exam_code on the voided code gives cannot_void_finished_attempt; finish race stays consistent', async () => {
    const w = await world()
    const [x, y] = await Promise.all([
      end(clients.a1 as Client, w.session, 'one'),
      end(clients.a2 as Client, w.session, 'two'),
    ])
    const errs = [x.error?.message, y.error?.message].sort()
    expect(errs).toEqual(['attempt_voided', undefined].sort())
    const s = await sessionRow(w.session)
    expect(['one', 'two']).toContain(s.end_reason_text)
    const v = await (clients.a1 as Client).rpc('void_internal_exam_code', {
      p_code_id: w.code,
      p_reason: 'again',
    })
    expect(v.error?.message).toBe('cannot_void_finished_attempt')
    expect((await codeRow(w.code)).voided_at).toBeNull()
    const run = await world({ finish: false, answer: 'right' })
    const [e, f] = await Promise.all([endAdmin(run.session), finishRpc(run.client, run.session)])
    expect(f.error).toBeNull()
    const after = await sessionRow(run.session)
    expect(after.ended_at).not.toBeNull()
    if (e.error === null) {
      expect(after.voided_at).not.toBeNull()
      expect(after.end_reason).toBe('misconduct')
    } else {
      expect(e.error.message).toBe('attempt_not_finished')
      expect(after.voided_at).toBeNull()
    }
  })

  it('AC13: student finish replay after the call returns score 0 and passed NULL, adds no audit and no answers', async () => {
    const w = await world()
    expect((await endAdmin(w.session)).error).toBeNull()
    const qsa = await rowsOf('quiz_session_answers', 'session_id', w.session)
    const total = await auditCount(w.session)
    const r = await finishRpc(w.client, w.session)
    expect(r.error).toBeNull()
    expect(r.data).toMatchObject({ passed: null })
    const d = r.data
    const score =
      d && typeof d === 'object' && 'score_percentage' in d ? d.score_percentage : undefined
    expect(
      typeof score === 'number' ||
        (typeof score === 'string' && score.trim() !== '' && Number.isFinite(Number(score))),
      'replay score is numeric',
    ).toBe(true)
    expect(Number(score)).toBe(0)
    expect(await auditCount(w.session)).toBe(total)
    expect(await rowsOf('quiz_session_answers', 'session_id', w.session)).toEqual(qsa)
  })

  it('AC14: ACL, one overload, SECURITY DEFINER, search_path and VOLATILE', () => {
    const r = psql(
      `SELECT count(*) || ':' || bool_and(NOT has_function_privilege('public', p.oid, 'EXECUTE')) || ':' || bool_and(NOT has_function_privilege('anon', p.oid, 'EXECUTE')) || ':' || bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')) || ':' || bool_and(p.prosecdef) || ':' || bool_and(p.provolatile = 'v') || ':' || bool_and(array_to_string(p.proconfig, ',') ~ 'search_path=.?public.?, .?pg_temp') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = '${FN}';`,
    )
    expect(r.err).toBe('')
    expect(r.out).toBe('1:true:true:true:true:true:true')
  })

  it('AC15: only end_internal_attempt and the new RPC write end_reason; body has no internal_exam_codes update, quiz_session_answers or student_responses read; reads the view; columns stay ungranted', () => {
    const stripped = (src: string) =>
      `regexp_replace(regexp_replace(${src}, '/\\*.*?\\*/', '', 'g'), '--[^\n]*', '', 'g')`
    const w = psql(
      `SELECT n.nspname || '.' || p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public','private') AND ${stripped('p.prosrc')} ~* '\\mUPDATE\\s+(public\\.)?quiz_sessions\\M[^;]*\\mSET\\M[^;]*\\mend_reason(_text)?\\s*=' ORDER BY 1;`,
    )
    expect(w.err).toBe('')
    expect(w.out.split('\n').filter(Boolean)).toEqual([
      `public.${FN}`,
      'public.end_internal_attempt',
    ])
    const body = (re: string) =>
      psql(
        `SELECT p.prosrc ~* '${re}' FROM pg_proc p WHERE p.proname = '${FN}' AND p.pronamespace = 'public'::regnamespace;`,
      ).out
    expect(body('\\mupdate\\s+(public\\.)?internal_exam_codes\\M')).toBe('f')
    expect(body('quiz_session_answers')).toBe('f')
    expect(body('\\m(from|join)\\s+(public\\.)?student_responses\\M')).toBe('f')
    expect(body('\\mupdate\\s+(public\\.)?fsrs_cards\\M')).toBe('t')
    expect(body('counted_student_responses')).toBe('t')
    for (const col of ['end_reason', 'end_reason_text']) {
      const r = psql(
        `SELECT has_column_privilege('authenticated', 'public.quiz_sessions', '${col}', 'UPDATE');`,
      )
      expect(r.out, col).toBe('f')
    }
  })

  it('AC16: generated types carry the new function with (p_session_id, p_text) args', () => {
    const src = readFileSync(resolve(__dirname, '../types.ts'), 'utf8')
    expect(src).toMatch(
      new RegExp(
        `${FN}: \\{\\s*Args: \\{ p_session_id: string; p_text: string \\}\\s*Returns: undefined`,
      ),
    )
  })
})
