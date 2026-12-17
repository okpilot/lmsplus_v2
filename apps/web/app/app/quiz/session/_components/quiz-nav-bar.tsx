import { Button } from '@/components/ui/button'
import { ChangeAnswerButton } from './change-answer-button'
import { SubmitAnswerButton } from './submit-answer-button'

/**
 * The card's action slot: Submit (with a ghost Next) before an MC answer, a primary Next after, else
 * a ghost Next. In an exam a confirmed MC answer shows Change Answer beside Next; while changing,
 * Keep saved answer beside Confirm Answer.
 */
export type QuizSlotAction = 'submit' | 'next' | 'none' | 'change' | 'confirm-change'

type QuizNavBarProps = {
  currentIndex: number
  totalQuestions: number
  action: QuizSlotAction
  canSubmit: boolean
  submitting: boolean
  isExam: boolean
  /** False while a save of the question is unsettled. */
  canChange?: boolean
  /** Why Change Answer is off, shown on hover. */
  changeReason?: string
  onPrev: () => void
  onNext: () => void
  onSubmit: () => void
  onChange?: () => void
  onKeep?: () => void
}

type SlotProps = Omit<QuizNavBarProps, 'currentIndex' | 'totalQuestions' | 'onPrev'> & {
  isLast: boolean
}

// Distinct keys: Change Answer and Keep, Next and Confirm must never reuse one DOM button, or
// focus would stay on a button that now means something else.
function ChangeSlot({
  action,
  canChange,
  changeReason,
  canSubmit,
  submitting,
  isLast,
  ...on
}: Readonly<SlotProps>) {
  if (action === 'change') {
    return (
      <div className="flex gap-2">
        <ChangeAnswerButton disabled={!canChange} reason={changeReason} onClick={on.onChange} />
        <Button key="next" type="button" onClick={on.onNext} disabled={isLast}>
          Next &rsaquo;
        </Button>
      </div>
    )
  }
  return (
    <div className="flex gap-2">
      <Button key="keep" type="button" variant="outline" onClick={on.onKeep}>
        Keep saved answer
      </Button>
      <SubmitAnswerButton
        key="confirm"
        canSubmit={canSubmit}
        submitting={submitting}
        isExam
        onSubmit={on.onSubmit}
      />
    </div>
  )
}

function ActionSlot(props: Readonly<SlotProps>) {
  const { action, canSubmit, submitting, isExam, isLast, onNext, onSubmit } = props
  if (action === 'change' || action === 'confirm-change') return <ChangeSlot {...props} />
  if (action === 'next') {
    return (
      <Button type="button" onClick={onNext} disabled={isLast}>
        Next &rsaquo;
      </Button>
    )
  }
  const skip = (
    <Button type="button" variant="ghost" onClick={onNext} disabled={isLast || submitting}>
      Next &rsaquo;
    </Button>
  )
  if (action === 'none') return skip
  return (
    <div className="flex gap-2">
      {skip}
      <SubmitAnswerButton
        canSubmit={canSubmit}
        submitting={submitting}
        isExam={isExam}
        onSubmit={onSubmit}
      />
    </div>
  )
}

/** The question card's bottom row: ghost Previous left, one action slot right. */
export function QuizNavBar({
  currentIndex,
  totalQuestions,
  onPrev,
  ...slot
}: Readonly<QuizNavBarProps>) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Button type="button" variant="ghost" onClick={onPrev} disabled={currentIndex === 0}>
        &lsaquo; Previous
      </Button>
      <div className="ml-auto">
        <ActionSlot {...slot} isLast={currentIndex === totalQuestions - 1} />
      </div>
    </div>
  )
}
