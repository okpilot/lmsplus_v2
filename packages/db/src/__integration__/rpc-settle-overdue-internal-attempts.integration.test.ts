// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { DEVICE, secondsAgo } from './finish-fixture'
import { fixtureSuffix } from './fixture-suffix'
import { seedQuestions, seedReferenceData } from './seed'
import {
  createTestOrg,
  createTestUser,
  getAdminClient,
  getAnonClient,
  getAuthenticatedClient,
} from './setup'

/** #1939: abandoned internal-exam attempts past their deadline are graded by staff reads and sitting close. */
const admin = getAdminClient()
const suffix = fixtureSuffix()
const PW = 'test-pass-123'
const DAY = 86_400_000

type Res = { data: unknown; error: { message: string } | null }
const must = <T = Record<string, unknown>[]>(r: Res, label: string): T => {
  expect(r.error, label).toBeNull()
  return r.data as T
}

const PSQL_ARGS = ['-U', 'postgres', '-d', 'postgres', '-tAq', '-v', 'ON_ERROR_STOP=1']
const hostPsql = !spawnSync('psql', ['--version']).error
function psqlCmd(): { cmd: string; args: string[]; env: NodeJS.ProcessEnv } {
  return hostPsql
    ? {
        cmd: 'psql',
        args: ['-h', 'localhost', '-p', '54322', ...PSQL_ARGS],
        env: { ...process.env, PGPASSWORD: 'postgres' },
      }
    : {
        cmd: 'docker',
        args: ['exec', '-i', 'supabase_db_lmsplusv2', 'psql', ...PSQL_ARGS],
        env: process.env,
      }
}
function psql(sql: string): { out: string; err: string } {
  const p = psqlCmd()
  const r = spawnSync(p.cmd, p.args, { input: sql, encoding: 'utf8', env: p.env })
  if (r.error) throw new Error(`psql unavailable: ${r.error.message}`)
  const err = (r.stderr ?? '').trim()
  return { out: (r.stdout ?? '').trim(), err: err || (r.status ? `psql exit ${r.status}` : '') }
}
function psqlBackground(sql: string): { child: ChildProcess; done: Promise<void> } {
  const p = psqlCmd()
  const child = spawn(p.cmd, p.args, { env: p.env, stdio: ['pipe', 'ignore', 'ignore'] })
  child.stdin?.end(sql)
  return { child, done: new Promise((res) => child.on('close', () => res())) }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const dayAt = (offsetDays: number, hour = 23) => {
  const d = new Date()
  d.setUTCHours(0, 0, 0, 0)
  return new Date(d.getTime() + offsetDays * DAY + hour * 3_600_000).toISOString()
}

describe('settle overdue internal-exam attempts (#1939)', () => {
  let orgA = ''
  let orgB = ''
  let adminA = ''
  let adminB = ''
  let instrA = ''
  let subjectId = ''
  let questionIds: string[] = []
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  const aIds: string[] = []
  const bIds: string[] = []
  let n = 0
  let adminClient: Awaited<ReturnType<typeof getAuthenticatedClient>>
  let instrClient: Awaited<ReturnType<typeof getAuthenticatedClient>>
  const anon = getAnonClient()

  beforeAll(async () => {
    orgA = await createTestOrg({ admin, name: `Settle A ${suffix}`, slug: `settle-a-${suffix}` })
    orgB = await createTestOrg({ admin, name: `Settle B ${suffix}`, slug: `settle-b-${suffix}` })
    const mk = async (org: string, ids: string[], tag: string, role: 'admin' | 'instructor') => {
      const id = await createTestUser({
        admin,
        orgId: org,
        email: `st-${tag}-${suffix}@test.local`,
        password: PW,
        role,
      })
      ids.push(id)
      return id
    }
    adminA = await mk(orgA, aIds, 'a1', 'admin')
    instrA = await mk(orgA, aIds, 'i1', 'instructor')
    adminB = await mk(orgB, bIds, 'b1', 'admin')
    adminClient = await getAuthenticatedClient({
      email: `st-a1-${suffix}@test.local`,
      password: PW,
    })
    instrClient = await getAuthenticatedClient({
      email: `st-i1-${suffix}@test.local`,
      password: PW,
    })
    refs = await seedReferenceData({
      admin,
      subjectCode: `ST${suffix}`,
      subjectName: `Settle ${suffix}`,
      topicCode: `ST${suffix}-01`,
      topicName: `Settle Topic ${suffix}`,
    })
    subjectId = refs.subjectId
    const seeded = await seedQuestions({
      admin,
      orgId: orgA,
      createdBy: adminA,
      subjectId,
      topicId: refs.topicId,
      count: 4,
    })
    questionIds = seeded.questionIds
  }, 120_000)

  afterAll(async () => {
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
    if (errors.length > 0) throw new AggregateError(errors, 'teardown failed')
  }, 120_000)

  async function sitting(o: { org?: string; dayOffset?: number; invigilator?: string } = {}) {
    const org = o.org ?? orgA
    const creator = org === orgA ? adminA : adminB
    const scheduled = dayAt(o.dayOffset ?? 0)
    const started = new Date(Math.min(Date.now() - 2000, new Date(scheduled).getTime()))
    return must<{ id: string }>(
      await admin
        .from('exam_sittings')
        .insert({
          organization_id: org,
          scheduled_at: scheduled,
          started_at: started.toISOString(),
          started_by: creator,
          mode: 'remote',
          invigilator_id: o.invigilator ?? creator,
          created_by: creator,
        })
        .select('id')
        .single(),
      'sitting',
    ).id
  }

  type Opts = {
    org?: string
    answers?: number
    limit?: number
    ago?: number
    extra?: number
    voided?: boolean
    client?: boolean
    brokenConfig?: boolean
    sittingId?: string
  }
  /** Student + entry + consumed code + internal_exam session; answers saved in-window, then pushed past the deadline. */
  async function attempt(o: Opts) {
    const org = o.org ?? orgA
    const ids = org === orgA ? aIds : bIds
    const issuer = org === orgA ? adminA : adminB
    const email = `st-s${++n}-${suffix}@test.local`
    const studentId = await createTestUser({
      admin,
      orgId: org,
      email,
      password: PW,
      role: 'student',
    })
    ids.push(studentId)
    const sid = o.sittingId as string
    must(
      await admin
        .from('exam_sitting_candidates')
        .insert({ organization_id: org, sitting_id: sid, user_id: studentId })
        .select('id')
        .single(),
      'candidate',
    )
    const entry = must<{ id: string }>(
      await admin
        .from('exam_sitting_entries')
        .insert({
          organization_id: org,
          sitting_id: sid,
          user_id: studentId,
          subject_id: subjectId,
          id_checked_at: new Date().toISOString(),
          id_checked_by: issuer,
          admitted_at: new Date().toISOString(),
          admitted_by: issuer,
        })
        .select('id')
        .single(),
      'entry',
    )
    const session = await session_(studentId, org, o)
    must(
      await admin
        .from('internal_exam_codes')
        .insert({
          code: `ST${suffix}${n}`.slice(0, 30),
          subject_id: subjectId,
          student_id: studentId,
          issued_by: issuer,
          organization_id: org,
          sitting_entry_id: entry.id,
          expires_at: new Date(Date.now() + 7_200_000).toISOString(),
          consumed_at: new Date().toISOString(),
          consumed_session_id: session,
        })
        .select('id')
        .single(),
      'code',
    )
    const client = o.client === false ? null : await getAuthenticatedClient({ email, password: PW })
    if (client && (o.answers ?? 0) > 0 && !o.voided) {
      for (const q of questionIds.slice(0, o.answers)) {
        const { error } = await client.rpc('save_quiz_answer', {
          p_session_id: session,
          p_question_id: q,
          p_answer: { selected_option_id: 'b' },
          p_time_spent_ms: 1000,
          p_device_id: DEVICE,
        })
        expect(error, 'save_quiz_answer').toBeNull()
      }
    }
    if (!o.voided) {
      const backdated = must(
        await admin
          .from('quiz_sessions')
          .update({ started_at: secondsAgo(o.ago ?? 200) })
          .eq('id', session)
          .select('id'),
        'backdate',
      )
      expect(backdated).toEqual([{ id: session }])
    }
    return { studentId, session, client, email }
  }
  async function session_(studentId: string, org: string, o: Opts): Promise<string> {
    const config = o.brokenConfig
      ? { pass_mark: 75 }
      : { question_ids: questionIds.slice(0, 3), pass_mark: 75 }
    const row: Record<string, unknown> = {
      organization_id: org,
      student_id: studentId,
      mode: 'internal_exam',
      subject_id: subjectId,
      config,
      total_questions: 3,
      time_limit_seconds: o.limit ?? 60,
      extra_seconds: o.extra ?? 0,
      started_at: o.voided ? secondsAgo(o.ago ?? 200) : secondsAgo(10),
    }
    if (o.voided) {
      row.ended_at = new Date().toISOString()
      row.voided_at = new Date().toISOString()
    }
    return must<{ id: string }>(
      await admin.from('quiz_sessions').insert(row).select('id').single(),
      'session',
    ).id
  }

  /** Identical overdue session outside any sitting, completed by the student's own RPC. */
  async function baseline(answers: number) {
    const email = `st-bl${++n}-${suffix}@test.local`
    const studentId = await createTestUser({
      admin,
      orgId: orgA,
      email,
      password: PW,
      role: 'student',
    })
    aIds.push(studentId)
    const client = await getAuthenticatedClient({ email, password: PW })
    const id = must<{ id: string }>(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: orgA,
          student_id: studentId,
          mode: 'internal_exam',
          subject_id: subjectId,
          config: { question_ids: questionIds.slice(0, 3), pass_mark: 75 },
          total_questions: 3,
          time_limit_seconds: 60,
          started_at: secondsAgo(10),
        })
        .select('id')
        .single(),
      'baseline session',
    ).id
    for (const q of questionIds.slice(0, answers)) {
      const { error } = await client.rpc('save_quiz_answer', {
        p_session_id: id,
        p_question_id: q,
        p_answer: { selected_option_id: 'b' },
        p_time_spent_ms: 1000,
        p_device_id: DEVICE,
      })
      expect(error).toBeNull()
    }
    const backdated = must(
      await admin
        .from('quiz_sessions')
        .update({ started_at: secondsAgo(200) })
        .eq('id', id)
        .select('id'),
      'baseline backdate',
    )
    expect(backdated).toEqual([{ id }])
    const { error } = await client.rpc('complete_overdue_exam_session', { p_session_id: id })
    expect(error, 'baseline complete').toBeNull()
    return row(id)
  }

  type SRow = {
    ended_at: string | null
    score_percentage: number | string | null
    passed: boolean | null
    correct_count: number | null
    voided_at: string | null
  }
  const row = async (id: string) =>
    must<SRow>(
      await admin
        .from('quiz_sessions')
        .select('ended_at, score_percentage, passed, correct_count, voided_at')
        .eq('id', id)
        .single(),
      'session row',
    )
  const events = async (id: string) =>
    must<
      Array<{
        actor_role: string | null
        actor_id: string | null
        metadata: Record<string, unknown>
      }>
    >(
      await admin
        .from('audit_events')
        .select('actor_role, actor_id, metadata')
        .eq('resource_id', id)
        .eq('event_type', 'internal_exam.expired'),
      'audit',
    )
  const count = async (table: string, id: string) =>
    must<unknown[]>(await admin.from(table).select('id').eq('session_id', id), table).length
  const invigilation = (sid: string, c = adminClient) =>
    c.rpc('get_invigilation_sitting', { p_sitting_id: sid }) as unknown as Promise<Res>
  const settleDirect = (org: string, sid: string, timeoutMs?: number) =>
    psql(
      `${timeoutMs === undefined ? '' : `SET statement_timeout = '${timeoutMs}ms'; `}SELECT private.settle_overdue_internal_attempts('${org}', '${sid}', 25);`,
    )

  it('AC1: grades an abandoned overdue attempt with saved answers on a staff get_invigilation_sitting read, matching complete_overdue_exam_session', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, answers: 2 })
    const base = await baseline(2)
    expect((await row(a.session)).ended_at).toBeNull()

    must(await invigilation(sid), 'get_invigilation_sitting')

    const got = await row(a.session)
    expect(got.ended_at).not.toBeNull()
    expect(Number(got.score_percentage)).toBe(Number(base.score_percentage))
    expect(got.passed).toBe(base.passed)
    expect(got.correct_count).toBe(base.correct_count)
    expect(await count('quiz_session_answers', a.session)).toBe(2)
    expect(await count('student_responses', a.session)).toBeGreaterThan(0)
  }, 90_000)

  const live = (c: NonNullable<Awaited<ReturnType<typeof attempt>>['client']>) =>
    c.rpc('get_live_internal_exam') as unknown as Promise<Res>

  it('#2207: a staff get_invigilation_sitting read settles the attempt and lifts the student block', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, answers: 1 })
    const client = a.client
    if (!client) throw new Error('student client missing')
    expect(JSON.stringify(must(await live(client), 'live before'))).toContain(a.session)
    const before = await client.rpc('get_report_correct_options', { p_session_id: a.session })
    expect(before.error).not.toBeNull()

    must(await invigilation(sid), 'get_invigilation_sitting')

    expect(must(await live(client), 'live after')).toEqual([])
    const after = await client.rpc('get_report_correct_options', { p_session_id: a.session })
    expect(after.error).toBeNull()
  }, 90_000)

  it('#2207: an admin ending an overdue sitting attempt lifts the student block', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, answers: 1 })
    const client = a.client
    if (!client) throw new Error('student client missing')
    expect(JSON.stringify(must(await live(client), 'live before'))).toContain(a.session)

    const r = await adminClient.rpc('end_internal_attempt', {
      p_session_id: a.session,
      p_reason: 'misconduct',
      p_text: 'Phone',
    })
    expect(r.error).toBeNull()

    expect(must(await live(client), 'live after')).toEqual([])
  }, 90_000)

  it('#2207: an admin voiding an overdue legacy code attempt lifts the student block', async () => {
    const email = `st-lg${++n}-${suffix}@test.local`
    const studentId = await createTestUser({
      admin,
      orgId: orgA,
      email,
      password: PW,
      role: 'student',
    })
    aIds.push(studentId)
    const client = await getAuthenticatedClient({ email, password: PW })
    const session = must<{ id: string }>(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: orgA,
          student_id: studentId,
          mode: 'internal_exam',
          subject_id: subjectId,
          config: { question_ids: questionIds.slice(0, 3), pass_mark: 75 },
          total_questions: 3,
          time_limit_seconds: 60,
          started_at: secondsAgo(600),
        })
        .select('id')
        .single(),
      'legacy session',
    ).id
    const code = must<{ id: string }>(
      await admin
        .from('internal_exam_codes')
        .insert({
          code: `LG${suffix}${n}`.slice(0, 30),
          subject_id: subjectId,
          student_id: studentId,
          issued_by: adminA,
          organization_id: orgA,
          expires_at: new Date(Date.now() + 7_200_000).toISOString(),
          consumed_at: new Date().toISOString(),
          consumed_session_id: session,
        })
        .select('id')
        .single(),
      'legacy code',
    ).id
    expect(JSON.stringify(must(await live(client), 'live before'))).toContain(session)

    const r = await adminClient.rpc('void_internal_exam_code', {
      p_code_id: code,
      p_reason: 'stuck',
    })
    expect(r.error).toBeNull()

    expect(must(await live(client), 'live after')).toEqual([])
  }, 90_000)

  it('AC2: grades via get_exam_sitting_summary', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, answers: 2 })
    must(
      (await adminClient.rpc('get_exam_sitting_summary', { p_sitting_id: sid })) as unknown as Res,
      'get_exam_sitting_summary',
    )
    expect((await row(a.session)).ended_at).not.toBeNull()
  }, 90_000)

  it('AC2: manual close_exam_sitting grades the attempt and attempts_running excludes it', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, answers: 1 })
    const res = must<Array<{ attempts_running: number }>>(
      (await adminClient.rpc('close_exam_sitting', { p_sitting_id: sid })) as unknown as Res,
      'close_exam_sitting',
    )
    expect(Number(res[0]?.attempts_running)).toBe(0)
    expect((await row(a.session)).ended_at).not.toBeNull()
  }, 90_000)

  it('AC2: a lazy close of a past-end sitting (triggered by another sitting read) grades its attempt', async () => {
    const past = await sitting({ dayOffset: -1 })
    const a = await attempt({ sittingId: past, answers: 1 })
    const other = await sitting()
    must(await invigilation(other), 'other sitting read')
    expect((await row(a.session)).ended_at).not.toBeNull()
  }, 90_000)

  it('AC3: zero answers scores 0, not passed, reason overdue_zero_answers', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, answers: 0 })
    must(await invigilation(sid), 'read')
    const got = await row(a.session)
    expect(Number(got.score_percentage)).toBe(0)
    expect(got.passed).toBe(false)
    expect((await events(a.session))[0]?.metadata.reason).toBe('overdue_zero_answers')
  }, 90_000)

  it('AC3: malformed config scores 0 with reason overdue_config_unusable and no exception', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, brokenConfig: true })
    expect((await invigilation(sid)).error).toBeNull()
    const got = await row(a.session)
    expect(got.ended_at).not.toBeNull()
    expect(got.score_percentage).not.toBeNull()
    expect(Number(got.score_percentage)).toBe(0)
    expect((await events(a.session))[0]?.metadata.reason).toBe('overdue_config_unusable')
  }, 90_000)

  it('AC4: is idempotent: a second call settles 0, one expired audit row, no duplicate student_responses', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, answers: 2 })
    const first = settleDirect(orgA, sid)
    expect(first.err).toBe('')
    expect(first.out).toBe('1')
    const responses = await count('student_responses', a.session)
    const second = settleDirect(orgA, sid)
    expect(second.out).toBe('0')
    must(await invigilation(sid), 'read')
    expect(await events(a.session)).toHaveLength(1)
    expect(await count('student_responses', a.session)).toBe(responses)
    expect(responses).toBeGreaterThan(0)
  }, 90_000)

  it('AC5: leaves a terminal (ended and voided) attempt unchanged: score/passed NULL, no new audit row', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, voided: true })
    must(await invigilation(sid), 'read')
    const got = await row(a.session)
    expect(got.score_percentage).toBeNull()
    expect(got.passed).toBeNull()
    expect(got.voided_at).not.toBeNull()
    expect(await events(a.session)).toHaveLength(0)
  }, 90_000)

  it('AC6: leaves an attempt not yet past session_deadline (including extra_seconds) unsettled', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, limit: 60, extra: 120, ago: 100 })
    must(await invigilation(sid), 'read')
    expect((await row(a.session)).ended_at).toBeNull()
    expect(await events(a.session)).toHaveLength(0)
  }, 90_000)

  it('AC7: after a settle the student complete_overdue_exam_session returns the stored score and finish_quiz_session returns expired true', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, answers: 2 })
    const client = a.client
    if (!client) throw new Error('attempt client missing')
    must(await invigilation(sid), 'read')
    const stored = await row(a.session)
    expect(stored.ended_at).not.toBeNull()
    const done = await client.rpc('complete_overdue_exam_session', { p_session_id: a.session })
    expect(done.error).toBeNull()
    expect(Number((done.data as { score_percentage: number }).score_percentage)).toBe(
      Number(stored.score_percentage),
    )
    const fin = await client.rpc('finish_quiz_session', {
      p_session_id: a.session,
      p_device_id: DEVICE,
    })
    expect(fin.error).toBeNull()
    expect((fin.data as { expired?: boolean }).expired).toBe(true)
  }, 90_000)

  it('AC8: skips a session row locked by another transaction instead of waiting', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, answers: 1, client: false })
    const tag = `settle_ac8_${randomUUID().replaceAll('-', '')}`
    const hold = psqlBackground(
      `SET application_name = '${tag}'; BEGIN; SELECT 1 FROM public.quiz_sessions WHERE id = '${a.session}' FOR UPDATE; SELECT pg_sleep(600); COMMIT;`,
    )
    const probe = `SELECT count(*) FROM pg_stat_activity WHERE application_name = '${tag}' AND state = 'active' AND query LIKE '%pg_sleep%'`
    try {
      const pollStart = Date.now()
      while (Number(psql(probe).out) < 1) {
        if (Date.now() - pollStart > 5000) throw new Error('lock holder never reached pg_sleep')
        await sleep(100)
      }
      const t0 = Date.now()
      const skipped = settleDirect(orgA, sid, 3000)
      const elapsed = Date.now() - t0
      expect(skipped.err).toBe('')
      expect(skipped.out).toBe('0')
      expect(elapsed).toBeLessThan(4000)
      expect((await row(a.session)).ended_at).toBeNull()
    } finally {
      psql(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = '${tag}'`,
      )
      hold.child.kill()
      await hold.done
    }
    expect(settleDirect(orgA, sid).out).toBe('1')
    expect((await row(a.session)).ended_at).not.toBeNull()
  }, 90_000)

  it('AC9: private.settle_overdue_internal_attempts has one overload and no EXECUTE for authenticated, anon or PUBLIC', () => {
    const { out, err } = psql(
      `SELECT count(*) || ':' || bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE'))::text || ':' || bool_or(has_function_privilege('anon', p.oid, 'EXECUTE'))::text || ':' || bool_or(EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0))::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname = 'settle_overdue_internal_attempts';`,
    )
    expect(err).toBe('')
    expect(out).toBe('1:false:false:false')
  })

  it('AC9: anon cannot reach the staff reads that settle', async () => {
    const sid = await sitting()
    const r = (await anon.rpc('get_invigilation_sitting', { p_sitting_id: sid })) as unknown as Res
    expect(r.error).not.toBeNull()
  })

  it('AC10: a read of sitting A does not settle sitting B or another org', async () => {
    const a = await sitting()
    const b = await sitting()
    const c = await sitting({ org: orgB })
    const inA = await attempt({ sittingId: a })
    const inB = await attempt({ sittingId: b })
    const inC = await attempt({ sittingId: c, org: orgB, client: false })
    must(await invigilation(a), 'read A')
    expect((await row(inA.session)).ended_at).not.toBeNull()
    expect((await row(inB.session)).ended_at).toBeNull()
    expect((await row(inC.session)).ended_at).toBeNull()
  }, 120_000)

  it('AC10: a non-invigilator instructor refused read settles nothing', async () => {
    const sid = await sitting({ invigilator: adminA })
    const a = await attempt({ sittingId: sid })
    const r = await invigilation(sid, instrClient)
    expect(r.error).not.toBeNull()
    expect(instrA).not.toBe(adminA)
    expect((await row(a.session)).ended_at).toBeNull()
  }, 90_000)

  it('AC11: list_exam_sitting_roster stays STABLE', () => {
    const { out, err } = psql(
      `SELECT p.provolatile FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'list_exam_sitting_roster';`,
    )
    expect(err).toBe('')
    expect(out).toBe('s')
  })

  it('AC11: private.settle_overdue_internal_attempts exists and is not STABLE', () => {
    const { out } = psql(
      `SELECT p.provolatile FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname = 'settle_overdue_internal_attempts';`,
    )
    expect(out).toBe('v')
  })

  it('AC12: a deactivated student attempt settles with a non-null actor_role', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, answers: 1, client: false })
    const deactivated = must<{ id: string; deleted_at: string | null }[]>(
      await admin
        .from('users')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', a.studentId)
        .select('id, deleted_at'),
      'deactivate',
    )
    expect(deactivated).toHaveLength(1)
    expect(deactivated[0]?.id).toBe(a.studentId)
    expect(deactivated[0]?.deleted_at).not.toBeNull()
    must(await invigilation(sid), 'read')
    expect((await row(a.session)).ended_at).not.toBeNull()
    const ev = await events(a.session)
    expect(ev).toHaveLength(1)
    expect(ev[0]?.actor_role).not.toBeNull()
    expect(ev[0]?.actor_id).toBe(a.studentId)
  }, 90_000)

  it('AC13: caps at 25 per read: 30 overdue attempts settle 25 then the remaining 5', async () => {
    const sid = await sitting({ dayOffset: 1 })
    const sessions: string[] = []
    for (let i = 0; i < 30; i++) {
      sessions.push((await attempt({ sittingId: sid, client: false })).session)
    }
    const ended = async () =>
      must<unknown[]>(
        await admin
          .from('quiz_sessions')
          .select('id')
          .in('id', sessions)
          .not('ended_at', 'is', null),
        'ended',
      ).length
    must(await invigilation(sid), 'read 1')
    expect(await ended()).toBe(25)
    must(await invigilation(sid), 'read 2')
    expect(await ended()).toBe(30)
  }, 280_000)

  it('AC14: a late settle stamps ended_at at the attempt deadline, not the read time', async () => {
    const sid = await sitting()
    const a = await attempt({ sittingId: sid, answers: 2, ago: 10_800, limit: 1800, extra: 120 })
    const { data: before, error: beforeErr } = await admin
      .from('quiz_sessions')
      .select('started_at')
      .eq('id', a.session)
      .single()
    expect(beforeErr).toBeNull()
    const startedMs = new Date(String(before?.started_at)).getTime()

    must(await invigilation(sid), 'get_invigilation_sitting')
    const readMs = Date.now()

    const got = await row(a.session)
    expect(got.ended_at).not.toBeNull()
    const endedMs = new Date(String(got.ended_at)).getTime()
    expect(endedMs).toBe(startedMs + (1800 + 120 + 30) * 1000)
    expect(endedMs).toBeLessThan(readMs)
  }, 90_000)
})
