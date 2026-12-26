type SubjectTotals = Readonly<{ totalQuestions: number; answeredCorrectly: number }>

export type OverallMastery = {
  percentage: number
  masteredCount: number
  totalQuestions: number
}

export function getOverallMastery(subjects: ReadonlyArray<SubjectTotals>): OverallMastery {
  const totalQuestions = subjects.reduce((sum, s) => sum + s.totalQuestions, 0)
  const totalCorrect = subjects.reduce((sum, s) => sum + s.answeredCorrectly, 0)
  // totalCorrect also counts questions that are drafts now, so it can exceed totalQuestions. Clamp
  // both the percentage and the shown count.
  const percentage =
    totalQuestions > 0 ? Math.min(Math.round((totalCorrect / totalQuestions) * 100), 100) : 0
  return { percentage, masteredCount: Math.min(totalCorrect, totalQuestions), totalQuestions }
}
