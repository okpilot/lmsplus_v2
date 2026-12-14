'use client'

import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { Dialog, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import type { useQuizSession } from '../../../_hooks/use-quiz-session'
import { CalculatorWindow } from '../calculator/calculator-window'
import { FigureViewerBody } from './figure-viewer-body'
import type { ViewerTimerProps } from './viewer-timer'

type FigureViewerHostProps = {
  session: Pick<ReturnType<typeof useQuizSession>, 'tools' | 'viewerVisible' | 's' | 'ui'>
  imageUrl: string
  questionId: string
  examTimer?: ViewerTimerProps
}

/** Focus the open calculator, else the figure stage. */
const initialFocus = () =>
  document
    .querySelector<HTMLElement>('[data-figure-stage]')
    ?.closest('[role="dialog"]')
    ?.querySelector<HTMLElement>('[data-quiz-tool="calculator"]') ??
  document.querySelector<HTMLElement>('[data-figure-stage]')

/**
 * Full-screen modal over the quiz. No transform or animation on the popup: a transformed
 * ancestor would re-root the calculator's `position: fixed`.
 */
export function FigureViewerHost({
  session,
  imageUrl,
  questionId,
  examTimer,
}: Readonly<FigureViewerHostProps>) {
  const { tools, viewerVisible } = session
  return (
    <Dialog
      open={viewerVisible}
      onOpenChange={(next, details) => {
        if (next) return
        if (details.reason === 'escape-key' && tools.calculatorOpen) {
          details.cancel()
          tools.closeCalculator()
          return
        }
        tools.closeViewer()
      }}
    >
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Popup
          initialFocus={initialFocus}
          className="fixed inset-0 z-overlay flex flex-col overflow-hidden bg-popover text-popover-foreground outline-none sm:inset-6 sm:rounded-sheet sm:shadow-overlay sm:ring-surface sm:ring-border"
        >
          <DialogTitle className="sr-only">Figure viewer</DialogTitle>
          <FigureViewerBody
            key={questionId}
            questionId={questionId}
            imageUrl={imageUrl}
            tools={tools}
            session={session}
            examTimer={examTimer}
          />
          {tools.calculatorOpen && <CalculatorWindow tools={tools} />}
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  )
}
