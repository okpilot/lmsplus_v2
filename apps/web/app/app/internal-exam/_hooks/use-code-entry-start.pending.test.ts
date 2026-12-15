import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPush, mockStartInternalExam, mockGetActivePracticeSession, mockSaveBlocking } =
  vi.hoisted(() => ({
    mockPush: vi.fn(),
    mockStartInternalExam: vi.fn(),
    mockGetActivePracticeSession: vi.fn(),
    mockSaveBlocking: vi.fn(),
  }))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }))
vi.mock('../actions/start-internal-exam', () => ({
  startInternalExam: (...args: unknown[]) => mockStartInternalExam(...args),
}))
vi.mock('@/app/app/quiz/actions/get-active-practice-session', () => ({
  getActivePracticeSession: (...args: unknown[]) => mockGetActivePracticeSession(...args),
}))
vi.mock('@/app/app/quiz/actions/save-blocking-quiz', () => ({
  saveBlockingQuizForLater: (...args: unknown[]) => mockSaveBlocking(...args),
}))

import { useCodeEntryStart } from './use-code-entry-start'

// Own file: a never-settling start in another case keeps every later transition in this worker pending (React batches async transitions globally).
beforeEach(() => {
  vi.resetAllMocks()
})

describe('useCodeEntryStart while the start is pending', () => {
  function blockedFixtures() {
    mockStartInternalExam.mockResolvedValue({
      success: false,
      error: 'Another session is active',
      blocked: true,
    })
    mockGetActivePracticeSession.mockResolvedValue({
      success: true,
      session: { sessionId: 'blocker-1', subjectName: 'Air Law' },
    })
  }

  function recordViolations() {
    const violations: string[] = []
    const hook = renderHook(() => {
      const value = useCodeEntryStart('ABCD2345')
      const { error, isPending, blocked } = value
      if (isPending && !blocked.saving) {
        if (blocked.offer !== null) violations.push('offer while pending')
        if (error !== null) violations.push('error while pending')
      }
      return value
    })
    return { result: hook.result, violations }
  }

  it('never exposes the offer or the message while the start transition is pending', async () => {
    blockedFixtures()
    const { result, violations } = recordViolations()

    act(() => result.current.start())
    await waitFor(() => expect(result.current.blocked.offer).not.toBeNull())
    await new Promise((r) => setTimeout(r, 500))
    expect(result.current.isPending).toBe(false)

    expect(violations).toEqual([])
  })

  it('shows the offer and the message together once the start is no longer pending', async () => {
    blockedFixtures()
    const { result } = recordViolations()

    act(() => result.current.start())
    await new Promise((r) => setTimeout(r, 500))
    expect(result.current.isPending).toBe(false)

    expect(result.current.error).toBe('Another session is active')
    expect(result.current.blocked.offer).toEqual({
      sessionId: 'blocker-1',
      subjectName: 'Air Law',
    })
  })

  it('hides the message and the offer while the blocker lookup is still running', async () => {
    mockStartInternalExam.mockResolvedValue({
      success: false,
      error: 'Another session is active',
      blocked: true,
    })
    let release: (v: unknown) => void = () => {}
    mockGetActivePracticeSession.mockReturnValue(new Promise((r) => (release = r)))
    const { result, violations } = recordViolations()

    act(() => result.current.start())
    await waitFor(() => expect(mockGetActivePracticeSession).toHaveBeenCalledTimes(1))
    expect(result.current.isPending).toBe(true)
    expect(result.current.error).toBeNull()
    expect(result.current.blocked.offer).toBeNull()

    await act(async () =>
      release({ success: true, session: { sessionId: 'blocker-1', subjectName: 'Air Law' } }),
    )
    await waitFor(() => expect(result.current.blocked.offer).not.toBeNull())
    expect(violations).toEqual([])
  })
})
