import { spawnSync } from 'node:child_process'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { RESERVED_VOID_REASONS } from '../schema'
import { cleanupTestData, clearActiveSessions } from './cleanup'
import { insertMcKeyNotInOptions } from './finish-broken-fixture'
import {
  finishSeedSession,
  insertRawProgress,
  insertTwoBlankDialog,
  RIGHT,
  saveAnswer,
  WRONG_MC,
} from './finish-fixture'
import { answerRows, auditMetadata, responseCount, sessionRow } from './finish-readers'
import { fixtureSuffix } from './fixture-suffix'
import { requireRpcResult } from './guards'
import { insertSession, type ProgressFixture, setupProgressFixture } from './quiz-progress-fixture'
import { createTestOrg, createTestUser, getAuthenticatedClient } from './setup'

const PW = 'test-pass-123'

function psql(sql: string): string {
  const args = ['-U', 'postgres', '-d', 'postgres', '-tAq', '-v', 'ON_ERROR_STOP=1']
  let r = spawnSync('psql', ['-h', 'localhost', '-p', '54322', ...args], {
    input: sql,
    encoding: 'utf8',
    env: { ...process.env, PGPASSWORD: 'postgres' },
  })
  if (r.error || r.status !== 0) {
    r = spawnSync('docker', ['exec', '-i', 'supabase_db_lmsplusv2', 'psql', ...args], {
      input: sql,
      encoding: 'utf8',
    })
  }
  if (r.error) throw new Error(`psql unavailable: ${r.error.message}`)
  if (r.status !== 0) throw new Error(`psql failed: ${r.stderr}`)
  return (r.stdout ?? '').trim()
}

