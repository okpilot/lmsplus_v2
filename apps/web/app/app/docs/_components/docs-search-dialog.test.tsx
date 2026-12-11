import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DocsSearchDialog } from './docs-search-dialog'

const mockIsPhone = vi.hoisted(() => vi.fn())

vi.mock('../_hooks/use-media-query', () => ({ useMediaQuery: mockIsPhone }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

function setup(open = true) {
  render(<DocsSearchDialog entries={[]} open={open} onOpenChange={vi.fn()} />)
}

beforeEach(() => {
  mockIsPhone.mockReset()
})

describe('DocsSearchDialog', () => {
  it('opens a full-screen sheet with a Close button on a phone', () => {
    mockIsPhone.mockReturnValue(true)
    setup()
    expect(screen.getByRole('dialog', { name: 'Search docs' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })

  it('opens a dialog without a Close button from the sm breakpoint', () => {
    mockIsPhone.mockReturnValue(false)
    setup()
    expect(screen.getByRole('dialog', { name: 'Search docs' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
  })

  it('renders nothing while closed', () => {
    mockIsPhone.mockReturnValue(false)
    setup(false)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows the search field in both layouts', () => {
    for (const phone of [true, false]) {
      mockIsPhone.mockReturnValue(phone)
      const { unmount } = render(<DocsSearchDialog entries={[]} open onOpenChange={vi.fn()} />)
      expect(screen.getByRole('combobox', { name: 'Search docs' })).toBeInTheDocument()
      unmount()
    }
  })
})
