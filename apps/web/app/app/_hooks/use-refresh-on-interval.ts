import { useRouter } from 'next/navigation'
import { useEffect, useRef, useTransition } from 'react'

/** Re-renders the server tree every `ms` while enabled; ticks are skipped when the tab is hidden or a refresh is pending. */
export function useRefreshOnInterval(ms: number, enabled = true) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const pending = useRef(false)

  useEffect(() => {
    pending.current = isPending
  }, [isPending])

  useEffect(() => {
    if (!enabled) return
    const id = setInterval(() => {
      if (document.hidden || pending.current) return
      startTransition(() => router.refresh())
    }, ms)
    return () => clearInterval(id)
  }, [ms, enabled, router])
}
