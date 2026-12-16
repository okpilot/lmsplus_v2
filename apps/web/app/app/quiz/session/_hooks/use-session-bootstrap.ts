import { useRouter } from 'next/navigation'
import { useCallback, useEffect } from 'react'
import { clearSessionHandoff, type SessionData } from '../_utils/quiz-session-handoff'
import {
  applyInitialLoad,
  dropCachedSession,
  loadDiscoverySession,
  readBootstrapSession,
} from './session-bootstrap-load'
import { useBootstrapState } from './use-bootstrap-state'

export type BootstrapState = ReturnType<typeof useSessionBootstrap>

function load(
  data: SessionData,
  userId: string,
  setters: ReturnType<typeof useBootstrapState>['setters'],
) {
  loadDiscoverySession(data, userId)
    .then((r) => applyInitialLoad(r, userId, setters))
    // Error-path net: a throwing setter must not strand the skeleton.
    .catch(() => setters.setError('Failed to load questions. Please try again.'))
}

/** Serves Discovery only; any other handoff, or none, goes back to the quiz hub. */
export function useSessionBootstrap(userId: string) {
  const router = useRouter()
  const { state, setters } = useBootstrapState()
  const { questions } = state

  useEffect(() => {
    if (questions) dropCachedSession(userId)
  }, [questions, userId])

  useEffect(() => {
    const data = readBootstrapSession(userId)
    if (data?.mode !== 'discovery') {
      clearSessionHandoff(userId)
      dropCachedSession(userId)
      router.replace('/app/quiz')
      return
    }
    setters.setSession(data)
    // Prefetched or fetched; QuizSession mounts once, after questions and flags settle.
    load(data, userId, setters)
  }, [router, userId, setters])

  const { session } = state
  const retry = useCallback(() => {
    if (!session) return
    setters.setError(null)
    load(session, userId, setters)
  }, [session, userId, setters])

  return { ...state, retry }
}
