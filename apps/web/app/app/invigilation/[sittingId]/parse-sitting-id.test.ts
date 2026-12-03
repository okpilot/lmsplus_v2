import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockNotFound = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ notFound: mockNotFound }))

import { parseSittingId } from './parse-sitting-id'

const SID = '00000000-0000-4000-a000-0000000000a1'

beforeEach(() => {
  vi.resetAllMocks()
  mockNotFound.mockImplementation(() => {
    throw new Error('NEXT_NOT_FOUND')
  })
})

describe('parseSittingId', () => {
  it('returns a valid uuid', () => {
    expect(parseSittingId(SID)).toBe(SID)
    expect(mockNotFound).not.toHaveBeenCalled()
  })

  it('returns the lowercase value for an uppercase uuid', () => {
    expect(parseSittingId(SID.toUpperCase())).toBe(SID)
  })

  it.each(['not-a-uuid', ''])('calls notFound() for %j', (raw) => {
    expect(() => parseSittingId(raw)).toThrow('NEXT_NOT_FOUND')
  })
})
