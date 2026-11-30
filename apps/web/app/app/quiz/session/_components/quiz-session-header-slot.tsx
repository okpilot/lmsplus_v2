'use client'

import type { QuizSessionProps } from '../../session-types'
import type { useQuizSession } from '../_hooks/use-quiz-session'
import { QuizSessionHeader } from './quiz-session-header'

type QuizSessionHeaderSlotProps = {
  props: Readonly<QuizSessionProps>
  session: ReturnType<typeof useQuizSession>
}

/** The session header wired to the session state. */
export function QuizSessionHeaderSlot({ props, session }: Readonly<QuizSessionHeaderSlotProps>) {
  const { s, isDiscovery, ui, timer } = session
  return (
    <QuizSessionHeader
      isExam={s.isExam}
      isDiscovery={isDiscovery}
      examMode={props.examMode}
      mode={props.mode}
      subjectName={props.subjectName}
      submitting={s.submitting}
      timeLimitSeconds={props.timeLimitSeconds}
      extraSeconds={props.extraSeconds}
      timerStart={timer.timerStart}
      activeTab={ui.activeTab}
      onTabChange={ui.setActiveTab}
      onTimeExpired={timer.handleTimeExpired}
      onFinishClick={() => s.setShowFinishDialog(true)}
      onExitClick={ui.leave.openExitConfirm}
    />
  )
}
