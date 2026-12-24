import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getLiveInternalExamId,
  getLiveInternalExamState,
  hasLiveInternalExam,
} from './live-internal-exam'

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

describe('getLiveInternalExamState', () => {
  type Call = [method: string, args: unknown[]]
  const USER_ID = 'u1'
  const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()
  const within = { started_at: ago(10), time_limit_seconds: 3600, extra_seconds: 0 }
  const overdue = { started_at: ago(4200), time_limit_seconds: 3600, extra_seconds: 0 }

  /** Resolves like a PostgREST builder: awaited directly, after abortSignal, or via single(). */
  function builder(result: unknown, calls: Call[] = []): unknown {
    const settled = () =>
      result instanceof Error ? Promise.reject(result) : Promise.resolve(result)
    const single = () =>
      settled().then((r) => {
        const x = r as { data: unknown; error: unknown }
        return { ...x, data: Array.isArray(x.data) ? (x.data[0] ?? null) : x.data }
      })
    return new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === 'then') return (res: never, rej: never) => settled().then(res, rej)
          if (prop === 'single' || prop === 'maybeSingle') return single
          return (...args: unknown[]) => {
            calls.push([String(prop), args])
            return builder(result, calls)
          }
        },
      },
    )
  }

  let rowCalls: Call[] = []

  function setup(rpcResult: unknown, rowResult: unknown) {
    rowCalls = []
    mockRpc.mockReturnValue(builder(rpcResult))
    const full = { rpc: mockRpc, from: () => builder(rowResult, rowCalls) }
    return full as unknown as Parameters<typeof getLiveInternalExamState>[0]
  }
  const live = { data: [{ session_id: 's-1' }], error: null }
  const rowOf = (row: Record<string, unknown>) => ({ data: [row], error: null })

  it('returns null when no internal exam is live', async () => {
    const c = setup({ data: [], error: null }, rowOf(within))

    await expect(
      getLiveInternalExamState(c, AbortSignal.timeout(10_000), USER_ID),
    ).resolves.toBeNull()
  })

  it('reports the live exam as not overdue while it is within its time', async () => {
    const c = setup(live, rowOf(within))

    await expect(
      getLiveInternalExamState(c, AbortSignal.timeout(10_000), USER_ID),
    ).resolves.toEqual({
      sessionId: 's-1',
      overdue: false,
    })
  })

  it('reports the live exam as overdue once its time is over', async () => {
    const c = setup(live, rowOf(overdue))

    await expect(
      getLiveInternalExamState(c, AbortSignal.timeout(10_000), USER_ID),
    ).resolves.toEqual({
      sessionId: 's-1',
      overdue: true,
    })
  })

  // The server accepts answers until the limit plus 30 s of grace.
  it.each([
    [3620, false],
    [3640, true],
  ])('reads an attempt %i s into a 3600 s limit as overdue: %s', async (age, expected) => {
    const c = setup(live, rowOf({ ...within, started_at: ago(age) }))

    await expect(
      getLiveInternalExamState(c, AbortSignal.timeout(10_000), USER_ID),
    ).resolves.toEqual({ sessionId: 's-1', overdue: expected })
  })

  it('treats an extension that moves the deadline past now as not overdue', async () => {
    const c = setup(live, rowOf({ ...overdue, extra_seconds: 1800 }))

    await expect(
      getLiveInternalExamState(c, AbortSignal.timeout(10_000), USER_ID),
    ).resolves.toEqual({
      sessionId: 's-1',
      overdue: false,
    })
  })

  it('treats an attempt with no time limit as not overdue', async () => {
    const c = setup(live, rowOf({ ...overdue, time_limit_seconds: null }))

    await expect(
      getLiveInternalExamState(c, AbortSignal.timeout(10_000), USER_ID),
    ).resolves.toEqual({
      sessionId: 's-1',
      overdue: false,
    })
  })

  it('treats a live attempt whose row is not found as not overdue, without an error log', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const c = setup(live, { data: null, error: null })

    await expect(
      getLiveInternalExamState(c, AbortSignal.timeout(10_000), USER_ID),
    ).resolves.toEqual({ sessionId: 's-1', overdue: false })
    expect(consoleError).not.toHaveBeenCalled()
  })

  it('fails closed when the live-exam RPC errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const c = setup({ data: null, error: { message: 'boom' } }, rowOf(overdue))

    await expect(getLiveInternalExamState(c, AbortSignal.timeout(10_000), USER_ID)).rejects.toThrow(
      'Failed to check the live exam',
    )
  })

  it.each([
    ['returns an error', { data: null, error: { message: 'boom' } }],
    ['rejects', new Error('network down')],
  ])('fails open as not overdue and logs when the row read %s', async (_label, rowResult) => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const c = setup(live, rowResult)

    await expect(
      getLiveInternalExamState(c, AbortSignal.timeout(10_000), USER_ID),
    ).resolves.toEqual({
      sessionId: 's-1',
      overdue: false,
    })
    expect(errorSpy).toHaveBeenCalled()
  })

  it('bounds the row read with the time limit of the caller', async () => {
    const c = setup(live, rowOf(within))
    const signal = AbortSignal.timeout(10_000)

    await getLiveInternalExamState(c, signal, USER_ID)

    expect(rowCalls).toContainEqual(['abortSignal', [signal]])
  })

  it('reads only the live attempt of the given student that is not deleted', async () => {
    const c = setup(live, rowOf(within))

    await getLiveInternalExamState(c, AbortSignal.timeout(10_000), USER_ID)

    expect(rowCalls).toContainEqual(['eq', ['id', 's-1']])
    expect(rowCalls).toContainEqual(['eq', ['student_id', USER_ID]])
    expect(rowCalls).toContainEqual(['is', ['deleted_at', null]])
  })
})
