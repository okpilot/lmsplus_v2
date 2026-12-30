import { spawnSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asPerson, signInAgain } from './as-person'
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

/** UTC midnight of today + offset days. */
const dayStart = (offset = 0) => {
  const d = new Date()
  d.setUTCHours(0, 0, 0, 0)
  return new Date(d.getTime() + offset * DAY)
}
const at = (offset: number, hour = 9) =>
  new Date(dayStart(offset).getTime() + hour * 3_600_000).toISOString()
/** Last microsecond of the UTC day `offset` days from today (ms precision floor of day_end - 1us). */
const dayEndMinus1us = (offset: number) => dayStart(offset + 1).getTime() - 1

type DbErr = { message: string; code?: string } | null
type Res = { data: unknown; error: DbErr }
const must = <T = Record<string, unknown>[]>(
  r: { data: unknown; error: DbErr },
  label: string,
): T => {
  expect(r.error, label).toBeNull()
  return r.data as T
}
const rowOf = (data: unknown): Record<string, unknown> =>
  (Array.isArray(data) ? data[0] : data) as Record<string, unknown>
const errOf = (r: Res) => r.error?.message
const expectToken = (r: Res, token: string) => {
  expect(r.error?.message).toBe(token)
}

/** psql as postgres: host psql, else the supabase db container. */
function psql(sql: string): { out: string; err: string } {
  const args = ['-U', 'postgres', '-d', 'postgres', '-tAq', '-v', 'ON_ERROR_STOP=1']
  let r = spawnSync('psql', ['-h', 'localhost', '-p', '54322', ...args], {
    input: sql,
    encoding: 'utf8',
    env: { ...process.env, PGPASSWORD: 'postgres' },
  })
  if (r.error) {
    r = spawnSync('docker', ['exec', '-i', 'supabase_db_lmsplusv2', 'psql', ...args], {
      input: sql,
      encoding: 'utf8',
    })
  }
  if (r.error) throw new Error(`psql unavailable: ${r.error.message}`)
  const err = (r.stderr ?? '').trim()
  return { out: (r.stdout ?? '').trim(), err: err || (r.status ? `psql exit ${r.status}` : '') }
}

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
  const userIds: string[] = []
  const bUserIds: string[] = []
  const emails: Record<string, string> = {}
  const mk = async (
    org: string,
    t: string,
    role: 'admin' | 'instructor' | 'student',
    ids: string[],
  ) => {
    const email = `${tag}-${t}-${suffix}@test.local`
    emails[t] = email
    const id = await createTestUser({
      admin,
      orgId: org,
      email,
      password: PW,
      role,
      fullName: `${t} ${suffix}`,
    })
    ids.push(id)
    return id
  }
  const a1 = await mk(orgA, 'a1', 'admin', userIds)
  const i1 = await mk(orgA, 'i1', 'instructor', userIds)
  const s1 = await mk(orgA, 's1', 'student', userIds)
  const s2 = await mk(orgA, 's2', 'student', userIds)
  const s3 = await mk(orgA, 's3', 'student', userIds)
  const s4 = await mk(orgA, 's4', 'student', userIds)
  const b1 = await mk(orgB, 'b1', 'admin', bUserIds)
  const bs1 = await mk(orgB, 'bs1', 'student', bUserIds)
  const login = (t: string) => getAuthenticatedClient({ email: emails[t] as string, password: PW })
  const clients = {
    a1: await login('a1'),
    i1: await login('i1'),
    s1: await login('s1'),
    s2: await login('s2'),
    b1: await login('b1'),
    anon: getAnonClient(),
  }
  const refs = await seedReferenceData({
    admin,
    subjectCode: `SA${suffix}`,
    subjectName: `Sit A ${suffix}`,
    topicCode: `SA${suffix}-01`,
    topicName: `Sit A Topic ${suffix}`,
  })
  const refsB = await seedReferenceData({
    admin,
    subjectCode: `SB${suffix}`,
    subjectName: `Sit B ${suffix}`,
    topicCode: `SB${suffix}-01`,
    topicName: `Sit B Topic ${suffix}`,
  })
  const subA = refs.subjectId
  const subB = refsB.subjectId
  for (const subject_id of [subA, subB]) {
    const r = await admin.from('exam_configs').insert({
      organization_id: orgA,
      subject_id,
      enabled: true,
      total_questions: 10,
      time_limit_seconds: 1800,
      pass_mark: 75,
    })
    if (r.error) throw new Error(`exam_configs: ${r.error.message}`)
  }
  let n = 0
  const world = {
    orgA,
    orgB,
    a1,
    i1,
    s1,
    s2,
    s3,
    s4,
    b1,
    bs1,
    subA,
    subB,
    clients,
    userIds,
    bUserIds,
    async teardown() {
      const errors: unknown[] = []
      let orgsClean = true
      for (const [orgId, ids] of [
        [orgA, userIds],
        [orgB, bUserIds],
      ] as const) {
        try {
          await cleanupTestData({ admin, orgId, userIds: ids })
        } catch (e) {
          orgsClean = false
          errors.push(e)
        }
      }
      if (orgsClean) {
        try {
          await cleanupReferenceData({ admin, refs: [refs, refsB] })
        } catch (e) {
          errors.push(e)
        }
      }
      if (errors.length > 0) throw new AggregateError(errors, 'teardown failed')
    },
    /** Service-role seeded sitting. day = UTC day offset from today (negative = past). */
    async sitting(
      o: {
        day?: number
        hour?: number
        state?: SittingState
        mode?: 'remote' | 'in_person'
        invigilator?: string
        org?: string
        creator?: string
        materials?: string | null
      } = {},
    ): Promise<string> {
      const state = o.state ?? 'scheduled'
      const org = o.org ?? orgA
      const scheduled = at(o.day ?? 1, o.hour ?? 9)
      const startedMs = Math.min(Date.now() - 2000, new Date(scheduled).getTime())
      const creator = o.creator ?? (org === orgA ? a1 : b1)
      const row: Record<string, unknown> = {
        organization_id: org,
        scheduled_at: scheduled,
        mode: o.mode ?? 'remote',
        invigilator_id: o.invigilator ?? creator,
        permitted_materials: o.materials ?? null,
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
      const r = await admin.from('exam_sittings').insert(row).select('id').single()
      return must<{ id: string }>(r, 'seed sitting').id
    },
    async candidate(sittingId: string, userId: string, org = orgA): Promise<string> {
      const r = await admin
        .from('exam_sitting_candidates')
        .insert({ organization_id: org, sitting_id: sittingId, user_id: userId })
        .select('id')
        .single()
      return must<{ id: string }>(r, 'seed candidate').id
    },
    async entry(sittingId: string, userId: string, subjectId: string, org = orgA): Promise<string> {
      const r = await admin
        .from('exam_sitting_entries')
        .insert({
          organization_id: org,
          sitting_id: sittingId,
          user_id: userId,
          subject_id: subjectId,
        })
        .select('id')
        .single()
      return must<{ id: string }>(r, 'seed entry').id
    },
    /** Candidate + entry in one go. */
    async enter(sittingId: string, userId: string, subjectId: string): Promise<string> {
      const c = await admin
        .from('exam_sitting_candidates')
        .select('id')
        .eq('sitting_id', sittingId)
        .eq('user_id', userId)
        .is('deleted_at', null)
      expect(c.error, 'candidate lookup').toBeNull()
      if (!c.data?.length) await world.candidate(sittingId, userId)
      return world.entry(sittingId, userId, subjectId)
    },
    async code(
      entryId: string,
      o: {
        emailed?: boolean
        expired?: boolean
        voided?: boolean
        consumedBy?: string
        expiresAt?: string
      } = {},
    ): Promise<string> {
      const e = must<{ organization_id: string; user_id: string; subject_id: string }>(
        await admin
          .from('exam_sitting_entries')
          .select('organization_id, user_id, subject_id')
          .eq('id', entryId)
          .single(),
        'entry lookup',
      )
      const row: Record<string, unknown> = {
        code: `SC${suffix}${++n}`,
        subject_id: e.subject_id,
        student_id: e.user_id,
        issued_by: a1,
        organization_id: e.organization_id,
        sitting_entry_id: entryId,
        expires_at:
          o.expiresAt ?? new Date(Date.now() + (o.expired ? -3_600_000 : 7_200_000)).toISOString(),
      }
      if (o.emailed) row.emailed_at = new Date().toISOString()
      if (o.voided) {
        row.voided_at = new Date().toISOString()
        row.voided_by = a1
        row.void_reason = 'manual'
      }
      if (o.consumedBy) {
        row.consumed_at = new Date().toISOString()
        row.consumed_session_id = o.consumedBy
      }
      const r = await admin.from('internal_exam_codes').insert(row).select('id').single()
      return must<{ id: string }>(r, 'seed code').id
    },
    async session(
      studentId: string,
      subjectId: string,
      o: { ended?: boolean; passed?: boolean | null } = {},
    ): Promise<string> {
      const r = await admin
        .from('quiz_sessions')
        .insert({
          organization_id: orgA,
          student_id: studentId,
          mode: 'internal_exam',
          subject_id: subjectId,
          config: { pass_mark: 75, question_ids: [] },
          total_questions: 0,
          started_at: new Date(Date.now() - 3_600_000).toISOString(),
          ended_at: o.ended === false ? null : new Date(Date.now() - 1_800_000).toISOString(),
          passed: o.passed ?? null,
        })
        .select('id')
        .single()
      return must<{ id: string }>(r, 'seed session').id
    },
    async audits(type: string, resourceId?: string) {
      let q = admin
        .from('audit_events')
        .select('actor_id, actor_role, resource_id, metadata')
        .eq('event_type', type)
        .eq('organization_id', orgA)
      if (resourceId) q = q.eq('resource_id', resourceId)
      return must<
        Array<{
          actor_id: string
          actor_role: string
          resource_id: string
          metadata: Record<string, unknown>
        }>
      >(await q, `audits ${type}`)
    },
    async sittingRow(id: string) {
      return must<Record<string, unknown>>(
        await admin.from('exam_sittings').select('*').eq('id', id).single(),
        'sitting row',
      )
    },
    async codeRow(id: string) {
      return must<Record<string, unknown>>(
        await admin.from('internal_exam_codes').select('*').eq('id', id).single(),
        'code row',
      )
    },
    async group(name: string, members: string[], org = orgA): Promise<string> {
      const g = await admin
        .from('student_groups')
        .insert({
          organization_id: org,
          name: `${name}-${suffix}`,
          created_by: org === orgA ? a1 : b1,
        })
        .select('id')
        .single()
      const id = must<{ id: string }>(g, 'seed group').id
      if (members.length) {
        must(
          await admin
            .from('student_group_members')
            .insert(members.map((user_id) => ({ organization_id: org, group_id: id, user_id }))),
          'seed members',
        )
      }
      return id
    },
    async setUser(id: string, patch: Record<string, unknown>) {
      must(await admin.from('users').update(patch).eq('id', id).select('id'), 'user patch')
    },
  }
  return world
}
// Referenced so unused-helper lint does not fire in files that use a subset.
void [errOf, expectToken, rowOf, dayEndMinus1us, psql, BAD, it, describe, afterAll, beforeAll]

