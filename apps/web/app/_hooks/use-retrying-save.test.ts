import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SAVE_FAULT, useRetryingSave } from './use-retrying-save'

const save = vi.fn()
const onSaved = vi.fn()

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
}

beforeEach(() => {
  vi.resetAllMocks()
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

    await act(async () => answer({ success: true }))
    expect(result.current.state).toEqual({ kind: 'saved', at: Date.now() })
    expect(onSaved).toHaveBeenCalledWith('a')
  })

  it('sends again after a network fault, with growing waits', async () => {
    save
      .mockImplementationOnce(networkFault)
      .mockImplementationOnce(networkFault)
      .mockResolvedValue({ success: true })
    const { result } = setup()

    await act(async () => void result.current.submit('a'))
    expect(result.current.state).toEqual({ kind: 'retrying' })

    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))
    expect(save).toHaveBeenCalledTimes(2)
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))
    expect(save).toHaveBeenCalledTimes(2)
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))
    expect(save).toHaveBeenCalledTimes(3)
    expect(result.current.state.kind).toBe('saved')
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

  it('ignores a second submit while the first is on its way', async () => {
    save.mockReturnValue(new Promise(() => {}))
    const { result } = setup()
    act(() => void result.current.submit('a'))
    act(() => void result.current.submit('b'))
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('stops when the person leaves the page', async () => {
    save.mockImplementation(networkFault)
    const { result, unmount } = setup()
    await act(async () => void result.current.submit('a'))
    unmount()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(save).toHaveBeenCalledTimes(1)
  })
})
