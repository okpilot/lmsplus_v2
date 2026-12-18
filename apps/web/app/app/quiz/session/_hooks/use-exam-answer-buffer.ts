import { useCallback, useRef, useState } from 'react'
import type { DraftAnswer } from '../../types'
import {
  type Draft,
  type Effect,
  type Event,
  emptyModel,
  hasUncertain,
  type QuestionModel,
  reduce,
} from '../_utils/answer-model'
import type { AnswerState } from '../_utils/answer-state'
import { hasOpenSend } from '../_utils/unsaved-answers'

type UseExamAnswerBufferOpts = {
  sessionId: string
  getQuestionId: () => string
  getAnswerStartTime: () => number
  initialAnswers?: Record<string, DraftAnswer>
}

/** What the screen reads from the models: answers, saved marks, states, and the questions being resolved. */
type View = {
  answers: Map<string, DraftAnswer>
  savedIds: Set<string>
  answerStates: ReadonlyMap<string, AnswerState>
  /** A read-back or a pin runs for the question; the pin draft is set while a pin is sent. */
  resolving: ReadonlyMap<string, Draft | undefined>
}

const IDLE = { changing: false, ledgerOpen: false }

function seedModels(initial?: Record<string, DraftAnswer>): Map<string, QuestionModel> {
  const models = new Map<string, QuestionModel>()
  for (const [id, answer] of Object.entries(initial ?? {})) {
    models.set(id, reduce(emptyModel(), { type: 'seed', answer }, IDLE).model)
  }
  return models
}

function project(models: ReadonlyMap<string, QuestionModel>): View {
  const view: View = {
    answers: new Map(),
    savedIds: new Set(),
    answerStates: new Map(),
    resolving: new Map(),
  }
  for (const [id, m] of models) {
    if (m.screen) view.answers.set(id, m.screen)
    if (m.saved) view.savedIds.add(id)
    if (m.state) (view.answerStates as Map<string, AnswerState>).set(id, m.state)
    if (m.resolving) (view.resolving as Map<string, Draft | undefined>).set(id, m.resolving.pin)
  }
  return view
}

function sameMap<V>(a: ReadonlyMap<string, V>, b: ReadonlyMap<string, V>): boolean {
  if (a.size !== b.size) return false
  for (const [k, v] of a) if (!b.has(k) || b.get(k) !== v) return false
  return true
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x))
}

/** Keeps each part of the previous view that did not change, so unchanged parts keep their identity. */
function stable(prev: View, next: View): View {
  const out: View = {
    answers: sameMap(prev.answers, next.answers) ? prev.answers : next.answers,
    savedIds: sameSet(prev.savedIds, next.savedIds) ? prev.savedIds : next.savedIds,
    answerStates: sameMap(prev.answerStates, next.answerStates)
      ? prev.answerStates
      : next.answerStates,
    resolving: sameMap(prev.resolving, next.resolving) ? prev.resolving : next.resolving,
  }
  const same = Object.keys(out).every((k) => out[k as keyof View] === prev[k as keyof View])
  return same ? prev : out
}

