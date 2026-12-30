import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkExamBlockGate } from './exam-block-gate'

const SESSION_ID = '00000000-0000-4000-a000-0000000000a1'
const mockAbortSignal = vi.fn()
const mockRpc = vi.fn()
const redirectWithCookies = vi.fn(
  (url: URL) => new Response(null, { status: 307, headers: { location: url.toString() } }),
)

function run(pathname: string, method = 'GET') {
  return checkExamBlockGate({
    method,
    pathname,
    supabase: { rpc: mockRpc },
    requestUrl: `http://localhost:3000${pathname}`,
    redirectWithCookies,
  })
}

function lookup(result: Promise<unknown>) {
  mockAbortSignal.mockReturnValue(result)
  mockRpc.mockReturnValue({ abortSignal: mockAbortSignal })
}

function liveExam() {
  lookup(Promise.resolve({ data: [{ session_id: SESSION_ID }], error: null }))
}

describe('checkExamBlockGate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it.each([
    '/app/dashboard',
    '/app/reports',
    '/app/quiz',
    '/app/internal-exam',
    '/app/settings',
    '/app',
  ])(
    'redirects a student with a live internal exam from %s to the exam-running page',
    async (path) => {
      liveExam()

      const res = await run(path)

      expect(mockRpc).toHaveBeenCalledWith('get_live_internal_exam')
      expect(res?.status).toBe(307)
      expect(new URL(res?.headers.get('location') ?? '').pathname).toBe('/app/exam-running')
    },
  )

  it('logs a non-array payload and lets the request pass', async () => {
    lookup(Promise.resolve({ data: { session_id: SESSION_ID }, error: null }))

    const res = await run('/app/dashboard')

    expect(res).toBeNull()
    expect(console.error).toHaveBeenCalledWith('[examBlockGate] unexpected payload: object')
  })

  it('redirects a HEAD request the same as a GET request', async () => {
    liveExam()

    const res = await run('/app/dashboard', 'HEAD')

    expect(new URL(res?.headers.get('location') ?? '').pathname).toBe('/app/exam-running')
  })

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'passes a %s request through without a lookup',
    async (method) => {
      liveExam()

      const res = await run('/app/dashboard', method)

      expect(res).toBeNull()
      expect(mockRpc).not.toHaveBeenCalled()
    },
  )

  it.each([
    '/app/quiz/session/abc',
    '/app/quiz/session/abc/anything',
    '/app/exam-running',
    '/app/admin',
    '/app/admin/students',
    '/app/invigilation',
    '/app/invigilation/sittings/1',
  ])('makes no lookup and no redirect for %s', async (path) => {
    liveExam()

    const res = await run(path)

    expect(res).toBeNull()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('does not treat a path that only starts with the exempt prefix as exempt', async () => {
    liveExam()

    const res = await run('/app/quiz/session-history')

    expect(new URL(res?.headers.get('location') ?? '').pathname).toBe('/app/exam-running')
  })

  it('passes a student with no live exam through', async () => {
    lookup(Promise.resolve({ data: [], error: null }))

    const res = await run('/app/dashboard')

    expect(mockRpc).toHaveBeenCalledWith('get_live_internal_exam')
    expect(res).toBeNull()
    expect(redirectWithCookies).not.toHaveBeenCalled()
  })

  it('logs a lookup error and lets the request pass', async () => {
    // A key or clock fault has a code too: it must not end a live sign-in.
    lookup(Promise.resolve({ data: null, error: { message: 'boom', code: 'PGRST301' } }))

    const res = await run('/app/dashboard')

    expect(res).toBeNull()
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('boom'))
  })

  it.each(['GET', 'HEAD'])(
    'sends a %s page request with an ended sign-in to the sign-out address',
    async (method) => {
      lookup(
        Promise.resolve({
          data: null,
          error: { message: 'not_authenticated', code: 'sign_in_ended' },
        }),
      )

      const res = await run('/app/dashboard', method)

      expect(new URL(res?.headers.get('location') ?? '').pathname).toBe('/auth/signout')
    },
  )

  it('logs a thrown lookup and lets the request pass', async () => {
    lookup(Promise.reject(new Error('network down')))

    const res = await run('/app/dashboard')

    expect(res).toBeNull()
    expect(console.error).toHaveBeenCalledTimes(1)
  })

  it('bounds the lookup with an abort signal', async () => {
    liveExam()

    await run('/app/dashboard')

    expect(mockAbortSignal).toHaveBeenCalledWith(expect.any(AbortSignal))
  })

  it('logs an aborted lookup returned as an error and lets the request pass', async () => {
    lookup(Promise.resolve({ data: null, error: { message: 'AbortError: timed out' } }))

    const res = await run('/app/dashboard')

    expect(res).toBeNull()
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('timed out'))
  })

  it('logs an aborted lookup that throws and lets the request pass', async () => {
    lookup(Promise.reject(new DOMException('timed out', 'TimeoutError')))

    const res = await run('/app/dashboard')

    expect(res).toBeNull()
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('timed out'))
  })
})
