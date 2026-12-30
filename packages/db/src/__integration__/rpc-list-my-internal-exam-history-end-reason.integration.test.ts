import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asPerson } from './as-person'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { DEVICE } from './finish-fixture'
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
const FN = 'list_my_internal_exam_history'
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>
type Row = Record<string, unknown>

const COLUMNS = [
  'id',
  'subject_id',
  'subject_name',
  'subject_short',
  'started_at',
  'ended_at',
  'score_percentage',
  'passed',
  'total_questions',
  'answered_count',
  'attempt_number',
  'voided_at',
  'end_reason',
  'end_actor',
]

const must = <T = Row>(
  r: { data: unknown; error: { message: string } | null },
  label: string,
): T => {
  expect(r.error, label).toBeNull()
  expect(r.data, label).toEqual(expect.anything())
  return r.data as T
}

/** #1778 PR 3.16d: list_my_internal_exam_history returns end_reason (category only). */
describe('RPC: list_my_internal_exam_history end_reason', () => {
  const suffix = fixtureSuffix()
  let org = ''
  let otherOrg = ''
  let subjectId = ''
  let subjectB = ''
  let q: TypedQuestionIds
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  let refsB: Awaited<ReturnType<typeof seedReferenceData>>
  const ids: Record<string, string> = {}
  const clients: Record<string, Client> = {}
  const userIds: string[] = []
  const otherUserIds: string[] = []
  let n = 0

  async function mkUser(
    o: string,
    t: string,
    role: 'admin' | 'instructor' | 'student',
    l: string[],
  ) {
    const email = `hr-${t}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId: o, email, password: PW, role })
    l.push(id)
    ids[t] = id
    clients[t] = await getAuthenticatedClient({ email, password: PW })
  }

  beforeAll(async () => {
    org = await createTestOrg({ admin, name: `hr ${suffix}`, slug: `hr-${suffix}` })
    otherOrg = await createTestOrg({ admin, name: `hro ${suffix}`, slug: `hro-${suffix}` })
    await mkUser(org, 'a1', 'admin', userIds)
    await mkUser(org, 'i1', 'instructor', userIds)
    for (const t of [
      's1',
      's2',
      's3',
      's4',
      's5',
      's6',
      's7',
      's8',
      's9',
      's10',
      's11',
      's12',
      's13',
      's14',
      's15',
    ])
      await mkUser(org, t, 'student', userIds)
    await mkUser(otherOrg, 'xa', 'admin', otherUserIds)
    await mkUser(otherOrg, 'xi', 'instructor', otherUserIds)
    await mkUser(otherOrg, 'sx', 'student', otherUserIds)
    refs = await seedReferenceData({
      admin,
      subjectCode: `HR${suffix}`,
      subjectName: `Hr ${suffix}`,
      topicCode: `HR${suffix}-01`,
      topicName: `Hr Topic ${suffix}`,
    })
    subjectId = refs.subjectId
    refsB = await seedReferenceData({
      admin,
      subjectCode: `HB${suffix}`,
      subjectName: `Hb ${suffix}`,
      topicCode: `HB${suffix}-01`,
      topicName: `Hb Topic ${suffix}`,
    })
    subjectB = refsB.subjectId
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
    await attempt(async () => {
      for (const o of [org, otherOrg]) {
        const r = await admin.from('internal_exam_codes').delete().eq('organization_id', o)
        if (r.error) throw new Error(r.error.message)
      }
    })
    const a = await attempt(() => cleanupTestData({ admin, orgId: org, userIds }))
    const b = await attempt(() =>
      cleanupTestData({ admin, orgId: otherOrg, userIds: otherUserIds }),
    )
    if (a && b) await attempt(() => cleanupReferenceData({ admin, refs: [refs, refsB] }))
    if (errors.length > 0) throw new AggregateError(errors, 'afterAll cleanup failed')
  }, 120_000)

  /** Running internal_exam session + consumed code in a fresh open sitting invigilated by i1. */
  async function seed(student: string, orgId = org, ageSeconds = 600, subj = subjectId) {
    const sid = ids[student] as string
    const foreign = orgId !== org
    const day = new Date()
    day.setUTCHours(23, 0, 0, 0)
    const sitting = must<{ id: string }>(
      await admin
        .from('exam_sittings')
        .insert({
          organization_id: orgId,
          scheduled_at: day.toISOString(),
          mode: 'remote',
          invigilator_id: foreign ? ids.xi : ids.i1,
          created_by: foreign ? ids.xa : ids.a1,
          started_at: new Date(Date.now() - 5000).toISOString(),
          started_by: foreign ? ids.xa : ids.a1,
        })
        .select('id')
        .single(),
      'sitting',
    ).id
    await admin
      .from('exam_sitting_candidates')
      .insert({ organization_id: orgId, sitting_id: sitting, user_id: sid })
    const entry = must<{ id: string }>(
      await admin
        .from('exam_sitting_entries')
        .insert({
          organization_id: orgId,
          sitting_id: sitting,
          user_id: sid,
          subject_id: subj,
        })
        .select('id')
        .single(),
      'entry',
    ).id
    const qids = q.mcIds.slice(0, 3)
    const session = must<{ id: string }>(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: orgId,
          student_id: sid,
          mode: 'internal_exam',
          subject_id: subj,
          config: { pass_mark: 75, question_ids: qids },
          total_questions: qids.length,
          started_at: new Date(Date.now() - ageSeconds * 1000).toISOString(),
        })
        .select('id')
        .single(),
      'session',
    ).id
    const code = must<{ id: string }>(
      await admin
        .from('internal_exam_codes')
        .insert({
          code: `HR${suffix}${++n}`,
          subject_id: subj,
          student_id: sid,
          issued_by: foreign ? ids.xa : ids.a1,
          organization_id: orgId,
          sitting_entry_id: entry,
          expires_at: new Date(Date.now() + 7_200_000).toISOString(),
          consumed_at: new Date().toISOString(),
          consumed_session_id: session,
        })
        .select('id')
        .single(),
      'code',
    ).id
    return { session, code, sitting }
  }

  const endAs = async (
    session: string,
    reason: 'misconduct' | 'technical',
    who: 'a1' | 'i1' = 'i1',
  ) =>
    expect(
      (
        await (clients[who] as Client).rpc('end_internal_attempt', {
          p_session_id: session,
          p_reason: reason,
          p_text: 'note',
        })
      ).error,
    ).toBeNull()
  const history = async (c: Client) => must<Row[]>(await c.rpc(FN), FN)
  const find = (rows: Row[], id: string) => rows.find((r) => r.id === id) as Row

  it('AC1: own misconduct-ended session reports end_reason misconduct, voided_at set, score and passed NULL', async () => {
    const w = await seed('s1')
    await endAs(w.session, 'misconduct')
    const row = find(await history(clients.s1 as Client), w.session)
    expect(row.end_reason).toBe('misconduct')
    expect(row.end_actor).toBe('invigilator')
    expect(row.voided_at).not.toBeNull()
    expect(row.score_percentage).toBeNull()
    expect(row.passed).toBeNull()
  })

  it('AC2: own technical-ended session reports end_reason technical and voided_at set', async () => {
    const w = await seed('s2')
    await endAs(w.session, 'technical', 'a1')
    const row = find(await history(clients.s2 as Client), w.session)
    expect(row.end_reason).toBe('technical')
    expect(row.end_actor).toBe('admin')
    expect(row.voided_at).not.toBeNull()
  })

  it('AC3: finished, admin-voided and running sessions report end_reason NULL', async () => {
    const sc = clients.s3 as Client
    const fin = await seed('s3')
    const fr = await sc.rpc('finish_quiz_session', {
      p_session_id: fin.session,
      p_device_id: DEVICE,
    })
    expect(fr.error).toBeNull()
    const vd = await seed('s3')
    const vr = await (clients.a1 as Client).rpc('void_internal_exam_code', {
      p_code_id: vd.code,
      p_reason: 'cheating',
    })
    expect(vr.error).toBeNull()
    const run = await seed('s3')
    const rows = await history(sc)
    expect(find(rows, fin.session).end_reason).toBeNull()
    expect(find(rows, fin.session).end_actor).toBeNull()
    expect('end_reason' in find(rows, fin.session)).toBe(true)
    expect(find(rows, vd.session).voided_at).not.toBeNull()
    expect(find(rows, vd.session).end_reason).toBeNull()
    expect(find(rows, vd.session).end_actor).toBeNull()
    expect(find(rows, run.session).end_reason).toBeNull()
    expect(find(rows, run.session).end_actor).toBeNull()
    expect('end_reason' in find(rows, run.session)).toBe(true)
  })

  it('AC4: exactly the 14 columns in order; attempt_number counts misconduct ends; ordered started_at DESC', async () => {
    const older = await seed('s4', org, 900)
    await endAs(older.session, 'misconduct')
    const newer = await seed('s4', org, 300)
    const rows = await history(clients.s4 as Client)
    for (const r of rows) expect(Object.keys(r)).toEqual(COLUMNS)
    expect(rows.map((r) => r.id)).toEqual([newer.session, older.session])
    expect(find(rows, older.session).attempt_number).toBe(1)
    expect(find(rows, newer.session).attempt_number).toBe(2)
    expect(find(rows, older.session).subject_id).toBe(subjectId)
    expect(find(rows, older.session).total_questions).toBe(3)
    expect(find(rows, older.session).answered_count).toBe(0)
  })

  it("AC5: other students' sessions (same org and foreign org) never appear; B ending shows only in B's call", async () => {
    const b = await seed('s5')
    const x = await seed('sx', otherOrg)
    const a = await seed('s6')
    await endAs(b.session, 'misconduct')
    const aRows = await history(clients.s6 as Client)
    const bRows = await history(clients.s5 as Client)
    expect(aRows.map((r) => r.id)).toContain(a.session)
    for (const id of [b.session, x.session]) expect(aRows.map((r) => r.id)).not.toContain(id)
    expect(find(bRows, b.session).end_reason).toBe('misconduct')
    expect(bRows.map((r) => r.id)).not.toContain(a.session)
    expect(bRows.map((r) => r.id)).not.toContain(x.session)
  })

  it('AC6: PUBLIC/anon cannot execute, authenticated can; one overload; anon call denied 42501', async () => {
    const r = psql(
      `SELECT count(*) || ':' || bool_and(NOT has_function_privilege('public', p.oid, 'EXECUTE')) || ':' || bool_and(NOT has_function_privilege('anon', p.oid, 'EXECUTE')) || ':' || bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = '${FN}';`,
    )
    expect(r.err).toBe('')
    expect(r.out).toBe('1:true:true:true')
    const anon = await getAnonClient().rpc(FN)
    expect(anon.error?.code).toBe('42501')
  })

  it('AC7: no uid raises not_authenticated; soft-deleted caller raises user not found or inactive; soft-deleted session excluded', async () => {
    expect((await admin.rpc(FN)).error?.message).toBe('not_authenticated')

    const w = await seed('s7')
    expect(find(await history(clients.s7 as Client), w.session)).toBeDefined()
    must(
      await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', w.session)
        .select('id'),
      'soft-delete session',
    )
    expect((await history(clients.s7 as Client)).map((r) => r.id)).not.toContain(w.session)

    const del = await admin
      .from('users')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', ids.s7 as string)
      .select('id')
    expect(del.error).toBeNull()
    try {
      const r = await asPerson(ids.s7 as string).rpc(FN)
      expect(r.error?.message ?? '').toContain('user not found or inactive')
      expect(r.data).toBeNull()
    } finally {
      await admin
        .from('users')
        .update({ deleted_at: null })
        .eq('id', ids.s7 as string)
    }
  })

  it('AC8: source has no UPDATE/INSERT/DELETE; SECURITY DEFINER with search_path=public, pg_temp; reads end_reason', () => {
    const r = psql(
      `SELECT p.prosecdef || ':' || (p.prosrc ~* '\\m(update|insert|delete)\\M') || ':' || (p.prosrc ~ 'end_reason') || ':' || array_to_string(p.proconfig, ',') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = '${FN}';`,
    )
    expect(r.err).toBe('')
    expect(r.out).toBe('true:false:true:search_path=public, pg_temp')
  })

  const finish = async (student: string, session: string) =>
    expect(
      (
        await (clients[student] as Client).rpc('finish_quiz_session', {
          p_session_id: session,
          p_device_id: DEVICE,
        })
      ).error,
    ).toBeNull()

  it('AC9: a technical-ended attempt between two finished ones is unnumbered and the next finished one takes number 2', async () => {
    const t1 = await seed('s10', org, 900)
    await finish('s10', t1.session)
    const t2 = await seed('s10', org, 600)
    await endAs(t2.session, 'technical')
    const t3 = await seed('s10', org, 300)
    await finish('s10', t3.session)
    const rows = await history(clients.s10 as Client)
    expect(find(rows, t1.session).attempt_number).toBe(1)
    expect(find(rows, t2.session).attempt_number).toBeNull()
    expect(find(rows, t2.session).voided_at).not.toBeNull()
    expect(find(rows, t2.session).end_reason).toBe('technical')
    expect(find(rows, t3.session).attempt_number).toBe(2)
  })

  it('AC10: a misconduct-ended attempt keeps its number and the next finished attempt follows it', async () => {
    const m1 = await seed('s11', org, 900)
    await endAs(m1.session, 'misconduct')
    const f2 = await seed('s11', org, 300)
    await finish('s11', f2.session)
    const rows = await history(clients.s11 as Client)
    expect(find(rows, m1.session).attempt_number).toBe(1)
    expect(find(rows, f2.session).attempt_number).toBe(2)
  })

  it('AC11: an admin-voided attempt is unnumbered and a later finished attempt takes the next number', async () => {
    const v = await seed('s12', org, 900)
    const vr = await (clients.a1 as Client).rpc('void_internal_exam_code', {
      p_code_id: v.code,
      p_reason: 'cheating',
    })
    expect(vr.error).toBeNull()
    const f = await seed('s12', org, 300)
    await finish('s12', f.session)
    const rows = await history(clients.s12 as Client)
    expect(find(rows, v.session).voided_at).not.toBeNull()
    expect(find(rows, v.session).attempt_number).toBeNull()
    expect(find(rows, f.session).attempt_number).toBe(1)
  })

  it('AC12: attempt numbers are independent per subject', async () => {
    const a1 = await seed('s13', org, 900)
    await endAs(a1.session, 'technical')
    const a2 = await seed('s13', org, 600)
    await finish('s13', a2.session)
    const b1 = await seed('s13', org, 300, subjectB)
    await finish('s13', b1.session)
    const rows = await history(clients.s13 as Client)
    expect(find(rows, a1.session).attempt_number).toBeNull()
    expect(find(rows, a2.session).attempt_number).toBe(1)
    expect(find(rows, b1.session).attempt_number).toBe(1)
  })

  it("AC13: another student's voided sessions never change the caller's numbers or rows", async () => {
    const other = await seed('s9', org, 900)
    await endAs(other.session, 'technical')
    const mine = await seed('s14', org, 600)
    await finish('s14', mine.session)
    const rows = await history(clients.s14 as Client)
    expect(rows.map((r) => r.id)).toEqual([mine.session])
    expect(find(rows, mine.session).attempt_number).toBe(1)
    const theirs = await history(clients.s9 as Client)
    expect(find(theirs, other.session).attempt_number).toBeNull()
  })

  it('AC14: history attempt_number equals the roster attempt_number; an uncounted session matches a NULL roster number', async () => {
    const fin = await seed('s15', org, 900)
    await finish('s15', fin.session)
    const tech = await seed('s15', org, 300)
    await endAs(tech.session, 'technical')
    const rows = await history(clients.s15 as Client)
    const rosterNumber = async (sitting: string, session: string) => {
      const roster = must<Row[]>(
        await (clients.a1 as Client).rpc('list_exam_sitting_roster', { p_sitting_id: sitting }),
        'roster',
      )
      const entries = roster.flatMap((p) => (p.entries ?? []) as Row[])
      return (entries.find((e) => e.session_id === session) as Row).attempt_number
    }
    const finRoster = await rosterNumber(fin.sitting, fin.session)
    expect(finRoster).toBe(1)
    expect(find(rows, fin.session).attempt_number).toBe(finRoster)
    const techRoster = await rosterNumber(tech.sitting, tech.session)
    expect(techRoster).toBeNull()
    expect(find(rows, tech.session).attempt_number).toBe(techRoster)
  })
})
