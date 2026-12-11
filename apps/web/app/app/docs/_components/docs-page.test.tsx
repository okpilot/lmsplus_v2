import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockNotFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
)

vi.mock('next/navigation', () => ({
  notFound: mockNotFound,
  usePathname: () => '/app/docs/dashboard',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))

import { listDocPages } from '@/lib/docs/pages'
import { DocsPage } from './docs-page'

const LIVE_NOTE = 'The full guide for this page is not written yet.'

describe('DocsPage', () => {
  beforeEach(() => {
    mockNotFound.mockClear()
  })

  it('calls notFound() for an unknown slug', async () => {
    await expect(DocsPage({ slug: 'nope' })).rejects.toThrow('NEXT_NOT_FOUND')
    expect(mockNotFound).toHaveBeenCalledTimes(1)
  })

  it('shows the not-written note on a live page without sections', async () => {
    render(await DocsPage({ slug: 'dashboard' }))

    expect(screen.getByText(LIVE_NOTE)).toBeInTheDocument()
  })

  it('does not show the live-page note on a planned page', async () => {
    const planned = (await Promise.resolve(listDocPages())).find(
      (p: { status: string }) => p.status === 'planned',
    )
    expect(planned).toBeDefined()

    render(await DocsPage({ slug: (planned as { slug: string }).slug }))

    expect(screen.queryByText(LIVE_NOTE)).not.toBeInTheDocument()
  })
})
