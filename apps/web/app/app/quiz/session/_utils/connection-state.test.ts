import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  _resetConnectionState,
  adjustPending,
  getConnectionSnapshot,
  setConnectionStatus,
  subscribeConnection,
} from './connection-state'

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  _resetConnectionState()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('connection state', () => {
  it('starts ok with nothing pending', () => {
    expect(getConnectionSnapshot()).toEqual({ status: 'ok', pending: 0, waitingSince: null })
  })

  it('notifies subscribers when the status changes and not when it stays the same', () => {
    const listener = vi.fn()
    subscribeConnection(listener)
    setConnectionStatus('offline')
    setConnectionStatus('offline')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('stops notifying a subscriber after it unsubscribes', () => {
    const listener = vi.fn()
    subscribeConnection(listener)()
    setConnectionStatus('offline')
    expect(listener).not.toHaveBeenCalled()
  })

  it('never lets the pending count go below zero', () => {
    adjustPending(1)
    adjustPending(-5)
    expect(getConnectionSnapshot().pending).toBe(0)
  })

  it('returns a new snapshot object only when something changed', () => {
    const before = getConnectionSnapshot()
    setConnectionStatus('ok')
    expect(getConnectionSnapshot()).toBe(before)
    adjustPending(1)
    expect(getConnectionSnapshot()).not.toBe(before)
  })

  it('keeps the start of the wait between offline and slow, and drops it when the wait ends', () => {
    const start = performance.now()
    setConnectionStatus('slow')
    vi.advanceTimersByTime(1000)
    setConnectionStatus('offline')
    adjustPending(1)
    expect(getConnectionSnapshot().waitingSince).toBe(start)
    setConnectionStatus('ok')
    expect(getConnectionSnapshot().waitingSince).toBeNull()
    setConnectionStatus('offline')
    expect(getConnectionSnapshot().waitingSince).toBe(start + 1000)
  })
})
