'use client'

import type { CSSProperties, KeyboardEvent } from 'react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { BlankResult } from '../_utils/dialog-fill-helpers'

/** A template can repeat a blank index, so `el` shows in which box the student typed. */
export type OnBlankEnter = (index: number, el: HTMLInputElement) => void

type DialogBlankProps = {
  index: number
  value: string
  onChange: (index: number, value: string) => void
  disabled: boolean
  /** Grading result for this blank once submitted; absent before submit. */
  result: BlankResult | undefined
  onEnter?: OnBlankEnter
}

function blankClass(result: BlankResult | undefined): string {
  if (!result) return ''
  const border = result.isCorrect ? 'border-success' : 'border-danger'
  return `${border} disabled:bg-card dark:disabled:bg-card`
}

/**
 * The width follows the text of the student, never the answer: a width from the answer would show its
 * length. It is a custom property, because an inline `width` would beat the rules of globals.css.
 */
function blankWidthCh(value: string): string {
  return `${Math.max(15, value.length + 2)}ch`
}

function handleBlankKeyDown(
  e: KeyboardEvent<HTMLInputElement>,
  index: number,
  onEnter?: OnBlankEnter,
) {
  // This Enter confirms an input-method candidate, it is not a submit. Some browsers
  // show that only with keyCode 229.
  if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
  // Never let Enter reach a surrounding form and reload the page.
  e.preventDefault()
  onEnter?.(index, e.currentTarget)
}

/** `min-w-0` with the `max-width` in globals.css keeps a long answer inside the dialog panel. */
export function DialogBlank({
  index,
  value,
  onChange,
  disabled,
  result,
  onEnter,
}: Readonly<DialogBlankProps>) {
  return (
    <span className="inline-flex min-w-0 flex-col">
      <Input
        size="sm"
        type="text"
        value={value}
        onChange={(e) => onChange(index, e.target.value)}
        disabled={disabled}
        aria-label={`Blank ${index + 1}`}
        data-testid={`blank-${index}`}
        onKeyDown={(e) => handleBlankKeyDown(e, index, onEnter)}
        style={{ '--blank-w': blankWidthCh(value) } as CSSProperties}
        className={cn(
          'dialog-blank-input inline-block w-auto',
          result && 'disabled:opacity-100',
          blankClass(result),
        )}
      />
      {result && !result.isCorrect && (
        <span
          className="break-words text-caption text-muted-foreground"
          data-testid={`blank-canonical-${index}`}
        >
          {result.canonical}
        </span>
      )}
    </span>
  )
}
