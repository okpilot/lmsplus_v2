import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getLiveInternalExamId, hasLiveInternalExam } from './live-internal-exam'

const mockRpc = vi.fn()
const client = { rpc: mockRpc } as unknown as Parameters<typeof hasLiveInternalExam>[0]

beforeEach(() => {
  vi.resetAllMocks()
})

describe('hasLiveInternalExam', () => {
  it('is true when the RPC returns a session row', async () => {
    mockRpc.mockResolvedValue({ data: [{ session_id: 's-1' }], error: null })

    await expect(hasLiveInternalExam(client)).resolves.toBe(true)
    expect(mockRpc).toHaveBeenCalledWith('get_live_internal_exam')
  })

  it('is false when the RPC returns no row', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })

    await expect(hasLiveInternalExam(client)).resolves.toBe(false)
  })

  it('throws a generic error and logs when the RPC errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRpc.mockResolvedValue({ data: null, error: { message: 'permission denied for table x' } })

    await expect(hasLiveInternalExam(client)).rejects.toThrow('Failed to check the live exam')
    expect(errorSpy).toHaveBeenCalledWith(
      '[hasLiveInternalExam] RPC error:',
      'permission denied for table x',
    )
    errorSpy.mockRestore()
  })

  it.each([null, undefined, { session_id: 's-1' }, 'x'])(
    'throws when the payload is not an array (%j)',
    async (data) => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      mockRpc.mockResolvedValue({ data, error: null })

      await expect(hasLiveInternalExam(client)).rejects.toThrow('Failed to check the live exam')
      expect(errorSpy).toHaveBeenCalledTimes(1)
      errorSpy.mockRestore()
    },
  )
})

describe('getLiveInternalExamId', () => {
  it('returns the session id of the first row', async () => {
    mockRpc.mockResolvedValue({
      data: [{ session_id: 's-1' }, { session_id: 's-2' }],
      error: null,
    })

    await expect(getLiveInternalExamId(client)).resolves.toBe('s-1')
    expect(mockRpc).toHaveBeenCalledWith('get_live_internal_exam')
  })

  it('returns null when the RPC returns no row', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })

    await expect(getLiveInternalExamId(client)).resolves.toBeNull()
  })

  it('throws and logs when the RPC errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } })

    await expect(getLiveInternalExamId(client)).rejects.toThrow('Failed to check the live exam')
    expect(errorSpy).toHaveBeenCalledWith('[hasLiveInternalExam] RPC error:', 'boom')
    errorSpy.mockRestore()
  })

  it.each([null, { session_id: 's-1' }, 'x'])(
    'throws when the payload is not an array (%j)',
    async (data) => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      mockRpc.mockResolvedValue({ data, error: null })

      await expect(getLiveInternalExamId(client)).rejects.toThrow('Failed to check the live exam')
      expect(errorSpy).toHaveBeenCalledWith(
        '[hasLiveInternalExam] Unexpected payload:',
        typeof data,
      )
      errorSpy.mockRestore()
    },
  )

  it.each([{}, { session_id: null }, { session_id: 7 }])(
    'throws when a row has no string session id (%j)',
    async (row) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      mockRpc.mockResolvedValue({ data: [row], error: null })

      await expect(getLiveInternalExamId(client)).rejects.toThrow('Failed to check the live exam')
    },
  )
})

describe('getLiveInternalExamId with a signal', () => {
  it('passes the signal to the RPC builder and returns the id', async () => {
    const abortSignal = vi.fn().mockResolvedValue({ data: [{ session_id: 's-1' }], error: null })
    mockRpc.mockReturnValue({ abortSignal })
    const signal = new AbortController().signal

    await expect(getLiveInternalExamId(client, signal)).resolves.toBe('s-1')
    expect(abortSignal).toHaveBeenCalledWith(signal)
  })

  it('throws and logs when the aborted call returns an error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const abortSignal = vi
      .fn()
      .mockResolvedValue({ data: null, error: { message: 'AbortError: timed out' } })
    mockRpc.mockReturnValue({ abortSignal })

    await expect(getLiveInternalExamId(client, AbortSignal.abort())).rejects.toThrow(
      'Failed to check the live exam',
    )
    expect(errorSpy).toHaveBeenCalledWith(
      '[hasLiveInternalExam] RPC error:',
      'AbortError: timed out',
    )
    errorSpy.mockRestore()
  })

  it('does not call abortSignal without a signal', async () => {
    const abortSignal = vi.fn()
    mockRpc.mockReturnValue(
      Object.assign(Promise.resolve({ data: [], error: null }), { abortSignal }),
    )

    await expect(getLiveInternalExamId(client)).resolves.toBeNull()
    expect(abortSignal).not.toHaveBeenCalled()
  })
})
