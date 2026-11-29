import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { psql } from './psql'
import { seedQuestions, seedReferenceData } from './seed'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

/** #1778 PR 3.9: start_internal_exam_session admit gate + declaration version columns. */
const admin = getAdminClient()
const suffix = fixtureSuffix()
const PW = 'test-pass-123'

type Res = { data: unknown; error: { message: string; code?: string } | null }
const msg = (r: Res) => r.error?.message ?? 'ok'
const must = <T = Record<string, unknown>>(r: Res, label: string): T => {
  expect(r.error, label).toBeNull()
  expect(r.data, label).not.toBeNull()
  return r.data as T
}
const sql1 = (q: string) => {
  const r = psql(q)
  expect(r.err, q).toBe('')
  return r.out
}

describe('RPC: start_internal_exam_session admit gate (#1778 3.9)', () => {
  let orgId: string
  let adminId: string
  let subjectId: string
  let questionId: string
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  let adminClient: Awaited<ReturnType<typeof getAuthenticatedClient>>
  let n = 0
  const userIds: string[] = []

  async function student(tag: string) {
    const email = `${tag}-${++n}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId, email, password: PW, role: 'student' })
    userIds.push(id)
    return { id, client: await getAuthenticatedClient({ email, password: PW }) }
  }
  type Stu = Awaited<ReturnType<typeof student>>

  type WorldOpts = {
    mode?: 'remote' | 'in_person'
    state?: 'open' | 'scheduled'
    admitted?: boolean
    subject?: string
  }
  /** sitting + candidate + entry + live code for the student. */
  async function world(s: Stu, o: WorldOpts = {}) {
    const state = o.state ?? 'open'
    const now = new Date()
    const row: Record<string, unknown> = {
      organization_id: orgId,
      scheduled_at:
        state === 'open' ? now.toISOString() : new Date(Date.now() + 3_600_000).toISOString(),
      mode: o.mode ?? 'remote',
      invigilator_id: adminId,
      created_by: adminId,
    }
    if (state === 'open') {
      row.started_at = now.toISOString()
      row.started_by = adminId
    }
    const sid = must<{ id: string }>(
      await admin.from('exam_sittings').insert(row).select('id').single(),
      'sitting',
    ).id
    must(
      await admin
        .from('exam_sitting_candidates')
        .insert({ organization_id: orgId, sitting_id: sid, user_id: s.id })
        .select('id')
        .single(),
      'candidate',
    )
    const stamp = new Date(Date.now() - 30_000).toISOString()
    const admitCols =
      o.admitted === true
        ? { id_checked_at: stamp, id_checked_by: adminId, admitted_at: stamp, admitted_by: adminId }
        : {}
    const eid = must<{ id: string }>(
      await admin
        .from('exam_sitting_entries')
        .insert({
          organization_id: orgId,
          sitting_id: sid,
          user_id: s.id,
          subject_id: o.subject ?? subjectId,
          ...admitCols,
        })
        .select('id')
        .single(),
      'entry',
    ).id
    const code = must<{ id: string; code: string }>(
      await admin
        .from('internal_exam_codes')
        .insert({
          code: `AG${suffix}${++n}`.slice(0, 30),
          subject_id: o.subject ?? subjectId,
          student_id: s.id,
          issued_by: adminId,
          organization_id: orgId,
          sitting_entry_id: eid,
          expires_at: new Date(Date.now() + 7_200_000).toISOString(),
        })
        .select('id, code')
        .single(),
      'code',
    )
    return { sid, eid, codeId: code.id, code: code.code }
  }
  async function legacyCode(s: Stu) {
    return must<{ id: string; code: string }>(
      await admin
        .from('internal_exam_codes')
        .insert({
          code: `AL${suffix}${++n}`.slice(0, 30),
          subject_id: subjectId,
          student_id: s.id,
          issued_by: adminId,
          organization_id: orgId,
          expires_at: new Date(Date.now() + 7_200_000).toISOString(),
        })
        .select('id, code')
        .single(),
      'legacy code',
    )
  }
  const start = (s: Stu, code: string, version?: string | null) =>
    s.client.rpc(
      'start_internal_exam_session',
      version === undefined ? { p_code: code } : { p_code: code, p_declaration_version: version },
    ) as unknown as Promise<Res>
  const consumedAt = async (codeId: string) =>
    must<{ consumed_at: string | null }>(
      await admin.from('internal_exam_codes').select('consumed_at').eq('id', codeId).single(),
      'code row',
    ).consumed_at
  const sessionsOf = async (studentId: string) =>
    must<Array<Record<string, unknown>>>(
      await admin
        .from('quiz_sessions')
        .select('id, declaration_version, declaration_accepted_at, ended_at')
        .eq('student_id', studentId)
        .eq('mode', 'internal_exam')
        .is('deleted_at', null),
      'sessions',
    )
  const startedAudit = async (studentId: string) => {
    const rows = must<Array<{ metadata: Record<string, unknown> }>>(
      await admin
        .from('audit_events')
        .select('metadata')
        .eq('event_type', 'internal_exam.started')
        .eq('actor_id', studentId),
      'audits',
    )
    expect(rows).toHaveLength(1)
    return (rows[0] as { metadata: Record<string, unknown> }).metadata
  }
  const expectUntouched = async (s: Stu, codeId: string) => {
    expect(await consumedAt(codeId)).toBeNull()
    expect(await sessionsOf(s.id)).toEqual([])
  }

  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `Admit Gate ${suffix}`, slug: `ag-${suffix}` })
    const email = `ag-adm-${suffix}@test.local`
    adminId = await createTestUser({ admin, orgId, email, password: PW, role: 'admin' })
    userIds.push(adminId)
    adminClient = await getAuthenticatedClient({ email, password: PW })
    refs = await seedReferenceData({
      admin,
      subjectCode: `AGA${suffix}`,
      subjectName: `Admit Gate ${suffix}`,
      topicCode: `AGA${suffix}-01`,
      topicName: `Admit Gate Topic ${suffix}`,
    })
    subjectId = refs.subjectId
    await seedQuestions({
      admin,
      orgId,
      createdBy: adminId,
      subjectId,
      topicId: refs.topicId,
      count: 5,
    })
    const { data: qs, error: qErr } = await admin
      .from('questions')
      .select('id')
      .eq('subject_id', subjectId)
      .is('deleted_at', null)
      .limit(1)
    if (qErr || !qs?.[0]) throw new Error(`question lookup: ${qErr?.message}`)
    questionId = qs[0].id
    const { data: cfg, error } = await admin
      .from('exam_configs')
      .insert({
        organization_id: orgId,
        subject_id: subjectId,
        enabled: true,
        total_questions: 1,
        time_limit_seconds: 1800,
        pass_mark: 75,
      })
      .select('id')
      .single()
    if (error || !cfg) throw new Error(`exam_config: ${error?.message}`)
    const d = await admin.from('exam_config_distributions').insert({
      exam_config_id: cfg.id,
      topic_id: refs.topicId,
      subtopic_id: null,
      question_count: 1,
    })
    if (d.error) throw new Error(`distribution: ${d.error.message}`)
  })

  afterAll(async () => {
    const errors: unknown[] = []
    try {
      await cleanupTestData({ admin, orgId, userIds })
    } catch (e) {
      errors.push(e)
    }
    if (errors.length === 0) {
      try {
        await cleanupReferenceData({ admin, refs: [refs] })
      } catch (e) {
        errors.push(e)
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, 'teardown failed')
  })

  it('AC1/21: an unadmitted entry of an open sitting cannot start until the invigilator admits it', async () => {
    const s = await student('ag1b')
    const w = await world(s)
    expect(msg(await start(s, w.code, 'remote-v1'))).toBe('not_admitted')
    const a = (await adminClient.rpc('admit_sitting_entry', {
      p_entry_id: w.eid,
    })) as unknown as Res
    expect(a.error).toBeNull()
    expect(msg(await start(s, w.code, 'remote-v1'))).toBe('ok')
  })

  it('AC2: an unadmitted sitting code is neither consumed nor given a session', async () => {
    const s = await student('ag2')
    const w = await world(s)
    expect(msg(await start(s, w.code, 'remote-v1'))).toBe('not_admitted')
    await expectUntouched(s, w.codeId)
  })

  it('AC3: an admitted sitting code starts and the started audit carries declaration_version', async () => {
    const s = await student('ag3')
    const w = await world(s, { admitted: true })
    expect(msg(await start(s, w.code, 'remote-v1'))).toBe('ok')
    expect(await startedAudit(s.id)).toHaveProperty('declaration_version', 'remote-v1')
  })

  it('AC4: a scheduled sitting that is not admitted answers sitting_not_open before not_admitted', async () => {
    const s = await student('ag4')
    const w = await world(s, { state: 'scheduled' })
    expect(msg(await start(s, w.code))).toBe('sitting_not_open')
    await expectUntouched(s, w.codeId)
  })

  it('AC5: a legacy code starts with and without a version, stores NULL and audits a null version', async () => {
    const a = await student('ag5a')
    const ca = await legacyCode(a)
    expect(msg(await start(a, ca.code))).toBe('ok')
    const b = await student('ag5b')
    const cb = await legacyCode(b)
    expect(msg(await start(b, cb.code, 'remote-v1'))).toBe('ok')
    for (const [s, label] of [
      [a, 'without'],
      [b, 'with'],
    ] as const) {
      const rows = await sessionsOf(s.id)
      expect(rows, label).toHaveLength(1)
      expect(rows[0]).toMatchObject({ declaration_version: null, declaration_accepted_at: null })
      expect(await startedAudit(s.id), label).toHaveProperty('declaration_version', null)
    }
  })

  it('AC6: a sitting code stores the version and a fresh accepted_at; without a version it raises declaration_required', async () => {
    const a = await student('ag6a')
    const wa = await world(a, { admitted: true })
    expect(msg(await start(a, wa.code, 'remote-v1'))).toBe('ok')
    const row = (await sessionsOf(a.id))[0] as Record<string, string>
    expect(row.declaration_version).toBe('remote-v1')
    expect(
      Math.abs(Date.now() - new Date(row.declaration_accepted_at as string).getTime()),
    ).toBeLessThan(5000)
    const b = await student('ag6b')
    const wb = await world(b, { admitted: true })
    expect(msg(await start(b, wb.code))).toBe('declaration_required')
    await expectUntouched(b, wb.codeId)
  })

  it('AC7: wrong-mode, empty, blank, unknown and 41-char versions are rejected without consuming the code', async () => {
    const cases: Array<['remote' | 'in_person', string]> = [
      ['remote', 'in-person-v1'],
      ['in_person', 'remote-v1'],
      ['remote', ''],
      ['remote', '   '],
      ['remote', 'bogus-v9'],
      ['remote', 'x'.repeat(41)],
    ]
    for (const [mode, version] of cases) {
      const s = await student('ag7')
      const w = await world(s, { mode, admitted: true })
      expect(msg(await start(s, w.code, version)), `${mode}/${version}`).toBe(
        'invalid_declaration_version',
      )
      await expectUntouched(s, w.codeId)
    }
  })

  it('AC8: the version matching the sitting mode is accepted and stored', async () => {
    for (const [mode, version] of [
      ['remote', 'remote-v1'],
      ['in_person', 'in-person-v1'],
    ] as const) {
      const s = await student('ag8')
      const w = await world(s, { mode, admitted: true })
      expect(msg(await start(s, w.code, version)), mode).toBe('ok')
      expect((await sessionsOf(s.id))[0]).toMatchObject({ declaration_version: version })
      expect(await startedAudit(s.id)).toHaveProperty('declaration_version', version)
    }
  })

  it('AC9: a NULL version on a sitting code raises declaration_required', async () => {
    const s = await student('ag9')
    const w = await world(s, { admitted: true })
    expect(msg(await start(s, w.code, null))).toBe('declaration_required')
    await expectUntouched(s, w.codeId)
  })

  it('AC10: a legacy code ignores any version string, including a wrong one', async () => {
    const s = await student('ag10')
    const c = await legacyCode(s)
    expect(msg(await start(s, c.code, 'in-person-v1-WRONG'))).toBe('ok')
    expect((await sessionsOf(s.id))[0]).toMatchObject({
      declaration_version: null,
      declaration_accepted_at: null,
    })
  })

  it('AC11: a student cannot write the declaration columns', async () => {
    const s = await student('ag11')
    const w = await world(s, { admitted: true })
    expect(msg(await start(s, w.code, 'remote-v1'))).toBe('ok')
    const sid = (await sessionsOf(s.id))[0]?.id as string
    for (const patch of [
      { declaration_version: 'remote-v1' },
      { declaration_accepted_at: new Date().toISOString() },
    ]) {
      const r = await s.client.from('quiz_sessions').update(patch).eq('id', sid).select('id')
      expect(r.error?.code, JSON.stringify(patch)).toBe('42501')
    }
    for (const col of ['declaration_version', 'declaration_accepted_at']) {
      expect(
        sql1(
          `SELECT has_column_privilege('authenticated', 'public.quiz_sessions', '${col}', 'UPDATE');`,
        ),
        col,
      ).toBe('f')
    }
  })

  it('AC12: execute on the two-argument signature is limited to authenticated', async () => {
    const sig = 'public.start_internal_exam_session(text, text)'
    expect(sql1(`SELECT has_function_privilege('authenticated', '${sig}', 'EXECUTE');`)).toBe('t')
    expect(sql1(`SELECT has_function_privilege('anon', '${sig}', 'EXECUTE');`)).toBe('f')
    expect(
      sql1(
        `SELECT count(*) FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE p.oid = '${sig}'::regprocedure AND a.grantee = 0;`,
      ),
    ).toBe('0')
  })

  it('AC13: the one-argument call shape works for legacy codes and raises declaration_required for sitting codes', async () => {
    const s = await student('ag13a')
    const w = await world(s, { admitted: true })
    expect(msg(await start(s, w.code))).toBe('declaration_required')
    const l = await student('ag13b')
    const c = await legacyCode(l)
    expect(msg(await start(l, c.code))).toBe('ok')
  })

  it('AC14: exactly one start_internal_exam_session overload exists and it takes two arguments', () => {
    expect(
      sql1("SELECT count(*) FROM pg_proc WHERE proname = 'start_internal_exam_session';"),
    ).toBe('1')
    expect(
      sql1("SELECT pronargs FROM pg_proc WHERE proname = 'start_internal_exam_session';"),
    ).toBe('2')
    expect(
      sql1("SELECT to_regprocedure('public.start_internal_exam_session(text)') IS NULL;"),
    ).toBe('t')
  })

  it.each([
    ['check_declaration_version', 'text, text'],
    ['overdue_internal_session', 'uuid, uuid, uuid'],
  ])('AC14b/14c: private helper %s is unique and not executable by clients', async (name, args) => {
    expect(
      sql1(
        `SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname = '${name}';`,
      ),
    ).toBe('1')
    const sig = `private.${name}(${args})`
    for (const role of ['anon', 'authenticated']) {
      expect(sql1(`SELECT has_function_privilege('${role}', '${sig}', 'EXECUTE');`), role).toBe('f')
    }
    expect(
      sql1(
        `SELECT count(*) FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE p.oid = '${sig}'::regprocedure AND a.grantee = 0;`,
      ),
    ).toBe('0')
    const s = await student('ag14b')
    const r = (await s.client.rpc(name, {})) as unknown as Res
    expect(r.error).not.toBeNull()
  })

  async function overdueWorld(tag: string, timeLimit: number, startedAgoMs: number) {
    const s = await student(tag)
    const w = await world(s, { admitted: true })
    const old = must<{ id: string }>(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: orgId,
          student_id: s.id,
          mode: 'internal_exam',
          subject_id: subjectId,
          config: { pass_mark: 75, question_ids: [questionId] },
          total_questions: 1,
          time_limit_seconds: timeLimit,
          started_at: new Date(Date.now() - startedAgoMs).toISOString(),
        })
        .select('id')
        .single(),
      'old session',
    )
    return { s, w, old }
  }

  it('AC14d: a session past its limit plus grace is auto-completed by a new start', async () => {
    const { s, w, old } = await overdueWorld('ag14d1', 60, 3_600_000)
    expect(msg(await start(s, w.code, 'remote-v1'))).toBe('ok')
    const rows = await sessionsOf(s.id)
    const o = rows.find((r) => r.id === old.id)
    expect(o).toBeDefined()
    expect(o?.ended_at).not.toBeNull()
  })

  it('AC14d: a session inside its limit plus grace blocks a new start with active_session_exists', async () => {
    const { s, w, old } = await overdueWorld('ag14d2', 1800, 60_000)
    expect(msg(await start(s, w.code, 'remote-v1'))).toBe('active_session_exists')
    expect(await consumedAt(w.codeId)).toBeNull()
    const rows = await sessionsOf(s.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: old.id, ended_at: null })
  })

  it('AC15: the return row keeps its six fields', async () => {
    const s = await student('ag15')
    const w = await world(s, { admitted: true })
    const r = await start(s, w.code, 'remote-v1')
    expect(r.error).toBeNull()
    const row = (Array.isArray(r.data) ? r.data[0] : r.data) as Record<string, unknown>
    expect(Object.keys(row).sort()).toEqual(
      [
        'pass_mark',
        'question_ids',
        'session_id',
        'started_at',
        'time_limit_seconds',
        'total_questions',
      ].sort(),
    )
  })
})
