'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useCallback } from 'react'

/**
 * Returns a stable callback that reads the live URL (`window.location.search`)
 * at call time rather than from a React `useSearchParams()` snapshot.
 *
 * This prevents stale-snapshot races when multiple sibling components update
 * URL params in quick succession before React re-renders.
 *
 * Pass `null` as a value to delete a param.
 */
export function useUpdateSearchParams() {
  const router = useRouter()
  const pathname = usePathname()

  return useCallback(
    (updates: Record<string, string | null>) => {
      // Safe: callback only runs in browser event handlers, never during SSR
      const params = new URLSearchParams(window.location.search)
      for (const [key, value] of Object.entries(updates)) {
        if (value === null) {
          params.delete(key)
        } else {
          params.set(key, value)
        }
      }
      const qs = params.toString()
      const url = qs ? `${pathname}?${qs}` : pathname
      // `{ _N: true }`: Next's `handlePopState` (client/components/app-router.js) reloads an entry
      // without `__NA`/`_N`, and its patched `replaceState` copies the old router tree into any
      // state lacking `_N`/`__NA`. Copying `window.history.state` would pair the new URL with the
      // old tree when a traversal lands here before the RSC commit; Next rewrites the state on commit.
      window.history.replaceState({ _N: true }, '', url)
      router.replace(url)
    },
    [router, pathname],
  )
}
