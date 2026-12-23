import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../quiz/_components/exam-countdown-timer', () => ({
  ExamCountdownTimer: () => <span data-testid="timer" />,
}))
vi.mock('../actions/admit-entry', () => ({ admitEntry: vi.fn() }))

import { rosterRow } from '../_test/roster-row-fixture'
import { RosterTable } from './roster-table'

const DATE_LINE = 'Date of birth: 04 May 1990'
const OPEN_LINE = 'Date of birth: 31 Dec 1985 · Not confirmed'
const ROWS = [
  rosterRow({ entryId: 'e-1', userId: 'u-1', name: 'Bea Candidate' }),
  rosterRow({ entryId: 'e-2', userId: 'u-2', name: 'Cal Candidate' }),
]

function table(birthDates: Map<string, string | null> | null) {
  return <RosterTable rows={ROWS} totalCount={2} admit={null} birthDates={birthDates} />
}

// closest and querySelectorAll: a table cell has no name of its own, and an empty element has no role or text.
function candidateCell(name: string): HTMLTableCellElement {
  const cell = screen.getByText(name).closest('td')
  if (!cell) throw new Error(`no cell for ${name}`)
  return cell
}

const emptyElements = (name: string) =>
  [...candidateCell(name).querySelectorAll('*')].filter((el) => el.textContent === '')

describe('date of birth in the list of candidates', () => {
  it('stands under the name while the row is closed', () => {
    render(
      table(
        new Map([
          ['u-1', DATE_LINE],
          ['u-2', OPEN_LINE],
        ]),
      ),
    )

    expect(screen.getByRole('button', { name: 'Show details for Bea Candidate' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(within(candidateCell('Bea Candidate')).getByText(DATE_LINE)).toBeInTheDocument()
    expect(within(candidateCell('Cal Candidate')).getByText(OPEN_LINE)).toBeInTheDocument()
  })

  it('has no element to edit it', () => {
    render(table(new Map([['u-1', DATE_LINE]])))

    const cell = candidateCell('Bea Candidate')
    expect(within(cell).getByText(DATE_LINE)).toBeInTheDocument()
    expect(
      cell.querySelectorAll('input, select, textarea, button, a, [contenteditable]'),
    ).toHaveLength(0)
  })

  it('gives a person without a text no line and no empty line', () => {
    render(
      table(
        new Map([
          ['u-1', DATE_LINE],
          ['u-2', null],
        ]),
      ),
    )

    expect(within(candidateCell('Bea Candidate')).getByText(DATE_LINE)).toBeInTheDocument()
    expect(candidateCell('Cal Candidate')).not.toHaveTextContent(/date of birth/i)
    expect(emptyElements('Cal Candidate')).toHaveLength(0)
  })

  it('says that the date is not available for a listed person who is missing', () => {
    render(table(new Map([['u-1', DATE_LINE]])))

    expect(
      within(candidateCell('Cal Candidate')).getByText('Date of birth not available'),
    ).toBeInTheDocument()
  })

  it('shows no date line when the dates did not load, and keeps the rows', () => {
    const { rerender } = render(table(new Map([['u-1', DATE_LINE]])))
    expect(screen.getByText(DATE_LINE)).toBeInTheDocument()

    rerender(table(null))

    expect(screen.queryByText(/date of birth/i)).not.toBeInTheDocument()
    expect(screen.getByText('Bea Candidate')).toBeInTheDocument()
    expect(screen.getByText('Cal Candidate')).toBeInTheDocument()
    expect(emptyElements('Bea Candidate')).toHaveLength(0)
  })
})
