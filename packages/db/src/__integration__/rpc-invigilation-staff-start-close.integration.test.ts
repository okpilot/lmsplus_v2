import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asPerson } from './as-person'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { seedReferenceData } from './seed'
import {
  createTestOrg,
  createTestUser,
  getAdminClient,
  getAnonClient,
  getAuthenticatedClient,
} from './setup'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const PW = 'test-pass-123'
const DAY = 86_400_000
const BAD = '00000000-0000-4000-a000-0000000000ff'

const dayStart = (offset = 0) => {
  const d = new Date()
  d.setUTCHours(0, 0, 0, 0)
  return new Date(d.getTime() + offset * DAY)
}
const at = (offset: number, hour = 9) =>
  new Date(dayStart(offset).getTime() + hour * 3_600_000).toISOString()

type DbErr = { message: string } | null
type Res = { data: unknown; error: DbErr }
const must = <T = Record<string, unknown>[]>(r: Res, label: string): T => {
  expect(r.error, label).toBeNull()
  return r.data as T
}
const rowOf = (data: unknown): Record<string, unknown> =>
  (Array.isArray(data) ? data[0] : data) as Record<string, unknown>
const token = (r: Res) => r.error?.message
type SittingState = 'scheduled' | 'open' | 'closed' | 'cancelled'

