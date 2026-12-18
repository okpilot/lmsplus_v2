import { isSameResultRefusal } from '../../actions/progress-error-messages'
import type { DraftAnswer } from '../../types'
import type { Refusal } from './answer-model'
import {
  type AnswerInput,
  buildAnswerInput,
  buildPositionInput,
  fireProgressSave,
  type SaveOutcome,
} from './progress-save'
import { getQuizDeviceId, nextAnswerSeq } from './quiz-device-id'
import {
  failedAnswers,
  releaseSkippedAnswer,
  settleAnswerSend,
  skipAnswerSend,
  trackAnswerSend,
} from './unsaved-answers'

type SaveHandlers = {
  onSuccess: () => void
  onMappedError: (message: string) => void
}

type PositionSaveOpts = SaveHandlers & {
  sessionId: string
  target: number
  pins: Set<string>
  /** The question being left and when its visit started; omitted when the position moves in place. */
  leaving?: { questionId: string; startedAt: number }
}

/** Fires the background position save; `leaving` adds the left question's visit time. */
export function sendPositionSave(opts: PositionSaveOpts): void {
  const { leaving } = opts
  void fireProgressSave({
    kind: 'position',
    sessionId: opts.sessionId,
    input: buildPositionInput({
      sessionId: opts.sessionId,
      deviceId: getQuizDeviceId(),
      currentIndex: opts.target,
      pinnedQuestionIds: opts.pins,
      leaving: leaving && {
        questionId: leaving.questionId,
        timeSpentMs: Date.now() - leaving.startedAt,
      },
    }),
    onSuccess: opts.onSuccess,
    onMappedError: opts.onMappedError,
  })
}

type Draft = Omit<DraftAnswer, 'responseTimeMs'>

/** How a send of an answer ended. `refusal` comes with `rejected`; `sameResult` is true when only the input decides it. */
export type SendResult = { outcome: SaveOutcome; seq: number; refusal?: Refusal }

/** Hooks a caller passes to follow one send. */
export type SendHooks = {
  /** Called synchronously with the seq of the send, before it is fired. */
  onSent?: (seq: number) => void
  /** Called each time a save call of the send throws, also on a later try. */
  onThrown?: (seq: number) => void
}

type AnswerSaveOpts = SaveHandlers &
  SendHooks & {
    sessionId: string
    questionId: string
    draft: Draft
    startedAt: number
  }

type SendRecord = { sessionId: string; questionId: string; input: AnswerInput }

/** Records how a send ended: a skipped send stays pending until the stored answer is sent again or released. */
function recordOutcome(send: SendRecord, outcome: SaveOutcome) {
  if (outcome === 'skipped') skipAnswerSend(send)
  else settleAnswerSend({ ...send, settled: outcome !== 'failed' })
}

function refusalOf(outcome: SaveOutcome, reason: string | undefined): Refusal | undefined {
  if (outcome !== 'rejected') return undefined
  return { reason, sameResult: reason !== undefined && isSameResultRefusal(reason) }
}

/** Fires one answer send and resolves how it ended; the body shared by a user send and a re-send. */
async function fireSend(
  send: SendRecord,
  opts: SaveHandlers & SendHooks & { interactive?: boolean },
): Promise<SendResult> {
  const { seq } = send.input
  let reason: string | undefined
  const outcome = await fireProgressSave({
    kind: 'answer',
    sessionId: send.sessionId,
    input: send.input,
    interactive: opts.interactive,
    onSuccess: opts.onSuccess,
    onMappedError: (message) => {
      reason = message
      opts.onMappedError(message)
    },
    onThrown: () => opts.onThrown?.(seq),
  })
  recordOutcome(send, outcome)
  return { outcome, seq, refusal: refusalOf(outcome, reason) }
}

/** Fires the background answer save and resolves how it ended; a draft carrying no answer saves nothing. */
export function sendAnswerSave(opts: AnswerSaveOpts): Promise<SendResult | undefined> {
  // Each user save gets a new seq; a re-send reuses its input, so it keeps its seq.
  const input = buildAnswerInput({
    sessionId: opts.sessionId,
    deviceId: getQuizDeviceId(),
    questionId: opts.questionId,
    draft: opts.draft,
    timeSpentMs: Date.now() - opts.startedAt,
    seq: nextAnswerSeq(),
  })
  if (!input) return Promise.resolve(undefined)
  const send = { sessionId: opts.sessionId, questionId: opts.questionId, input }
  trackAnswerSend(send)
  opts.onSent?.(input.seq)
  return fireSend(send, opts)
}

