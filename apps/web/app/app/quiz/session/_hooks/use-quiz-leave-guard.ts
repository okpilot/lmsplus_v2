import { useState } from 'react'
import { useQuizNavigationGuard } from './use-quiz-navigation-guard'

type Opts = {
  isDiscovery: boolean
  submitted: { current: boolean }
  takenOver: boolean
  setShowFinishDialog: (open: boolean) => void
  pendingOptionId: string | null
  existingAnswer: unknown
  /** An exam answer change is open for the question on screen. */
  changing?: boolean
}

/**
 * Turns Back/Forward into the right confirmation: the Finish dialog for study and exam, a Stay/Leave
 * confirm for discovery. A successful submit releases the guards by marking the runner as exiting.
 */
export function useQuizLeaveGuard({
  isDiscovery,
  submitted,
  takenOver,
  setShowFinishDialog,
  pendingOptionId,
  existingAnswer,
  changing = false,
}: Readonly<Opts>) {
  const [discoveryConfirmOpen, setDiscoveryConfirmOpen] = useState(false)
  useQuizNavigationGuard({
    submitted: submitted.current,
    takenOver,
    onAttempt: () => (isDiscovery ? setDiscoveryConfirmOpen(true) : setShowFinishDialog(true)),
  })
  return {
    discoveryConfirmOpen,
    setDiscoveryConfirmOpen,
    pendingSelection: pendingOptionId !== null && (!existingAnswer || changing),
    openExitConfirm: () => setDiscoveryConfirmOpen(true),
  }
}
