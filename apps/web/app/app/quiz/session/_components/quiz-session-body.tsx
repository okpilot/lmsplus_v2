'use client'

import { QuestionTabs } from '../../_components/question-tabs'
import type { QuizSessionProps } from '../../session-types'
import type { useQuizSession } from '../_hooks/use-quiz-session'
import { AnswerDockProvider } from './answer-dock'
import { QuizQuestionCard } from './quiz-question-card'
import { QuizSessionGrid } from './quiz-session-grid'
import { QuizSessionLayout } from './quiz-session-layout'
import { SaveLine } from './save-line'
import { FigureViewerHost } from './tools/figure-viewer/figure-viewer-host'
import { QuizToolsHost } from './tools/quiz-tools-host'
import { QuizToolbox } from './tools/toolbox'

type QuizSessionBodyProps = {
  props: Readonly<QuizSessionProps>
  session: ReturnType<typeof useQuizSession>
}

/** The countdown for the figure viewer; undefined for a quiz without a limit. */
function examTimerOf({ props, session }: Readonly<QuizSessionBodyProps>) {
  if (!session.s.isExam || !props.timeLimitSeconds) return undefined
  return {
    timeLimitSeconds: props.timeLimitSeconds,
    extraSeconds: props.extraSeconds,
    startedAt: session.timer.timerStart,
  }
}

/** The question card beside the navigator panel. */
export function QuizSessionBody({ props, session }: Readonly<QuizSessionBodyProps>) {
  const { s, isDiscovery, ui, flags, highlightedOptionId, tools, timer } = session
  const total = props.questions.length
  const imageUrl = s.question?.question_image_url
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
            <>
              {/* A problem stays in view while the student scrolls a long question. */}
              <div className="top-0 z-sticky bg-background has-[[role=alert]]:sticky sm:top-(--session-header-h)">
                <SaveLine s={s} timeOver={timer.timeOver} />
              </div>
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
                onSelectionChange={ui.handleSelectionChange}
                keyboardHighlightedId={highlightedOptionId}
                toolbox={<QuizToolbox tools={tools} />}
                onOpenFigure={session.viewerAllowed ? tools.openViewer : undefined}
              />
            </>
          }
          panel={
            <QuizSessionGrid
              s={s}
              isDiscovery={isDiscovery}
              totalQuestions={total}
              flaggedIds={flags.flaggedIds}
              feedbackMap={ui.feedbackMap}
            />
          }
        />
        <QuizToolsHost tools={tools} viewerVisible={session.viewerVisible} />
        {session.viewerAllowed && imageUrl && (
          <FigureViewerHost
            session={session}
            imageUrl={imageUrl}
            questionId={s.questionId}
            examTimer={examTimerOf({ props, session })}
            timeOver={timer.timeOver}
          />
        )}
      </div>
    </AnswerDockProvider>
  )
}
