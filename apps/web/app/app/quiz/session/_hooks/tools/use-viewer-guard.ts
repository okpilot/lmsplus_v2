'use client'

import { useEffect } from 'react'

/** A figure opens in the viewer only for a question that has an image and is not a diagram_label or dialog_fill surface. */
export function canOpenFigure(
  question: { question_image_url?: string | null; question_type?: string } | null | undefined,
): boolean {
  return (
    Boolean(question?.question_image_url) &&
    question?.question_type !== 'diagram_label' &&
    question?.question_type !== 'dialog_fill'
  )
}

/** The figure viewer must not open, or stay open, over a finish, takeover, leave or connection dialog. */
export function viewerAllowed(a: {
  showFinishDialog: boolean
  takenOver: boolean
  connectionBlocked: boolean
  discoveryConfirmOpen: boolean
  canOpenFigure: boolean
}): boolean {
  return (
    a.canOpenFigure &&
    !(a.showFinishDialog || a.takenOver || a.connectionBlocked || a.discoveryConfirmOpen)
  )
}

/** Closes an open viewer as soon as it stops being allowed. */
export function useViewerGuard(a: { open: boolean; allowed: boolean; close: () => void }) {
  const { open, allowed, close } = a
  useEffect(() => {
    if (open && !allowed) close()
  }, [open, allowed, close])
}
