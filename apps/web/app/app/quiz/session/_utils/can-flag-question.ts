import type { QuizMode as DbQuizMode } from '@/lib/constants/exam-modes'

/** Product rule: no flags during an internal exam. */
export function canFlagQuestion(
  opts: Readonly<{ isExam: boolean; examMode?: DbQuizMode }>,
): boolean {
  return !(opts.isExam && opts.examMode === 'internal_exam')
}
