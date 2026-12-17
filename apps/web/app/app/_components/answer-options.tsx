'use client'

import { Check, Lock, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']

/** The letter shown beside an option; undefined when the id is not one of the options. */
export function optionLetter(
  options: readonly { id: string }[],
  id: string | undefined,
): string | undefined {
  if (id === undefined) return undefined
  const index = options.findIndex((o) => o.id === id)
  if (index < 0) return undefined
  return LETTERS[index] ?? String(index + 1)
}

type Option = {
  id: string
  text: string
}

type AnswerOptionsProps = {
  options: Option[]
  disabled: boolean
  correctOptionId?: string | null
  selectedOptionId?: string | null
  /**
   * The stored exam answer while the student changes it: marked "Saved answer", separate from the
   * new pick, and focused when the options mount.
   */
  savedOptionId?: string | null
  onSelectionChange?: (id: string | null) => void
  isExam?: boolean
  /**
   * Option currently highlighted via keyboard (↑/↓). Drives a focus ring only —
   * deliberately separate from `selectedOptionId`, which carries lock/result
   * semantics. Submitting the highlight is handled by the keyboard hook.
   */
  keyboardHighlightedId?: string | null
  /** A pick restored when the options mount; ignored while the question is locked on its answer. */
  initialSelectedId?: string | null
}

const SELECTED_STYLE = {
  card: 'border-primary ring-surface ring-primary text-primary-text',
  circle: 'bg-primary text-primary-foreground',
}
const SAVED_CARD = 'border-border bg-muted'

function focusElement(el: HTMLElement | null) {
  el?.focus()
}

function getOptionStyle(opts: {
  showResult: boolean
  isCorrect: boolean
  isWrongSelection: boolean
  isSelected: boolean
  isExamLocked: boolean
  isSaved: boolean
}): { card: string; circle: string; result?: 'correct' | 'wrong' } {
  if (opts.showResult && opts.isCorrect)
    return {
      card: 'border-success',
      circle: 'bg-success-solid text-success-foreground',
      result: 'correct',
    }
  if (opts.showResult && opts.isWrongSelection)
    return {
      card: 'border-danger',
      circle: 'bg-danger-solid text-danger-foreground',
      result: 'wrong',
    }
  // Exam mode: a confirmed answer is grey and locked, with no correctness signal
  if (opts.isExamLocked) return { card: SAVED_CARD, circle: 'bg-foreground text-background' }
  if (opts.isSelected && !opts.showResult) return SELECTED_STYLE
  if (opts.isSaved) return { card: SAVED_CARD, circle: 'border border-current' }
  return {
    card: 'border-border hover:border-primary-border-hover',
    circle: 'border border-current',
  }
}

function ResultMark({
  result,
  picked,
  locked,
  saved,
}: Readonly<{ result?: 'correct' | 'wrong'; picked: boolean; locked: boolean; saved: boolean }>) {
  if (locked)
    return <Lock aria-hidden className="ml-auto size-icon shrink-0 text-muted-foreground" />
  if (saved) return <span className="ml-auto text-caption text-muted-foreground">Saved answer</span>
  if (result === 'correct')
    return (
      <>
        <Check aria-hidden className="ml-auto size-icon shrink-0 text-success" />
        <span className="sr-only">{picked ? 'Your answer, correct' : 'Correct answer'}</span>
      </>
    )
  if (result === 'wrong')
    return (
      <>
        <X aria-hidden className="ml-auto size-icon shrink-0 text-danger" />
        <span className="sr-only">Your answer, incorrect</span>
      </>
    )
  return null
}

type OptionRowProps = {
  option: Option
  letter: string
  disabled: boolean
  correctOptionId?: string | null
  lockedSelection?: string | null
  isSelected: boolean
  isSaved: boolean
  isExam: boolean
  highlighted: boolean
  onPick: () => void
}

function OptionRow({
  option,
  letter,
  disabled,
  correctOptionId,
  lockedSelection,
  isSelected,
  isSaved,
  isExam,
  highlighted,
  onPick,
}: Readonly<OptionRowProps>) {
  const showResult = lockedSelection != null && correctOptionId != null
  const examLocked = isExam && lockedSelection != null
  const isCorrect = option.id === correctOptionId
  const { card, circle, result } = getOptionStyle({
    showResult,
    isCorrect,
    isWrongSelection: option.id === lockedSelection && !isCorrect,
    isSelected,
    isExamLocked: examLocked && isSelected,
    isSaved,
  })
  // No ring once a result is shown (study) or the exam answer is locked —
  // the option is no longer actionable, so a highlight would mislead.
  const isKeyboardHighlighted = !showResult && !examLocked && highlighted
  return (
    <Button
      variant="bare"
      type="button"
      data-testid={`option-${option.id}`}
      data-answer-option=""
      data-selected={isSelected && !showResult ? 'true' : undefined}
      data-result={result}
      data-kb-highlighted={isKeyboardHighlighted ? 'true' : undefined}
      ref={isSaved ? focusElement : undefined}
      disabled={disabled || examLocked}
      onClick={onPick}
      className={cn(
        'flex w-full items-center gap-3 rounded-control border px-4 py-3 text-left text-body transition-colors focus-visible:-outline-offset-focus',
        card,
        isKeyboardHighlighted && 'outline-solid outline-focus outline-offset-focus outline-ring',
        disabled && !showResult && 'opacity-disabled',
      )}
    >
      <span
        className={`flex size-avatar shrink-0 items-center justify-center rounded-pill text-caption font-semibold ${circle}`}
      >
        {letter}
      </span>
      <span>{option.text}</span>
      <ResultMark
        result={result}
        picked={option.id === lockedSelection}
        locked={examLocked && isSelected}
        saved={isSaved}
      />
    </Button>
  )
}

export function AnswerOptions({
  options,
  disabled,
  correctOptionId,
  selectedOptionId: lockedSelection,
  savedOptionId,
  onSelectionChange,
  isExam,
  keyboardHighlightedId,
  initialSelectedId,
}: Readonly<AnswerOptionsProps>) {
  const [selected, setSelected] = useState<string | null>(initialSelectedId ?? null)
  const currentSelection = lockedSelection ?? selected
  const showResult = lockedSelection != null && correctOptionId != null

  function handleSelect(id: string) {
    if (showResult || disabled || (isExam && lockedSelection != null)) return
    setSelected(id)
    onSelectionChange?.(id)
  }

  return (
    <div className="space-y-2">
      {options.map((option, index) => (
        <OptionRow
          key={option.id}
          option={option}
          letter={LETTERS[index] ?? String(index + 1)}
          disabled={disabled}
          correctOptionId={correctOptionId}
          lockedSelection={lockedSelection}
          isSelected={currentSelection === option.id}
          isSaved={option.id === savedOptionId}
          isExam={!!isExam}
          highlighted={option.id === keyboardHighlightedId}
          onPick={() => handleSelect(option.id)}
        />
      ))}
    </div>
  )
}
