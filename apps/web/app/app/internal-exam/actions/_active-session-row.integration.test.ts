// R5 (#1778): the settle re-read in _active-session-row.ts against real Postgres, student client.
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
import { type ActiveRow, classifyRows } from './_active-session-row'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const email = `int-asr-${suffix}@test.local`
const password = 'test-pass-123'
const LIMIT = 600

let orgId = ''
let studentId = ''
const sessionIds: string[] = []

async function seedOverdue(extraSeconds: number): Promise<string> {
  // Started well past limit + 30 s grace + margin (>= 60 s).
  const startedAt = new Date(Date.now() - (LIMIT + 30 + 120) * 1000).toISOString()
  const { data, error } = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: orgId,
      student_id: studentId,
      mode: 'internal_exam',
      config: { pass_mark: 75, question_ids: [crypto.randomUUID()] },
      total_questions: 1,
      time_limit_seconds: LIMIT,
      extra_seconds: extraSeconds,
      started_at: startedAt,
    })
    .select('id')
    .single()
  if (error) throw new Error(`seed session: ${error.message}`)
  sessionIds.push(data.id as string)
  return data.id as string
}

async function staleRow(id: string): Promise<ActiveRow> {
  const { data, error } = await admin
    .from('quiz_sessions')
    .select(
      'id, subject_id, started_at, time_limit_seconds, extra_seconds, config, easa_subjects(name, short)',
    )
    .eq('id', id)
    .single()
  if (error) throw new Error(`read row: ${error.message}`)
  const r = data as Record<string, unknown> | null
  if (
    !r ||
    typeof r.id !== 'string' ||
    typeof r.started_at !== 'string' ||
    typeof r.time_limit_seconds !== 'number' ||
    typeof r.extra_seconds !== 'number' ||
    !r.config ||
    typeof r.config !== 'object'
  ) {
    throw new Error('read row: unexpected shape')
  }
  return { ...(data as unknown as ActiveRow), extra_seconds: 0 }
}

describe('_active-session-row settle re-read (integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-asr ${suffix}`, slug: `int-asr-${suffix}` })
    studentId = await createTestUser({ admin, orgId, email, password, role: 'student' })
  })

  afterEach(async () => {
    await clearActiveSessions({ admin, studentIds: [studentId] })
  })

  afterAll(async () => {
    const errors: string[] = []
    if (sessionIds.length > 0) {
      const { data, error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .in('id', sessionIds)
        .select('id')
      if (error) errors.push(`cleanup sessions: ${error.message}`)
      else if (data?.length !== sessionIds.length)
        errors.push('cleanup sessions: row count mismatch')
    }
    try {
      await cleanupTestData({ admin, orgId, userIds: [studentId] })
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(errors.join('; '))
  })

  it('returns a session when the stale read was overdue but the extension has committed', async () => {
    const id = await seedOverdue(600)
    await signInAs(email, password)
    const supabase = await createServerSupabaseClient()

    const result = await classifyRows(supabase, [await staleRow(id)])

    expect(result.expiredSessionIds).toEqual([])
    expect(result.orphanedSessionIds).toEqual([])
    expect(result.sessions.map((s) => s.sessionId)).toEqual([id])
  })

  it('expires and ends a truly overdue session without a re-read', async () => {
    const id = await seedOverdue(0)
    await signInAs(email, password)
    const supabase = await createServerSupabaseClient()

    const result = await classifyRows(supabase, [await staleRow(id)])

    expect(result.expiredSessionIds).toEqual([id])
    const { data, error } = await admin
      .from('quiz_sessions')
      .select('ended_at')
      .eq('id', id)
      .single()
    expect(error).toBeNull()
    expect(typeof data?.ended_at).toBe('string')
  })
})
