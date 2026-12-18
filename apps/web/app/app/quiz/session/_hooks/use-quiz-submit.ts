import type { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { QuizMode as DbQuizMode } from '@/lib/constants/exam-modes'
import type { DraftAnswer } from '../../types'
import type { SendResult } from '../_utils/progress-sync-saves'
import {
  buildHandleDiscard,
  buildHandleSave,
  buildHandleSubmit,
  NAV_FALLBACK_MS,
  type QuizPendingAction,
  type SubmitGate,
} from './quiz-submit-handlers'

type AppRouterInstance = ReturnType<typeof useRouter>

export type { QuizPendingAction }
export { NAV_FALLBACK_MS }

/**
 * The submit flags in refs, so the exam's read-backs can see them without a render:
 * `submitted` (terminal success flag), `inFlight` (a synchronous one-shot re-entry guard for
 * handleSubmit, multi-source: timer/click/keyboard; separate from `submitted` so a failed submit
 * releases the lock for retry; the reset logic lives in `buildSharedFor`), `busy` (an action shows
 * as in flight) and `timeUp` (the timer submit started).
 */
export function useSubmitGate(): SubmitGate {
  const submitted = useRef(false)
  const inFlight = useRef(false)
  const busy = useRef(false)
  const timeUp = useRef(false)
  return {
    submitted,
    inFlight,
    busy,
    timeUp,
    blocked: () => submitted.current || inFlight.current || busy.current || timeUp.current,
  }
}

export function useQuizSubmit(opts: {
  userId: string
  sessionId: string
  answersRef: React.RefObject<Map<string, DraftAnswer>>
  router: AppRouterInstance
  isExam?: boolean
  examMode?: DbQuizMode
  /** The exam pipeline's gate; the hook makes its own when absent. */
  gate?: SubmitGate
  unknownIds?: () => ReadonlySet<string>
  hasUncertain?: (questionId: string) => boolean
  onSent?: (questionId: string, draft: Omit<DraftAnswer, 'responseTimeMs'>, seq: number) => void
  onThrown?: (questionId: string, seq: number) => void
  onEnd?: (questionId: string, result: SendResult) => void
  onSkipped?: (questionId: string, seq: number) => Promise<unknown>
}) {
  const ownGate = useSubmitGate()
  const gate = opts.gate ?? ownGate
  const { submitted, inFlight } = gate
  const navFallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [showFinishDialog, setShowFinishDialog] = useState(false)
  // A single discriminator drives both per-button spinners and derived `submitting`.
  const [pendingAction, setPendingAction] = useState<QuizPendingAction>(null)
  const submitting = pendingAction !== null
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    return () => {
      if (navFallbackTimer.current) clearTimeout(navFallbackTimer.current)
    }
  }, [])

  // `shared` carries every opts field plus the local setters/refs — each builder below
  // structurally picks only the subset it declares (excess fields are harmless).
  const shared = { ...opts, gate, setPendingAction, setError, submitted, inFlight }
  const handleSubmit = buildHandleSubmit({ ...shared, navFallbackTimer, setShowFinishDialog })
  const handleSave = buildHandleSave(shared)
  const handleDiscard = buildHandleDiscard(shared)

  return {
    submitted,
    showFinishDialog,
    setShowFinishDialog,
    submitting,
    pendingAction,
    error,
    clearError: () => setError(null),
    handleSubmit,
    handleSave,
    handleDiscard,
  }
}
