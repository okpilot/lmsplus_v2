import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SittingsList } from './sittings-list'

const row = (over: Record<string, unknown> = {}) => ({
  id: 'sit-1',
  scheduledAt: '2026-11-20T09:30:00Z',
  status: 'open',
  mode: 'in_person',
  invigilatorName: 'Ann Instructor',
  candidates: 5,
  unstartedCodes: 2,
  running: 3,
  finished: 1,
  ...over,
})

type Role = 'admin' | 'instructor'
const view = (rows: ReturnType<typeof row>[], scope = 'today', role: Role = 'admin', page = 1) =>
  render(<SittingsList rows={rows as never} scope={scope as never} page={page} role={role} />)

describe('SittingsList', () => {
  it('links each row date to the sitting shell', () => {
    view([row(), row({ id: 'sit-2', scheduledAt: '2026-11-21T10:00:00Z' })])
    expect(screen.getByRole('link', { name: '20 Nov 2026, 09:30' })).toHaveAttribute(
      'href',
      '/app/invigilation/sit-1',
    )
    expect(screen.getByRole('link', { name: '21 Nov 2026, 10:00' })).toHaveAttribute(
      'href',
      '/app/invigilation/sit-2',
    )
  })

  it('shows the Invigilator column for an admin', () => {
    view([row()], 'today', 'admin')
    expect(screen.getByRole('columnheader', { name: 'Invigilator' })).toBeInTheDocument()
    expect(screen.getByText('Ann Instructor')).toBeInTheDocument()
  })

  it('hides the Invigilator column for an instructor', () => {
    view([row()], 'today', 'instructor')
    expect(screen.queryByRole('columnheader', { name: 'Invigilator' })).not.toBeInTheDocument()
    expect(screen.queryByText('Ann Instructor')).not.toBeInTheDocument()
  })

  it('shows the counts columns and no Admitted column', () => {
    view([row({ candidates: 15, unstartedCodes: 12, running: 13, finished: 14 })])
    for (const name of ['Candidates', 'Not started', 'Running', 'Finished']) {
      expect(screen.getByRole('columnheader', { name })).toBeInTheDocument()
    }
    expect(screen.queryByRole('columnheader', { name: /admitted/i })).not.toBeInTheDocument()
    const dataRow = screen.getAllByRole('row')[1] as HTMLElement
    for (const n of ['15', '12', '13', '14']) {
      expect(within(dataRow).getByText(n)).toBeInTheDocument()
    }
  })

  it.each([
    ['scheduled', 'Scheduled'],
    ['open', 'Open'],
    ['closed', 'Closed'],
  ])('labels status %s as %s', (status, label) => {
    view([row({ status })])
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('labels the mode for an instructor', () => {
    view([row({ mode: 'remote' })], 'today', 'instructor')
    expect(screen.getByText('Remote')).toBeInTheDocument()
  })

  it('admin renders no Mode header', () => {
    view([row({ mode: 'remote' })], 'today', 'admin')
    expect(screen.queryByRole('columnheader', { name: 'Mode' })).not.toBeInTheDocument()
    expect(screen.queryByText('Remote')).not.toBeInTheDocument()
  })

  it('instructor renders Mode with hidden lg:table-cell', () => {
    view([row()], 'today', 'instructor')
    const head = screen.getByRole('columnheader', { name: 'Mode' })
    expect(head).toHaveClass('hidden', 'lg:table-cell')
  })

  it.each(['Candidates', 'Invigilator'])('%s header is hidden below lg', (name) => {
    view([row()], 'today', 'admin')
    expect(screen.getByRole('columnheader', { name })).toHaveClass('hidden', 'lg:table-cell')
  })

  it.each(['Date (UTC)', 'Status', 'Not started', 'Running', 'Finished'])(
    '%s header is always visible',
    (name) => {
      view([row()], 'today', 'admin')
      expect(screen.getByRole('columnheader', { name })).not.toHaveClass('hidden')
    },
  )

  it('keeps tab and page in the row link', () => {
    view([row()], 'past', 'admin', 2)
    expect(screen.getByRole('link', { name: '20 Nov 2026, 09:30' })).toHaveAttribute(
      'href',
      '/app/invigilation/sit-1?tab=past&page=2',
    )
  })

  it.each([
    ['today', 'No sittings today.'],
    ['upcoming', 'No upcoming sittings.'],
    ['past', 'No past sittings.'],
  ])('shows %s empty copy', (scope, copy) => {
    view([], scope)
    expect(screen.getByText(copy)).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})
