'use client'

import { useCallback, useRef, useState } from 'react'
import { toggleFlag } from '../../actions/flag'
import { withReconnect } from '../_utils/with-reconnect'

/** The seed is a snapshot: a flag from another device shows after the session mounts again. */
export function useFlaggedQuestions(initialFlaggedIds: readonly string[]) {
  const [flaggedIds, setFlaggedIds] = useState<Set<string>>(() => new Set(initialFlaggedIds))
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set())
  // A ref, because state is stale for a second click in the same tick.
  const pendingRef = useRef<Set<string>>(new Set())
  // Mirror of flaggedIds so the desired state is read at click time, not from a stale closure.
  const flaggedRef = useRef<Set<string>>(flaggedIds)

  const toggle = useCallback(async (questionId: string) => {
    if (pendingRef.current.has(questionId)) return false
    pendingRef.current.add(questionId)
    setPendingIds((prev) => new Set(prev).add(questionId))
    try {
      // Sends the desired state, not a toggle: the queue may resend a call that already landed.
      const desired = !flaggedRef.current.has(questionId)
      const result = await withReconnect(() => toggleFlag({ questionId, flagged: desired }))
      if (result.success) {
        const next = new Set(flaggedRef.current)
        if (result.flagged) next.add(questionId)
        else next.delete(questionId)
        flaggedRef.current = next
        setFlaggedIds(next)
      }
      return result.success
    } catch (err) {
      // The Server Action can reject on a transient network failure. Swallow it
      // here so the click handler never produces an unhandled rejection; the flag
      // simply stays unchanged and the user can retry.
      console.error('[useFlaggedQuestions] toggle failed:', err)
      return false
    } finally {
      pendingRef.current.delete(questionId)
      setPendingIds((prev) => {
        const next = new Set(prev)
        next.delete(questionId)
        return next
      })
    }
  }, [])

  const isFlagged = useCallback((questionId: string) => flaggedIds.has(questionId), [flaggedIds])
  const isToggling = useCallback((questionId: string) => pendingIds.has(questionId), [pendingIds])

  return { flaggedIds, isFlagged, toggleFlag: toggle, isToggling }
}
