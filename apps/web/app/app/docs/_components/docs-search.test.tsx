import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DocsSearch } from './docs-search'

vi.mock('../_hooks/use-media-query', () => ({ useMediaQuery: () => false }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

beforeEach(() => {
  vi.resetAllMocks()
})

describe('DocsSearch', () => {
  it('keeps the dialog closed at first', () => {
    render(<DocsSearch entries={[]} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens the search dialog from the wide button', async () => {
    render(<DocsSearch entries={[]} />)
    await userEvent.click(screen.getByRole('button', { name: /Search docs.*Ctrl K/ }))
    expect(screen.getByRole('dialog', { name: 'Search docs' })).toBeInTheDocument()
  })

  it('opens the search dialog from the icon button', async () => {
    render(<DocsSearch entries={[]} />)
    await userEvent.click(screen.getByRole('button', { name: 'Search docs' }))
    expect(screen.getByRole('dialog', { name: 'Search docs' })).toBeInTheDocument()
  })

  it('opens the search dialog from the Ctrl K shortcut', async () => {
    render(<DocsSearch entries={[]} />)
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(screen.getByRole('dialog', { name: 'Search docs' })).toBeInTheDocument()
  })
})
