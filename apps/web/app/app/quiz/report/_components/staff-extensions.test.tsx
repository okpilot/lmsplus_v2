import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { StaffExtensions } from './staff-extensions'

const EXTENSIONS = [
  {
    id: 'e1',
    addedMinutes: 5,
    grantedByName: 'Ivy Invigilator',
    grantedAt: '2026-12-03T09:05:00Z',
    reason: 'Fire alarm',
  },
  {
    id: 'e2',
    addedMinutes: 10,
    grantedByName: 'Ada Admin',
    grantedAt: '2026-12-03T09:20:00Z',
    reason: 'Desk fault',
  },
]

describe('StaffExtensions', () => {
  it('shows the heading and a failure alert when the read failed', () => {
    render(<StaffExtensions extensions={{ status: 'failed' }} />)
    expect(screen.getByRole('heading', { name: 'Time extensions' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Time extensions could not be loaded.')
  })

  it('renders nothing when there are no extensions', () => {
    const { container } = render(<StaffExtensions extensions={{ status: 'ok', extensions: [] }} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the heading and each grant with minutes, granter, UTC time and reason', () => {
    render(<StaffExtensions extensions={{ status: 'ok', extensions: EXTENSIONS }} />)
    expect(screen.getByRole('heading', { name: 'Time extensions' })).toBeInTheDocument()
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('+5 min')
    expect(items[0]).toHaveTextContent('Ivy Invigilator')
    expect(items[0]).toHaveTextContent('09:05 UTC')
    expect(items[0]).toHaveTextContent('Fire alarm')
    expect(items[1]).toHaveTextContent('+10 min')
    expect(items[1]).toHaveTextContent('Ada Admin')
    expect(items[1]).toHaveTextContent('09:20 UTC')
    expect(items[1]).toHaveTextContent('Desk fault')
  })

  it('shows the grant day and month with the UTC time', () => {
    render(
      <StaffExtensions
        extensions={{
          status: 'ok',
          extensions: [
            {
              id: 'e4',
              addedMinutes: 5,
              grantedByName: 'Ivy Invigilator',
              grantedAt: '2026-12-05T00:05:00Z',
              reason: 'Late start',
            },
          ],
        }}
      />,
    )
    const item = screen.getByRole('listitem')
    expect(item).toHaveTextContent('5 Dec 2026')
    expect(item).toHaveTextContent('00:05 UTC')
  })

  it('renders a reason containing markup as plain text', () => {
    render(
      <StaffExtensions
        extensions={{
          status: 'ok',
          extensions: [
            {
              id: 'e3',
              addedMinutes: 5,
              grantedByName: 'Ivy Invigilator',
              grantedAt: '2026-12-03T09:05:00Z',
              reason: '<b>bold</b>',
            },
          ],
        }}
      />,
    )
    expect(screen.getByText('<b>bold</b>')).toBeInTheDocument()
  })
})
