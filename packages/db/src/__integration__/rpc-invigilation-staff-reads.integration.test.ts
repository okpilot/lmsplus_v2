// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { asPerson } from './as-person'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { psql } from './psql'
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
const DAY = 86_400_000
const PPL_A = 'c0a5e000-0000-4000-8000-000000000001'

type DbErr = { message: string; code?: string } | null
type Res = { data: unknown; error: DbErr }
type Row = Record<string, unknown>
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>

const dayStart = (offset = 0) => {
  const d = new Date()
  d.setUTCHours(0, 0, 0, 0)
  return new Date(d.getTime() + offset * DAY)
}
const at = (offset: number, hour = 9) =>
  new Date(dayStart(offset).getTime() + hour * 3_600_000).toISOString()
const noError = (r: Res, label: string): void => {
  expect(r.error, label).toBeNull()
}
const mustRows = (r: Res, label: string): Row[] => {
  noError(r, label)
  expect(Array.isArray(r.data), `${label}: rows`).toBe(true)
  return r.data as Row[]
}
const mustRow = <T extends Row = Row>(r: Res, label: string): T => {
  noError(r, label)
  expect(
    r.data !== null && typeof r.data === 'object' && !Array.isArray(r.data),
    `${label}: row`,
  ).toBe(true)
  return r.data as T
}
const now = () => new Date().toISOString()

const LIST_KEYS = [
  'sitting_id',
  'scheduled_at',
  'mode',
  'status',
  'invigilator_name',
  'candidates',
  'entries',
  'unstarted_codes',
  'running',
  'finished',
  'total_count',
]
const GET_KEYS = [
  'sitting_id',
  'scheduled_at',
  'mode',
  'status',
  'invigilator_name',
  'permitted_materials',
  'started_at',
  'closed_at',
  'day_ended',
  'not_due',
  'candidates',
  'entries',
  'unstarted_codes',
  'running',
  'finished',
]
const ROSTER_KEYS = [
  'entry_id',
  'user_id',
  'full_name',
  'subject_short',
  'subject_name',
  'status',
  'session_id',
  'started_at',
  'total_questions',
  'answered_count',
  'time_limit_seconds',
  'last_activity',
  'score',
  'passed',
  'total_count',
  'id_checked_at',
  'admitted_at',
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
]

type UidKey = 'a1' | 'i1' | 'i2' | 'deadi' | 'deada' | 's1' | 's2' | 's3' | 's4' | 'b1' | 'bi1'

