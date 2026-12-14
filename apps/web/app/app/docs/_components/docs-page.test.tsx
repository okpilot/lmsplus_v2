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

const mockGetDocPage = vi.hoisted(() => vi.fn())

vi.mock('@/lib/docs/pages', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/docs/pages')>()
  mockGetDocPage.mockImplementation(actual.getDocPage)
  return { ...actual, getDocPage: mockGetDocPage }
})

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

  describe('page intro', () => {
    const fixture = {
      meta: {
        slug: 'dashboard',
        title: 'Dashboard',
        status: 'live',
        issues: [],
      },
      content: {
        summary: 'First intro paragraph.\n\nSecond intro paragraph with **bold words**.',
        sections: [],
      },
    }

    it('renders a two-paragraph summary as two paragraphs in the header', async () => {
      mockGetDocPage.mockResolvedValueOnce(fixture)

      const { container } = render(await DocsPage({ slug: 'dashboard' }))

      const paragraphs = Array.from(container.querySelectorAll('header p')).map(
        (p) => p.textContent,
      )
      expect(paragraphs).toContain('First intro paragraph.')
      expect(paragraphs).toContain('Second intro paragraph with bold words.')
    })

    it('renders **bold** in the summary as strong text, not literal asterisks', async () => {
      mockGetDocPage.mockResolvedValueOnce(fixture)

      const { container } = render(await DocsPage({ slug: 'dashboard' }))

      expect(container.querySelector('header strong')?.textContent).toBe('bold words')
      expect(container.querySelector('header')?.textContent).not.toContain('**')
    })

    it('keeps the summary muted by wrapping it in a text-muted-foreground container', async () => {
      mockGetDocPage.mockResolvedValueOnce(fixture)

      const { container } = render(await DocsPage({ slug: 'dashboard' }))

      const first = screen.getByText('First intro paragraph.')
      const wrapper = first.closest('.text-muted-foreground')
      expect(wrapper?.tagName).toBe('DIV')
      expect(wrapper?.contains(container.querySelector('header strong'))).toBe(true)
    })
  })
})
