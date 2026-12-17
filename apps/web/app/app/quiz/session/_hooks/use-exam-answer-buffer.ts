import { useCallback, useRef, useState } from 'react'
import type { DraftAnswer } from '../../types'
import { type AnswerState, sameDraft } from '../_utils/answer-state'

type Draft = Omit<DraftAnswer, 'responseTimeMs'>

type UseExamAnswerBufferOpts = {
  getQuestionId: () => string
  getAnswerStartTime: () => number
  initialAnswers?: Record<string, DraftAnswer>
}

function withoutId(ids: Set<string>, id: string): Set<string> {
  if (!ids.has(id)) return ids
  const next = new Set(ids)
  next.delete(id)
  return next
}

function withId(ids: Set<string>, id: string): Set<string> {
  return ids.has(id) ? ids : new Set(ids).add(id)
}

/** Question ids with a save or re-send in flight. */
function useSavingIds() {
  const [savingIds, setSavingIds] = useState<Set<string>>(() => new Set())
  const markSaving = useCallback(
    (questionId: string) => setSavingIds((prev) => withId(prev, questionId)),
    [],
  )
  const clearSaving = useCallback(
    (questionId: string) => setSavingIds((prev) => withoutId(prev, questionId)),
    [],
  )
  return { savingIds, markSaving, clearSaving }
}

type StateKind = AnswerState['kind']
const ENDS_WITH_CHANGE: readonly StateKind[] = ['refused', 'continued']
const ENDS_WITH_SAVE: readonly StateKind[] = ['refused', 'unknown']

/** What the last send of a question left behind (refused, continued without, unknown), until a new answer or a save ends it. */
function useAnswerStates() {
  const [states, setStates] = useState<ReadonlyMap<string, AnswerState>>(() => new Map())
  const markState = useCallback(
    (questionId: string, state: AnswerState) =>
      setStates((prev) => new Map(prev).set(questionId, state)),
    [],
  )
  /** Drops the state of the question when its kind is in `kinds`; every kind when omitted. */
  const clearState = useCallback((questionId: string, kinds?: readonly StateKind[]) => {
    setStates((prev) => {
      const state = prev.get(questionId)
      if (!state || (kinds && !kinds.includes(state.kind))) return prev
      const next = new Map(prev)
      next.delete(questionId)
      return next
    })
  }, [])
  return { states, markState, clearState }
}

/** Wraps the change and saved-mark callbacks so each also drops the state it ends. */
function useStateClearing(o: {
  getQuestionId: () => string
  clearState: (questionId: string, kinds?: readonly StateKind[]) => void
  startChange: () => void
  closeChange: () => void
  markSaved: (questionId: string, saved?: Draft, onSame?: () => void) => void
}) {
  const { getQuestionId, clearState, closeChange } = o
  // An unknown state outlives a change opened or kept: only a new answer or a save settles it.
  const startChange = useCallback(() => {
    clearState(getQuestionId(), ENDS_WITH_CHANGE)
    o.startChange()
  }, [getQuestionId, clearState, o.startChange])
  const keepSaved = useCallback(() => {
    clearState(getQuestionId(), ENDS_WITH_CHANGE)
    closeChange()
  }, [getQuestionId, clearState, closeChange])
  // A continued state is set after the stored answer was sent again: that save does not end it.
  const markSaved = useCallback(
    (questionId: string, saved?: Draft) =>
      o.markSaved(questionId, saved, () => clearState(questionId, ENDS_WITH_SAVE)),
    [o.markSaved, clearState],
  )
  return { startChange, keepSaved, markSaved }
}

/** The question whose confirmed answer is open for change; the ref is read by callbacks before the next render. */
function useChanging(opts: {
  getQuestionId: () => string
  answersRef: React.RefObject<Map<string, DraftAnswer>>
}) {
  const changingRef = useRef<string | null>(null)
  const [changingId, setChangingId] = useState<string | null>(null)
  const isChanging = useCallback((questionId: string) => changingRef.current === questionId, [])
  const closeChange = useCallback(() => {
    changingRef.current = null
    setChangingId(null)
  }, [])
  const startChange = useCallback(() => {
    const questionId = opts.getQuestionId()
    if (!opts.answersRef.current.has(questionId)) return
    changingRef.current = questionId
    setChangingId(questionId)
  }, [opts])
  return { isChanging, changingId, startChange, closeChange }
}

