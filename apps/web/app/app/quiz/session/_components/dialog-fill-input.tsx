'use client'

import { useRef } from 'react'
import { InsetPanel } from '@/components/kit/inset-panel'
import { BusyLabel } from '@/components/ui/busy-label'
import { Button } from '@/components/ui/button'
import { DialogLine } from './dialog-line'
import { useDialogFillInput } from './use-dialog-fill-input'

type DialogFillInputProps = {
  /** Stripped dialog template (`{{n}}` markers) from get_quiz_questions. */
  template: string
  onSubmit: (blanks: { index: number; text: string }[]) => void
  /** Disabled while a session-level submit is in flight. */
  disabled: boolean
  /** True while an answer of the session is checked, also of another question. */
  submitting?: boolean
  /** Whether an answer has been submitted (locks the inputs + drives reveal). */
  submitted?: boolean
  /** Per-blank grading results once submitted, keyed by blank index. */
  blanks?: { index: number; isCorrect: boolean; canonical: string }[]
  /** What the student typed previously, from a resumed draft. */
  submittedBlanks?: { index: number; text: string }[] | null
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: pre-existing; split when next edited (#1619)
export function DialogFillInput({
  template,
  onSubmit,
  disabled,
  submitting = false,
  submitted = false,
  blanks,
  submittedBlanks,
}: Readonly<DialogFillInputProps>) {
  const { lines, values, results, allFilled, handleChange, collectSubmission } = useDialogFillInput(
    template,
    blanks,
    submittedBlanks,
  )

  const rootRef = useRef<HTMLDivElement>(null)
  const locked = submitted
  const graded = locked && blanks != null
  const allBlanksCorrect = graded && blanks.every((b) => b.isCorrect)

  function handleSubmit() {
    // Enter ignores the `disabled` attribute of the button, so this checks again.
    if (disabled || submitting) return
    const payload = collectSubmission()
    if (payload) onSubmit(payload)
  }

  /**
   * Submits when all blanks are filled, else goes to the next empty blank in DOM order. It starts from
   * the element, because a template can repeat a blank index.
   */
  function handleEnter(_index: number, el: HTMLInputElement) {
    if (allFilled) {
      handleSubmit()
      return
    }
    const inputs = Array.from(rootRef.current?.querySelectorAll<HTMLInputElement>('input') ?? [])
    const from = inputs.indexOf(el)
    const next =
      inputs.slice(from + 1).find((el) => el.value.trim() === '') ??
      inputs.find((el) => el.value.trim() === '')
    next?.focus()
  }

  return (
    <div className="space-y-stack">
      <InsetPanel ref={rootRef} className="space-y-1 p-4">
        {lines.map((line, i) => (
          <DialogLine
            // biome-ignore lint/suspicious/noArrayIndexKey: stable parsed lines
            key={`line-${i}`}
            line={line}
            values={values}
            onChange={handleChange}
            disabled={disabled || submitting}
            results={results}
            locked={locked}
            onEnter={handleEnter}
          />
        ))}
      </InsetPanel>

      {graded && (
        <p role="status" aria-live="polite" className="sr-only">
          {allBlanksCorrect ? 'Correct' : 'Incorrect'}
        </p>
      )}

      {!locked && (
        <Button
          type="button"
          disabled={!allFilled || disabled || submitting}
          aria-busy={submitting || undefined}
          onClick={handleSubmit}
          className="w-full"
        >
          <span className="inline-flex items-center justify-center gap-2">
            <BusyLabel busy={submitting}>Submit Answer</BusyLabel>
          </span>
        </Button>
      )}
    </div>
  )
}
