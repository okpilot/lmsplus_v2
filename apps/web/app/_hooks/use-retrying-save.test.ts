import { act, renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRetryingSave } from './use-retrying-save'

const { probe } = vi.hoisted(() => ({ probe: vi.fn() }))

// The connection probe asks the auth server. Like the real one, it names a TypeError offline.
vi.mock('@/app/app/quiz/session/_utils/classify-failure', () => ({
  classifyFailure: async (thrown?: unknown, responded?: boolean) =>
    !navigator.onLine || thrown instanceof TypeError ? 'offline' : probe(thrown, responded),
  linkIsDown: async () => false,
}))

const SAVE_FAULT = 'Your changes were not saved. Your text is still here. Try again.'
// The server's time of the save. The browser's clock is one day ahead of it.
const SAVED_AT = Date.parse('2026-12-22T09:05:00Z')
const save = vi.fn()
const onSaved = vi.fn()

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
}

beforeEach(() => {
  vi.resetAllMocks()
  probe.mockResolvedValue('server')
  vi.useFakeTimers({ now: new Date('2026-12-23T09:05:00Z') })
  setOnline(true)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const networkFault = () => Promise.reject(new TypeError('Failed to fetch'))

function setup() {
  return renderHook(() => useRetryingSave<string>(save, onSaved))
}

describe('useRetryingSave', () => {
  it('goes from saving to saved with the time of the save', async () => {
    let answer: (value: unknown) => void = () => {}
    save.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { result } = setup()
    expect(result.current.state).toEqual({ kind: 'idle' })

    act(() => void result.current.submit('a'))
    expect(result.current.state).toEqual({ kind: 'saving' })

    await act(async () => answer({ success: true, savedAt: SAVED_AT }))
    expect(result.current.state).toEqual({ kind: 'saved', at: SAVED_AT })
    expect(onSaved).toHaveBeenCalledWith('a')
  })

  it('sends again after a network fault, with growing waits', async () => {
    save
      .mockImplementationOnce(networkFault)
      .mockImplementationOnce(networkFault)
      .mockResolvedValue({ success: true, savedAt: SAVED_AT })
    const { result } = setup()

    await act(async () => void result.current.submit('a'))
    expect(result.current.state).toEqual({ kind: 'retrying' })

    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))
    expect(save).toHaveBeenCalledTimes(2)
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))
    expect(save).toHaveBeenCalledTimes(2)
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))
    expect(save).toHaveBeenCalledTimes(3)
    expect(result.current.state).toEqual({ kind: 'saved', at: SAVED_AT })
  })

  it('sends at once when the browser is online again', async () => {
    setOnline(false)
    save.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ success: true })
    const { result } = setup()
    await act(async () => void result.current.submit('a'))

    await act(async () => void window.dispatchEvent(new Event('online')))

    expect(result.current.state.kind).toBe('saved')
  })

  it('sends the newest values at once when the person submits during a wait', async () => {
    save.mockImplementationOnce(networkFault).mockResolvedValue({ success: true })
    const { result } = setup()
    await act(async () => void result.current.submit('old'))

    await act(async () => void result.current.submit('new'))

    expect(save.mock.calls).toEqual([['old'], ['new']])
    expect(onSaved).toHaveBeenCalledWith('new')
  })

  it('never sends a refusal again', async () => {
    save.mockResolvedValue({ success: false, error: 'Name is too long' })
    const { result } = setup()
    await act(async () => void result.current.submit('a'))
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)))

    expect(save).toHaveBeenCalledTimes(1)
    expect(result.current.state).toEqual({ kind: 'refused', error: 'Name is too long' })
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('shows a fault of the server and does not send again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    save.mockRejectedValue(new Error('digest 123'))
    const { result } = setup()
    await act(async () => void result.current.submit('a'))
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)))

    expect(save).toHaveBeenCalledTimes(1)
    expect(result.current.state).toEqual({ kind: 'refused', error: SAVE_FAULT })
  })

  it('asks for a new sign-in when a fault that is not a network error meets an ended session', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    probe.mockResolvedValue('signed-out')
    save.mockRejectedValue(new Error('digest 123'))
    const { result } = setup()

    await act(async () => void result.current.submit('a'))
    expect(result.current.state).toEqual({
      kind: 'refused',
      error: 'Your sign-in has expired. Please sign in again.',
    })

    // The same fault with a live session is a fault of the server.
    probe.mockResolvedValue('server')
    log.mockClear()
    await act(async () => void result.current.submit('b'))

    expect(result.current.state).toEqual({ kind: 'refused', error: SAVE_FAULT })
    expect(log).toHaveBeenCalledTimes(1)
    // The server answered, so an undecided probe must not count it as a lost connection.
    expect(probe).toHaveBeenLastCalledWith(undefined, true)
  })

  it('sends again when a fault that is not a network error meets a lost connection', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    probe.mockResolvedValue('offline')
    save.mockRejectedValueOnce(new Error('digest 123')).mockResolvedValue({ success: true })
    const { result } = setup()

    await act(async () => void result.current.submit('a'))
    expect(result.current.state).toEqual({ kind: 'retrying' })
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))

    expect(save).toHaveBeenCalledTimes(2)
    expect(result.current.state.kind).toBe('saved')
  })

  it('ignores a second submit while the first is on its way', async () => {
    save.mockReturnValue(new Promise(() => {}))
    const { result } = setup()
    act(() => void result.current.submit('a'))
    act(() => void result.current.submit('b'))
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('keeps the answer to the first values after a second submit during a save', async () => {
    let answer: (value: unknown) => void = () => {}
    save.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { result } = setup()
    act(() => void result.current.submit('a'))
    act(() => void result.current.submit('b'))

    await act(async () => answer({ success: true }))

    expect(save.mock.calls).toEqual([['a']])
    expect(onSaved.mock.calls).toEqual([['a']])
    expect(result.current.state.kind).toBe('saved')
  })

  it('keeps showing the save that runs when the form refuses a value meanwhile', () => {
    save.mockReturnValue(new Promise(() => {}))
    const { result } = setup()
    act(() => void result.current.submit('a'))

    act(() => result.current.refuse('Name is required'))

    expect(result.current.state).toEqual({ kind: 'saving' })
  })

  it('shows the answer when React mounts the form twice', async () => {
    save.mockResolvedValue({ success: true })
    const { result } = renderHook(() => useRetryingSave<string>(save, onSaved), {
      wrapper: StrictMode,
    })

    await act(async () => void result.current.submit('a'))

    expect(result.current.state.kind).toBe('saved')
  })

  it('starts again with the shortest wait for newer values', async () => {
    let answer: (value: unknown) => void = () => {}
    save
      .mockImplementationOnce(networkFault)
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      .mockImplementationOnce(networkFault)
      .mockResolvedValue({ success: true })
    const { result } = setup()
    await act(async () => void result.current.submit('old'))
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))
    await act(async () => void result.current.submit('new'))
    await act(async () => answer({ success: true }))
    expect(save).toHaveBeenCalledTimes(3)

    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))

    expect(save).toHaveBeenCalledTimes(4)
    expect(onSaved.mock.calls).toEqual([['new']])
  })

  it('stops when the person leaves the page', async () => {
    save.mockImplementation(networkFault)
    const { result, unmount } = setup()
    await act(async () => void result.current.submit('a'))
    unmount()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['saved', { success: true }],
    ['refused', { success: false, error: 'Name is too long' }],
  ])('sends a newer value typed during a resend when the older one is %s', async (_what, older) => {
    let answer: (value: unknown) => void = () => {}
    save
      .mockImplementationOnce(networkFault)
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      .mockResolvedValue({ success: true })
    const { result } = setup()
    await act(async () => void result.current.submit('old'))
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))
    expect(save).toHaveBeenCalledTimes(2)

    await act(async () => void result.current.submit('new'))
    await act(async () => answer(older))

    expect(save.mock.calls).toEqual([['old'], ['old'], ['new']])
    expect(onSaved.mock.calls).toEqual([['new']])
    expect(result.current.state.kind).toBe('saved')
  })

  /** The first send and three resends, at 2, 4 and 8 seconds: four network errors in a row. */
  async function failFourTimes() {
    const view = setup()
    await act(async () => void view.result.current.submit('a'))
    await act(async () => void (await vi.advanceTimersByTimeAsync(14_000)))
    return view
  }

  it('stops with a save fault and one log line when the server is reachable', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    probe.mockResolvedValue('server')
    save.mockImplementation(networkFault)

    const { result } = await failFourTimes()
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)))

    expect(result.current.state).toEqual({ kind: 'refused', error: SAVE_FAULT })
    expect(save).toHaveBeenCalledTimes(4)
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('asks for a new sign-in when repeated network errors come from an ended session', async () => {
    probe.mockResolvedValue('signed-out')
    save.mockImplementation(networkFault)

    const { result } = await failFourTimes()
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)))

    expect(result.current.state).toEqual({
      kind: 'refused',
      error: 'Your sign-in has expired. Please sign in again.',
    })
    expect(save).toHaveBeenCalledTimes(4)
  })

  it('keeps sending after repeated network errors when the connection is down', async () => {
    probe.mockResolvedValue('offline')
    save.mockImplementation(networkFault)

    const { result } = await failFourTimes()
    await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)))

    expect(probe).toHaveBeenCalledWith(undefined, false)
    expect(save).toHaveBeenCalledTimes(5)
    expect(result.current.state).toEqual({ kind: 'retrying' })
  })

  /** A save that gets no answer until the test gives one. */
  function unanswered() {
    let answer: (value: unknown) => void = () => {}
    save.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    return (value: unknown) => answer(value)
  }
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

  it('calls a save slow after 15 seconds without an answer, and keeps the one request', async () => {
    const answer = unanswered()
    const { result } = setup()
    act(() => void result.current.submit('a'))
    await pass(14_999)
    expect(result.current.state).toEqual({ kind: 'saving' })

    await pass(1)
    expect(result.current.state).toEqual({ kind: 'slow' })
    await pass(60_000)
    expect(save).toHaveBeenCalledTimes(1)

    await act(async () => answer({ success: true, savedAt: SAVED_AT }))
    expect(result.current.state).toEqual({ kind: 'saved', at: SAVED_AT })
    expect(onSaved.mock.calls).toEqual([['a']])
  })

  it('sends the newest values once, after the late answer to a slow save', async () => {
    const answer = unanswered()
    save.mockResolvedValue({ success: true })
    const { result } = setup()
    act(() => void result.current.submit('a'))
    await pass(15_000)
    expect(result.current.state).toEqual({ kind: 'slow' })

    await act(async () => void result.current.submit('b'))
    await act(async () => void result.current.submit('c'))
    expect(save.mock.calls).toEqual([['a']])
    expect(result.current.state).toEqual({ kind: 'slow' })
    await act(async () => answer({ success: true }))
    await pass(60_000)

    expect(save.mock.calls).toEqual([['a'], ['c']])
    expect(onSaved.mock.calls).toEqual([['c']])
    expect(result.current.state.kind).toBe('saved')
  })

  it('never calls a save slow that was answered before 15 seconds', async () => {
    const answer = unanswered()
    const { result } = setup()
    act(() => void result.current.submit('a'))
    await pass(14_999)
    await act(async () => answer({ success: true }))
    const saved = result.current.state

    await pass(60_000)

    expect(saved.kind).toBe('saved')
    expect(result.current.state).toEqual(saved)
  })

  it('calls a resend slow after 15 seconds without an answer', async () => {
    save.mockImplementationOnce(networkFault).mockReturnValueOnce(new Promise(() => {}))
    const { result } = setup()
    await act(async () => void result.current.submit('a'))
    await pass(2000)
    expect(save).toHaveBeenCalledTimes(2)

    await pass(15_000)

    expect(result.current.state).toEqual({ kind: 'slow' })
  })

  it('leaves no timer behind when the person leaves during a save', () => {
    unanswered()
    const { result, unmount } = setup()
    act(() => void result.current.submit('a'))
    expect(vi.getTimerCount()).toBe(1)

    unmount()

    expect(vi.getTimerCount()).toBe(0)
  })
})
