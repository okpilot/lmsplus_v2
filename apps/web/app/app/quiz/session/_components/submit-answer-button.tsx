import { BusyLabel } from '@/components/ui/busy-label'
import { Button } from '@/components/ui/button'

type SubmitAnswerButtonProps = {
  canSubmit: boolean
  submitting: boolean
  isExam: boolean
  onSubmit: () => void
}

/** Submit (study) or Confirm (exam) for a multiple-choice answer. */
export function SubmitAnswerButton({
  canSubmit,
  submitting,
  isExam,
  onSubmit,
}: Readonly<SubmitAnswerButtonProps>) {
  return (
    <Button
      type="button"
      data-testid="submit-answer"
      onClick={onSubmit}
      disabled={!canSubmit || submitting}
      aria-busy={submitting || undefined}
    >
      <BusyLabel busy={submitting}>{isExam ? 'Confirm Answer' : 'Submit Answer'}</BusyLabel>
    </Button>
  )
}
