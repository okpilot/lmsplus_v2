import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startServerClock } from '@/lib/server-clock.testkit'
import { useFinishQuizDialog } from '../../_components/finish-quiz-dialog/use-finish-quiz-dialog'
import { useQuizTimer } from './use-quiz-timer'

const onSubmit = vi.fn()

beforeEach(async () => {
  vi.useFakeTimers()
  onSubmit.mockReset()
  await startServerClock()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const seconds = (count: number) => act(() => vi.advanceTimersByTimeAsync(count * 1_000))

/** An exam of 60 s whose automatic submit runs, as the timer and the finish dialog see it. */
async function mountSubmitting() {
  const startedAt = new Date(Date.now()).toISOString()
  const hook = renderHook(
    (p: { limit: number; submitting: boolean; failed: boolean }) => {
      const [open, setOpen] = useState(false)
      const timer = useQuizTimer(startedAt, setOpen, p.limit, p.submitting)
      const dialog = useFinishQuizDialog({
        open,
        answeredCount: 1,
        totalQuestions: 2,
        submitting: p.submitting,
        failed: p.failed,
        onSubmit,
        onCancel: vi.fn(),
        isExam: true,
        examMode: 'internal_exam',
        timeExpired: timer.timeExpired,
      })
      return { open, timer, dialog }
    },
    { initialProps: { limit: 60, submitting: false, failed: false } },
  )
  await seconds(60)
  act(() => hook.result.current.timer.handleTimeExpired())
  await seconds(10)
  expect(onSubmit).toHaveBeenCalledTimes(1)
  hook.rerender({ limit: 60, submitting: true, failed: false })
  return hook
}

describe('extra time that arrives while the automatic submit runs', () => {
  it('counts down again and submits when the new end is past after the submit ends', async () => {
    const { result, rerender } = await mountSubmitting()
    rerender({ limit: 75, submitting: true, failed: false })
    await seconds(10)
    rerender({ limit: 75, submitting: false, failed: false })

    expect(result.current.open).toBe(true)
    expect(result.current.dialog.countdown).toBe(10)
    await seconds(9)
    expect(onSubmit).toHaveBeenCalledTimes(1)
    await seconds(1)
    expect(onSubmit).toHaveBeenCalledTimes(2)
  })

  it('does not count down again after a submit that failed', async () => {
    const { result, rerender } = await mountSubmitting()
    rerender({ limit: 60, submitting: false, failed: true })
    await seconds(30)

    expect(result.current.open).toBe(true)
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})
