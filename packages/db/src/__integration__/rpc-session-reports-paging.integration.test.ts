import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { requireRpcResult, requireRpcRows } from './guards'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

// #1974: get_session_reports clamps p_limit (1..1000, default 10) and p_offset (>= 0).

const PASSWORD = 'test-pass-123'
const SESSION_COUNT = 12

type Row = { id: string; total_count: number | string }

describe('get_session_reports paging clamp', () => {
  const admin = getAdminClient()
  let orgId = ''
  const userIds: string[] = []
  let student: SupabaseClient
  let deletedId = ''

  async function page(args: { p_limit?: number | null; p_offset?: number | null }) {
    const { data, error } = await student.rpc('get_session_reports', {
      p_sort: 'started_at',
      p_dir: 'desc',
      ...args,
    })
    expect(error).toBeNull()
    return requireRpcRows<Row>(data, 'get_session_reports')
  }

  beforeAll(async () => {
    const suffix = fixtureSuffix()
    orgId = await createTestOrg({
      admin,
      name: `Test Org reports paging ${suffix}`,
      slug: `test-rep-paging-${suffix}`,
    })
    const email = `student-rep-paging-${suffix}@test.local`
    const studentId = await createTestUser({
      admin,
      orgId,
      email,
      password: PASSWORD,
      role: 'student',
    })
    userIds.push(studentId)
    const base = Date.now() - 3_600_000
    const rows = Array.from({ length: SESSION_COUNT }, (_, i) => ({
      organization_id: orgId,
      student_id: studentId,
      mode: 'quick_quiz' as const,
      config: { question_ids: [] },
      total_questions: 3,
      correct_count: 2,
      score_percentage: 66.67,
      started_at: new Date(base + i * 60_000).toISOString(),
      ended_at: new Date(base + i * 60_000 + 30_000).toISOString(),
    }))
    const { error } = await admin.from('quiz_sessions').insert(rows)
    if (error) throw new Error(`seed sessions: ${error.message}`)
    // Ended and newest, so only its deleted_at keeps it out of the list.
    const deletedStart = base + SESSION_COUNT * 60_000
    const { data: deleted, error: deletedError } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'quick_quiz',
        config: { question_ids: [] },
        total_questions: 3,
        correct_count: 2,
        score_percentage: 66.67,
        started_at: new Date(deletedStart).toISOString(),
        ended_at: new Date(deletedStart + 30_000).toISOString(),
        deleted_at: new Date().toISOString(),
      })
      .select('id')
      .single()
    if (deletedError) throw new Error(`seed deleted session: ${deletedError.message}`)
    deletedId = requireRpcResult<{ id: string }>(deleted, 'seed deleted session').id
    student = await getAuthenticatedClient({ email, password: PASSWORD })
  }, 120_000)

  afterAll(async () => {
    await cleanupTestData({ admin, orgId: orgId || undefined, userIds })
  })

  it('leaves a deleted session out of the list and out of total_count', async () => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .select('id')
      .eq('id', deletedId)
      .not('deleted_at', 'is', null)
    expect(error).toBeNull()
    expect(data).toEqual([{ id: deletedId }])

    const rows = await page({ p_limit: 1000, p_offset: 0 })
    expect(rows.map((r) => r.id)).not.toContain(deletedId)
    expect(Number(rows[0]?.total_count)).toBe(SESSION_COUNT)
  })

  it('p_limit 1 returns one session', async () => {
    expect(await page({ p_limit: 1, p_offset: 0 })).toHaveLength(1)
  })

  it('p_limit -1 returns the default page of 10 without error', async () => {
    expect(await page({ p_limit: -1, p_offset: 0 })).toHaveLength(10)
  })

  it('p_limit null returns the default page of 10, not every session', async () => {
    expect(await page({ p_limit: null, p_offset: 0 })).toHaveLength(10)
  })

  it('p_limit 5000 returns all sessions when the cap is not hit', async () => {
    expect(await page({ p_limit: 5000, p_offset: 0 })).toHaveLength(SESSION_COUNT)
  })

  it('p_offset -5 returns the same first page as offset 0', async () => {
    const base = await page({ p_limit: 10, p_offset: 0 })
    expect(base).toHaveLength(10)
    const rows = await page({ p_limit: 10, p_offset: -5 })
    expect(rows.map((r) => r.id)).toEqual(base.map((r) => r.id))
  })

  it('p_offset null returns the same first page as offset 0', async () => {
    const base = await page({ p_limit: 10, p_offset: 0 })
    const rows = await page({ p_limit: 10, p_offset: null })
    expect(rows.map((r) => r.id)).toEqual(base.map((r) => r.id))
  })

  it('total_count is unchanged by the clamp', async () => {
    for (const args of [
      { p_limit: 10, p_offset: 0 },
      { p_limit: -1, p_offset: -5 },
      { p_limit: null, p_offset: null },
      { p_limit: 5000, p_offset: 0 },
    ]) {
      const rows = await page(args)
      expect(Number(rows[0]?.total_count)).toBe(SESSION_COUNT)
    }
  })

  it('p_limit 5000 returns at most 1000 rows when more sessions exist', async () => {
    const email = `student-rep-cap-${fixtureSuffix()}@test.local`
    const bigId = await createTestUser({ admin, orgId, email, password: PASSWORD, role: 'student' })
    userIds.push(bigId)
    const base = Date.now() - 7_200_000
    const rows = Array.from({ length: 1001 }, (_, i) => ({
      organization_id: orgId,
      student_id: bigId,
      mode: 'quick_quiz' as const,
      config: { question_ids: [] },
      total_questions: 3,
      correct_count: 2,
      score_percentage: 66.67,
      started_at: new Date(base + i * 1000).toISOString(),
      ended_at: new Date(base + i * 1000 + 500).toISOString(),
    }))
    const { error } = await admin.from('quiz_sessions').insert(rows)
    if (error) throw new Error(`seed cap sessions: ${error.message}`)
    const big = await getAuthenticatedClient({ email, password: PASSWORD })
    const {
      data,
      count,
      error: rpcError,
    } = await big.rpc(
      'get_session_reports',
      { p_sort: 'started_at', p_dir: 'desc', p_limit: 5000, p_offset: 0 },
      { count: 'exact' },
    )
    expect(rpcError).toBeNull()
    expect(count).toBe(1000)
    const out = requireRpcRows<Row>(data, 'get_session_reports')
    expect(Number(out[0]?.total_count)).toBe(1001)
  }, 180_000)
})
