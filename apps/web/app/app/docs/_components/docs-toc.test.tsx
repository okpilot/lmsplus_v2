import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DocsToc } from './docs-toc'

const mockActive = vi.hoisted(() => vi.fn())

vi.mock('../_hooks/use-active-section', () => ({ useActiveSection: mockActive }))

const ITEMS = [
  { id: 'one', heading: 'One' },
  { id: 'two', heading: 'Two' },
]

describe('DocsToc', () => {
  it('marks only the section being read as the current location', () => {
    mockActive.mockReturnValue('two')
    render(<DocsToc items={ITEMS} />)
    const aside = screen.getByRole('complementary', { name: 'On this page' })
    const links = [...aside.querySelectorAll('a')]
    expect(links.map((a) => a.getAttribute('aria-current'))).toEqual([null, 'location'])
  })

  it('links each item to its anchor', () => {
    mockActive.mockReturnValue('one')
    render(<DocsToc items={ITEMS} />)
    const aside = screen.getByRole('complementary', { name: 'On this page' })
    expect([...aside.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '#one',
      '#two',
    ])
  })

  it('shows the heading of the current section in the narrow bar', () => {
    mockActive.mockReturnValue('two')
    render(<DocsToc items={ITEMS} />)
    expect(screen.getByRole('button', { name: 'On this page' })).toBeInTheDocument()
    expect(screen.getAllByText('Two').length).toBeGreaterThan(0)
  })
})
