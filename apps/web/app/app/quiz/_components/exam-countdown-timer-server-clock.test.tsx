// The real clock of the server is used here: only `fetch` is faked.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const SERVER = Date.parse('2026-10-01T12:00:00.000Z')
const MINUTES_5 = 5 * 60_000

const net = {
  mode: 'answer' as 'answer' | 'fail' | 'hold',
  /** How far the server has jumped past its own stopwatch. */
  jump: 0,
  asks: 0,
  held: [] as (() => void)[],
}
let testStart = 0
const serverTime = () => SERVER + net.jump + (performance.now() - testStart)
const answer = () => ({
  ok: true,
  status: 200,
  json: async () => ({ version: null, now: serverTime() }),
})

async function fakeFetch() {
  net.asks += 1
  if (net.mode === 'fail') throw new TypeError('Failed to fetch')
  if (net.mode === 'hold') {
    return new Promise((resolve) => net.held.push(() => resolve(answer())))
  }
  return answer()
}

const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const release = () =>
  act(async () => {
    for (const resolve of net.held.splice(0)) resolve()
    await vi.advanceTimersByTimeAsync(0)
  })

/** The clock keeps its last answer for the whole app, so each test loads its own. */
async function load() {
  vi.resetModules()
  const { ExamCountdownTimer } = await import('./exam-countdown-timer')
  const { ViewerTimer } = await import('../session/_components/tools/figure-viewer/viewer-timer')
  testStart = performance.now()
  return { ExamCountdownTimer, ViewerTimer }
}

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(net, { mode: 'answer', jump: 0, asks: 0, held: [] })
  vi.stubGlobal('fetch', fakeFetch)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the exam countdown on a device whose clock is wrong', () => {
  it.each([
    ['slow', -MINUTES_5],
    ['fast', MINUTES_5],
  ])('shows the time that the server has left when the device is 5 minutes %s', async (_n, off) => {
    vi.setSystemTime(SERVER + off)
    const { ExamCountdownTimer, ViewerTimer } = await load()
    const onExpired = vi.fn()
    // The server began the exam of 600 s one minute ago.
    const startedAt = SERVER - 60_000
    render(
      <>
        <ExamCountdownTimer timeLimitSeconds={600} startedAt={startedAt} onExpired={onExpired} />
        <ViewerTimer timeLimitSeconds={600} startedAt={startedAt} />
      </>,
    )
    await pass(2_000)
    // Header and figure viewer show the same.
    const texts = screen.getAllByText(/^\d{2}:\d{2}$/).map((e) => e.textContent)
    expect(texts).toHaveLength(2)
    expect(texts[0]).toBe(texts[1])
    expect(['08:57', '08:58', '08:59']).toContain(texts[0])
    expect(onExpired).not.toHaveBeenCalled()
  })

  it('does not follow a change of the device clock during the exam', async () => {
    vi.setSystemTime(SERVER)
    const { ExamCountdownTimer } = await load()
    const onExpired = vi.fn()
    render(<ExamCountdownTimer timeLimitSeconds={600} startedAt={SERVER} onExpired={onExpired} />)
    await pass(10_000)
    vi.setSystemTime(SERVER + 3_600_000)
    await pass(2_000)
    expect(screen.getByText(/^09:(47|48|49)$/)).toBeInTheDocument()
    expect(onExpired).not.toHaveBeenCalled()
  })
})

describe('the exam countdown before the first answer of the server', () => {
  it('shows no time and expires nothing, also when the device says the time is over', async () => {
    vi.setSystemTime(SERVER)
    net.mode = 'fail'
    const { ExamCountdownTimer } = await load()
    const onExpired = vi.fn()
    render(
      <ExamCountdownTimer
        timeLimitSeconds={60}
        startedAt={SERVER - 3_600_000}
        onExpired={onExpired}
      />,
    )
    await pass(10_000)
    expect(screen.getByText('--:--')).toBeInTheDocument()
    expect(onExpired).not.toHaveBeenCalled()
  })

  it('shows no time and expires nothing while the start is not known', async () => {
    const { ExamCountdownTimer } = await load()
    const onExpired = vi.fn()
    render(<ExamCountdownTimer timeLimitSeconds={2} startedAt={null} onExpired={onExpired} />)
    await pass(10_000)
    expect(screen.getByText('--:--')).toBeInTheDocument()
    expect(onExpired).not.toHaveBeenCalled()
  })
})

