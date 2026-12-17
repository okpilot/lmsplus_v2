import { CommentsTab } from '../../_components/comments-tab'
import { ExplanationTab } from '../../_components/explanation-tab'
import type { QuestionTab } from '../../_components/question-tabs'
import { StatisticsTab } from '../../_components/statistics-tab'
import type { DraftAnswer } from '../../types'
import type { QuestionComments } from '../_hooks/use-comments'

type QuizTabContentProps = {
  activeTab: QuestionTab
  comments: QuestionComments
  questionId: string
  existingAnswer: DraftAnswer | undefined
  explanationText: string | null
  explanationImageUrl: string | null
  userId: string
  learningObjective?: string | null
}

export function QuizTabContent({
  activeTab,
  comments,
  questionId,
  existingAnswer,
  explanationText,
  explanationImageUrl,
  userId,
  learningObjective,
}: Readonly<QuizTabContentProps>) {
  if (activeTab === 'explanation') {
    return (
      <ExplanationTab
        explanationText={explanationText}
        explanationImageUrl={explanationImageUrl}
        learningObjective={learningObjective}
      />
    )
  }
  if (activeTab === 'comments') return <CommentsTab comments={comments} currentUserId={userId} />
  if (activeTab === 'statistics') {
    return <StatisticsTab questionId={questionId} hasAnswered={!!existingAnswer} />
  }
  return null
}
