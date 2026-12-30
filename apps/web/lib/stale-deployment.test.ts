import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isStaleDeploymentError, reloadOnceForStaleDeployment } from './stale-deployment'

describe('isStaleDeploymentError', () => {
  it('recognises a ChunkLoadError by name', () => {
    const error = new Error('boom')
    error.name = 'ChunkLoadError'
    expect(isStaleDeploymentError(error)).toBe(true)
  })

  it.each([
    'Module factory is not available',
    'Loading chunk 123 failed.',
    'Failed to load chunk /_next/static/x.js',
    'Failed to fetch dynamically imported module: https://x/y.js',
    'Importing a module script failed.',
  ])('recognises the message "%s"', (message) => {
    expect(isStaleDeploymentError(new Error(message))).toBe(true)
  })

  it('rejects unrelated errors', () => {
    expect(isStaleDeploymentError(new Error('Something broke'))).toBe(false)
  })

  it('rejects non-object values', () => {
    expect(isStaleDeploymentError('Loading chunk 1 failed')).toBe(false)
    expect(isStaleDeploymentError(null)).toBe(false)
    expect(isStaleDeploymentError(undefined)).toBe(false)
  })

  it('rejects objects without a string message', () => {
    expect(isStaleDeploymentError({ message: 5 })).toBe(false)
  })
})

describe('reloadOnceForStaleDeployment', () => {
  const reload = vi.fn()
  const KEY = 'lmsplus:stale-reload-at'

  function setLocation(pathname: string) {
    vi.stubGlobal('location', { pathname, reload })
  }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.stubEnv('NEXT_DEPLOYMENT_ID', 'dpl_A')
    sessionStorage.clear()
    setLocation('/app/dashboard')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('reloads on the first stale error and records the build of the page', () => {
    expect(reloadOnceForStaleDeployment()).toBe(true)
    expect(reload).toHaveBeenCalledOnce()
    expect(sessionStorage.getItem(KEY)).toBe('dpl_A')
  })

  it('does not reload a second time for the same build, also after more than a minute', () => {
    reloadOnceForStaleDeployment()
    expect(reloadOnceForStaleDeployment()).toBe(false)
    vi.advanceTimersByTime(61_000)
    expect(reloadOnceForStaleDeployment()).toBe(false)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('reloads again when the page runs another build', () => {
    reloadOnceForStaleDeployment()
    vi.stubEnv('NEXT_DEPLOYMENT_ID', 'dpl_B')
    expect(reloadOnceForStaleDeployment()).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
    expect(sessionStorage.getItem(KEY)).toBe('dpl_B')
  })

  it('allows one reload when the tab holds a time that the older version recorded', () => {
    vi.setSystemTime(1_798_588_801_000)
    sessionStorage.setItem(KEY, '1798588800000')
    expect(reloadOnceForStaleDeployment()).toBe(true)
    expect(reloadOnceForStaleDeployment()).toBe(false)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('reloads only once in a tab when the page has no build id', () => {
    vi.stubEnv('NEXT_DEPLOYMENT_ID', '')
    expect(reloadOnceForStaleDeployment()).toBe(true)
    vi.advanceTimersByTime(61_000)
    expect(reloadOnceForStaleDeployment()).toBe(false)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('never reloads on a live quiz session page', () => {
    setLocation('/app/quiz/session/abc')
    expect(reloadOnceForStaleDeployment()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it.each(['getItem', 'setItem'] as const)(
    'does not reload when session storage refuses %s',
    (method) => {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error('denied')
      })
      expect(reloadOnceForStaleDeployment()).toBe(false)
      expect(reload).not.toHaveBeenCalled()
    },
  )

  it('does not reload while the browser is offline', () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    expect(reloadOnceForStaleDeployment()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(KEY)).toBeNull()
  })
})
