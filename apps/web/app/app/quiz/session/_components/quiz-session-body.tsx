'use client'

import { QuestionTabs } from '../../_components/question-tabs'
import type { QuizSessionProps } from '../../session-types'
import type { useQuizSession } from '../_hooks/use-quiz-session'
import { AnswerDockProvider } from './answer-dock'
import { QuizQuestionCard } from './quiz-question-card'
import { QuizSessionGrid } from './quiz-session-grid'
import { QuizSessionLayout } from './quiz-session-layout'
import { FigureViewerHost } from './tools/figure-viewer/figure-viewer-host'
import { QuizToolsHost } from './tools/quiz-tools-host'
import { QuizToolbox } from './tools/toolbox'

type QuizSessionBodyProps = {
  props: Readonly<QuizSessionProps>
  session: ReturnType<typeof useQuizSession>
}

function examTimerFor(
  props: Readonly<QuizSessionProps>,
  isExam: boolean,
  timer: ReturnType<typeof useQuizSession>['timer'],
) {
  if (!isExam || !props.timeLimitSeconds) return undefined
  return {
    timeLimitSeconds: props.timeLimitSeconds,
    extraSeconds: props.extraSeconds,
    startedAt: timer.timerStart,
  }
}

/** The question card beside the navigator panel. */
export function QuizSessionBody({ props, session }: Readonly<QuizSessionBodyProps>) {
  const { s, isDiscovery, ui, flags, highlightedOptionId, tools, timer } = session
  const total = props.questions.length
  const imageUrl = s.question?.question_image_url
  const examTimer = examTimerFor(props, s.isExam, timer)
  return (
    <AnswerDockProvider>
      <div className="px-gutter py-section">
        <QuizSessionLayout
          tabs={
            !s.isExam && (
              <div className="lg:hidden">
                <QuestionTabs activeTab={ui.activeTab} onTabChange={ui.setActiveTab} />
              </div>
            )
          }
          question={
            <QuizQuestionCard
              s={s}
              activeTab={ui.effectiveTab}
              comments={ui.comments}
              userId={props.userId}
              totalQuestions={total}
              examMode={props.examMode}
              isFlagged={flags.isFlagged(s.questionId)}
              flagLoading={flags.isToggling(s.questionId)}
              onToggleFlag={() => flags.toggleFlag(s.questionId)}
              pendingOptionId={ui.pendingOptionId}
              unconfirmedNotice={ui.unconfirmedNotice}
              onSelectionChange={ui.handleSelectionChange}
              keyboardHighlightedId={highlightedOptionId}
              toolbox={<QuizToolbox tools={tools} />}
              onOpenFigure={session.viewerAllowed ? tools.openViewer : undefined}
            />
          }
          panel={
            <QuizSessionGrid
              s={s}
              isDiscovery={isDiscovery}
              totalQuestions={total}
              flaggedIds={flags.flaggedIds}
              feedbackMap={ui.feedbackMap}
              unconfirmedIds={ui.unconfirmedIds}
              refusedIds={ui.refusedIds}
              unknownIds={ui.unknownIds}
            />
          }
        />
        <QuizToolsHost tools={tools} viewerVisible={session.viewerVisible} />
        {session.viewerAllowed && imageUrl && (
          <FigureViewerHost
            session={session}
            imageUrl={imageUrl}
            questionId={s.questionId}
            examTimer={examTimer}
          />
        )}
      </div>
    </AnswerDockProvider>
  )
}
