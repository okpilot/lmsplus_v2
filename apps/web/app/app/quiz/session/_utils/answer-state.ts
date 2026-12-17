import type { DraftAnswer } from '../../types'

/**
 * What the screen knows about the last send of a question's answer, besides the answer itself.
 * `refused`: the server refused the new answer. `continued`: the student chose Continue without it.
 * `unknown`: a save call threw and the retry was refused, so the server may hold either answer.
 * Ids are option ids; letters are derived when the state is shown. `oldId` is absent for a first answer.
 */
export type AnswerState = {
  kind: 'refused' | 'continued' | 'unknown'
  newId?: string
  oldId?: string
  reason?: string
}

type Draft = Omit<DraftAnswer, 'responseTimeMs'>

/** True when two drafts carry the same answer, whatever the time it took. */
export function sameDraft(a: Draft, b: Draft): boolean {
  const { responseTimeMs: _a, ...x } = a as DraftAnswer
  const { responseTimeMs: _b, ...y } = b as DraftAnswer
  return JSON.stringify(x) === JSON.stringify(y)
}

/** True when the question had an answer before the new one was sent. */
export function hadEarlierAnswer(state: AnswerState): boolean {
  return state.oldId !== undefined
}
