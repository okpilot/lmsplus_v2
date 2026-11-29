'use client'

import { useRefreshOnInterval } from '../../_hooks/use-refresh-on-interval'

export const POLL_MS = 10_000

export function LiveRefresh({ enabled = true }: Readonly<{ enabled?: boolean }>) {
  useRefreshOnInterval(POLL_MS, enabled)
  return null
}
