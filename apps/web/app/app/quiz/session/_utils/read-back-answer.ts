import { z } from 'zod'
import { fromAnswerJson } from '@/lib/queries/quiz-session-seed'
import type { ReadBack } from './answer-model'

/** A read of the stored answer gives up after this long. */
export const READ_BACK_TIMEOUT_MS = 5_000

const Body = z.object({
  status: z.enum(['open', 'saved', 'ended', 'discarded']),
  answer: z.unknown(),
})

const UNREACHABLE: ReadBack = { kind: 'unreachable' }

/**
 * Reads the answer the server holds for one question. Only an open or saved session is trusted.
 * Any failure is `unreachable`; the client never reloads on it.
 */
export async function readBackAnswer(sessionId: string, questionId: string): Promise<ReadBack> {
  try {
    const query = new URLSearchParams({ sessionId, questionId })
    const res = await fetch(`/api/quiz/session-answer?${query}`, {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: AbortSignal.timeout(READ_BACK_TIMEOUT_MS),
    })
    if (!res.ok) return UNREACHABLE
    const body = Body.safeParse(await res.json())
    if (!body.success) return UNREACHABLE
    if (body.data.status !== 'open' && body.data.status !== 'saved') return UNREACHABLE
    if (body.data.answer === null || body.data.answer === undefined) return { kind: 'none' }
    const draft = fromAnswerJson(body.data.answer)
    if (draft?.selectedOptionId === undefined) return { kind: 'other' }
    return { kind: 'draft', optionId: draft.selectedOptionId }
  } catch {
    return UNREACHABLE
  }
}