async function buildWorld(tag: string) {
  const orgA = await createTestOrg({
    admin,
    name: `${tag} A ${suffix}`,
    slug: `${tag}-a-${suffix}`,
  })
  const orgB = await createTestOrg({
    admin,
    name: `${tag} B ${suffix}`,
    slug: `${tag}-b-${suffix}`,
  })
  const aIds: string[] = []
  const bIds: string[] = []
  const emails: Record<string, string> = {}
  const mk = async (
    org: string,
    t: string,
    role: 'admin' | 'instructor' | 'student',
    ids: string[],
  ) => {
    emails[t] = `${tag}-${t}-${suffix}@test.local`
    const id = await createTestUser({
      admin,
      orgId: org,
      email: emails[t] as string,
      password: PW,
      role,
      fullName: `${t} ${suffix}`,
    })
    ids.push(id)
    return id
  }
  const u = {
    a1: await mk(orgA, 'a1', 'admin', aIds),
    a2: await mk(orgA, 'a2', 'admin', aIds),
    i1: await mk(orgA, 'i1', 'instructor', aIds),
    i2: await mk(orgA, 'i2', 'instructor', aIds),
    i3: await mk(orgA, 'i3', 'instructor', aIds),
    s1: await mk(orgA, 's1', 'student', aIds),
    s2: await mk(orgA, 's2', 'student', aIds),
    s3: await mk(orgA, 's3', 'student', aIds),
    b1: await mk(orgB, 'b1', 'admin', bIds),
    bi1: await mk(orgB, 'bi1', 'instructor', bIds),
  }
  const login = (t: string) => getAuthenticatedClient({ email: emails[t] as string, password: PW })
  const c = {
    a1: await login('a1'),
    a2: await login('a2'),
    i1: await login('i1'),
    i2: await login('i2'),
    i3: await login('i3'),
    s1: await login('s1'),
    s2: await login('s2'),
    s3: await login('s3'),
    b1: await login('b1'),
    bi1: await login('bi1'),
    anon: getAnonClient(),
  }
  const refs = await seedReferenceData({
    admin,
    subjectCode: `SK${suffix}`,
    subjectName: `Sit K ${suffix}`,
    topicCode: `SK${suffix}-01`,
    topicName: `Sit K Topic ${suffix}`,
  })
  must(
    await admin.from('exam_configs').insert({
      organization_id: orgA,
      subject_id: refs.subjectId,
      enabled: true,
      total_questions: 10,
      time_limit_seconds: 1800,
      pass_mark: 75,
    }),
    'exam_configs',
  )
  let n = 0
  const w = {
    orgA,
    orgB,
    u,
    c,
    sub: refs.subjectId,
    async teardown() {
      const errors: unknown[] = []
      for (const [orgId, userIds] of [
        [orgA, aIds],
        [orgB, bIds],
      ] as const) {
        try {
          await cleanupTestData({ admin, orgId, userIds })
        } catch (e) {
          errors.push(e)
        }
      }
      if (errors.length === 0) {
        try {
          await cleanupReferenceData({ admin, refs: [refs] })
        } catch (e) {
          errors.push(e)
        }
      }
      if (errors.length === 1) throw errors[0]
      if (errors.length > 1) throw new AggregateError(errors, 'teardown failed')
    },
    async sitting(
      o: {
        day?: number
        hour?: number
        state?: SittingState
        invigilator?: string
        org?: string
      } = {},
    ) {
      const state = o.state ?? 'scheduled'
      const org = o.org ?? orgA
      const scheduled = at(o.day ?? 0, o.hour ?? 23)
      const startedMs = Math.min(Date.now() - 2000, new Date(scheduled).getTime())
      const creator = org === orgA ? u.a1 : u.b1
      const row: Record<string, unknown> = {
        organization_id: org,
        scheduled_at: scheduled,
        mode: 'remote',
        invigilator_id: o.invigilator ?? creator,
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
        row.deleted_at = new Date().toISOString()
        row.deleted_by = creator
      }
      return must<{ id: string }>(
        await admin.from('exam_sittings').insert(row).select('id').single(),
        'sitting',
      ).id
    },
    async enter(sittingId: string, userId: string): Promise<string> {
      must(
        await admin
          .from('exam_sitting_candidates')
          .insert({ organization_id: orgA, sitting_id: sittingId, user_id: userId })
          .select('id')
          .single(),
        'candidate',
      )
      return must<{ id: string }>(
        await admin
          .from('exam_sitting_entries')
          .insert({
            organization_id: orgA,
            sitting_id: sittingId,
            user_id: userId,
            subject_id: refs.subjectId,
          })
          .select('id')
          .single(),
        'entry',
      ).id
    },
    async code(
      entryId: string,
      o: { consumedBy?: string; expired?: boolean } = {},
    ): Promise<string> {
      const e = must<{ user_id: string }>(
        await admin.from('exam_sitting_entries').select('user_id').eq('id', entryId).single(),
        'entry lookup',
      )
      const row: Record<string, unknown> = {
        code: `SK${suffix}${++n}`,
        subject_id: refs.subjectId,
        student_id: e.user_id,
        issued_by: u.a1,
        organization_id: orgA,
        sitting_entry_id: entryId,
        expires_at: new Date(Date.now() + (o.expired ? -3_600_000 : 7_200_000)).toISOString(),
      }
      if (o.consumedBy) {
        row.consumed_at = new Date().toISOString()
        row.consumed_session_id = o.consumedBy
      }
      return must<{ id: string }>(
        await admin.from('internal_exam_codes').insert(row).select('id').single(),
        'code',
      ).id
    },
    async session(
      studentId: string,
      o: { ended?: boolean; passed?: boolean | null } = {},
    ): Promise<string> {
      return must<{ id: string }>(
        await admin
          .from('quiz_sessions')
          .insert({
            organization_id: orgA,
            student_id: studentId,
            mode: 'internal_exam',
            subject_id: refs.subjectId,
            config: { pass_mark: 75, question_ids: [] },
            total_questions: 0,
            started_at: new Date(Date.now() - 3_600_000).toISOString(),
            ended_at: o.ended === false ? null : new Date(Date.now() - 1_800_000).toISOString(),
            passed: o.passed ?? null,
          })
          .select('id')
          .single(),
        'session',
      ).id
    },
    async resetSessions() {
      must(
        await admin
          .from('quiz_sessions')
          .update({ deleted_at: new Date().toISOString() })
          .eq('organization_id', orgA)
          .is('deleted_at', null)
          .select('id'),
        'reset sessions',
      )
    },
    async audits(type: string, resourceId: string) {
      return must<
        Array<{ actor_id: string; actor_role: string; metadata: Record<string, unknown> }>
      >(
        await admin
          .from('audit_events')
          .select('actor_id, actor_role, metadata')
          .eq('event_type', type)
          .eq('resource_id', resourceId),
        `audits ${type}`,
      )
    },
    async auditCount(resourceId: string) {
      const r = await admin.from('audit_events').select('id').eq('resource_id', resourceId)
      return must<unknown[]>(r, 'audit count').length
    },
    async sittingRow(id: string) {
      return must<Record<string, unknown>>(
        await admin.from('exam_sittings').select('*').eq('id', id).single(),
        'row',
      )
    },
    async codeRow(id: string) {
      return must<Record<string, unknown>>(
        await admin.from('internal_exam_codes').select('*').eq('id', id).single(),
        'code row',
      )
    },
    async setUser(id: string, patch: Record<string, unknown>) {
      must(await admin.from('users').update(patch).eq('id', id).select('id'), 'user patch')
    },
  }
  return w
}

