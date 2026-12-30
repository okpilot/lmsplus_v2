import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { AnswerFeedback, DraftAnswer } from '../../types'
import { stopwatchMs } from '../_utils/stopwatch'
import {
  putUnsent,
  readUnsent,
  removeUnsent,
  replacesAnswer,
  startUnsent,
  type UnsentAnswer,
} from '../_utils/unsent-answers'
import type { Answer, AnswerSender, AnswerToSend, SendOutcome } from './answer-senders'

export type RecordedAnswer = DraftAnswer & { state: 'sending' | 'saved' | 'stale' }

/** The one record of each question: its answer, or the reason why the answer was not saved. */
export type AnswerStore = {
  answers: Map<string, RecordedAnswer>
  refusals: Map<string, string>
}

type StartValues = {
  initialAnswers?: Record<string, DraftAnswer>
  initialFeedback?: Map<string, AnswerFeedback>
}

const NOT_SAVED = 'This answer was not saved. Answer again.'

function startStore(initialAnswers: Record<string, DraftAnswer> = {}): AnswerStore {
  const answers = new Map<string, RecordedAnswer>()
  for (const [id, draft] of Object.entries(initialAnswers)) {
    answers.set(id, { ...draft, state: 'saved' })
  }
  return { answers, refusals: new Map() }
}

function useAnswerStore({ initialAnswers, initialFeedback }: StartValues) {
  const [store, setStore] = useState(() => startStore(initialAnswers))
  // Written in the same press, before React renders: a second press finds the answer here.
  const storeRef = useRef(store)
  const [feedback, setFeedback] = useState(() => new Map(initialFeedback))

  function record(questionId: string, entry: RecordedAnswer | { refusal: string }) {
    const answers = new Map(storeRef.current.answers)
    const refusals = new Map(storeRef.current.refusals)
    if ('refusal' in entry) {
      answers.delete(questionId)
      refusals.set(questionId, entry.refusal)
    } else {
      answers.set(questionId, entry)
      refusals.delete(questionId)
    }
    storeRef.current = { answers, refusals }
    setStore(storeRef.current)
  }

  function applyOutcome(questionId: string, draft: DraftAnswer, outcome: SendOutcome) {
    if (outcome.kind === 'refused') {
      record(questionId, { refusal: outcome.message ?? NOT_SAVED })
      return
    }
    record(questionId, { ...draft, state: outcome.kind === 'stale' ? 'stale' : 'saved' })
    if (outcome.kind === 'checked') {
      setFeedback((prev) => new Map(prev).set(questionId, outcome.feedback))
    }
  }

  return { ...store, storeRef, feedback, record, applyOutcome }
}

/** Sends stored answers again, and counts for each question how often it did. */
function useResend(
  storageKey: string | undefined,
  storeRef: React.RefObject<AnswerStore>,
  send: (input: AnswerToSend) => Promise<unknown>,
) {
  const [resent, setResent] = useState(() => new Map<string, number>())

  function resend(questionId: string, stored: UnsentAnswer, isLastSend = false) {
    setResent((prev) => new Map(prev).set(questionId, (prev.get(questionId) ?? 0) + 1))
    void send({ ...stored, questionId, isLastSend })
  }

  /** The last send of the refused answers that are still stored: their refusal was not final. */
  function sendRefused() {
    if (!storageKey) return
    for (const [questionId, stored] of Object.entries(readUnsent(storageKey))) {
      if (storeRef.current.refusals.has(questionId)) resend(questionId, stored, true)
    }
  }

  return { resent, resend, sendRefused }
}

type UnsentOpts = Pick<StartValues, 'initialAnswers'> & {
  questionIds: string[]
  /** Where the answers wait until their outcome is final. Without it nothing is stored. */
  storageKey?: string
}

/**
 * Sends the answers that an earlier page stored, one time per mount. The server's answer wins,
 * unless it is one that the stored exam answer replaced. Returns a function that stores a new answer
 * with all answers that this page or an earlier page gave to the question before.
 */
