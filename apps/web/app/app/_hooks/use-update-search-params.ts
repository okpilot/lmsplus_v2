'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useCallback } from 'react'

/**
 * Returns a stable callback that changes URL params; `null` deletes a param. It reads
 * `window.location.search` at the call, not a `useSearchParams()` snapshot: a snapshot is out of
 * date when two components change params before React renders again.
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
      // `_N` makes the patched `replaceState` skip copying the old tree; without `__NA`, `handlePopState`
      // reloads this entry, so the list matches the URL. Next rewrites the state on commit.
      window.history.replaceState({ _N: true }, '', url)
      router.replace(url)
    },
    [router, pathname],
  )
}
