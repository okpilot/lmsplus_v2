'use client'

import { useCallback, useMemo, useState } from 'react'
import type { QuestionTab } from '../../_components/question-tabs'
import type { DraftAnswer } from '../../types'
import {
  noticeKind,
  refusedNotice,
  toNumbers,
  type UnconfirmedPick,
  unconfirmedIds,
  withPick,
} from '../_utils/unconfirmed-picks'

type Opts = {
  questionId: string
  answers: ReadonlyMap<string, DraftAnswer>
  isExam: boolean
  questionIds: readonly string[]
  currentIndex: number
  activeTab?: QuestionTab
  changeCount: number
  /** The change of the current question is open: Change Answer is not on screen. */
  changing: boolean
  /** The server's message for each question whose last save it refused. */
  refused: ReadonlyMap<string, string>
}

const NO_IDS: Set<string> = new Set()

/** The notice for the question on screen: a refused save at once, an unconfirmed pick once the student was warned. */
function unconfirmedNoticeFor(o: {
  questionId: string
  isExam: boolean
  changing: boolean
  warned: ReadonlySet<string>
  picks: Map<string, UnconfirmedPick>
  answers: ReadonlyMap<string, DraftAnswer>
  refused: ReadonlyMap<string, string>
}) {
  if (!o.isExam || o.changing) return null
  const refusedKind = refusedNotice(o.questionId, o.answers, o.refused)
  if (refusedKind) return refusedKind
  return o.warned.has(o.questionId) ? noticeKind(o.questionId, o.picks, o.answers) : null
}

/** Ids and 1-based numbers of the flagged questions: picks not confirmed, and saves the server refused (listed once, as refused). */
function useFlaggedQuestions(o: {
  isExam: boolean
  picks: Map<string, UnconfirmedPick>
  answers: ReadonlyMap<string, DraftAnswer>
  refused: ReadonlyMap<string, string>
  questionIds: readonly string[]
}) {
  const { isExam, picks, answers, refused, questionIds } = o
  const refusedIds = useMemo(() => (isExam ? new Set(refused.keys()) : NO_IDS), [isExam, refused])
  const pickIds = useMemo(
    () => (isExam ? unconfirmedIds(picks, answers) : NO_IDS),
    [isExam, picks, answers],
  )
  const ids = useMemo(
    () => (refusedIds.size === 0 ? pickIds : new Set([...pickIds, ...refusedIds])),
    [pickIds, refusedIds],
  )
  const numbers = useMemo(
    () =>
      toNumbers(
        [...pickIds].filter((id) => !refusedIds.has(id)),
        questionIds,
      ),
    [pickIds, refusedIds, questionIds],
  )
  // A refused change keeps a saved answer; a refused first answer leaves the question unanswered.
  const refusedNumbers = useMemo(
    () =>
      toNumbers(
        [...refusedIds].filter((id) => answers.has(id)),
        questionIds,
      ),
    [refusedIds, answers, questionIds],
  )
  const refusedFirstNumbers = useMemo(
    () =>
      toNumbers(
        [...refusedIds].filter((id) => !answers.has(id)),
        questionIds,
      ),
    [refusedIds, answers, questionIds],
  )
  return { ids, pickIds, refusedIds, numbers, refusedNumbers, refusedFirstNumbers }
}

/** The picks, kept per question. Exam picks outlive a question change; study picks clear on question or tab change. */
function usePicks(o: Readonly<Opts>) {
  const { questionId, answers, isExam, currentIndex, activeTab, changeCount } = o
  const [picks, setPicks] = useState<Map<string, UnconfirmedPick>>(new Map())
  const [resetKey, setResetKey] = useState({ currentIndex, activeTab, changeCount })
  if (
    resetKey.currentIndex !== currentIndex ||
    resetKey.activeTab !== activeTab ||
    resetKey.changeCount !== changeCount
  ) {
    setResetKey({ currentIndex, activeTab, changeCount })
    if (!isExam) setPicks(new Map())
    else if (resetKey.changeCount !== changeCount) setPicks((p) => withPick(p, questionId, null))
  }

  const saved = answers.get(questionId)?.selectedOptionId
  const select = useCallback(
    (id: string | null) =>
      setPicks((prev) =>
        withPick(prev, questionId, id ? { optionId: id, savedAtPick: saved } : null),
      ),
    [questionId, saved],
  )
  return { picks, select }
}

/**
 * The student's picks that were never confirmed. Exam picks outlive a question change; study picks
 * clear on question or tab change. The reset happens in render: an effect would leave one frame
 * where Submit sends the old option.
 */
export function useUnconfirmedPicks(o: Readonly<Opts>) {
  const { questionId, answers, isExam, questionIds, changing, refused } = o
  const { picks, select } = usePicks(o)
  const [warned, setWarned] = useState<ReadonlySet<string>>(new Set())
  const { ids, pickIds, refusedIds, numbers, refusedNumbers, refusedFirstNumbers } =
    useFlaggedQuestions({
      isExam,
      picks,
      answers,
      refused,
      questionIds,
    })
  const markWarned = useCallback(
    () => setWarned((prev) => new Set([...prev, ...pickIds])),
    [pickIds],
  )
  const notice = unconfirmedNoticeFor({
    questionId,
    isExam,
    changing,
    warned,
    picks,
    answers,
    refused,
  })
  return {
    pendingOptionId: picks.get(questionId)?.optionId ?? null,
    select,
    unconfirmedIds: ids,
    refusedIds,
    unconfirmedNumbers: numbers,
    refusedNumbers,
    refusedFirstNumbers,
    unconfirmedNotice: notice,
    markWarned,
  }
}