/** AC-47: list_my_active_internal_exam_codes with sitting columns. */
describe('RPC: list_my_active_internal_exam_codes (sitting columns)', () => {
  let w: Awaited<ReturnType<typeof buildWorld>>
  beforeAll(async () => {
    w = await buildWorld('mine-sit')
  })
  afterAll(async () => {
    await w?.teardown()
  })
  const mine = (c = w.clients.s1) => c.rpc('list_my_active_internal_exam_codes')
  const list = async () => must<Record<string, unknown>[]>(await mine(), 'mine')

  async function legacy(o: { expired?: boolean; student?: string } = {}) {
    const r = await admin
      .from('internal_exam_codes')
      .insert({
        code: `LG${suffix}${Math.random().toString(36).slice(2, 8)}`,
        subject_id: w.subA,
        student_id: o.student ?? w.s1,
        issued_by: w.a1,
        organization_id: w.orgA,
        expires_at: new Date(Date.now() + (o.expired ? -3_600_000 : 7_200_000)).toISOString(),
      })
      .select('id')
      .single()
    return must<{ id: string }>(r, 'legacy code').id
  }

  it('AC-47: keeps the six old columns, adds five sitting columns, has no code key, and legacy rows have NULL sitting fields', async () => {
    const id = await legacy()
    const row = (await list()).find((r) => r.id === id)
    expect(row).toBeDefined()
    for (const k of [
      'id',
      'subject_id',
      'subject_name',
      'subject_short',
      'expires_at',
      'issued_at',
    ])
      expect(row).toHaveProperty(k)
    for (const k of [
      'sitting_id',
      'sitting_scheduled_at',
      'sitting_mode',
      'sitting_status',
      'permitted_materials',
    ]) {
      expect(row).toHaveProperty(k)
      expect(row?.[k]).toBeNull()
    }
    expect(row).not.toHaveProperty('code')
    expect(typeof row?.expires_at).toBe('string')
  })

  it('AC-47: an expired legacy code is not listed, an unexpired one is', async () => {
    const live = await legacy()
    const dead = await legacy({ expired: true })
    const ids = (await list()).map((r) => r.id)
    expect(ids).toContain(live)
    expect(ids).not.toContain(dead)
  })

  it('AC-47: a scheduled-sitting code is listed even with a past expires_at, an open one too; sitting fields are filled', async () => {
    const sched = await w.sitting({ day: 1, mode: 'in_person', materials: 'charts' })
    const open = await w.sitting({ day: 0, state: 'open' })
    const c1 = await w.code(await w.enter(sched, w.s1, w.subA), { expired: true })
    const c2 = await w.code(await w.enter(open, w.s1, w.subB))
    const rows = await list()
    const r1 = rows.find((r) => r.id === c1)
    expect(r1).toMatchObject({
      sitting_id: sched,
      sitting_mode: 'in_person',
      sitting_status: 'scheduled',
      permitted_materials: 'charts',
    })
    expect(rows.find((r) => r.id === c2)).toMatchObject({
      sitting_id: open,
      sitting_status: 'open',
    })
  })

  it('AC-47: codes disappear after Close, cancel, entry removal and after the day ends', async () => {
    const closeSit = await w.sitting({ day: 0, state: 'open' })
    const cClose = await w.code(await w.enter(closeSit, w.s1, w.subA))
    const cancelSit = await w.sitting({ day: 1 })
    const cCancel = await w.code(await w.enter(cancelSit, w.s1, w.subA))
    const rmSit = await w.sitting({ day: 1 })
    const eRm = await w.enter(rmSit, w.s1, w.subA)
    const cRm = await w.code(eRm)
    const staleSit = await w.sitting({ day: -2, state: 'open' })
    const cStale = await w.code(await w.enter(staleSit, w.s1, w.subA))
    expect((await list()).map((r) => r.id)).toEqual(expect.arrayContaining([cClose, cCancel, cRm]))

    must(await w.clients.a1.rpc('close_exam_sitting', { p_sitting_id: closeSit }), 'close')
    must(await w.clients.a1.rpc('cancel_exam_sitting', { p_sitting_id: cancelSit }), 'cancel')
    must(
      await w.clients.a1.rpc('remove_exam_sitting_entries', {
        p_sitting_id: rmSit,
        p_entry_ids: [eRm],
      }),
      'remove',
    )

    const ids = (await list()).map((r) => r.id)
    for (const gone of [cClose, cCancel, cRm, cStale]) expect(ids).not.toContain(gone)
    expect((await w.sittingRow(staleSit)).status).toBe('closed')
  })

  it('AC-47: an unvoided code on a soft-deleted entry or sitting is not listed as a legacy code', async () => {
    const sitE = await w.sitting({ day: 1 })
    const eDel = await w.enter(sitE, w.s1, w.subA)
    const cEntry = await w.code(eDel)
    const sitS = await w.sitting({ day: 1 })
    const cSitting = await w.code(await w.enter(sitS, w.s1, w.subB))
    const now = new Date().toISOString()
    must(
      (await admin
        .from('exam_sitting_entries')
        .update({ deleted_at: now, deleted_by: w.a1 })
        .eq('id', eDel)) as Res,
      'soft-delete entry',
    )
    must(
      (await admin
        .from('exam_sittings')
        .update({ deleted_at: now, deleted_by: w.a1 })
        .eq('id', sitS)) as Res,
      'soft-delete sitting',
    )
    const ids = (await list()).map((r) => r.id)
    expect(ids).not.toContain(cEntry)
    expect(ids).not.toContain(cSitting)
  })

  it('AC-47: another student never sees these codes and a deactivated caller is refused', async () => {
    const id = await legacy({ student: w.s2 })
    expect((await list()).map((r) => r.id)).not.toContain(id)
    await w.setUser(w.s1, { deleted_at: new Date().toISOString() })
    const refused = await asPerson(w.s1).rpc('list_my_active_internal_exam_codes')
    expect(refused.error?.message).toBe('user not found or inactive')
    await w.setUser(w.s1, { deleted_at: null })
    await signInAgain(w.clients.s1)
  })

  it('AC-47: results are ordered by COALESCE(sitting_scheduled_at, expires_at)', async () => {
    const rows = await list()
    const key = (r: Record<string, unknown>) =>
      new Date((r.sitting_scheduled_at ?? r.expires_at) as string).getTime()
    const keys = rows.map(key)
    expect([...keys].sort((a, b) => a - b)).toEqual(keys)
  })
})
