import { redirect } from 'next/navigation'
import { describe, expect, it, vi } from 'vitest'

const mockRequireStaff = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))

import { staffOrLoadFailure } from './staff-or-load-failure'

function captureRedirect(): unknown {
  try {
    redirect('/x')
  } catch (e) {
    return e
  }
  throw new Error('redirect did not throw')
}

describe('staffOrLoadFailure with the real unstable_rethrow', () => {
  it('rethrows a real redirect error', async () => {
    const err = captureRedirect()
    mockRequireStaff.mockRejectedValue(err)
    await expect(staffOrLoadFailure()).rejects.toBe(err)
  })
})
