import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DocSearchEntry } from '@/lib/docs/pages'
import { DocsSearchPanel } from './docs-search-panel'

const mockPush = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }))

const ENTRIES: DocSearchEntry[] = [
  {
    slug: 'quiz',
    title: 'Quiz',
    summary: 'Practise questions',
    sections: [{ id: 'start-a-quiz', heading: 'Start a quiz', text: 'Pick a subject' }],
  },
  { slug: 'exam', title: 'Quiz exam', summary: '', sections: [] },
]

function setup(onClose = vi.fn()) {
  const user = userEvent.setup()
  render(
    <DocsSearchPanel
      entries={ENTRIES}
      inputRef={createRef<HTMLInputElement>()}
      onClose={onClose}
    />,
  )
  return { user, onClose, input: screen.getByRole('combobox', { name: 'Search docs' }) }
}

beforeEach(() => {
  mockPush.mockClear()
  Element.prototype.scrollIntoView = vi.fn()
})

describe('DocsSearchPanel', () => {
  it('asks for a word before any query', () => {
    setup()
    expect(screen.getByText('Type a word to search the docs.')).toBeInTheDocument()
  })

  it('says that no page matches', async () => {
    const { user, input } = setup()
    await user.type(input, 'zzz')
    expect(screen.getByText('No pages match "zzz"')).toBeInTheDocument()
  })

  it('points the combobox at the first row after a query', async () => {
    const { user, input } = setup()
    await user.type(input, 'quiz')
    const options = screen.getAllByRole('option')
    expect(input).toHaveAttribute('aria-expanded', 'true')
    expect(input).toHaveAttribute('aria-activedescendant', options[0]?.id)
    expect(options[0]).toHaveAttribute('aria-selected', 'true')
  })

  it('moves the highlighted row with ArrowDown and ArrowUp', async () => {
    const { user, input } = setup()
    await user.type(input, 'quiz')
    const options = screen.getAllByRole('option')
    await user.keyboard('{ArrowDown}')
    expect(input).toHaveAttribute('aria-activedescendant', options[1]?.id)
    expect(options[1]).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowUp}')
    expect(input).toHaveAttribute('aria-activedescendant', options[0]?.id)
  })

  it('opens the highlighted section on Enter and closes the panel', async () => {
    const { user, input, onClose } = setup()
    await user.type(input, 'quiz')
    await user.keyboard('{ArrowDown}{Enter}')
    expect(mockPush).toHaveBeenCalledWith('/app/docs/quiz#start-a-quiz')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('opens the first page on Enter without arrow keys', async () => {
    const { user, input } = setup()
    await user.type(input, 'quiz')
    await user.keyboard('{Enter}')
    expect(mockPush).toHaveBeenCalledWith('/app/docs/quiz')
  })

  it('does nothing on Enter when no row exists', async () => {
    const { user, input, onClose } = setup()
    await user.type(input, 'zzz')
    await user.keyboard('{Enter}')
    expect(mockPush).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('resets the highlight to the first row when the query changes', async () => {
    const { user, input } = setup()
    await user.type(input, 'quiz')
    await user.keyboard('{ArrowDown}')
    await user.type(input, ' ')
    expect(input).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[0]?.id)
  })
})
