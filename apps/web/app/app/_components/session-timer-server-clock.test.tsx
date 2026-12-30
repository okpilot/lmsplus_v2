// The real clock of the server is used here: only `fetch` is faked.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The device is 5 minutes slow.
const SLOW = 5 * 60_000
const net = { down: false }
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const serverTime = () => Date.now() + SLOW

beforeEach(() => {
  vi.useFakeTimers()
  net.down = false
  vi.stubGlobal('fetch', async () => {
    if (net.down) throw new TypeError('Failed to fetch')
    return { ok: true, status: 200, json: async () => ({ version: null, now: serverTime() }) }
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** The clock keeps its last answer for the whole app, so each test loads its own. */
async function load() {
  vi.resetModules()
  return (await import('./session-timer')).SessionTimer
}

describe('the time of a practice quiz', () => {
  it('counts up from the start on the server, on a device that is 5 minutes slow', async () => {
    const SessionTimer = await load()
    render(<SessionTimer startedAtMs={serverTime() - 52_000} />)
    await pass(2_000)
    expect(screen.getByText(/^00:5[234]$/)).toBeInTheDocument()
  })

  it.each([
    ['the server has not answered', true, 52_000],
    ['the start is not known', false, null],
  ])('is not shown while %s', async (_name, down, ago) => {
    net.down = down
    const SessionTimer = await load()
    render(<SessionTimer startedAtMs={ago === null ? null : Date.now() - ago} />)
    await pass(3_000)
    expect(screen.getByText('--:--')).toBeInTheDocument()
  })
})
