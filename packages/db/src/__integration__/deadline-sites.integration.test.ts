// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { clearActiveSessions } from './cleanup'
import { backdateSession, DEVICE, RIGHT } from './finish-fixture'
import { sessionRow } from './finish-readers'
import { psql } from './psql'
import { insertSession, type ProgressFixture, setupProgressFixture } from './quiz-progress-fixture'
import { getAnonClient } from './setup'

const T = 60

describe('deadline sites honour extra_seconds (#1778 3.12b)', () => {
  let f: ProgressFixture

  beforeAll(async () => {
    f = await setupProgressFixture('deadsites')
  })
  afterAll(async () => {
    await f.teardown()
  })
  beforeEach(async () => {
    await clearActiveSessions({ admin: f.admin, orgId: f.orgId })
  })

  const mc = (i: number) => f.mcIds[i] ?? ''

  /** internal_exam session started `age` seconds ago with `extra` seconds granted. */
  async function sessionAt(age: number, extra: number) {
    const id = await insertSession({
      f,
      mode: 'internal_exam',
      questionIds: [mc(0), mc(1)],
      timeLimitSeconds: T,
    })
    if (extra) {
      const { error } = await f.admin
        .from('quiz_sessions')
        .update({ extra_seconds: extra })
        .eq('id', id)
      expect(error).toBeNull()
    }
    await backdateSession(f, id, age)
    return id
  }

  const save = (id: string) =>
    f.student.rpc('save_quiz_answer', {
      p_session_id: id,
      p_question_id: mc(0),
      p_answer: RIGHT.mc,
      p_time_spent_ms: 1000,
      p_device_id: DEVICE,
    })
  const complete = (id: string) =>
    f.student.rpc('complete_overdue_exam_session', { p_session_id: id })

  it('AC6: private.overdue_internal_session is not executable by PUBLIC, anon or authenticated and has one overload', () => {
    const { out, err } = psql(
      "SELECT count(*) || ':' || bool_or(has_function_privilege('public', p.oid, 'EXECUTE')) || ':' || bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) || ':' || bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname = 'overdue_internal_session';",
    )
    expect(err).toBe('')
    expect(out).toBe('1:false:false:false')
  })

  describe('AC11: _lock_session_for_progress via save_quiz_answer', () => {
    it('extra 0 past T+30 is session_expired', async () => {
      const id = await sessionAt(T + 31, 0)
      const { error } = await save(id)
      expect(error?.message).toContain('session_expired')
    })

    it('extra 600 at T+100 saves', async () => {
      const id = await sessionAt(T + 100, 600)
      const { error } = await save(id)
      expect(error).toBeNull()
    })

    it('extra 600 at T+631 is session_expired', async () => {
      const id = await sessionAt(T + 631, 600)
      const { error } = await save(id)
      expect(error?.message).toContain('session_expired')
    })
  })

  describe('AC12: complete_overdue_exam_session', () => {
    it('extra 600 at T+100 raises session is not overdue and leaves the session open', async () => {
      const id = await sessionAt(T + 100, 600)
      const { error } = await complete(id)
      expect(error?.message).toContain('session is not overdue')
      expect((await sessionRow(f, id)).ended_at).toBeNull()
    })

    it('extra 600 at T+631 completes', async () => {
      const id = await sessionAt(T + 631, 600)
      const { error } = await complete(id)
      expect(error).toBeNull()
      expect((await sessionRow(f, id)).ended_at).not.toBeNull()
    })

    it('extra 0 at T+31 completes, at T+25 raises', async () => {
      const early = await sessionAt(T + 25, 0)
      expect((await complete(early)).error?.message).toContain('session is not overdue')
      await clearActiveSessions({ admin: f.admin, orgId: f.orgId })
      const late = await sessionAt(T + 31, 0)
      expect((await complete(late)).error).toBeNull()
    })
  })

  it('AC15: each redefined function has exactly one definition', () => {
    const { out, err } = psql(
      "SELECT proname || ':' || count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE (n.nspname = 'public' AND proname IN ('_lock_session_for_progress', 'complete_overdue_exam_session')) OR (n.nspname = 'private' AND proname = 'overdue_internal_session') GROUP BY proname ORDER BY 1;",
    )
    expect(err).toBe('')
    expect(out.split('\n')).toEqual([
      '_lock_session_for_progress:1',
      'complete_overdue_exam_session:1',
      'overdue_internal_session:1',
    ])
  })

  it('AC16: ACLs of _lock_session_for_progress and complete_overdue_exam_session', () => {
    const acl = (name: string) =>
      psql(
        `SELECT has_function_privilege('public', p.oid, 'EXECUTE') || ':' || has_function_privilege('anon', p.oid, 'EXECUTE') || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = '${name}';`,
      )
    expect(acl('_lock_session_for_progress').out).toBe('false:false:false')
    expect(acl('complete_overdue_exam_session').out).toBe('false:false:true')
  })

  it('AC16: complete_overdue_exam_session pins search_path = public, pg_temp', () => {
    const { out, err } = psql(
      "SELECT p.proconfig @> ARRAY['search_path=public, pg_temp'] FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'complete_overdue_exam_session';",
    )
    expect(err).toBe('')
    expect(out).toBe('t')
  })

  it('AC16: an anon call of complete_overdue_exam_session is denied with 42501', async () => {
    const id = await sessionAt(T + 631, 600)
    const { error } = await getAnonClient().rpc('complete_overdue_exam_session', {
      p_session_id: id,
    })
    expect(error?.code).toBe('42501')
  })
})
