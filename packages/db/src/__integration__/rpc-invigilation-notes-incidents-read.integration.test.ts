// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { signInAgain } from './as-person'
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

const NOTE_T = 'exam_attempt_notes'
const INC_T = 'exam_sitting_incidents'

describe('RPC: notes and incidents readers and roster note_count (#1778 3.14b)', () => {
  const track = newTracker()
  let w: Awaited<ReturnType<typeof buildWorld>>
  beforeAll(async () => {
    w = await buildWorld('ntr', track)
    await w.setUser(w.u.a2, { deleted_at: new Date().toISOString() })
  })
  afterAll(async () => {
    await teardownWorld(track)
  })
  type Cl = { rpc: (f: string, a: object) => PromiseLike<Res> }
  const addNote = (c: Cl, s: string, t: string) =>
    c.rpc('add_attempt_note', { p_session_id: s, p_text: t })
  const addInc = (c: Cl, s: string, t: string) =>
    c.rpc('add_sitting_incident', { p_sitting_id: s, p_category: 'other', p_text: t })
  const listNotes = (c: Cl, s: string | null) => c.rpc('list_attempt_notes', { p_session_id: s })
  const listIncs = (c: Cl, s: string | null) => c.rpc('list_sitting_incidents', { p_sitting_id: s })
  const roster = (c: Cl, s: string) =>
    c.rpc('list_invigilation_roster', { p_sitting_id: s, p_limit: 500, p_offset: 0 })
  type Row = Record<string, unknown>
  const rows = (r: Res, l: string) => mustRows<Row>(r, l)

  type Scene = { sid: string; eid: string; sess: string }
  const scene = async (state: SittingState = 'open', invigilator = w.u.i1): Promise<Scene> => {
    const sid = await w.sitting({ invigilator, state })
    const eid = await w.enter(sid, w.u.s1)
    const sess = await w.session(w.u.s1)
    await w.code(eid, { consumedBy: sess })
    return { sid, eid, sess }
  }
  const setInv = async (sid: string, inv: string) =>
    must(
      await admin.from('exam_sittings').update({ invigilator_id: inv }).eq('id', sid).select('id'),
      'inv',
    )
  const lastNoteId = async (sess: string) => {
    const r = mustRows<Row>(
      await admin.from(NOTE_T).select('id').eq('session_id', sess).order('created_at'),
      'notes',
    )
    return r[r.length - 1]?.id as string
  }
  const bulkNotes = (sc: Scene, total: number, deleted = 0) =>
    psqlOut(
      `INSERT INTO public.${NOTE_T} (organization_id, session_id, student_id, author_id, note, created_at, deleted_at, deleted_by) SELECT '${w.orgA}','${sc.sess}','${w.u.s1}','${w.u.i1}','bulk '||g, now() - (g||' seconds')::interval, CASE WHEN g <= ${deleted} THEN now() END, CASE WHEN g <= ${deleted} THEN '${w.u.i1}'::uuid END FROM generate_series(1,${total}) g;`,
    )
  const bulkIncs = (sc: Scene, total: number, deleted = 0) =>
    psqlOut(
      `INSERT INTO public.${INC_T} (organization_id, sitting_id, category, incident_text, author_id, created_at, deleted_at, deleted_by) SELECT '${w.orgA}','${sc.sid}','other','bulk '||g,'${w.u.i1}', now() - (g||' seconds')::interval, CASE WHEN g <= ${deleted} THEN now() END, CASE WHEN g <= ${deleted} THEN '${w.u.i1}'::uuid END FROM generate_series(1,${total}) g;`,
    )

  it('AC31: an invigilator lists incidents newest first with the exact field set and a deactivated author still named', async () => {
    const sc = await scene()
    must(await addInc(w.c.i1, sc.sid, 'first'), 'a')
    must(await addInc(w.c.i1, sc.sid, 'second'), 'b')
    must(
      await admin
        .from(INC_T)
        .update({ created_at: at(0, 1) })
        .eq('incident_text', 'first')
        .eq('sitting_id', sc.sid)
        .select('id'),
      'age first',
    )
    must(
      await admin
        .from(INC_T)
        .update({ created_at: at(0, 2) })
        .eq('incident_text', 'second')
        .eq('sitting_id', sc.sid)
        .select('id'),
      'age second',
    )
    must(
      await admin.from('users').update({ deleted_at: null }).eq('id', w.u.a2).select('id'),
      'revive',
    )
    await signInAgain(w.c.a2)
    must(await addInc(w.c.a2, sc.sid, 'third'), 'c')
    must(
      await admin
        .from(INC_T)
        .update({ created_at: at(0, 3) })
        .eq('incident_text', 'third')
        .eq('sitting_id', sc.sid)
        .select('id'),
      'age third',
    )
    await w.setUser(w.u.a2, { deleted_at: new Date().toISOString() })
    const r = rows(await listIncs(w.c.i1, sc.sid), 'list')
    expect(r.map((x) => x.incident_text)).toEqual(['third', 'second', 'first'])
    expect(Object.keys(r[0] as Row).sort()).toEqual(
      [
        'id',
        'category',
        'incident_text',
        'author_id',
        'author_name',
        'created_at',
        'edited_at',
        'edited_by_name',
        'total_count',
      ].sort(),
    )
    expect(r[0]?.author_name).toBe(`a2 ${suffix}`)
    expect(token(await listIncs(w.c.i2, sc.sid))).toBe('sitting_not_found')
    expect(token(await listIncs(w.c.b1, sc.sid))).toBe('sitting_not_found')
    expect(token(await listIncs(w.c.s1, sc.sid))).toBe('not_staff')
    expect((await listIncs(w.c.anon, sc.sid)).error).not.toBeNull()
  })

  it('AC32: both readers return 500 rows with total_count 501 for 501 live rows', async () => {
    const sc = await scene()
    bulkNotes(sc, 501)
    bulkIncs(sc, 501)
    const n = rows(await listNotes(w.c.i1, sc.sess), 'notes')
    const i = rows(await listIncs(w.c.i1, sc.sid), 'incs')
    expect(n).toHaveLength(500)
    expect(i).toHaveLength(500)
    for (const x of [...n, ...i]) expect(Number(x.total_count)).toBe(501)
  })

  it('AC33: an invigilator lists notes oldest first with the exact field set and others are refused', async () => {
    const sc = await scene()
    must(await addNote(w.c.i1, sc.sess, 'older'), 'a')
    must(await addNote(w.c.a1, sc.sess, 'newer'), 'b')
    const ids = mustRows<Row>(
      await admin.from(NOTE_T).select('id, note').eq('session_id', sc.sess),
      'ids',
    )
    for (const [t, h] of [
      ['older', 1],
      ['newer', 2],
    ] as const) {
      const id = ids.find((x) => x.note === t)?.id
      must(
        await admin
          .from(NOTE_T)
          .update({ created_at: at(0, h) })
          .eq('id', id as string)
          .select('id'),
        'age',
      )
    }
    const r = rows(await listNotes(w.c.i1, sc.sess), 'list')
    expect(r.map((x) => x.note)).toEqual(['older', 'newer'])
    expect(Object.keys(r[0] as Row).sort()).toEqual(
      [
        'id',
        'note',
        'author_id',
        'author_name',
        'created_at',
        'edited_at',
        'edited_by_name',
        'total_count',
      ].sort(),
    )
    expect(token(await listNotes(w.c.i2, sc.sess))).toBe('sitting_not_found')
    expect(token(await listNotes(w.c.b1, sc.sess))).toBe('sitting_not_found')
    expect(token(await listNotes(w.c.s1, sc.sess))).toBe('not_staff')
    expect(token(await listNotes(w.c.i1, BAD))).toBe('sitting_not_found')
    expect(token(await listNotes(w.c.i1, null))).toBe('invalid_input')
    expect(token(await listIncs(w.c.i1, null))).toBe('invalid_input')
  })

  it('AC33: each reader and edit/delete incident writer checks staff first, then the invigilator, before any write', () => {
    const fns: [string, string, boolean][] = [
      ['list_attempt_notes', '(uuid)', false],
      ['list_sitting_incidents', '(uuid)', false],
      ['edit_sitting_incident', '(uuid,text,text)', true],
      ['delete_sitting_incident', '(uuid)', true],
    ]
    for (const [fn, sig, writes] of fns) {
      const raw = psqlOut(
        `SELECT prosrc FROM pg_proc WHERE oid = 'public.${fn}${sig}'::regprocedure;`,
      )
      const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '')
      const guard = src.search(
        /SELECT\s+\*\s+INTO\s+v_g\s+FROM\s+private\.sitting_staff_guard\(\)\s*;/i,
      )
      const check = src.search(
        /PERFORM\s+(?:1\s+FROM\s+private\.invigilated_attempt|private\.sitting_invigilator_check)\s*\(/i,
      )
      expect(guard, `${fn} guard`).toBeGreaterThanOrEqual(0)
      expect(check, `${fn} invigilator check`).toBeGreaterThan(guard)
      const write = src.search(
        /(?<!\b(?:DO|FOR|KEY)\s+)\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:ONLY\s+)?(?:"?\w+"?\.)?"?\w+"?/i,
      )
      if (writes) expect(write, `${fn} write`).toBeGreaterThan(check)
      else expect(write, `${fn} is read-only`).toBe(-1)
    }
  })

  it('AC34: a reassigned-away or moved invigilator gets sitting_not_found from both readers', async () => {
    const sc = await scene()
    await setInv(sc.sid, w.u.i2)
    expect(token(await listNotes(w.c.i1, sc.sess))).toBe('sitting_not_found')
    expect(token(await listIncs(w.c.i1, sc.sid))).toBe('sitting_not_found')
    must(await listNotes(w.c.i2, sc.sess), 'i2 notes')
    must(await listIncs(w.c.i2, sc.sid), 'i2 incs')
    await setInv(sc.sid, w.u.i1)
    await w.setUser(w.u.i1, { organization_id: w.orgB })
    try {
      expect(token(await listNotes(w.c.i1, sc.sess))).toBe('sitting_not_found')
      expect(token(await listIncs(w.c.i1, sc.sid))).toBe('sitting_not_found')
    } finally {
      await w.setUser(w.u.i1, { organization_id: w.orgA })
    }
  })

  it('AC35: roster note_count counts live notes of the entry session only', async () => {
    const sc = await scene()
    const eid2 = await w.enter(sc.sid, w.u.s2)
    const sess2 = await w.session(w.u.s2)
    await w.code(eid2, { consumedBy: sess2 })
    const eid3 = await w.enter(sc.sid, w.u.s3)
    must(await addNote(w.c.i1, sc.sess, 'n1'), 'n1')
    const edited = await lastNoteId(sc.sess)
    must(await addNote(w.c.i1, sc.sess, 'n2'), 'n2')
    must(await addNote(w.c.i1, sc.sess, 'n3'), 'n3')
    const gone = await lastNoteId(sc.sess)
    must(await addNote(w.c.i1, sess2, 'other'), 'other')
    must(await w.c.i1.rpc('edit_attempt_note', { p_note_id: edited, p_text: 'n1 edited' }), 'edit')
    must(await w.c.i1.rpc('delete_attempt_note', { p_note_id: gone }), 'del')
    const r = rows(await roster(w.c.i1, sc.sid), 'roster')
    const byEntry = (id: string) => r.find((x) => x.entry_id === id)
    expect(Number(byEntry(sc.eid)?.note_count)).toBe(2)
    expect(Number(byEntry(eid2)?.note_count)).toBe(1)
    expect(byEntry(eid3)?.session_id).toBeNull()
    expect(Number(byEntry(eid3)?.note_count)).toBe(0)
    expect(r.every((x) => Number(x.total_count) === 3)).toBe(true)
    expect(Object.keys(r[0] as Row)).toContain('note_count')
  })

  it('AC37: a removed entry makes list_attempt_notes sitting_not_found', async () => {
    const sc = await scene()
    must(await addNote(w.c.i1, sc.sess, 'x'), 'seed')
    must(await listNotes(w.c.i1, sc.sess), 'before')
    must(
      await admin
        .from('exam_sitting_entries')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', sc.eid)
        .select('id'),
      'remove',
    )
    expect(token(await listNotes(w.c.i1, sc.sess))).toBe('sitting_not_found')
  })

  it('AC38: a discarded session makes list_attempt_notes sitting_not_found', async () => {
    const sc = await scene()
    must(await addNote(w.c.i1, sc.sess, 'x'), 'seed')
    must(await listNotes(w.c.i1, sc.sess), 'before')
    must(
      await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', sc.sess)
        .select('id'),
      'discard',
    )
    expect(token(await listNotes(w.c.i1, sc.sess))).toBe('sitting_not_found')
  })

  it('AC39: author and editor names use the roster expression, never an email', async () => {
    const sc = await scene()
    must(await addNote(w.c.i1, sc.sess, 'named'), 'note')
    must(await addInc(w.c.i1, sc.sid, 'named'), 'inc')
    const before = rows(await listNotes(w.c.i1, sc.sess), 'before')
    expect(before[0]?.author_name).toBe(`i1 ${suffix}`)
    expect(before[0]?.edited_by_name).toBeNull()
    await w.setUser(w.u.i1, { full_name: null })
    try {
      const n = rows(await listNotes(w.c.a1, sc.sess), 'notes')
      const i = rows(await listIncs(w.c.a1, sc.sid), 'incs')
      expect(n[0]?.author_name).toBe('Unknown')
      expect(i[0]?.author_name).toBe('Unknown')
      expect(JSON.stringify([n, i])).not.toContain('@test.local')
    } finally {
      await w.setUser(w.u.i1, { full_name: `i1 ${suffix}` })
    }
    must(
      await w.c.a1.rpc('edit_attempt_note', { p_note_id: before[0]?.id, p_text: 'by admin' }),
      'edit',
    )
    await w.setUser(w.u.a1, { deleted_at: new Date().toISOString() })
    try {
      const after = rows(await listNotes(w.c.i1, sc.sess), 'after')
      expect(after[0]?.edited_by_name).toBe(`a1 ${suffix}`)
    } finally {
      await w.setUser(w.u.a1, { deleted_at: null })
    }
  })

  it('AC40: readers show the edited text, keep created_at, and hide soft-deleted rows from rows and total_count', async () => {
    const sc = await scene()
    must(await addNote(w.c.i1, sc.sess, 'keep'), 'a')
    must(await addNote(w.c.i1, sc.sess, 'drop'), 'b')
    const before = rows(await listNotes(w.c.i1, sc.sess), 'before')
    const keep = before.find((x) => x.note === 'keep') as Row
    const drop = before.find((x) => x.note === 'drop') as Row
    must(await w.c.i1.rpc('edit_attempt_note', { p_note_id: keep.id, p_text: 'kept v2' }), 'edit')
    must(await w.c.i1.rpc('delete_attempt_note', { p_note_id: drop.id }), 'del')
    const after = rows(await listNotes(w.c.i1, sc.sess), 'after')
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ id: keep.id, note: 'kept v2', created_at: keep.created_at })
    expect(after[0]?.edited_at).not.toBeNull()
    expect(after[0]?.edited_by_name).toBe(`i1 ${suffix}`)
    expect(Number(after[0]?.total_count)).toBe(1)
  })

  it('AC40: the 500-row cap and total_count count live rows only', async () => {
    const sc = await scene()
    bulkNotes(sc, 502, 1)
    bulkIncs(sc, 502, 1)
    const n = rows(await listNotes(w.c.i1, sc.sess), 'notes')
    const i = rows(await listIncs(w.c.i1, sc.sid), 'incs')
    expect(n).toHaveLength(500)
    expect(i).toHaveLength(500)
    for (const x of [...n, ...i]) expect(Number(x.total_count)).toBe(501)
  })
})
