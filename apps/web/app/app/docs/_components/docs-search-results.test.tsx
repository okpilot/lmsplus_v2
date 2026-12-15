import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { DocSearchHit } from '../_utils/search-docs'
import { DocsSearchResults, optionId } from './docs-search-results'

const HITS: DocSearchHit[] = [
  {
    slug: 'quiz',
    title: [
      { text: 'Qu', match: false },
      { text: 'iz', match: true },
    ],
    summary: null,
    sections: [
      {
        id: 'start',
        heading: [{ text: 'Start', match: false }],
        snippet: [
          { text: 'Pick ', match: false },
          { text: 'iz', match: true },
        ],
      },
    ],
  },
]

function setup(activeKey?: string, onSelect = vi.fn()) {
  render(<DocsSearchResults listId="l" hits={HITS} activeKey={activeKey} onSelect={onSelect} />)
  return { onSelect }
}

describe('DocsSearchResults', () => {
  it('renders a listbox with one option per page and section', () => {
    setup()
    expect(screen.getByRole('listbox', { name: 'Search results' })).toBeInTheDocument()
    expect(screen.getAllByRole('option')).toHaveLength(2)
  })

  it('marks each matching part with a mark element', () => {
    setup()
    const marks = document.querySelectorAll('mark')
    expect([...marks].map((mark) => mark.textContent)).toEqual(['iz', 'iz'])
  })

  it('links each option to its page or section', () => {
    setup()
    const [row, sectionRow] = screen.getAllByRole('option')
    expect(row).toHaveAttribute('href', '/app/docs/quiz')
    expect(sectionRow).toHaveAttribute('href', '/app/docs/quiz#start')
  })

  it('selects only the option of the active key', () => {
    setup('quiz--start')
    const [row, sectionRow] = screen.getAllByRole('option')
    expect(row).toHaveAttribute('aria-selected', 'false')
    expect(sectionRow).toHaveAttribute('aria-selected', 'true')
  })

  it('gives each option the id built from the list id and key', () => {
    setup()
    expect(screen.getAllByRole('option')[1]?.id).toBe(optionId('l', 'quiz--start'))
  })

  it('calls onSelect when an option is clicked', async () => {
    const { onSelect } = setup()
    await userEvent.click(screen.getAllByRole('option')[0] as HTMLElement)
    expect(onSelect).toHaveBeenCalledTimes(1)
  })
})
