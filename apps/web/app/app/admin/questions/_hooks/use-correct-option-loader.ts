'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { getCorrectOption } from '../actions/get-correct-option'
import type { CorrectOptionId } from './build-initial-form-state'

function toCorrectOptionId(value: string | null): CorrectOptionId {
  return value === 'a' || value === 'b' || value === 'c' || value === 'd' ? value : ''
}

type Args = {
  questionId: string | undefined
  isEdit: boolean
  /**
   * Seeds the form's correct-answer radio before the dialog opens. Read at
   * callback time (not render) so the form-state hook — which itself reads this
   * hook's `open` — can supply it without a render-order cycle.
   */
  getSetCorrectOptionId: () => (value: CorrectOptionId) => void
  /** Seeds both explanation fields the same way. */
  getSetExplanation: () => (text: string, imageUrl: string | null) => void
}

/**
 * Open state of the question dialog. The list query cannot read the answer key and the explanation
 * columns, so a click on the trigger loads them first and then opens the dialog with the correct
 * answer already selected. A failed load does not open the dialog: a save from it would replace the
 * stored explanation image with null.
 */
export function useCorrectOptionLoader({
  questionId,
  isEdit,
  getSetCorrectOptionId,
  getSetExplanation,
}: Args) {
  const [open, setOpen] = useState(false)
  const [isPending, startTransition] = useTransition()

  function handleOpenChange(next: boolean) {
    if (isPending) return
    if (!next) {
      setOpen(false)
      return
    }
    if (!isEdit || !questionId) {
      setOpen(true)
      return
    }
    startTransition(async () => {
      try {
        const loaded = await getCorrectOption(questionId)
        // explanation_text is NOT NULL: null means the read returned no row.
        if (loaded.explanationText === null) throw new Error('question not loaded')
        getSetCorrectOptionId()(toCorrectOptionId(loaded.correctOptionId))
        getSetExplanation()(loaded.explanationText, loaded.explanationImageUrl)
      } catch (err) {
        // A failed read or a network/infra failure reaching the Server Action.
        console.error('[useCorrectOptionLoader] getCorrectOption failed:', err)
        toast.error('Could not load the question — please try again.')
        return
      }
      setOpen(true)
    })
  }

  return { open, setOpen, isPending, startTransition, handleOpenChange }
}
