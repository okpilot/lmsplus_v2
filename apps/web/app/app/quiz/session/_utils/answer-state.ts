import type { DraftAnswer } from '../../types'

/** An option of the question by id; the id is absent for an answer that has no option. */
export type OptionRef = { id?: string }

/**
 * What the screen knows about the last send of a question's answer, besides the answer itself.
 * `refused`: the server refused the new answer. `continued`: the student chose Continue without it.
 * `unknown`: a save call threw and nothing ruled it out, so the server may hold any of the answers
 * named: `acknowledged` (the last answer the server confirmed; absent for a first answer) and
 * `uncertain` (the distinct answers of the sends that may still land). `notSent` is a refused or
 * skipped answer that cannot count; it never comes with `reason`.
 * Ids are option ids; letters are derived when the state is shown. `oldId` is absent for a first answer.
 */
export type AnswerState =
  | { kind: 'refused' | 'continued'; newId?: string; oldId?: string; reason?: string }
  | {
      kind: 'unknown'
      acknowledged?: OptionRef
      uncertain: OptionRef[]
      notSent?: OptionRef & { how: 'refused' | 'continued'; reason?: string }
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
  return state.kind === 'unknown' ? state.acknowledged !== undefined : state.oldId !== undefined
}
