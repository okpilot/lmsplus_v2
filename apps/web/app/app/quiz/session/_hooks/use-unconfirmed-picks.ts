'use client'

import { useCallback, useMemo, useState } from 'react'
import type { QuestionTab } from '../../_components/question-tabs'
import type { DraftAnswer } from '../../types'
import type { AnswerState } from '../_utils/answer-state'
import {
  isRefusedChange,
  isRefusedFirst,
  isUnknown,
  noticeKind,
  stateIds,
  stateNotice,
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
  /** What the last send of each question left behind: refused, continued without, or unknown. */
  answerStates: ReadonlyMap<string, AnswerState>
}

const NO_IDS: Set<string> = new Set()
const NO_STATES: ReadonlyMap<string, AnswerState> = new Map()

/** The notice for the question on screen: a state at once, an unconfirmed pick once the student was warned. */
function unconfirmedNoticeFor(o: {
  questionId: string
  isExam: boolean
  changing: boolean
  warned: ReadonlySet<string>
  picks: Map<string, UnconfirmedPick>
  answers: ReadonlyMap<string, DraftAnswer>
  answerStates: ReadonlyMap<string, AnswerState>
}) {
  if (!o.isExam || o.changing) return null
  const stateKind = stateNotice(o.questionId, o.answerStates)
  if (stateKind) return stateKind
  return o.warned.has(o.questionId) ? noticeKind(o.questionId, o.picks, o.answers) : null
}

/**
 * Ids and 1-based numbers of the flagged questions: picks not confirmed, and answers whose send
 * left a state. A question in a state is listed once, as that state, never as a pick.
 */
function useFlaggedQuestions(o: {
  isExam: boolean
  picks: Map<string, UnconfirmedPick>
  answers: ReadonlyMap<string, DraftAnswer>
  answerStates: ReadonlyMap<string, AnswerState>
  questionIds: readonly string[]
}) {
  const { isExam, picks, answers, answerStates, questionIds } = o
  const states = isExam ? answerStates : NO_STATES
  const stateIdSet = useMemo(() => stateIds(states, () => true), [states])
  const refusedIds = useMemo(() => stateIds(states, (s) => !isUnknown(s)), [states])
  const unknownIds = useMemo(() => stateIds(states, isUnknown), [states])
  const pickIds = useMemo(
    () => (isExam ? unconfirmedIds(picks, answers) : NO_IDS),
    [isExam, picks, answers],
  )
  const ids = useMemo(
    () => (stateIdSet.size === 0 ? pickIds : new Set([...pickIds, ...stateIdSet])),
    [pickIds, stateIdSet],
  )
  const numbers = useMemo(
    () =>
      toNumbers(
        [...pickIds].filter((id) => !stateIdSet.has(id)),
        questionIds,
      ),
    [pickIds, stateIdSet, questionIds],
  )
  const refusedNumbers = useMemo(
    () => toNumbers(stateIds(states, isRefusedChange), questionIds),
    [states, questionIds],
  )
  const refusedFirstNumbers = useMemo(
    () => toNumbers(stateIds(states, isRefusedFirst), questionIds),
    [states, questionIds],
  )
  const unknownNumbers = useMemo(
    () => toNumbers(unknownIds, questionIds),
    [unknownIds, questionIds],
  )
  return {
    ids,
    pickIds,
    refusedIds,
    unknownIds,
    numbers,
    refusedNumbers,
    refusedFirstNumbers,
    unknownNumbers,
  }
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
  const { questionId, answers, isExam, questionIds, changing, answerStates } = o
  const { picks, select } = usePicks(o)
  const [warned, setWarned] = useState<ReadonlySet<string>>(new Set())
  const flagged = useFlaggedQuestions({ isExam, picks, answers, answerStates, questionIds })
  const { pickIds } = flagged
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
    answerStates,
  })
  return {
    pendingOptionId: picks.get(questionId)?.optionId ?? null,
    select,
    unconfirmedIds: flagged.ids,
    refusedIds: flagged.refusedIds,
    unknownIds: flagged.unknownIds,
    unconfirmedNumbers: flagged.numbers,
    refusedNumbers: flagged.refusedNumbers,
    refusedFirstNumbers: flagged.refusedFirstNumbers,
    unknownNumbers: flagged.unknownNumbers,
    unconfirmedNotice: notice,
    markWarned,
  }
}
