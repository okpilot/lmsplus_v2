import { z } from 'zod'
import type { AnswerFeedback, DraftAnswer } from '../../types'
import { removeStoredValue } from './unsent-answers-clear'

export type UnsentAnswer = {
  questionType: AnswerFeedback['questionType']
  answer: Omit<DraftAnswer, 'responseTimeMs'>
  responseTimeMs: number
  /** The answers that this one replaced. The server can have one of them. */
  earlier?: UnsentAnswer['answer'][]
}

const AnswerSchema = z.union([
  z.strictObject({ selectedOptionId: z.string() }),
  z.strictObject({ responseText: z.string() }),
  z.strictObject({
    blankAnswers: z.array(z.strictObject({ index: z.number(), text: z.string() })),
  }),
  z.strictObject({ order: z.array(z.string()) }),
  z.strictObject({
    mapping: z.array(z.strictObject({ zoneId: z.string(), labelId: z.string() })),
  }),
])

const UnsentAnswersSchema = z.record(
  z.string(),
  z.strictObject({
    questionType: z.enum([
      'multiple_choice',
      'short_answer',
      'dialog_fill',
      'ordering',
      'diagram_label',
    ]),
    answer: AnswerSchema,
    responseTimeMs: z.number(),
    earlier: z.array(AnswerSchema).optional(),
  }),
)

let sessionStores = true
/** The questions whose last answer could not be stored. */
const notStored = new Set<string>()

/** For a new session page. `stores`: false when the session stores no answers. */
export function startUnsent(stores: boolean): void {
  sessionStores = stores
  notStored.clear()
}

/** False when a new page would lose an answer that is not sent yet. */
export function unsentAreStored(): boolean {
  return sessionStores && notStored.size === 0
}

function write(key: string, answers: Record<string, UnsentAnswer>): boolean {
  try {
    sessionStorage.setItem(key, JSON.stringify(answers))
    return true
  } catch {
    return false
  }
}

/** The stored answers by question id. Never throws; removes a damaged value. */
export function readUnsent(key: string): Record<string, UnsentAnswer> {
  try {
    const raw = sessionStorage.getItem(key)
    return raw === null ? {} : UnsentAnswersSchema.parse(JSON.parse(raw))
  } catch {
    removeStoredValue(key)
    return {}
  }
}

export function putUnsent(key: string, questionId: string, answer: UnsentAnswer): void {
  const answers = readUnsent(key)
  const old = answers[questionId]
  const entry = old ? { ...answer, earlier: [...(old.earlier ?? []), old.answer] } : answer
  if (write(key, { ...answers, [questionId]: entry })) {
    notStored.delete(questionId)
    return
  }
  // The student replaced the old answer, so no page may send it.
  removeUnsent(key, questionId)
  notStored.add(questionId)
}

export function removeUnsent(key: string, questionId: string): void {
  notStored.delete(questionId)
  const { [questionId]: removed, ...rest } = readUnsent(key)
  if (!removed) return
  if (Object.keys(rest).length > 0) write(key, rest)
  else removeStoredValue(key)
}

/** The answer as text. The order of its object keys makes no difference. */
function asText(answer: UnsentAnswer['answer']): string {
  return JSON.stringify(answer, (_key, value: unknown) =>
    value instanceof Object && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort())
      : value,
  )
}

/** True when the server has an answer that `stored` replaced. */
export function replacesAnswer(stored: UnsentAnswer, onServer: DraftAnswer): boolean {
  const { responseTimeMs: _time, ...answer } = onServer
  return (stored.earlier ?? []).some((e) => asText(e) === asText(answer))
}
