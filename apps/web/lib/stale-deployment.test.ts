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

  // The time since the page loaded, on the stopwatch of the page.
  function pageAge(ms: number) {
    vi.spyOn(performance, 'now').mockReturnValue(ms)
  }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv('NEXT_DEPLOYMENT_ID', 'dpl_A')
    sessionStorage.clear()
    setLocation('/app/dashboard')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reloads on the first stale error, also on a young page, and marks the tab', () => {
    pageAge(1_000)
    expect(reloadOnceForStaleDeployment()).toBe(true)
    expect(reload).toHaveBeenCalledOnce()
    expect(sessionStorage.getItem(KEY)).toBe('1')
  })

  it('does not reload a marked tab while its page is younger than a minute, also on another build', () => {
    pageAge(1_000)
    reloadOnceForStaleDeployment()
    vi.stubEnv('NEXT_DEPLOYMENT_ID', 'dpl_B')
    pageAge(59_999)
    expect(reloadOnceForStaleDeployment()).toBe(false)
    expect(reload).toHaveBeenCalledOnce()
  })

  it.each([60_000, 3_600_000])(
    'reloads a marked tab again on the same build when its page is %i ms old',
    (age) => {
      pageAge(1_000)
      reloadOnceForStaleDeployment()
      pageAge(age)
      expect(reloadOnceForStaleDeployment()).toBe(true)
      expect(reload).toHaveBeenCalledTimes(2)
    },
  )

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
