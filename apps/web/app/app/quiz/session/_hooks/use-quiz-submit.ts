import type { useRouter } from 'next/navigation'
import { type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'
import type { QuizMode as DbQuizMode } from '@/lib/constants/exam-modes'
import type { ConfirmTimeOver } from '../../session-types'
import {
  buildHandleDiscard,
  buildHandleSave,
  buildHandleSubmit,
  NAV_FALLBACK_MS,
  type QuizPendingAction,
} from './quiz-submit-handlers'
import type { AnswerStore } from './use-answer-engine'

type AppRouterInstance = ReturnType<typeof useRouter>

export type { QuizPendingAction }
export { NAV_FALLBACK_MS }

export function useQuizSubmit(opts: {
  userId: string
  sessionId: string
  storeRef: React.RefObject<AnswerStore>
  sendRefused?: () => void
  router: AppRouterInstance
  isExam?: boolean
  examMode?: DbQuizMode
  confirmTimeOver?: ConfirmTimeOver
}) {
  const submitted = useRef(false)
  // Synchronous one-shot re-entry guard for handleSubmit (multi-source: timer/click/keyboard).
  // Separate from `submitted` (terminal success flag) so a failed submit releases the lock for
  // retry — the two-ref reset logic lives in `buildSharedFor` (quiz-submit-handlers.ts).
  const inFlight = useRef(false)
  const navFallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [showFinishDialog, setShowDialog] = useState(false)
  // A single discriminator drives both per-button spinners and derived `submitting`.
  const [pendingAction, setPendingAction] = useState<QuizPendingAction>(null)
  const submitting = pendingAction !== null
  const [error, setError] = useState<string | null>(null)
  // Not in `error`: an exam shows that one at each question.
  const [stopped, setStopped] = useState(false)

  const setShowFinishDialog = useCallback((next: SetStateAction<boolean>) => {
    if (next === false) {
      setStopped(false)
      setError(null)
    }
    setShowDialog(next)
  }, [])

  useEffect(() => {
    return () => {
      if (navFallbackTimer.current) clearTimeout(navFallbackTimer.current)
    }
  }, [])

  // `shared` carries every opts field plus the local setters/refs — each builder below
  // structurally picks only the subset it declares (excess fields are harmless).
  const shared = { ...opts, setPendingAction, setError, setStopped, submitted, inFlight }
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
    stopped,
    clearError: () => setError(null),
    handleSubmit,
    handleSave,
    handleDiscard,
  }
}
