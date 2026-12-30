import type { DraftAnswer } from '../../types'
import {
  buildAnswerInput,
  buildPositionInput,
  fireProgressSave,
  type SaveResult,
} from './progress-save'
import { getQuizDeviceId, nextAnswerSeq } from './quiz-device-id'
import { stopwatchMs } from './stopwatch'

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
        timeSpentMs: stopwatchMs() - leaving.startedAt,
      },
    }),
  }).then((r) => {
    if (r.outcome === 'saved') opts.onSuccess()
    if (r.outcome === 'refused' && r.message) opts.onMappedError(r.message)
  })
}

type AnswerSaveOpts = Pick<SaveHandlers, 'onSuccess'> & {
  sessionId: string
  questionId: string
  draft: Omit<DraftAnswer, 'responseTimeMs'>
  startedAt: number
  isLastSend?: boolean
}

/** Fires the background answer save and resolves its outcome; a draft carrying no answer saves nothing. */
export function sendAnswerSave(opts: AnswerSaveOpts): Promise<SaveResult | undefined> {
  // Each user save gets a new seq; a re-send reuses its input, so it keeps its seq.
  const input = buildAnswerInput({
    sessionId: opts.sessionId,
    deviceId: getQuizDeviceId(),
    questionId: opts.questionId,
    draft: opts.draft,
    timeSpentMs: stopwatchMs() - opts.startedAt,
    seq: nextAnswerSeq(),
  })
  if (!input) return Promise.resolve(undefined)
  const { sessionId, isLastSend } = opts
  return fireProgressSave({ kind: 'answer', sessionId, input, isLastSend }).then((result) => {
    if (result.outcome === 'saved') opts.onSuccess()
    return result
  })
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
    /** `recorded`: the question of the answer and the time spent on it. Default: the question on screen. */
    saveAnswer(
      draft: Omit<DraftAnswer, 'responseTimeMs'>,
      recorded?: { questionId: string; responseTimeMs: number; isLastSend?: boolean },
    ): Promise<SaveResult | undefined> {
      const questionId = recorded?.questionId ?? currentQuestion()?.id
      if (!enabled || !questionId) return Promise.resolve(undefined)
      return sendAnswerSave({
        ...base,
        questionId,
        draft,
        startedAt: recorded ? stopwatchMs() - recorded.responseTimeMs : visitStartedAt(),
        isLastSend: recorded?.isLastSend,
      })
    },
  }
}