const START_COLS = ['codes_restamped', 'entries_without_code', 'invigilator_active', 'started_at']
const CLOSE_COLS = ['absent_count', 'attempts_running', 'closed_at', 'codes_voided']

describe('RPC: staff start and close exam sitting (#1778)', () => {
  let w: Awaited<ReturnType<typeof buildWorld>>
  beforeAll(async () => {
    w = await buildWorld('stf-sc')
    await w.setUser(w.u.a2, { deleted_at: new Date().toISOString() })
    await w.setUser(w.u.i3, { deleted_at: new Date().toISOString() })
    w.c.a2 = asPerson(w.u.a2) as unknown as typeof w.c.a2
    w.c.i3 = asPerson(w.u.i3) as unknown as typeof w.c.i3
  })
  afterAll(async () => {
    await w?.teardown()
  })
  const start = (cl: { rpc: (f: string, a: object) => PromiseLike<Res> }, id: string) =>
    cl.rpc('start_exam_sitting', { p_sitting_id: id })
  const close = (cl: { rpc: (f: string, a: object) => PromiseLike<Res> }, id: string) =>
    cl.rpc('close_exam_sitting', { p_sitting_id: id })

  it('AC1: an instructor invigilator starts their own sitting and the audit names the instructor', async () => {
    const id = await w.sitting({ invigilator: w.u.i1 })
    const row = rowOf(must(await start(w.c.i1, id), 'start'))
    expect(Object.keys(row).sort()).toEqual(START_COLS)
    expect(row.started_at).toBeTruthy()
    expect(await w.sittingRow(id)).toMatchObject({ status: 'open', started_by: w.u.i1 })
    const a = await w.audits('exam_sitting.started', id)
    expect(a).toHaveLength(1)
    expect(a[0]).toMatchObject({ actor_id: w.u.i1, actor_role: 'instructor' })
  })

  it('AC1b: start restamps one unused code, counts one entry without a code and audits the counters', async () => {
    const id = await w.sitting({ invigilator: w.u.i1 })
    const eCode = await w.enter(id, w.u.s1)
    await w.enter(id, w.u.s2)
    const code = await w.code(eCode)
    const row = rowOf(must(await start(w.c.i1, id), 'start'))
    expect(row).toMatchObject({
      codes_restamped: 1,
      entries_without_code: 1,
      invigilator_active: true,
    })
    const sitting = await w.sittingRow(id)
    const expected = new Date(
      new Date(sitting.scheduled_at as string).setUTCHours(23, 59, 59, 999),
    ).getTime()
    const stamped = new Date((await w.codeRow(code)).expires_at as string).getTime()
    expect(Math.abs(stamped - expected)).toBeLessThanOrEqual(1)
    const a = await w.audits('exam_sitting.started', id)
    expect(a).toHaveLength(1)
    expect(a[0]?.metadata).toMatchObject({
      codes_restamped: 1,
      entries_without_code: 1,
      invigilator_active: true,
    })
  })

  it('AC2: an instructor invigilator closes their own open sitting and the audit names the instructor', async () => {
    const id = await w.sitting({ invigilator: w.u.i1, state: 'open' })
    const row = rowOf(must(await close(w.c.i1, id), 'close'))
    expect(Object.keys(row).sort()).toEqual(CLOSE_COLS)
    expect(await w.sittingRow(id)).toMatchObject({
      closed_by: w.u.i1,
      ended_automatically: false,
    })
    const a = await w.audits('exam_sitting.closed', id)
    expect(a).toHaveLength(1)
    expect(a[0]?.actor_role).toBe('instructor')
    expect(Object.keys(a[0]?.metadata ?? {})).toEqual(
      expect.arrayContaining(['codes_voided', 'attempts_running', 'absent_count', 'automatic']),
    )
  })

  it('AC3: a same-org instructor who is not the invigilator gets sitting_not_found and nothing changes', async () => {
    for (const state of ['scheduled', 'open'] as const) {
      const id = await w.sitting({ invigilator: w.u.i1, state })
      const e = await w.enter(id, w.u.s1)
      const code = await w.code(e)
      const before = {
        s: await w.sittingRow(id),
        c: await w.codeRow(code),
        a: await w.auditCount(id),
      }
      expect(token(await start(w.c.i2, id))).toBe('sitting_not_found')
      expect(token(await close(w.c.i2, id))).toBe('sitting_not_found')
      expect(await w.sittingRow(id)).toEqual(before.s)
      expect(await w.codeRow(code)).toEqual(before.c)
      expect(await w.auditCount(id)).toBe(before.a)
    }
  })

  it('AC4: a cross-org instructor and admin get sitting_not_found and nothing changes', async () => {
    const id = await w.sitting({ invigilator: w.u.i1, state: 'open' })
    const before = await w.sittingRow(id)
    for (const cl of [w.c.bi1, w.c.b1]) {
      expect(token(await start(cl, id))).toBe('sitting_not_found')
      expect(token(await close(cl, id))).toBe('sitting_not_found')
    }
    expect(await w.sittingRow(id)).toEqual(before)
  })

  it('AC5: an admin runs start and close on another invigilator sitting with the same result shape as the invigilator', async () => {
    const viaAdmin = await w.sitting({ invigilator: w.u.i1 })
    const viaInv = await w.sitting({ invigilator: w.u.i1 })
    const ra = rowOf(must(await start(w.c.a1, viaAdmin), 'admin start'))
    const ri = rowOf(must(await start(w.c.i1, viaInv), 'inv start'))
    expect(Object.keys(ra).sort()).toEqual(Object.keys(ri).sort())
    expect(await w.sittingRow(viaAdmin)).toMatchObject({ status: 'open', started_by: w.u.a1 })
    const aa = (await w.audits('exam_sitting.started', viaAdmin))[0]
    const ai = (await w.audits('exam_sitting.started', viaInv))[0]
    expect(aa?.actor_role).toBe('admin')
    expect(Object.keys(aa?.metadata ?? {}).sort()).toEqual(Object.keys(ai?.metadata ?? {}).sort())
    const ca = rowOf(must(await close(w.c.a1, viaAdmin), 'admin close'))
    const ci = rowOf(must(await close(w.c.i1, viaInv), 'inv close'))
    expect(Object.keys(ca).sort()).toEqual(Object.keys(ci).sort())
    expect(await w.sittingRow(viaAdmin)).toMatchObject({ closed_by: w.u.a1 })
  })

  it('AC6: admin refusals follow the same order and an instructor on a sitting tomorrow gets sitting_not_due', async () => {
    const a1 = w.c.a1
    expect(token(await start(a1, BAD))).toBe('sitting_not_found')
    expect(token(await close(a1, BAD))).toBe('sitting_not_found')
    expect(token(await start(a1, await w.sitting({ state: 'cancelled' })))).toBe(
      'sitting_not_found',
    )
    expect(token(await close(a1, await w.sitting({ state: 'cancelled' })))).toBe(
      'sitting_not_found',
    )
    expect(token(await start(a1, await w.sitting({ state: 'closed' })))).toBe('sitting_closed')
    expect(token(await start(a1, await w.sitting({ day: -1 })))).toBe('sitting_day_ended')
    expect(token(await close(a1, await w.sitting()))).toBe('sitting_not_open')
    expect(token(await start(a1, await w.sitting({ state: 'open' })))).toBe('sitting_not_scheduled')
    const tomorrow = await w.sitting({ day: 1, invigilator: w.u.i1 })
    const e = await w.enter(tomorrow, w.u.s2)
    const code = await w.code(e, { expired: true })
    const before = {
      s: await w.sittingRow(tomorrow),
      c: await w.codeRow(code),
      a: await w.auditCount(tomorrow),
    }
    expect(token(await start(a1, tomorrow))).toBe('sitting_not_due')
    expect(token(await start(w.c.i1, tomorrow))).toBe('sitting_not_due')
    expect(await w.sittingRow(tomorrow)).toEqual(before.s)
    expect(await w.codeRow(code)).toEqual(before.c)
    expect(await w.auditCount(tomorrow)).toBe(before.a)
  })

  it('AC7: a student, a soft-deleted instructor and a soft-deleted admin get not_staff and anon is denied', async () => {
    const id = await w.sitting({ invigilator: w.u.i3, state: 'open' })
    const sched = await w.sitting({ invigilator: w.u.i3 })
    const bs = await w.sittingRow(id)
    const bsc = await w.sittingRow(sched)
    for (const cl of [w.c.s1, w.c.i3, w.c.a2]) {
      expect(token(await start(cl, sched))).toBe('not_staff')
      expect(token(await close(cl, id))).toBe('not_staff')
    }
    expect(token(await start(w.c.anon, sched))).toMatch(/permission denied/)
    expect(token(await close(w.c.anon, id))).toMatch(/permission denied/)
    expect(await w.sittingRow(id)).toEqual(bs)
    expect(await w.sittingRow(sched)).toEqual(bsc)
  })

  it('AC8: an instructor close is attempts_running while an attempt runs, then voids unused codes and counts absentees', async () => {
    const id = await w.sitting({ invigilator: w.u.i1, state: 'open' })
    const eUnused = await w.enter(id, w.u.s1)
    const eRun = await w.enter(id, w.u.s2)
    await w.enter(id, w.u.s3)
    const unused = await w.code(eUnused)
    const running = await w.session(w.u.s2, { ended: false })
    const cRun = await w.code(eRun, { consumedBy: running })
    const refused = await close(w.c.i1, id)
    expect(refused.error?.message).toBe('attempts_running')
    expect((await w.sittingRow(id)).status).toBe('open')
    expect((await w.codeRow(unused)).voided_at).toBeNull()
    const fin = await w.c.s2.rpc('finish_quiz_session', {
      p_session_id: running,
      p_device_id: null,
    })
    expect(fin.error).toBeNull()
    const row = rowOf(must(await close(w.c.i1, id), 'close'))
    expect(row).toMatchObject({ codes_voided: 1, attempts_running: 0, absent_count: 2 })
    expect(await w.codeRow(unused)).toMatchObject({ void_reason: 'sitting_closed' })
    expect((await w.codeRow(unused)).voided_at).not.toBeNull()
    expect((await w.codeRow(cRun)).voided_at).toBeNull()
    await w.resetSessions()
  })

  it('AC9: an instructor start prunes a passed pair and lazy-closes only own-org day-ended open sittings', async () => {
    const stale = await w.sitting({ day: -2, state: 'open' })
    const staleB = await w.sitting({ day: -2, state: 'open', org: w.orgB })
    const id = await w.sitting({ invigilator: w.u.i1 })
    const entry = await w.enter(id, w.u.s1)
    const code = await w.code(entry)
    await w.session(w.u.s1, { ended: true, passed: true })
    must(await start(w.c.i1, id), 'start')
    const er = await admin
      .from('exam_sitting_entries')
      .select('deleted_at')
      .eq('id', entry)
      .single()
    expect(er.data?.deleted_at).toEqual(expect.any(String))
    expect((await w.codeRow(code)).void_reason).toBe('passed_elsewhere')
    expect((await w.sittingRow(stale)).status).toBe('closed')
    expect((await w.sittingRow(staleB)).status).toBe('open')
    await w.resetSessions()
  })

  it('AC10: an admin start reports invigilator_active=false for a deactivated invigilator', async () => {
    const id = await w.sitting({ invigilator: w.u.i3 })
    expect(rowOf(must(await start(w.c.a1, id), 'start')).invigilator_active).toBe(false)
  })

  it('AC11: start and close return exactly the documented column names', async () => {
    const s = await w.sitting({ invigilator: w.u.i1 })
    expect(Object.keys(rowOf(must(await start(w.c.i1, s), 'start'))).sort()).toEqual(START_COLS)
    expect(Object.keys(rowOf(must(await close(w.c.i1, s), 'close'))).sort()).toEqual(CLOSE_COLS)
  })

  it('AC13: an invigilator instructor still gets not_admin from the other admin-only sitting RPCs on their own sitting', async () => {
    const id = await w.sitting({ invigilator: w.u.i1 })
    const before = await w.sittingRow(id)
    expect(token(await w.c.i1.rpc('cancel_exam_sitting', { p_sitting_id: id }))).toBe('not_admin')
    expect(
      token(await w.c.i1.rpc('update_exam_sitting', { p_sitting_id: id, p_mode: 'in_person' })),
    ).toBe('not_admin')
    expect(await w.sittingRow(id)).toEqual(before)
  })

  it('AC14a: after reassignment the former invigilator gets sitting_not_found and the new one succeeds', async () => {
    const id = await w.sitting({ invigilator: w.u.i1 })
    must(
      await admin
        .from('exam_sittings')
        .update({ invigilator_id: w.u.i2 })
        .eq('id', id)
        .select('id'),
      'reassign',
    )
    const before = { s: await w.sittingRow(id), a: await w.auditCount(id) }
    expect(token(await start(w.c.i1, id))).toBe('sitting_not_found')
    expect(token(await close(w.c.i1, id))).toBe('sitting_not_found')
    expect(await w.sittingRow(id)).toEqual(before.s)
    expect(await w.auditCount(id)).toBe(before.a)
    must(await start(w.c.i2, id), 'new invigilator start')
    must(await close(w.c.i2, id), 'new invigilator close')
  })

  it('AC14: two concurrent starts by instructor and admin yield one success, one sitting_not_scheduled and one audit row', async () => {
    const id = await w.sitting({ invigilator: w.u.i1 })
    const [r1, r2] = await Promise.all([start(w.c.i1, id), start(w.c.a1, id)])
    const results = [r1, r2]
    expect(results.filter((r) => r.error === null)).toHaveLength(1)
    expect(results.filter((r) => token(r) === 'sitting_not_scheduled')).toHaveLength(1)
    expect(await w.audits('exam_sitting.started', id)).toHaveLength(1)
  })

  it('AC15: an invigilator moved to another org gets sitting_not_found on start and close and nothing changes', async () => {
    const sched = await w.sitting({ invigilator: w.u.i1 })
    const open = await w.sitting({ invigilator: w.u.i1, state: 'open' })
    await w.setUser(w.u.i1, { organization_id: w.orgB })
    try {
      const before = {
        s: await w.sittingRow(sched),
        o: await w.sittingRow(open),
        as: await w.auditCount(sched),
        ao: await w.auditCount(open),
      }
      expect(token(await start(w.c.i1, sched))).toBe('sitting_not_found')
      expect(token(await close(w.c.i1, open))).toBe('sitting_not_found')
      expect(await w.sittingRow(sched)).toEqual(before.s)
      expect(await w.sittingRow(open)).toEqual(before.o)
      expect(await w.auditCount(sched)).toBe(before.as)
      expect(await w.auditCount(open)).toBe(before.ao)
    } finally {
      await w.setUser(w.u.i1, { organization_id: w.orgA })
    }
  })
})
