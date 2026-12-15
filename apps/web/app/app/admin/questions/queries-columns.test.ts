import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFrom, mockRequireAdmin } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRequireAdmin: vi.fn(),
}))

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))

import { getQuestionsList } from './queries'

function chainResolving(data: unknown[]) {
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'is', 'order', 'range', 'eq', 'ilike']) {
    chain[m] = vi.fn().mockReturnValue(chain)
  }
  // biome-ignore lint/suspicious/noThenProperty: intentional thenable mock for Supabase query builder
  chain.then = (resolve: (v: unknown) => void) =>
    Promise.resolve({ data, count: data.length, error: null }).then(resolve)
  return chain as Record<string, ReturnType<typeof vi.fn>>
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('getQuestionsList column list', () => {
  it('does not read the explanation columns of the questions table', async () => {
    const chain = chainResolving([])
    mockFrom.mockReturnValue(chain)
    mockRequireAdmin.mockResolvedValue({
      supabase: { from: mockFrom },
      userId: 'admin-1',
      organizationId: 'org-1',
    })

    await getQuestionsList({})

    const columns = String(chain.select?.mock.calls[0]?.[0])
    expect(columns).toContain('question_text')
    expect(columns).not.toContain('explanation_text')
    expect(columns).not.toContain('explanation_image_url')
  })
})
