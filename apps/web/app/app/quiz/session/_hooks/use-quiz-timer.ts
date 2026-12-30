'use client'

import { type Dispatch, type SetStateAction, useCallback, useRef, useState } from 'react'
import { serverNow, useServerAnswer, useServerTimeReached } from '@/lib/server-clock'
import { parseStartedAt } from '../_utils/parse-started-at'

/**
 * Owns the exam timer start and the auto-submit on expiry, re-armed by an extension. Returns the
 * (stable) timer start, whether time has expired, whether the time is over on the running clock
 * (also without an answer of the server), and the expiry handler that opens the finish dialog once
 * per effective limit. A session without a start gets the first time of the server after the mount.
 */
// biome-ignore lint/complexity/useMaxParams: four domain roles (session start, dialog setter, effective limit, submitting state); options-object split deferred (#1619)
export function useQuizTimer(
  startedAt: string | undefined,
  setShowFinishDialog: Dispatch<SetStateAction<boolean>>,
  effectiveLimit: number,
  submitting: boolean,
) {
  const [timerStart, setTimerStart] = useState(() => parseStartedAt(startedAt))
  const serverAnswer = useServerAnswer()
  const [answerAtMount] = useState(serverAnswer)
  if (timerStart === null && serverAnswer !== answerAtMount) setTimerStart(serverNow())
  // Effective limit the expiry last fired for; an extension changes it and re-arms the expiry.
  const firedForLimitRef = useRef<number | null>(null)
  const [timeExpired, setTimeExpired] = useState(false)
  const [prevLimit, setPrevLimit] = useState(effectiveLimit)
  if (prevLimit !== effectiveLimit && !submitting) {
    setPrevLimit(effectiveLimit)
    // A raised limit that is still in the past leaves the expired dialog open.
    const now = serverNow()
    const raisedIntoFuture =
      timerStart !== null && now !== null && timerStart + effectiveLimit * 1000 > now
    if (effectiveLimit > prevLimit && timeExpired && raisedIntoFuture) {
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

  // Only an exam has a limit.
  const endMs =
    timerStart === null || effectiveLimit <= 0 ? null : timerStart + effectiveLimit * 1000
  const endReached = useServerTimeReached(endMs)

  return { timerStart, timeExpired, timeOver: timeExpired || endReached, handleTimeExpired }
}
