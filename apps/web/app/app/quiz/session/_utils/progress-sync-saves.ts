import type { DraftAnswer } from '../../types'
import {
  buildAnswerInput,
  buildPositionInput,
  fireProgressSave,
  type SaveOutcome,
} from './progress-save'
import { getQuizDeviceId, nextAnswerSeq } from './quiz-device-id'
import {
  failedAnswers,
  isAnswerUncertain,
  markAnswerUncertain,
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

type AnswerSaveOpts = SaveHandlers & {
  sessionId: string
  questionId: string
  draft: Omit<DraftAnswer, 'responseTimeMs'>
  startedAt: number
  /** Called with the server's message when it refused this answer; not after a thrown save. */
  onRefused?: (reason: string) => void
  /** Called when the save call threw and the retry was refused: the server may hold this answer. The message is the server's, when it sent one. */
  onUnknown?: (reason?: string) => void
}

type SendRecord = { sessionId: string; questionId: string; input: unknown }

/** Records how a send ended: a skipped send stays pending until the stored answer is sent again or released. */
function recordOutcome(send: SendRecord, outcome: SaveOutcome) {
  if (outcome === 'skipped') skipAnswerSend(send)
  else settleAnswerSend({ ...send, settled: outcome !== 'failed' })
}

/** Fires the background answer save and resolves its outcome; a draft carrying no answer saves nothing. */
export function sendAnswerSave(opts: AnswerSaveOpts): Promise<SaveOutcome | undefined> {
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
  const { sessionId, questionId } = opts
  trackAnswerSend({ sessionId, questionId, input })
  let threw = false
  let reason: string | undefined
  return fireProgressSave({
    kind: 'answer',
    sessionId,
    input,
    onSuccess: opts.onSuccess,
    onMappedError: (message) => {
      reason = message
      opts.onMappedError(message)
    },
    onThrown: () => {
      threw = true
      markAnswerUncertain({ sessionId, questionId, input })
    },
  }).then((outcome) => {
    // Read before recordOutcome settles the entry: an earlier send of the question may have thrown.
    const uncertain = threw || isAnswerUncertain(sessionId, questionId)
    recordOutcome({ sessionId, questionId, input }, outcome)
    // A rejection after a throw: the server may hold the new answer, so the screen is not rolled back.
    if (outcome === 'rejected' && uncertain) {
      opts.onUnknown?.(reason)
      return undefined
    }
    if (outcome === 'rejected' && reason !== undefined) opts.onRefused?.(reason)
    return outcome
  })
}

type ResendAcceptedOpts = {
  sessionId: string
  questionId: string
  draft: Omit<DraftAnswer, 'responseTimeMs'>
  onSaved: () => void
  onMappedError: (message: string) => void
}

/** Sends the stored answer of `questionId` again, without the refused-save prompt; never uses the question on screen. */
export function resendAcceptedAnswer(opts: ResendAcceptedOpts): Promise<SaveOutcome | undefined> {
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
  trackAnswerSend({ sessionId, questionId, input, accepted: true })
  return fireProgressSave({
    kind: 'answer',
    sessionId,
    input,
    interactive: false,
    onSuccess: opts.onSaved,
    onMappedError: opts.onMappedError,
  }).then((outcome) => {
    recordOutcome({ sessionId, questionId, input }, outcome)
    return outcome
  })
}

type ResendOpts = {
  sessionId: string
  onMappedError: (message: string) => void
  /** Called with the question id of each re-sent answer the server rejected for good, and the server's message when it sent one. */
  onRejected?: (questionId: string, reason?: string) => void
  /** Called with the question id of each re-sent answer whose save threw and was then rejected, and the server's message when it sent one. */
  onUnknown?: (questionId: string, reason?: string) => void
  /** Called with the question id of each re-sent answer that was stored. */
  onSaved?: (questionId: string) => void
  /** Called with the question id of each re-sent answer the student continued without. */
  onSkipped?: (questionId: string) => Promise<unknown>
}

/** Re-sends the answer saves that failed once; the caller reads what is still failed. */
export async function resendUnsavedAnswers(opts: ResendOpts): Promise<void> {
  const { sessionId } = opts
  await Promise.all(
    failedAnswers(sessionId).map(async ({ questionId, input, accepted, uncertain }) => {
      trackAnswerSend({ sessionId, questionId, input, accepted })
      let threw = false
      let reason: string | undefined
      const outcome = await fireProgressSave({
        kind: 'answer',
        sessionId,
        input,
        interactive: !accepted,
        onSuccess: () => {},
        onMappedError: (message) => {
          reason = message
          opts.onMappedError(message)
        },
        // A thrown re-send of an accepted answer repeats what the server holds.
        onThrown: accepted
          ? undefined
          : () => {
              threw = true
              markAnswerUncertain({ sessionId, questionId, input })
            },
      })
      recordOutcome({ sessionId, questionId, input }, outcome)
      if (outcome === 'saved') opts.onSaved?.(questionId)
      if (outcome === 'rejected') {
        if (threw || uncertain) opts.onUnknown?.(questionId, reason)
        else opts.onRejected?.(questionId, reason)
      }
      if (outcome === 'skipped') {
        await opts.onSkipped?.(questionId)
        releaseSkippedAnswer(sessionId, questionId)
      }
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
    saveAnswer(
      draft: Omit<DraftAnswer, 'responseTimeMs'>,
      onRefused?: (reason: string) => void,
      onUnknown?: (reason?: string) => void,
    ): Promise<SaveOutcome | undefined> {
      const question = currentQuestion()
      if (!enabled || !question) return Promise.resolve(undefined)
      return sendAnswerSave({
        ...base,
        questionId: question.id,
        draft,
        startedAt: visitStartedAt(),
        onRefused,
        onUnknown,
      })
    },
    resendAccepted(
      questionId: string,
      draft: Omit<DraftAnswer, 'responseTimeMs'>,
    ): Promise<SaveOutcome | undefined> {
      if (!enabled) return Promise.resolve(undefined)
      return resendAcceptedAnswer({
        sessionId: base.sessionId,
        questionId,
        draft,
        onSaved: base.onSuccess,
        onMappedError: base.onMappedError,
      })
    },
  }
}