type ResendAcceptedOpts = SaveHandlers &
  SendHooks & {
    sessionId: string
    questionId: string
    draft: Draft
  }

/** Sends the stored answer of `questionId` again, without the refused-save prompt; never uses the question on screen. */
export function resendAcceptedAnswer(opts: ResendAcceptedOpts): Promise<SendResult | undefined> {
  const { sessionId, questionId } = opts
  const input = buildAnswerInput({
    sessionId,
    deviceId: getQuizDeviceId(),
    questionId,
    draft: opts.draft,
    timeSpentMs: 0,
    seq: nextAnswerSeq(),
  })
  if (!input) return Promise.resolve(undefined)
  const send = { sessionId, questionId, input }
  trackAnswerSend({ ...send, accepted: true })
  opts.onSent?.(input.seq)
  return fireSend(send, { ...opts, interactive: false })
}

type ResendOpts = {
  sessionId: string
  onMappedError: (message: string) => void
  /** True after the timer ended: no hold and no retry. */
  noHold?: boolean
  /** Called with each re-sent answer and its seq before it is fired. */
  onSent?: (questionId: string, draft: Draft, seq: number) => void
  /** Called each time a save call of a re-send throws. */
  onThrown?: (questionId: string, seq: number) => void
  /** Called with how each re-send ended, except one the student continued without. */
  onEnd?: (questionId: string, result: SendResult) => void
  /** Called for each re-send the student continued without; it settles the ledger entry itself. */
  onSkipped?: (questionId: string, seq: number) => Promise<unknown>
}

/** Re-sends the answer saves that failed once; the caller reads what is still failed. */
export async function resendUnsavedAnswers(opts: ResendOpts): Promise<void> {
  const { sessionId } = opts
  await Promise.all(
    failedAnswers(sessionId).map(async ({ questionId, input, accepted }) => {
      const send = { sessionId, questionId, input }
      trackAnswerSend({ ...send, accepted })
      opts.onSent?.(questionId, input.answer, input.seq)
      const result = await fireSend(send, {
        onSuccess: () => {},
        onMappedError: opts.onMappedError,
        interactive: !accepted && !opts.noHold,
        onThrown: (seq) => opts.onThrown?.(questionId, seq),
      })
      if (result.outcome === 'skipped') {
        await opts.onSkipped?.(questionId, result.seq)
        releaseSkippedAnswer(sessionId, questionId)
        return
      }
      opts.onEnd?.(questionId, result)
    }),
  )
}

type RunnerSaveDeps = SaveHandlers & {
  sessionId: string
  /** False for Discovery, which saves nothing. */
  enabled: boolean
  /** The question on screen; it is the one being left by a position save. */
  currentQuestion: () => { id: string } | undefined
  visitStartedAt: () => number
}

/** The quiz runner's position and answer saves. */
export function buildRunnerSaves(deps: RunnerSaveDeps) {
  const { enabled, currentQuestion, visitStartedAt, ...base } = deps
  return {
    savePosition(target: number, pins: Set<string>, leaving: boolean) {
      if (!enabled) return
      const left = currentQuestion()
      const visit =
        leaving && left ? { questionId: left.id, startedAt: visitStartedAt() } : undefined
      sendPositionSave({ ...base, target, pins, leaving: visit })
    },
    saveAnswer(draft: Draft, hooks?: SendHooks): Promise<SendResult | undefined> {
      const question = currentQuestion()
      if (!enabled || !question) return Promise.resolve(undefined)
      return sendAnswerSave({
        ...base,
        ...hooks,
        questionId: question.id,
        draft,
        startedAt: visitStartedAt(),
      })
    },
    resendAccepted(
      questionId: string,
      draft: Draft,
      hooks?: SendHooks,
    ): Promise<SendResult | undefined> {
      if (!enabled) return Promise.resolve(undefined)
      return resendAcceptedAnswer({ ...base, ...hooks, questionId, draft })
    },
  }
}
