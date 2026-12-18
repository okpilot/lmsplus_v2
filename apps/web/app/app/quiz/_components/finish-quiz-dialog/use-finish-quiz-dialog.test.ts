import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFinishQuizDialog } from './use-finish-quiz-dialog'

function baseOpts(overrides: Partial<Parameters<typeof useFinishQuizDialog>[0]> = {}) {
  return {
    open: true,
    answeredCount: 3,
    totalQuestions: 5,
    submitting: false,
    onSubmit: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  }
}

describe('useFinishQuizDialog', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('starts with both confirmation flags false', () => {
    const { result } = renderHook(() => useFinishQuizDialog(baseOpts()))
    expect(result.current.confirmingDiscard).toBe(false)
    expect(result.current.confirmingSubmit).toBe(false)
  })

  it('computes unanswered as the difference between total and answered', () => {
    const { result } = renderHook(() =>
      useFinishQuizDialog(baseOpts({ answeredCount: 2, totalQuestions: 5 })),
    )
    expect(result.current.unanswered).toBe(3)
  })

  // ---- handleSubmitClick two-phase confirm ---------------------------------

  it('enters submit-confirm state on first click when questions are unanswered', () => {
    const onSubmit = vi.fn()
    const { result } = renderHook(() =>
      useFinishQuizDialog(baseOpts({ answeredCount: 3, totalQuestions: 5, onSubmit })),
    )
    act(() => result.current.handleSubmitClick())
    expect(result.current.confirmingSubmit).toBe(true)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('calls onSubmit on the second click once submit-confirm is active', () => {
    const onSubmit = vi.fn()
    const { result } = renderHook(() =>
      useFinishQuizDialog(baseOpts({ answeredCount: 3, totalQuestions: 5, onSubmit })),
    )
    act(() => result.current.handleSubmitClick())
    act(() => result.current.handleSubmitClick())
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('calls onSubmit immediately when all questions are answered (no confirm phase)', () => {
    const onSubmit = vi.fn()
    const { result } = renderHook(() =>
      useFinishQuizDialog(baseOpts({ answeredCount: 5, totalQuestions: 5, onSubmit })),
    )
    act(() => result.current.handleSubmitClick())
    expect(onSubmit).toHaveBeenCalledOnce()
    expect(result.current.confirmingSubmit).toBe(false)
  })

  it('calls onSubmit immediately when timeExpired is true (skips confirm phase)', () => {
    const onSubmit = vi.fn()
    const { result } = renderHook(() =>
      useFinishQuizDialog(
        baseOpts({ answeredCount: 2, totalQuestions: 5, onSubmit, timeExpired: true }),
      ),
    )
    act(() => result.current.handleSubmitClick())
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('clears confirmingDiscard when handleSubmitClick is invoked', () => {
    const { result } = renderHook(() => useFinishQuizDialog(baseOpts()))
    act(() => result.current.openDiscardConfirm())
    expect(result.current.confirmingDiscard).toBe(true)
    act(() => result.current.handleSubmitClick())
    expect(result.current.confirmingDiscard).toBe(false)
  })

  // ---- discard confirm helpers ---------------------------------------------

  it('openDiscardConfirm sets confirmingDiscard true and clears confirmingSubmit', () => {
    const { result } = renderHook(() => useFinishQuizDialog(baseOpts()))
    act(() => result.current.handleSubmitClick())
    expect(result.current.confirmingSubmit).toBe(true)
    act(() => result.current.openDiscardConfirm())
    expect(result.current.confirmingDiscard).toBe(true)
    expect(result.current.confirmingSubmit).toBe(false)
  })

  // ---- reset-on-close / exam-expiry effect ---------------------------------

  it('resets both confirm flags when the dialog closes', () => {
    const { result, rerender } = renderHook((props) => useFinishQuizDialog(props), {
      initialProps: baseOpts(),
    })
    act(() => result.current.openDiscardConfirm())
    expect(result.current.confirmingDiscard).toBe(true)
    rerender(baseOpts({ open: false }))
    expect(result.current.confirmingDiscard).toBe(false)
    expect(result.current.confirmingSubmit).toBe(false)
  })

  it('resets both confirm flags when an exam runs out of time', () => {
    const { result, rerender } = renderHook((props) => useFinishQuizDialog(props), {
      initialProps: baseOpts({ isExam: true }),
    })
    act(() => result.current.openDiscardConfirm())
    expect(result.current.confirmingDiscard).toBe(true)
    rerender(baseOpts({ isExam: true, timeExpired: true }))
    expect(result.current.confirmingDiscard).toBe(false)
    expect(result.current.confirmingSubmit).toBe(false)
  })

  it('cancelDiscardConfirm resets confirmingDiscard to false', () => {
    const { result } = renderHook(() => useFinishQuizDialog(baseOpts()))
    act(() => result.current.openDiscardConfirm())
    expect(result.current.confirmingDiscard).toBe(true)
    act(() => result.current.cancelDiscardConfirm())
    expect(result.current.confirmingDiscard).toBe(false)
  })

  it('cancelSubmitConfirm resets confirmingSubmit to false', () => {
    const { result } = renderHook(() => useFinishQuizDialog(baseOpts()))
    act(() => result.current.handleSubmitClick())
    expect(result.current.confirmingSubmit).toBe(true)
    act(() => result.current.cancelSubmitConfirm())
    expect(result.current.confirmingSubmit).toBe(false)
  })

  // ---- handleClose guard ----------------------------------------------------

  it('handleClose calls onCancel and resets both confirm flags when dismiss is allowed', () => {
    const onCancel = vi.fn()
    const { result } = renderHook(() => useFinishQuizDialog(baseOpts({ onCancel })))
    act(() => result.current.openDiscardConfirm())
    act(() => result.current.handleClose())
    expect(onCancel).toHaveBeenCalledOnce()
    expect(result.current.confirmingDiscard).toBe(false)
  })

  it('handleClose does nothing when dismiss is blocked (exam mid-expiry)', () => {
    const onCancel = vi.fn()
    const { result } = renderHook(() =>
      useFinishQuizDialog(baseOpts({ onCancel, isExam: true, timeExpired: true })),
    )
    act(() => result.current.handleClose())
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('canDismiss is false and canDiscard is false when isExam and timeExpired', () => {
    const { result } = renderHook(() =>
      useFinishQuizDialog(baseOpts({ isExam: true, timeExpired: true })),
    )
    expect(result.current.canDismiss).toBe(false)
    expect(result.current.canDiscard).toBe(false)
  })

  it('canDiscard is false for internal_exam mode even when dismiss is allowed', () => {
    const { result } = renderHook(() =>
      useFinishQuizDialog(baseOpts({ isExam: true, examMode: 'internal_exam' })),
    )
    expect(result.current.canDismiss).toBe(true)
    expect(result.current.canDiscard).toBe(false)
  })

  it('derives the exam title from examMode', () => {
    const { result } = renderHook(() =>
      useFinishQuizDialog(baseOpts({ isExam: true, examMode: 'mock_exam' })),
    )
    expect(result.current.title).toMatch(/finish/i)
    expect(result.current.examLabel).not.toBeNull()
  })

  it('uses the plain quiz title when not an exam', () => {
    const { result } = renderHook(() => useFinishQuizDialog(baseOpts()))
    expect(result.current.title).toBe('Finish Quiz')
    expect(result.current.examLabel).toBeNull()
  })

  // ---- countdown gate: active = open && timeExpired && isExam ----------------

  describe('countdown gate', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('countdown stays at the initial value when isExam is false', () => {
      const onSubmit = vi.fn()
      const { result } = renderHook(() =>
        useFinishQuizDialog(baseOpts({ open: true, timeExpired: true, isExam: false, onSubmit })),
      )
      act(() => {
        vi.advanceTimersByTime(10000)
      })
      expect(result.current.countdown).toBe(10)
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('countdown stays at the initial value when the timer has not expired', () => {
      const onSubmit = vi.fn()
      const { result } = renderHook(() =>
        useFinishQuizDialog(baseOpts({ open: true, timeExpired: false, isExam: true, onSubmit })),
      )
      act(() => {
        vi.advanceTimersByTime(10000)
      })
      expect(result.current.countdown).toBe(10)
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('countdown stays at the initial value when the dialog is closed', () => {
      const onSubmit = vi.fn()
      const { result } = renderHook(() =>
        useFinishQuizDialog(baseOpts({ open: false, timeExpired: true, isExam: true, onSubmit })),
      )
      act(() => {
        vi.advanceTimersByTime(10000)
      })
      expect(result.current.countdown).toBe(10)
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('countdown decrements to zero and fires onSubmit when open, isExam, and timeExpired are all true', () => {
      const onSubmit = vi.fn()
      const { result } = renderHook(() =>
        useFinishQuizDialog(baseOpts({ open: true, isExam: true, timeExpired: true, onSubmit })),
      )
      act(() => {
        vi.advanceTimersByTime(10000)
      })
      expect(result.current.countdown).toBe(0)
      expect(onSubmit).toHaveBeenCalledOnce()
    })
  })
})

describe('useFinishQuizDialog — unconfirmed picks', () => {
  it('stops the submit for unconfirmed picks when every question is answered', () => {
    const onSubmit = vi.fn()
    const onUnconfirmedListed = vi.fn()
    const { result } = renderHook(() =>
      useFinishQuizDialog(
        baseOpts({
          answeredCount: 5,
          totalQuestions: 5,
          onSubmit,
          unconfirmed: [2],
          onUnconfirmedListed,
        }),
      ),
    )
    act(() => result.current.handleSubmitClick())
    expect(result.current.confirmingSubmit).toBe(true)
    expect(onUnconfirmedListed).toHaveBeenCalledOnce()
    expect(onSubmit).not.toHaveBeenCalled()
    act(() => result.current.handleSubmitClick())
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('submits at once after time expired even with unconfirmed picks', () => {
    const onSubmit = vi.fn()
    const onUnconfirmedListed = vi.fn()
    const { result } = renderHook(() =>
      useFinishQuizDialog(
        baseOpts({
          answeredCount: 5,
          totalQuestions: 5,
          onSubmit,
          timeExpired: true,
          unconfirmed: [2],
          onUnconfirmedListed,
        }),
      ),
    )
    act(() => result.current.handleSubmitClick())
    expect(onSubmit).toHaveBeenCalledOnce()
    expect(onUnconfirmedListed).not.toHaveBeenCalled()
  })
})

describe('useFinishQuizDialog — A5: the timer submit carries the flag', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('passes timeExpired to onSubmit when the countdown fires', () => {
    const onSubmit = vi.fn()
    renderHook(() => useFinishQuizDialog(baseOpts({ isExam: true, timeExpired: true, onSubmit })))
    act(() => {
      vi.advanceTimersByTime(10000)
    })
    expect(onSubmit).toHaveBeenCalledOnce()
    expect(onSubmit).toHaveBeenCalledWith({ timeExpired: true })
  })

  it('passes timeExpired to onSubmit when the student presses Submit after the time ended', () => {
    const onSubmit = vi.fn()
    const { result } = renderHook(() =>
      useFinishQuizDialog(baseOpts({ isExam: true, timeExpired: true, onSubmit })),
    )
    act(() => result.current.handleSubmitClick())
    expect(onSubmit).toHaveBeenCalledWith({ timeExpired: true })
  })

  it('passes nothing before the time ended', () => {
    const onSubmit = vi.fn()
    const { result } = renderHook(() =>
      useFinishQuizDialog(
        baseOpts({ isExam: true, answeredCount: 5, totalQuestions: 5, onSubmit }),
      ),
    )
    act(() => result.current.handleSubmitClick())
    expect(onSubmit).toHaveBeenCalledWith()
  })
})

describe('useFinishQuizDialog — unknown answers', () => {
  it('stops the student own submit for an unknown answer when every question is answered, then submits', () => {
    const onSubmit = vi.fn()
    const { result } = renderHook(() =>
      useFinishQuizDialog(
        baseOpts({ answeredCount: 5, totalQuestions: 5, onSubmit, unknown: [2] }),
      ),
    )
    expect(result.current.unknown).toEqual([2])
    act(() => result.current.handleSubmitClick())
    expect(result.current.confirmingSubmit).toBe(true)
    expect(onSubmit).not.toHaveBeenCalled()
    act(() => result.current.handleSubmitClick())
    expect(onSubmit).toHaveBeenCalledOnce()
  })
})

describe('useFinishQuizDialog — a submit that stops to list questions', () => {
  it('shows the confirm panel when the submit resolves "listed"', async () => {
    const onSubmit = vi.fn().mockResolvedValue('listed')
    const { result } = renderHook(() =>
      useFinishQuizDialog(baseOpts({ answeredCount: 5, totalQuestions: 5, onSubmit })),
    )
    await act(async () => {
      result.current.handleSubmitClick()
    })
    expect(onSubmit).toHaveBeenCalledOnce()
    expect(result.current.confirmingSubmit).toBe(true)
  })

  it('leaves the confirm panel closed when the submit resolves with nothing', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() =>
      useFinishQuizDialog(baseOpts({ answeredCount: 5, totalQuestions: 5, onSubmit })),
    )
    await act(async () => {
      result.current.handleSubmitClick()
    })
    expect(onSubmit).toHaveBeenCalledOnce()
    expect(result.current.confirmingSubmit).toBe(false)
  })
})
