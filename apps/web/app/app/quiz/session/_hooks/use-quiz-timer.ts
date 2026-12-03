'use client'

import { type Dispatch, type SetStateAction, useCallback, useRef, useState } from 'react'
import { parseStartedAt } from '../_utils/parse-started-at'

/**
 * Owns the exam timer start and the auto-submit on expiry, re-armed by an extension. Returns the
 * (stable) timer start, whether time has expired, and the expiry handler that
 * opens the finish dialog once per effective limit. Extracted from QuizSession to keep that
 * component within its size budget.
 */
// biome-ignore lint/complexity/useMaxParams: four domain roles (session start, dialog setter, effective limit, submitting state); options-object split deferred (#1606)
export function useQuizTimer(
  startedAt: string | undefined,
  setShowFinishDialog: Dispatch<SetStateAction<boolean>>,
  effectiveLimit: number,
  submitting: boolean,
) {
  const timerStartRef = useRef(parseStartedAt(startedAt))
  // Effective limit the expiry last fired for; an extension changes it and re-arms the expiry.
  const firedForLimitRef = useRef<number | null>(null)
  const [timeExpired, setTimeExpired] = useState(false)
  const [prevLimit, setPrevLimit] = useState(effectiveLimit)
  if (prevLimit !== effectiveLimit) {
    setPrevLimit(effectiveLimit)
    // A raised limit that is still in the past leaves the expired dialog open.
    const raisedIntoFuture = timerStartRef.current + effectiveLimit * 1000 > Date.now()
    if (effectiveLimit > prevLimit && timeExpired && !submitting && raisedIntoFuture) {
      setTimeExpired(false)
      setShowFinishDialog(false)
    }
  }

  const handleTimeExpired = useCallback(() => {
    if (firedForLimitRef.current === effectiveLimit || timeExpired) return
    firedForLimitRef.current = effectiveLimit
    setTimeExpired(true)
    setShowFinishDialog(true)
  }, [effectiveLimit, timeExpired, setShowFinishDialog])

  return { timerStart: timerStartRef.current, timeExpired, handleTimeExpired }
}
