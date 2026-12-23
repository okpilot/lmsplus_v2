import { afterEach, describe, expect, it, vi } from 'vitest'
import integrationConfig from '../../vitest.integration.config'
import { requireLocalDatabase, setup } from './require-local-database'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('requireLocalDatabase', () => {
  it.each(['http://localhost:54321', 'http://127.0.0.1:54321', 'http://[::1]:54321'])(
    'accepts the local address %s',
    (url) => {
      expect(() => requireLocalDatabase(url)).not.toThrow()
    },
  )

  it.each([
    ['a hosted address', 'https://abcd1234.supabase.co'],
    ['a host that starts with localhost', 'http://localhost.example.com'],
    ['another loopback address', 'http://127.0.0.10'],
    ['an address without a scheme', 'localhost:54321'],
    ['an empty text', ''],
    ['undefined', undefined],
  ])('throws for %s', (_label, url) => {
    expect(() => requireLocalDatabase(url)).toThrow()
  })

  it('names the variable and the host and never the user, password or path', () => {
    let message = ''
    try {
      requireLocalDatabase('https://user:secret@abcd1234.supabase.co/path?x=1')
    } catch (e) {
      message = e instanceof Error ? e.message : String(e)
    }
    expect(message).toContain('NEXT_PUBLIC_SUPABASE_URL')
    expect(message).toContain('abcd1234.supabase.co')
    expect(message).not.toContain('user')
    expect(message).not.toContain('secret')
    expect(message).not.toContain('path')
  })
})

describe('setup', () => {
  it('throws when NEXT_PUBLIC_SUPABASE_URL has a remote address', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abcd1234.supabase.co')
    expect(() => setup()).toThrow()
  })

  it('passes when NEXT_PUBLIC_SUPABASE_URL has a local address', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321')
    expect(() => setup()).not.toThrow()
  })
})

describe('vitest.integration.config.ts', () => {
  it('runs require-local-database.ts as the global setup', () => {
    const globalSetup = integrationConfig.test?.globalSetup
    const list = Array.isArray(globalSetup) ? globalSetup : [globalSetup]
    expect(list.some((p) => typeof p === 'string' && p.endsWith('require-local-database.ts'))).toBe(
      true,
    )
  })
})
