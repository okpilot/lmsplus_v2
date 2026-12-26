// Setup of the app-layer integration tests. `createServerSupabaseClient()` runs for real on the
// local Postgres; only the Next modules around it are mocked:
// - `next/headers`: `cookies()` is an in-memory jar. `signInAs` (harness.ts) puts a real session in
//   it, and each later client reads it and runs with real RLS.
// - `next/cache` and `next/navigation`: `revalidatePath` and `redirect` do not work outside Next.
//
// The jar is on `globalThis`, because vi.mock factories are hoisted above the imports.
import { beforeEach, vi } from 'vitest'

type CookieJar = Map<string, string>

function integrationCookieJar(): CookieJar {
  const g = globalThis as unknown as { __integrationCookieJar?: CookieJar }
  g.__integrationCookieJar ??= new Map()
  return g.__integrationCookieJar
}

vi.mock('next/headers', () => ({
  cookies: async () => {
    const jar = integrationCookieJar()
    return {
      getAll: () => Array.from(jar.entries()).map(([name, value]) => ({ name, value })),
      // Real next/headers cookies().set is (name, value, options); @supabase/ssr passes
      // the 3rd arg. The in-memory jar has no use for cookie options, so accept + ignore it.
      set: (name: string, value: string, _options?: unknown) => {
        jar.set(name, value)
      },
      delete: (name: string) => {
        jar.delete(name)
      },
      get: (name: string) => {
        const value = jar.get(name)
        return value === undefined ? undefined : { name, value }
      },
    }
  },
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}))

vi.mock('next/navigation', async () => ({
  ...(await vi.importActual<typeof import('next/navigation')>('next/navigation')),
  // Next signals navigation by throwing; mirror that so a test can assert on it.
  redirect: (url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT:${url}`), {
      digest: `NEXT_REDIRECT;replace;${url};307;`,
    })
  },
  notFound: () => {
    throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' })
  },
}))

// Fresh jar before every test — no auth session bleeds between tests.
beforeEach(() => {
  ;(globalThis as unknown as { __integrationCookieJar?: CookieJar }).__integrationCookieJar =
    new Map()
})