describe('RPC: void_internal_exam_code grades the saved progress of a live attempt', () => {
  let f: ProgressFixture
  let adminClient: SupabaseClient
  let adminId = ''
  let subjectId = ''
  let dialog2Id = ''
  let brokenMcId = ''
  let otherOrgId = ''
  let otherOrgUserIds: string[] = []
  let otherAdminClient: SupabaseClient
  const suffix = fixtureSuffix()
  let n = 0
  const mc = (i: number) => f.mcIds[i] ?? ''

  beforeAll(async () => {
    f = await setupProgressFixture('voidgrade')
    dialog2Id = await insertTwoBlankDialog(f)
    brokenMcId = await insertMcKeyNotInOptions(f)
    const { data: adm, error } = await f.admin
      .from('users')
      .select('id, email')
      .eq('organization_id', f.orgId)
      .eq('role', 'admin')
      .single()
    expect(error).toBeNull()
    const a = requireRpcResult<{ id: string; email: string }>(adm, 'admin user')
    adminId = a.id
    adminClient = await getAuthenticatedClient({ email: a.email, password: PW })
    const { data: q, error: qErr } = await f.admin
      .from('questions')
      .select('subject_id')
      .eq('id', mc(0))
      .single()
    expect(qErr).toBeNull()
    subjectId = requireRpcResult<{ subject_id: string }>(q, 'question').subject_id

    otherOrgId = await createTestOrg({
      admin: f.admin,
      name: `vg other ${suffix}`,
      slug: `vg-other-${suffix}`,
    })
    const email = `vg-other-admin-${suffix}@test.local`
    otherOrgUserIds = [
      await createTestUser({
        admin: f.admin,
        orgId: otherOrgId,
        email,
        password: PW,
        role: 'admin',
      }),
    ]
    otherAdminClient = await getAuthenticatedClient({ email, password: PW })
  }, 180_000)

  afterAll(async () => {
    await cleanupTestData({ admin: f.admin, orgId: otherOrgId, userIds: otherOrgUserIds })
    await f.teardown()
  }, 120_000)

  beforeEach(async () => {
    await clearActiveSessions({ admin: f.admin, orgId: f.orgId })
  })

  async function consumedCode(sessionId: string | null): Promise<string> {
    const { data, error } = await f.admin
      .from('internal_exam_codes')
      .insert({
        code: `VG${suffix}${++n}`,
        subject_id: subjectId,
        student_id: f.studentId,
        issued_by: adminId,
        organization_id: f.orgId,
        expires_at: new Date(Date.now() + 7_200_000).toISOString(),
        ...(sessionId
          ? { consumed_at: new Date().toISOString(), consumed_session_id: sessionId }
          : {}),
      })
      .select('id')
      .single()
    expect(error).toBeNull()
    return requireRpcResult<{ id: string }>(data, 'code').id
  }

  const voidCode = (client: SupabaseClient, code: string, reason = 'admin void') =>
    client.rpc('void_internal_exam_code', { p_code_id: code, p_reason: reason })

  async function codeRow(code: string) {
    const { data, error } = await f.admin
      .from('internal_exam_codes')
      .select('voided_at, voided_by, void_reason')
      .eq('id', code)
      .single()
    expect(error).toBeNull()
    return requireRpcResult<{
      voided_at: string | null
      voided_by: string | null
      void_reason: string | null
    }>(data, 'code row')
  }

  async function codeAudits(code: string) {
    const { data, error } = await f.admin
      .from('audit_events')
      .select('metadata')
      .eq('event_type', 'internal_exam.code_voided')
      .eq('resource_id', code)
    expect(error).toBeNull()
    return (data ?? []) as Array<{ metadata: Record<string, unknown> }>
  }

  /** Live internal-exam attempt: mc0 right, mc1 wrong, saved but not finished. */
  async function liveAttempt() {
    const sessionId = await insertSession({
      f,
      mode: 'internal_exam',
      questionIds: [mc(0), mc(1)],
    })
    await saveAnswer(f, sessionId, mc(0), RIGHT.mc)
    await saveAnswer(f, sessionId, mc(1), WRONG_MC)
    return { sessionId, code: await consumedCode(sessionId) }
  }

  it('grades the saved answers into quiz_session_answers (AC1)', async () => {
    const { sessionId, code } = await liveAttempt()
    expect(await answerRows(f, sessionId)).toHaveLength(0)
    const r = await voidCode(adminClient, code)
    expect(r.error).toBeNull()
    const rows = await answerRows(f, sessionId)
    expect(rows).toHaveLength(2)
    expect(rows.find((x) => x.question_id === mc(0))?.is_correct).toBe(true)
    expect(rows.find((x) => x.question_id === mc(1))?.is_correct).toBe(false)
    expect(await responseCount(f, sessionId)).toBe(2)
  })

  it('stores the graded score, correct count and passed=false on the session (AC2)', async () => {
    const { sessionId, code } = await liveAttempt()
    const r = await voidCode(adminClient, code)
    expect(r.error).toBeNull()
    const s = await sessionRow(f, sessionId)
    expect(Number(s.score_percentage)).toBe(50)
    expect(s.correct_count).toBe(1)
    expect(s.passed).toBe(false)
  })

  it('ends the session, voids the code and writes one code_voided audit row (AC3)', async () => {
    const { sessionId, code } = await liveAttempt()
    const r = await voidCode(adminClient, code, 'because')
    expect(r.error).toBeNull()
    expect(r.data).toEqual([expect.objectContaining({ session_ended: true })])
    expect((await sessionRow(f, sessionId)).ended_at).not.toBeNull()
    const c = await codeRow(code)
    expect(c.voided_at).not.toBeNull()
    expect(c.voided_by).toBe(adminId)
    expect(c.void_reason).toBe('because')
    const audits = await codeAudits(code)
    expect(audits).toHaveLength(1)
    expect(audits[0]?.metadata.session_ended).toBe(true)
  })

  it('audits internal_exam.expired with the graded counts (AC4)', async () => {
    const { sessionId, code } = await liveAttempt()
    await voidCode(adminClient, code)
    const meta = await auditMetadata(f, sessionId, 'internal_exam.expired')
    expect(meta).toHaveLength(1)
    const s = await sessionRow(f, sessionId)
    expect(meta[0]).toMatchObject({
      reason: 'admin_voided',
      answered_count: 2,
      correct_count: s.correct_count,
      passed: false,
    })
    expect(Number(meta[0]?.score)).toBe(Number(s.score_percentage))
    expect(Number(meta[0]?.score)).toBe(50)
  })

  it('voids a live attempt with no saved answers as zero (AC5)', async () => {
    const sessionId = await insertSession({ f, mode: 'internal_exam', questionIds: [mc(0)] })
    const code = await consumedCode(sessionId)
    const r = await voidCode(adminClient, code)
    expect(r.error).toBeNull()
    expect(await answerRows(f, sessionId)).toHaveLength(0)
    const s = await sessionRow(f, sessionId)
    expect(s.correct_count).toBe(0)
    expect(Number(s.score_percentage)).toBe(0)
    expect(s.passed).toBe(false)
    const meta = await auditMetadata(f, sessionId, 'internal_exam.expired')
    expect(meta[0]?.answered_count).toBe(0)
  })

  it('voids an unconsumed code without touching a session or writing an expired audit (AC6)', async () => {
    const expiredCount = async () => {
      const { data, error } = await f.admin
        .from('audit_events')
        .select('id')
        .eq('event_type', 'internal_exam.expired')
        .eq('organization_id', f.orgId)
      expect(error).toBeNull()
      return (data ?? []).length
    }
    const before = await expiredCount()
    const code = await consumedCode(null)
    const r = await voidCode(adminClient, code)
    expect(r.error).toBeNull()
    expect(r.data).toEqual([expect.objectContaining({ session_ended: false })])
    expect((await codeRow(code)).voided_at).not.toBeNull()
    expect(await codeAudits(code)).toHaveLength(1)
    expect(await expiredCount()).toBe(before)
  })

  it('keeps refusing finished attempts, reserved reasons, non-admins and other orgs (AC7)', async () => {
    const done = await insertSession({ f, mode: 'internal_exam', questionIds: [mc(0)] })
    const { data: ended, error: endErr } = await f.admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString() })
      .eq('id', done)
      .select('id')
    expect(endErr).toBeNull()
    expect(ended).toHaveLength(1)
    const doneCode = await consumedCode(done)
    expect((await voidCode(adminClient, doneCode)).error?.message).toBe(
      'cannot_void_finished_attempt',
    )

    const { sessionId, code } = await liveAttempt()
    for (const reason of RESERVED_VOID_REASONS) {
      for (const padded of [reason, `  ${reason} `]) {
        expect((await voidCode(adminClient, code, padded)).error?.message).toBe('invalid_input')
      }
    }
    expect((await sessionRow(f, sessionId)).ended_at).toBeNull()
    expect(await answerRows(f, sessionId)).toHaveLength(0)

    expect((await voidCode(f.student, code)).error?.message).toBe('not_admin')
    expect((await voidCode(otherAdminClient, code)).error?.message).toBe('code_not_found')
    expect((await codeRow(code)).voided_at).toBeNull()
  })

  it('has the expected EXECUTE grants on the RPC and the private helpers (AC8)', () => {
    const out = psql(
      `SELECT p.proname || ':' || has_function_privilege('anon', p.oid, 'EXECUTE') || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') FROM pg_proc p WHERE p.oid IN (
        'public.void_internal_exam_code(uuid,text)'::regprocedure,
        'public._grade_session_progress(uuid,uuid,uuid,text)'::regprocedure,
        'public._score_graded_session(uuid,text,jsonb,int)'::regprocedure) ORDER BY 1;`,
    )
    expect(out.split('\n')).toEqual([
      '_grade_session_progress:false:false',
      '_score_graded_session:false:false',
      'void_internal_exam_code:false:true',
    ])
  })

  it('still voids and ends the attempt when config.question_ids is malformed (AC9)', async () => {
    const { sessionId, code } = await liveAttempt()
    const { error: cfgErr } = await f.admin
      .from('quiz_sessions')
      .update({ config: { pass_mark: 75 } })
      .eq('id', sessionId)
    expect(cfgErr).toBeNull()
    const r = await voidCode(adminClient, code)
    expect(r.error).toBeNull()
    expect(await answerRows(f, sessionId)).toHaveLength(0)
    const s = await sessionRow(f, sessionId)
    expect(s.ended_at).not.toBeNull()
    expect(Number(s.score_percentage)).toBe(0)
    expect((await codeRow(code)).voided_at).not.toBeNull()
    const meta = await auditMetadata(f, sessionId, 'internal_exam.expired')
    expect(meta[0]?.answered_count).toBe(0)
  })

  it('grades only questions in config and with sound bank data (AC10)', async () => {
    const sessionId = await insertSession({
      f,
      mode: 'internal_exam',
      questionIds: [mc(0), brokenMcId],
    })
    await saveAnswer(f, sessionId, mc(0), RIGHT.mc)
    await insertRawProgress(f, sessionId, brokenMcId, RIGHT.mc)
    await insertRawProgress(f, sessionId, mc(2), RIGHT.mc)
    const code = await consumedCode(sessionId)
    const r = await voidCode(adminClient, code)
    expect(r.error).toBeNull()
    expect((await answerRows(f, sessionId)).map((x) => x.question_id)).toEqual([mc(0)])
    expect(Number((await sessionRow(f, sessionId)).score_percentage)).toBe(100)
  })

  it('rejects a second void with code_voided and does not duplicate answer rows (AC11)', async () => {
    const { sessionId, code } = await liveAttempt()
    expect((await voidCode(adminClient, code)).error).toBeNull()
    expect((await voidCode(adminClient, code)).error?.message).toBe('code_voided')
    expect(await answerRows(f, sessionId)).toHaveLength(2)
    expect(await codeAudits(code)).toHaveLength(1)
  })

  it('gives partial credit for non-MC questions exactly as finish_quiz_session does (AC12)', async () => {
    const ids = [mc(0), dialog2Id]
    const partial = {
      blanks: [
        { blank_index: 0, response_text: 'cleared' },
        { blank_index: 1, response_text: 'wrong' },
      ],
    }
    const twin = await insertSession({ f, mode: 'mock_exam', questionIds: ids })
    await saveAnswer(f, twin, mc(0), RIGHT.mc)
    await saveAnswer(f, twin, dialog2Id, partial)
    const finished = await finishSeedSession(f.student, twin)

    const sessionId = await insertSession({ f, mode: 'internal_exam', questionIds: ids })
    await saveAnswer(f, sessionId, mc(0), RIGHT.mc)
    await saveAnswer(f, sessionId, dialog2Id, partial)
    const code = await consumedCode(sessionId)
    const r = await voidCode(adminClient, code)
    expect(r.error).toBeNull()

    const rows = await answerRows(f, sessionId)
    expect(rows.filter((x) => x.question_id === mc(0))).toHaveLength(1)
    expect(rows.filter((x) => x.question_id === dialog2Id)).toHaveLength(2)
    const s = await sessionRow(f, sessionId)
    expect(Number(s.score_percentage)).toBe(Number(finished.score_percentage))
    expect(s.correct_count).toBe(Number(finished.correct_count))
    expect(Number(s.score_percentage)).toBeGreaterThan(0)
    expect(s.passed).toBe(false)
  })
})
