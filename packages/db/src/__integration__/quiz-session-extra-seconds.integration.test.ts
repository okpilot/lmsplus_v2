// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { clearActiveSessions } from './cleanup'
import {
  backdateSession,
  claimSession,
  DEVICE,
  type FinishResult,
  finishSession,
  OTHER_DEVICE,
  RIGHT,
  saveAnswers,
} from './finish-fixture'
import { auditMetadata, sessionRow } from './finish-readers'
import { requireRpcResult } from './guards'
import { psql } from './psql'
import { insertSession, type ProgressFixture, setupProgressFixture } from './quiz-progress-fixture'

const T = 60

describe('quiz_sessions.extra_seconds and private.session_deadline (#1778 3.12a)', () => {
  let f: ProgressFixture

  beforeAll(async () => {
    f = await setupProgressFixture('extrasec')
  })
  afterAll(async () => {
    await f.teardown()
  })
  beforeEach(async () => {
    await clearActiveSessions({ admin: f.admin, orgId: f.orgId })
  })

  const mc = (i: number) => f.mcIds[i] ?? ''
  const setExtra = (id: string, extra: number) =>
    f.admin
      .from('quiz_sessions')
      .update({ extra_seconds: extra })
      .eq('id', id)
      .select('id')
      .single()
  const newInternal = async () =>
    insertSession({ f, mode: 'internal_exam', questionIds: [mc(0), mc(1)], timeLimitSeconds: T })

  it('AC1: extra_seconds is int NOT NULL DEFAULT 0 and a new session holds 0', async () => {
    const col = psql(
      "SELECT data_type || ':' || is_nullable || ':' || column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'quiz_sessions' AND column_name = 'extra_seconds';",
    )
    expect(col.err).toBe('')
    expect(col.out).toBe('integer:NO:0')
    const id = await newInternal()
    const { data, error } = await f.admin
      .from('quiz_sessions')
      .select('extra_seconds')
      .eq('id', id)
      .single()
    expect(error).toBeNull()
    expect(data?.extra_seconds).toBe(0)
  })

  it('AC2: CHECK rejects 1801 and -1 with 23514 and accepts 0 and 1800', async () => {
    const id = await newInternal()
    for (const bad of [1801, -1]) {
      const { error } = await setExtra(id, bad)
      expect(error?.code, String(bad)).toBe('23514')
      expect(error?.message, String(bad)).toContain('quiz_sessions_extra_seconds_range')
    }
    for (const ok of [0, 1800]) {
      const { error } = await setExtra(id, ok)
      expect(error, String(ok)).toBeNull()
    }
  })

  it('AC3: CHECK rejects extra_seconds > 0 on mock_exam and vfr_rt_exam', async () => {
    for (const mode of ['mock_exam', 'vfr_rt_exam'] as const) {
      await clearActiveSessions({ admin: f.admin, orgId: f.orgId })
      const id = await insertSession({ f, mode, questionIds: [mc(0)], timeLimitSeconds: T })
      const { error } = await setExtra(id, 1)
      expect(error?.code, mode).toBe('23514')
      expect(error?.message, mode).toContain('quiz_sessions_extra_seconds_internal_chk')
      const { error: zero } = await setExtra(id, 0)
      expect(zero, mode).toBeNull()
    }
  })

  it('AC4: a student UPDATE of extra_seconds is denied with 42501, alone or beside a granted column', async () => {
    const id = await newInternal()
    const alone = await f.student.from('quiz_sessions').update({ extra_seconds: 1800 }).eq('id', id)
    expect(alone.error?.code).toBe('42501')
    const mixed = await f.student
      .from('quiz_sessions')
      .update({ extra_seconds: 1800, deleted_at: new Date().toISOString() })
      .eq('id', id)
    expect(mixed.error?.code).toBe('42501')
    const { data } = await f.admin
      .from('quiz_sessions')
      .select('deleted_at, extra_seconds')
      .eq('id', id)
      .single()
    expect(data?.deleted_at).toBeNull()
    expect(data?.extra_seconds).toBe(0)
  })

  it('AC5: a student INSERT with extra_seconds is denied with 42501', async () => {
    const { error } = await f.student.from('quiz_sessions').insert({
      organization_id: f.orgId,
      student_id: f.studentId,
      mode: 'internal_exam',
      config: { question_ids: [mc(0)] },
      total_questions: 1,
      time_limit_seconds: T,
      extra_seconds: 1800,
    })
    expect(error?.code).toBe('42501')
    const { out, err } = psql(
      "select has_column_privilege('authenticated', 'public.quiz_sessions', 'extra_seconds', 'INSERT')",
    )
    expect(err).toBe('')
    expect(out).toBe('f')
  })

  it('AC5: a second student has no column grant, so their PATCH of extra_seconds is denied with 42501', async () => {
    const id = await newInternal()
    const { error } = await f.other
      .from('quiz_sessions')
      .update({ extra_seconds: 1800 })
      .eq('id', id)
    expect(error?.code).toBe('42501')
    const { data, error: readErr } = await f.admin
      .from('quiz_sessions')
      .select('extra_seconds')
      .eq('id', id)
      .single()
    expect(readErr).toBeNull()
    expect(data?.extra_seconds).toBe(0)
  })

  it('AC6: private.session_deadline is not executable by PUBLIC, anon or authenticated and has one overload', () => {
    const { out, err } = psql(
      "SELECT has_function_privilege('public', p.oid, 'EXECUTE') || ':' || has_function_privilege('anon', p.oid, 'EXECUTE') || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname = 'session_deadline';",
    )
    expect(err).toBe('')
    expect(out).toBe('false:false:false')
  })

  it('AC7: session_deadline adds the limit, extra and 30 s grace; NULL start or limit gives NULL', () => {
    const s = "'2026-11-17 09:00:00+00'::timestamptz"
    const q = (args: string) =>
      psql(
        `SELECT coalesce(to_char(private.session_deadline(${args}) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'), 'NULL');`,
      )
    const base = q(`${s}, 60, 0`)
    expect(base.err).toBe('')
    expect(base.out).toBe('2026-11-17 09:01:30')
    expect(q(`${s}, 60, 600`).out).toBe('2026-11-17 09:11:30')
    expect(q(`${s}, 60, NULL`).out).toBe('2026-11-17 09:01:30')
    expect(q(`NULL, 60, 0`).out).toBe('NULL')
    expect(q(`${s}, NULL, 0`).out).toBe('NULL')
  })

  describe('finish_quiz_session', () => {
    async function finishAt(backdate: number, extra: number) {
      const id = await newInternal()
      await saveAnswers(f, id, [[mc(0), RIGHT.mc]])
      if (extra) {
        const { error } = await setExtra(id, extra)
        expect(error).toBeNull()
      }
      await backdateSession(f, id, backdate)
      const { data, error } = await finishSession(f.student, id)
      return { id, error, result: error ? null : requireRpcResult<FinishResult>(data, 'finish') }
    }

    it('AC8: extra 0 inside the 30 s grace (T+25) is not expired', async () => {
      const { error, result } = await finishAt(T + 25, 0)
      expect(error).toBeNull()
      expect(result?.expired).not.toBe(true)
    })

    it('AC8: extra 0 past the grace (T+31) is expired', async () => {
      const { id, error, result } = await finishAt(T + 31, 0)
      expect(error).toBeNull()
      expect(result?.expired).toBe(true)
      expect(await auditMetadata(f, id, 'internal_exam.expired')).toHaveLength(1)
    })

    it('AC9: extra 600 at T+31 is graded, not expired', async () => {
      const { id, error, result } = await finishAt(T + 31, 600)
      expect(error).toBeNull()
      expect(result?.expired).not.toBe(true)
      expect(result?.passed).not.toBeNull()
      expect(await auditMetadata(f, id, 'internal_exam.expired')).toHaveLength(0)
      expect(await auditMetadata(f, id, 'internal_exam.completed')).toHaveLength(1)
    })

    it('AC9: extra 600 at T+625 is still inside the window', async () => {
      const { error, result } = await finishAt(T + 625, 600)
      expect(error).toBeNull()
      expect(result?.expired).not.toBe(true)
    })

    it('AC9: extra 600 at T+631 is expired with the grace-period reason', async () => {
      const { id, error, result } = await finishAt(T + 631, 600)
      expect(error).toBeNull()
      expect(result?.expired).toBe(true)
      const events = await auditMetadata(f, id, 'internal_exam.expired')
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({ reason: 'submission past grace period' })
    })

    it('AC10: a second finish of an ended extended session returns the same result', async () => {
      const { id, error, result: first } = await finishAt(T + 100, 600)
      expect(error).toBeNull()
      expect(first).not.toBeNull()
      expect(first?.expired).not.toBe(true)
      const second = await finishSession(f.student, id)
      expect(second.error).toBeNull()
      const r = requireRpcResult<FinishResult>(second.data, 'finish replay')
      expect(r.expired).toBe(first?.expired)
      expect(Number(r.score_percentage)).toBe(Number(first?.score_percentage))
      expect(await auditMetadata(f, id, 'internal_exam.completed')).toHaveLength(1)
    })

    it('AC10: another device is refused inside the extended window and allowed past it', async () => {
      const inside = await newInternal()
      expect((await setExtra(inside, 600)).error).toBeNull()
      await claimSession(f, inside, DEVICE)
      await backdateSession(f, inside, T + 200)
      const refused = await finishSession(f.student, inside, OTHER_DEVICE)
      expect(refused.error?.message).toContain('session_taken_over')
      expect((await sessionRow(f, inside)).ended_at).toBeNull()

      await clearActiveSessions({ admin: f.admin, orgId: f.orgId })
      const past = await newInternal()
      expect((await setExtra(past, 600)).error).toBeNull()
      await claimSession(f, past, DEVICE)
      await backdateSession(f, past, T + 700)
      const allowed = await finishSession(f.student, past, OTHER_DEVICE)
      expect(allowed.error).toBeNull()
      expect(requireRpcResult<FinishResult>(allowed.data, 'finish').expired).toBe(true)
    })
  })

  it('AC15: finish_quiz_session and private.session_deadline each have exactly one definition', () => {
    const { out, err } = psql(
      "SELECT proname || ':' || count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE (n.nspname = 'public' AND proname = 'finish_quiz_session') OR (n.nspname = 'private' AND proname = 'session_deadline') GROUP BY proname ORDER BY 1;",
    )
    expect(err).toBe('')
    expect(out.split('\n')).toEqual(['finish_quiz_session:1', 'session_deadline:1'])
  })
})
