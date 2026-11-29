import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { psql } from './psql'
import { seedQuestions, seedReferenceData } from './seed'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

/** #1778 PR 3.11: sitting codes require a declaration version at start. */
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

describe('RPC: start_internal_exam_session require declaration (#1778 3.11)', () => {
  let orgId: string
  let adminId: string
  let subjectId: string
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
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
          code: `RD${suffix}${++n}`.slice(0, 30),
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
          code: `RL${suffix}${++n}`.slice(0, 30),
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
  const startedAudits = async (studentId: string) =>
    must<Array<{ metadata: Record<string, unknown> }>>(
      await admin
        .from('audit_events')
        .select('metadata')
        .eq('event_type', 'internal_exam.started')
        .eq('actor_id', studentId),
      'audits',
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
    expect(await startedAudits(s.id)).toEqual([])
  }

  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `Req Decl ${suffix}`, slug: `rd-${suffix}` })
    const email = `rd-adm-${suffix}@test.local`
    adminId = await createTestUser({ admin, orgId, email, password: PW, role: 'admin' })
    userIds.push(adminId)
    refs = await seedReferenceData({
      admin,
      subjectCode: `RDA${suffix}`,
      subjectName: `Req Decl ${suffix}`,
      topicCode: `RDA${suffix}-01`,
      topicName: `Req Decl Topic ${suffix}`,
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

  it('AC1: an admitted sitting code with the version omitted raises declaration_required and stays untouched', async () => {
    const s = await student('rd1')
    const w = await world(s, { admitted: true })
    expect(msg(await start(s, w.code))).toBe('declaration_required')
    await expectUntouched(s, w.codeId)
  })

  it('AC2: an explicit null version raises declaration_required and stays untouched', async () => {
    const s = await student('rd2')
    const w = await world(s, { admitted: true })
    expect(msg(await start(s, w.code, null))).toBe('declaration_required')
    await expectUntouched(s, w.codeId)
  })

  it('AC3: a legacy code starts with no version, stores NULL and audits a null version', async () => {
    const s = await student('rd3a')
    const c = await legacyCode(s)
    expect(msg(await start(s, c.code))).toBe('ok')
    expect((await sessionsOf(s.id))[0]).toMatchObject({
      declaration_version: null,
      declaration_accepted_at: null,
    })
    expect(await startedAudit(s.id)).toHaveProperty('declaration_version', null)
  })

  it('AC3: a legacy code starts with an explicit null version', async () => {
    const s = await student('rd3b')
    const c = await legacyCode(s)
    expect(msg(await start(s, c.code, null))).toBe('ok')
    expect((await sessionsOf(s.id))[0]).toMatchObject({ declaration_version: null })
  })

  it.each([['remote-v1'], [''], ['x'.repeat(41)]])(
    'AC3: a legacy code starts with version %j and ignores it',
    async (version) => {
      const s = await student('rd3c')
      const c = await legacyCode(s)
      expect(msg(await start(s, c.code, version))).toBe('ok')
      expect((await sessionsOf(s.id))[0]).toMatchObject({
        declaration_version: null,
        declaration_accepted_at: null,
      })
    },
  )

  it('AC4: the literal of each mode starts the sitting code and is stored with a fresh accepted_at', async () => {
    for (const [mode, version] of [
      ['remote', 'remote-v1'],
      ['in_person', 'in-person-v1'],
    ] as const) {
      const s = await student('rd4')
      const w = await world(s, { mode, admitted: true })
      expect(msg(await start(s, w.code, version)), mode).toBe('ok')
      const row = (await sessionsOf(s.id))[0] as Record<string, string>
      expect(row.declaration_version).toBe(version)
      expect(
        Math.abs(Date.now() - new Date(row.declaration_accepted_at as string).getTime()),
      ).toBeLessThan(5000)
      expect(await startedAudit(s.id)).toHaveProperty('declaration_version', version)
    }
  })

  it('AC5: wrong-mode, empty, blank, 41-char and 40-char non-literal versions raise invalid_declaration_version', async () => {
    const cases: Array<['remote' | 'in_person', string]> = [
      ['remote', 'in-person-v1'],
      ['in_person', 'remote-v1'],
      ['remote', ''],
      ['remote', '   '],
      ['remote', 'x'.repeat(41)],
      ['remote', 'x'.repeat(40)],
    ]
    for (const [mode, version] of cases) {
      const s = await student('rd5')
      const w = await world(s, { mode, admitted: true })
      expect(msg(await start(s, w.code, version)), `${mode}/${version.length}`).toBe(
        'invalid_declaration_version',
      )
      await expectUntouched(s, w.codeId)
    }
  })

  it('AC6: an unadmitted sitting code with a NULL version raises not_admitted, not declaration_required', async () => {
    const s = await student('rd6a')
    const w = await world(s)
    expect(msg(await start(s, w.code))).toBe('not_admitted')
    expect(msg(await start(s, w.code, null))).toBe('not_admitted')
    await expectUntouched(s, w.codeId)
  })

  it('AC6: a non-open sitting with a NULL version raises sitting_not_open, not declaration_required', async () => {
    const s = await student('rd6b')
    const w = await world(s, { state: 'scheduled' })
    expect(msg(await start(s, w.code))).toBe('sitting_not_open')
    expect(msg(await start(s, w.code, null))).toBe('sitting_not_open')
    await expectUntouched(s, w.codeId)
  })

  it('AC7: after declaration_required the code is reusable with the valid literal', async () => {
    const s = await student('rd7')
    const w = await world(s, { admitted: true })
    expect(msg(await start(s, w.code))).toBe('declaration_required')
    expect(await consumedAt(w.codeId)).toBeNull()
    expect(msg(await start(s, w.code, 'remote-v1'))).toBe('ok')
    expect(await consumedAt(w.codeId)).not.toBeNull()
    expect(await sessionsOf(s.id)).toHaveLength(1)
  })

  it('AC8: check_declaration_version stays unexecutable by clients and has one overload', async () => {
    const sig = 'private.check_declaration_version(text,text)'
    for (const role of ['anon', 'authenticated']) {
      expect(sql1(`SELECT has_function_privilege('${role}', '${sig}', 'EXECUTE');`), role).toBe('f')
    }
    expect(
      sql1(
        `SELECT count(*) FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE p.oid = '${sig}'::regprocedure AND a.grantee = 0;`,
      ),
    ).toBe('0')
    const s = await student('rd8')
    const r = (await s.client.rpc('check_declaration_version', {
      p_mode: 'remote',
      p_version: null,
    })) as unknown as Res
    expect(r.error?.code).toBe('PGRST202')
  })

  it('AC8: start_internal_exam_session keeps one two-argument overload executable by authenticated only', () => {
    const sig = 'public.start_internal_exam_session(text, text)'
    expect(
      sql1("SELECT count(*) FROM pg_proc WHERE proname = 'start_internal_exam_session';"),
    ).toBe('1')
    expect(sql1(`SELECT has_function_privilege('authenticated', '${sig}', 'EXECUTE');`)).toBe('t')
    expect(sql1(`SELECT has_function_privilege('anon', '${sig}', 'EXECUTE');`)).toBe('f')
    expect(
      sql1(
        `SELECT count(*) FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE p.oid = '${sig}'::regprocedure AND a.grantee = 0;`,
      ),
    ).toBe('0')
  })

  it('AC9: a student cannot write the declaration columns', async () => {
    const s = await student('rd9')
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
  })
})
