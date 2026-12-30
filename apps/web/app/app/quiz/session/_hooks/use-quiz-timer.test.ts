import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startServerClock } from '@/lib/server-clock.testkit'
import { useFinishQuizDialog } from '../../_components/finish-quiz-dialog/use-finish-quiz-dialog'
import { useQuizTimer } from './use-quiz-timer'

beforeEach(async () => {
  vi.resetAllMocks()
  await startServerClock()
})
afterEach(() => vi.unstubAllGlobals())

type Props = { limit: number; submitting: boolean }

function setup(
  initial: Props = { limit: 600, submitting: false },
  startedAt = new Date().toISOString(),
) {
  const setShow = vi.fn()
  const hook = renderHook((p: Props) => useQuizTimer(startedAt, setShow, p.limit, p.submitting), {
    initialProps: initial,
  })
  return { setShow, ...hook }
}

describe('useQuizTimer', () => {
  it('opens the finish dialog once when time expires', () => {
    const { setShow, result } = setup()
    act(() => result.current.handleTimeExpired())
    act(() => result.current.handleTimeExpired())
    expect(setShow).toHaveBeenCalledTimes(1)
    expect(setShow).toHaveBeenCalledWith(true)
    expect(result.current.timeExpired).toBe(true)
  })

  // AC 22
  it('resets timeExpired and closes the dialog when the effective limit rises, then re-opens on the next expiry', () => {
    const { setShow, result, rerender } = setup()
    act(() => result.current.handleTimeExpired())
    expect(result.current.timeExpired).toBe(true)
    setShow.mockClear()

    rerender({ limit: 900, submitting: false })
    expect(result.current.timeExpired).toBe(false)
    expect(setShow).toHaveBeenCalledWith(false)

    setShow.mockClear()
    act(() => result.current.handleTimeExpired())
    expect(setShow).toHaveBeenCalledTimes(1)
    expect(setShow).toHaveBeenCalledWith(true)
    expect(result.current.timeExpired).toBe(true)
  })

  // F2
  it('keeps timeExpired and the dialog when the raised limit is still in the past', () => {
    const startedAt = new Date(Date.now() - 2000 * 1000).toISOString()
    const { setShow, result, rerender } = setup({ limit: 600, submitting: false }, startedAt)
    act(() => result.current.handleTimeExpired())
    setShow.mockClear()
    rerender({ limit: 900, submitting: false })
    expect(result.current.timeExpired).toBe(true)
    expect(setShow).not.toHaveBeenCalled()
    act(() => result.current.handleTimeExpired())
    expect(setShow).not.toHaveBeenCalled()
  })

  // AC 22
  it('does not reset when the effective limit is unchanged or lowered', () => {
    const { setShow, result, rerender } = setup()
    act(() => result.current.handleTimeExpired())
    setShow.mockClear()
    rerender({ limit: 600, submitting: false })
    expect(result.current.timeExpired).toBe(true)
    rerender({ limit: 500, submitting: false })
    expect(result.current.timeExpired).toBe(true)
    expect(setShow).not.toHaveBeenCalled()
  })

  // AC 22
  it('does not re-open the dialog for the same effective limit after a reset', () => {
    const { setShow, result, rerender } = setup()
    act(() => result.current.handleTimeExpired())
    rerender({ limit: 900, submitting: false })
    act(() => result.current.handleTimeExpired())
    setShow.mockClear()
    act(() => result.current.handleTimeExpired())
    expect(setShow).not.toHaveBeenCalled()
  })

  // AC 23
  it('keeps timeExpired and the dialog when the limit rises while submitting', () => {
    const { setShow, result, rerender } = setup()
    act(() => result.current.handleTimeExpired())
    setShow.mockClear()
    rerender({ limit: 900, submitting: true })
    expect(result.current.timeExpired).toBe(true)
    expect(setShow).not.toHaveBeenCalled()
  })

  // P2
  it('closes the dialog and re-arms once submitting turns false after a raise seen while submitting', () => {
    const { setShow, result, rerender } = setup()
    act(() => result.current.handleTimeExpired())
    setShow.mockClear()
    rerender({ limit: 900, submitting: true })
    expect(result.current.timeExpired).toBe(true)
    rerender({ limit: 900, submitting: false })
    expect(result.current.timeExpired).toBe(false)
    expect(setShow).toHaveBeenCalledWith(false)
    setShow.mockClear()
    act(() => result.current.handleTimeExpired())
    expect(setShow).toHaveBeenCalledWith(true)
  })
})

describe('useQuizTimer with the finish dialog auto-submit countdown', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    await startServerClock()
  })
  afterEach(() => vi.useRealTimers())

  // AC 24
  it('cancels the 10 s auto-submit when the limit is extended before it elapses', async () => {
    const onSubmit = vi.fn()
    const { result, rerender } = renderHook(
      (p: { limit: number }) => {
        const [open, setOpen] = useState(false)
        const timer = useQuizTimer(undefined, setOpen, p.limit, false)
        const dialog = useFinishQuizDialog({
          open,
          answeredCount: 1,
          totalQuestions: 2,
          submitting: false,
          onSubmit,
          onCancel: vi.fn(),
          isExam: true,
          examMode: 'internal_exam',
          timeExpired: timer.timeExpired,
        })
        return { open, timer, dialog }
      },
      { initialProps: { limit: 600 } },
    )
    act(() => result.current.timer.handleTimeExpired())
    expect(result.current.open).toBe(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    rerender({ limit: 900 })
    expect(result.current.open).toBe(false)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
