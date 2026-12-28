import { useRouter } from 'next/navigation'
import { useMemo } from 'react'
import type { QuizStateOpts } from '../../session-types'
import { unsentKey } from '../_utils/unsent-answers-clear'
import { checkSender, saveSender } from './answer-senders'
import { assembleQuizState } from './quiz-state-assembly'
import { useAnswerEngine } from './use-answer-engine'
import { useProgressSync } from './use-progress-sync'
import { useQuizSubmit } from './use-quiz-submit'

export type QuizState = ReturnType<typeof useQuizState>

export function useQuizState(opts: QuizStateOpts) {
  const { userId, sessionId, examMode } = opts
  const isExam = opts.mode === 'exam'
  const router = useRouter()
  const sync = useProgressSync(opts)
  const { nav } = sync
  const question = opts.questions[nav.currentIndex]
  const questionId = question?.id ?? ''
  const questionIds = useMemo(() => opts.questions.map((q) => q.id), [opts.questions])

  const engine = useAnswerEngine({
    questionId,
    questionIds,
    storageKey: opts.mode === 'discovery' ? undefined : unsentKey(userId, sessionId),
    visitStartedAt: nav.answerStartTime,
    sender: isExam ? saveSender(sync.saveAnswer) : checkSender(sessionId),
    initialAnswers: opts.initialAnswers,
    // No answer key during an exam (R-ASSESS-04).
    initialFeedback: isExam ? undefined : opts.initialFeedback,
  })
  const submit = useQuizSubmit({
    userId,
    sessionId,
    storeRef: engine.storeRef,
    sendRefused: engine.sendRefused,
    router,
    isExam,
    examMode,
    confirmTimeOver: opts.confirmTimeOver,
  })
  const clearErrorsBefore = (move: (n: number) => void) => (n: number) => {
    if (!isExam) submit.clearError()
    move(n)
  }

  return assembleQuizState({
    nav,
    question,
    questionId,
    questionIds,
    pinnedQuestions: sync.pinnedQuestions,
    togglePin: () => sync.togglePin(questionId),
    saveError: sync.saveError,
    p: {
      ...engine,
      ...submit,
      navigateTo: clearErrorsBefore(nav.navigateTo),
      navigate: clearErrorsBefore(nav.navigate),
    },
    isExam,
    isDiscovery: opts.mode === 'discovery',
    examMode,
  })
}
