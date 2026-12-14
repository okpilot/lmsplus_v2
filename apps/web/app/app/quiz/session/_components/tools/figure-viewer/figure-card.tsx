'use client'

import { GripHorizontal, Minus, Plus, X } from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { FLOATING_SURFACE } from '@/components/ui/floating-surface'
import type { Pt } from '@/lib/quiz-tools/figure-marks'
import { cn } from '@/lib/utils'
import { useCardPlacement } from '../../../_hooks/tools/use-card-placement'
import { useTitleBarDrag } from '../../../_hooks/tools/use-title-bar-drag'

type FigureCardProps = {
  questionNumber: number
  /** Stem text shown in the header while minimised. */
  summary: string
  pos: Pt | undefined
  minimised: boolean
  desktop: boolean
  onMove: (pos: Pt) => void
  onMinimised: (minimised: boolean) => void
  onClose: () => void
  children: ReactNode
}

/** Phone Escape closes the panel only, never the viewer. Docked answer events follow the DOM, not the React tree. */
function usePhoneEscape(
  root: RefObject<HTMLElement | null>,
  desktop: boolean,
  onClose: () => void,
) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    const el = root.current
    if (desktop || !el) return
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      e.preventDefault()
      onCloseRef.current()
    }
    el.addEventListener('keydown', onKeyDown)
    return () => el.removeEventListener('keydown', onKeyDown)
  }, [root, desktop])
}

/**
 * Floating question card inside the figure stage container. Desktop: draggable by the header,
 * foldable to the header bar. Phone: a panel filling the container, closed with its X.
 */
export function FigureCard({
  questionNumber,
  summary,
  pos,
  minimised,
  desktop,
  onMove,
  onMinimised,
  onClose,
  children,
}: Readonly<FigureCardProps>) {
  const root = useRef<HTMLDivElement>(null)
  const { container, markFold } = useCardPlacement({ root, pos, minimised, desktop, onMove })
  const drag = useTitleBarDrag({ root, container, pos, desktop, onMove })
  const folded = desktop && minimised

  // A committed position replaces the drag transform in the same commit.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `pos` is the trigger, not a read value
  useLayoutEffect(() => {
    if (root.current) root.current.style.transform = ''
  }, [pos])

  useEffect(() => {
    if (!desktop) root.current?.focus({ preventScroll: true })
  }, [desktop])

  usePhoneEscape(root, desktop, onClose)

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would add form semantics and layout quirks to a floating card
    <div
      ref={root}
      role="group"
      aria-label="Question"
      tabIndex={desktop ? undefined : -1}
      data-quiz-tool="question-card"
      style={desktop ? { left: pos?.x ?? 0, top: pos?.y ?? 0 } : undefined}
      className={cn(
        FLOATING_SURFACE,
        'absolute z-sticky flex max-h-full flex-col outline-none',
        desktop ? 'w-dialog max-w-full rounded-sheet shadow-overlay' : 'inset-0 rounded-none',
      )}
    >
      <CardHeader
        title={`Question ${questionNumber}`}
        summary={folded ? summary : undefined}
        drag={desktop ? drag : undefined}
        minimise={
          desktop
            ? {
                minimised,
                onToggle: () => {
                  markFold()
                  onMinimised(!minimised)
                },
              }
            : undefined
        }
        onClose={onClose}
      />
      <div hidden={folded} className="min-h-0 flex-1 space-y-stack overflow-y-auto p-stack">
        {children}
      </div>
    </div>
  )
}

type DragHandlers = ReturnType<typeof useTitleBarDrag>

function CardHeader({
  title,
  summary,
  drag,
  minimise,
  onClose,
}: Readonly<{
  title: string
  summary: string | undefined
  drag: DragHandlers | undefined
  minimise: { minimised: boolean; onToggle: () => void } | undefined
  onClose: () => void
}>) {
  return (
    <div
      {...drag}
      className="flex min-h-control shrink-0 touch-none items-center gap-2 border-b border-border pr-1 pl-3 select-none sm:cursor-grab sm:active:cursor-grabbing"
    >
      {drag && <GripHorizontal className="size-icon-sm text-muted-foreground" aria-hidden />}
      <span className="text-label-strong text-foreground">{title}</span>
      {summary && <span className="min-w-0 flex-1 truncate text-muted-foreground">{summary}</span>}
      <div className="ml-auto flex items-center">
        {minimise && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={minimise.minimised ? 'Restore question' : 'Minimise question'}
            aria-expanded={!minimise.minimised}
            onClick={minimise.onToggle}
          >
            {minimise.minimised ? <Plus /> : <Minus />}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close question card"
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
    </div>
  )
}
