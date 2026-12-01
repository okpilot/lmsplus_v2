import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockListMySittings = vi.hoisted(() => vi.fn())
const mockTabs = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))
vi.mock('./queries', () => ({ listMySittings: mockListMySittings }))
vi.mock('./_components/sittings-tabs', () => ({
  SittingsTabs: (p: unknown) => {
    mockTabs(p)
    return <div data-testid="tabs" />
  },
}))

import InvigilationPage from './page'

async function renderPage(sp: Record<string, string | string[] | undefined> = {}) {
  render(await InvigilationPage({ searchParams: Promise.resolve(sp) }))
}

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireStaff.mockResolvedValue({ role: 'instructor' })
  mockListMySittings.mockResolvedValue({ rows: [], totalCount: 0, page: 1 })
})

describe('InvigilationPage', () => {
  it('defaults to the today scope and page 1', async () => {
    await renderPage()
    expect(mockListMySittings).toHaveBeenCalledWith('today', 1)
    expect(mockTabs).toHaveBeenCalledWith(expect.objectContaining({ scope: 'today' }))
  })

  it('passes the tab and page params through', async () => {
    mockListMySittings.mockResolvedValue({ rows: [], totalCount: 40, page: 2 })
    await renderPage({ tab: 'past', page: '2' })
    expect(mockListMySittings).toHaveBeenCalledWith('past', 2)
    expect(mockTabs).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'past', page: 2, totalCount: 40, role: 'instructor' }),
    )
  })

  it('falls back to today for an unknown tab', async () => {
    await renderPage({ tab: 'bogus' })
    expect(mockListMySittings).toHaveBeenCalledWith('today', 1)
  })

  it('shows the admin description for admins', async () => {
    mockRequireStaff.mockResolvedValue({ role: 'admin' })
    await renderPage()
    expect(screen.getByText('All sittings in your organization.')).toBeTruthy()
  })

  it('shows the instructor description for instructors', async () => {
    await renderPage()
    expect(screen.getByText('Sittings assigned to you.')).toBeTruthy()
  })

  it('does not query when requireStaff rejects', async () => {
    mockRequireStaff.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT')
    expect(mockListMySittings).not.toHaveBeenCalled()
  })
})
