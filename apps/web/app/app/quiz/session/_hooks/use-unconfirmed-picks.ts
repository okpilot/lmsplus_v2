'use client'

import { useCallback, useMemo, useState } from 'react'
import type { QuestionTab } from '../../_components/question-tabs'
import type { DraftAnswer } from '../../types'
import {
  noticeKind,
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
}

const NO_IDS: Set<string> = new Set()

/**
 * The student's picks that were never confirmed. Exam picks outlive a question change; study picks
 * clear on question or tab change. The reset happens in render: an effect would leave one frame
 * where Submit sends the old option.
 */
export function useUnconfirmedPicks(o: Readonly<Opts>) {
  const {
    questionId,
    answers,
    isExam,
    questionIds,
    currentIndex,
    activeTab,
    changeCount,
    changing,
  } = o
  const [picks, setPicks] = useState<Map<string, UnconfirmedPick>>(new Map())
  const [warned, setWarned] = useState<ReadonlySet<string>>(new Set())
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
  const ids = useMemo(
    () => (isExam ? unconfirmedIds(picks, answers) : NO_IDS),
    [isExam, picks, answers],
  )
  const numbers = useMemo(() => toNumbers(ids, questionIds), [ids, questionIds])
  const markWarned = useCallback(() => setWarned((prev) => new Set([...prev, ...ids])), [ids])
  const notice =
    warned.has(questionId) && isExam && !changing ? noticeKind(questionId, picks, answers) : null
  return {
    pendingOptionId: picks.get(questionId)?.optionId ?? null,
    select,
    unconfirmedIds: ids,
    unconfirmedNumbers: numbers,
    unconfirmedNotice: notice,
    markWarned,
  }
}
