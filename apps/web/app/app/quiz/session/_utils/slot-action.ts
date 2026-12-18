import type { QuestionTab } from '../../_components/question-tabs'
import type { QuizSlotAction } from '../_components/quiz-nav-bar'
import type { QuizState } from '../_hooks/use-quiz-state'

// The answer is recorded optimistically before the per-answer RPC resolves (#886), so Submit stays
// mounted while `answering` — else it unmounts before its spinner paints.
export function slotAction(s: QuizState, activeTab: QuestionTab): QuizSlotAction {
  const isMc = s.question?.question_type === 'multiple_choice'
  if (isMc && s.answering) return 'submit'
  if (isMc && s.isExam && s.existingAnswer) return s.changing ? 'confirm-change' : 'change'
  if (s.existingAnswer) return 'next'
  if (isMc && activeTab === 'question') return 'submit'
  return 'none'
}
