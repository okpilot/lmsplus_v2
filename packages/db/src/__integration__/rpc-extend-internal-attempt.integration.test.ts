// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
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
const REASON = 'Technical fault at the desk'
const LIMIT = 1800
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>
type Row = Record<string, unknown>
type SittingState = 'scheduled' | 'open' | 'closed' | 'cancelled'

const must = <T = Row>(
  r: { data: unknown; error: { message: string } | null },
  label: string,
): T => {
  expect(r.error, label).toBeNull()
  expect(r.data, label).toEqual(expect.anything())
  return r.data as T
}

/** #1778 PR 3.20: extend_internal_attempt + roster extra_seconds. */
describe('RPC: extend_internal_attempt', () => {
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
    const email = `xt-${t}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId: o, email, password: PW, role })
    l.push(id)
    ids[t] = id
    clients[t] = await getAuthenticatedClient({ email, password: PW })
    return { id, email }
  }

  beforeAll(async () => {
    org = await createTestOrg({ admin, name: `xt ${suffix}`, slug: `xt-${suffix}` })
    otherOrg = await createTestOrg({ admin, name: `xto ${suffix}`, slug: `xto-${suffix}` })
    await mkUser(org, 'a1', 'admin', userIds)
    await mkUser(org, 'i1', 'instructor', userIds)
    await mkUser(org, 'i2', 'instructor', userIds)
    await mkUser(org, 'i3', 'instructor', userIds)
    await mkUser(otherOrg, 'b1', 'admin', otherUserIds)
    await mkUser(otherOrg, 'bi1', 'instructor', otherUserIds)
    refs = await seedReferenceData({
      admin,
      subjectCode: `XT${suffix}`,
      subjectName: `Xt ${suffix}`,
      topicCode: `XT${suffix}-01`,
      topicName: `Xt Topic ${suffix}`,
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

  type World = { studentId: string; client: Client; session: string; sitting: string }
  type Opts = {
    state?: SittingState
    age?: number
    limit?: number | null
    extra?: number
    ended?: boolean
    mode?: string
    invigilator?: string
  }

  /** Fresh student + internal_exam session started `age` s ago, limit LIMIT, in a sitting invigilated by i1. */
  async function world(o: Opts = {}): Promise<World> {
    const s = await mkUser(org, `s${++n}`, 'student', userIds)
    const sKey = `s${n}`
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
    if (state === 'cancelled') {
      row.deleted_at = new Date(Date.now() - 4000).toISOString()
      row.deleted_by = ids.a1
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
    const age = o.age ?? 600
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
          time_limit_seconds: o.limit === undefined ? LIMIT : o.limit,
          started_at: new Date(Date.now() - age * 1000).toISOString(),
          ended_at: o.ended ? new Date().toISOString() : null,
        })
        .select('id')
        .single(),
      'session',
    ).id
    if (o.extra) {
      must(
        await admin
          .from('quiz_sessions')
          .update({ extra_seconds: o.extra })
          .eq('id', session)
          .select('id')
          .single(),
        'extra',
      )
    }
    must(
      await admin
        .from('internal_exam_codes')
        .insert({
          code: `XT${suffix}${++n}`,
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
    return { studentId: s.id, client: clients[sKey] as Client, session, sitting }
  }

  const extend = (
    c: Client | typeof anon,
    session: unknown,
    seconds: unknown,
    reason: unknown = REASON,
  ) =>
    c.rpc('extend_internal_attempt', {
      p_session_id: session as string,
      p_seconds: seconds as number,
      p_reason: reason as string,
    })
  const sessionRow = async (id: string) =>
    must<Row>(
      await admin
        .from('quiz_sessions')
        .select('extra_seconds, time_limit_seconds, ended_at, started_at')
        .eq('id', id)
        .single(),
      'session row',
    )
  const audits = async (resourceId: string) =>
    must<Row[]>(
      await admin
        .from('audit_events')
        .select('metadata, actor_id, resource_type')
        .eq('event_type', 'internal_exam.time_extended')
        .eq('resource_id', resourceId)
        .order('created_at'),
      'audits',
    )
  const roster = async (c: Client, sitting: string) =>
    must<Row[]>(
      await c.rpc('list_invigilation_roster', { p_sitting_id: sitting, p_limit: 50, p_offset: 0 }),
      'roster',
    )
  const backdate = async (id: string, age: number) =>
    expect(
      (
        await admin
          .from('quiz_sessions')
          .update({ started_at: new Date(Date.now() - age * 1000).toISOString() })
          .eq('id', id)
      ).error,
    ).toBeNull()

  it('AC1: the invigilating instructor extends +300/+600/+900; returns the new total, extra_seconds updated, time_limit_seconds unchanged', async () => {
    for (const p of [300, 600, 900]) {
      const w = await world()
      const r = await extend(clients.i1 as Client, w.session, p)
      expect(r.error).toBeNull()
      expect(r.data).toBe(p)
      const s = await sessionRow(w.session)
      expect(s.extra_seconds).toBe(p)
      expect(s.time_limit_seconds).toBe(LIMIT)
    }
  })

  it('AC2: admin extends any org attempt', async () => {
    const w = await world({ invigilator: ids.i2 })
    const r = await extend(clients.a1 as Client, w.session, 600)
    expect(r.error).toBeNull()
    expect(r.data).toBe(600)
  })

  it('AC3: 300 + 600 + 900 = 1800 accepted; any addition past 1800 gives extension_limit and no write', async () => {
    const w = await world()
    const i1 = clients.i1 as Client
    expect((await extend(i1, w.session, 300)).data).toBe(300)
    expect((await extend(i1, w.session, 600)).data).toBe(900)
    expect((await extend(i1, w.session, 900)).data).toBe(1800)
    const over = await extend(i1, w.session, 300)
    expect(over.error?.message).toContain('extension_limit')
    expect((await sessionRow(w.session)).extra_seconds).toBe(1800)
    expect(await audits(w.session)).toHaveLength(3)
  })

  it.each([0, 60, 301, 1200, -300, null])('AC4: p_seconds %s gives invalid_input', async (p) => {
    const w = await world()
    const r = await extend(clients.i1 as Client, w.session, p)
    expect(r.error?.message).toContain('invalid_input')
    expect((await sessionRow(w.session)).extra_seconds).toBe(0)
  })

  it.each([
    ['empty', ''],
    ['whitespace', ' \t\n '],
    ['501 chars', 'x'.repeat(501)],
    ['NULL', null],
  ])('AC5: reason %s gives invalid_input; no write, no audit', async (_n, reason) => {
    const w = await world()
    const r = await extend(clients.i1 as Client, w.session, 300, reason)
    expect(r.error?.message).toContain('invalid_input')
    expect((await sessionRow(w.session)).extra_seconds).toBe(0)
    expect(await audits(w.session)).toHaveLength(0)
  })

  it('AC5: NULL session id gives invalid_input; a 500-char reason is accepted', async () => {
    const r = await extend(clients.i1 as Client, null, 300)
    expect(r.error?.message).toContain('invalid_input')
    const w = await world()
    expect((await extend(clients.i1 as Client, w.session, 300, 'x'.repeat(500))).error).toBeNull()
  })

  it('AC6: ended, voided, finished and no-time-limit attempts give attempt_not_running', async () => {
    const i1 = clients.i1 as Client
    const fin = await world({ ended: true })
    expect((await extend(i1, fin.session, 300)).error?.message).toContain('attempt_not_running')
    const none = await world({ limit: null })
    expect((await extend(i1, none.session, 300)).error?.message).toContain('attempt_not_running')
    const ended = await world()
    const e = await i1.rpc('end_internal_attempt', {
      p_session_id: ended.session,
      p_reason: 'misconduct',
      p_text: 'Seen with phone',
    })
    expect(e.error).toBeNull()
    expect((await extend(i1, ended.session, 300)).error?.message).toContain('attempt_not_running')
    const finished = await world()
    const f = await finished.client.rpc('finish_quiz_session', {
      p_session_id: finished.session,
      p_device_id: DEVICE,
    })
    expect(f.error).toBeNull()
    expect((await extend(i1, finished.session, 300)).error?.message).toContain(
      'attempt_not_running',
    )
    for (const w of [fin, none, ended, finished]) {
      expect((await sessionRow(w.session)).extra_seconds).toBe(0)
      expect(await audits(w.session)).toHaveLength(0)
    }
  })

  it.each([0, 600])(
    'NG1: an attempt past limit + extra %s + 1 s is attempt_not_running, extra unchanged, no audit row',
    async (extra) => {
      const late = await world({ age: LIMIT + extra + 1, extra })
      expect((await extend(clients.i1 as Client, late.session, 300)).error?.message).toContain(
        'attempt_not_running',
      )
      expect((await sessionRow(late.session)).extra_seconds).toBe(extra)
      expect(await audits(late.session)).toHaveLength(0)
    },
  )

  it.each([0, 600])(
    'NG2: an attempt 5 s before limit + extra %s is accepted and returns extra + 300',
    async (extra) => {
      const live = await world({ age: LIMIT + extra - 5, extra })
      const r = await extend(clients.i1 as Client, live.session, 300)
      expect(r.error).toBeNull()
      expect(r.data).toBe(extra + 300)
    },
  )

  it('AC7: foreign sitting, unassigned instructor, org-B staff, unknown, soft-deleted and non-internal sessions give an identical sitting_not_found', async () => {
    const w = await world()
    const msgs: (string | undefined)[] = []
    for (const who of ['i2', 'i3', 'b1', 'bi1']) {
      msgs.push((await extend(clients[who] as Client, w.session, 300)).error?.message)
    }
    msgs.push((await extend(clients.i1 as Client, BAD, 300)).error?.message)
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
    msgs.push((await extend(clients.i1 as Client, del.session, 300)).error?.message)
    const quiz = await world({ mode: 'quick_quiz' })
    msgs.push((await extend(clients.i1 as Client, quiz.session, 300)).error?.message)
    expect(msgs).toEqual(Array(msgs.length).fill('sitting_not_found'))
    expect((await sessionRow(w.session)).extra_seconds).toBe(0)
    expect(await audits(w.session)).toHaveLength(0)
  })

  it('AC8: student and anon cannot call it; student direct UPDATE of extra_seconds is 42501', async () => {
    const w = await world()
    const s = await extend(w.client, w.session, 900)
    expect(s.error?.message).toBe('not_staff')
    const a = await extend(anon, w.session, 900)
    expect(a.error).not.toBeNull()
    expect(a.error?.message === 'not_staff' || a.error?.code === '42501').toBe(true)
    const u = await w.client
      .from('quiz_sessions')
      .update({ extra_seconds: 900 })
      .eq('id', w.session)
    expect(u.error?.code).toBe('42501')
    expect((await sessionRow(w.session)).extra_seconds).toBe(0)
  })

  it('AC9: a closed sitting still extends a running attempt; scheduled and cancelled give sitting_not_open', async () => {
    const i1 = clients.i1 as Client
    const closed = await world({ state: 'closed' })
    expect((await extend(i1, closed.session, 300)).data).toBe(300)
    for (const [state, token] of [
      ['scheduled', 'sitting_not_open'],
      ['cancelled', 'sitting_not_found'],
    ] as const) {
      const w = await world({ state })
      expect((await extend(i1, w.session, 300)).error?.message).toContain(token)
      expect((await sessionRow(w.session)).extra_seconds).toBe(0)
    }
  })

  it('AC10: an extended student saves and finishes inside the window; past the extended deadline save is session_expired and finish is expired', async () => {
    const save = (w: World) =>
      w.client.rpc('save_quiz_answer', {
        p_session_id: w.session,
        p_question_id: q.mcIds[0] as string,
        p_answer: RIGHT.mc,
        p_time_spent_ms: 1000,
        p_device_id: DEVICE,
      })
    const w = await world({ age: LIMIT - 20 })
    expect((await extend(clients.i1 as Client, w.session, 300)).error).toBeNull()
    await backdate(w.session, LIMIT + 100)
    expect((await save(w)).error).toBeNull()
    const fin = await w.client.rpc('finish_quiz_session', {
      p_session_id: w.session,
      p_device_id: DEVICE,
    })
    expect(fin.error).toBeNull()
    expect(fin.data).not.toHaveProperty('expired')
    expect((await sessionRow(w.session)).ended_at).not.toBeNull()
    const late = await world({ age: LIMIT - 20 })
    expect((await extend(clients.i1 as Client, late.session, 300)).error).toBeNull()
    await backdate(late.session, LIMIT + 300 + 31)
    expect((await save(late)).error?.message).toContain('session_expired')
    const lf = await late.client.rpc('finish_quiz_session', {
      p_session_id: late.session,
      p_device_id: DEVICE,
    })
    expect(lf.error).toBeNull()
    expect(lf.data).toMatchObject({ expired: true })
  })

  it('AC11: two concurrent +900 on 300 extra: first 1200, second extension_limit; total never above 1800', async () => {
    const w = await world({ extra: 300 })
    const [a, b] = await Promise.all([
      extend(clients.i1 as Client, w.session, 900),
      extend(clients.a1 as Client, w.session, 900),
    ])
    const ok = [a, b].filter((r) => r.error === null)
    const bad = [a, b].filter((r) => r.error !== null)
    expect(ok).toHaveLength(1)
    expect(ok[0]?.data).toBe(1200)
    expect(bad[0]?.error?.message).toContain('extension_limit')
    expect((await sessionRow(w.session)).extra_seconds).toBe(1200)
  })

  it('AC11: extend vs finish_quiz_session has one winner; extend vs end_internal_attempt does not deadlock; extend after end is attempt_not_running', async () => {
    const f = await world()
    const [e, fin] = await Promise.all([
      extend(clients.i1 as Client, f.session, 300),
      f.client.rpc('finish_quiz_session', { p_session_id: f.session, p_device_id: DEVICE }),
    ])
    expect(fin.error).toBeNull()
    const sf = await sessionRow(f.session)
    expect(sf.ended_at).not.toBeNull()
    if (e.error === null) {
      expect(sf.extra_seconds).toBe(300)
    } else {
      expect(e.error.message).toContain('attempt_not_running')
      expect(sf.extra_seconds).toBe(0)
    }
    const d = await world()
    const [e2, en] = await Promise.all([
      extend(clients.i1 as Client, d.session, 300),
      (clients.i1 as Client).rpc('end_internal_attempt', {
        p_session_id: d.session,
        p_reason: 'technical',
        p_text: 'Power cut',
      }),
    ])
    for (const r of [e2, en]) expect(r.error?.message ?? '').not.toMatch(/deadlock/i)
    expect(en.error).toBeNull()
    expect((await extend(clients.i1 as Client, d.session, 300)).error?.message).toContain(
      'attempt_not_running',
    )
  })

  it('AC12: the audit row carries sitting, student, added, total and trimmed reason; nothing else written', async () => {
    const w = await world()
    expect((await extend(clients.i1 as Client, w.session, 300, `  ${REASON}  `)).error).toBeNull()
    expect((await extend(clients.i1 as Client, w.session, 600, 'second')).data).toBe(900)
    const rows = await audits(w.session)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ actor_id: ids.i1, resource_type: 'quiz_session' })
    expect(rows[0]?.metadata).toEqual({
      sitting_id: w.sitting,
      student_id: w.studentId,
      added_seconds: 300,
      total_extra_seconds: 300,
      reason: REASON,
    })
    expect(rows[1]?.metadata).toMatchObject({ added_seconds: 600, total_extra_seconds: 900 })
    const other = await admin
      .from('audit_events')
      .select('event_type')
      .eq('resource_id', w.session)
      .neq('event_type', 'internal_exam.time_extended')
    expect(other.error).toBeNull()
    expect(other.data ?? []).toHaveLength(0)
  })

  it('AC13: roster extra_seconds is the last column; extra 600 at base + 100 s is running; counts agree; extra 0 at base + 100 s is finished; NULL limit stays running; no session gives 0', async () => {
    const i1 = clients.i1 as Client
    const ext = await world({ age: LIMIT + 100, extra: 600 })
    const none = await world({ age: LIMIT + 100 })
    const nul = await world({ age: LIMIT + 100, limit: null })
    const rows = await roster(i1, ext.sitting)
    expect(rows).toHaveLength(1)
    expect(Object.keys(rows[0] as Row).at(-1)).toBe('extra_seconds')
    expect(rows[0]?.extra_seconds).toBe(600)
    expect(rows[0]?.status).toBe('running')
    expect(rows[0]?.time_limit_seconds).toBe(LIMIT)
    const live = psql(
      `SELECT running || ':' || finished FROM private.sitting_live_counts('${ext.sitting}');`,
    )
    expect(live.err).toBe('')
    expect(live.out).toBe('1:0')
    const r0 = await roster(i1, none.sitting)
    expect(r0[0]?.extra_seconds).toBe(0)
    expect(r0[0]?.status).toBe('finished')
    expect((await roster(i1, nul.sitting))[0]?.status).toBe('running')
    const sitting = must<{ id: string }>(
      await admin
        .from('exam_sittings')
        .insert({
          organization_id: org,
          scheduled_at: new Date().toISOString(),
          mode: 'remote',
          invigilator_id: ids.i1,
          created_by: ids.a1,
          started_at: new Date(Date.now() - 5000).toISOString(),
          started_by: ids.a1,
        })
        .select('id')
        .single(),
      'empty sitting',
    ).id
    const s = await mkUser(org, `s${++n}`, 'student', userIds)
    must(
      await admin
        .from('exam_sitting_candidates')
        .insert({ organization_id: org, sitting_id: sitting, user_id: s.id })
        .select('id')
        .single(),
      'candidate',
    )
    must(
      await admin
        .from('exam_sitting_entries')
        .insert({ organization_id: org, sitting_id: sitting, user_id: s.id, subject_id: subjectId })
        .select('id')
        .single(),
      'idle entry',
    )
    const idle = await roster(i1, sitting)
    expect(idle.length).toBeGreaterThan(0)
    expect(idle[0]?.extra_seconds).toBe(0)
  })

  it('AC13a: list_invigilation_roster and private.sitting_live_counts use session_deadline and no "+ 30) * interval"', () => {
    for (const [schema, name] of [
      ['public', 'list_invigilation_roster'],
      ['private', 'sitting_live_counts'],
    ] as const) {
      const r = psql(
        `SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = '${schema}' AND p.proname = '${name}';`,
      )
      expect(r.err).toBe('')
      expect(r.out, name).toContain('session_deadline')
      expect(r.out, name).not.toMatch(/\+ 30\) \* interval/)
    }
    const ext = psql(
      "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'extend_internal_attempt';",
    )
    expect(ext.out).toBe('1')
  })

  it('AC14: the stored reason is fixed; audit UPDATE/DELETE by authenticated or anon is denied; a second extend adds a row; student and unrelated instructor read none; admin reads it', async () => {
    const w = await world()
    expect((await extend(clients.i1 as Client, w.session, 300, 'first')).error).toBeNull()
    const [first] = await audits(w.session)
    expect((await extend(clients.i1 as Client, w.session, 300, 'second')).error).toBeNull()
    const rows = await audits(w.session)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual(first)
    for (const c of [clients.i1 as Client, clients.a1 as Client, w.client, anon]) {
      const u = await c
        .from('audit_events')
        .update({ metadata: {} })
        .eq('resource_id', w.session)
        .select('id')
      expect(u.error?.code).toBe('42501')
      const d = await c.from('audit_events').delete().eq('resource_id', w.session).select('id')
      expect(d.error?.code).toBe('42501')
    }
    expect(await audits(w.session)).toHaveLength(2)
    for (const c of [w.client, clients.i2 as Client]) {
      const r = await c
        .from('audit_events')
        .select('id')
        .eq('event_type', 'internal_exam.time_extended')
        .eq('resource_id', w.session)
      expect(r.error).toBeNull()
      expect(r.data ?? []).toHaveLength(0)
    }
    const adm = await (clients.a1 as Client)
      .from('audit_events')
      .select('id')
      .eq('event_type', 'internal_exam.time_extended')
      .eq('resource_id', w.session)
    expect(adm.error).toBeNull()
    expect(adm.data ?? []).toHaveLength(2)
  })

  it('AC15: extend_internal_attempt and the roster are not executable by PUBLIC or anon, executable by authenticated, one overload each; sitting_live_counts unreachable', () => {
    const acl = (schema: string, name: string) =>
      psql(
        `SELECT count(*) || ':' || bool_or(has_function_privilege('public', p.oid, 'EXECUTE')) || ':' || bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) || ':' || bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = '${schema}' AND p.proname = '${name}';`,
      )
    expect(acl('public', 'extend_internal_attempt').out).toBe('1:false:false:true')
    expect(acl('public', 'list_invigilation_roster').out).toBe('1:false:false:true')
    expect(acl('private', 'sitting_live_counts').out).toBe('1:false:false:false')
    const def = psql(
      "SELECT prosecdef || ':' || (p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'extend_internal_attempt';",
    )
    expect(def.out).toBe('true:true')
  })
})
