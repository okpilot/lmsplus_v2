import { afterEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'

describe('GET /api/version', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('returns the deployment id from the environment', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_ID', 'dpl_abc')
    const res = GET()
    expect(await res.json()).toMatchObject({ version: 'dpl_abc' })
  })

  it('returns a null version when no deployment id is set', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_ID', undefined)
    const res = GET()
    expect(await res.json()).toMatchObject({ version: null })
  })

  it('returns the time of the server in ms', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-01T12:00:00.000Z'))
    vi.stubEnv('VERCEL_DEPLOYMENT_ID', 'dpl_abc')
    expect(await GET().json()).toEqual({ version: 'dpl_abc', now: 1_790_856_000_000 })
  })

  it('disables caching of the response', () => {
    expect(GET().headers.get('Cache-Control')).toBe('no-store')
  })
})
