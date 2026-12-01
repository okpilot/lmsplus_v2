import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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

/** #1778 PR 3.16e: end_actor. */
describe('RPC: end_actor', () => {
  const suffix = fixtureSuffix()
  let org = ''
  let subjectId = ''
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  const ids: Record<string, string> = {}
  const clients: Record<string, Client> = {}
  const userIds: string[] = []
  let n = 0
  type Fx = { org: string; userIds: string[] }
  const mainFx: Fx = { org: '', userIds }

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
    mainFx.org = org
    await mkUser(mainFx, 'a1', 'admin')
    await mkUser(mainFx, 'i1', 'instructor')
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
    try {
      await cleanupTestData({ admin, orgId: org, userIds })
    } catch (e) {
      cleaned = false
      errors.push(e)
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
  const end = (c: Client, s: string, text = 'Copied notes') =>
    c.rpc(FN, { p_session_id: s, p_text: text } as never)
  const endAdmin = (s: string) => end(clients.a1 as Client, s)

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

  it('T4: the migration backfill maps audit actor_role admin/instructor to admin/invigilator, no audit to invigilator, NULL stays NULL', async () => {
    const mig = readFileSync(
      join(
        __dirname,
        '../../../../supabase/migrations/20261130000890_end_actor_and_end_internal_attempt.sql',
      ),
      'utf8',
    )
    const m = mig.match(/UPDATE public\.quiz_sessions q[\s\S]*?WHERE q\.end_reason IS NOT NULL;/)
    expect(m, 'backfill statement').not.toBeNull()
    const ended = async (actor: 'admin' | 'invigilator') => {
      const key = `s${++n}`
      const student = await mkUser(mainFx, key, 'student')
      const sit = await sitting({ day: 0, hour: 23, open: true })
      const entry = await enter(sit, student)
      const sid = idOf(
        await admin
          .from('quiz_sessions')
          .insert({
            organization_id: org,
            student_id: student,
            mode: 'internal_exam',
            subject_id: subjectId,
            config: { pass_mark: 75, question_ids: [] },
            total_questions: 0,
            started_at: new Date(Date.now() - 60_000).toISOString(),
          })
          .select('id')
          .single(),
        'running session',
      )
      await code(entry, student, sid)
      const c = actor === 'admin' ? (clients.a1 as Client) : (clients.i1 as Client)
      expect(
        (
          await c.rpc('end_internal_attempt', {
            p_session_id: sid,
            p_reason: 'misconduct',
            p_text: 'x',
          })
        ).error,
      ).toBeNull()
      return sid
    }
    const sAdmin = await ended('admin')
    const sInstr = await ended('invigilator')
    const sNone = (await attempt()).session
    const sNull = (await attempt()).session
    const noAudit = rows(
      await admin
        .from('audit_events')
        .select('id')
        .eq('event_type', 'internal_exam.attempt_ended')
        .eq('resource_id', sNone),
      'no-audit precondition',
    )
    expect(noAudit, 'precondition: sNone has no attempt_ended audit').toHaveLength(0)
    const r = psql(`BEGIN;
      ALTER TABLE public.quiz_sessions DROP CONSTRAINT quiz_sessions_end_actor_reason_chk;
      UPDATE public.quiz_sessions SET end_actor = NULL WHERE id IN ('${sAdmin}', '${sInstr}');
      UPDATE public.quiz_sessions SET end_reason = 'misconduct', end_reason_text = 'x', voided_at = now(), passed = NULL, score_percentage = NULL, end_actor = NULL WHERE id = '${sNone}';
      INSERT INTO public.audit_events (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
        VALUES ('${org}', '${ids.a1}', 'admin', 'internal_exam.attempt_ended', 'quiz_session', '${sAdmin}', '{}'),
               ('${org}', '${ids.i1}', 'instructor', 'internal_exam.attempt_ended', 'quiz_session', '${sInstr}', '{}');
      ${(m as RegExpMatchArray)[0].replace('WHERE q.end_reason IS NOT NULL', `WHERE q.end_reason IS NOT NULL AND q.id IN ('${sAdmin}', '${sInstr}', '${sNone}')`)}
      SELECT q.id || '=' || coalesce(q.end_actor, 'NULL') FROM public.quiz_sessions q WHERE q.id IN ('${sAdmin}', '${sInstr}', '${sNone}', '${sNull}') ORDER BY 1;
      ROLLBACK;`)
    expect(r.err).toBe('')
    const got = new Map(
      r.out
        .split('\n')
        .filter((l) => l.includes('='))
        .map((l) => l.split('=') as [string, string]),
    )
    expect(got.get(sAdmin)).toBe('admin')
    expect(got.get(sInstr)).toBe('invigilator')
    expect(got.get(sNone)).toBe('invigilator')
    expect(got.get(sNull)).toBe('NULL')
  }, 120_000)

  it('T4: a NULL end_actor with a set end_reason is rejected', async () => {
    const w = await attempt()
    expect((await endAdmin(w.session)).error).toBeNull()
    expect(await actorOf(w.session), 'precondition: staff-ended').toBe('admin')
    const r = psql(`UPDATE public.quiz_sessions SET end_actor = NULL WHERE id = '${w.session}';`)
    expect(r.err).toMatch(/violates check constraint "quiz_sessions_end_actor_reason_chk"/)
    expect(await actorOf(w.session)).toBe('admin')
  }, 60_000)

  it('T5: every function this PR defines or redefines keeps its ACL', () => {
    const pub = [
      'public.end_internal_attempt(uuid, text, text)',
      'public.end_finished_attempt_misconduct(uuid, text)',
      'public.list_invigilation_roster(uuid, integer, integer)',
      'public.list_my_internal_exam_history()',
      'public.list_exam_sitting_roster(uuid, text, integer, integer, text)',
    ]
    for (const f of pub) {
      const r = psql(
        `SELECT has_function_privilege('public', '${f}'::regprocedure, 'EXECUTE') || ':' || has_function_privilege('anon', '${f}'::regprocedure, 'EXECUTE') || ':' || has_function_privilege('authenticated', '${f}'::regprocedure, 'EXECUTE');`,
      )
      expect(r.err, f).toBe('')
      expect(r.out, f).toBe('false:false:true')
    }
  })

  it('T6: the owner sees end_actor in own history, a peer student sees no row for it', async () => {
    const w = await attempt()
    expect((await endAdmin(w.session)).error).toBeNull()
    const peer = await attempt()
    const own = rows(await w.client.rpc('list_my_internal_exam_history'), 'own')
    expect(own.find((h) => h.id === w.session)?.end_actor).toBe('admin')
    const theirs = rows(await peer.client.rpc('list_my_internal_exam_history'), 'peer')
    expect(theirs.find((h) => h.id === w.session)).toBeUndefined()
    expect(theirs.find((h) => h.id === peer.session)?.end_actor).toBeNull()
  }, 60_000)
})
