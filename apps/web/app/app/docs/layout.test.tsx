import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequireAdmin = vi.hoisted(() => vi.fn())
const mockBuildDocSearchIndex = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))
vi.mock('@/lib/docs/pages', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildDocSearchIndex: mockBuildDocSearchIndex,
}))
vi.mock('next/navigation', () => ({
  usePathname: () => '/app/docs/overview',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  notFound: vi.fn(),
}))

import DocsLayout from './layout'

describe('DocsLayout', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockBuildDocSearchIndex.mockResolvedValue([])
  })

  it('renders for an admin and builds the search index once', async () => {
    mockRequireAdmin.mockResolvedValue({ supabase: {}, userId: 'admin-1', organizationId: 'org-1' })

    const result = await DocsLayout({ children: 'docs-content' })

    expect(result).toBeTruthy()
    expect(mockBuildDocSearchIndex).toHaveBeenCalledTimes(1)
  })

  it('rejects with the admin-check error and builds no search index for a non-admin', async () => {
    mockRequireAdmin.mockRejectedValueOnce(new Error('NEXT_REDIRECT:/app/dashboard'))

    await expect(DocsLayout({ children: 'docs-content' })).rejects.toThrow(
      'NEXT_REDIRECT:/app/dashboard',
    )
    expect(mockBuildDocSearchIndex).not.toHaveBeenCalled()
  })
})
