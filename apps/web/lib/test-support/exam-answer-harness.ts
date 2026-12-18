import { act, renderHook } from '@testing-library/react'
import { type Mock, vi } from 'vitest'
import { buildExamAnswerHandlers } from '@/app/app/quiz/session/_hooks/exam-answer-handlers'
import { useExamAnswerBuffer } from '@/app/app/quiz/session/_hooks/use-exam-answer-buffer'
import type { Draft, Event, Refusal } from '@/app/app/quiz/session/_utils/answer-model'
import type { SaveOutcome } from '@/app/app/quiz/session/_utils/progress-save'
import type { SendHooks, SendResult } from '@/app/app/quiz/session/_utils/progress-sync-saves'

/** Test harness: the real buffer and model behind the real handlers; only the sends are fake. */
export const Q1 = '00000000-0000-4000-a000-000000000011'
export const SESSION = 'S1'

let seqCounter = 0

type SendSpec = { threw?: boolean; refusal?: Refusal; seq?: number }

/** A fake send that reports its seq, throws once when asked, and ends with `outcome`. */
export function endsWith(outcome: SaveOutcome, spec: SendSpec = {}) {
  return async (_draft: Draft, hooks?: SendHooks): Promise<SendResult> => {
    const seq = spec.seq ?? ++seqCounter
    hooks?.onSent?.(seq)
    if (spec.threw) hooks?.onThrown?.(seq)
    return { outcome, seq, ...(spec.refusal && { refusal: spec.refusal }) }
  }
}

type HarnessOpts = {
  initial?: Record<string, { selectedOptionId: string; responseTimeMs: number }>
  onRecorded?: (draft: Draft, hooks?: SendHooks) => Promise<SendResult | undefined>
  resendAccepted?: (
    questionId: string,
    draft: Draft,
    hooks?: SendHooks,
  ) => Promise<SendResult | undefined>
}

type Recorded = (draft: Draft, hooks?: SendHooks) => Promise<SendResult | undefined>
type Resent = (q: string, draft: Draft, hooks?: SendHooks) => Promise<SendResult | undefined>

type ExamHarness = {
  b: () => ReturnType<typeof useExamAnswerBuffer>
  events: Event[]
  handlers: ReturnType<typeof buildExamAnswerHandlers>
  readBack: Mock<(q: string) => Promise<void>>
  release: Mock<(q: string) => void>
  clearSaving: Mock<(q: string) => void>
  onRecorded: Mock<Recorded>
  resendAccepted: Mock<Resent>
  flush: () => Promise<void>
  change: (id: string) => Promise<void>
  goTo: (id: string) => void
}

export function setupExam(o: HarnessOpts = {}): ExamHarness {
  let questionId = Q1
  const buffer = renderHook(() =>
    useExamAnswerBuffer({
      sessionId: SESSION,
      getQuestionId: () => questionId,
      getAnswerStartTime: () => Date.now(),
      initialAnswers: o.initial,
    }),
  )
  const b = () => buffer.result.current
  /** Every event the handlers dispatched, in order. */
  const events: Event[] = []
  const readBack = vi.fn(async (_q: string) => {})
  const release = vi.fn((_q: string) => {})
  const clearSaving = vi.fn((q: string) => b().clearSaving(q))
  const onRecorded = vi.fn(async (draft: Draft, hooks?: SendHooks) => o.onRecorded?.(draft, hooks))
  const resendAccepted = vi.fn(async (q: string, draft: Draft, hooks?: SendHooks) =>
    o.resendAccepted?.(q, draft, hooks),
  )
  const handlers = buildExamAnswerHandlers({
    recordAnswer: (d) => b().recordAnswer(d),
    getQuestionId: () => questionId,
    dispatch: (q, e) => {
      events.push(e)
      return b().dispatch(q, e)
    },
    markSaving: (q) => b().markSaving(q),
    clearSaving,
    onRecorded,
    resendAccepted,
    release,
    readBack,
  })
  const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 0)))
  /** Starts a change (when an answer exists) and confirms `id`; waits for the send to end. */
  const change = async (id: string) => {
    if (b().answers.has(questionId)) act(() => b().startChange())
    await act(async () => {
      await handlers.handleSelectAnswer(id)
    })
    await flush()
  }
  return {
    b,
    events,
    handlers,
    readBack,
    release,
    clearSaving,
    onRecorded,
    resendAccepted,
    flush,
    change,
    goTo: (id: string) => {
      questionId = id
    },
  }
}
