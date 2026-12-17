'use client'

import { useMemo } from 'react'
import type { QuestionTab } from '../../_components/question-tabs'
import type { AnswerFeedback, DraftAnswer } from '../../types'
import { useUnconfirmedPicks } from './use-unconfirmed-picks'

type FeedbackMapInput = Map<string, AnswerFeedback>

type UseQuizUIOptions = {
  feedback: FeedbackMapInput
  currentIndex: number
  activeTab?: QuestionTab
  /** Moves when an answer change opens or is kept; the pick starts over. */
  changeCount?: number
  /** The change of the current question is open. */
  changing?: boolean
  questionId?: string
  answers?: ReadonlyMap<string, DraftAnswer>
  isExam?: boolean
  questionIds?: readonly string[]
  /** Exam: the server's message for each question whose last save it refused. */
  refused?: ReadonlyMap<string, string>
}

const NO_ANSWERS: ReadonlyMap<string, DraftAnswer> = new Map()
const NO_IDS: readonly string[] = []
const NO_REFUSED: ReadonlyMap<string, string> = new Map()

export function useQuizUI(o: UseQuizUIOptions) {
  const { feedback, questionId = '', answers = NO_ANSWERS, isExam = false } = o
  const feedbackMap = useMemo(() => {
    const map = new Map<string, { isCorrect: boolean }>()
    for (const [qId, fb] of feedback) map.set(qId, { isCorrect: fb.isCorrect })
    return map
  }, [feedback])
  const { select, ...picks } = useUnconfirmedPicks({
    ...o,
    questionId,
    answers,
    isExam,
    questionIds: o.questionIds ?? NO_IDS,
    changeCount: o.changeCount ?? 0,
    changing: o.changing ?? false,
    refused: o.refused ?? NO_REFUSED,
  })
  return { feedbackMap, handleSelectionChange: select, ...picks }
}
