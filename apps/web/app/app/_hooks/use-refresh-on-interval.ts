import { useRouter } from 'next/navigation'
import { useEffect, useEffectEvent, useTransition } from 'react'

/** Re-renders the server tree every `ms` while enabled; ticks are skipped when the tab is hidden or a refresh is pending. */
export function useRefreshOnInterval(ms: number, enabled = true) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  const tick = useEffectEvent(() => {
    if (document.hidden || isPending) return
    startTransition(() => router.refresh())
  })

  useEffect(() => {
    if (!enabled) return
    const id = setInterval(() => tick(), ms)
    return () => clearInterval(id)
  }, [ms, enabled])
}
