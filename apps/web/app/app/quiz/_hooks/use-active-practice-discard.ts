'use client'

import { useCallback, useRef, useState } from 'react'
import { discardQuizAndRefresh } from '../actions/discard-and-refresh'
import { clearActiveSessionIfCurrent } from '../session/_utils/quiz-session-storage'

export type UseActivePracticeDiscard = {
  discard: () => Promise<void>
  loading: boolean
  error: string | null
  discarded: boolean
  clearError: () => void
}

export function useActivePracticeDiscard(
  sessionId: string,
  userId: string,
): UseActivePracticeDiscard {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [discarded, setDiscarded] = useState(false)
  // A ref, because state is async: two clicks in the same tick would both pass.
  const discardingRef = useRef(false)

  const clearError = useCallback(() => setError(null), [])

  const discard = useCallback(async () => {
    if (discardingRef.current) return
    discardingRef.current = true
    setLoading(true)
    setError(null)
    // No code writes this entry now: this removes one from an older version of the app.
    clearActiveSessionIfCurrent(userId, sessionId)
    try {
      const result = await discardQuizAndRefresh({ sessionId })
      if (result.success) {
        setDiscarded(true)
        return
      }
      setError(result.error ?? 'Failed to discard. Please try again.')
      discardingRef.current = false
    } catch {
      setError('Server unavailable. Please try again later.')
      discardingRef.current = false
    } finally {
      setLoading(false)
    }
  }, [sessionId, userId])

  return { discard, loading, error, discarded, clearError }
}
