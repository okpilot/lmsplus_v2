// The real clock of the server is used here: only `fetch` is faked.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const SERVER = Date.parse('2026-10-01T12:00:00.000Z')
const MINUTES_5 = 5 * 60_000

const net = {
  down: false,
  /** How far the server has jumped past its own stopwatch. */
  jump: 0,
}
let testStart = 0
const serverTime = () => SERVER + net.jump + (performance.now() - testStart)
const answer = () => ({
  ok: true,
  status: 200,
  json: async () => ({ version: null, now: serverTime() }),
})

async function fakeFetch() {
  if (net.down) throw new TypeError('Failed to fetch')
  return answer()
}

const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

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
  Object.assign(net, { down: false, jump: 0 })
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
    net.down = true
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
  it('expires once without the server, also when a later answer puts the end ahead again', async () => {
    vi.setSystemTime(SERVER)
    const { ExamCountdownTimer } = await load()
    const onExpired = vi.fn()
    render(<ExamCountdownTimer timeLimitSeconds={5} startedAt={SERVER} onExpired={onExpired} />)
    await pass(1_000)
    net.down = true
    await pass(5_000)
    expect(screen.getByText('00:00')).toBeInTheDocument()
    expect(onExpired).toHaveBeenCalledTimes(1)

    net.down = false
    net.jump = -60_000
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    await pass(500)
    expect(screen.queryByText('00:00')).not.toBeInTheDocument()
    await pass(62_000)
    expect(screen.getByText('00:00')).toBeInTheDocument()
    expect(onExpired).toHaveBeenCalledTimes(1)
  })
})
