import { spawnSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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
const token = (r: Res) => r.error?.message

function psql(sql: string): string {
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
  return (r.stdout ?? '').trim()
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
      await cleanupTestData({ admin, orgId: orgA, userIds: aIds })
      await cleanupTestData({ admin, orgId: orgB, userIds: bIds })
      await cleanupReferenceData({ admin, refs: [refs] })
    },
    async sitting(
      o: {
        day?: number
        hour?: number
        state?: SittingState
        invigilator?: string
        org?: string
        mode?: 'remote' | 'in_person'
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
        mode: o.mode ?? 'remote',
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

const ENTRY_COLS = 'id_checked_at, id_checked_by, admitted_at, admitted_by'
const OLD_CODE_COLS = [
  'expires_at',
  'id',
  'issued_at',
  'permitted_materials',
  'sitting_id',
  'sitting_mode',
  'sitting_scheduled_at',
  'sitting_status',
  'subject_id',
  'subject_name',
  'subject_short',
]

describe('RPC: admit_sitting_entry (#1778)', () => {
  let w: Awaited<ReturnType<typeof buildWorld>>
  beforeAll(async () => {
    w = await buildWorld('adm')
    await w.setUser(w.u.a2, { deleted_at: new Date().toISOString() })
  })
  afterAll(async () => {
    await w?.teardown()
  })
  type Cl = { rpc: (f: string, a: object) => PromiseLike<Res> }
  const admit = (cl: Cl, id: string | null) => cl.rpc('admit_sitting_entry', { p_entry_id: id })
  const entryRow = async (id: string) =>
    must<Record<string, unknown>>(
      await admin.from('exam_sitting_entries').select(ENTRY_COLS).eq('id', id).single(),
      'entry row',
    )
  const open = async (o: { mode?: 'remote' | 'in_person' } = {}) => {
    const sid = await w.sitting({ invigilator: w.u.i1, state: 'open', mode: o.mode })
    return { sid, eid: await w.enter(sid, w.u.s1) }
  }
  const entryAudits = async (sid: string, eid: string) =>
    (await w.audits('exam_sitting.entry_admitted', sid)).filter((a) => a.metadata.entry_id === eid)

  it('AC1: an invigilator admits an entry of their open sitting and ID check and admission are recorded together', async () => {
    const { eid } = await open()
    expect(must(await admit(w.c.i1, eid), 'admit')).toBeNull()
    const r = await entryRow(eid)
    expect(r.admitted_at).toEqual(expect.any(String))
    expect(r.id_checked_at).toBe(r.admitted_at)
    expect(r.id_checked_by).toBe(w.u.i1)
    expect(r.admitted_by).toBe(w.u.i1)
  })

  it('AC2: an admin admits an entry of a sitting they do not invigilate', async () => {
    const { eid } = await open()
    must(await admit(w.c.a1, eid), 'admin admit')
    expect(await entryRow(eid)).toMatchObject({ admitted_by: w.u.a1, id_checked_by: w.u.a1 })
  })

  it('AC3: a non-invigilator instructor and unknown, foreign or removed entries get sitting_not_found and nothing changes', async () => {
    const { sid, eid } = await open()
    const removed = await w.enter(sid, w.u.s2)
    must(
      await admin
        .from('exam_sitting_entries')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', removed)
        .select('id'),
      'remove',
    )
    const before = {
      e: await entryRow(eid),
      r: await entryRow(removed),
      a: await w.auditCount(sid),
    }
    expect(token(await admit(w.c.i2, eid))).toBe('sitting_not_found')
    expect(token(await admit(w.c.i1, BAD))).toBe('sitting_not_found')
    expect(token(await admit(w.c.i1, removed))).toBe('sitting_not_found')
    expect(await entryRow(eid)).toEqual(before.e)
    expect(await entryRow(removed)).toEqual(before.r)
    expect(await w.auditCount(sid)).toBe(before.a)
  })

  it('AC4: a cross-org admin and instructor get sitting_not_found and the entry is unchanged', async () => {
    const { sid, eid } = await open()
    const before = await entryRow(eid)
    expect(before.admitted_at).toBeNull()
    for (const cl of [w.c.b1, w.c.bi1])
      expect(token(await admit(cl, eid))).toBe('sitting_not_found')
    expect(await entryRow(eid)).toEqual(before)
    expect(await entryAudits(sid, eid)).toHaveLength(0)
  })

  it('AC5: a sitting that is scheduled, closed, day-ended or cancelled refuses with its own token and the entry is unchanged', async () => {
    const cases: Array<[Parameters<typeof w.sitting>[0], string]> = [
      [{ invigilator: w.u.i1 }, 'sitting_not_open'],
      [{ invigilator: w.u.i1, state: 'closed' }, 'sitting_closed'],
      [{ invigilator: w.u.i1, day: -1 }, 'sitting_day_ended'],
      [{ invigilator: w.u.i1, state: 'cancelled' }, 'sitting_not_found'],
    ]
    for (const [o, tok] of cases) {
      const sid = await w.sitting(o)
      const eid = await w.enter(sid, w.u.s1)
      const before = await entryRow(eid)
      expect(token(await admit(w.c.i1, eid)), tok).toBe(tok)
      expect(token(await admit(w.c.a1, eid)), tok).toBe(tok)
      expect(await entryRow(eid)).toEqual(before)
    }
  })

  it('AC6: a second admit by the same caller or an admin is a no-op with one audit row', async () => {
    const { sid, eid } = await open()
    must(await admit(w.c.i1, eid), 'first')
    const first = await entryRow(eid)
    must(await admit(w.c.i1, eid), 'same caller')
    must(await admit(w.c.a1, eid), 'admin')
    expect(await entryRow(eid)).toEqual(first)
    expect(await entryAudits(sid, eid)).toHaveLength(1)
  })

  it('AC6b: an entry with a consumed code is refused with entry_has_attempt and nothing is written', async () => {
    const { sid, eid } = await open()
    await w.resetSessions()
    await w.code(eid, { consumedBy: await w.session(w.u.s1, { ended: false }) })
    const before = await entryRow(eid)
    const audits = await w.auditCount(sid)
    expect(token(await admit(w.c.i1, eid))).toBe('entry_has_attempt')
    expect(token(await admit(w.c.a1, eid))).toBe('entry_has_attempt')
    expect(await entryRow(eid)).toEqual(before)
    expect(await w.auditCount(sid)).toBe(audits)
    expect(await entryAudits(sid, eid)).toHaveLength(0)
  })

  it('AC6d: an entry whose only consumed code belongs to a voided attempt is admitted', async () => {
    const { eid } = await open()
    await w.resetSessions()
    const sess = await w.session(w.u.s1, { ended: false })
    const code = await w.code(eid, { consumedBy: sess })
    must(
      await admin
        .from('internal_exam_codes')
        .update({ voided_at: new Date().toISOString(), voided_by: w.u.a1 })
        .eq('id', code)
        .select('id'),
      'void code',
    )
    must(await admit(w.c.i1, eid), 'admit')
    expect((await entryRow(eid)).admitted_at).toEqual(expect.any(String))
  })

  it('AC6e: an entry whose student passed the subject is pruned and admit yields sitting_not_found with no audit row', async () => {
    const { sid, eid } = await open()
    await w.resetSessions()
    await w.session(w.u.s1, { passed: true })
    expect(token(await admit(w.c.i1, eid))).toBe('sitting_not_found')
    expect(await entryAudits(sid, eid)).toHaveLength(0)
    expect((await entryRow(eid)).admitted_at).toBeNull()
    await w.resetSessions()
  })

  it('AC6c: an already admitted entry with a consumed code returns without a second audit row', async () => {
    const { sid, eid } = await open()
    must(await admit(w.c.i1, eid), 'first')
    await w.resetSessions()
    await w.code(eid, { consumedBy: await w.session(w.u.s1, { ended: false }) })
    const first = await entryRow(eid)
    must(await admit(w.c.i1, eid), 'again')
    expect(await entryRow(eid)).toEqual(first)
    expect(await entryAudits(sid, eid)).toHaveLength(1)
  })

  it('AC7: the audit row names the caller and holds exactly the four metadata keys', async () => {
    const { sid, eid } = await open()
    must(await admit(w.c.i1, eid), 'admit')
    const a = await w.audits('exam_sitting.entry_admitted', sid)
    expect(a).toHaveLength(1)
    expect(a[0]).toMatchObject({ actor_id: w.u.i1, actor_role: 'instructor' })
    expect(Object.keys(a[0]?.metadata ?? {}).sort()).toEqual([
      'entry_id',
      'remote',
      'student_id',
      'subject_id',
    ])
    expect(a[0]?.metadata).toMatchObject({ entry_id: eid, student_id: w.u.s1, subject_id: w.sub })
    const rt = await admin
      .from('audit_events')
      .select('resource_type')
      .eq('resource_id', sid)
      .eq('event_type', 'exam_sitting.entry_admitted')
      .single()
    expect(rt.data?.resource_type).toBe('exam_sitting')
  })

  it('AC8: NULL input is invalid_input, remote comes from the sitting mode and the function takes one argument', async () => {
    const { eid } = await open()
    const before = await entryRow(eid)
    expect(token(await admit(w.c.i1, null))).toBe('invalid_input')
    expect(await entryRow(eid)).toEqual(before)
    const remote = await open({ mode: 'remote' })
    const inPerson = await open({ mode: 'in_person' })
    must(await admit(w.c.i1, remote.eid), 'remote')
    must(await admit(w.c.i1, inPerson.eid), 'in person')
    expect((await entryAudits(remote.sid, remote.eid))[0]?.metadata.remote).toBe(true)
    expect((await entryAudits(inPerson.sid, inPerson.eid))[0]?.metadata.remote).toBe(false)
    expect(
      psql(
        "SELECT pronargs FROM pg_proc WHERE proname = 'admit_sitting_entry' AND pronamespace = 'public'::regnamespace;",
      ),
    ).toBe('1')
  })

  it('AC9: roster rows carry id_checked_at and admitted_at, NULL before admit and set after, per entry', async () => {
    const { sid, eid } = await open()
    const other = await w.enter(sid, w.u.s2)
    const roster = async () =>
      must<Record<string, unknown>[]>(
        await w.c.i1.rpc('list_invigilation_roster', {
          p_sitting_id: sid,
          p_limit: 50,
          p_offset: 0,
        }),
        'roster',
      )
    const pick = (rows: Record<string, unknown>[], id: string) =>
      rows.find((r) => r.entry_id === id)
    const pre = await roster()
    expect(pre).toHaveLength(2)
    expect(pick(pre, eid)).toMatchObject({ id_checked_at: null, admitted_at: null })
    must(await admit(w.c.i1, eid), 'admit')
    const post = await roster()
    expect(post).toHaveLength(2)
    expect(pick(post, eid)?.admitted_at).toEqual(expect.any(String))
    expect(pick(post, eid)?.id_checked_at).toEqual(expect.any(String))
    expect(pick(post, other)).toMatchObject({ id_checked_at: null, admitted_at: null })
    const keys = Object.keys(post[0] ?? {})
    expect(keys.slice(-3)).toEqual(['total_count', 'id_checked_at', 'admitted_at'])
  })

  it('AC10: the student sees admitted false before and true after admit, and a legacy code is admitted', async () => {
    const { eid } = await open()
    const legacy = await admin
      .from('internal_exam_codes')
      .insert({
        code: `LG${suffix}`,
        subject_id: w.sub,
        student_id: w.u.s3,
        issued_by: w.u.a1,
        organization_id: w.orgA,
        expires_at: new Date(Date.now() + 7_200_000).toISOString(),
      })
      .select('id')
      .single()
    expect(legacy.error).toBeNull()
    await w.code(eid)
    const mine = async (cl: Cl) =>
      must<Record<string, unknown>[]>(
        await cl.rpc('list_my_active_internal_exam_codes', {}),
        'mine',
      )
    const forEntry = async () => (await mine(w.c.s1)).find((r) => r.sitting_status === 'open')
    expect((await forEntry())?.admitted).toBe(false)
    must(await admit(w.c.i1, eid), 'admit')
    expect((await forEntry())?.admitted).toBe(true)
    const lg = await mine(w.c.s3)
    expect(lg).toHaveLength(1)
    expect(lg[0]?.admitted).toBe(true)
  })

  it('AC11: one student never sees another student admission state', async () => {
    const sid = await w.sitting({ invigilator: w.u.i1, state: 'open' })
    const e1 = await w.enter(sid, w.u.s1)
    const e2 = await w.enter(sid, w.u.s2)
    await w.code(e1)
    await w.code(e2)
    must(await admit(w.c.i1, e2), 'admit s2')
    const mine = must<Record<string, unknown>[]>(
      await w.c.s1.rpc('list_my_active_internal_exam_codes', {}),
      'mine',
    )
    const row = mine.find((r) => r.sitting_id === sid)
    expect(row?.admitted).toBe(false)
    expect(mine.filter((r) => r.sitting_id === sid)).toHaveLength(1)
    expect(token(await w.c.anon.rpc('list_my_active_internal_exam_codes', {}))).toMatch(
      /permission denied/,
    )
  })

  it('AC12: the redefined and new functions are definer, search_path pinned, closed to PUBLIC and anon, single overload', () => {
    const names = [
      'admit_sitting_entry',
      'list_invigilation_roster',
      'list_my_active_internal_exam_codes',
    ]
    for (const n of names) {
      const out = psql(
        `SELECT count(*) || ':' || bool_and(has_function_privilege('public', p.oid, 'EXECUTE')) || ':' || bool_and(has_function_privilege('anon', p.oid, 'EXECUTE')) || ':' || bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')) || ':' || bool_and(p.prosecdef) || ':' || bool_and(p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p WHERE p.proname = '${n}' AND p.pronamespace = 'public'::regnamespace;`,
      )
      expect(out, n).toBe('1:false:false:true:true:true')
    }
  })

  it('AC13: the old eleven code columns keep their names and values for a legacy and a sitting code', async () => {
    const { eid } = await open()
    await w.code(eid)
    const rows = must<Record<string, unknown>[]>(
      await w.c.s1.rpc('list_my_active_internal_exam_codes', {}),
      'mine',
    )
    const row = rows.find((r) => r.sitting_status === 'open')
    expect(Object.keys(row ?? {}).sort()).toEqual([...OLD_CODE_COLS, 'admitted'].sort())
    expect(row).toMatchObject({
      sitting_mode: 'remote',
      subject_id: w.sub,
      subject_short: `SK${suffix}`,
    })
  })

  it('AC15: sitting-entry embeds still resolve and the two new FK constraints exist', async () => {
    const { eid } = await open()
    await w.code(eid)
    const a = await admin
      .from('internal_exam_codes')
      .select('id, exam_sitting_entries!internal_exam_codes_sitting_entry_fkey(sitting_id)')
      .eq('sitting_entry_id', eid)
    expect(a.error).toBeNull()
    expect(a.data).toHaveLength(1)
    const b = await admin
      .from('exam_sittings')
      .select('id, exam_sitting_entries!exam_sitting_entries_sitting_id_organization_id_fkey(id)')
      .limit(1)
    expect(b.error).toBeNull()
    const n = psql(
      "SELECT count(*) FROM pg_constraint WHERE conname IN ('exam_sitting_entries_id_checked_by_fkey','exam_sitting_entries_admitted_by_fkey');",
    )
    expect(n).toBe('2')
  })

  it('AC16: the pairing and admitted-requires-ID-check CHECKs reject partial writes and accept all four, and admit fills all four', async () => {
    const { eid } = await open()
    const now = new Date().toISOString()
    const upd = (patch: Record<string, unknown>) =>
      admin.from('exam_sitting_entries').update(patch).eq('id', eid).select('id')
    const before = await entryRow(eid)
    const r1 = await upd({ admitted_at: now, admitted_by: w.u.a1 })
    expect(r1.error?.code).toBe('23514')
    expect(r1.error?.message).toContain('exam_sitting_entries_admitted_requires_id_check_chk')
    const r2 = await upd({ id_checked_at: now, id_checked_by: w.u.a1, admitted_at: now })
    expect(r2.error?.message).toContain('exam_sitting_entries_admitted_pair_chk')
    const r3 = await upd({ id_checked_at: now })
    expect(r3.error?.message).toContain('exam_sitting_entries_id_checked_pair_chk')
    expect(await entryRow(eid)).toEqual(before)
    must(
      await upd({
        id_checked_at: now,
        id_checked_by: w.u.a1,
        admitted_at: now,
        admitted_by: w.u.a1,
      }),
      'all four',
    )
    const fresh = await open()
    must(await admit(w.c.i1, fresh.eid), 'admit')
    const r = await entryRow(fresh.eid)
    for (const v of Object.values(r)) expect(v).not.toBeNull()
  })

  it('AC17: parallel admits yield one audit row and an admit racing close ends admitted-then-closed or sitting_closed', async () => {
    const { sid, eid } = await open()
    const [r1, r2] = await Promise.all([admit(w.c.i1, eid), admit(w.c.a1, eid)])
    expect(r1.error).toBeNull()
    expect(r2.error).toBeNull()
    expect(await entryAudits(sid, eid)).toHaveLength(1)
    const race = await open()
    const [ra, rc] = await Promise.all([
      admit(w.c.i1, race.eid),
      w.c.a1.rpc('close_exam_sitting', { p_sitting_id: race.sid }),
    ])
    expect([null, 'sitting_closed']).toContain(ra.error?.message ?? null)
    expect(rc.error).toBeNull()
  })
})
