// @vitest-environment node
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CONSENT_COOKIE } from '@/lib/consent/versions'
import { REQUEST_PATH_HEADER } from '@/lib/live-session-path'
import { proxy } from '@/proxy'
import { loadShellUser } from './load-shell-user'

// The proxy and the middleware client are real. The header that carries the path goes from the
// response of the proxy to the page as Next forwards it.
type CookieMethods = {
  setAll: (cookies: { name: string; value: string; options: Record<string, unknown> }[]) => void
}

const m = vi.hoisted(() => ({
  cookieMethods: null as null | { setAll: (...args: never[]) => void },
  pageHeaders: null as null | Headers,
  verifySessionUser: vi.fn(),
  getCallerProfile: vi.fn(),
  rpc: vi.fn(),
}))

vi.mock('../../../../../packages/db/node_modules/@supabase/ssr', () => ({
  createServerClient: (
    _url: string,
    _key: string,
    opts: { cookies: { setAll: (...args: never[]) => void } },
  ) => {
    m.cookieMethods = opts.cookies
    return { rpc: () => ({ abortSignal: async () => ({ data: [], error: null }) }) }
  },
}))
vi.mock('@/lib/auth/verify-session-user', () => ({ verifySessionUser: m.verifySessionUser }))
vi.mock('next/headers', () => ({ headers: async () => m.pageHeaders }))
vi.mock('@repo/db/server', () => ({ createServerSupabaseClient: async () => ({ rpc: m.rpc }) }))
vi.mock('@/lib/auth/get-caller-profile', () => ({
  getCallerProfile: (...args: unknown[]) => m.getCallerProfile(...args),
}))
vi.mock('@/lib/queries/my-courses', () => ({ getMyCourses: async () => [] }))

const user = { id: 'user-1', email: 'ada@example.com' }
const toIdentity = { digest: expect.stringContaining(';/identity;') }
const FORWARDED = 'x-middleware-request-'

async function proxyResponse(pathname: string, extra: Record<string, string> = {}) {
  const request = new NextRequest(new URL(pathname, 'http://localhost:3000'), { headers: extra })
  request.cookies.set(CONSENT_COOKIE, 'v1.0:v1.1:user-1')
  return await proxy(request)
}

/** Names of the forwarded request headers whose value is `value`. */
function forwardedWith(response: Response, value: string): string[] {
  return [...response.headers]
    .filter(([name, v]) => name.startsWith(FORWARDED) && v === value)
    .map(([name]) => name.slice(FORWARDED.length))
}

/** The request headers that the page receives. */
function headersForPage(response: Response): Headers {
  const names = response.headers.get('x-middleware-override-headers')?.split(',') ?? []
  return new Headers(
    names.map((name) => [name, response.headers.get(FORWARDED + name) ?? ''] as [string, string]),
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-test-key')
  m.verifySessionUser.mockImplementation(async () => {
    // The real client writes the refreshed sign-in cookies while it verifies the user.
    ;(m.cookieMethods as unknown as CookieMethods).setAll([
      { name: 'sb-token', value: 'refreshed', options: { path: '/' } },
    ])
    return { id: 'user-1', email: null }
  })
  m.getCallerProfile.mockResolvedValue({
    data: {
      full_name: 'Ada',
      email: user.email,
      role: 'student',
      date_of_birth_confirmed_at: null,
    },
    error: null,
  })
  m.rpc.mockResolvedValue({ data: 'step', error: null })
})

describe('the path of the request on its way to the page', () => {
  it('is forwarded', async () => {
    const response = await proxyResponse('/app/quiz/session/abc')

    expect(forwardedWith(response, '/app/quiz/session/abc')).toHaveLength(1)
  })

  it('leaves the refreshed sign-in cookies on the response', async () => {
    const response = await proxyResponse('/app/quiz/session/abc')

    expect(response.headers.get('set-cookie')).toContain('sb-token=refreshed')
    expect(headersForPage(response).get('cookie')).toContain(CONSENT_COOKIE)
  })

  it('replaces a value that the client sends', async () => {
    const [name = ''] = forwardedWith(await proxyResponse('/app/settings'), '/app/settings')
    expect(name).not.toBe('')

    const response = await proxyResponse('/app/settings', { [name]: '/app/quiz/session/abc' })

    expect(headersForPage(response).get(name)).toBe('/app/settings')
  })
})

describe('the identity step and a running session', () => {
  it('does not take a student away from a running session', async () => {
    m.pageHeaders = headersForPage(await proxyResponse('/app/quiz/session/abc'))

    await expect(loadShellUser(user)).resolves.toMatchObject({ userRole: 'student' })
  })

  it('sends the student to the step from another page', async () => {
    m.pageHeaders = headersForPage(await proxyResponse('/app/dashboard'))

    await expect(loadShellUser(user)).rejects.toMatchObject(toIdentity)
  })

  it('sends the student to the step when no path arrives', async () => {
    m.pageHeaders = new Headers()

    await expect(loadShellUser(user)).rejects.toMatchObject(toIdentity)
  })
})

describe('the requested page and the identity step', () => {
  const sendsTo = (address: string) => ({ digest: expect.stringContaining(`;${address};`) })
  const withPage = '/identity?next=%2Fapp%2Finternal-exam'

  it('names the requested page in the address of the step, without its query', async () => {
    m.pageHeaders = headersForPage(await proxyResponse('/app/dashboard'))
    await expect(loadShellUser(user)).rejects.toMatchObject(sendsTo('/identity'))

    m.pageHeaders = new Headers({ [REQUEST_PATH_HEADER]: '' })
    await expect(loadShellUser(user)).rejects.toMatchObject(sendsTo('/identity'))

    m.pageHeaders = new Headers()
    await expect(loadShellUser(user)).rejects.toMatchObject(sendsTo('/identity'))

    m.pageHeaders = headersForPage(await proxyResponse('/app/quiz/session/abc'))
    await expect(loadShellUser(user)).resolves.toMatchObject({ userRole: 'student' })

    m.pageHeaders = headersForPage(await proxyResponse('/app/internal-exam?tab=results'))
    expect(m.pageHeaders.get(REQUEST_PATH_HEADER)).toBe('/app/internal-exam')
    await expect(loadShellUser(user)).rejects.toMatchObject(sendsTo(withPage))
  })
})
