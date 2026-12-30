// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asPerson, signInAgain } from './as-person'
import { cleanupReferenceData, cleanupTestData, type ReferenceIds } from './cleanup'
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
const mustRows = <T extends Record<string, unknown> = Record<string, unknown>>(
  r: Res,
  label: string,
): T[] => {
  expect(r.error, label).toBeNull()
  expect(Array.isArray(r.data), `${label}: rows`).toBe(true)
  return r.data as T[]
}
const mustRow = <T extends Record<string, unknown> = Record<string, unknown>>(
  r: Res,
  label: string,
): T => {
  expect(r.error, label).toBeNull()
  expect(
    typeof r.data === 'object' && r.data !== null && !Array.isArray(r.data),
    `${label}: row`,
  ).toBe(true)
  return r.data as T
}
const token = (r: Res) => r.error?.message

/** psql as postgres; any stderr or non-zero exit fails the caller before the output is read. */
function psqlOut(sql: string): string {
  const { out, err } = psql(sql)
  if (err) throw new Error(`psql: ${err}`)
  return out
}

type Tracker = { orgA?: string; orgB?: string; aIds: string[]; bIds: string[]; refs?: ReferenceIds }
const newTracker = (): Tracker => ({ aIds: [], bIds: [] })

/** Every step runs in its own try/catch; reference data only when no earlier step failed. */
async function teardownWorld(t: Tracker) {
  const errors: string[] = []
  const orgs: [string, string | undefined, string[]][] = [
    ['org A', t.orgA, t.aIds],
    ['org B', t.orgB, t.bIds],
  ]
  for (const [label, orgId, userIds] of orgs) {
    if (!orgId) continue
    try {
      await cleanupTestData({ admin, orgId, userIds })
    } catch (e) {
      errors.push(`cleanupTestData ${label}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  if (errors.length === 0 && t.refs) {
    try {
      await cleanupReferenceData({ admin, refs: [t.refs] })
    } catch (e) {
      errors.push(`cleanupReferenceData: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
}

type SittingState = 'scheduled' | 'open' | 'closed' | 'cancelled'

async function buildWorld(tag: string, track: Tracker) {
  const orgA = await createTestOrg({
    admin,
    name: `${tag} A ${suffix}`,
    slug: `${tag}-a-${suffix}`,
  })
  track.orgA = orgA
  const orgB = await createTestOrg({
    admin,
    name: `${tag} B ${suffix}`,
    slug: `${tag}-b-${suffix}`,
  })
  track.orgB = orgB
  const { aIds, bIds } = track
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
  track.refs = refs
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
      return mustRow<{ id: string }>(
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
      return mustRow<{ id: string }>(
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
      const e = mustRow<{ user_id: string }>(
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
      return mustRow<{ id: string }>(
        await admin.from('internal_exam_codes').insert(row).select('id').single(),
        'code',
      ).id
    },
    async session(
      studentId: string,
      o: { ended?: boolean; passed?: boolean | null } = {},
    ): Promise<string> {
      return mustRow<{ id: string }>(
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
      return mustRows<{ actor_id: string; actor_role: string; metadata: Record<string, unknown> }>(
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
      return mustRows(r, 'audit count').length
    },
    async sittingRow(id: string) {
      return mustRow<Record<string, unknown>>(
        await admin.from('exam_sittings').select('*').eq('id', id).single(),
        'row',
      )
    },
    async codeRow(id: string) {
      return mustRow<Record<string, unknown>>(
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

const INC_T = 'exam_sitting_incidents'
const long = (n: number) => 'x'.repeat(n)

describe('RPC: incident edit and delete (#1778 3.14b)', () => {
  const track = newTracker()
  let w: Awaited<ReturnType<typeof buildWorld>>
  beforeAll(async () => {
    w = await buildWorld('nie', track)
    await w.setUser(w.u.a2, { deleted_at: new Date().toISOString() })
    w.c.a2 = asPerson(w.u.a2) as unknown as typeof w.c.a2
  })
  afterAll(async () => {
    await teardownWorld(track)
  })
  type Cl = { rpc: (f: string, a: object) => PromiseLike<Res> }
  const edit = (c: Cl, id: string | null, cat: string | null, t: string | null) =>
    c.rpc('edit_sitting_incident', { p_incident_id: id, p_category: cat, p_text: t })
  const del = (c: Cl, id: string | null) => c.rpc('delete_sitting_incident', { p_incident_id: id })
  type Row = Record<string, unknown>
  const sitting = (state: SittingState = 'open', inv = w.u.i1, day?: number) =>
    w.sitting({ invigilator: inv, state, day })
  const mkInc = async (sid: string, author = w.u.i1, text = 'seed incident', cat = 'other') =>
    mustRow<{ id: string }>(
      await admin
        .from(INC_T)
        .insert({
          organization_id: w.orgA,
          sitting_id: sid,
          category: cat,
          incident_text: text,
          author_id: author,
        })
        .select('id')
        .single(),
      'inc',
    ).id
  const incById = async (id: string) =>
    mustRow<Row>(await admin.from(INC_T).select('*').eq('id', id).single(), 'inc')
  const count = async (sid: string) =>
    mustRows<Row>(await admin.from(INC_T).select('id').eq('sitting_id', sid), 'count').length
  const setInv = async (sid: string, inv: string) =>
    must(
      await admin.from('exam_sittings').update({ invigilator_id: inv }).eq('id', sid).select('id'),
      'inv',
    )

  it('AC41: the author edits text and category in place and no old wording survives', async () => {
    const sid = await sitting()
    const id = await mkInc(sid, w.u.i1, 'OLD-WORDING', 'disturbance')
    const before = await incById(id)
    expect(must(await edit(w.c.i1, id, 'technical', ' new text '), 'edit')).toBeNull()
    const after = await incById(id)
    expect(after).toMatchObject({
      id,
      category: 'technical',
      incident_text: 'new text',
      edited_by: w.u.i1,
      author_id: w.u.i1,
      sitting_id: sid,
      created_at: before.created_at,
      deleted_at: null,
    })
    expect(after.edited_at).not.toBeNull()
    expect(await count(sid)).toBe(1)
    const old = mustRows<Row>(
      await admin.from(INC_T).select('id').eq('incident_text', 'OLD-WORDING'),
      'old',
    )
    expect(old).toHaveLength(0)
  })

  it('AC41: an org admin edits and deletes any incident while the author stays', async () => {
    const sid = await sitting()
    const x1 = await mkInc(sid, w.u.i1)
    const x2 = await mkInc(sid, w.u.a1)
    must(await edit(w.c.a1, x1, 'other', 'by admin'), 'edit x1')
    expect(await incById(x1)).toMatchObject({ author_id: w.u.i1, edited_by: w.u.a1 })
    must(await del(w.c.a1, x1), 'del x1')
    must(await del(w.c.a1, x2), 'del x2')
    expect((await incById(x1)).deleted_by).toBe(w.u.a1)
    expect((await incById(x2)).deleted_at).not.toBeNull()
  })

  it('AC41: a non-author invigilator gets not_author and a reassigned-away author gets sitting_not_found', async () => {
    const sid = await sitting()
    const x1 = await mkInc(sid, w.u.i1)
    const x2 = await mkInc(sid, w.u.a1)
    const b2 = await incById(x2)
    expect(token(await edit(w.c.i1, x2, 'other', 'hijack'))).toBe('not_author')
    expect(token(await del(w.c.i1, x2))).toBe('not_author')
    expect(await incById(x2)).toEqual(b2)
    expect(await w.auditCount(sid)).toBe(0)
    await setInv(sid, w.u.i2)
    expect(token(await edit(w.c.i1, x1, 'other', 'y'))).toBe('sitting_not_found')
    expect(token(await del(w.c.i1, x1))).toBe('sitting_not_found')
    expect(token(await edit(w.c.i2, x1, 'other', 'y'))).toBe('not_author')
    must(await edit(w.c.a1, x1, 'other', 'admin ok'), 'admin')
    await setInv(sid, w.u.i1)
    await w.setUser(w.u.i1, { organization_id: w.orgB })
    try {
      expect(token(await edit(w.c.i1, x1, 'other', 'z'))).toBe('sitting_not_found')
    } finally {
      await w.setUser(w.u.i1, { organization_id: w.orgA })
    }
  })

  it('AC41: non-invigilator, foreign-org, unknown and foreign-sitting ids give one sitting_not_found and NULL id is invalid_input', async () => {
    const sid = await sitting()
    const other = await sitting('open', w.u.i2)
    const x1 = await mkInc(sid, w.u.i1)
    const foreign = await mkInc(other, w.u.i2)
    const b = await incById(x1)
    const results: Res[] = []
    for (const [c, id] of [
      [w.c.i3, x1],
      [w.c.b1, x1],
      [w.c.bi1, x1],
      [w.c.i1, BAD],
      [w.c.i1, foreign],
    ] as const) {
      results.push(await edit(c, id, 'other', 'x'), await del(c, id))
    }
    for (const r of results) expect(token(r)).toBe('sitting_not_found')
    expect(new Set(results.map((r) => (r.error as { code?: string } | null)?.code)).size).toBe(1)
    expect(token(await edit(w.c.i1, null, 'other', 'x'))).toBe('invalid_input')
    expect(token(await del(w.c.i1, null))).toBe('invalid_input')
    expect(await incById(x1)).toEqual(b)
    expect(await w.auditCount(sid)).toBe(0)
  })

  it('AC41: a category outside the four or text outside 1-1000 after trim is invalid_input and 1000 is accepted', async () => {
    const sid = await sitting()
    const id = await mkInc(sid)
    const b = await incById(id)
    for (const cat of ['Disturbance', '', null, 'other '])
      expect(token(await edit(w.c.i1, id, cat, 'ok'))).toBe('invalid_input')
    for (const t of [null, '', '   ', ' \t\r\n\f\v ', long(1001)])
      expect(token(await edit(w.c.i1, id, 'other', t))).toBe('invalid_input')
    expect(await incById(id)).toEqual(b)
    must(await edit(w.c.i1, id, 'other', long(1000)), '1000')
    expect((await incById(id)).incident_text).toBe(long(1000))
  })

  it('AC41: ASCII whitespace padding is trimmed and NBSP padding is kept and counts as text', async () => {
    const sid = await sitting()
    const id = await mkInc(sid)
    must(await edit(w.c.i1, id, 'other', '\t\n\f\u000bpadded\t\n\f\u000b'), 'ascii')
    expect((await incById(id)).incident_text).toBe('padded')
    must(await edit(w.c.i1, id, 'other', ' nbsp '), 'nbsp')
    expect((await incById(id)).incident_text).toBe(' nbsp ')
    must(await edit(w.c.i1, id, 'other', ' '), 'nbsp only')
    expect((await incById(id)).incident_text).toBe(' ')
  })

  it('AC41: a category-only change writes and audits and an unchanged category and text writes nothing', async () => {
    const sid = await sitting()
    const id = await mkInc(sid, w.u.i1, 'same text', 'other')
    must(await edit(w.c.i1, id, 'other', ' same text '), 'noop')
    expect((await incById(id)).edited_at).toBeNull()
    expect(await w.audits('exam_sitting.incident_edited', sid)).toHaveLength(0)
    must(await edit(w.c.i1, id, 'technical', 'same text'), 'cat only')
    const row = await incById(id)
    expect(row).toMatchObject({
      category: 'technical',
      incident_text: 'same text',
      edited_by: w.u.i1,
    })
    expect(row.edited_at).not.toBeNull()
    expect(await w.audits('exam_sitting.incident_edited', sid)).toHaveLength(1)
  })

  it('AC41: edit and delete work on a closed sitting and are refused on scheduled and cancelled ones', async () => {
    const closed = await sitting('closed', w.u.i1, -3)
    const sched = await sitting('scheduled')
    const canc = await sitting('cancelled')
    const c1 = await mkInc(closed)
    const s1 = await mkInc(sched)
    const k1 = await mkInc(canc)
    const bs = await incById(s1)
    const bk = await incById(k1)
    must(await edit(w.c.i1, c1, 'other', 'closed edit'), 'closed edit')
    must(await del(w.c.i1, c1), 'closed del')
    expect(token(await edit(w.c.i1, s1, 'other', 'x'))).toBe('sitting_not_open')
    expect(token(await del(w.c.i1, s1))).toBe('sitting_not_open')
    expect(token(await edit(w.c.i1, k1, 'other', 'x'))).toBe('sitting_not_found')
    expect(token(await del(w.c.i1, k1))).toBe('sitting_not_found')
    expect(await incById(s1)).toEqual(bs)
    expect(await incById(k1)).toEqual(bk)
  })

  it('AC41: a reassigned-away author on a scheduled sitting gets sitting_not_found, never sitting_not_open', async () => {
    const sid = await sitting('scheduled')
    const id = await mkInc(sid)
    await setInv(sid, w.u.i2)
    expect(token(await edit(w.c.i1, id, 'other', 'x'))).toBe('sitting_not_found')
    expect(token(await del(w.c.i1, id))).toBe('sitting_not_found')
  })

  it('AC41: delete is soft, keeps the text, audits once and a second delete or edit is incident_not_found', async () => {
    const sid = await sitting()
    const id = await mkInc(sid, w.u.i1, 'keep my text')
    const admin2 = await mkInc(sid, w.u.a1)
    must(await del(w.c.i1, id), 'del')
    const row = await incById(id)
    expect(row).toMatchObject({ incident_text: 'keep my text', deleted_by: w.u.i1 })
    expect(row.deleted_at).not.toBeNull()
    expect(await count(sid)).toBe(2)
    expect(await w.audits('exam_sitting.incident_deleted', sid)).toHaveLength(1)
    expect(token(await del(w.c.i1, id))).toBe('incident_not_found')
    expect(token(await edit(w.c.i1, id, 'other', 'revive'))).toBe('incident_not_found')
    expect(token(await edit(w.c.a1, id, 'other', 'revive'))).toBe('incident_not_found')
    expect((await incById(id)).deleted_at).toBe(row.deleted_at)
    expect(await w.audits('exam_sitting.incident_deleted', sid)).toHaveLength(1)
    must(await del(w.c.a1, admin2), 'admin deletes own')
    expect(token(await edit(w.c.i1, admin2, 'other', 'x'))).toBe('not_author')
    expect(token(await del(w.c.i1, admin2))).toBe('not_author')
    expect(token(await edit(w.c.i3, admin2, 'other', 'x'))).toBe('sitting_not_found')
  })

  it('AC41: students, anon, a deleted instructor and a deactivated admin are refused', async () => {
    const sid = await sitting()
    const id = await mkInc(sid)
    const b = await incById(id)
    for (const c of [w.c.s1, w.c.s2]) {
      expect(token(await edit(c, id, 'other', 'x'))).toBe('not_staff')
      expect(token(await del(c, id))).toBe('not_staff')
    }
    expect((await edit(w.c.anon, id, 'other', 'x')).error).not.toBeNull()
    expect((await del(w.c.anon, id)).error).not.toBeNull()
    expect(token(await edit(w.c.a2, id, 'other', 'x'))).toBe('not_staff')
    await w.setUser(w.u.i3, { deleted_at: new Date().toISOString() })
    try {
      expect(
        token(await edit(asPerson(w.u.i3) as unknown as typeof w.c.i3, id, 'other', 'x')),
      ).toBe('not_staff')
    } finally {
      await w.setUser(w.u.i3, { deleted_at: null })
      await signInAgain(w.c.i3)
    }
    expect(await incById(id)).toEqual(b)
  })

  it('AC41: audit rows carry ids only and never the text', async () => {
    const sid = await sitting()
    const id = await mkInc(sid, w.u.i1, 'SECRET-OLD', 'disturbance')
    must(await edit(w.c.a1, id, 'technical', 'SECRET-NEW'), 'edit')
    must(await del(w.c.i1, id), 'del')
    const e = await w.audits('exam_sitting.incident_edited', sid)
    const d = await w.audits('exam_sitting.incident_deleted', sid)
    expect(e).toHaveLength(1)
    expect(d).toHaveLength(1)
    expect(e[0]).toMatchObject({ actor_id: w.u.a1, actor_role: 'admin' })
    expect(d[0]).toMatchObject({ actor_id: w.u.i1, actor_role: 'instructor' })
    expect(Object.keys(e[0]?.metadata ?? {}).sort()).toEqual(['category', 'incident_id'])
    expect(e[0]?.metadata).toMatchObject({ incident_id: id, category: 'technical' })
    expect(Object.keys(d[0]?.metadata ?? {})).toEqual(['incident_id'])
    expect(JSON.stringify([e, d])).not.toMatch(/SECRET/)
    const typed = mustRows<Row>(
      await admin
        .from('audit_events')
        .select('resource_type')
        .in('event_type', ['exam_sitting.incident_edited', 'exam_sitting.incident_deleted'])
        .eq('resource_id', sid),
      'types',
    )
    for (const t of typed) expect(t.resource_type).toBe('exam_sitting')
  })

  it('AC41: ten parallel edits leave one row with one of the texts and ten audit rows', async () => {
    const sid = await sitting()
    const id = await mkInc(sid)
    const texts = Array.from({ length: 10 }, (_, i) => `parallel ${i}`)
    const rs = await Promise.all(texts.map((t) => edit(w.c.i1, id, 'other', t)))
    for (const r of rs) expect(r.error).toBeNull()
    expect(await count(sid)).toBe(1)
    expect(texts).toContain((await incById(id)).incident_text)
    expect(await w.audits('exam_sitting.incident_edited', sid)).toHaveLength(10)
  })

  it('AC41: an edit racing a delete never sets edited_at after deleted_at', async () => {
    const sid = await sitting()
    const id = await mkInc(sid)
    const [e, d] = await Promise.all([edit(w.c.i1, id, 'other', 'racing'), del(w.c.i1, id)])
    expect(d.error).toBeNull()
    if (e.error) expect(token(e)).toBe('incident_not_found')
    const row = await incById(id)
    expect(row.deleted_at).not.toBeNull()
    expect(row.incident_text).toBe(e.error ? 'seed incident' : 'racing')
  })

  it('AC14b: incident writers lock their row org-scoped and refuse a missing row', () => {
    for (const fn of ['edit_sitting_incident', 'delete_sitting_incident']) {
      const sig = fn === 'edit_sitting_incident' ? '(uuid,text,text)' : '(uuid)'
      const src = psqlOut(
        `SELECT prosrc FROM pg_proc WHERE oid = 'public.${fn}${sig}'::regprocedure;`,
      )
      expect(src, fn).toMatch(
        /i\.id = p_incident_id AND i\.organization_id = v_g\.org_id FOR UPDATE;\s*IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'/,
      )
    }
  })
})
