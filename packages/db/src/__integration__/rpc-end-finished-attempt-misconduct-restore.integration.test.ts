import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { psql } from './psql'
import { seedReferenceData } from './seed'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

const admin = getAdminClient()
const PW = 'test-pass-123'
const FN = 'end_finished_attempt_misconduct'
const DAY = 86_400_000
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>
type Row = Record<string, unknown>
type Res = { data: unknown; error: { message: string } | null }
const isRow = (d: unknown): d is Row => typeof d === 'object' && d !== null && !Array.isArray(d)
const must = (r: Res, label: string): unknown => {
  expect(r.error, label).toBeNull()
  expect(r.data, label).not.toBeNull()
  return r.data
}
const ok = (r: Res, label: string): void => {
  expect(r.error, label).toBeNull()
}
const one = (r: Res, label: string): Row => {
  const d = must(r, label)
  if (!isRow(d)) throw new Error(`${label}: expected row`)
  return d
}
const rows = (r: Res, label: string): Row[] => {
  const d = must(r, label)
  if (!Array.isArray(d)) throw new Error(`${label}: expected array`)
  const out = d.filter(isRow)
  if (out.length !== d.length) throw new Error(`${label}: non-object element`)
  return out
}
const str = (v: unknown, label: string): string => {
  if (typeof v !== 'string') throw new Error(`${label}: expected string`)
  return v
}
const idOf = (r: Res, label: string): string => str(one(r, label).id, `${label}.id`)
const at = (offsetDays: number, hour = 9) => {
  const d = new Date()
  d.setUTCHours(hour, 0, 0, 0)
  return new Date(d.getTime() + offsetDays * DAY).toISOString()
}

