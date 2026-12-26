import type { StudyQuestion } from '@/lib/queries/study-queries'
import type { AnswerFeedback, DraftAnswer } from '../types'

type BuildDiscoveryHandoffOpts = {
  userId: string
  subjectName?: string
  subjectCode?: string
}

/** The sessionStorage payload that `readSessionHandoff` validates. */
export type DiscoveryHandoff = {
  userId: string
  sessionId: string
  questionIds: string[]
  draftAnswers: Record<string, DraftAnswer>
  draftFeedback: Record<string, AnswerFeedback>
  draftCurrentIndex: number
  mode: 'discovery'
  subjectName?: string
  subjectCode?: string
}

/**
 * Marks the correct option of each question as the answer, so the runner opens each question as
 * answered. Explanations stay null, because the browser limits the size of sessionStorage.
 */
export function buildDiscoveryHandoff(
  questions: StudyQuestion[],
  opts: BuildDiscoveryHandoffOpts,
): DiscoveryHandoff {
  const draftAnswers: Record<string, DraftAnswer> = {}
  const draftFeedback: Record<string, AnswerFeedback> = {}
  for (const q of questions) {
    draftAnswers[q.id] = { selectedOptionId: q.correctOptionId, responseTimeMs: 0 }
    draftFeedback[q.id] = {
      questionType: 'multiple_choice',
      isCorrect: true,
      correctOptionId: q.correctOptionId,
      explanationText: null,
      explanationImageUrl: null,
    }
  }
  return {
    userId: opts.userId,
    sessionId: crypto.randomUUID(),
    questionIds: questions.map((q) => q.id),
    draftAnswers,
    draftFeedback,
    draftCurrentIndex: 0,
    mode: 'discovery',
    subjectName: opts.subjectName,
    subjectCode: opts.subjectCode,
  }
}