describe('the end of the exam time', () => {
  /** An exam of 5 s that starts now; the server answered, then answers as `mode` says. */
  async function runToTheEnd(mode: 'fail' | 'hold') {
    vi.setSystemTime(SERVER)
    const { ExamCountdownTimer } = await load()
    const onExpired = vi.fn()
    const timer = (extra: number) => (
      <ExamCountdownTimer
        timeLimitSeconds={5}
        extraSeconds={extra}
        startedAt={SERVER}
        onExpired={onExpired}
      />
    )
    const view = render(timer(0))
    await pass(1_000)
    net.mode = mode
    await pass(5_000)
    return { onExpired, extend: (extra: number) => view.rerender(timer(extra)) }
  }

  it('expires only when a fresh answer of the server says that the time is over', async () => {
    const { onExpired } = await runToTheEnd('hold')
    expect(screen.getByText('00:00')).toBeInTheDocument()
    expect(onExpired).not.toHaveBeenCalled()
    await release()
    expect(onExpired).toHaveBeenCalledTimes(1)
  })

  it('does not expire when the fresh answer says that the end is not reached', async () => {
    const { onExpired } = await runToTheEnd('hold')
    expect(net.held.length).toBeGreaterThan(0)
    // The running clock was 30 s ahead of the server.
    net.jump = -30_000
    await release()
    await pass(500)
    expect(onExpired).not.toHaveBeenCalled()
    expect(screen.getByText(/^00:(28|29|30)$/)).toBeInTheDocument()
  })

  it('asks the server again when the countdown reaches 0 a second time', async () => {
    const { onExpired } = await runToTheEnd('hold')
    // The running clock was 10 s ahead of the server.
    net.jump = -10_000
    await release()
    expect(screen.queryByText('00:00')).not.toBeInTheDocument()

    await pass(11_000)
    expect(screen.getByText('00:00')).toBeInTheDocument()
    expect(onExpired).not.toHaveBeenCalled()
    await release()
    expect(onExpired).toHaveBeenCalledTimes(1)
  })

  it('stays at 00:00 without a server, asks every 2 s and expires once it answers', async () => {
    const { onExpired } = await runToTheEnd('fail')
    const first = net.asks
    await pass(20_000)
    expect(net.asks - first).toBeGreaterThanOrEqual(9)
    expect(net.asks - first).toBeLessThanOrEqual(12)
    expect(screen.getByText('00:00')).toBeInTheDocument()
    expect(onExpired).not.toHaveBeenCalled()

    net.mode = 'answer'
    await pass(2_100)
    expect(onExpired).toHaveBeenCalledTimes(1)
    await pass(20_000)
    expect(onExpired).toHaveBeenCalledTimes(1)

    // A later answer puts the end ahead again: the same end does not expire twice.
    net.jump = -60_000
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    await pass(500)
    expect(screen.queryByText('00:00')).not.toBeInTheDocument()
    await pass(40_000)
    expect(screen.getByText('00:00')).toBeInTheDocument()
    expect(onExpired).toHaveBeenCalledTimes(1)
  })

  it('lets an extension that arrives while the server is asked win', async () => {
    const { onExpired, extend } = await runToTheEnd('hold')
    expect(net.held.length).toBeGreaterThan(0)
    extend(60)
    await release()
    expect(onExpired).not.toHaveBeenCalled()

    net.mode = 'answer'
    await pass(62_000)
    expect(onExpired).toHaveBeenCalledTimes(1)
  })
})
