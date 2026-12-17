import type { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { QuizMode as DbQuizMode } from '@/lib/constants/exam-modes'
import type { DraftAnswer } from '../../types'
import {
  buildHandleDiscard,
  buildHandleSave,
  buildHandleSubmit,
  NAV_FALLBACK_MS,
  type QuizPendingAction,
} from './quiz-submit-handlers'

type AppRouterInstance = ReturnType<typeof useRouter>

export type { QuizPendingAction }
export { NAV_FALLBACK_MS }

export function useQuizSubmit(opts: {
  userId: string
  sessionId: string
  answersRef: React.RefObject<Map<string, DraftAnswer>>
  router: AppRouterInstance
  isExam?: boolean
  examMode?: DbQuizMode
  onRejected?: (questionId: string, reason?: string) => void
  onUnknown?: (questionId: string, reason?: string) => void
  onSaved?: (questionId: string) => void
  onSkipped?: (questionId: string) => Promise<unknown>
}) {
  const submitted = useRef(false)
  // Synchronous one-shot re-entry guard for handleSubmit (multi-source: timer/click/keyboard).
  // Separate from `submitted` (terminal success flag) so a failed submit releases the lock for
  // retry — the two-ref reset logic lives in `buildSharedFor` (quiz-submit-handlers.ts).
  const inFlight = useRef(false)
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
  const shared = { ...opts, setPendingAction, setError, submitted, inFlight }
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
