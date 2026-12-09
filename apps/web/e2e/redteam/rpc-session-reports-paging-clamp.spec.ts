/**
 * Red Team Vector QS (#1974): get_session_reports paging clamp (mig 20261209000100).
 *
 * Attack: a student calls the RPC directly (bypassing getSessionReports' fixed PAGE_SIZE) with
 * p_limit NULL / negative / 5000 and p_offset NULL / negative, to read an unbounded result set
 * or force a LIMIT/OFFSET error.
 * Expected: p_limit NULL or < 1 → 10 rows; > 1000 → 1000 rows (PostgREST exact count, which is
 * not bounded by max_rows); p_offset NULL or < 0 → the offset-0 page; no error.
 * Control: p_limit 11 returns 11 rows; p_limit 1000 p_offset 1000 returns the 1001st row;
 * total_count is 1001 on every call.
 */

import { expect, test } from '@playwright/test'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { getEgmontOrgId, upsertUser } from './helpers/seed-core'
import {
  E2E_REDTEAM_QS_MARKER,
  E2E_REDTEAM_QS_STUDENT_EMAIL,
  E2E_REDTEAM_QS_STUDENT_PASSWORD,
} from './helpers/seed-markers'

const SESSION_COUNT = 1001

type Client = Awaited<ReturnType<typeof createAuthenticatedClient>>
type PageArgs = { p_limit?: number | null; p_offset?: number | null }

const isRow = (v: unknown): v is { id: string; total_count: number | string } =>
  typeof v === 'object' && v !== null && 'id' in v && 'total_count' in v

test.describe('Red Team: get_session_reports paging clamp (Vector QS)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let orgId: string
  let studentId: string
  let student: Client

  const page = async (args: PageArgs) => {
    const { data, count, error } = await student.rpc(
      'get_session_reports',
      { p_sort: 'started_at', p_dir: 'desc', ...args },
      { count: 'exact' },
    )
    expect(error).toBeNull()
    expect(Array.isArray(data)).toBe(true)
    const rows = (data as unknown[]).filter(isRow)
    expect(rows).toHaveLength((data as unknown[]).length)
    return { rows, count, total: Number(rows[0]?.total_count) }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    orgId = await getEgmontOrgId(admin)
    studentId = await upsertUser(
      admin,
      E2E_REDTEAM_QS_STUDENT_EMAIL,
      E2E_REDTEAM_QS_STUDENT_PASSWORD,
      orgId,
      'student',
    )
    const { data, error } = await admin
      .from('users')
      .update({ deleted_at: null })
      .eq('id', studentId)
      .select('id')
    if (error) throw new Error(`beforeAll revive QS student: ${error.message}`)
    if (!data?.length) throw new Error('beforeAll revive QS student: no row updated')
    student = await createAuthenticatedClient(
      E2E_REDTEAM_QS_STUDENT_EMAIL,
      E2E_REDTEAM_QS_STUDENT_PASSWORD,
    )
  })

  test.afterEach(async () => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('student_id', studentId)
      .eq('config->>e2e_marker', E2E_REDTEAM_QS_MARKER)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`afterEach soft-delete QS sessions: ${error.message}`)
    if ((data?.length ?? 0) > 0) console.log(`[cleanup] soft-deleted ${data?.length} QS session(s)`)
  })

  test('QS: direct callers cannot bypass the page size or offset floor', async () => {
    // The dedicated student starts with no live sessions, so total_count is exactly SESSION_COUNT.
    const pre = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('student_id', studentId)
      .is('deleted_at', null)
      .select('id')
    expect(pre.error).toBeNull()

    const base = Date.now() - 7_200_000
    const { error: seedErr } = await admin.from('quiz_sessions').insert(
      Array.from({ length: SESSION_COUNT }, (_, i) => ({
        organization_id: orgId,
        student_id: studentId,
        mode: 'quick_quiz' as const,
        config: { question_ids: [], e2e_marker: E2E_REDTEAM_QS_MARKER },
        total_questions: 1,
        correct_count: 1,
        score_percentage: 100,
        started_at: new Date(base + i * 1000).toISOString(),
        ended_at: new Date(base + i * 1000 + 500).toISOString(),
      })),
    )
    expect(seedErr).toBeNull()

    // Control: an in-range limit is honoured, and rows past 1000 are reachable by paging.
    const eleven = await page({ p_limit: 11, p_offset: 0 })
    expect(eleven.count).toBe(11)
    expect(eleven.total).toBe(SESSION_COUNT)
    const tail = await page({ p_limit: 1000, p_offset: 1000 })
    expect(tail.count).toBe(SESSION_COUNT - 1000)

    // Attack: unbounded / negative limits.
    for (const p_limit of [null, -1, 0]) {
      const r = await page({ p_limit, p_offset: 0 })
      expect(r.count).toBe(10)
      expect(r.total).toBe(SESSION_COUNT)
    }
    const huge = await page({ p_limit: 5000, p_offset: 0 })
    expect(huge.count).toBe(1000)
    expect(huge.total).toBe(SESSION_COUNT)

    // Attack: negative / NULL offsets resolve to the first page.
    const first = await page({ p_limit: 10, p_offset: 0 })
    expect(first.rows).toHaveLength(10)
    for (const p_offset of [null, -5]) {
      const r = await page({ p_limit: 10, p_offset })
      expect(r.rows.map((x) => x.id)).toEqual(first.rows.map((x) => x.id))
    }
  })
})