/** Question ids with a save or re-send in flight. */
function useSavingIds() {
  const [savingIds, setSavingIds] = useState<Set<string>>(() => new Set())
  const savingRef = useRef<Set<string>>(new Set())
  const markSaving = useCallback((questionId: string) => {
    savingRef.current = new Set(savingRef.current).add(questionId)
    setSavingIds(savingRef.current)
  }, [])
  const clearSaving = useCallback((questionId: string) => {
    if (!savingRef.current.has(questionId)) return
    const next = new Set(savingRef.current)
    next.delete(questionId)
    savingRef.current = next
    setSavingIds(next)
  }, [])
  return { savingIds, savingRef, markSaving, clearSaving }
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

/**
 * The per-question models and what the screen reads from them. Every change goes through
 * `dispatch`, which runs the reducer and returns the effects the caller must run (a read-back or
 * a pin); a `closeChange` effect is run here.
 */
function useModels(
  opts: UseExamAnswerBufferOpts,
  changing: ReturnType<typeof useChanging>,
  answersRef: React.RefObject<Map<string, DraftAnswer>>,
) {
  const [models] = useState(() => seedModels(opts.initialAnswers))
  const [view, setView] = useState<View>(() => project(models))
  const viewRef = useRef(view)
  const { isChanging, closeChange } = changing
  const { sessionId } = opts

  const dispatch = useCallback(
    (questionId: string, event: Event): Effect[] => {
      const model = models.get(questionId) ?? emptyModel()
      const inputs = {
        changing: isChanging(questionId),
        ledgerOpen: hasOpenSend(sessionId, questionId),
      }
      const out = reduce(model, event, inputs)
      models.set(questionId, out.model)
      const next = stable(viewRef.current, project(models))
      if (next !== viewRef.current) {
        viewRef.current = next
        answersRef.current = next.answers
        setView(next)
      }
      if (out.effects.some((e) => 'closeChange' in e)) closeChange()
      return out.effects.filter((e) => !('closeChange' in e))
    },
    [models, isChanging, closeChange, sessionId, answersRef],
  )
  const getModel = useCallback((questionId: string) => models.get(questionId), [models])
  return { view, viewRef, dispatch, getModel, models }
}

/** Writes a new answer for the question on screen; false when it is locked or confirms the saved option again. */
function useRecordAnswer(o: {
  opts: UseExamAnswerBufferOpts
  models: ReadonlyMap<string, QuestionModel>
  changing: ReturnType<typeof useChanging>
  dispatch: (questionId: string, event: Event) => Effect[]
}) {
  const { opts, models, dispatch } = o
  const { isChanging, closeChange } = o.changing
  return useCallback(
    (draft: Draft): boolean => {
      const questionId = opts.getQuestionId()
      const model = models.get(questionId)
      if (model?.screen) {
        if (!isChanging(questionId)) return false // already locked
        closeChange()
        // Confirming the option the server holds again keeps it: nothing to save.
        const same = draft.selectedOptionId === model.screen.selectedOptionId
        if (draft.selectedOptionId !== undefined && same && model.saved) return false
      }
      const answer = { ...draft, responseTimeMs: Date.now() - opts.getAnswerStartTime() }
      dispatch(questionId, { type: 'record', answer })
      return true
    },
    [opts, models, isChanging, closeChange, dispatch],
  )
}

/** The questions whose state is unknown, and whether a send of a question threw and was not ruled out. */
function useModelQueries(models: ReadonlyMap<string, QuestionModel>) {
  const unknownIds = useCallback(
    (): ReadonlySet<string> =>
      new Set([...models].filter(([, m]) => m.state?.kind === 'unknown').map(([id]) => id)),
    [models],
  )
  const hasUncertainSend = useCallback(
    (questionId: string) => {
      const model = models.get(questionId)
      return model !== undefined && hasUncertain(model)
    },
    [models],
  )
  return { unknownIds, hasUncertainSend }
}

export function useExamAnswerBuffer(opts: UseExamAnswerBufferOpts) {
  const answersRef = useRef<Map<string, DraftAnswer>>(new Map())
  const changing = useChanging({ getQuestionId: opts.getQuestionId, answersRef })
  const { isChanging, closeChange } = changing
  const saving = useSavingIds()
  const { view, viewRef, dispatch, getModel, models } = useModels(opts, changing, answersRef)
  answersRef.current = viewRef.current.answers

  const startChange = useCallback(() => {
    const questionId = opts.getQuestionId()
    if (saving.savingRef.current.has(questionId) || models.get(questionId)?.resolving) return
    dispatch(questionId, { type: 'startChange' })
    changing.startChange()
  }, [opts, saving.savingRef, models, dispatch, changing])

  const keepSaved = useCallback(() => {
    dispatch(opts.getQuestionId(), { type: 'keepSaved' })
    closeChange()
  }, [opts, dispatch, closeChange])

  const recordAnswer = useRecordAnswer({ opts, models, changing, dispatch })

  const { unknownIds, hasUncertainSend } = useModelQueries(models)

  return {
    answers: view.answers,
    answersRef,
    savedIds: view.savedIds,
    answerStates: view.answerStates,
    resolving: view.resolving,
    dispatch,
    getModel,
    unknownIds,
    hasUncertain: hasUncertainSend,
    recordAnswer,
    isChanging,
    savingIds: saving.savingIds,
    markSaving: saving.markSaving,
    clearSaving: saving.clearSaving,
    changingId: changing.changingId,
    startChange,
    keepSaved,
    closeChange,
  }
}
