// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'service-role-key-abc123'
const REMOTE = 'https://abcd1234.supabase.co'

class Halt extends Error {}
class ClientReached extends Error {}

async function run(script: string, url: string, haltOnExit: boolean) {
  vi.resetModules()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', url)
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', KEY)
  vi.stubGlobal('fetch', () => {
    throw new Error('network-blocked')
  })
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => {
    if (haltOnExit) throw new Halt('exit')
  }) as never)
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  const createClient = vi.fn(() => {
    throw new ClientReached('createClient')
  })
  vi.doMock('@supabase/supabase-js', () => ({ createClient }))
  vi.doMock('node:fs', async (orig) => ({
    ...(await orig<typeof import('node:fs')>()),
    readFileSync: () => '',
  }))
  vi.doMock('dotenv', () => ({ config: () => ({}), parse: () => ({}) }))
  vi.doMock('@repo/db/enrol-students', () => ({ enrolStudent: vi.fn() }))
  const imported = import(`./${script}.ts`).then(
    () => undefined,
    (e: unknown) => e,
  )
  return { exit, errors, createClient, imported }
}

const logArgs = (errors: { mock: { calls: unknown[][] } }) =>
  errors.mock.calls.flat().map((a) => (a instanceof Error ? a.message : String(a)))

function cleanup() {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.doUnmock('@supabase/supabase-js')
  vi.doUnmock('node:fs')
  vi.doUnmock('dotenv')
  vi.doUnmock('@repo/db/enrol-students')
}

describe.each(['seed-e2e', 'seed-eval', 'dev-login', 'seed-test-user'])(
  '%s local-URL guard',
  (script) => {
    const haltOnExit = script !== 'seed-test-user'

    beforeEach(() => {
      vi.restoreAllMocks()
    })
    afterEach(cleanup)

    it('refuses a remote URL, logs the host only, and never builds a client', async () => {
      const { exit, errors, createClient, imported } = await run(script, REMOTE, haltOnExit)
      if (haltOnExit) {
        expect(await imported).toBeInstanceOf(Halt)
      } else {
        await imported
        await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
      }
      expect(exit).toHaveBeenCalledWith(1)
      expect(createClient).not.toHaveBeenCalled()
      const args = logArgs(errors)
      expect(
        args.some((a) => a.includes('Refusing')),
        'Refusing log',
      ).toBe(true)
      expect(
        args.some((a) => a.includes('abcd1234.supabase.co')),
        'host logged',
      ).toBe(true)
      for (const a of args) {
        expect(a).not.toContain(KEY)
        expect(a).not.toContain('https://')
      }
    })

    it('accepts http://127.0.0.1:54321 and reaches createClient', async () => {
      const { errors, createClient, imported } = await run(
        script,
        'http://127.0.0.1:54321',
        haltOnExit,
      )
      await imported
      await vi.waitFor(() => expect(createClient).toHaveBeenCalled())
      expect(createClient).toHaveBeenCalledWith('http://127.0.0.1:54321', KEY, expect.anything())
      expect(logArgs(errors).some((a) => a.includes('Refusing'))).toBe(false)
    })
  },
)

describe('seed-e2e accepts other local hosts', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })
  afterEach(cleanup)

  it.each(['http://localhost:54321', 'http://[::1]:54321'])('accepts %s', async (url) => {
    const { errors, createClient, imported } = await run('seed-e2e', url, true)
    await imported
    expect(createClient).toHaveBeenCalledWith(url, KEY, expect.anything())
    expect(logArgs(errors).some((a) => a.includes('Refusing'))).toBe(false)
  })
})
