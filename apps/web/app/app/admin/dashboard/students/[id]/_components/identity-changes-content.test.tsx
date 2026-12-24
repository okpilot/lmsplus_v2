import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IdentityChange } from '../../../types'

const { mockGetChanges, mockPush } = vi.hoisted(() => ({
  mockGetChanges: vi.fn(),
  mockPush: vi.fn(),
}))

vi.mock('../identity-changes', () => ({ getIdentityChanges: mockGetChanges }))
vi.mock('next/navigation', async () => ({
  ...(await vi.importActual<typeof import('next/navigation')>('next/navigation')),
  useRouter: () => ({ push: mockPush, replace: mockPush, refresh: vi.fn() }),
  usePathname: () => '/app/admin/dashboard/students/stu-1',
  useSearchParams: () => new URLSearchParams(),
}))

import { IdentityChangesContent } from './identity-changes-content'

const change = (over: Partial<IdentityChange>): IdentityChange => ({
  id: 'c1',
  changedAt: '2026-12-23T09:05:00Z',
  field: 'date_of_birth',
  oldValue: '1990-05-04',
  newValue: '1991-06-07',
  changedBy: 'Ada Student',
  ...over,
})

async function renderContent() {
  render(await IdentityChangesContent({ studentId: 'stu-1', page: 1 }))
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('IdentityChangesContent', () => {
  it('shows time, field, old value, new value and person in the given order', async () => {
    mockGetChanges.mockResolvedValue({
      changes: [
        change({}),
        change({ id: 'c2', field: 'full_name', oldValue: null, newValue: 'Ada', changedBy: 'Ann' }),
      ],
      totalCount: 2,
      page: 1,
    })
    await renderContent()

    const rows = screen.getAllByRole('row').slice(1)
    const texts = rows.map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    )
    expect(texts[0]?.[0]).toMatch(/23 Dec 2026.*09:05/)
    expect(texts.map((cells) => cells.slice(1))).toEqual([
      ['Date of birth', '04 May 1990', '07 Jun 1991', 'Ada Student'],
      ['Full name', '—', 'Ada', 'Ann'],
    ])
    expect(screen.getByRole('columnheader', { name: 'Time (UTC)' })).toBeInTheDocument()
  })

  it('asks for the next page of changes without using the page of the sessions', async () => {
    mockGetChanges.mockResolvedValue({ changes: [change({})], totalCount: 45, page: 1 })
    await renderContent()

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))

    expect(mockPush).toHaveBeenCalledTimes(1)
    expect(String(mockPush.mock.calls[0]?.[0])).toMatch(/\?changes=2$/)
  })

  it('says that there are no changes', async () => {
    mockGetChanges.mockResolvedValue({ changes: [], totalCount: 0, page: 1 })
    await renderContent()
    expect(screen.getByText('No changes of name or date of birth.')).toBeInTheDocument()
  })

  it('says that the list could not be loaded', async () => {
    mockGetChanges.mockRejectedValue(new Error('boom'))
    await renderContent()
    expect(
      screen.getByText('The changes could not be loaded. Reload the page to try again.'),
    ).toBeInTheDocument()
  })
})
