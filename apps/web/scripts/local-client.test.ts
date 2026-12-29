// @vitest-environment node
import { createClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLocalClient } from './local-client'

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }))
vi.mock('dotenv', () => ({ config: vi.fn() }))

const KEY = 'service-role-key-abc123'
const ORIG_ARGV = process.argv

beforeEach(() => {
  vi.mocked(createClient).mockClear()
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', KEY)
})
afterEach(() => {
  process.argv = ORIG_ARGV
  vi.unstubAllEnvs()
})

describe('createLocalClient', () => {
  it.each([
    ['no switch', []],
    ['--force-remote', ['--force-remote']],
  ])('refuses a remote address with %s and names only the host', (_name, args) => {
    process.argv = ['node', 'seed', ...args]
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abcd1234.supabase.co')
    expect(() => createLocalClient()).toThrow(
      /^Refusing non-local Supabase URL: abcd1234\.supabase\.co$/,
    )
    expect(createClient).not.toHaveBeenCalled()
  })

  it('refuses to start without a key', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '')
    expect(() => createLocalClient()).toThrow('Missing SUPABASE_SERVICE_ROLE_KEY')
    expect(createClient).not.toHaveBeenCalled()
  })

  it.each(['http://localhost:54321', 'http://127.0.0.1:54321', 'http://[::1]:54321'])(
    'connects to %s with the key',
    (url) => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', url)
      createLocalClient()
      expect(createClient).toHaveBeenCalledWith(url, KEY, expect.anything())
    },
  )
})
