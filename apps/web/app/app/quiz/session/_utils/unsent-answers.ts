import { z } from 'zod'
import type { AnswerFeedback, DraftAnswer } from '../../types'
import { removeStoredValue } from './unsent-answers-clear'

export type UnsentAnswer = {
  questionType: AnswerFeedback['questionType']
  answer: Omit<DraftAnswer, 'responseTimeMs'>
  responseTimeMs: number
}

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
    answer: z.union([
      z.strictObject({ selectedOptionId: z.string() }),
      z.strictObject({ responseText: z.string() }),
      z.strictObject({
        blankAnswers: z.array(z.strictObject({ index: z.number(), text: z.string() })),
      }),
      z.strictObject({ order: z.array(z.string()) }),
      z.strictObject({
        mapping: z.array(z.strictObject({ zoneId: z.string(), labelId: z.string() })),
      }),
    ]),
    responseTimeMs: z.number(),
  }),
)

let lastPutWorked = true

/** False when the last answer could not be stored, so a new page would lose it. */
export function unsentAreStored(): boolean {
  return lastPutWorked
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
  lastPutWorked = write(key, { ...readUnsent(key), [questionId]: answer })
}

export function removeUnsent(key: string, questionId: string): void {
  const { [questionId]: removed, ...rest } = readUnsent(key)
  if (!removed) return
  if (Object.keys(rest).length > 0) write(key, rest)
  else removeStoredValue(key)
}
