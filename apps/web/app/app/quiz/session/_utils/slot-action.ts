import type { QuestionTab } from '../../_components/question-tabs'
import type { QuizSlotAction } from '../_components/quiz-nav-bar'
import type { QuizState } from '../_hooks/use-quiz-state'

// The answer is recorded before its check ends, so Submit must stay while `answering`: it shows the
// spinner.
export function slotAction(s: QuizState, activeTab: QuestionTab): QuizSlotAction {
  const isMc = s.question?.question_type === 'multiple_choice'
  if (isMc && s.answering) return 'submit'
  if (s.existingAnswer) return 'next'
  if (isMc && activeTab === 'question') return 'submit'
  return 'none'
}
