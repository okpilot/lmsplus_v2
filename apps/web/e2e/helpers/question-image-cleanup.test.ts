import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetAdminClient, mockFrom, mockRemove } = vi.hoisted(() => ({
  mockGetAdminClient: vi.fn(),
  mockFrom: vi.fn(),
  mockRemove: vi.fn(),
}))

vi.mock('./supabase', () => ({ getAdminClient: mockGetAdminClient }))

import { removeQuestionImages } from './question-image-cleanup'

beforeEach(() => {
  vi.resetAllMocks()
  mockGetAdminClient.mockReturnValue({ storage: { from: mockFrom } })
  mockFrom.mockReturnValue({ remove: mockRemove })
  mockRemove.mockResolvedValue({ data: [], error: null })
})

describe('removeQuestionImages', () => {
  it('sends no request without paths', async () => {
    await removeQuestionImages([])
    expect(mockGetAdminClient).not.toHaveBeenCalled()
  })

  it('removes only the given files from the store of the question images', async () => {
    await removeQuestionImages(['org/a.png', 'org/b.png'])
    expect(mockFrom.mock.calls).toEqual([['question-images']])
    expect(mockRemove.mock.calls).toEqual([[['org/a.png', 'org/b.png']]])
  })

  it('accepts that a file is gone', async () => {
    await expect(removeQuestionImages(['org/a.png'])).resolves.toBeUndefined()
  })

  it('throws with the name of the store when the request fails', async () => {
    mockRemove.mockResolvedValue({ data: null, error: { message: 'boom' } })
    await expect(removeQuestionImages(['org/a.png'])).rejects.toThrow('question-images: boom')
  })
})