function useStoredAnswers(
  { initialAnswers = {}, questionIds, storageKey }: UnsentOpts,
  isPractice: boolean,
  resend: (questionId: string, stored: UnsentAnswer) => void,
) {
  const sent = useRef(false)
  const given = useRef(new Map<string, Answer[]>())
  const sendStored = useEffectEvent(() => {
    startUnsent(storageKey !== undefined)
    if (!storageKey) return
    for (const [questionId, stored] of Object.entries(readUnsent(storageKey))) {
      given.current.set(questionId, [...(stored.earlier ?? []), stored.answer])
      const onServer = initialAnswers[questionId]
      const wins = !onServer || (!isPractice && replacesAnswer(stored, onServer))
      if (wins && questionIds.includes(questionId)) resend(questionId, stored)
      else removeUnsent(storageKey, questionId)
    }
  })
  // Not a layout effect: the claim of the device goes out in one, and it must be first.
  useEffect(() => {
    if (sent.current) return
    sent.current = true
    sendStored()
  }, [])
  return (questionId: string, unsent: UnsentAnswer) => {
    const earlier = given.current.get(questionId)
    given.current.set(questionId, [...(earlier ?? []), unsent.answer])
    if (storageKey) putUnsent(storageKey, questionId, { ...unsent, earlier })
  }
}

type EngineOpts = UnsentOpts & {
  initialFeedback?: StartValues['initialFeedback']
  questionId: string
  visitStartedAt: React.RefObject<number>
  sender: AnswerSender
}

/** Records each answer once, sends it, and applies the outcome to the question that was answered. */
export function useAnswerEngine({ questionId, visitStartedAt, sender, ...start }: EngineOpts) {
  const { record, applyOutcome, ...state } = useAnswerStore(start)
  const { storageKey } = start

  /** Resolves true when the server checked the answer. */
  async function sendAnswer(input: AnswerToSend) {
    const draft = { ...input.answer, responseTimeMs: input.responseTimeMs }
    record(input.questionId, { ...draft, state: 'sending' })
    const outcome = await sender.send(input)
    const final = outcome.kind !== 'refused' || outcome.final
    if (storageKey && final) removeUnsent(storageKey, input.questionId)
    applyOutcome(input.questionId, draft, outcome)
    return outcome.kind === 'checked'
  }
  const { resent, resend, sendRefused } = useResend(storageKey, state.storeRef, sendAnswer)
  const store = useStoredAnswers(start, sender.waits, resend)

  /** Resolves true when the answer is accepted: after the check, or at once without a wait. */
  async function recordAnswer(questionType: AnswerToSend['questionType'], answer: Answer) {
    if (state.storeRef.current.answers.has(questionId)) return false
    const responseTimeMs = stopwatchMs() - visitStartedAt.current
    const unsent = { questionType, answer, responseTimeMs }
    store(questionId, unsent)
    const accepted = sendAnswer({ ...unsent, questionId })
    return sender.waits ? accepted : true
  }

  return {
    ...state,
    sendRefused,
    resentCount: resent.get(questionId) ?? 0,
    answering: sender.waits && state.answers.get(questionId)?.state === 'sending',
    handleSelectAnswer: (selectedOptionId: string) =>
      recordAnswer('multiple_choice', { selectedOptionId }),
    handleTextAnswer: (responseText: string) => recordAnswer('short_answer', { responseText }),
    handleDialogFillAnswer: (blankAnswers: { index: number; text: string }[]) =>
      recordAnswer('dialog_fill', { blankAnswers }),
    handleOrderingAnswer: (order: string[]) => recordAnswer('ordering', { order }),
    handleDiagramLabelAnswer: async (mapping: { zoneId: string; labelId: string }[]) =>
      mapping.length > 0 && recordAnswer('diagram_label', { mapping }),
  }
}
