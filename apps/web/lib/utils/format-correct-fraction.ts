/**
 * "correct / answered" for a quiz report, or an em dash when nothing was answered. Both numbers
 * count ITEMS (blank, slot or zone rows), as `quiz_sessions.correct_count` does. `total_questions`
 * counts questions, so it cannot be the denominator.
 */
export function formatCorrectFraction(correctCount: number, answeredItems: number): string {
  return answeredItems === 0 ? '—' : `${correctCount} / ${answeredItems}`
}
