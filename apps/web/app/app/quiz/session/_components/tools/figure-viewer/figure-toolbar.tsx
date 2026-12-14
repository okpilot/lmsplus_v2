'use client'

import { Calculator, ClipboardList, Maximize, PenLine, X, ZoomIn, ZoomOut } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { DialogClose } from '@/components/ui/dialog'
import type { QuizTools } from '../../../_hooks/tools/use-quiz-tools'

type FigureToolbarProps = {
  zoom: number
  onZoomIn: () => void
  onZoomOut: () => void
  onFit: () => void
  tools: Pick<QuizTools, 'calculatorOpen' | 'openCalculator' | 'closeCalculator'>
  /** The question card: shown or hidden. */
  card: { open: boolean; onToggle: () => void }
  /** Drawing on the figure: the Draw toggle. */
  draw?: { on: boolean; onToggle: () => void }
  /** Exam countdown, shown beside the buttons. */
  timer?: ReactNode
}

/** Top bar of the figure viewer: zoom, Fit, Calculator, Question, Draw, optional exam timer, Close. */
export function FigureToolbar({
  zoom,
  onZoomIn,
  onZoomOut,
  onFit,
  tools,
  card,
  draw,
  timer,
}: Readonly<FigureToolbarProps>) {
  const { calculatorOpen, openCalculator, closeCalculator } = tools
  return (
    <div
      role="toolbar"
      aria-label="Figure tools"
      className="flex min-h-control-lg shrink-0 flex-wrap items-center gap-1 border-b border-border bg-popover px-2 py-1"
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Zoom out"
        onClick={onZoomOut}
      >
        <ZoomOut />
      </Button>
      <span className="min-w-10 text-center text-caption text-muted-foreground tabular-nums">
        {Math.round(zoom * 100)}%
      </span>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={onZoomIn}>
        <ZoomIn />
      </Button>
      <Button type="button" variant="ghost" size="sm" aria-label="Fit to screen" onClick={onFit}>
        <Maximize />
        <span className="max-sm:hidden">Fit</span>
      </Button>
      <Button
        type="button"
        variant="toggle"
        size="icon-sm"
        aria-label="Calculator"
        data-testid="viewer-calculator"
        data-calculator-toggle=""
        aria-pressed={calculatorOpen}
        onClick={(e) => (calculatorOpen ? closeCalculator() : openCalculator(e.currentTarget))}
      >
        <Calculator />
      </Button>
      <Button
        type="button"
        variant="toggle"
        size="icon-sm"
        aria-label="Question"
        data-card-toggle=""
        aria-pressed={card.open}
        onClick={card.onToggle}
      >
        <ClipboardList />
      </Button>
      {draw && (
        <Button
          type="button"
          variant="toggle"
          size="icon-sm"
          aria-label="Draw"
          data-testid="draw-toggle"
          aria-pressed={draw.on}
          onClick={draw.onToggle}
        >
          <PenLine />
        </Button>
      )}
      <div className="ml-auto flex items-center gap-3">
        {timer}
        <DialogClose
          render={<Button type="button" variant="ghost" size="icon" aria-label="Close" />}
        >
          <X />
        </DialogClose>
      </div>
    </div>
  )
}
