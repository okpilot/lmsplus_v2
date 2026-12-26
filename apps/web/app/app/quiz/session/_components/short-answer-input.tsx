'use client'

import { useState } from 'react'
import { BusyLabel } from '@/components/ui/busy-label'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

type ShortAnswerInputProps = {
  onSubmit: (text: string) => void
  /** Disabled while a session-level submit is in flight. */
  disabled: boolean
  /** True while an answer of the session is checked, also of another question. */
  submitting?: boolean
  /** The student's already-submitted answer, if any. Presence locks the input. */
  submittedText?: string | null
  /** Grading outcome once an answer is submitted (drives the reveal). */
  isCorrect?: boolean | null
  /** Canonical answer revealed after submit. */
  correctAnswer?: string | null
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: pre-existing; split when next edited (#1619)
export function ShortAnswerInput({
  onSubmit,
  disabled,
  submitting = false,
  submittedText,
  isCorrect,
  correctAnswer,
}: Readonly<ShortAnswerInputProps>) {
  const [value, setValue] = useState('')
  const locked = submittedText != null
  const showResult = locked && isCorrect != null
  const display = locked ? submittedText : value
  const trimmed = value.trim()
  const canSubmit = trimmed !== '' && !disabled && !submitting && !locked

  function submit() {
    if (canSubmit) onSubmit(trimmed)
  }

  return (
    <div className="space-y-stack">
      <Input
        size="lg"
        type="text"
        // The input mounts again for each question, so each new question gets the focus.
        autoFocus
        value={display ?? ''}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          // This Enter confirms an input-method candidate, it is not a submit. Some browsers
          // show that only with keyCode 229.
          if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
            return
          }
          e.preventDefault()
          submit()
        }}
        // Not `|| submitting`: that is also true while another question is checked, and a disabled
        // input cannot take the focus of `autoFocus`.
        disabled={disabled || locked}
        aria-label="Your answer"
        data-testid="short-answer-input"
        className={cn(
          showResult && 'disabled:bg-card disabled:opacity-100 dark:disabled:bg-card',
          showResult && (isCorrect ? 'border-success' : 'border-danger'),
        )}
      />

      {showResult && (
        <p role="status" aria-live="polite" className="sr-only">
          {isCorrect ? 'Correct' : 'Incorrect'}
        </p>
      )}

      {showResult && !isCorrect && correctAnswer != null && (
        <p className="text-body text-muted-foreground" data-testid="revealed-answer">
          Correct answer: <span className="font-medium text-foreground">{correctAnswer}</span>
        </p>
      )}

      {!locked && (
        <Button
          type="button"
          disabled={!canSubmit}
          aria-busy={submitting || undefined}
          onClick={submit}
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
