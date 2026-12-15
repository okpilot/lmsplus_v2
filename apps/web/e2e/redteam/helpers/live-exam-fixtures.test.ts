import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../helpers/supabase', () => ({ getAdminClient: vi.fn() }))
vi.mock('./redteam-client', () => ({ createAuthenticatedClient: vi.fn() }))
vi.mock('./seed-users', () => ({ seedRedTeamUsers: vi.fn() }))

import { cleanupLiveExamFixtures } from './live-exam-fixtures'
import { E2E_REDTEAM_LIVE_EXAM_MARKER as MARKER } from './seed-markers'

type Result = { data: { id: string }[] | null; error: { message: string } | null }
type Call = { table: string; method: string; args: unknown[] }

const EMPTY: Result = { data: [], error: null }
const TABLES = ['quiz_sessions', 'quiz_drafts', 'question_comments'] as const

function buildAdmin(results: Partial<Record<(typeof TABLES)[number], Result>>) {
  const calls: Call[] = []
  const from = (table: (typeof TABLES)[number]) => {
    const chain: Record<string, unknown> = {
      // biome-ignore lint/suspicious/noThenProperty: intentional thenable for Supabase chain mock
      then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
        Promise.resolve(results[table] ?? EMPTY).then(resolve, reject),
    }
    for (const method of ['update', 'delete', 'eq', 'is', 'like', 'select']) {
      chain[method] = (...args: unknown[]) => {
        calls.push({ table, method, args })
        return chain
      }
    }
    return chain
  }
  return {
    admin: { from } as unknown as Parameters<typeof cleanupLiveExamFixtures>[0],
    calls,
  }
}

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('cleanupLiveExamFixtures', () => {
  it('touches only marker rows, soft-deleting sessions and hard-deleting drafts and comments', async () => {
    const { admin, calls } = buildAdmin({})

    await cleanupLiveExamFixtures(admin, 'stu-1')

    const of = (table: string) =>
      calls.filter((c) => c.table === table).map((c) => [c.method, ...c.args])
    expect(of('quiz_sessions')).toEqual([
      ['update', { deleted_at: expect.any(String) }],
      ['eq', 'config->>e2e_marker', MARKER],
      ['is', 'deleted_at', null],
      ['select', 'id'],
    ])
    expect(of('quiz_drafts')).toEqual([
      ['delete'],
      ['eq', 'student_id', 'stu-1'],
      ['eq', 'session_config->>e2e_marker', MARKER],
      ['select', 'id'],
    ])
    expect(of('question_comments')).toEqual([
      ['delete'],
      ['eq', 'user_id', 'stu-1'],
      ['like', 'body', `${MARKER}%`],
      ['select', 'id'],
    ])
  })

  it.each(TABLES)('reports a failed %s step after running the other steps', async (table) => {
    const { admin, calls } = buildAdmin({ [table]: { data: null, error: { message: 'boom' } } })

    await expect(cleanupLiveExamFixtures(admin, 'stu-1')).rejects.toThrow('boom')
    expect(new Set(calls.map((c) => c.table))).toEqual(new Set(TABLES))
  })

  it('stays silent when nothing was left to clean', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})

    await cleanupLiveExamFixtures(buildAdmin({}).admin, 'stu-1')

    expect(info).not.toHaveBeenCalled()
  })

  it('logs the count of every table it changed', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const { admin } = buildAdmin({
      quiz_sessions: { data: [{ id: 'a' }, { id: 'b' }], error: null },
      quiz_drafts: { data: [{ id: 'c' }], error: null },
      question_comments: { data: [{ id: 'd' }], error: null },
    })

    await cleanupLiveExamFixtures(admin, 'stu-1')

    expect(info.mock.calls.map((c) => c[0])).toEqual([
      '[live-exam] soft-deleted 2',
      '[live-exam] deleted 1 draft(s)',
      '[live-exam] deleted 1 comment(s)',
    ])
  })
})
