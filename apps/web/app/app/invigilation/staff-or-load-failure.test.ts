import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockRethrow = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))
vi.mock('next/navigation', () => ({ unstable_rethrow: mockRethrow }))

import { LoadFailure } from './load-failure'
import { gateStaff, staffOrLoadFailure } from './staff-or-load-failure'

const SERVICE = new Error('Service error: could not verify staff role')
const REDIRECT = new Error('NEXT_REDIRECT:/')

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mockRethrow.mockImplementation((e: unknown) => {
    if (e === REDIRECT) throw e
  })
})

describe('staffOrLoadFailure', () => {
  it('returns the staff context', async () => {
    mockRequireStaff.mockResolvedValue({ role: 'instructor' })
    await expect(staffOrLoadFailure()).resolves.toEqual({ role: 'instructor' })
  })

  it('turns a service failure into LoadFailure', async () => {
    mockRequireStaff.mockRejectedValue(SERVICE)
    await expect(staffOrLoadFailure()).rejects.toBeInstanceOf(LoadFailure)
  })

  it('propagates a redirect', async () => {
    mockRequireStaff.mockRejectedValue(REDIRECT)
    await expect(staffOrLoadFailure()).rejects.toBe(REDIRECT)
  })
})

describe('gateStaff', () => {
  it('swallows a service failure', async () => {
    mockRequireStaff.mockRejectedValue(SERVICE)
    await expect(gateStaff()).resolves.toBeUndefined()
  })

  it('propagates a redirect', async () => {
    mockRequireStaff.mockRejectedValue(REDIRECT)
    await expect(gateStaff()).rejects.toBe(REDIRECT)
  })
})
