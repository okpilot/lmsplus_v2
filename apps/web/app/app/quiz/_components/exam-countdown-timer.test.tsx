import { act, render, screen } from '@testing-library/react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startServerClock } from '@/lib/server-clock.testkit'
import { ExamCountdownTimer } from './exam-countdown-timer'

// ---- Helpers --------------------------------------------------------------

/**
 * Advance fake timers by `ms` inside an act() so React state updates flush.
 */
async function advanceTimers(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

// ---- Lifecycle ------------------------------------------------------------

beforeEach(async () => {
  vi.useFakeTimers()
  await startServerClock()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

// ---- Formatting -----------------------------------------------------------

describe('ExamCountdownTimer — display formatting', () => {
  it('renders MM:SS format when time remaining is under one hour', () => {
    const now = Date.now()
    render(<ExamCountdownTimer timeLimitSeconds={600} startedAt={now} onExpired={vi.fn()} />)
    // 10 minutes remaining: 10:00
    expect(screen.getByText('10:00')).toBeInTheDocument()
  })

  it('renders HH:MM:SS format when time remaining is one hour or more', () => {
    const now = Date.now()
    render(<ExamCountdownTimer timeLimitSeconds={3600} startedAt={now} onExpired={vi.fn()} />)
    // 1 hour remaining: 1:00:00
    expect(screen.getByText('1:00:00')).toBeInTheDocument()
  })

  it('displays 00:00 when time has already expired on mount', () => {
    // startedAt is 1 hour in the past, limit is 10 minutes — already expired
    const startedAt = Date.now() - 3600_000
    render(<ExamCountdownTimer timeLimitSeconds={600} startedAt={startedAt} onExpired={vi.fn()} />)
    expect(screen.getByText('00:00')).toBeInTheDocument()
  })
})

// ---- Countdown behaviour --------------------------------------------------

describe('ExamCountdownTimer — countdown tick', () => {
  it('decrements by one second each tick', async () => {
    const now = Date.now()
    render(<ExamCountdownTimer timeLimitSeconds={120} startedAt={now} onExpired={vi.fn()} />)
    expect(screen.getByText('02:00')).toBeInTheDocument()
    await advanceTimers(1000)
    expect(screen.getByText('01:59')).toBeInTheDocument()
  })

  it('counts down multiple ticks correctly', async () => {
    const now = Date.now()
    render(<ExamCountdownTimer timeLimitSeconds={65} startedAt={now} onExpired={vi.fn()} />)
    await advanceTimers(5000)
    expect(screen.getByText('01:00')).toBeInTheDocument()
  })

  it('does not go below 00:00', async () => {
    const now = Date.now()
    render(<ExamCountdownTimer timeLimitSeconds={2} startedAt={now} onExpired={vi.fn()} />)
    await advanceTimers(10_000)
    expect(screen.getByText('00:00')).toBeInTheDocument()
  })
})

// ---- Expiry callback ------------------------------------------------------

describe('ExamCountdownTimer — expiry callback', () => {
  it('calls onExpired when the timer reaches zero', async () => {
    const onExpired = vi.fn()
    const now = Date.now()
    render(<ExamCountdownTimer timeLimitSeconds={2} startedAt={now} onExpired={onExpired} />)
    await advanceTimers(3000)
    expect(onExpired).toHaveBeenCalledTimes(1)
  })

  it('calls onExpired only once even when many ticks pass after expiry', async () => {
    const onExpired = vi.fn()
    const now = Date.now()
    render(<ExamCountdownTimer timeLimitSeconds={1} startedAt={now} onExpired={onExpired} />)
    // Advance well past expiry — expiredRef guard must prevent duplicate calls
    await advanceTimers(10_000)
    expect(onExpired).toHaveBeenCalledTimes(1)
  })

  it('does not call onExpired before the time runs out', async () => {
    const onExpired = vi.fn()
    const now = Date.now()
    render(<ExamCountdownTimer timeLimitSeconds={60} startedAt={now} onExpired={onExpired} />)
    await advanceTimers(30_000)
    expect(onExpired).not.toHaveBeenCalled()
  })
})

// ---- Visual state classes -------------------------------------------------

describe('ExamCountdownTimer — visual urgency classes', () => {
  it('applies a neutral class when more than 5 minutes remain', () => {
    const now = Date.now()
    const { container } = render(
      <ExamCountdownTimer timeLimitSeconds={600} startedAt={now} onExpired={vi.fn()} />,
    )
    const span = container.querySelector('span')
    expect(span?.className).toContain('text-muted-foreground')
  })

  it('applies a caution class when 5 minutes or fewer remain', async () => {
    const now = Date.now()
    const { container } = render(
      <ExamCountdownTimer timeLimitSeconds={600} startedAt={now} onExpired={vi.fn()} />,
    )
    // Advance to 299 seconds remaining (just under 5 minutes)
    await advanceTimers(301_000)
    const span = container.querySelector('span')
    expect(span?.className).toContain('text-caution')
    expect(span?.className).not.toContain('text-amber-')
    expect(span?.className).not.toContain('text-muted-foreground')
  })

  it('applies a danger class without pulsing when 60 seconds or fewer remain', async () => {
    const now = Date.now()
    const { container } = render(
      <ExamCountdownTimer timeLimitSeconds={600} startedAt={now} onExpired={vi.fn()} />,
    )
    // Advance to 60 seconds remaining exactly
    await advanceTimers(540_000)
    const span = container.querySelector('span')
    expect(span?.className).toContain('text-danger')
    expect(span?.className).not.toContain('animate-pulse')
    expect(span?.className).not.toContain('text-amber-')
  })
})

// ---- Custom className prop ------------------------------------------------

describe('ExamCountdownTimer — className prop', () => {
  it('appends the provided className to the span', () => {
    const now = Date.now()
    const { container } = render(
      <ExamCountdownTimer
        timeLimitSeconds={600}
        startedAt={now}
        onExpired={vi.fn()}
        className="my-custom-class"
      />,
    )
    const span = container.querySelector('span')
    expect(span?.className).toContain('my-custom-class')
  })
})

// ---- extraSeconds ---------------------------------------------------------

describe('ExamCountdownTimer — extraSeconds', () => {
  it('shows limit + extra minus elapsed', () => {
    const startedAt = Date.now() - 100_000
    render(
      <ExamCountdownTimer
        timeLimitSeconds={600}
        extraSeconds={300}
        startedAt={startedAt}
        onExpired={vi.fn()}
      />,
    )
    expect(screen.getByText('13:20')).toBeInTheDocument()
  })

  it('floors elapsed time as today (100.5 s elapsed leaves 500 s)', () => {
    const startedAt = Date.now() - 100_500
    render(
      <ExamCountdownTimer
        timeLimitSeconds={600}
        extraSeconds={0}
        startedAt={startedAt}
        onExpired={vi.fn()}
      />,
    )
    expect(screen.getByText('08:20')).toBeInTheDocument()
  })

  it('does not expire at 599.5 s elapsed and expires once limit + extra has elapsed', async () => {
    const onExpired = vi.fn()
    const startedAt = Date.now() - 599_500
    render(
      <ExamCountdownTimer timeLimitSeconds={600} startedAt={startedAt} onExpired={onExpired} />,
    )
    expect(onExpired).not.toHaveBeenCalled()
    await advanceTimers(1000)
    expect(onExpired).toHaveBeenCalledTimes(1)
  })

  it('applies a raised extraSeconds on the next tick and expires only at limit + extra', async () => {
    const onExpired = vi.fn()
    const startedAt = Date.now()
    const el = (extra: number) => (
      <ExamCountdownTimer
        timeLimitSeconds={60}
        extraSeconds={extra}
        startedAt={startedAt}
        onExpired={onExpired}
      />
    )
    const { rerender } = render(el(0))
    await advanceTimers(10_000)
    expect(screen.getByText('00:50')).toBeInTheDocument()
    rerender(el(300))
    await advanceTimers(1000)
    expect(screen.getByText('05:49')).toBeInTheDocument()
    await advanceTimers(60_000)
    expect(onExpired).not.toHaveBeenCalled()
    await advanceTimers(288_000)
    expect(onExpired).not.toHaveBeenCalled()
    await advanceTimers(1000)
    expect(onExpired).toHaveBeenCalledTimes(1)
    await advanceTimers(30_000)
    expect(onExpired).toHaveBeenCalledTimes(1)
  })

  // 3.18 AC 21 (s3-18-plan.md § 12) replaces 3.13 AC 11b: the expired lock re-arms on a raised limit.
  it('resumes counting after an extension past expiry and calls onExpired again once at limit + extra', async () => {
    const onExpired = vi.fn()
    const startedAt = Date.now()
    const el = (extra: number) => (
      <ExamCountdownTimer
        timeLimitSeconds={5}
        extraSeconds={extra}
        startedAt={startedAt}
        onExpired={onExpired}
      />
    )
    const { rerender } = render(el(0))
    await advanceTimers(6000)
    expect(onExpired).toHaveBeenCalledTimes(1)
    expect(screen.getByText('00:00')).toBeInTheDocument()
    rerender(el(300))
    await advanceTimers(1000)
    expect(screen.getByText('04:58')).toBeInTheDocument()
    await advanceTimers(1000)
    expect(screen.getByText('04:57')).toBeInTheDocument()
    await advanceTimers(296_000)
    expect(onExpired).toHaveBeenCalledTimes(1)
    await advanceTimers(1000)
    expect(onExpired).toHaveBeenCalledTimes(2)
    await advanceTimers(30_000)
    expect(onExpired).toHaveBeenCalledTimes(2)
  })
})

// ---- invigilator notice (3.18 AC 14, 15) ----------------------------------

describe('ExamCountdownTimer — extension notice', () => {
  const NOTICE = /added by your invigilator/

  it('shows "+10 min added by your invigilator" on first render from extraSeconds 600', () => {
    render(
      <ExamCountdownTimer
        timeLimitSeconds={600}
        extraSeconds={600}
        startedAt={Date.now()}
        onExpired={vi.fn()}
      />,
    )
    expect(screen.getByText(/\+10 min added by your invigilator/)).toBeInTheDocument()
  })

  it('shows no notice when extraSeconds is 0 or absent', () => {
    const { rerender } = render(
      <ExamCountdownTimer
        timeLimitSeconds={600}
        extraSeconds={0}
        startedAt={Date.now()}
        onExpired={vi.fn()}
      />,
    )
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
    rerender(
      <ExamCountdownTimer timeLimitSeconds={600} startedAt={Date.now()} onExpired={vi.fn()} />,
    )
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
  })

  it.each([
    [80, /\+1 min added by your invigilator/],
    [600, /\+10 min added by your invigilator/],
  ])('rounds the notice to the nearest whole minute (%s s)', (extra, re) => {
    render(
      <ExamCountdownTimer
        timeLimitSeconds={600}
        extraSeconds={extra}
        startedAt={Date.now()}
        onExpired={vi.fn()}
      />,
    )
    expect(screen.getByText(re)).toBeInTheDocument()
  })

  it('rounds the notice to whole minutes', () => {
    render(
      <ExamCountdownTimer
        timeLimitSeconds={600}
        extraSeconds={300}
        startedAt={Date.now()}
        onExpired={vi.fn()}
      />,
    )
    expect(screen.getByText(/\+5 min added by your invigilator/)).toBeInTheDocument()
  })

  it('jumps the clock by 300 and shows the notice when extraSeconds goes 0 to 300 mid-run', async () => {
    const startedAt = Date.now()
    const el = (extra: number) => (
      <ExamCountdownTimer
        timeLimitSeconds={600}
        extraSeconds={extra}
        startedAt={startedAt}
        onExpired={vi.fn()}
      />
    )
    const { rerender } = render(el(0))
    await advanceTimers(10_000)
    expect(screen.getByText('09:50')).toBeInTheDocument()
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
    rerender(el(300))
    await advanceTimers(1000)
    expect(screen.getByText('14:49')).toBeInTheDocument()
    expect(screen.getByText(/\+5 min added by your invigilator/)).toBeInTheDocument()
  })
})

// ---- Hydration ------------------------------------------------------------

describe('ExamCountdownTimer — hydration', () => {
  it('hydrates without a mismatch when the clock has advanced since the server render', async () => {
    const T0 = new Date('2026-01-01T00:00:00Z').getTime()
    vi.setSystemTime(T0)
    const el = <ExamCountdownTimer timeLimitSeconds={303} startedAt={T0} onExpired={vi.fn()} />
    const container = document.createElement('div')
    container.innerHTML = renderToString(el)
    document.body.appendChild(container)
    vi.setSystemTime(T0 + 5000)
    const onRecoverableError = vi.fn()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    let root: ReturnType<typeof hydrateRoot> | undefined
    await act(async () => {
      root = hydrateRoot(container, el, { onRecoverableError })
    })

    expect(onRecoverableError).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
    const span = container.querySelector('span')
    expect(span?.textContent).toBe('04:58')
    expect(span?.className).toContain('text-caution')
    expect(span?.className).not.toContain('text-muted-foreground')
    act(() => root?.unmount())
    container.remove()
  })
})