/** The buffered answers, and the answer the server stored last per question (what a refused or skipped change falls back to). */
function useStoredAnswers(initial?: Record<string, DraftAnswer>) {
  const [answers, setAnswers] = useState<Map<string, DraftAnswer>>(() =>
    initial ? new Map(Object.entries(initial)) : new Map(),
  )
  const answersRef = useRef(answers)
  const acceptedRef = useRef<Map<string, DraftAnswer>>(new Map(answers))
  const [savedIds, setSavedIds] = useState<Set<string>>(() => new Set(Object.keys(initial ?? {})))
  // In step with `savedIds`, readable by callbacks before the next render.
  const savedRef = useRef<Set<string>>(new Set(Object.keys(initial ?? {})))
  const isSaved = useCallback((questionId: string) => savedRef.current.has(questionId), [])
  const getAccepted = useCallback((questionId: string) => acceptedRef.current.get(questionId), [])

  const write = useCallback((questionId: string, answer: DraftAnswer | undefined) => {
    const next = new Map(answersRef.current)
    if (answer) next.set(questionId, answer)
    else next.delete(questionId)
    answersRef.current = next
    setAnswers(next)
    savedRef.current.delete(questionId)
    setSavedIds((prev) => withoutId(prev, questionId))
  }, [])

  const rollback = useCallback(
    (questionId: string): DraftAnswer | undefined => {
      const accepted = acceptedRef.current.get(questionId)
      write(questionId, accepted)
      return accepted
    },
    [write],
  )

  // `saved` is the draft that was stored; without it the buffered answer is taken as the one saved.
  // An older save ending after a newer answer was recorded stores its own draft and sets no mark.
  const markSaved = useCallback((questionId: string, saved?: Draft, onSame?: () => void) => {
    const buffered = answersRef.current.get(questionId)
    if (!buffered) return
    const stored = saved ?? buffered
    const same = sameDraft(stored, buffered)
    acceptedRef.current.set(questionId, same ? buffered : { ...stored, responseTimeMs: 0 })
    if (!same) return
    onSame?.()
    savedRef.current.add(questionId)
    setSavedIds((prev) => withId(prev, questionId))
  }, [])

  return { answers, answersRef, savedIds, isSaved, getAccepted, write, rollback, markSaved }
}

/** Writes a new answer for the question on screen; false when it is locked or confirms the saved option again. */
function useRecordAnswer(o: {
  opts: UseExamAnswerBufferOpts
  stored: ReturnType<typeof useStoredAnswers>
  changing: ReturnType<typeof useChanging>
  clearState: (questionId: string) => void
}) {
  const { opts, clearState } = o
  const { answersRef, isSaved, write } = o.stored
  const { isChanging, closeChange } = o.changing
  return useCallback(
    (draft: Draft): boolean => {
      const questionId = opts.getQuestionId()
      const current = answersRef.current.get(questionId)
      if (current) {
        if (!isChanging(questionId)) return false // already locked
        closeChange()
        // Confirming the option the server holds again keeps it: nothing to save. A stored answer
        // not known to be saved is written and sent again.
        if (
          draft.selectedOptionId !== undefined &&
          draft.selectedOptionId === current.selectedOptionId &&
          isSaved(questionId)
        )
          return false
      }
      write(questionId, { ...draft, responseTimeMs: Date.now() - opts.getAnswerStartTime() })
      clearState(questionId)
      return true
    },
    [opts, answersRef, isChanging, closeChange, isSaved, write, clearState],
  )
}

export function useExamAnswerBuffer(opts: UseExamAnswerBufferOpts) {
  const stored = useStoredAnswers(opts.initialAnswers)
  const { answersRef } = stored
  const saving = useSavingIds()
  const { states, markState, clearState } = useAnswerStates()
  const changing = useChanging({ getQuestionId: opts.getQuestionId, answersRef })
  const { isChanging, closeChange } = changing

  const { startChange, keepSaved, markSaved } = useStateClearing({
    getQuestionId: opts.getQuestionId,
    clearState,
    startChange: changing.startChange,
    closeChange,
    markSaved: stored.markSaved,
  })

  const recordAnswer = useRecordAnswer({ opts, stored, changing, clearState })

  const rollback = useCallback(
    (questionId: string) => {
      if (isChanging(questionId)) closeChange()
      return stored.rollback(questionId)
    },
    [isChanging, closeChange, stored.rollback],
  )

  return {
    answers: stored.answers,
    answersRef,
    getAccepted: stored.getAccepted,
    savedIds: stored.savedIds,
    markSaved,
    answerStates: states,
    markAnswerState: markState,
    recordAnswer,
    isChanging,
    rollback,
    savingIds: saving.savingIds,
    markSaving: saving.markSaving,
    clearSaving: saving.clearSaving,
    changingId: changing.changingId,
    startChange,
    keepSaved,
    closeChange,
  }
}
