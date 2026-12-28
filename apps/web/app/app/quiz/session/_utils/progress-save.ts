import { isDisplayableProgressError } from '../../actions/progress-error-messages'
import { saveQuizAnswer, saveQuizPosition } from '../../actions/quiz-progress'
import type { DraftAnswer } from '../../types'
import { withTakeoverCheck } from './claim-quiz-device'
import { getConnectionStatus } from './connection-state'
import { isFinalRefusal, saveHold } from './refused-save'
import { isTakenOver } from './session-takeover'
import { withReconnect } from './with-reconnect'

const MAX_TIME_SPENT_MS = 86_400_000

/** Clamps a visit duration into the server's accepted 0..86_400_000 integer range. */
export function clampTimeSpent(ms: number): number {
  if (!Number.isFinite(ms) || ms < 0) return 0
  return Math.min(Math.floor(ms), MAX_TIME_SPENT_MS)
}

type AnswerInputOpts = {
  sessionId: string
  deviceId: string
  questionId: string
  draft: Omit<DraftAnswer, 'responseTimeMs'>
  timeSpentMs: number
  seq: number
}

/** Maps a local draft to the saveQuizAnswer payload; null when the draft carries no answer. */
export function buildAnswerInput(opts: AnswerInputOpts) {
  const { draft } = opts
  const answer = pickAnswer(draft)
  if (!answer) return null
  return {
    sessionId: opts.sessionId,
    questionId: opts.questionId,
    deviceId: opts.deviceId,
    answer,
    timeSpentMs: clampTimeSpent(opts.timeSpentMs),
    seq: opts.seq,
  }
}

function pickAnswer(draft: Omit<DraftAnswer, 'responseTimeMs'>) {
  if (draft.selectedOptionId !== undefined) return { selectedOptionId: draft.selectedOptionId }
  if (draft.responseText !== undefined) return { responseText: draft.responseText }
  if (Array.isArray(draft.blankAnswers)) return { blankAnswers: draft.blankAnswers }
  if (Array.isArray(draft.order)) return { order: draft.order }
  if (Array.isArray(draft.mapping)) return { mapping: draft.mapping }
  return null
}

type PositionInputOpts = {
  sessionId: string
  deviceId: string
  currentIndex: number
  pinnedQuestionIds: Iterable<string>
  leaving?: { questionId: string; timeSpentMs: number }
}

/** Builds the saveQuizPosition payload: the new index, the pins, and the question being left. */
export function buildPositionInput(opts: PositionInputOpts) {
  return {
    sessionId: opts.sessionId,
    deviceId: opts.deviceId,
    currentIndex: opts.currentIndex,
    pinnedQuestionIds: [...opts.pinnedQuestionIds],
    ...(opts.leaving && {
      leaving: {
        questionId: opts.leaving.questionId,
        timeSpentMs: clampTimeSpent(opts.leaving.timeSpentMs),
      },
    }),
  }
}

type SaveKind = 'answer' | 'position'

/**
 * `stale`: the server has a newer answer. `message`: the reason that the server gave.
 * `final`: false when a later send of the same answer can succeed.
 */
export type SaveResult =
  { outcome: 'saved' | 'stale' } | { outcome: 'refused'; message?: string; final: boolean }

/** Never rejects. A refusal without a message is explained by a dialog, or its cause is only logged. */
export async function fireProgressSave(opts: {
  kind: SaveKind
  sessionId: string
  input: unknown
  /** True for the last send of an answer before an automatic submit. */
  isLastSend?: boolean
}): Promise<SaveResult> {
  if (isTakenOver(opts.sessionId)) return { outcome: 'refused', final: false }
  const save = opts.kind === 'answer' ? saveQuizAnswer : saveQuizPosition
  const hold = opts.kind === 'answer' ? saveHold(opts.isLastSend) : undefined
  try {
    const r = await withTakeoverCheck(opts.sessionId, () =>
      withReconnect(() => save(opts.input), hold),
    )
    if (r.success) return { outcome: 'stale' in r && r.stale ? 'stale' : 'saved' }
    if (isTakenOver(opts.sessionId) || getConnectionStatus() === 'signed-out') {
      return { outcome: 'refused', final: false }
    }
    const final = isFinalRefusal(r.error)
    if (isDisplayableProgressError(r.error)) return { outcome: 'refused', message: r.error, final }
    console.warn(`[progress-save] ${opts.kind} save failed (best-effort):`, r.error)
    return { outcome: 'refused', final }
  } catch (err) {
    console.warn(`[progress-save] ${opts.kind} save failed (best-effort):`, err)
    return { outcome: 'refused', final: false }
  }
}
