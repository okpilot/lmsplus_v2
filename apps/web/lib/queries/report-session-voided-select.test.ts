import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFrom, mockFetchAllRows } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockFetchAllRows: vi.fn(),
}))

vi.mock('@/lib/supabase-paginate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase-paginate')>()),
  fetchAllRows: mockFetchAllRows,
}))
vi.mock('@/lib/auth/get-session-user', () => ({
  getSessionUser: async () => ({ id: 'user-1' }),
}))
vi.mock('@/lib/auth/require-admin', () => ({
  requireAdmin: async () => ({ supabase: {}, userId: 'a', organizationId: 'org-1' }),
}))
vi.mock('@repo/db/server', () => ({ createServerSupabaseClient: async () => ({ from: mockFrom }) }))
vi.mock('@repo/db/admin', () => ({ adminClient: { from: mockFrom } }))

import { loadAdminReportSession } from './admin-report-session'
import { loadReportSession } from './quiz-report-session'

function recordingChain(selects: string[]) {
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then')
          return (res: (v: unknown) => void) => Promise.resolve({ data: null }).then(res)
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

const hasVoidedAt = (s: string) => /(^|[\s,])voided_at([\s,]|$)/.test(s)

beforeEach(() => {
  vi.resetAllMocks()
  mockFetchAllRows.mockResolvedValue({ data: [], error: null })
})

describe('report session selects voided_at', () => {
  it('student report session select includes voided_at', async () => {
    const selects: string[] = []
    mockFrom.mockImplementation(() => recordingChain(selects))
    await loadReportSession('sess-student-voided')
    expect(selects.some(hasVoidedAt)).toBe(true)
  })

  it('admin report session select includes voided_at', async () => {
    const selects: string[] = []
    mockFrom.mockImplementation(() => recordingChain(selects))
    await loadAdminReportSession('sess-admin-voided')
    expect(selects.some(hasVoidedAt)).toBe(true)
  })
})
