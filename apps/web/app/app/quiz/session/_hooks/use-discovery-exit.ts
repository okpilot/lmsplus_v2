'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { withTimeout } from '@/lib/utils/with-timeout'
import { endDiscovery } from '../../actions/end-discovery'
import { markRunnerExiting } from '../_utils/runner-exit'
import { NAV_FALLBACK_MS } from './quiz-submit-handlers'

export const DISCOVERY_EXIT_TIMEOUT_MS = 3000

/**
 * `exit` waits DISCOVERY_EXIT_TIMEOUT_MS at most and ignores a failure, so a request that hangs cannot
 * hold the student. It uses `replace`, because the handoff is gone and Back must not open the session
 * again. The ref is never reset: the exit is final, and a second click must do nothing.
 */
export function useDiscoveryExit() {
  const router = useRouter()
  const exitingRef = useRef(false)
  const [leaving, setLeaving] = useState(false)
  const fallbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimeout(fallbackTimer.current)
    }
  }, [])
  const exit = useCallback(async () => {
    if (exitingRef.current) return
    exitingRef.current = true
    setLeaving(true)
    await withTimeout(
      endDiscovery().catch(() => undefined),
      DISCOVERY_EXIT_TIMEOUT_MS,
      undefined,
    )
    if (!mountedRef.current) return
    markRunnerExiting()
    router.replace('/app/quiz')
    fallbackTimer.current = setTimeout(() => window.location.assign('/app/quiz'), NAV_FALLBACK_MS)
  }, [router])
  return { exit, leaving }
}
