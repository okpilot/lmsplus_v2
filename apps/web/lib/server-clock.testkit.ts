import { act, renderHook } from '@testing-library/react'
import { vi } from 'vitest'
import { useServerAnswer } from './server-clock'

type Fetch = (url: string, init: RequestInit) => unknown

/** What `/api/version` answers when the server has the time of the test. */
export const serverTimeAnswer = () => ({
  ok: true,
  status: 200,
  json: async () => ({ version: null, now: Date.now() }),
})

const noAnswer: Fetch = () => Promise.reject(new TypeError('Failed to fetch'))

/**
 * Fakes `fetch` and waits for the first time of the server. `other` gets each request that is not
 * for the time; with `isDown` true the time is not answered.
 */
export async function startServerClock(other = noAnswer, isDown = () => false): Promise<void> {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url !== '/api/version') return other(url, init)
    return isDown() ? noAnswer(url, init) : serverTimeAnswer()
  })
  const { result, unmount } = renderHook(() => useServerAnswer())
  const before = result.current
  for (let i = 0; i < 20 && result.current === before; i++) await act(async () => {})
  unmount()
  if (result.current === before) throw new Error('The server clock got no answer')
}
