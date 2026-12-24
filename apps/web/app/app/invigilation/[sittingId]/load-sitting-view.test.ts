import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetSitting = vi.hoisted(() => vi.fn())
const mockGetRoster = vi.hoisted(() => vi.fn())
const mockStaff = vi.hoisted(() => vi.fn())
const mockGetIncidents = vi.hoisted(() => vi.fn())
const mockGetBirthDates = vi.hoisted(() => vi.fn())
vi.mock('../birth-dates-query', () => ({ getSittingBirthDates: mockGetBirthDates }))
vi.mock('../queries', () => ({ getSitting: mockGetSitting, getRoster: mockGetRoster }))
vi.mock('../incidents-query', () => ({ getIncidents: mockGetIncidents }))
vi.mock('../staff-or-load-failure', () => ({ staffOrLoadFailure: mockStaff }))

import { LoadFailure } from '../load-failure'
import { loadSittingView } from './load-sitting-view'

const SID = '00000000-0000-4000-a000-0000000000a1'
const NOW = Date.parse('2026-11-20T12:00:00Z')
const SITTING = {
  id: SID,
  scheduledAt: '2026-11-20T09:30:00Z',
  status: 'open',
  running: 1,
}
const CLOSED = { ...SITTING, status: 'closed', running: 0 }
const ROSTER = { rows: [], totalCount: 0 }
const INCIDENTS = { rows: [], totalCount: 0 }
const VIEWER = { userId: 'u-1', role: 'instructor' as const }
const DATES = new Map([['u-9', 'Date of birth: 04 May 1990']])
const fail = () => new LoadFailure('Failed to load roster')

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  mockGetSitting.mockResolvedValue(SITTING)
  mockGetRoster.mockResolvedValue(ROSTER)
  mockGetIncidents.mockResolvedValue(INCIDENTS)
  mockGetBirthDates.mockResolvedValue(DATES)
  mockStaff.mockResolvedValue({ ...VIEWER, supabase: {}, organizationId: 'o' })
})

describe('loadSittingView', () => {
  it('returns a healthy view with poll from shouldPoll', async () => {
    expect(await loadSittingView(SID)).toEqual({
      degraded: false,
      sitting: SITTING,
      roster: ROSTER,
      poll: true,
      viewer: VIEWER,
      incidents: INCIDENTS,
      birthDates: DATES,
    })
    mockGetSitting.mockResolvedValue(CLOSED)
    expect(await loadSittingView(SID)).toMatchObject({ degraded: false, poll: false })
  })

  it('degrades with poll true when the roster fails, even for a closed idle sitting', async () => {
    mockGetRoster.mockRejectedValue(fail())
    mockGetSitting.mockResolvedValue(CLOSED)
    expect(await loadSittingView(SID)).toEqual({
      degraded: true,
      sitting: CLOSED,
      roster: null,
      poll: true,
      viewer: VIEWER,
      incidents: INCIDENTS,
      birthDates: DATES,
    })
  })

  it('degrades when the sitting fails', async () => {
    mockGetSitting.mockRejectedValue(new LoadFailure('Failed to load sitting'))
    expect(await loadSittingView(SID)).toEqual({
      degraded: true,
      sitting: null,
      roster: ROSTER,
      poll: true,
      viewer: VIEWER,
      incidents: INCIDENTS,
      birthDates: DATES,
    })
  })

  it('degrades with both null when both fail', async () => {
    mockGetSitting.mockRejectedValue(new LoadFailure('Failed to load sitting'))
    mockGetRoster.mockRejectedValue(fail())
    expect(await loadSittingView(SID)).toEqual({
      degraded: true,
      sitting: null,
      roster: null,
      poll: true,
      viewer: VIEWER,
      incidents: INCIDENTS,
      birthDates: DATES,
    })
  })

  it.each([
    ['sitting', 'NEXT_NOT_FOUND'],
    ['roster', 'Unknown entry status: x'],
  ])('rethrows a non-LoadFailure from the %s read unchanged', async (which, msg) => {
    const err = new Error(msg)
    ;(which === 'sitting' ? mockGetSitting : mockGetRoster).mockRejectedValue(err)
    await expect(loadSittingView(SID)).rejects.toBe(err)
  })

  it('rethrows the non-LoadFailure even when the other read failed with LoadFailure', async () => {
    const err = new Error('NEXT_REDIRECT:/')
    mockGetSitting.mockRejectedValue(err)
    mockGetRoster.mockRejectedValue(fail())
    await expect(loadSittingView(SID)).rejects.toBe(err)
    mockGetSitting.mockRejectedValue(new LoadFailure('Failed to load sitting'))
    mockGetRoster.mockRejectedValue(err)
    await expect(loadSittingView(SID)).rejects.toBe(err)
  })

  it('awaits both reads even when one rejects', async () => {
    mockGetSitting.mockRejectedValue(new Error('x'))
    await loadSittingView(SID).catch(() => {})
    expect(mockGetRoster).toHaveBeenCalledWith(SID)
    expect(mockGetSitting).toHaveBeenCalledWith(SID)
  })

  it('reads the roster only after the sitting read has settled', async () => {
    let resolveSitting: (v: typeof SITTING) => void = () => {}
    mockGetSitting.mockReturnValue(new Promise((res) => (resolveSitting = res)))
    const pending = loadSittingView(SID)
    await Promise.resolve()
    expect(mockGetRoster).not.toHaveBeenCalled()
    resolveSitting(SITTING)
    await pending
    expect(mockGetRoster).toHaveBeenCalledWith(SID)
  })

  it('resolves viewer as { userId, role } only (A38)', async () => {
    const view = await loadSittingView(SID)
    expect(view.viewer).toEqual(VIEWER)
  })

  it('sets viewer null on a LoadFailure without degrading (A38)', async () => {
    mockStaff.mockRejectedValue(new LoadFailure('Failed to verify staff role'))
    const view = await loadSittingView(SID)
    expect(view.viewer).toBeNull()
    expect(view.degraded).toBe(false)
  })

  it('keeps degraded as the reads decide when viewer is null (A38)', async () => {
    mockStaff.mockRejectedValue(new LoadFailure('Failed to verify staff role'))
    mockGetRoster.mockRejectedValue(fail())
    const view = await loadSittingView(SID)
    expect(view).toMatchObject({ degraded: true, viewer: null })
  })

  it('rethrows a non-LoadFailure from the staff check (A38)', async () => {
    const err = new Error('NEXT_REDIRECT:/')
    mockStaff.mockRejectedValue(err)
    await expect(loadSittingView(SID)).rejects.toBe(err)
  })
})

