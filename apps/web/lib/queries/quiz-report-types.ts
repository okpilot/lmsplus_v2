// Report summary types, extracted from quiz-report.ts.
import type { EndActor, EndReason } from '@/lib/utils/ended-label'

export type QuizReportBase = {
  sessionId: string
  mode: string
  subjectName: string | null
  // Subject code, e.g. 'RT', used for report context (VFR RT Practice vs. Quiz).
  subjectCode: string | null
  totalQuestions: number
  // Distinct questions that received at least one answer — the denominator for Skipped.
  answeredQuestions: number
  // Answer-row count (MC/SA = 1 per question, dialog_fill = 1 per blank) — the
  // denominator for the item-level "Correct" stat.
  answeredItems: number
  // Correct items (correct answer rows), unified with the exam scorer.
  correctCount: number
  scorePercentage: number
  startedAt: string
  endedAt: string | null
  passed: boolean | null
  voided: boolean
  timeLimitSeconds: number | null
  endReason: EndReason | null
  endActor: EndActor | null
}

/** Student own-row read: carries the typed end-reason text. */
export type QuizReportSummary = QuizReportBase & { endReasonText: string | null }

/** Admin read: label only, never the typed text. */
export type AdminQuizReportSummary = QuizReportBase & {
  studentId: string
  studentName: string | null
}
