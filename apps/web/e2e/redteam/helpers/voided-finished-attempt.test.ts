import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../helpers/supabase', () => ({ getAdminClient: vi.fn() }))
vi.mock('./redteam-client', () => ({ createAuthenticatedClient: vi.fn() }))
vi.mock('./seed-users', () => ({ seedRedTeamAdmin: vi.fn() }))
vi.mock('./seed-core', () => ({ upsertUser: vi.fn() }))
vi.mock('./exam-sitting-seed', () => ({ cleanupSittingFixtures: vi.fn() }))

import { cleanupSittingFixtures } from './exam-sitting-seed'
import { cleanupVoidedAttemptFixture, type VoidedAttemptFixture } from './voided-finished-attempt'

type Result = { data: { id: string }[] | null; error: { message: string } | null }
type Call = { table: string; method: string; args: unknown[] }

const ALL_ROWS: Record<string, Result> = {
  quiz_sessions: { data: [{ id: 's-1' }], error: null },
  questions: { data: [{ id: 'q-1' }], error: null },
}

function fixture(overrides: Record<string, Result | Error>) {
  const results: Record<string, Result | Error | undefined> = { ...ALL_ROWS, ...overrides }
  const calls: Call[] = []
  const from = (table: string) => {
    const chain: Record<string, unknown> = {
      // biome-ignore lint/suspicious/noThenProperty: intentional thenable for Supabase chain mock
      then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => {
        const r = results[table] ?? { data: [], error: null }
        return (r instanceof Error ? Promise.reject(r) : Promise.resolve(r)).then(resolve, reject)
      },
    }
    for (const method of ['update', 'in', 'is', 'select']) {
      chain[method] = (...args: unknown[]) => {
        calls.push({ table, method, args })
        return chain
      }
    }
    return chain
  }
  const f = {
    admin: { from },
    track: { sittingIds: ['sit-1'], subjectIds: ['sub-1'], adminId: 'adm-1' },
    sessionIds: ['s-1'],
    questionIds: ['q-1'],
  } as unknown as VoidedAttemptFixture
  return { f, calls }
}

beforeEach(() => {
  vi.mocked(cleanupSittingFixtures).mockReset().mockResolvedValue(undefined)
})

describe('cleanupVoidedAttemptFixture', () => {
  it('soft-deletes the tracked sessions and questions, cleans the sittings and resets the ids', async () => {
    const { f, calls } = fixture({})
    await cleanupVoidedAttemptFixture(f)
    const of = (table: string) =>
      calls.filter((c) => c.table === table).map((c) => [c.method, ...c.args])
    expect(of('quiz_sessions')).toEqual([
      ['update', { deleted_at: expect.any(String) }],
      ['in', 'id', ['s-1']],
      ['is', 'deleted_at', null],
      ['select', 'id'],
    ])
    expect(of('questions')).toEqual([
      ['update', { deleted_at: expect.any(String) }],
      ['in', 'id', ['q-1']],
      ['is', 'deleted_at', null],
      ['select', 'id'],
    ])
    expect(cleanupSittingFixtures).toHaveBeenCalledTimes(1)
    expect(f.sessionIds).toEqual([])
    expect(f.questionIds).toEqual([])
  })

  it('collects a returned session error, still runs the other steps and throws', async () => {
    const { f } = fixture({ quiz_sessions: { data: null, error: { message: 'sess boom' } } })
    await expect(cleanupVoidedAttemptFixture(f)).rejects.toThrow('cleanup: sessions: sess boom')
    expect(cleanupSittingFixtures).toHaveBeenCalledTimes(1)
    expect(f.sessionIds).toEqual([])
  })

  it('collects a thrown question error and throws', async () => {
    const { f } = fixture({ questions: new Error('q down') })
    await expect(cleanupVoidedAttemptFixture(f)).rejects.toThrow('cleanup: questions: q down')
    expect(f.questionIds).toEqual([])
  })

  it.each([
    ['quiz_sessions', [], 'cleanup: sessions: expected 1 row(s), updated 0'],
    ['questions', [], 'cleanup: questions: expected 1 row(s), updated 0'],
    ['questions', null, 'cleanup: questions: expected 1 row(s), updated 0'],
  ])(
    'reports tracked %s rows that were not soft-deleted (data %j), still cleans the sittings and throws',
    async (table, data, message) => {
      const { f } = fixture({ [table]: { data, error: null } })
      await expect(cleanupVoidedAttemptFixture(f)).rejects.toThrow(message)
      expect(cleanupSittingFixtures).toHaveBeenCalledTimes(1)
    },
  )

  it('reports nothing when the cleanup runs again with no tracked ids', async () => {
    const { f, calls } = fixture({})
    await cleanupVoidedAttemptFixture(f)
    const first = calls.length
    expect(first).toBeGreaterThan(0)
    await expect(cleanupVoidedAttemptFixture(f)).resolves.toBeUndefined()
    expect(calls).toHaveLength(first)
  })

  it('collects a sitting cleanup error and throws', async () => {
    vi.mocked(cleanupSittingFixtures).mockRejectedValue(new Error('sit boom'))
    const { f } = fixture({})
    await expect(cleanupVoidedAttemptFixture(f)).rejects.toThrow('cleanup: sit boom')
  })
})
