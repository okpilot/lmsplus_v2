'use client'

import type { QuizSessionProps } from '../../session-types'
import { useQuizSession } from '../_hooks/use-quiz-session'
import { QuizFinishDialogHost } from './quiz-finish-dialog-host'
import { QuizSessionBody } from './quiz-session-body'
import { QuizSessionHeaderSlot } from './quiz-session-header-slot'
import { TakeoverDialog } from './takeover-dialog'

export function QuizSession(props: Readonly<QuizSessionProps>) {
  const session = useQuizSession(props)
  const { s, isDiscovery, ui, timer, takenOver } = session

  if (!s.question) return null

  return (
    <div className="flex flex-1 flex-col">
      <QuizSessionHeaderSlot props={props} session={session} />
      <QuizSessionBody props={props} session={session} />
      <QuizFinishDialogHost
        s={s}
        isDiscovery={isDiscovery}
        totalQuestions={props.questions.length}
        examMode={props.examMode}
        timeExpired={timer.timeExpired}
        takenOver={takenOver}
        pendingSelection={ui.leave.pendingSelection && (!s.isExam || timer.timeExpired)}
        unconfirmed={ui.unconfirmedNumbers}
        refused={ui.refusedNumbers}
        refusedFirst={ui.refusedFirstNumbers}
        unknown={ui.unknownNumbers}
        onUnconfirmedListed={ui.markWarned}
        discoveryConfirmOpen={ui.leave.discoveryConfirmOpen}
        onDiscoveryConfirmChange={ui.leave.setDiscoveryConfirmOpen}
      />
      <TakeoverDialog sessionId={props.sessionId} />
    </div>
  )
}
