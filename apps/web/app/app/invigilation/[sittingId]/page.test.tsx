import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockGetSitting = vi.hoisted(() => vi.fn())
const mockGetRoster = vi.hoisted(() => vi.fn())
const mockNotFound = vi.hoisted(() => vi.fn())
const mockLiveRefresh = vi.hoisted(() => vi.fn())
const mockRosterTable = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))
vi.mock('next/navigation', () => ({ notFound: mockNotFound }))
vi.mock('../queries', () => ({ getSitting: mockGetSitting, getRoster: mockGetRoster }))
vi.mock('../_components/live-refresh', () => ({
  LiveRefresh: (p: unknown) => {
    mockLiveRefresh(p)
    return null
  },
}))
vi.mock('../_components/roster-table', () => ({
  RosterTable: (p: unknown) => {
    mockRosterTable(p)
    return <div data-testid="roster-table" />
  },
}))

import SittingPage from './page'

const SID = '00000000-0000-4000-a000-0000000000a1'

const SITTING = {
  id: SID,
  scheduledAt: '2026-11-20T09:30:00Z',
  status: 'open',
  mode: 'in_person',
  invigilatorName: 'Ann Instructor',
  permittedMaterials: 'Plotter and E6B only',
  candidates: 11,
  unstartedCodes: 4,
  running: 3,
  finished: 2,
}

const ROSTER = { rows: [{ entryId: 'e-1' }], totalCount: 7 }

async function renderPage(sittingId: string, sp: Record<string, string> = {}) {
  render(
    await SittingPage({
      params: Promise.resolve({ sittingId }),
      searchParams: Promise.resolve(sp),
    }),
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireStaff.mockResolvedValue({ role: 'instructor', userId: 'u1', organizationId: 'o' })
  mockNotFound.mockImplementation(() => {
    throw new Error('NEXT_NOT_FOUND')
  })
  mockGetSitting.mockResolvedValue(SITTING)
  mockGetRoster.mockResolvedValue(ROSTER)
})

describe('sitting shell page', () => {
  it('calls notFound() for a non-uuid id without any query', async () => {
    await expect(renderPage('not-a-uuid')).rejects.toThrow('NEXT_NOT_FOUND')
    expect(mockGetSitting).not.toHaveBeenCalled()
  })

  it('requires staff and loads the sitting by id', async () => {
    await renderPage(SID)
    expect(mockRequireStaff).toHaveBeenCalled()
    expect(mockGetSitting).toHaveBeenCalledWith(SID)
  })

  it('renders the title date, status, mode and invigilator', async () => {
    await renderPage(SID)
    expect(screen.getByText('20 Nov 2026, 09:30 UTC')).toBeInTheDocument()
    expect(screen.getByText('Open · In person · Invigilator Ann Instructor')).toBeInTheDocument()
  })

  it('links the breadcrumb back to the sittings list', async () => {
    await renderPage(SID)
    const back = screen
      .getAllByRole('link')
      .find((a) => a.getAttribute('href') === '/app/invigilation')
    expect(back).toBeDefined()
  })

  it.each([
    [{ tab: 'past', page: '2' }, '/app/invigilation?tab=past&page=2'],
    [{ tab: 'evil', page: '-1' }, '/app/invigilation'],
  ])('breadcrumb for %j goes to %s', async (sp, href) => {
    await renderPage(SID, sp)
    expect(screen.getByRole('link', { name: 'Exam invigilation' })).toHaveAttribute('href', href)
  })

  it('renders the permitted materials when present', async () => {
    await renderPage(SID)
    expect(screen.getByText(/Plotter and E6B only/)).toBeInTheDocument()
  })

  it.each([null, ''])('omits the permitted materials line when it is %j', async (value) => {
    mockGetSitting.mockResolvedValue({ ...SITTING, permittedMaterials: value })
    await renderPage(SID)
    expect(screen.queryByText(/permitted materials/i)).not.toBeInTheDocument()
  })

  it('renders the four counts', async () => {
    await renderPage(SID)
    for (const [label, value] of [
      ['Candidates', '11'],
      ['Not started', '4'],
      ['Running', '3'],
      ['Finished', '2'],
    ] as const) {
      expect(screen.getByText(label).parentElement?.textContent).toContain(value)
    }
  })

  it('passes the roster rows and total to RosterTable', async () => {
    await renderPage(SID)
    expect(mockGetRoster).toHaveBeenCalledWith(SID)
    expect(screen.getByTestId('roster-table')).toBeInTheDocument()
    expect(mockRosterTable).toHaveBeenCalledWith(ROSTER)
  })

  it.each([
    ['open', 3, '2026-11-20T09:30:00Z', true],
    ['closed', 2, '2026-11-20T09:30:00Z', true],
    ['closed', 0, '2026-11-20T09:30:00Z', false],
    ['scheduled', 0, '2026-11-20T15:00:00Z', true],
    ['scheduled', 0, '2026-11-21T09:30:00Z', false],
  ])(
    'LiveRefresh for %s with %i running at %s has enabled=%s',
    async (status, running, scheduledAt, enabled) => {
      vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-20T12:00:00Z'))
      mockGetSitting.mockResolvedValue({ ...SITTING, status, running, scheduledAt })
      await renderPage(SID)
      expect(mockLiveRefresh).toHaveBeenCalledWith({ enabled })
    },
  )

  it('loads no roster for a non-uuid id', async () => {
    await expect(renderPage('not-a-uuid')).rejects.toThrow('NEXT_NOT_FOUND')
    expect(mockGetRoster).not.toHaveBeenCalled()
  })
})
