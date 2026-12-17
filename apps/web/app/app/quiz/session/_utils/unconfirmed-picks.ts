import type { DraftAnswer } from '../../types'

/** A pick the student made but did not confirm, with the saved option seen when it was made. */
export type UnconfirmedPick = { optionId: string; savedAtPick: string | undefined }

/** `refused`: the server's message for a save it refused; `hasSaved`: an earlier answer still counts. */
export type UnconfirmedNoticeKind =
  | 'changed'
  | 'first'
  | { refused: string; hasSaved: boolean }
  | null

type Picks = ReadonlyMap<string, UnconfirmedPick>
type Answers = ReadonlyMap<string, DraftAnswer>

function isUnconfirmed(pick: UnconfirmedPick, saved: string | undefined): boolean {
  return pick.optionId !== saved && saved === pick.savedAtPick
}

/** Ids whose pick differs from the saved answer and was made against the answer still saved. */
export function unconfirmedIds(picks: Picks, answers: Answers): Set<string> {
  const ids = new Set<string>()
  for (const [id, pick] of picks) {
    if (isUnconfirmed(pick, answers.get(id)?.selectedOptionId)) ids.add(id)
  }
  return ids
}

/** 1-based question numbers in ascending order. */
export function toNumbers(ids: Iterable<string>, questionIds: readonly string[]): number[] {
  const numbers: number[] = []
  for (const id of ids) {
    const index = questionIds.indexOf(id)
    if (index >= 0) numbers.push(index + 1)
  }
  return numbers.sort((a, b) => a - b)
}

/** The notice of a question whose last save the server refused; null when it was not. */
export function refusedNotice(
  id: string,
  answers: Answers,
  refused: ReadonlyMap<string, string>,
): UnconfirmedNoticeKind {
  const reason = refused.get(id)
  return reason === undefined ? null : { refused: reason, hasSaved: answers.has(id) }
}

export function noticeKind(id: string, picks: Picks, answers: Answers): UnconfirmedNoticeKind {
  const pick = picks.get(id)
  const saved = answers.get(id)?.selectedOptionId
  if (!pick || !isUnconfirmed(pick, saved)) return null
  return saved === undefined ? 'first' : 'changed'
}

export function withPick(
  picks: Picks,
  id: string,
  pick: UnconfirmedPick | null,
): Map<string, UnconfirmedPick> {
  const next = new Map(picks)
  if (pick) next.set(id, pick)
  else next.delete(id)
  return next
}
