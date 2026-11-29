import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetSitting = vi.hoisted(() => vi.fn())
const mockGetRoster = vi.hoisted(() => vi.fn())
vi.mock('../queries', () => ({ getSitting: mockGetSitting, getRoster: mockGetRoster }))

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
const fail = () => new LoadFailure('Failed to load roster')

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  mockGetSitting.mockResolvedValue(SITTING)
  mockGetRoster.mockResolvedValue(ROSTER)
})

describe('loadSittingView', () => {
  it('returns a healthy view with poll from shouldPoll', async () => {
    expect(await loadSittingView(SID)).toEqual({
      degraded: false,
      sitting: SITTING,
      roster: ROSTER,
      poll: true,
    })
    mockGetSitting.mockResolvedValue(CLOSED)
    expect(await loadSittingView(SID)).toMatchObject({ degraded: false, poll: false })
  })

  it('degrades with poll from shouldPoll when only the roster fails', async () => {
    mockGetRoster.mockRejectedValue(fail())
    mockGetSitting.mockResolvedValue(CLOSED)
    expect(await loadSittingView(SID)).toEqual({
      degraded: true,
      sitting: CLOSED,
      roster: null,
      poll: false,
    })
    mockGetSitting.mockResolvedValue(SITTING)
    expect(await loadSittingView(SID)).toMatchObject({ degraded: true, poll: true })
  })

  it('degrades when the sitting fails', async () => {
    mockGetSitting.mockRejectedValue(new LoadFailure('Failed to load sitting'))
    expect(await loadSittingView(SID)).toEqual({
      degraded: true,
      sitting: null,
      roster: ROSTER,
      poll: true,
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
})
