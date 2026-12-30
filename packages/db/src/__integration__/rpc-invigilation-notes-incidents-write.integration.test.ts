// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { spawnSync } from 'node:child_process'
import type { SupabaseClient } from '@supabase/supabase-js'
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
      const errors: string[] = []
      try {
        await cleanupTestData({ admin, orgId: orgA, userIds: aIds })
      } catch (e) {
        errors.push(String(e))
      }
      try {
        await cleanupTestData({ admin, orgId: orgB, userIds: bIds })
      } catch (e) {
        errors.push(String(e))
      }
      if (!errors.length) {
        try {
          await cleanupReferenceData({ admin, refs: [refs] })
        } catch (e) {
          errors.push(String(e))
        }
      }
      if (errors.length) throw new Error(errors.join('; '))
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

const NOTE_T = 'exam_attempt_notes'
const INC_T = 'exam_sitting_incidents'
const CATS = ['disturbance', 'technical', 'suspected_misconduct', 'other']
const long = (n: number) => 'x'.repeat(n)

describe('RPC: notes and incidents writers (#1778 3.14a)', () => {
  let w: Awaited<ReturnType<typeof buildWorld>>
  beforeAll(async () => {
    w = await buildWorld('nti')
    await w.setUser(w.u.a2, { deleted_at: new Date().toISOString() })
    w.c.a2 = asPerson(w.u.a2) as unknown as typeof w.c.a2
  })
  afterAll(async () => {
    await w?.teardown()
  })
  type Cl = { rpc: (f: string, a: object) => PromiseLike<Res> }
  const addNote = (c: Cl, s: string | null, t: string | null) =>
    c.rpc('add_attempt_note', { p_session_id: s, p_text: t })
  const addInc = (c: Cl, s: string | null, cat: string | null, t: string | null) =>
    c.rpc('add_sitting_incident', { p_sitting_id: s, p_category: cat, p_text: t })
  const editNote = (c: Cl, id: string | null, t: string | null) =>
    c.rpc('edit_attempt_note', { p_note_id: id, p_text: t })
  const delNote = (c: Cl, id: string | null) => c.rpc('delete_attempt_note', { p_note_id: id })

  type Scene = { sid: string; eid: string; sess: string }
  const scene = async (
    o: {
      state?: SittingState
      day?: number
      invigilator?: string
      passed?: boolean | null
      ended?: boolean
      voided?: boolean
    } = {},
  ): Promise<Scene> => {
    const sid = await w.sitting({
      invigilator: o.invigilator ?? w.u.i1,
      state: o.state ?? 'open',
      day: o.day,
    })
    const eid = await w.enter(sid, w.u.s1)
    const sess = await w.session(w.u.s1, { ended: o.ended, passed: o.passed })
    const code = await w.code(eid, { consumedBy: sess })
    if (o.voided)
      must(
        await admin
          .from('internal_exam_codes')
          .update({ voided_at: new Date().toISOString(), voided_by: w.u.a1 })
          .eq('id', code)
          .select('id'),
        'void',
      )
    return { sid, eid, sess }
  }
  const notesOf = async (sess: string, live = false) => {
    let q = admin.from(NOTE_T).select('*').eq('session_id', sess).order('created_at')
    if (live) q = q.is('deleted_at', null)
    return mustRows(await q, 'notes')
  }
  const incsOf = async (sid: string) =>
    mustRows(
      await admin.from(INC_T).select('*').eq('sitting_id', sid).order('created_at'),
      'incidents',
    )
  const noteById = async (id: string) =>
    mustRow<Record<string, unknown>>(
      await admin.from(NOTE_T).select('*').eq('id', id).single(),
      'note',
    )
  const incById = async (id: string) =>
    mustRow<Record<string, unknown>>(
      await admin.from(INC_T).select('*').eq('id', id).single(),
      'inc',
    )
  const seedNote = async (sc: Scene, cl: Cl = w.c.i1, text = 'seed note') => {
    must(await addNote(cl, sc.sess, text), 'seed note')
    const rows = await notesOf(sc.sess)
    return rows[rows.length - 1]?.id as string
  }
  const seedInc = async (sc: Scene, cl: Cl = w.c.i1, text = 'seed incident') => {
    must(await addInc(cl, sc.sid, 'other', text), 'seed inc')
    const rows = await incsOf(sc.sid)
    return rows[rows.length - 1]?.id as string
  }
  const rpcAudits = async (type: string, rid: string) => w.audits(type, rid)
  const setInv = async (sid: string, inv: string) =>
    must(
      await admin.from('exam_sittings').update({ invigilator_id: inv }).eq('id', sid).select('id'),
      'inv',
    )
  const psqlOne = (sql: string) => psql(sql)

  it('AC1: an invigilator adds a trimmed note to an attempt of their open sitting', async () => {
    const sc = await scene()
    expect(must(await addNote(w.c.i1, sc.sess, '  hello  '), 'add')).toBeNull()
    const rows = await notesOf(sc.sess)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      author_id: w.u.i1,
      student_id: w.u.s1,
      organization_id: w.orgA,
      note: 'hello',
      edited_at: null,
      edited_by: null,
      deleted_at: null,
      deleted_by: null,
    })
  })

  it('AC2: an org admin adds a note on any org session as author', async () => {
    const sc = await scene()
    must(await addNote(w.c.a1, sc.sess, 'admin note'), 'add')
    expect((await notesOf(sc.sess))[0]).toMatchObject({ author_id: w.u.a1 })
  })

  it('AC3: a non-invigilator and every unknown, discarded, non-exam or foreign session get one sitting_not_found', async () => {
    const sc = await scene()
    const gone = await scene()
    await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', gone.sess)
    const practice = mustRow<{ id: string }>(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: w.orgA,
          student_id: w.u.s2,
          mode: 'quick_quiz',
          subject_id: w.sub,
          config: {},
          total_questions: 0,
          ended_at: new Date().toISOString(),
        })
        .select('id')
        .single(),
      'practice',
    ).id
    const results = [
      await addNote(w.c.i2, sc.sess, 'x'),
      await addNote(w.c.i1, BAD, 'x'),
      await addNote(w.c.i1, gone.sess, 'x'),
      await addNote(w.c.i1, practice, 'x'),
      await addNote(w.c.b1, sc.sess, 'x'),
    ]
    for (const r of results) expect(token(r)).toBe('sitting_not_found')
    expect(new Set(results.map((r) => (r.error as { code?: string } | null)?.code)).size).toBe(1)
    expect(await notesOf(sc.sess)).toHaveLength(0)
    expect(await w.auditCount(sc.sess)).toBe(0)
  })

  it('AC4: a foreign-org admin gets sitting_not_found and no row exists', async () => {
    const sc = await scene()
    expect(token(await addNote(w.c.b1, sc.sess, 'x'))).toBe('sitting_not_found')
    expect(token(await addNote(w.c.bi1, sc.sess, 'x'))).toBe('sitting_not_found')
    expect(await notesOf(sc.sess)).toHaveLength(0)
  })

  it('AC5: notes are accepted on a closed sitting at any date, refused on stored scheduled, not found when cancelled', async () => {
    const closed = await scene({ state: 'closed', day: -3 })
    must(await addNote(w.c.i1, closed.sess, 'late'), 'closed')
    expect(await notesOf(closed.sess)).toHaveLength(1)
    for (const day of [0, -2]) {
      const s = await scene({ state: 'scheduled', day })
      expect(token(await addNote(w.c.i1, s.sess, 'x'))).toBe('sitting_not_open')
      expect(await notesOf(s.sess)).toHaveLength(0)
    }
    const c = await scene({ state: 'cancelled' })
    expect(token(await addNote(w.c.i1, c.sess, 'x'))).toBe('sitting_not_found')
    expect(await notesOf(c.sess)).toHaveLength(0)
  })

  it('AC6: notes are accepted on ended, finished and voided attempts of an open sitting', async () => {
    for (const o of [{ ended: true }, { passed: false }, { voided: true }]) {
      const sc = await scene(o)
      must(await addNote(w.c.i1, sc.sess, 'post hoc'), JSON.stringify(o))
      expect(await notesOf(sc.sess)).toHaveLength(1)
    }
  })

  it('AC7: note text outside 1 to 1000 characters after trim is invalid_input and 1000 is accepted', async () => {
    const sc = await scene()
    for (const t of [null, '', '   ', long(1001), ` ${long(1001)} `])
      expect(token(await addNote(w.c.i1, sc.sess, t)), String(t).slice(0, 5)).toBe('invalid_input')
    expect(token(await addNote(w.c.i1, null, 'x'))).toBe('invalid_input')
    expect(await notesOf(sc.sess)).toHaveLength(0)
    must(await addNote(w.c.i1, sc.sess, long(1000)), '1000')
    must(await addNote(w.c.i1, sc.sess, '  x  '), 'pad')
    const rows = await notesOf(sc.sess)
    expect(rows.map((r) => (r.note as string).length)).toEqual([1000, 1])
  })

  it('AC8: students, anon, a deleted instructor and a deactivated admin cannot add a note', async () => {
    const sc = await scene()
    expect(token(await addNote(w.c.s1, sc.sess, 'x'))).toBe('not_staff')
    expect(token(await addNote(w.c.s2, sc.sess, 'x'))).toBe('not_staff')
    expect(token(await addNote(w.c.anon, sc.sess, 'x'))).toMatch(/permission denied/)
    expect(token(await addNote(w.c.a2, sc.sess, 'x'))).toBe('not_staff')
    await w.setUser(w.u.i3, { deleted_at: new Date().toISOString() })
    try {
      const gone = asPerson(w.u.i3) as unknown as typeof w.c.i3
      expect(token(await addNote(gone, sc.sess, 'x'))).toBe('not_staff')
    } finally {
      await w.setUser(w.u.i3, { deleted_at: null })
      await signInAgain(w.c.i3)
    }
    expect(await notesOf(sc.sess)).toHaveLength(0)
  })

  it('AC9: the note audit row names the caller, carries three metadata keys and no text', async () => {
    const sc = await scene()
    must(await addNote(w.c.i1, sc.sess, 'SECRET-NOTE-TEXT'), 'add')
    const a = await rpcAudits('exam_attempt.note_added', sc.sess)
    expect(a).toHaveLength(1)
    expect(a[0]).toMatchObject({ actor_id: w.u.i1, actor_role: 'instructor' })
    expect(Object.keys(a[0]?.metadata ?? {}).sort()).toEqual([
      'note_id',
      'sitting_id',
      'student_id',
    ])
    expect(a[0]?.metadata).toMatchObject({ sitting_id: sc.sid, student_id: w.u.s1 })
    expect(JSON.stringify(a[0]?.metadata)).not.toContain('SECRET')
    const rt = await admin
      .from('audit_events')
      .select('resource_type')
      .eq('resource_id', sc.sess)
      .eq('event_type', 'exam_attempt.note_added')
      .single()
    expect(rt.data?.resource_type).toBe('quiz_session')
  })

  it('AC10: an invigilator adds an incident of every category with one audit row each', async () => {
    const sc = await scene()
    for (const cat of CATS) must(await addInc(w.c.i1, sc.sid, cat, `  ${cat} text `), cat)
    const rows = await incsOf(sc.sid)
    expect(rows.map((r) => r.category)).toEqual(CATS)
    expect(rows[0]).toMatchObject({
      author_id: w.u.i1,
      incident_text: 'disturbance text',
      organization_id: w.orgA,
    })
    const a = await rpcAudits('exam_sitting.incident_added', sc.sid)
    expect(a).toHaveLength(4)
    expect(Object.keys(a[0]?.metadata ?? {}).sort()).toEqual(['category', 'incident_id'])
  })

  it('AC11: a bad category, bad text or NULL sitting id is invalid_input and writes nothing', async () => {
    const sc = await scene()
    for (const cat of ['Disturbance', '', null, 'other '])
      expect(token(await addInc(w.c.i1, sc.sid, cat, 'x')), String(cat)).toBe('invalid_input')
    for (const t of [null, '', '  ', long(1001)])
      expect(token(await addInc(w.c.i1, sc.sid, 'other', t))).toBe('invalid_input')
    expect(token(await addInc(w.c.i1, null, 'other', 'x'))).toBe('invalid_input')
    expect(await incsOf(sc.sid)).toHaveLength(0)
    must(await addInc(w.c.i1, sc.sid, 'other', long(1000)), '1000')
  })

  it('AC12: incidents refuse non-invigilators and foreign orgs with one token and follow the status rule', async () => {
    const sc = await scene()
    for (const cl of [w.c.i2, w.c.b1, w.c.bi1])
      expect(token(await addInc(cl, sc.sid, 'other', 'x'))).toBe('sitting_not_found')
    expect(token(await addInc(w.c.i1, BAD, 'other', 'x'))).toBe('sitting_not_found')
    expect(token(await addInc(w.c.s1, sc.sid, 'other', 'x'))).toBe('not_staff')
    expect(token(await addInc(w.c.anon, sc.sid, 'other', 'x'))).toMatch(/permission denied/)
    expect(await incsOf(sc.sid)).toHaveLength(0)
    const closed = await scene({ state: 'closed' })
    must(await addInc(w.c.i1, closed.sid, 'other', 'x'), 'closed')
    const sched = await scene({ state: 'scheduled' })
    expect(token(await addInc(w.c.i1, sched.sid, 'other', 'x'))).toBe('sitting_not_open')
    const canc = await scene({ state: 'cancelled' })
    expect(token(await addInc(w.c.i1, canc.sid, 'other', 'x'))).toBe('sitting_not_found')
  })

  it('AC13: a reassigned-away or moved invigilator gets sitting_not_found from all four writers', async () => {
    const sc = await scene()
    const nid = await seedNote(sc)
    const sched = await scene({ state: 'scheduled' })
    await setInv(sc.sid, w.u.i2)
    await setInv(sched.sid, w.u.i2)
    const before = await notesOf(sc.sess)
    expect(token(await addNote(w.c.i1, sc.sess, 'x'))).toBe('sitting_not_found')
    expect(token(await addInc(w.c.i1, sc.sid, 'other', 'x'))).toBe('sitting_not_found')
    expect(token(await editNote(w.c.i1, nid, 'y'))).toBe('sitting_not_found')
    expect(token(await delNote(w.c.i1, nid))).toBe('sitting_not_found')
    expect(token(await addNote(w.c.i1, sched.sess, 'x'))).toBe('sitting_not_found')
    expect(token(await addInc(w.c.i1, sched.sid, 'other', 'x'))).toBe('sitting_not_found')
    expect(token(await editNote(w.c.i1, nid, 'y'))).toBe('sitting_not_found')
    expect(await notesOf(sc.sess)).toEqual(before)
    must(await addNote(w.c.i2, sc.sess, 'new inv'), 'i2 add')
    await setInv(sc.sid, w.u.i1)
    await w.setUser(w.u.i1, { organization_id: w.orgB })
    try {
      expect(token(await addNote(w.c.i1, sc.sess, 'x'))).toBe('sitting_not_found')
      expect(token(await addInc(w.c.i1, sc.sid, 'other', 'x'))).toBe('sitting_not_found')
    } finally {
      await w.setUser(w.u.i1, { organization_id: w.orgA })
    }
  })

  it('AC14: authenticated and anon have no table access, no policy exists and the writers guard first', async () => {
    const sc = await scene()
    const nid = await seedNote(sc)
    const iid = await seedInc(sc)
    const before = await noteById(nid)
    for (const cl of [w.c.s1, w.c.i1, w.c.a1, w.c.anon] as unknown as SupabaseClient[]) {
      for (const t of [NOTE_T, INC_T]) {
        const results = [
          await cl.from(t).select('*'),
          await cl.from(t).insert({ organization_id: w.orgA }),
          await cl
            .from(t)
            .update({ deleted_at: new Date().toISOString() })
            .eq('organization_id', w.orgA),
          await cl.from(t).delete().eq('organization_id', w.orgA),
        ]
        for (const r of results) expect(r.error?.code, t).toBe('42501')
      }
    }
    expect(await noteById(nid)).toEqual(before)
    expect((await incById(iid)).deleted_at).toBeNull()
    for (const t of [NOTE_T, INC_T]) {
      for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'])
        expect(
          psqlOne(`SELECT has_table_privilege('authenticated','public.${t}','${p}');`),
          `${t} ${p}`,
        ).toBe('f')
      expect(psqlOne(`SELECT count(*) FROM pg_policies WHERE tablename='${t}';`)).toBe('0')
      expect(
        psqlOne(
          `SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='public.${t}'::regclass;`,
        ),
      ).toBe('t')
    }
    for (const fn of [
      'add_attempt_note',
      'add_sitting_incident',
      'edit_attempt_note',
      'delete_attempt_note',
    ]) {
      const src = psqlOne(
        `SELECT prosrc FROM pg_proc WHERE proname='${fn}' AND pronamespace='public'::regnamespace;`,
      )
      const g = src.indexOf('sitting_staff_guard')
      const inv = Math.min(
        ...['invigilated_attempt', 'sitting_invigilator_check']
          .map((k) => src.indexOf(k))
          .filter((i) => i >= 0),
      )
      const write = src.search(/\b(INSERT|UPDATE)\b/)
      expect(g, fn).toBeGreaterThanOrEqual(0)
      expect(inv, fn).toBeGreaterThan(g)
      expect(write, fn).toBeGreaterThan(inv)
    }
  })

  it('AC14b: note writers lock their row org-scoped and refuse a missing row', () => {
    for (const fn of ['edit_attempt_note', 'delete_attempt_note']) {
      const src = psqlOne(
        `SELECT prosrc FROM pg_proc WHERE proname='${fn}' AND pronamespace='public'::regnamespace;`,
      )
      expect(src, fn).toMatch(
        /n\.id = p_note_id AND n\.organization_id = v_g\.org_id FOR UPDATE;\s*IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'/,
      )
    }
  })

  it('AC15: table CHECKs, composite FK and pair CHECKs reject bad rows', async () => {
    const sc = await scene()
    const other = await w.sitting({ org: w.orgB, state: 'open' })
    const nbase = {
      organization_id: w.orgA,
      session_id: sc.sess,
      student_id: w.u.s1,
      author_id: w.u.i1,
    }
    const ibase = {
      organization_id: w.orgA,
      sitting_id: sc.sid,
      category: 'other',
      author_id: w.u.i1,
    }
    for (const t of ['', long(1001), ' x ']) {
      expect((await admin.from(NOTE_T).insert({ ...nbase, note: t })).error?.code).toBe('23514')
      expect((await admin.from(INC_T).insert({ ...ibase, incident_text: t })).error?.code).toBe(
        '23514',
      )
    }
    expect((await admin.from(NOTE_T).insert({ ...nbase, note: null })).error?.code).toBe('23502')
    expect(
      (await admin.from(INC_T).insert({ ...ibase, category: 'bad', incident_text: 'x' })).error
        ?.code,
    ).toBe('23514')
    expect(
      (await admin.from(INC_T).insert({ ...ibase, sitting_id: other, incident_text: 'x' })).error
        ?.code,
    ).toBe('23503')
    const now = new Date().toISOString()
    for (const patch of [
      { edited_at: now },
      { edited_by: w.u.i1 },
      { deleted_at: now },
      { deleted_by: w.u.i1 },
    ]) {
      expect((await admin.from(NOTE_T).insert({ ...nbase, note: 'x', ...patch })).error?.code).toBe(
        '23514',
      )
      expect(
        (await admin.from(INC_T).insert({ ...ibase, incident_text: 'x', ...patch })).error?.code,
      ).toBe('23514')
    }
    const fks = psqlOne(
      `SELECT count(*) FROM pg_constraint WHERE contype='f' AND conrelid IN ('public.${NOTE_T}'::regclass,'public.${INC_T}'::regclass);`,
    )
    expect(Number(fks)).toBeGreaterThanOrEqual(10)
  })

  it('AC16: ten parallel adds create ten notes and rows, and adds racing close or cancel never deadlock', async () => {
    const sc = await scene()
    const rs = await Promise.all(
      Array.from({ length: 10 }, (_, i) => addNote(w.c.i1, sc.sess, `p${i}`)),
    )
    for (const r of rs) expect(r.error).toBeNull()
    expect(await notesOf(sc.sess)).toHaveLength(10)
    expect(await rpcAudits('exam_attempt.note_added', sc.sess)).toHaveLength(10)
    const c = await scene()
    const [ra, rc] = await Promise.all([
      addInc(w.c.i1, c.sid, 'other', 'race'),
      w.c.a1.rpc('close_exam_sitting', { p_sitting_id: c.sid }),
    ])
    expect(ra.error).toBeNull()
    expect(rc.error).toBeNull()
    const k = { sid: await w.sitting({ invigilator: w.u.i1, state: 'open' }) }
    const [rk, rx] = await Promise.all([
      addInc(w.c.i1, k.sid, 'other', 'race'),
      w.c.a1.rpc('cancel_exam_sitting', { p_sitting_id: k.sid }),
    ])
    expect([null, 'sitting_not_found']).toContain(rk.error?.message ?? null)
    expect(rx.error).toBeNull()
    expect((await incsOf(k.sid)).length).toBe(rk.error ? 0 : 1)
  })

  it('AC18: a removed entry makes add, edit and delete sitting_not_found with no change', async () => {
    const sc = await scene()
    const nid = await seedNote(sc)
    must(
      await admin
        .from('exam_sitting_entries')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', sc.eid)
        .select('id'),
      'remove',
    )
    const before = await noteById(nid)
    expect(token(await addNote(w.c.i1, sc.sess, 'x'))).toBe('sitting_not_found')
    expect(token(await editNote(w.c.i1, nid, 'y'))).toBe('sitting_not_found')
    expect(token(await delNote(w.c.i1, nid))).toBe('sitting_not_found')
    expect(await noteById(nid)).toEqual(before)
    expect(await notesOf(sc.sess)).toHaveLength(1)
  })

  it('AC19: a discarded session makes add, edit and delete sitting_not_found and keeps rows', async () => {
    const sc = await scene()
    const nid = await seedNote(sc)
    await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', sc.sess)
    const before = await noteById(nid)
    expect(token(await addNote(w.c.i1, sc.sess, 'x'))).toBe('sitting_not_found')
    expect(token(await editNote(w.c.i1, nid, 'y'))).toBe('sitting_not_found')
    expect(token(await delNote(w.c.i1, nid))).toBe('sitting_not_found')
    expect(await noteById(nid)).toEqual(before)
  })

  it('AC20: an author edit rewrites the note in place and keeps no old wording', async () => {
    const sc = await scene()
    const nid = await seedNote(sc, w.c.i1, 'OLD-WORDING')
    const before = await noteById(nid)
    expect(must(await editNote(w.c.i1, nid, ' new text '), 'edit')).toBeNull()
    const after = await noteById(nid)
    expect(after).toMatchObject({
      id: nid,
      note: 'new text',
      edited_by: w.u.i1,
      author_id: before.author_id,
      created_at: before.created_at,
      session_id: before.session_id,
      student_id: before.student_id,
      organization_id: before.organization_id,
      deleted_at: null,
      deleted_by: null,
    })
    expect(after.edited_at).toEqual(expect.any(String))
    expect(await notesOf(sc.sess)).toHaveLength(1)
    const old = await admin.from(NOTE_T).select('id').eq('note', 'OLD-WORDING')
    expect(old.data).toHaveLength(0)
  })

  it('AC21: an admin edits and deletes notes authored by others and keeps the author', async () => {
    const sc = await scene()
    const n1 = await seedNote(sc, w.c.i1, 'by i1')
    const n2 = await seedNote(sc, w.c.a1, 'by admin')
    must(await editNote(w.c.a1, n1, 'admin edit'), 'edit n1')
    expect(await noteById(n1)).toMatchObject({
      author_id: w.u.i1,
      edited_by: w.u.a1,
      note: 'admin edit',
    })
    must(await editNote(w.c.a1, n2, 'admin self edit'), 'edit n2')
    must(await delNote(w.c.a1, n1), 'del n1')
    must(await delNote(w.c.a1, n2), 'del n2')
    expect(await notesOf(sc.sess, true)).toHaveLength(0)
    const foreign = await scene({ invigilator: w.u.i2 })
    const f = await seedNote(foreign, w.c.i2)
    must(await editNote(w.c.a1, f, 'admin on i2 sitting'), 'admin any')
  })

  it('AC22: a non-author invigilator gets not_author and a reassigned author gets sitting_not_found', async () => {
    const sc = await scene()
    const n1 = await seedNote(sc, w.c.i1)
    const n2 = await seedNote(sc, w.c.a1)
    const before = await noteById(n2)
    const audits = await w.auditCount(sc.sess)
    expect(token(await editNote(w.c.i1, n2, 'x'))).toBe('not_author')
    expect(token(await delNote(w.c.i1, n2))).toBe('not_author')
    expect(await noteById(n2)).toEqual(before)
    expect(await w.auditCount(sc.sess)).toBe(audits)
    await setInv(sc.sid, w.u.i2)
    expect(token(await editNote(w.c.i1, n1, 'x'))).toBe('sitting_not_found')
    expect(token(await editNote(w.c.i2, n1, 'x'))).toBe('not_author')
    expect(token(await delNote(w.c.i2, n1))).toBe('not_author')
    must(await editNote(w.c.a1, n1, 'admin ok'), 'admin')
  })

  it('AC23: every miss on edit and delete returns the identical sitting_not_found', async () => {
    const sc = await scene()
    const nid = await seedNote(sc)
    const foreignSc = await scene({ invigilator: w.u.i2 })
    const fid = await seedNote(foreignSc, w.c.i2)
    const before = await noteById(nid)
    const audits = await w.auditCount(sc.sess)
    const rs: Res[] = []
    for (const [cl, id] of [
      [w.c.i3, nid],
      [w.c.b1, nid],
      [w.c.bi1, nid],
      [w.c.i1, BAD],
      [w.c.i1, fid],
    ] as Array<[Cl, string]>) {
      rs.push(await editNote(cl, id, 'x'), await delNote(cl, id))
    }
    for (const r of rs) expect(token(r)).toBe('sitting_not_found')
    expect(new Set(rs.map((r) => (r.error as { code?: string } | null)?.code)).size).toBe(1)
    expect(token(await editNote(w.c.i1, null, 'x'))).toBe('invalid_input')
    expect(token(await delNote(w.c.i1, null))).toBe('invalid_input')
    expect(await noteById(nid)).toEqual(before)
    expect(await w.auditCount(sc.sess)).toBe(audits)
  })

  it('AC24: edit input bounds are enforced and an unchanged text writes nothing', async () => {
    const sc = await scene()
    const nid = await seedNote(sc, w.c.i1, 'same')
    for (const t of [null, '', '   ', long(1001)])
      expect(token(await editNote(w.c.i1, nid, t))).toBe('invalid_input')
    const audits = await w.auditCount(sc.sess)
    must(await editNote(w.c.i1, nid, '  same  '), 'noop')
    expect((await noteById(nid)).edited_at).toBeNull()
    expect(await w.auditCount(sc.sess)).toBe(audits)
    must(await editNote(w.c.i1, nid, long(1000)), '1000')
    must(await editNote(w.c.i1, nid, '  padded  '), 'pad')
    expect((await noteById(nid)).note).toBe('padded')
  })

  it('AC31: whitespace-only text of any ASCII whitespace is invalid_input and padded text is stored stripped', async () => {
    const sc = await scene()
    const nid = await seedNote(sc, w.c.i1, 'same')
    const blanks = ['\t', '\n', '\r', '\f', '\v', ' \t\n\r\f\v ']
    const auditsBefore = (await w.auditCount(sc.sess)) + (await w.auditCount(sc.sid))
    for (const t of blanks) {
      expect(token(await addNote(w.c.i1, sc.sess, t)), `note ${JSON.stringify(t)}`).toBe(
        'invalid_input',
      )
      expect(token(await addInc(w.c.i1, sc.sid, 'other', t)), `inc ${JSON.stringify(t)}`).toBe(
        'invalid_input',
      )
      expect(token(await editNote(w.c.i1, nid, t)), `edit ${JSON.stringify(t)}`).toBe(
        'invalid_input',
      )
    }
    expect((await notesOf(sc.sess)).map((r) => r.note)).toEqual(['same'])
    expect((await noteById(nid)).edited_at).toBeNull()
    expect(await incsOf(sc.sid)).toHaveLength(0)
    expect((await w.auditCount(sc.sess)) + (await w.auditCount(sc.sid))).toBe(auditsBefore)
    must(await addNote(w.c.i1, sc.sess, '\t\n hello \f\v\r'), 'pad note')
    must(await addInc(w.c.i1, sc.sid, 'other', '\v\f padded \t\n'), 'pad inc')
    must(await editNote(w.c.i1, nid, '\n\t edited \r\f\v'), 'pad edit')
    expect((await notesOf(sc.sess)).map((r) => r.note)).toEqual(['edited', 'hello'])
    expect((await incsOf(sc.sid)).map((r) => r.incident_text)).toEqual(['padded'])
  })

  it('AC25: edit and delete follow the sitting status rule', async () => {
    const closed = await scene({ state: 'open' })
    const cid = await seedNote(closed)
    must(await w.c.a1.rpc('close_exam_sitting', { p_sitting_id: closed.sid }), 'close')
    await admin
      .from('exam_sittings')
      .update({ scheduled_at: at(-4, 9) })
      .eq('id', closed.sid)
    must(await editNote(w.c.i1, cid, 'late edit'), 'edit closed')
    must(await delNote(w.c.i1, cid), 'delete closed')
    const sched = await scene({ state: 'scheduled' })
    const sid = await seedNoteRaw(sched)
    const before = await noteById(sid)
    expect(token(await editNote(w.c.i1, sid, 'x'))).toBe('sitting_not_open')
    expect(token(await delNote(w.c.i1, sid))).toBe('sitting_not_open')
    expect(await noteById(sid)).toEqual(before)
    const canc = await scene({ state: 'cancelled' })
    const xid = await seedNoteRaw(canc)
    expect(token(await editNote(w.c.i1, xid, 'x'))).toBe('sitting_not_found')
    expect(token(await delNote(w.c.i1, xid))).toBe('sitting_not_found')
  })

  it('AC26: delete is soft, keeps the text and a deleted note cannot be edited or deleted again', async () => {
    const sc = await scene()
    const nid = await seedNote(sc, w.c.i1, 'keep me')
    must(await delNote(w.c.i1, nid), 'delete')
    const row = await noteById(nid)
    expect(row).toMatchObject({ note: 'keep me', deleted_by: w.u.i1 })
    expect(row.deleted_at).toEqual(expect.any(String))
    expect(await notesOf(sc.sess)).toHaveLength(1)
    expect(await rpcAudits('exam_attempt.note_deleted', sc.sess)).toHaveLength(1)
    expect(token(await delNote(w.c.i1, nid))).toBe('note_not_found')
    expect(token(await editNote(w.c.i1, nid, 'x'))).toBe('note_not_found')
    expect(token(await editNote(w.c.a1, nid, 'x'))).toBe('note_not_found')
    expect(await rpcAudits('exam_attempt.note_deleted', sc.sess)).toHaveLength(1)
    expect(await noteById(nid)).toEqual(row)
    const adminNote = await seedNote(sc, w.c.a1)
    must(await delNote(w.c.a1, adminNote), 'admin delete')
    expect(token(await editNote(w.c.i1, adminNote, 'x'))).toBe('not_author')
    expect(token(await editNote(w.c.i3, adminNote, 'x'))).toBe('sitting_not_found')
  })

  it('AC27: edit and delete work on ended, finished and voided attempts of an open sitting', async () => {
    for (const o of [{ ended: true }, { passed: false }, { voided: true }]) {
      const sc = await scene(o)
      const nid = await seedNote(sc)
      must(await editNote(w.c.i1, nid, 'e'), 'edit')
      must(await delNote(w.c.i1, nid), 'del')
    }
  })

  it('AC28: students, anon, a deleted instructor and a deactivated admin cannot edit or delete', async () => {
    const sc = await scene()
    const nid = await seedNote(sc)
    const before = await noteById(nid)
    for (const cl of [w.c.s1, w.c.s2, w.c.a2]) {
      expect(token(await editNote(cl, nid, 'x'))).toBe('not_staff')
      expect(token(await delNote(cl, nid))).toBe('not_staff')
    }
    expect(token(await editNote(w.c.anon, nid, 'x'))).toMatch(/permission denied/)
    expect(token(await delNote(w.c.anon, nid))).toMatch(/permission denied/)
    await w.setUser(w.u.i1, { deleted_at: new Date().toISOString() })
    try {
      const gone = asPerson(w.u.i1) as unknown as typeof w.c.i1
      expect(token(await editNote(gone, nid, 'x'))).toBe('not_staff')
    } finally {
      await w.setUser(w.u.i1, { deleted_at: null })
      await signInAgain(w.c.i1)
    }
    expect(await noteById(nid)).toEqual(before)
  })

  it('AC29: edit and delete audit rows carry ids only and failures and no-ops write none', async () => {
    const sc = await scene()
    const nid = await seedNote(sc, w.c.i1, 'OLD-AUDIT-TEXT')
    await editNote(w.c.i1, nid, 'OLD-AUDIT-TEXT')
    await editNote(w.c.i2, nid, 'nope')
    expect(await rpcAudits('exam_attempt.note_edited', sc.sess)).toHaveLength(0)
    must(await editNote(w.c.i1, nid, 'NEW-AUDIT-TEXT'), 'edit')
    must(await delNote(w.c.a1, nid), 'delete')
    const e = await rpcAudits('exam_attempt.note_edited', sc.sess)
    const d = await rpcAudits('exam_attempt.note_deleted', sc.sess)
    expect(e).toHaveLength(1)
    expect(d).toHaveLength(1)
    expect(e[0]).toMatchObject({ actor_id: w.u.i1, actor_role: 'instructor' })
    expect(d[0]).toMatchObject({ actor_id: w.u.a1, actor_role: 'admin' })
    for (const a of [e[0], d[0]]) {
      expect(Object.keys(a?.metadata ?? {}).sort()).toEqual(['note_id', 'sitting_id', 'student_id'])
      expect(JSON.stringify(a?.metadata)).not.toMatch(/AUDIT-TEXT/)
    }
    const rt = await admin
      .from('audit_events')
      .select('resource_type')
      .eq('resource_id', sc.sess)
      .eq('event_type', 'exam_attempt.note_edited')
      .single()
    expect(rt.data?.resource_type).toBe('quiz_session')
  })

  it('AC30: parallel edits end with one row and last-write-wins and edit racing delete or close never deadlocks', async () => {
    const sc = await scene()
    const nid = await seedNote(sc)
    const texts = Array.from({ length: 10 }, (_, i) => `edit-${i}`)
    const rs = await Promise.all(texts.map((t) => editNote(w.c.i1, nid, t)))
    for (const r of rs) expect(r.error).toBeNull()
    expect(await notesOf(sc.sess)).toHaveLength(1)
    expect(texts).toContain((await noteById(nid)).note)
    expect(await rpcAudits('exam_attempt.note_edited', sc.sess)).toHaveLength(10)
    const r2 = await scene()
    const n2 = await seedNote(r2)
    const [re, rd] = await Promise.all([editNote(w.c.i1, n2, 'race'), delNote(w.c.i1, n2)])
    expect(rd.error).toBeNull()
    expect([null, 'note_not_found']).toContain(re.error?.message ?? null)
    const row = await noteById(n2)
    expect(row.deleted_at).toBeTruthy()
    if (re.error === null) expect(row.note).toBe('race')
    else expect(row.note).toBe('seed note')
    const r3 = await scene()
    const n3 = await seedNote(r3)
    const [rx, rc] = await Promise.all([
      editNote(w.c.i1, n3, 'x'),
      w.c.a1.rpc('close_exam_sitting', { p_sitting_id: r3.sid }),
    ])
    expect(rx.error).toBeNull()
    expect(rc.error).toBeNull()
    const r4 = await scene()
    const n4 = await seedNote(r4)
    const [ry, rk] = await Promise.all([
      delNote(w.c.i1, n4),
      w.c.a1.rpc('cancel_exam_sitting', { p_sitting_id: r4.sid }),
    ])
    expect(ry.error).toBeNull()
    expect((await noteById(n4)).deleted_at).toBeTruthy()
    expect(rk.error?.message).toBe('sitting_has_attempts')
    expect(ry.error?.message ?? '').not.toMatch(/deadlock/i)
    expect(rk.error?.message ?? '').not.toMatch(/deadlock/i)
  })

  async function seedNoteRaw(sc: Scene): Promise<string> {
    const r = mustRow<{ id: string }>(
      await admin
        .from(NOTE_T)
        .insert({
          organization_id: w.orgA,
          session_id: sc.sess,
          student_id: w.u.s1,
          author_id: w.u.i1,
          note: 'raw',
        })
        .select('id')
        .single(),
      'raw note',
    )
    return r.id
  }
})