describe('loadSittingView incidents (B7)', () => {
  it('reads incidents for the sitting id', async () => {
    await loadSittingView(SID)
    expect(mockGetIncidents).toHaveBeenCalledWith(SID)
  })

  it('sets incidents null on a LoadFailure without degrading; viewer unaffected', async () => {
    mockGetIncidents.mockRejectedValue(new LoadFailure('Failed to load incidents'))
    const view = await loadSittingView(SID)
    expect(view.incidents).toBeNull()
    expect(view.degraded).toBe(false)
    expect(view.viewer).toEqual(VIEWER)
    expect(view.roster).toEqual(ROSTER)
  })

  it('keeps incidents when the roster read degrades the view', async () => {
    mockGetRoster.mockRejectedValue(fail())
    const view = await loadSittingView(SID)
    expect(view).toMatchObject({ degraded: true, incidents: INCIDENTS })
  })

  it('rethrows a non-LoadFailure from the incidents read unchanged', async () => {
    const err = new Error('Unknown incident category: x')
    mockGetIncidents.mockRejectedValue(err)
    await expect(loadSittingView(SID)).rejects.toBe(err)
  })
})

describe('loadSittingView dates of birth', () => {
  it('reads the dates of birth of the sitting', async () => {
    const view = await loadSittingView(SID)
    expect(mockGetBirthDates).toHaveBeenCalledWith(SID)
    expect(view.birthDates).toEqual(DATES)
  })

  it('keeps the list and a healthy view when the dates of birth fail to load', async () => {
    mockGetBirthDates.mockRejectedValue(new LoadFailure('Failed to load dates of birth'))
    const view = await loadSittingView(SID)
    expect(view).toEqual({
      degraded: false,
      sitting: SITTING,
      roster: ROSTER,
      poll: true,
      viewer: VIEWER,
      incidents: INCIDENTS,
      birthDates: null,
    })
  })

  it('keeps the dates of birth when another read degrades the view', async () => {
    mockGetRoster.mockRejectedValue(fail())
    const view = await loadSittingView(SID)
    expect(view).toMatchObject({ degraded: true, birthDates: DATES })
  })

  it('passes on a not-found or a redirect from the read of the dates', async () => {
    const err = new Error('NEXT_NOT_FOUND')
    mockGetBirthDates.mockRejectedValue(err)
    await expect(loadSittingView(SID)).rejects.toBe(err)
  })
})
