// Per-question-type answer control wrappers, hoisted out of answer-input.tsx to
// keep that file focused — the switch grew a 5th (diagram_label) arm.
import { AnswerOptions } from '@/app/app/_components/answer-options'
import { Alert, AlertDescription } from '@/components/ui/alert'
import type { QuizState } from '../_hooks/use-quiz-state'
import { DialogFillInput } from './dialog-fill-input'
import { DiagramLabelInput, OrderingInput } from './lazy-answer-inputs'
import { ShortAnswerInput } from './short-answer-input'

export type Question = NonNullable<QuizState['question']>

type ControlProps = Readonly<{ s: QuizState; question: Question }>

// Fail-closed placeholder shared by the ordering/diagram_label controls when the
// delivered payload violates its render invariant (a data-import bug, since prod
// data is CHECK-enforced). Extracted so the two clones can't drift in wording.
function MissingConfigAlert() {
  return (
    <Alert role="alert" tone="neutral">
      <AlertDescription>
        This question could not be loaded. Please refresh the page.
      </AlertDescription>
    </Alert>
  )
}

export function ShortAnswerAnswer({ s, question }: Readonly<ControlProps>) {
  const fb = s.currentFeedback?.questionType === 'short_answer' ? s.currentFeedback : null
  return (
    <ShortAnswerInput
      key={question.id}
      onSubmit={s.handleTextAnswer}
      disabled={s.submitting}
      submitting={s.answering}
      submittedText={s.existingAnswer?.responseText ?? null}
      isCorrect={fb?.isCorrect ?? null}
      correctAnswer={fb?.correctAnswer ?? null}
    />
  )
}

export function DialogFillAnswer({ s, question }: Readonly<ControlProps>) {
  const fb = s.currentFeedback?.questionType === 'dialog_fill' ? s.currentFeedback : null
  return (
    <DialogFillInput
      key={question.id}
      template={question.dialog_template ?? ''}
      onSubmit={s.handleDialogFillAnswer}
      disabled={s.submitting}
      submitting={s.answering}
      submitted={s.existingAnswer != null}
      blanks={fb?.blanks}
      submittedBlanks={s.existingAnswer?.blankAnswers ?? null}
    />
  )
}

export function OrderingAnswer({ s, question }: Readonly<ControlProps>) {
  const fb = s.currentFeedback?.questionType === 'ordering' ? s.currentFeedback : null
  // Defensive: an ordering question must carry ≥2 items (the invariant this control
  // renders). A null/empty/one-item payload can only arise from a data-import bug
  // (prod data is CHECK-enforced ≥2); fail closed with a refresh prompt rather than a
  // blank or nonsensical single-item drag area the student could still submit.
  const items = question.ordering_items
  if (!items || items.length < 2) return <MissingConfigAlert />
  return (
    <OrderingInput
      key={question.id}
      items={items}
      onSubmit={s.handleOrderingAnswer}
      disabled={s.submitting}
      submitting={s.answering}
      submitted={s.existingAnswer != null}
      correctOrder={fb?.correctOrder}
      submittedOrder={s.existingAnswer?.order}
    />
  )
}

export function DiagramLabelAnswer({ s, question }: Readonly<ControlProps>) {
  const fb = s.currentFeedback?.questionType === 'diagram_label' ? s.currentFeedback : null
  // Defensive: a diagram_label question must carry a delivered config with at
  // least one zone and one label (the invariant this control renders). A
  // null/empty payload can only arise from a data-import bug (prod data is
  // CHECK-enforced); fail closed with a refresh prompt rather than a broken or
  // empty diagram surface the student could still submit.
  const config = question.diagram_config
  if (!config || config.zones.length === 0 || config.labels.length === 0)
    return <MissingConfigAlert />
  return (
    <DiagramLabelInput
      key={question.id}
      imageRef={config.image_ref}
      zones={config.zones}
      labels={config.labels}
      onSubmit={s.handleDiagramLabelAnswer}
      disabled={s.submitting}
      submitting={s.answering}
      submitted={s.existingAnswer != null}
      correctMapping={fb?.correctMapping}
      submittedMapping={s.existingAnswer?.mapping}
    />
  )
}

type McAnswerProps = Readonly<{
  s: QuizState
  question: Question
  onSelectionChange?: (id: string | null) => void
  keyboardHighlightedId?: string | null
  /** The pick kept for this question; restored when the options mount. */
  pendingOptionId?: string | null
}>

export function McAnswer({
  s,
  question,
  onSelectionChange,
  keyboardHighlightedId,
  pendingOptionId,
}: Readonly<McAnswerProps>) {
  const fb = s.currentFeedback?.questionType === 'multiple_choice' ? s.currentFeedback : null
  const saved = s.existingAnswer?.selectedOptionId
  return (
    <AnswerOptions
      // A new change count starts the options over: the local pick is cleared.
      key={`${question.id}:${s.changeCount}`}
      options={question.options}
      // Options stay clickable mid-RPC (lockedRef prevents re-entry); only a
      // session submit disables them. The card's action slot owns Submit.
      disabled={s.submitting}
      selectedOptionId={s.changing ? null : (saved ?? null)}
      savedOptionId={s.changing && s.answerSaved ? saved : null}
      correctOptionId={fb?.correctOptionId ?? null}
      onSelectionChange={onSelectionChange}
      isExam={s.isExam}
      keyboardHighlightedId={keyboardHighlightedId}
      initialSelectedId={pendingOptionId}
    />
  )
}

export function UnsupportedQuestionType({ message }: Readonly<{ message: string }>) {
  return (
    <Alert role="alert" tone="danger" size="compact">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}
