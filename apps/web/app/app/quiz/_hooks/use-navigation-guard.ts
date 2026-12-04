import { useEffect } from 'react'

/**
 * Attaches a `beforeunload` handler when `shouldBlock` is true,
 * warning the user before leaving the page (tab close, refresh, URL nav).
 * `isReleased` is read at event time; when it returns true the handler stands down.
 */
export function useNavigationGuard(shouldBlock: boolean, isReleased?: () => boolean) {
  useEffect(() => {
    if (!shouldBlock) return
    function handler(e: BeforeUnloadEvent) {
      if (isReleased?.()) return
      e.preventDefault()
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [shouldBlock, isReleased])
}
