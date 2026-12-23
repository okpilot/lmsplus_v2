// #2207: the exam-running block page settles an overdue attempt through the real RPC, student client.
import { createServerSupabaseClient } from '@repo/db/server'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupTestData,
  clearActiveSessions,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { settleOverdueInternalExam } from './settle-overdue-internal-exam'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const email = `int-sox-${suffix}@test.local`
const password = 'test-pass-123'
const LIMIT = 600

let orgId = ''
let studentId = ''
const sessionIds: string[] = []

async function seed(ageSeconds: number): Promise<string> {
  const { data, error } = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: orgId,
      student_id: studentId,
      mode: 'internal_exam',
      config: { pass_mark: 75, question_ids: [crypto.randomUUID()] },
      total_questions: 1,
      time_limit_seconds: LIMIT,
      extra_seconds: 0,
      started_at: new Date(Date.now() - ageSeconds * 1000).toISOString(),
    })
    .select('id')
    .single()
  if (error) throw new Error(`seed session: ${error.message}`)
  sessionIds.push(data.id as string)
  return data.id as string
}

/** The redirect target of a Server Action that ends in redirect(), or null when it returned. */
async function runAction(id: string): Promise<{ target: string | null; result: unknown }> {
  const fd = new FormData()
  fd.set('sessionId', id)
  try {
    const result = await (
      settleOverdueInternalExam as (a: unknown, b: unknown) => Promise<unknown>
    )(fd, fd)
    return { target: null, result }
  } catch (e) {
    const digest = (e as { digest?: unknown }).digest
    if (typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT')) {
      return { target: digest.split(';')[2] ?? null, result: undefined }
    }
    throw e
  }
}

const sessionRow = async (id: string) => {
  const { data, error } = await admin.from('quiz_sessions').select('ended_at').eq('id', id).single()
  if (error) throw new Error(`read session: ${error.message}`)
  return data
}

describe('settleOverdueInternalExam (integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-sox ${suffix}`, slug: `int-sox-${suffix}` })
    studentId = await createTestUser({ admin, orgId, email, password, role: 'student' })
  })

  afterEach(async () => {
    await clearActiveSessions({ admin, studentIds: [studentId] })
  })

  afterAll(async () => {
    const errors: string[] = []
    if (sessionIds.length > 0) {
      const { error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .in('id', sessionIds)
        .select('id')
      if (error) errors.push(`cleanup sessions: ${error.message}`)
    }
    try {
      await cleanupTestData({ admin, orgId, userIds: [studentId] })
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(errors.join('; '))
  })

  it('settles an overdue live attempt, audits internal_exam.expired and lifts the block', async () => {
    const id = await seed(LIMIT + 30 + 120)
    await signInAs(email, password)
    const supabase = await createServerSupabaseClient()
    const { data: before } = await supabase.rpc('get_live_internal_exam')
    expect(JSON.stringify(before)).toContain(id)

    const { target } = await runAction(id)

    expect(target).toBe(`/app/internal-exam/report?session=${id}`)
    expect(typeof (await sessionRow(id)).ended_at).toBe('string')
    const { data: audit, error } = await admin
      .from('audit_events')
      .select('event_type')
      .eq('resource_id', id)
      .eq('event_type', 'internal_exam.expired')
    expect(error).toBeNull()
    expect(audit).toHaveLength(1)
    const { data: after } = await supabase.rpc('get_live_internal_exam')
    expect(after).toEqual([])
  })

  it('opens the same report and records one expiry when the student asks a second time', async () => {
    const id = await seed(LIMIT + 30 + 120)
    await signInAs(email, password)
    const first = await runAction(id)
    const endedAt = (await sessionRow(id)).ended_at

    const second = await runAction(id)

    expect(first.target).toBe(`/app/internal-exam/report?session=${id}`)
    expect(second.target).toBe(`/app/internal-exam/report?session=${id}`)
    expect((await sessionRow(id)).ended_at).toBe(endedAt)
    const { data: audit, error } = await admin
      .from('audit_events')
      .select('id')
      .eq('resource_id', id)
      .eq('event_type', 'internal_exam.expired')
    expect(error).toBeNull()
    expect(audit).toHaveLength(1)
  })

  it('writes nothing and tells the student to wait when the attempt is not overdue', async () => {
    const id = await seed(10)
    await signInAs(email, password)

    const { target, result } = await runAction(id)

    expect(target).toBeNull()
    expect(result).toEqual({
      success: false,
      error: 'Your time is not over yet. Try again in a few seconds.',
    })
    expect((await sessionRow(id)).ended_at).toBeNull()
    const { data: audit } = await admin
      .from('audit_events')
      .select('id')
      .eq('resource_id', id)
      .eq('event_type', 'internal_exam.expired')
    expect(audit).toEqual([])
  })
})
