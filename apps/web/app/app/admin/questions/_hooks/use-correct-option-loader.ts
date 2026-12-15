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
  /** Seeds both explanation fields the same way (#1397). */
  getSetExplanation: () => (text: string, imageUrl: string | null) => void
}

/**
 * Manages the edit dialog's open state plus the on-demand fetch of the
 * REVOKE-gated MC answer key (#823) and both explanation columns (#1397). They are
 * absent from the list query, so they are fetched in the open transition (trigger
 * click) — NOT useEffect — and seeded BEFORE opening so the radio renders
 * already-selected (no unselected flash). New questions open instantly with no
 * fetch. A failed load does not open the dialog: a save would overwrite the
 * stored explanation with the empty fields.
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