describe('RPC: invigilation staff reads', () => {
  const suffix = fixtureSuffix()
  let orgA: string
  let orgB: string
  const idsA: string[] = []
  const idsB: string[] = []
  const emails: Record<string, string> = {}
  const uid: Record<UidKey, string> = {
    a1: '',
    i1: '',
    i2: '',
    deadi: '',
    deada: '',
    s1: '',
    s2: '',
    s3: '',
    s4: '',
    b1: '',
    bi1: '',
  }
  const c: Record<string, Client> = {}
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  let subA: string
  let subB: string
  let n = 0
  const bulkIds: string[] = []

  async function mk(
    org: string,
    t: UidKey,
    role: 'admin' | 'instructor' | 'student',
    name?: string,
  ) {
    const email = `inv-${t}-${suffix}@test.local`
    emails[t] = email
    const id = await createTestUser({
      admin,
      orgId: org,
      email,
      password: PW,
      role,
      fullName: name ?? `${t} ${suffix}`,
    })
    ;(org === orgA ? idsA : idsB).push(id)
    uid[t] = id
    c[t] = await getAuthenticatedClient({ email, password: PW })
  }

  beforeAll(async () => {
    orgA = await createTestOrg({ admin, name: `inv A ${suffix}`, slug: `inv-a-${suffix}` })
    orgB = await createTestOrg({ admin, name: `inv B ${suffix}`, slug: `inv-b-${suffix}` })
    await mk(orgA, 'a1', 'admin')
    await mk(orgA, 'i1', 'instructor')
    await mk(orgA, 'i2', 'instructor')
    await mk(orgA, 'deadi', 'instructor')
    await mk(orgA, 'deada', 'admin')
    for (const s of ['s1', 's2', 's3', 's4'] as const) await mk(orgA, s, 'student')
    await mk(orgB, 'b1', 'admin')
    await mk(orgB, 'bi1', 'instructor')
    c.anon = getAnonClient()
    for (const t of ['deadi', 'deada'] as const) {
      noError(
        await admin.from('users').update({ deleted_at: now() }).eq('id', uid[t]).select('id'),
        'deactivate',
      )
      c[t] = asPerson(uid[t]) as unknown as (typeof c)[typeof t]
    }
    refs = await seedReferenceData({
      admin,
      subjectCode: `IV${suffix}`,
      subjectName: `Inv A ${suffix}`,
      topicCode: `IV${suffix}-01`,
      topicName: `Inv Topic ${suffix}`,
    })
    subA = refs.subjectId
    const refsB = await seedReferenceData({
      admin,
      subjectCode: `IW${suffix}`,
      subjectName: `Inv B ${suffix}`,
      topicCode: `IW${suffix}-01`,
      topicName: `Inv B Topic ${suffix}`,
    })
    subB = refsB.subjectId
    extraRefs.push(refsB)
    for (const subject_id of [subA, subB]) {
      noError(
        (await admin.from('exam_configs').insert({
          organization_id: orgA,
          subject_id,
          enabled: true,
          total_questions: 10,
          time_limit_seconds: 1800,
          pass_mark: 75,
        })) as unknown as Res,
        'exam_configs',
      )
    }
  }, 120_000)
  const extraRefs: Awaited<ReturnType<typeof seedReferenceData>>[] = []

  afterEach(async () => {
    const errors: string[] = []
    const wipe = psql(
      `DELETE FROM public.internal_exam_codes WHERE organization_id IN ('${orgA}','${orgB}') AND sitting_entry_id IS NOT NULL; DELETE FROM public.exam_sitting_entries WHERE organization_id IN ('${orgA}','${orgB}'); DELETE FROM public.exam_sitting_candidates WHERE organization_id IN ('${orgA}','${orgB}'); DELETE FROM public.exam_sittings WHERE organization_id IN ('${orgA}','${orgB}');`,
    )
    if (wipe.err !== '') errors.push(`wipe: ${wipe.err}`)
    for (const t of ['s1', 's2', 's3', 's4'] as const) {
      try {
        const { error } = await admin
          .from('users')
          .update({ full_name: `${t} ${suffix}` })
          .eq('id', uid[t])
          .select('id')
        if (error) throw new Error(`reset full_name: ${error.message}`)
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e))
      }
    }
    try {
      const { error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: now() })
        .eq('organization_id', orgA)
        .is('deleted_at', null)
        .select('id')
      if (error) throw new Error(`reset sessions: ${error.message}`)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`afterEach: ${errors.join('; ')}`)
  })
  afterAll(async () => {
    await cleanupTestData({ admin, orgId: orgA, userIds: [...idsA, ...bulkIds] })
    await cleanupTestData({ admin, orgId: orgB, userIds: idsB })
    await cleanupReferenceData({ admin, refs: [refs, ...extraRefs] })
  }, 120_000)

  type SOpts = {
    day?: number
    hour?: number
    state?: 'scheduled' | 'open' | 'closed' | 'cancelled'
    inv?: string
    org?: string
    scheduledAt?: string
  }
  async function sitting(o: SOpts = {}): Promise<string> {
    const state = o.state ?? 'scheduled'
    const org = o.org ?? orgA
    const creator = org === orgA ? uid.a1 : uid.b1
    const scheduled = o.scheduledAt ?? at(o.day ?? 1, o.hour ?? 9)
    const startedMs = Math.min(Date.now() - 2000, new Date(scheduled).getTime())
    const row: Row = {
      organization_id: org,
      scheduled_at: scheduled,
      mode: 'remote',
      invigilator_id: o.inv ?? creator,
      created_by: creator,
    }
    if (state === 'open' || state === 'closed') {
      row.started_at = new Date(startedMs).toISOString()
      row.started_by = creator
    }
    if (state === 'closed') {
      row.closed_at = new Date(startedMs + 1000).toISOString()
      row.closed_by = creator
    }
    if (state === 'cancelled') {
      row.deleted_at = now()
      row.deleted_by = creator
    }
    return mustRow<{ id: string }>(
      (await admin.from('exam_sittings').insert(row).select('id').single()) as Res,
      'seed sitting',
    ).id
  }
  async function enter(sit: string, user: string, subject: string): Promise<string> {
    const have = mustRows(
      await admin
        .from('exam_sitting_candidates')
        .select('id')
        .eq('sitting_id', sit)
        .eq('user_id', user)
        .is('deleted_at', null),
      'cand lookup',
    )
    if (!have.length) {
      noError(
        await admin
          .from('exam_sitting_candidates')
          .insert({ organization_id: orgA, sitting_id: sit, user_id: user })
          .select('id'),
        'cand',
      )
    }
    return mustRow<{ id: string }>(
      (await admin
        .from('exam_sitting_entries')
        .insert({ organization_id: orgA, sitting_id: sit, user_id: user, subject_id: subject })
        .select('id')
        .single()) as Res,
      'entry',
    ).id
  }
  async function session(
    student: string,
    subject: string,
    o: { ended?: boolean; passed?: boolean; voided?: boolean; deleted?: boolean } = {},
  ): Promise<string> {
    const ended = o.ended ?? true
    const row: Row = {
      organization_id: orgA,
      student_id: student,
      mode: 'internal_exam',
      subject_id: subject,
      config: { pass_mark: 75, question_ids: [] },
      total_questions: 7,
      started_at: new Date(Date.now() - 3_600_000).toISOString(),
      ended_at: ended ? new Date(Date.now() - 1_800_000).toISOString() : null,
    }
    if (o.voided) row.voided_at = now()
    else if (ended && o.passed !== undefined) {
      row.passed = o.passed
      row.score_percentage = o.passed ? 90 : 40
    }
    if (o.deleted) row.deleted_at = now()
    return mustRow<{ id: string }>(
      (await admin.from('quiz_sessions').insert(row).select('id').single()) as Res,
      'session',
    ).id
  }
  type COpts = { expired?: boolean; voided?: boolean; session?: string; text?: string }
  async function code(entry: string, o: COpts = {}): Promise<string> {
    const e = mustRow<{ user_id: string; subject_id: string }>(
      (await admin
        .from('exam_sitting_entries')
        .select('user_id, subject_id')
        .eq('id', entry)
        .single()) as Res,
      'entry lookup',
    )
    const row: Row = {
      code: o.text ?? `IC${suffix}${++n}`,
      subject_id: e.subject_id,
      student_id: e.user_id,
      issued_by: uid.a1,
      organization_id: orgA,
      sitting_entry_id: entry,
      expires_at: new Date(Date.now() + (o.expired ? -3_600_000 : 7_200_000)).toISOString(),
    }
    if (o.voided) {
      row.voided_at = now()
      row.voided_by = uid.a1
      row.void_reason = 'manual'
    }
    if (o.session) {
      row.consumed_at = now()
      row.consumed_session_id = o.session
    }
    return mustRow<{ id: string }>(
      (await admin.from('internal_exam_codes').insert(row).select('id').single()) as Res,
      'code',
    ).id
  }

  const list = (who: string, scope: string, limit = 100, offset = 0) =>
    c[who]?.rpc('list_my_invigilation_sittings', {
      p_scope: scope,
      p_limit: limit,
      p_offset: offset,
    }) as PromiseLike<Res>
  const get = (who: string, sit: string) =>
    c[who]?.rpc('get_invigilation_sitting', { p_sitting_id: sit }) as PromiseLike<Res>
  const roster = (who: string, sit: string, o: Row = {}) =>
    c[who]?.rpc('list_invigilation_roster', {
      p_sitting_id: sit,
      p_limit: 500,
      p_offset: 0,
      ...o,
    }) as PromiseLike<Res>
  const ids = (r: Res) => mustRows(r, 'list').map((x) => x.sitting_id as string)
  const tok = (r: Res, t: string) => expect(r.error?.message).toBe(t)

  it('AC1: admin lists every org sitting in scope and an instructor only the sittings they invigilate', async () => {
    const mine = await sitting({ day: 0, inv: uid.i1 })
    const other = await sitting({ day: 0, inv: uid.i2 })
    const adm = await sitting({ day: 0 })
    const foreign = await sitting({ day: 0, org: orgB })
    const a = ids(await list('a1', 'today'))
    expect(a).toEqual(expect.arrayContaining([mine, other, adm]))
    expect(a).not.toContain(foreign)
    expect(ids(await list('i1', 'today'))).toEqual([mine])
  })

  it('AC2: an instructor gets sitting_not_found on another invigilator sitting and an admin reads any org sitting', async () => {
    const s = await sitting({ day: 0, inv: uid.i1 })
    tok(await get('i2', s), 'sitting_not_found')
    tok(await roster('i2', s), 'sitting_not_found')
    expect(mustRows(await get('a1', s), 'admin get')).toHaveLength(1)
    mustRows(await roster('a1', s), 'admin roster')
    expect(mustRows(await get('i1', s), 'own get')).toHaveLength(1)
  })

  it('AC3: cross-org admin and instructor get sitting_not_found on a foreign-org sitting', async () => {
    const s = await sitting({ day: 0, inv: uid.i1 })
    for (const who of ['b1', 'bi1']) {
      tok(await get(who, s), 'sitting_not_found')
      tok(await roster(who, s), 'sitting_not_found')
    }
    expect(ids(await list('b1', 'today'))).not.toContain(s)
  })

  it('AC4: soft-deleted staff, student and anon are rejected by all three RPCs', async () => {
    const s = await sitting({ day: 0, inv: uid.i1 })
    for (const who of ['deadi', 'deada', 's1']) {
      tok(await list(who, 'today'), 'not_staff')
      tok(await get(who, s), 'not_staff')
      tok(await roster(who, s), 'not_staff')
    }
    for (const r of [await list('anon', 'today'), await get('anon', s), await roster('anon', s)]) {
      expect(r.error?.message).toMatch(/permission denied|not_authenticated/)
    }
  })

  it('AC5: a cancelled sitting is sitting_not_found for get and roster and absent from every scope', async () => {
    const s = await sitting({ day: 0, inv: uid.i1, state: 'cancelled' })
    const live = await sitting({ day: 0, inv: uid.i1 })
    for (const who of ['i1', 'a1']) {
      tok(await get(who, s), 'sitting_not_found')
      tok(await roster(who, s), 'sitting_not_found')
      for (const scope of ['today', 'upcoming', 'past']) {
        expect(ids(await list(who, scope))).not.toContain(s)
      }
    }
    expect(ids(await list('i1', 'today'))).toContain(live)
  })

  it('AC6: sittings land in exactly one scope by UTC day with 23:59:59 today and 00:00:00 tomorrow on the boundary', async () => {
    const today = await sitting({ scheduledAt: at(0, 12) })
    const lateToday = await sitting({
      scheduledAt: new Date(dayStart(1).getTime() - 1000).toISOString(),
    })
    const tomorrowStart = await sitting({ scheduledAt: dayStart(1).toISOString() })
    const tomorrow = await sitting({ day: 1 })
    const yesterday = await sitting({ day: -1, state: 'closed' })
    const t = ids(await list('a1', 'today'))
    const u = ids(await list('a1', 'upcoming'))
    const p = ids(await list('a1', 'past'))
    expect(t).toEqual(expect.arrayContaining([today, lateToday]))
    expect(u).toEqual(expect.arrayContaining([tomorrowStart, tomorrow]))
    expect(p).toContain(yesterday)
    const all = [today, lateToday, tomorrowStart, tomorrow, yesterday]
    for (const id of all) {
      expect(
        [t, u, p].filter((l) => l.includes(id)),
        id,
      ).toHaveLength(1)
    }
    expect(t).not.toContain(tomorrowStart)
  })

  it('AC7: total_count is the unpaged size on every page and pages are stable and disjoint', async () => {
    const made: string[] = []
    for (let h = 1; h <= 5; h++) made.push(await sitting({ day: 2, hour: h }))
    const seen: string[] = []
    for (let off = 0; off < 5; off++) {
      const page = mustRows(await list('a1', 'upcoming', 1, off), 'page')
      expect(page).toHaveLength(1)
      expect(Number(page[0]?.total_count)).toBe(5)
      seen.push(page[0]?.sitting_id as string)
    }
    expect(seen).toEqual(made)
    expect(mustRows(await list('a1', 'upcoming', 1, 5), 'past end')).toHaveLength(0)
  })

  it('AC8: out-of-range limit, offset and scope are invalid_input and roster accepts 500', async () => {
    const s = await sitting({ day: 0 })
    for (const lim of [0, 101, null]) tok(await list('a1', 'today', lim as number), 'invalid_input')
    tok(await list('a1', 'today', 10, -1), 'invalid_input')
    for (const scope of ['all', 'OPEN', '', null]) {
      tok(await list('a1', scope as string), 'invalid_input')
    }
    for (const lim of [0, 501, null]) tok(await roster('a1', s, { p_limit: lim }), 'invalid_input')
    tok(await roster('a1', s, { p_offset: -1 }), 'invalid_input')
    mustRows(await roster('a1', s, { p_limit: 500 }), 'limit 500')
  })

  it('AC9: a roster of 501 entries returns 500 rows per call with total_count 501', async () => {
    const users = Array.from({ length: 501 }, () => crypto.randomUUID())
    const values = users.map((id, i) => `('${id}', 'bulk${i}-${suffix}@test.local')`).join(',')
    const arr = `'{${users.join(',')}}'::uuid[]`
    bulkIds.push(...users)
    let failure: unknown
    try {
      const ins = psql(
        `BEGIN; INSERT INTO auth.users (id, instance_id, aud, role, email) SELECT v.id::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v.email FROM (VALUES ${values}) AS v(id, email);
         INSERT INTO public.users (id, organization_id, email, full_name, role) SELECT v.id::uuid, '${orgA}', v.email, 'bulk ' || v.email, 'student' FROM (VALUES ${values}) AS v(id, email);
         INSERT INTO public.course_enrolments (organization_id, user_id, course_id) SELECT '${orgA}', u, '${PPL_A}' FROM unnest(${arr}) u; COMMIT;`,
      )
      expect(ins.err).toBe('')
      const s = await sitting({ day: 1, inv: uid.i1 })
      const fill = psql(
        `BEGIN; INSERT INTO public.exam_sitting_candidates (organization_id, sitting_id, user_id) SELECT '${orgA}', '${s}', u FROM unnest(${arr}) u;
         INSERT INTO public.exam_sitting_entries (organization_id, sitting_id, user_id, subject_id) SELECT '${orgA}', '${s}', u, '${subA}' FROM unnest(${arr}) u; COMMIT;`,
      )
      expect(fill.err).toBe('')
      const first = mustRows(await roster('i1', s), 'first')
      expect(first).toHaveLength(500)
      for (const r of first) expect(Number(r.total_count)).toBe(501)
      const last = mustRows(await roster('i1', s, { p_offset: 500 }), 'last')
      expect(last).toHaveLength(1)
      expect(Number(last[0]?.total_count)).toBe(501)
    } catch (e) {
      failure = e
    }
    let cleanupErr = ''
    try {
      const del = psql(
        `BEGIN; DELETE FROM public.exam_sitting_entries WHERE user_id = ANY(${arr}); DELETE FROM public.exam_sitting_candidates WHERE user_id = ANY(${arr}); DELETE FROM public.course_enrolments WHERE user_id = ANY(${arr}); DELETE FROM public.users WHERE id = ANY(${arr}); DELETE FROM auth.users WHERE id = ANY(${arr}); COMMIT;`,
      )
      cleanupErr = del.err
      if (!del.err) bulkIds.length = 0
    } catch (e) {
      cleanupErr = e instanceof Error ? e.message : String(e)
    }
    if (cleanupErr) console.error(`[AC9] bulk cleanup: ${cleanupErr}`)
    if (failure) throw failure
    if (cleanupErr) throw new Error(`bulk cleanup: ${cleanupErr}`)
  }, 240_000)

  it('AC10: roster exposes exactly the contract columns, no answer data, and counts saved answers', async () => {
    const s = await sitting({ day: 0, state: 'open', inv: uid.i1 })
    const entry = await enter(s, uid.s1, subA)
    const sess = await session(uid.s1, subA, { ended: false })
    const secret = `SECRETCODE${suffix}`
    await code(entry, { session: sess, text: secret })
    const q1 = crypto.randomUUID()
    const q2 = crypto.randomUUID()
    const q3 = crypto.randomUUID()
    const prog = psql(
      `SET session_replication_role = replica;
       INSERT INTO public.quiz_session_progress (session_id, question_id, student_id, answer) VALUES
       ('${sess}', '${q1}', '${uid.s1}', '{"selected":"x"}'::jsonb),
       ('${sess}', '${q2}', '${uid.s1}', '{"selected":"y"}'::jsonb),
       ('${sess}', '${q3}', '${uid.s1}', NULL);`,
    )
    expect(prog.err).toBe('')
    const data = mustRows(await roster('i1', s), 'roster')
    expect(data).toHaveLength(1)
    expect(Object.keys(data[0] as Row).sort()).toEqual([...ROSTER_KEYS].sort())
    expect(Object.keys(data[0] as Row).at(-1)).toBe('extra_seconds')
    expect(Number(data[0]?.answered_count)).toBe(2)
    expect(data[0]?.session_id).toBe(sess)
    const json = JSON.stringify(data)
    expect(data[0]?.code).toBe(secret)
    for (const q of [q1, q2, q3]) expect(json).not.toContain(q)
  })

  it('AC11: roster reports every status of the vocabulary', async () => {
    const open = await sitting({ day: 0, state: 'open', inv: uid.i1 })
    const sched = await sitting({ day: 1, inv: uid.i1 })
    const closed = await sitting({ day: 0, state: 'closed', inv: uid.i1 })
    const open2 = await sitting({ day: 0, state: 'open', inv: uid.i1 })
    const want: Record<string, string> = {}
    const note = (e: string, status: string) => {
      want[e] = status
    }
    await enter(open, uid.s2, subB)
    const ready = await enter(open, uid.s1, subA)
    await code(ready)
    note(ready, 'ready')
    const expired = await enter(open, uid.s1, subB)
    await code(expired, { expired: true })
    note(expired, 'expired')
    const voided = await enter(open, uid.s2, subA)
    await code(voided, { voided: true })
    note(voided, 'voided')
    const running = await enter(open, uid.s3, subA)
    await code(running, { session: await session(uid.s3, subA, { ended: false }) })
    note(running, 'running')
    const finished = await enter(open, uid.s3, subB)
    await code(finished, { session: await session(uid.s3, subB, { passed: true }) })
    note(finished, 'finished')
    const codeVoid = await enter(open, uid.s4, subA)
    await code(codeVoid, { voided: true, session: await session(uid.s4, subA, { passed: false }) })
    note(codeVoid, 'voided_attempt')
    const sessVoid = await enter(open, uid.s4, subB)
    await code(sessVoid, { session: await session(uid.s4, subB, { voided: true }) })
    note(sessVoid, 'voided_attempt')
    const waiting = await enter(sched, uid.s1, subA)
    await code(waiting)
    note(waiting, 'waiting')
    const absent = await enter(closed, uid.s1, subA)
    note(absent, 'absent')
    const discarded = await enter(open2, uid.s1, subA)
    await code(discarded, { session: await session(uid.s1, subA, { deleted: true }) })
    note(discarded, 'discarded')
    const bySitting: Record<string, string> = {}
    for (const [sit, entries] of [
      [open, [ready, expired, voided, running, finished, codeVoid, sessVoid]],
      [sched, [waiting]],
      [closed, [absent]],
      [open2, [discarded]],
    ] as const) {
      const rows = mustRows(await roster('i1', sit), 'roster')
      for (const e of entries) {
        const row = rows.find((r) => r.entry_id === e) as Row
        bySitting[e] = row?.status as string
        if (e === sessVoid || e === codeVoid) {
          expect(row.score).toBeNull()
          expect(row.passed).toBeNull()
        }
        if (e === finished) {
          expect(Number(row.score)).toBe(90)
          expect(row.passed).toBe(true)
        }
      }
    }
    for (const [e, status] of Object.entries(want)) expect(bySitting[e], status).toBe(status)
    const noCode = mustRows(await roster('i1', open), 'roster').find(
      (r) => r.user_id === uid.s2 && r.subject_name === `Inv B ${suffix}`,
    )
    expect(noCode?.status).toBe('no_code')
  })

  it('AC12: day-ended unclosed sittings read by effective status before any lazy close ran', async () => {
    const opened: string[] = []
    const neverStarted: string[] = []
    for (let h = 1; h <= 3; h++) {
      const s = await sitting({ day: -2, hour: h, state: 'open', inv: uid.i1 })
      await code(await enter(s, uid.s1, subA))
      opened.push(s)
    }
    for (let h = 4; h <= 5; h++) neverStarted.push(await sitting({ day: -2, hour: h, inv: uid.i1 }))
    for (const s of opened) {
      const r = psql(`SELECT unstarted_codes FROM private.sitting_live_counts('${s}');`)
      expect(r.err).toBe('')
      expect(r.out).toBe('0')
    }
    const past = mustRows(await list('i1', 'past'), 'past')
    for (const s of opened) {
      const row = past.find((r) => r.sitting_id === s) as Row
      expect(row?.status).toBe('closed')
      expect(Number(row?.unstarted_codes)).toBe(0)
    }
    for (const s of neverStarted) {
      for (const scope of ['today', 'upcoming', 'past']) {
        expect(ids(await list('i1', scope))).not.toContain(s)
      }
      tok(await get('i1', s), 'sitting_not_found')
    }
  })

  it('AC13: roster is sitting_not_found for effectively cancelled sittings and readable for effectively closed ones', async () => {
    const closed = await sitting({ day: -2, state: 'open', inv: uid.i1 })
    const cancelled = await sitting({ day: -2, inv: uid.i1 })
    tok(await roster('i1', cancelled), 'sitting_not_found')
    tok(await roster('a1', cancelled), 'sitting_not_found')
    mustRows(await roster('i1', closed), 'effectively closed')
  })

  it('AC14: get returns live counts and counts a voided attempt in neither running nor finished', async () => {
    const s = await sitting({ day: 0, state: 'open', inv: uid.i1 })
    await code(await enter(s, uid.s1, subA))
    await code(await enter(s, uid.s2, subA), {
      session: await session(uid.s2, subA, { ended: false }),
    })
    await code(await enter(s, uid.s3, subA), {
      session: await session(uid.s3, subA, { passed: true }),
    })
    await code(await enter(s, uid.s4, subA), {
      session: await session(uid.s4, subA, { voided: true }),
    })
    const row = mustRows(await get('i1', s), 'get')[0] as Row
    expect(Object.keys(row).sort()).toEqual([...GET_KEYS].sort())
    expect(row).toMatchObject({
      candidates: 4,
      entries: 4,
      unstarted_codes: 1,
      running: 1,
      finished: 1,
      status: 'open',
    })
  })

  it('AC15: a deactivated invigilator still shows a name on get', async () => {
    const s = await sitting({ day: 0, inv: uid.deadi })
    const row = mustRows(await get('a1', s), 'get')[0] as Row
    expect(row.invigilator_name).toBe(`deadi ${suffix}`)
    expect(ids(await list('a1', 'today'))).toContain(s)
  })

  it('AC16: the list and get RPCs return no email, the roster email is admin-only, and a NULL name shows Unknown', async () => {
    for (const id of [uid.s1, uid.i2]) {
      const { data, error } = await admin
        .from('users')
        .update({ full_name: null })
        .eq('id', id)
        .select('id')
      expect(error).toBeNull()
      expect(data).toHaveLength(1)
    }
    const s = await sitting({ day: 0, inv: uid.i2 })
    await enter(s, uid.s1, subA)
    const l = mustRows(await list('a1', 'today'), 'list')
    const g = mustRows(await get('a1', s), 'get')
    const r = mustRows(await roster('a1', s), 'roster')
    for (const rows of [l, g]) {
      for (const k of Object.keys(rows[0] as Row)) expect(k).not.toMatch(/email/)
      expect(JSON.stringify(rows)).not.toContain('@test.local')
    }
    expect(String(r[0]?.email)).toContain('@test.local')
    const ri = mustRows(await roster('i2', s), 'instructor roster')
    expect(ri[0]?.email).toBeNull()
    expect(JSON.stringify(ri)).not.toContain('@test.local')
    expect(r[0]?.full_name).toBe('Unknown')
    expect(g[0]?.invigilator_name).toBe('Unknown')
    expect((l.find((x) => x.sitting_id === s) as Row).invigilator_name).toBe('Unknown')
    expect(Object.keys(l[0] as Row).sort()).toEqual([...LIST_KEYS].sort())
  })

  describe('open roster details (#1916)', () => {
    it('AC1: admin gets code and email; the assigned instructor gets the code and NULL email on the same rows', async () => {
      const s = await sitting({ day: 0, state: 'open', inv: uid.i1 })
      const e = await enter(s, uid.s1, subA)
      const text = `ICA${suffix}${++n}`
      await code(e, { text })
      const a = mustRows(await roster('a1', s), 'admin roster')
      const i = mustRows(await roster('i1', s), 'instructor roster')
      expect(a[0]?.code).toBe(text)
      expect(String(a[0]?.email)).toContain('@test.local')
      expect(i[0]?.entry_id).toBe(a[0]?.entry_id)
      expect(i[0]?.code).toBe(text)
      expect(i[0]?.email).toBeNull()
      expect(JSON.stringify(i)).not.toContain('@test.local')
    })

    it('AC1b: the assigned instructor gets the code of a waiting, a ready and a running entry', async () => {
      const waiting = await sitting({ day: 1, inv: uid.i1 })
      const ew = await enter(waiting, uid.s1, subA)
      const tw = `ICW${suffix}${++n}`
      await code(ew, { text: tw })
      const open = await sitting({ day: 0, state: 'open', inv: uid.i1 })
      const er = await enter(open, uid.s1, subA)
      const tr = `ICR${suffix}${++n}`
      await code(er, { text: tr })
      const eu = await enter(open, uid.s2, subA)
      const tu = `ICU${suffix}${++n}`
      await code(eu, { text: tu, session: await session(uid.s2, subA, { ended: false }) })
      const rw = mustRows(await roster('i1', waiting), 'waiting roster')
      expect(rw[0]?.status).toBe('waiting')
      expect(rw[0]?.code).toBe(tw)
      const ro = mustRows(await roster('i1', open), 'open roster')
      const ready = ro.find((r) => r.entry_id === er)
      const running = ro.find((r) => r.entry_id === eu)
      expect(ready?.status).toBe('ready')
      expect(ready?.code).toBe(tr)
      expect(running?.status).toBe('running')
      expect(running?.code).toBe(tu)
      for (const r of [...rw, ...ro]) expect(r.email).toBeNull()
    })

    it('AC2: validity and sent-at columns are visible to the instructor', async () => {
      const s = await sitting({ day: 0, state: 'open', inv: uid.i1 })
      const e = await enter(s, uid.s1, subA)
      await code(e)
      const i = mustRows(await roster('i1', s), 'instructor roster')
      expect(i[0]?.code_expires_at).not.toBeNull()
      expect('code_emailed_at' in (i[0] as Row)).toBe(true)
    })

    it('AC3: a voided or expired-unconsumed code is NULL for the admin and the instructor', async () => {
      const s = await sitting({ day: 0, state: 'open', inv: uid.i1 })
      const ev = await enter(s, uid.s1, subA)
      const ee = await enter(s, uid.s2, subA)
      await code(ev, { voided: true, text: `ICV${suffix}${++n}` })
      await code(ee, { expired: true, text: `ICE${suffix}${++n}` })
      const a = mustRows(await roster('a1', s), 'admin roster')
      const i = mustRows(await roster('i1', s), 'instructor roster')
      for (const rows of [a, i]) {
        expect(rows).toHaveLength(2)
        for (const r of rows) expect(r.code).toBeNull()
        expect(JSON.stringify(rows)).not.toMatch(/IC[VE]/)
      }
    })

    it('AC4: a consumed code stays visible to the admin after it expires', async () => {
      const s = await sitting({ day: 0, state: 'open', inv: uid.i1 })
      const e = await enter(s, uid.s1, subA)
      const sess = await session(uid.s1, subA, { ended: false })
      const text = `ICC${suffix}${++n}`
      await code(e, { expired: true, session: sess, text })
      const a = mustRows(await roster('a1', s), 'admin roster')
      expect(a[0]?.code).toBe(text)
    })

    it('AC5: ended_at is returned for a finished attempt and NULL otherwise', async () => {
      const s = await sitting({ day: 0, state: 'open', inv: uid.i1 })
      const e1 = await enter(s, uid.s1, subA)
      await enter(s, uid.s2, subA)
      const sess = await session(uid.s1, subA, { ended: true, passed: true })
      await code(e1, { session: sess })
      const i = mustRows(await roster('i1', s), 'instructor roster')
      const done = i.find((r) => r.entry_id === e1)
      expect(done?.ended_at).not.toBeNull()
      expect(i.filter((r) => r.entry_id !== e1).every((r) => r.ended_at === null)).toBe(true)
    })
  })

  it('AC17: an instructor list lazily closes a day-ended open sitting', async () => {
    const s = await sitting({ day: -1, state: 'open', inv: uid.i1 })
    const row = (await list('i1', 'past')) as Res
    expect(mustRows(row, 'past').find((r) => r.sitting_id === s)?.status).toBe('closed')
    const stored = mustRow(
      (await admin.from('exam_sittings').select('status').eq('id', s).single()) as Res,
      'stored',
    )
    expect(stored.status).toBe('closed')
  })

  it('AC19: admin-only sitting RPCs still refuse an instructor and a student', async () => {
    for (const who of ['i1', 's1']) {
      const r = (await c[who]?.rpc('list_exam_sittings', { p_scope: 'upcoming' })) as Res
      expect(r.error?.message).toBe('not_admin')
    }
    mustRows(
      (await c.a1?.rpc('list_exam_sittings', { p_scope: 'upcoming' })) as Res,
      'admin control',
    )
  })
})
