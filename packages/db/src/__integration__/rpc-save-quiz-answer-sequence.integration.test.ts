import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { clearActiveSessions } from './cleanup'
import { requireRpcResult } from './guards'
import { psql } from './psql'
import {
  insertSession,
  type ProgressFixture,
  progressRows,
  setupProgressFixture,
  startPractice,
} from './quiz-progress-fixture'
import { getAnonClient } from './setup'

const DEV_X = '11111111-1111-4111-8111-111111111111'
const DEV_Y = '22222222-2222-4222-8222-222222222222'

type Progress = { answers: Array<{ question_id: string; answer: unknown }> }

describe('RPC: save_quiz_answer — sequence ordering (#2210)', () => {
  let f: ProgressFixture

  beforeAll(async () => {
    f = await setupProgressFixture('qseq')
  })
  afterAll(async () => {
    await f.teardown()
  })
  beforeEach(async () => {
    await clearActiveSessions({ admin: f.admin, orgId: f.orgId })
  })

  const save = (o: {
    sessionId: string
    questionId: string
    option: string
    seq?: number | null
    device?: string | null
    ms?: number
  }) =>
    f.student.rpc('save_quiz_answer', {
      p_session_id: o.sessionId,
      p_question_id: o.questionId,
      p_answer: { selected_option_id: o.option },
      p_time_spent_ms: o.ms ?? 1000,
      p_device_id: o.device === undefined ? DEV_X : o.device,
      ...(o.seq === undefined ? {} : { p_seq: o.seq }),
    })

  const claim = (sessionId: string, device: string) =>
    f.student.rpc('claim_quiz_session', { p_session_id: sessionId, p_device_id: device })

  async function seqColumns(sessionId: string, questionId: string) {
    const { data, error } = await f.admin
      .from('quiz_session_progress')
      .select('answer_seq, answer_device_id, answer, time_spent_ms, answered_at')
      .eq('session_id', sessionId)
      .eq('question_id', questionId)
      .single()
    expect(error).toBeNull()
    return requireRpcResult<{
      answer_seq: number | null
      answer_device_id: string | null
      answer: unknown
      time_spent_ms: number
      answered_at: string | null
    }>(data, 'seqColumns')
  }

  const start = () => startPractice(f, 'quick_quiz', f.mcIds.slice(0, 3))

  it('ignores an older save that arrives after a newer one and leaves the row untouched', async () => {
    const sessionId = await start()
    const q = f.mcIds[0]!
    const newer = await save({ sessionId, questionId: q, option: 'd', seq: 2, ms: 3000 })
    expect(newer.error).toBeNull()
    expect(newer.data).toBe('applied')
    const before = await seqColumns(sessionId, q)
    expect(before.answer).toEqual({ selected_option_id: 'd' })

    const older = await save({ sessionId, questionId: q, option: 'a', seq: 1, ms: 9000 })
    expect(older.error).toBeNull()
    expect(older.data).toBe('stale')
    expect(await seqColumns(sessionId, q)).toEqual(before)

    const { data } = await f.student.rpc('get_quiz_progress', { p_session_id: sessionId })
    const progress = requireRpcResult<Progress>(data, 'get_quiz_progress')
    expect(progress.answers).toHaveLength(1)
    expect(progress.answers[0]?.answer).toEqual({ selected_option_id: 'd' })
  })

  it('reports duplicate for a repeated sequence and stale for a lower one after it', async () => {
    const sessionId = await start()
    const q = f.mcIds[0]!
    expect((await save({ sessionId, questionId: q, option: 'b', seq: 2 })).data).toBe('applied')
    const dup = await save({ sessionId, questionId: q, option: 'c', seq: 2 })
    expect(dup.error).toBeNull()
    expect(dup.data).toBe('duplicate')
    expect((await seqColumns(sessionId, q)).answer).toEqual({ selected_option_id: 'b' })
    expect((await save({ sessionId, questionId: q, option: 'a', seq: 1 })).data).toBe('stale')
    expect((await seqColumns(sessionId, q)).answer).toEqual({ selected_option_id: 'b' })
  })

  it('repeats the same refusal for an invalid answer and stores no sequence', async () => {
    const sessionId = await start()
    const q = f.mcIds[0]!
    const bad = (seq: number) =>
      f.student.rpc('save_quiz_answer', {
        p_session_id: sessionId,
        p_question_id: q,
        p_answer: { selected_option_id: 'z' },
        p_time_spent_ms: 1000,
        p_device_id: DEV_X,
        p_seq: seq,
      })
    const first = await bad(1)
    expect(first.error?.message).toContain('invalid_answer')
    const second = await bad(1)
    expect(second.error?.message).toBe(first.error?.message)
    expect(await progressRows(f, sessionId)).toHaveLength(0)
    expect((await save({ sessionId, questionId: q, option: 'a', seq: 1 })).data).toBe('applied')
    expect((await seqColumns(sessionId, q)).answer_seq).toBe(1)
  })

  it('refuses the old device after another device claims the session', async () => {
    const sessionId = await start()
    const q = f.mcIds[0]!
    expect((await claim(sessionId, DEV_X)).error).toBeNull()
    expect((await save({ sessionId, questionId: q, option: 'a', seq: 9 })).data).toBe('applied')
    expect((await claim(sessionId, DEV_Y)).error).toBeNull()
    const fromY = await save({ sessionId, questionId: q, option: 'b', seq: 1, device: DEV_Y })
    expect(fromY.data).toBe('applied')
    const late = await save({ sessionId, questionId: q, option: 'c', seq: 10, device: DEV_X })
    expect(late.error?.message).toContain('session_taken_over')
    expect((await seqColumns(sessionId, q)).answer).toEqual({ selected_option_id: 'b' })
  })

  it('applies a save from a new device even when its sequence equals the stored one', async () => {
    const sessionId = await start()
    const q = f.mcIds[0]!
    expect((await claim(sessionId, DEV_X)).error).toBeNull()
    expect((await save({ sessionId, questionId: q, option: 'a', seq: 5 })).data).toBe('applied')
    expect((await claim(sessionId, DEV_Y)).error).toBeNull()
    const fromY = await save({ sessionId, questionId: q, option: 'c', seq: 5, device: DEV_Y })
    expect(fromY.data).toBe('applied')
    const row = await seqColumns(sessionId, q)
    expect(row.answer).toEqual({ selected_option_id: 'c' })
    expect(row.answer_device_id).toBe(DEV_Y)
    expect(row.answer_seq).toBe(5)
  })

  it('residual: a re-claim with the same device id lets a lower sequence apply as a device switch', async () => {
    const sessionId = await start()
    const q = f.mcIds[0]!
    expect((await claim(sessionId, DEV_X)).error).toBeNull()
    expect((await save({ sessionId, questionId: q, option: 'a', seq: 5 })).data).toBe('applied')
    expect((await claim(sessionId, DEV_Y)).error).toBeNull()
    expect(
      (await save({ sessionId, questionId: q, option: 'b', seq: 1, device: DEV_Y })).data,
    ).toBe('applied')
    expect((await claim(sessionId, DEV_X)).error).toBeNull()
    const old = await save({ sessionId, questionId: q, option: 'd', seq: 4, device: DEV_X })
    expect(old.data).toBe('applied')
    expect((await seqColumns(sessionId, q)).answer).toEqual({ selected_option_id: 'd' })
  })

  describe('refusals', () => {
    it('refuses a foreign session without touching the owner', async () => {
      const sessionId = await start()
      const q = f.mcIds[0]!
      expect((await save({ sessionId, questionId: q, option: 'a', seq: 1 })).data).toBe('applied')
      const { error } = await f.other.rpc('save_quiz_answer', {
        p_session_id: sessionId,
        p_question_id: q,
        p_answer: { selected_option_id: 'd' },
        p_time_spent_ms: 1000,
        p_device_id: DEV_X,
        p_seq: 99,
      })
      expect(error?.message).toContain('session_not_found')
      expect((await seqColumns(sessionId, q)).answer_seq).toBe(1)
    })

    it('refuses an ended session', async () => {
      const sessionId = await start()
      await f.admin
        .from('quiz_sessions')
        .update({ ended_at: new Date().toISOString() })
        .eq('id', sessionId)
      const r = await save({ sessionId, questionId: f.mcIds[0]!, option: 'a', seq: 1 })
      expect(r.error?.message).toContain('session_ended')
    })

    it('refuses an expired timed session', async () => {
      const sessionId = await insertSession({
        f,
        mode: 'mock_exam',
        questionIds: f.mcIds.slice(0, 2),
        timeLimitSeconds: 60,
        startedAt: new Date(Date.now() - 120_000).toISOString(),
      })
      const r = await save({ sessionId, questionId: f.mcIds[0]!, option: 'a', seq: 1 })
      expect(r.error?.message).toContain('session_expired')
    })

    it.each([0, -3])('refuses sequence %s as invalid and stores nothing', async (seq) => {
      const sessionId = await start()
      const r = await save({ sessionId, questionId: f.mcIds[0]!, option: 'a', seq })
      expect(r.error?.message).toContain('invalid_sequence')
      expect(await progressRows(f, sessionId)).toHaveLength(0)
    })

    it('refuses a sequence without a device id', async () => {
      const sessionId = await start()
      const r = await save({
        sessionId,
        questionId: f.mcIds[0]!,
        option: 'a',
        seq: 1,
        device: null,
      })
      expect(r.error?.message).toContain('invalid_device')
      expect(await progressRows(f, sessionId)).toHaveLength(0)
    })
  })

  it('keeps the old behaviour without a sequence and lets a later sequenced save apply', async () => {
    const sessionId = await start()
    const q = f.mcIds[0]!
    const legacy = await save({ sessionId, questionId: q, option: 'a' })
    expect(legacy.error).toBeNull()
    expect(legacy.data).toBe('applied')
    const row = await seqColumns(sessionId, q)
    expect(row.answer).toEqual({ selected_option_id: 'a' })
    expect(row.answer_seq).toBeNull()
    expect(row.answer_device_id).toBeNull()
    const sequenced = await save({ sessionId, questionId: q, option: 'c', seq: 1, device: DEV_Y })
    expect(sequenced.data).toBe('applied')
    expect((await seqColumns(sessionId, q)).answer).toEqual({ selected_option_id: 'c' })
  })

  it('leaves the stored sequence alone on a position save and lets the first ordered save apply on a position-only row', async () => {
    const sessionId = await start()
    const q = f.mcIds[0]!
    const q2 = f.mcIds[1]!
    expect((await save({ sessionId, questionId: q, option: 'a', seq: 3 })).data).toBe('applied')
    const position = (leavingQ: string) =>
      f.student.rpc('save_quiz_position', {
        p_session_id: sessionId,
        p_current_index: 1,
        p_pinned_question_ids: [],
        p_device_id: DEV_X,
        p_question_id: leavingQ,
        p_time_spent_ms: 7000,
      })
    expect((await position(q)).error).toBeNull()
    const kept = await seqColumns(sessionId, q)
    expect(kept.answer_seq).toBe(3)
    expect(kept.answer_device_id).toBe(DEV_X)

    expect((await position(q2)).error).toBeNull()
    const positionOnly = await seqColumns(sessionId, q2)
    expect(positionOnly.answer_seq).toBeNull()
    expect(positionOnly.answer).toBeNull()
    expect((await save({ sessionId, questionId: q2, option: 'b', seq: 1 })).data).toBe('applied')
    expect((await seqColumns(sessionId, q2)).answer).toEqual({ selected_option_id: 'b' })
  })

  describe('privileges and definition', () => {
    it('lets authenticated execute and denies anon', async () => {
      const sessionId = await start()
      const ok = await save({ sessionId, questionId: f.mcIds[0]!, option: 'a', seq: 1 })
      expect(ok.data).toBe('applied')
      const { error } = await getAnonClient().rpc('save_quiz_answer', {
        p_session_id: sessionId,
        p_question_id: f.mcIds[0]!,
        p_answer: { selected_option_id: 'a' },
        p_time_spent_ms: 1000,
        p_device_id: DEV_X,
        p_seq: 1,
      })
      expect(error?.code).toBe('42501')
    })

    it('has one save_quiz_answer overload that is not executable by PUBLIC or anon', () => {
      const { out, err } = psql(
        "SELECT count(*) || ':' || bool_or(has_function_privilege('public', p.oid, 'EXECUTE')) || ':' || bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) || ':' || bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'save_quiz_answer';",
      )
      expect(err).toBe('')
      expect(out).toBe('1:false:false:true')
    })

    it.each([
      'save_quiz_answer',
      'save_quiz_position',
      'claim_quiz_session',
      'save_quiz_for_later',
      'resume_saved_quiz',
      'discard_saved_quiz',
      '_save_progress_row',
      '_validate_progress_answer',
      'check_quiz_answer',
      'check_non_mc_answer',
      '_lock_session_for_progress',
    ])('pins search_path = public, pg_temp on %s', (name) => {
      const { out, err } = psql(
        `SELECT count(*) || ':' || bool_and(p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = '${name}';`,
      )
      expect(err).toBe('')
      expect(out).toMatch(/^[1-9]\d*:true$/)
    })
  })
})
