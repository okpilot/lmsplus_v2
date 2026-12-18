/**
 * Red Team Spec: concurrent sequenced save_quiz_answer calls (#2210) — Vector SI
 *
 * Surface: save_quiz_answer(uuid, uuid, jsonb, int, uuid, int) on a claimed exam session
 * (mig 20261217000100). The seq pre-check and the ON CONFLICT ... WHERE upsert both rely on the
 * session row lock taken by _lock_session_for_progress.
 *
 * SI (race): one device fires every sequence of a burst at once, highest first, and sends one
 * sequence twice at once with different answers. The stored answer must be the highest sequence,
 * a re-used sequence must apply exactly once, and a lower sequence must never overwrite a higher one.
 *
 * Status: Expected to PASS. Control arm: a higher sequence after the burst applies, and the same
 * lower sequence from another device on an unclaimed session applies.
 */

import { expect, test } from '@playwright/test'
import { getAdminClient } from '../helpers/supabase'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { E2E_REDTEAM_ANSWER_CHANGE_MARKER } from './helpers/seed-markers'
import { seedRedTeamUsers, VICTIM_EMAIL, VICTIM_PASSWORD } from './helpers/seed-users'

const DEVICE_A = '00000000-0000-4000-8000-0000000022a0'
const DEVICE_B = '00000000-0000-4000-8000-0000000022b0'
const ROUNDS = 5

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

test.describe('Red Team: concurrent sequenced answer saves (Vector SI)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let student: Awaited<ReturnType<typeof createAuthenticatedClient>>
  let orgId: string
  let studentId: string
  let q1: string
  let q2: string
  let options: string[]

  const seedExam = async () => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'mock_exam',
        total_questions: 2,
        time_limit_seconds: 3600,
        config: { question_ids: [q1, q2], e2e_marker: E2E_REDTEAM_ANSWER_CHANGE_MARKER },
      })
      .select('id')
      .single()
    if (error || !isRecord(data) || typeof data.id !== 'string')
      throw new Error(`seedExam: ${error?.message ?? 'bad shape'}`)
    return data.id
  }

  const save = (sessionId: string, option: string, seq: number, device = DEVICE_A) =>
    student.rpc('save_quiz_answer', {
      p_session_id: sessionId,
      p_question_id: q1,
      p_answer: { selected_option_id: option },
      p_time_spent_ms: 100,
      p_device_id: device,
      p_seq: seq,
    })

  const stored = async (sessionId: string) => {
    const { data, error } = await admin
      .from('quiz_session_progress')
      .select('answer, answer_seq, answer_device_id')
      .eq('session_id', sessionId)
      .eq('question_id', q1)
    if (error) throw new Error(`stored: ${error.message}`)
    expect(data).toHaveLength(1)
    return data?.[0]
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const seed = await seedRedTeamUsers()
    orgId = seed.orgId
    studentId = seed.victimUserId
    student = await createAuthenticatedClient(VICTIM_EMAIL, VICTIM_PASSWORD)
    const { data, error } = await admin
      .from('questions')
      .select('id, options')
      .eq('organization_id', orgId)
      .eq('question_type', 'multiple_choice')
      .eq('status', 'active')
      .is('deleted_at', null)
      .not('correct_option_id', 'is', null)
      .order('id')
      .limit(2)
    if (error) throw new Error(`beforeAll questions: ${error.message}`)
    if (!Array.isArray(data) || data.length < 2) throw new Error('need 2 active MC questions')
    q1 = String(data[0]?.id)
    q2 = String(data[1]?.id)
    const raw = data[0]?.options
    if (!Array.isArray(raw)) throw new Error('question: options not an array')
    options = raw.map((o) => String(isRecord(o) ? o.id : o))
    if (options.length < 2) throw new Error('question: need 2 options')
  })

  test.beforeEach(async () => {
    await clearOpenSessions(admin, studentId, 'save-answer-seq-race')
  })

  test.afterEach(async () => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('config->>e2e_marker', E2E_REDTEAM_ANSWER_CHANGE_MARKER)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`afterEach: ${error.message}`)
    if ((data?.length ?? 0) > 0) console.info(`[save-answer-seq-race] soft-deleted ${data?.length}`)
  })

  test('SI: a concurrent burst stores the highest sequence; a re-used sequence applies once', async () => {
    const sessionId = await seedExam()
    const claim = await student.rpc('claim_quiz_session', {
      p_session_id: sessionId,
      p_device_id: DEVICE_A,
    })
    expect(claim.error).toBeNull()

    let base = 0
    for (let round = 0; round < ROUNDS; round++) {
      // One sequence per option, sent highest first and all at once.
      const burst = options.map((option, i) => ({ option, seq: base + i + 1 }))
      const results = await Promise.all(
        [...burst].reverse().map((b) => save(sessionId, b.option, b.seq)),
      )
      const top = burst[burst.length - 1]
      if (!top) throw new Error('empty burst')
      for (const r of results) {
        expect(r.error).toBeNull()
        expect(['applied', 'stale']).toContain(r.data)
      }
      expect(results[0]?.data).toBe('applied')
      expect(await stored(sessionId)).toEqual({
        answer: { selected_option_id: top.option },
        answer_seq: top.seq,
        answer_device_id: DEVICE_A,
      })

      // The next sequence sent twice at once with two different answers applies exactly once.
      const reused = top.seq + 1
      const [x, y] = [options[0], options[1]] as [string, string]
      const pair = await Promise.all([save(sessionId, x, reused), save(sessionId, y, reused)])
      for (const r of pair) expect(r.error).toBeNull()
      expect(pair.map((r) => r.data).sort()).toEqual(['applied', 'duplicate'])
      const winner = pair[0]?.data === 'applied' ? x : y
      expect(await stored(sessionId)).toEqual({
        answer: { selected_option_id: winner },
        answer_seq: reused,
        answer_device_id: DEVICE_A,
      })
      base = reused
    }

    // Control: a higher sequence after the bursts applies.
    const last = options[options.length - 1] as string
    expect(await save(sessionId, last, base + 1)).toMatchObject({ data: 'applied', error: null })
    expect(await stored(sessionId)).toMatchObject({
      answer: { selected_option_id: last },
      answer_seq: base + 1,
    })
  })

  test('SI control: a lower sequence from another device applies on an unclaimed session', async () => {
    const sessionId = await seedExam()
    const [x, y] = [options[0], options[1]] as [string, string]
    expect(await save(sessionId, x, 9)).toMatchObject({ data: 'applied', error: null })
    expect(await save(sessionId, y, 3)).toMatchObject({ data: 'stale', error: null })
    expect(await save(sessionId, y, 3, DEVICE_B)).toMatchObject({ data: 'applied', error: null })
    expect(await stored(sessionId)).toEqual({
      answer: { selected_option_id: y },
      answer_seq: 3,
      answer_device_id: DEVICE_B,
    })
  })
})
