/**
 * Red Team Spec: save_quiz_answer p_seq ordering (#2210) — Vectors SF/SG/SH
 *
 * Surface: save_quiz_answer(uuid, uuid, jsonb, int, uuid, int) and the new
 * quiz_session_progress.answer_seq / answer_device_id columns (mig 20261217000100).
 *
 * SF (rls-bypass): direct INSERT/UPDATE of answer_seq / answer_device_id, cross-student SELECT of
 *     them, and anon EXECUTE of the 6-arg signature are refused.
 * SG (enumeration): p_seq on a foreign or ended session raises the same token as without it,
 *     never 'duplicate' / 'stale'.
 * SH (input-injection): p_seq < 1, p_seq with a NULL device and p_seq past int4 are refused and
 *     write nothing.
 *
 * Status: Expected to PASS. Each test carries a control arm proving the guarded effect occurs for
 * the legitimate caller.
 */

import { expect, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { E2E_REDTEAM_QP_MARKER } from './helpers/seed-markers'
import {
  ATTACKER_EMAIL,
  ATTACKER_PASSWORD,
  seedRedTeamUsers,
  VICTIM_EMAIL,
  VICTIM_PASSWORD,
} from './helpers/seed-users'

type Client = Awaited<ReturnType<typeof createAuthenticatedClient>>

const DEVICE_A = '00000000-0000-4000-8000-0000000021a0'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

test.describe('Red Team: save_quiz_answer sequence (Vectors SF/SG/SH)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let attacker: Client
  let victim: Client
  let orgId: string
  let attackerUserId: string
  let victimUserId: string
  let q1: string
  let q2: string

  const seedSession = async () => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: victimUserId,
        mode: 'quick_quiz',
        total_questions: 2,
        config: { question_ids: [q1, q2], e2e_marker: E2E_REDTEAM_QP_MARKER },
      })
      .select('id')
      .single()
    if (error || !isRecord(data) || typeof data.id !== 'string')
      throw new Error(`seedSession: ${error?.message ?? 'bad shape'}`)
    return data.id
  }

  const readProgress = async (sessionId: string) => {
    const { data, error } = await admin
      .from('quiz_session_progress')
      .select('question_id, answer, answered_at, answer_seq, answer_device_id')
      .eq('session_id', sessionId)
      .order('question_id')
    if (error) throw new Error(`readProgress: ${error.message}`)
    return data ?? []
  }

  const save = (
    client: Client,
    sessionId: string,
    option: string,
    seq: number | null,
    device: string | null = DEVICE_A,
  ) =>
    client.rpc('save_quiz_answer', {
      p_session_id: sessionId,
      p_question_id: q1,
      p_answer: { selected_option_id: option },
      p_time_spent_ms: 100,
      p_device_id: device,
      p_seq: seq,
    })

  /** Claimed session with one sequenced save (seq 5, option 'a') stored for DEVICE_A. */
  const seedSequenced = async () => {
    const sessionId = await seedSession()
    const claim = await victim.rpc('claim_quiz_session', {
      p_session_id: sessionId,
      p_device_id: DEVICE_A,
    })
    expect(claim.error).toBeNull()
    expect(await save(victim, sessionId, 'a', 5)).toMatchObject({ data: 'applied', error: null })
    const before = await readProgress(sessionId)
    expect(before).toHaveLength(1)
    expect(before[0]).toMatchObject({
      question_id: q1,
      answer: { selected_option_id: 'a' },
      answer_seq: 5,
      answer_device_id: DEVICE_A,
    })
    return { sessionId, before }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const seed = await seedRedTeamUsers()
    orgId = seed.orgId
    attackerUserId = seed.attackerUserId
    victimUserId = seed.victimUserId
    attacker = await createAuthenticatedClient(ATTACKER_EMAIL, ATTACKER_PASSWORD)
    victim = await createAuthenticatedClient(VICTIM_EMAIL, VICTIM_PASSWORD)
    const { data, error } = await admin
      .from('questions')
      .select('id')
      .eq('organization_id', orgId)
      .eq('question_type', 'multiple_choice')
      .eq('status', 'active')
      .is('deleted_at', null)
      .not('correct_option_id', 'is', null)
      .order('id')
      .limit(2)
    if (error) throw new Error(`beforeAll questions: ${error.message}`)
    if (!Array.isArray(data) || data.length < 2) throw new Error('need 2 active MC questions')
    q1 = data[0]?.id as string
    q2 = data[1]?.id as string
  })

  test.beforeEach(async () => {
    await clearOpenSessions(admin, victimUserId, 'save-answer-seq')
    await clearOpenSessions(admin, attackerUserId, 'save-answer-seq')
  })

  test.afterEach(async () => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('config->>e2e_marker', E2E_REDTEAM_QP_MARKER)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`afterEach: ${error.message}`)
    if ((data?.length ?? 0) > 0) console.info(`[save-answer-seq] soft-deleted ${data?.length}`)
  })

  test('SF: sequence columns refuse direct DML, cross-student reads and anon EXECUTE', async () => {
    const { sessionId, before } = await seedSequenced()

    // Control: the owner reads the RPC-written sequence columns.
    const ownRead = await victim
      .from('quiz_session_progress')
      .select('answer_seq, answer_device_id')
      .eq('session_id', sessionId)
    expect(ownRead.error).toBeNull()
    expect(ownRead.data).toEqual([{ answer_seq: 5, answer_device_id: DEVICE_A }])

    const upd = await victim
      .from('quiz_session_progress')
      .update({ answer_seq: 1, answer_device_id: DEVICE_A })
      .eq('session_id', sessionId)
      .select('question_id')
    expect(upd.data ?? []).toEqual([])
    expect(upd.error).not.toBeNull()

    const ins = await victim
      .from('quiz_session_progress')
      .insert({
        session_id: sessionId,
        question_id: q2,
        student_id: victimUserId,
        answer: { selected_option_id: 'b' },
        answer_seq: 2147483647,
        answer_device_id: DEVICE_A,
      })
      .select('question_id')
    expect(ins.data ?? []).toEqual([])
    expect(ins.error).not.toBeNull()

    const foreign = await attacker
      .from('quiz_session_progress')
      .select('answer_seq, answer_device_id')
      .eq('session_id', sessionId)
    expect(foreign.error).toBeNull()
    expect(foreign.data).toEqual([])

    const anonUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (!anonKey) throw new Error('NEXT_PUBLIC_SUPABASE_ANON_KEY is required')
    const anon = createClient(anonUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const anonSave = await anon.rpc('save_quiz_answer', {
      p_session_id: sessionId,
      p_question_id: q1,
      p_answer: { selected_option_id: 'b' },
      p_time_spent_ms: 1,
      p_device_id: DEVICE_A,
      p_seq: 6,
    })
    expect(anonSave.data).toBeNull()
    expect(anonSave.error?.message).toMatch(/permission denied/)

    expect(await readProgress(sessionId)).toEqual(before)
  })

  test('SG: p_seq on a foreign or ended session raises the plain token, never duplicate or stale', async () => {
    const { sessionId, before } = await seedSequenced()

    // Control: the owner's same-seq and lower-seq saves return duplicate / stale and write nothing.
    expect(await save(victim, sessionId, 'b', 5)).toMatchObject({
      data: 'duplicate',
      error: null,
    })
    expect(await save(victim, sessionId, 'b', 4)).toMatchObject({ data: 'stale', error: null })
    expect(await readProgress(sessionId)).toEqual(before)

    for (const seq of [null, 4, 5, 6]) {
      const r = await save(attacker, sessionId, 'c', seq)
      expect(r.data, `attacker seq ${seq}`).toBeNull()
      expect(r.error?.message, `attacker seq ${seq}`).toBe('session_not_found')
    }
    expect(await readProgress(sessionId)).toEqual(before)

    const { error: endErr } = await admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString() })
      .eq('id', sessionId)
    if (endErr) throw new Error(`end session: ${endErr.message}`)
    for (const seq of [null, 4, 5, 6]) {
      const r = await save(victim, sessionId, 'c', seq)
      expect(r.data, `ended seq ${seq}`).toBeNull()
      expect(r.error?.message, `ended seq ${seq}`).toBe('session_ended')
    }
    expect(await readProgress(sessionId)).toEqual(before)
  })

  test('SH: p_seq below 1, with a NULL device or past int4 is refused and writes nothing', async () => {
    const sessionId = await seedSession()

    for (const seq of [0, -1]) {
      const r = await save(victim, sessionId, 'a', seq)
      expect(r.data, `seq ${seq}`).toBeNull()
      expect(r.error?.message, `seq ${seq}`).toBe('invalid_sequence')
    }
    // Unclaimed session: a NULL device passes the takeover check, so only p_seq's guard refuses it.
    const nullDevice = await save(victim, sessionId, 'a', 3, null)
    expect(nullDevice.data).toBeNull()
    expect(nullDevice.error?.message).toBe('invalid_device')
    const overflow = await save(victim, sessionId, 'a', 2147483648)
    expect(overflow.data).toBeNull()
    expect(overflow.error).not.toBeNull()
    expect(await readProgress(sessionId)).toEqual([])

    // Control: seq 1 from a device applies and stores the pair.
    expect(await save(victim, sessionId, 'a', 1)).toMatchObject({ data: 'applied', error: null })
    const after = await readProgress(sessionId)
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({
      question_id: q1,
      answer: { selected_option_id: 'a' },
      answer_seq: 1,
      answer_device_id: DEVICE_A,
    })
  })
})
