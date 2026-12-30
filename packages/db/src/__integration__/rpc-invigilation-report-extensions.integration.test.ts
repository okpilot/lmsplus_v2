import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { signInAgain } from './as-person'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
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

/** #1951: list_invigilation_report_extensions. */
describe('RPC: list_invigilation_report_extensions', () => {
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
    const email = `xr-${t}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId: o, email, password: PW, role })
    l.push(id)
    ids[t] = id
    clients[t] = await getAuthenticatedClient({ email, password: PW })
    return { id, email }
  }

  beforeAll(async () => {
    org = await createTestOrg({ admin, name: `xr ${suffix}`, slug: `xr-${suffix}` })
    otherOrg = await createTestOrg({ admin, name: `xro ${suffix}`, slug: `xro-${suffix}` })
    await mkUser(org, 'a1', 'admin', userIds)
    await mkUser(org, 'i1', 'instructor', userIds)
    await mkUser(org, 'i2', 'instructor', userIds)
    await mkUser(org, 'i3', 'instructor', userIds)
    await mkUser(otherOrg, 'b1', 'admin', otherUserIds)
    await mkUser(otherOrg, 'bi1', 'instructor', otherUserIds)
    refs = await seedReferenceData({
      admin,
      subjectCode: `XR${suffix}`,
      subjectName: `Xr ${suffix}`,
      topicCode: `XR${suffix}-01`,
      topicName: `Xr Topic ${suffix}`,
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
          code: `XR${suffix}${++n}`,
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

  const extend = (c: Client, session: string, seconds: number, reason: string) =>
    c.rpc('extend_internal_attempt', {
      p_session_id: session,
      p_seconds: seconds,
      p_reason: reason,
    })
  const list = (c: Client | typeof anon, session: unknown) =>
    c.rpc('list_invigilation_report_extensions', { p_session_id: session as string })
  const endAttempt = async (session: string) =>
    must(
      await admin
        .from('quiz_sessions')
        .update({ ended_at: new Date().toISOString() })
        .eq('id', session)
        .select('id'),
      'end attempt',
    )
  const nameOf = async (userId: string) =>
    must<{ full_name: string }>(
      await admin.from('users').select('full_name').eq('id', userId).single(),
      'name',
    ).full_name

  /** An ended attempt with two grants: i1 +300 'Fire alarm', then a1 +600 'Desk fault'. */
  async function extended(): Promise<World> {
    const w = await world()
    must(await extend(clients.i1 as Client, w.session, 300, 'Fire alarm'), 'grant 1')
    must(await extend(clients.a1 as Client, w.session, 600, 'Desk fault'), 'grant 2')
    await endAttempt(w.session)
    return w
  }

  it('E1: the invigilator and an admin read both grants oldest first with seconds, reason and granter name', async () => {
    const w = await extended()
    const expected = [
      { added_seconds: 300, reason: 'Fire alarm', granted_by_name: await nameOf(ids.i1 as string) },
      { added_seconds: 600, reason: 'Desk fault', granted_by_name: await nameOf(ids.a1 as string) },
    ]
    for (const who of ['i1', 'a1']) {
      const rows = must<Row[]>(await list(clients[who] as Client, w.session), who)
      expect(rows).toHaveLength(2)
      expect(rows).toMatchObject(expected)
      const times = rows.map((r) => Date.parse(r.created_at as string))
      expect(times[0]).toBeLessThanOrEqual(times[1] as number)
    }
  })

  it('E2: another instructor and an other-org admin get sitting_not_found', async () => {
    const w = await extended()
    for (const who of ['i2', 'b1']) {
      expect((await list(clients[who] as Client, w.session)).error?.message, who).toBe(
        'sitting_not_found',
      )
    }
  })

  it('E3: the student owner gets not_staff and anon is refused', async () => {
    const w = await extended()
    expect((await list(w.client, w.session)).error?.message).toBe('not_staff')
    const a = await list(anon, w.session)
    expect(a.error).not.toBeNull()
    expect(a.data).toBeNull()
  })

  it('E4: a running attempt with a grant gives the invigilator sitting_not_found', async () => {
    const w = await world()
    must(await extend(clients.i1 as Client, w.session, 300, 'Fire alarm'), 'grant')
    expect((await list(clients.i1 as Client, w.session)).error?.message).toBe('sitting_not_found')
  })

  it('E5: an ended attempt without grants returns an empty list', async () => {
    const w = await world({ ended: true })
    const r = await list(clients.i1 as Client, w.session)
    expect(r.error).toBeNull()
    expect(r.data).toEqual([])
  })

  it('E6: other event types on the session and grants on another session are excluded', async () => {
    const w = await extended()
    const other = await extended()
    const decoy = await admin.from('audit_events').insert({
      organization_id: org,
      actor_id: ids.a1,
      actor_role: 'admin',
      event_type: 'internal_exam.code_voided',
      resource_type: 'quiz_session',
      resource_id: w.session,
      metadata: { added_seconds: 900, reason: 'decoy' },
    })
    expect(decoy.error).toBeNull()
    const rows = must<Row[]>(await list(clients.i1 as Client, w.session), 'rows')
    expect(rows.map((r) => r.reason)).toEqual(['Fire alarm', 'Desk fault'])
    const otherRows = must<Row[]>(await list(clients.i1 as Client, other.session), 'other rows')
    expect(otherRows).toHaveLength(2)
    expect(otherRows.map((r) => r.id)).not.toContain(rows[0]?.id)
  })

  it('E7: a soft-deleted granter stays named', async () => {
    const w = await extended()
    const name = await nameOf(ids.a1 as string)
    must(
      await admin
        .from('users')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', ids.a1 as string)
        .select('id'),
      'soft delete granter',
    )
    try {
      const rows = must<Row[]>(await list(clients.i1 as Client, w.session), 'rows')
      expect(rows.map((r) => r.granted_by_name)).toContain(name)
    } finally {
      must(
        await admin
          .from('users')
          .update({ deleted_at: null })
          .eq('id', ids.a1 as string)
          .select('id'),
        'restore granter',
      )
      await signInAgain(clients.a1 as Client)
    }
  })

  it('E11: a granter moved to another org is shown as Unknown and the row is kept', async () => {
    const w = await extended()
    const realName = await nameOf(ids.a1 as string)
    expect(realName).not.toBe('Unknown')
    must(
      await admin
        .from('users')
        .update({ organization_id: otherOrg })
        .eq('id', ids.a1 as string)
        .select('id'),
      'move granter',
    )
    try {
      const rows = must<Row[]>(await list(clients.i1 as Client, w.session), 'rows')
      expect(rows.map((r) => r.reason)).toEqual(['Fire alarm', 'Desk fault'])
      expect(rows.map((r) => r.granted_by_name)).toEqual([
        await nameOf(ids.i1 as string),
        'Unknown',
      ])
    } finally {
      must(
        await admin
          .from('users')
          .update({ organization_id: org })
          .eq('id', ids.a1 as string)
          .select('id'),
        'restore granter org',
      )
    }
  })

  it('E8: a NULL session id is invalid_input', async () => {
    expect((await list(clients.i1 as Client, null)).error?.message).toBe('invalid_input')
  })

  it('E10: an admin reading an ended non-exam session gets sitting_not_found', async () => {
    const w = await world({ mode: 'quick_quiz', ended: true })
    expect((await list(clients.a1 as Client, w.session)).error?.message).toBe('sitting_not_found')
  })

  it('E9: executable by authenticated only, one overload, SECURITY DEFINER with a pinned search_path', () => {
    const acl = psql(
      "SELECT count(*) || ':' || bool_or(has_function_privilege('public', p.oid, 'EXECUTE')) || ':' || bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) || ':' || bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'list_invigilation_report_extensions';",
    )
    expect(acl.out).toBe('1:false:false:true')
    const def = psql(
      "SELECT prosecdef || ':' || (p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'list_invigilation_report_extensions';",
    )
    expect(def.out).toBe('true:true')
  })
})
