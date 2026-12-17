import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetComments } = vi.hoisted(() => ({ mockGetComments: vi.fn() }))
vi.mock('../../actions/comments', () => ({
  getComments: (...a: unknown[]) => mockGetComments(...a),
  createComment: vi.fn(),
  deleteComment: vi.fn(),
}))

import { useComments } from './use-comments'

const QUESTION_ID = '00000000-0000-4000-8000-000000000001'
const QUESTION_ID_2 = '00000000-0000-4000-8000-000000000002'

describe('useComments', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal('fetch', fetchMock)
  })

  it('starts with an empty list and reads nothing when it mounts', () => {
    const { result } = renderHook(() => useComments(QUESTION_ID))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mockGetComments).not.toHaveBeenCalled()
    expect(result.current.comments).toEqual([])
    expect(result.current.isLoading).toBe(false)
  })

  it('reads nothing when the question changes', () => {
    const { rerender } = renderHook(({ q }) => useComments(q), {
      initialProps: { q: QUESTION_ID },
    })
    rerender({ q: QUESTION_ID_2 })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mockGetComments).not.toHaveBeenCalled()
  })
})
