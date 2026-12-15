import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequireAdmin = vi.hoisted(() => vi.fn())
const mockDocsPage = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))
vi.mock('./_components/docs-page', () => ({ DocsPage: mockDocsPage }))

import DocsIndexPage from './page'

const SENTINEL = new Error('admin check failed')
const render = DocsIndexPage as unknown as (props?: object) => unknown

describe('docs index page', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('rejects before rendering when the admin check fails', async () => {
    mockRequireAdmin.mockRejectedValue(SENTINEL)

    await expect(Promise.resolve(render())).rejects.toBe(SENTINEL)
    expect(mockDocsPage).not.toHaveBeenCalled()
  })
})
