'use client'

import { effectiveLimitSeconds } from '@/lib/session-deadline'
import type { QuizSessionProps } from '../../session-types'
import { useQuizTools } from './tools/use-quiz-tools'
import { useViewerGuard, viewerAllowed } from './tools/use-viewer-guard'
import { useConnectionBlocked } from './use-connection-state'
import { useFlaggedQuestions } from './use-flagged-questions'
import { useQuizRunnerUI } from './use-quiz-runner-ui'
import { useQuizState } from './use-quiz-state'
import { useQuizTimer } from './use-quiz-timer'
import { useTakenOver } from './use-taken-over'
import { useUnblockedQuizKeyboard } from './use-unblocked-quiz-keyboard'

/** Everything the session screen renders from: state, tabs, flags, timer and keyboard. */
export function useQuizSession(props: Readonly<QuizSessionProps>) {
  const s = useQuizState(props)
  const isDiscovery = props.mode === 'discovery'
  const takenOver = useTakenOver(props.sessionId)
  const ui = useQuizRunnerUI(s, { isDiscovery, questions: props.questions, takenOver })
  const flags = useFlaggedQuestions(props.initialFlaggedIds ?? [])
  const tools = useQuizTools()
  const timer = useQuizTimer(
    props.startedAt,
    s.setShowFinishDialog,
    effectiveLimitSeconds(props.timeLimitSeconds ?? 0, props.extraSeconds),
    s.submitting,
  )

  const connectionBlocked = useConnectionBlocked()
  const canViewFigure = viewerAllowed({
    showFinishDialog: s.showFinishDialog,
    takenOver,
    connectionBlocked,
    discoveryConfirmOpen: ui.leave.discoveryConfirmOpen,
    canOpenFigure:
      Boolean(s.question?.question_image_url) && s.question?.question_type !== 'diagram_label',
  })
  const viewerVisible = tools.viewerOpen && canViewFigure
  useViewerGuard({ open: tools.viewerOpen, allowed: canViewFigure, close: tools.dismissViewer })

  const { highlightedOptionId } = useUnblockedQuizKeyboard({
    optionIds: s.question?.options.map((o) => o.id) ?? [],
    currentIndex: s.currentIndex,
    isExam: s.isExam,
    // Pause shortcuts while the finish, Discovery leave or takeover dialog is open; lightweight popovers (the keyboard legend) stay live — no destructive action, Escape-dismissable.
    enabled: !s.showFinishDialog && !ui.leave.discoveryConfirmOpen && !takenOver && !viewerVisible,
    onNavigate: s.navigate,
    onConfirm: s.handleSelectAnswer,
    onTab: ui.setActiveTab,
    activeTab: ui.effectiveTab,
  })

  return {
    s,
    isDiscovery,
    ui,
    flags,
    timer,
    highlightedOptionId,
    takenOver,
    tools,
    viewerAllowed: canViewFigure,
    viewerVisible,
  }
}