/** #1778 PR 3.16e amendment: voiding a passed attempt restores pruned entries; end_actor. */
describe(`RPC: ${FN} restore and actor`, () => {
  const suffix = fixtureSuffix()
  let org = ''
  let otherOrg = ''
  let subjectId = ''
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  const ids: Record<string, string> = {}
  const clients: Record<string, Client> = {}
  const userIds: string[] = []
  const otherUserIds: string[] = []
  let n = 0
  type Fx = { org: string; userIds: string[] }
  const mainFx: Fx = { org: '', userIds }
  const otherFx: Fx = { org: '', userIds: otherUserIds }

  async function mkUser(fx: Fx, t: string, role: 'admin' | 'instructor' | 'student') {
    const email = `er-${t}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId: fx.org, email, password: PW, role })
    fx.userIds.push(id)
    ids[t] = id
    clients[t] = await getAuthenticatedClient({ email, password: PW })
    return id
  }

  beforeAll(async () => {
    org = await createTestOrg({ admin, name: `er ${suffix}`, slug: `er-${suffix}` })
    otherOrg = await createTestOrg({ admin, name: `ero ${suffix}`, slug: `ero-${suffix}` })
    mainFx.org = org
    otherFx.org = otherOrg
    await mkUser(mainFx, 'a1', 'admin')
    await mkUser(mainFx, 'i1', 'instructor')
    await mkUser(otherFx, 'b1', 'admin')
    refs = await seedReferenceData({
      admin,
      subjectCode: `ER${suffix}`,
      subjectName: `Er ${suffix}`,
      topicCode: `ER${suffix}-01`,
      topicName: `Er Topic ${suffix}`,
    })
    subjectId = refs.subjectId
    ok(
      await admin.from('exam_configs').insert({
        organization_id: org,
        subject_id: subjectId,
        enabled: true,
        total_questions: 10,
        time_limit_seconds: 1800,
        pass_mark: 75,
      }),
      'exam config',
    )
  }, 120_000)
  afterAll(async () => {
    const errors: unknown[] = []
    let cleaned = true
    for (const [orgId, l] of [
      [org, userIds],
      [otherOrg, otherUserIds],
    ] as const) {
      try {
        await cleanupTestData({ admin, orgId, userIds: l })
      } catch (e) {
        cleaned = false
        errors.push(e)
      }
    }
    if (cleaned) {
      try {
        await cleanupReferenceData({ admin, refs: [refs] })
      } catch (e) {
        errors.push(e)
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, 'afterAll cleanup failed')
  }, 120_000)

  type W = { student: string; client: Client; sitting: string; entry: string; session: string }

  async function sitting(o: { day?: number; hour?: number; open?: boolean } = {}) {
    const row: Row = {
      organization_id: org,
      scheduled_at: at(o.day ?? 1, o.hour ?? 9),
      mode: 'remote',
      invigilator_id: ids.i1,
      created_by: ids.a1,
    }
    if (o.open) {
      row.started_at = new Date(Date.now() - 5000).toISOString()
      row.started_by = ids.a1
    }
    return idOf(await admin.from('exam_sittings').insert(row).select('id').single(), 'sitting')
  }
  async function enter(sit: string, student: string) {
    must(
      await admin
        .from('exam_sitting_candidates')
        .insert({ organization_id: org, sitting_id: sit, user_id: student })
        .select('id')
        .single(),
      'candidate',
    )
    return idOf(
      await admin
        .from('exam_sitting_entries')
        .insert({ organization_id: org, sitting_id: sit, user_id: student, subject_id: subjectId })
        .select('id')
        .single(),
      'entry',
    )
  }
  async function code(entry: string, student: string, consumedBy?: string) {
    const row: Row = {
      code: `ER${suffix}${++n}`,
      subject_id: subjectId,
      student_id: student,
      issued_by: ids.a1,
      organization_id: org,
      sitting_entry_id: entry,
      expires_at: new Date(Date.now() + 7_200_000).toISOString(),
    }
    if (consumedBy) {
      row.consumed_at = new Date().toISOString()
      row.consumed_session_id = consumedBy
    }
    return idOf(await admin.from('internal_exam_codes').insert(row).select('id').single(), 'code')
  }
  async function session(student: string, o: { ended?: boolean; passed?: boolean } = {}) {
    return idOf(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: org,
          student_id: student,
          mode: 'internal_exam',
          subject_id: subjectId,
          config: { pass_mark: 75, question_ids: [] },
          total_questions: 0,
          started_at: new Date(Date.now() - 3_600_000).toISOString(),
          ended_at: o.ended === false ? null : new Date(Date.now() - 1_800_000).toISOString(),
          passed: o.ended === false ? null : (o.passed ?? true),
        })
        .select('id')
        .single(),
      'session',
    )
  }
  /** Student with an attempt in open sitting A (default: finished, passed). */
  async function attempt(o: { ended?: boolean; passed?: boolean } = {}): Promise<W> {
    const key = `s${++n}`
    const student = await mkUser(mainFx, key, 'student')
    const sit = await sitting({ day: 0, hour: 23, open: true })
    const entry = await enter(sit, student)
    const s = await session(student, o)
    await code(entry, student, s)
    return { student, client: clients[key] as Client, sitting: sit, entry, session: s }
  }
  const prune = async (sit: string) =>
    must(
      await (clients.a1 as Client).rpc('get_exam_sitting_summary', { p_sitting_id: sit }),
      'prune',
    )
  /** Entry in a new scheduled sitting, then removed by prune. */
  async function pruned(w: W, o: { code?: boolean; day?: number; hour?: number } = {}) {
    const b = await sitting({ day: o.day ?? 1, hour: o.hour ?? 9 })
    const entry = await enter(b, w.student)
    const oldCode = o.code === false ? null : await code(entry, w.student)
    await prune(b)
    const gone = one(
      await admin.from('exam_sitting_entries').select('deleted_at').eq('id', entry).single(),
      'old entry',
    )
    expect(gone.deleted_at, 'precondition: pruned').not.toBeNull()
    return { sitting: b, entry, oldCode }
  }
  const end = (c: Client, s: string, text = 'Copied notes') =>
    c.rpc(FN, { p_session_id: s, p_text: text } as never)
  const endAdmin = (s: string) => end(clients.a1 as Client, s)
  const liveEntries = async (sit: string, student: string) =>
    rows(
      await admin
        .from('exam_sitting_entries')
        .select('id')
        .eq('sitting_id', sit)
        .eq('user_id', student)
        .is('deleted_at', null),
      'live entries',
    )
  const restoredAudits = async (sit: string) =>
    rows(
      await admin
        .from('audit_events')
        .select('metadata, actor_role')
        .eq('event_type', 'exam_sitting.entry_auto_restored')
        .eq('resource_id', sit),
      'restored audits',
    )
  const codesOf = async (entry: string) =>
    rows(
      await admin
        .from('internal_exam_codes')
        .select('id, consumed_at, voided_at, void_reason, expires_at')
        .eq('sitting_entry_id', entry),
      'codes',
    )

  it('R1: voiding a passed attempt restores the pruned entry as a fresh entry with a fresh code and an audit row', async () => {
    const w = await attempt()
    const b = await pruned(w)
    expect((await liveEntries(b.sitting, w.student)).length).toBe(0)
    expect((await endAdmin(w.session)).error).toBeNull()
    const live = await liveEntries(b.sitting, w.student)
    expect(live).toHaveLength(1)
    const fresh = str(live[0]?.id, 'fresh entry id')
    expect(fresh).not.toBe(b.entry)
    const old = await codesOf(b.entry)
    expect(old).toHaveLength(1)
    expect(old[0]?.void_reason).toBe('passed_elsewhere')
    const fc = await codesOf(fresh)
    expect(fc).toHaveLength(1)
    expect(fc[0]?.consumed_at).toBeNull()
    expect(fc[0]?.voided_at).toBeNull()
    expect(new Date(str(fc[0]?.expires_at, 'expires_at')).getTime()).toBeGreaterThan(Date.now())
    const a = await restoredAudits(b.sitting)
    expect(a).toHaveLength(1)
    expect(a[0]?.actor_role).toBe('admin')
    expect(a[0]?.metadata).toMatchObject({
      sitting_id: b.sitting,
      old_entry_id: b.entry,
      entry_id: fresh,
      student_id: w.student,
      subject_id: subjectId,
      restored_from_session_id: w.session,
      code_issued: true,
    })
  })

  it('R2: nothing is restored into a closed or day-ended sitting and the void still succeeds', async () => {
    const closed = await attempt()
    const cb = await pruned(closed)
    must(
      await admin
        .from('exam_sittings')
        .update({
          started_at: new Date(Date.now() - 4000).toISOString(),
          started_by: ids.a1,
          closed_at: new Date(Date.now() - 2000).toISOString(),
          closed_by: ids.a1,
        })
        .eq('id', cb.sitting)
        .select('id'),
      'close B',
    )
    expect((await endAdmin(closed.session)).error).toBeNull()
    expect(await liveEntries(cb.sitting, closed.student)).toHaveLength(0)
    expect(await restoredAudits(cb.sitting)).toHaveLength(0)
    expect((await endAdmin(closed.session)).error?.message).toBe('attempt_voided')

    const ended = await attempt()
    const eb = await pruned(ended)
    must(
      await admin
        .from('exam_sittings')
        .update({ scheduled_at: at(-2) })
        .eq('id', eb.sitting)
        .select('id'),
      'day-ended B',
    )
    expect((await endAdmin(ended.session)).error).toBeNull()
    expect(await liveEntries(eb.sitting, ended.student)).toHaveLength(0)
    expect(await restoredAudits(eb.sitting)).toHaveLength(0)
  })

  it('R3: another standing pass for the pair blocks the restore and the void succeeds', async () => {
    const w = await attempt()
    const b = await pruned(w)
    await session(w.student, { passed: true })
    expect((await endAdmin(w.session)).error).toBeNull()
    expect(await liveEntries(b.sitting, w.student)).toHaveLength(0)
    expect(await restoredAudits(b.sitting)).toHaveLength(0)
  })

  it('R5: a failed attempt restores nothing, a passed one does', async () => {
    const w = await attempt()
    const b = await pruned(w)
    must(
      await admin.from('quiz_sessions').update({ passed: false }).eq('id', w.session).select('id'),
      'flip',
    )
    expect((await endAdmin(w.session)).error).toBeNull()
    expect(await liveEntries(b.sitting, w.student)).toHaveLength(0)
    expect(await restoredAudits(b.sitting)).toHaveLength(0)
  })

  it('R7: an entry removed without a code is restored without a code', async () => {
    const w = await attempt()
    const b = await pruned(w, { code: false })
    expect((await endAdmin(w.session)).error).toBeNull()
    const live = await liveEntries(b.sitting, w.student)
    expect(live).toHaveLength(1)
    expect(await codesOf(str(live[0]?.id, 'live entry id'))).toHaveLength(0)
    const a = await restoredAudits(b.sitting)
    expect(a[0]?.metadata).toMatchObject({ code_issued: false })
  })

  it('R7: a deactivated student is not restored and the void succeeds', async () => {
    const w = await attempt()
    const b = await pruned(w)
    must(
      await admin
        .from('users')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', w.student)
        .select('id'),
      'deactivate',
    )
    expect((await endAdmin(w.session)).error).toBeNull()
    expect(await liveEntries(b.sitting, w.student)).toHaveLength(0)
    expect(await restoredAudits(b.sitting)).toHaveLength(0)
  })

  it('R9: a live entry for the pair in another scheduled sitting blocks the restore', async () => {
    const w = await attempt()
    const b = await pruned(w)
    const c = await sitting({ day: 2 })
    await enter(c, w.student)
    expect((await endAdmin(w.session)).error).toBeNull()
    expect(await liveEntries(b.sitting, w.student)).toHaveLength(0)
    expect(await liveEntries(c, w.student)).toHaveLength(1)
    expect(await restoredAudits(b.sitting)).toHaveLength(0)
  })

  it('R10: two pruned sittings for one pass restore only the earliest', async () => {
    const w = await attempt()
    const b2 = await pruned(w, { day: 2, hour: 10 })
    const b1 = await pruned(w, { day: 2, hour: 8 })
    expect((await endAdmin(w.session)).error).toBeNull()
    expect(await liveEntries(b1.sitting, w.student)).toHaveLength(1)
    expect(await liveEntries(b2.sitting, w.student)).toHaveLength(0)
  })

  it('R11: a second call is refused and creates no further entries, codes or audits', async () => {
    const w = await attempt()
    const b = await pruned(w)
    expect((await endAdmin(w.session)).error).toBeNull()
    const live = await liveEntries(b.sitting, w.student)
    expect(live).toHaveLength(1)
    const entryId = str(live[0]?.id, 'live entry id')
    const codes = await codesOf(entryId)
    expect((await endAdmin(w.session)).error?.message).toBe('attempt_voided')
    expect(await liveEntries(b.sitting, w.student)).toHaveLength(1)
    expect(await codesOf(entryId)).toEqual(codes)
    expect(await restoredAudits(b.sitting)).toHaveLength(1)
  })

  it('R12: the superseded removal notice leaves the pending and removed lists after a restore', async () => {
    const w = await attempt()
    const b = await pruned(w)
    const a1 = clients.a1 as Client
    const pending = async () =>
      rows(await a1.rpc('get_pending_removal_notices', { p_sitting_id: b.sitting }), 'pending')
    const removed = async () =>
      JSON.stringify(
        must(
          await a1.rpc('list_exam_sitting_removed_entries', { p_sitting_id: b.sitting }),
          'removed',
        ),
      )
    expect((await pending()).map((r) => r.entry_id)).toContain(b.entry)
    expect(await removed()).toContain(b.entry)
    expect((await endAdmin(w.session)).error).toBeNull()
    expect((await pending()).map((r) => r.entry_id)).not.toContain(b.entry)
    expect(await removed()).not.toContain(b.entry)
  })

  it('R12b: a removal notice stays pending and listed when the later entry for the pair was itself removed', async () => {
    const w = await attempt()
    const b = await pruned(w)
    const e2 = idOf(
      await admin
        .from('exam_sitting_entries')
        .insert({
          organization_id: org,
          sitting_id: b.sitting,
          user_id: w.student,
          subject_id: subjectId,
        })
        .select('id')
        .single(),
      'e2',
    )
    const a1 = clients.a1 as Client
    const pending = async () =>
      rows(await a1.rpc('get_pending_removal_notices', { p_sitting_id: b.sitting }), 'pending')
    const removed = async () =>
      JSON.stringify(
        must(
          await a1.rpc('list_exam_sitting_removed_entries', { p_sitting_id: b.sitting }),
          'removed',
        ),
      )
    expect(
      (await pending()).map((r) => r.entry_id),
      're-added: notice superseded',
    ).not.toContain(b.entry)
    expect(await removed(), 're-added: list superseded').not.toContain(b.entry)
    ok(
      await admin
        .from('exam_sitting_entries')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', e2)
        .select('id'),
      'remove e2',
    )
    expect(
      (await pending()).map((r) => r.entry_id),
      'e2 removed: notice returns',
    ).toContain(b.entry)
    expect(await removed(), 'e2 removed: list returns').toContain(b.entry)
  })

  it('R14: an admin of another organisation gets sitting_not_found and nothing is restored', async () => {
    const w = await attempt()
    const b = await pruned(w)
    expect((await end(clients.b1 as Client, w.session)).error?.message).toBe('sitting_not_found')
    expect(await liveEntries(b.sitting, w.student)).toHaveLength(0)
    const s = one(
      await admin.from('quiz_sessions').select('voided_at').eq('id', w.session).single(),
      'session',
    )
    expect(s.voided_at).toBeNull()
  })

  it('R-ACL: restore_pruned_entries exists once, is SECURITY INVOKER with search_path, and no caller role can execute it', () => {
    const r = psql(
      `SELECT count(*) || ':' || coalesce(bool_or(has_function_privilege('public', p.oid, 'EXECUTE')), false) || ':' || coalesce(bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')), false) || ':' || coalesce(bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE')), false) || ':' || coalesce(bool_and(NOT p.prosecdef), false) || ':' || coalesce(bool_and(p.proconfig::text LIKE '%search_path=public, pg_temp%'), false) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname = 'restore_pruned_entries';`,
    )
    expect(r.err).toBe('')
    expect(r.out).toBe('1:false:false:false:true:true')
  })

  /** Actor / label */
  const rosterActor = async (c: Client, sit: string, session: string) => {
    const list = rows(
      await c.rpc('list_invigilation_roster', { p_sitting_id: sit, p_limit: 50, p_offset: 0 }),
      'roster',
    )
    return list.find((r) => r.session_id === session)?.end_actor
  }
  const actorOf = async (s: string) =>
    one(await admin.from('quiz_sessions').select('end_actor').eq('id', s).single(), 'end_actor')
      .end_actor

  it('T1: an instructor ending a running attempt records end_actor invigilator in the row and the rosters', async () => {
    const w = await attempt({ ended: false })
    const r = await (clients.i1 as Client).rpc('end_internal_attempt', {
      p_session_id: w.session,
      p_reason: 'misconduct',
      p_text: 'Phone',
    })
    expect(r.error).toBeNull()
    expect(await actorOf(w.session)).toBe('invigilator')
    expect(await rosterActor(clients.i1 as Client, w.sitting, w.session)).toBe('invigilator')
    const hist = rows(await w.client.rpc('list_my_internal_exam_history'), 'history')
    expect(hist.find((h) => h.id === w.session)?.end_actor).toBe('invigilator')
  })

  it('T2: an admin ending a running attempt through end_internal_attempt records end_actor admin', async () => {
    const w = await attempt({ ended: false })
    const r = await (clients.a1 as Client).rpc('end_internal_attempt', {
      p_session_id: w.session,
      p_reason: 'technical',
      p_text: 'Network',
    })
    expect(r.error).toBeNull()
    expect(await actorOf(w.session)).toBe('admin')
    expect(await rosterActor(clients.a1 as Client, w.sitting, w.session)).toBe('admin')
  })

  it('T3: the misconduct end of a finished attempt records end_actor admin in the roster entry and history', async () => {
    const w = await attempt()
    expect((await endAdmin(w.session)).error).toBeNull()
    expect(await actorOf(w.session)).toBe('admin')
    const entries = rows(
      await (clients.a1 as Client).rpc('list_exam_sitting_roster', {
        p_sitting_id: w.sitting,
        p_q: null,
        p_limit: 50,
        p_offset: 0,
        p_show: 'all',
      }),
      'admin roster',
    ).flatMap((r) => (Array.isArray(r.entries) ? r.entries.filter(isRow) : []))
    expect(entries.length, 'roster entries').toBeGreaterThan(0)
    expect(
      entries.find((e) => e.session_id === w.session)?.end_actor,
      'roster entry for session',
    ).toBe('admin')
    const hist = rows(await w.client.rpc('list_my_internal_exam_history'), 'history')
    expect(hist.find((h) => h.id === w.session)?.end_actor).toBe('admin')
  })

  it('T4: end_actor CHECKs reject a value without end_reason and a value outside the pair, and are validated', async () => {
    const w = await attempt({ ended: false })
    const noReason = psql(
      `UPDATE public.quiz_sessions SET end_actor = 'admin' WHERE id = '${w.session}';`,
    )
    expect(noReason.err).toMatch(/violates check constraint "quiz_sessions_end_actor_reason_chk"/)
    const bad = psql(
      `UPDATE public.quiz_sessions SET end_actor = 'robot', end_reason = 'misconduct', end_reason_text = 'x', voided_at = now(), ended_at = now(), score_percentage = NULL, passed = NULL, correct_count = 0 WHERE id = '${w.session}';`,
    )
    expect(bad.err).toMatch(/violates check constraint "quiz_sessions_end_actor_chk"/)
    const v = psql(
      `SELECT count(*) || ':' || coalesce(bool_and(convalidated), false) FROM pg_constraint WHERE conrelid = 'public.quiz_sessions'::regclass AND pg_get_constraintdef(oid) LIKE '%end_actor%';`,
    )
    expect(v.out).toBe('2:true')
  })

  it('T8: authenticated cannot update end_actor on quiz_sessions', async () => {
    const w = await attempt()
    expect(
      psql(
        `SELECT has_column_privilege('authenticated', 'public.quiz_sessions', 'end_actor', 'UPDATE');`,
      ).out,
      'authenticated has no UPDATE on end_actor',
    ).toBe('f')
    const r = await w.client
      .from('quiz_sessions')
      .update({ end_actor: 'admin' } as never)
      .eq('id', w.session)
      .select('id')
    expect(r.error?.code === '42501' || (r.error === null && (r.data ?? []).length === 0)).toBe(
      true,
    )
    expect(r.error?.message ?? '').not.toMatch(/column .* does not exist/)
    expect(await actorOf(w.session)).toBeNull()
  })

  it('T8: authenticated cannot un-delete an exam sitting entry', async () => {
    const w = await attempt()
    const b = await pruned(w)
    const r = await (clients.a1 as Client)
      .from('exam_sitting_entries')
      .update({ deleted_at: null })
      .eq('id', b.entry)
      .select('id')
    expect(r.error?.code === '42501' || (r.error === null && (r.data ?? []).length === 0)).toBe(
      true,
    )
  })
})
