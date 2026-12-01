import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAdminFrom } = vi.hoisted(() => ({ mockAdminFrom: vi.fn() }))

vi.mock('@/lib/auth/require-admin', () => ({
  requireAdmin: vi.fn(async () => ({ supabase: {}, userId: 'a1', organizationId: 'org-1' })),
}))
vi.mock('@repo/db/admin', () => ({ adminClient: { from: mockAdminFrom } }))

import { listInternalExamAttempts } from './attempts-queries'

const row = {
  id: 'sess-1',
  student_id: 'stu-1',
  subject_id: 'sub-1',
  started_at: '2026-04-27T12:00:00.000Z',
  ended_at: '2026-04-27T12:30:00.000Z',
  total_questions: 20,
  correct_count: 0,
  score_percentage: null,
  passed: null,
  voided_at: '2026-04-27T12:20:00.000Z',
  easa_subjects: null,
  users: null,
  internal_exam_codes: null,
}

function chain(selects: string[]) {
  const result = { data: [row], error: null, count: 1 }
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        // biome-ignore lint/suspicious/noThenProperty: thenable Supabase chain mock
        if (prop === 'then') return (res: (v: unknown) => void) => Promise.resolve(result).then(res)
        if (prop === 'select')
          return (s: unknown) => {
            selects.push(String(s))
            return proxy
          }
        return () => proxy
      },
    },
  )
  return proxy
}

beforeEach(() => vi.resetAllMocks())

describe('listInternalExamAttempts voided', () => {
  it('selects voided_at on the data query', async () => {
    const selects: string[] = []
    mockAdminFrom.mockImplementation(() => chain(selects))
    await listInternalExamAttempts()
    expect(selects.some((s) => /(^|[\s,(])voided_at([\s,)]|$)/.test(s))).toBe(true)
  })

  it('maps the selected voided_at into voidedAt on the row', async () => {
    mockAdminFrom.mockImplementation(() => chain([]))
    const result = await listInternalExamAttempts()
    expect(result.rows[0]).toMatchObject({ voidedAt: '2026-04-27T12:20:00.000Z' })
  })
})
