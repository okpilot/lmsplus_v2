'use client'

import { Circle, Eraser, Minus, Pencil, Redo2, Square, Trash2, Undo2 } from 'lucide-react'
import type { ComponentType } from 'react'
import { Button } from '@/components/ui/button'
import { MARK_COLOURS } from '@/lib/quiz-tools/figure-marks'
import { INK_COLOURS, INK_LABEL, SHAPE_LABEL, SHAPES, type ToolChoice } from '@/lib/quiz-tools/ink'
import type { InkState } from '@/lib/quiz-tools/tools-state'

type FigureAnnotationBarProps = {
  ink: InkState
  onInk: (ink: Partial<InkState>) => void
  canUndo: boolean
  canRedo: boolean
  canClear: boolean
  onUndo: () => void
  onRedo: () => void
  onClear: () => void
}

const SHAPE_ICON: Record<ToolChoice, ComponentType> = {
  pen: Pencil,
  line: Minus,
  rect: Square,
  ellipse: Circle,
  eraser: Eraser,
}

type InkProps = Pick<FigureAnnotationBarProps, 'ink' | 'onInk'>

function ShapeGroup({ ink, onInk }: Readonly<InkProps>) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a <fieldset> brings default border/legend layout
    <div role="group" aria-label="Shape" className="flex items-center gap-1">
      {SHAPES.map((shape) => {
        const Icon = SHAPE_ICON[shape]
        return (
          <Button
            key={shape}
            type="button"
            variant="toggle"
            size="icon"
            aria-label={SHAPE_LABEL[shape]}
            aria-pressed={ink.shape === shape}
            onClick={() => onInk({ shape })}
          >
            <Icon />
          </Button>
        )
      })}
    </div>
  )
}

function ColourGroup({ ink, onInk }: Readonly<InkProps>) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a <fieldset> brings default border/legend layout
    <div role="group" aria-label="Colour" className="flex items-center gap-1">
      {MARK_COLOURS.map((colour) => (
        <Button
          key={colour}
          type="button"
          variant="bare"
          aria-label={INK_LABEL[colour]}
          aria-pressed={ink.colour === colour}
          onClick={() => onInk({ colour })}
          className="inline-flex min-h-control min-w-control items-center justify-center rounded-pill outline-none focus-visible:ring-focus focus-visible:ring-ring"
        >
          <span
            style={{ backgroundColor: INK_COLOURS[colour] }}
            className={`size-control-sm rounded-pill ${ink.colour === colour ? 'ring-select ring-ring' : 'ring-surface ring-border'}`}
          />
        </Button>
      ))}
    </div>
  )
}

type HistoryProps = Omit<FigureAnnotationBarProps, 'ink' | 'onInk'>

function HistoryGroup(p: Readonly<HistoryProps>) {
  const items = [
    { label: 'Undo', Icon: Undo2, on: p.canUndo, click: p.onUndo },
    { label: 'Redo', Icon: Redo2, on: p.canRedo, click: p.onRedo },
    { label: 'Clear all marks', Icon: Trash2, on: p.canClear, click: p.onClear },
  ]
  return (
    <div className="flex items-center gap-1">
      {items.map(({ label, Icon, on, click }) => (
        <Button
          key={label}
          type="button"
          variant="ghost"
          size="icon"
          aria-label={label}
          disabled={!on}
          focusableWhenDisabled
          className="aria-disabled:opacity-disabled"
          onClick={click}
        >
          <Icon />
        </Button>
      ))}
    </div>
  )
}

/** Second toolbar row, shown while Draw is on: shape or Eraser, colour, Undo, Redo, Clear. */
export function FigureAnnotationBar({
  ink,
  onInk,
  ...history
}: Readonly<FigureAnnotationBarProps>) {
  return (
    <div
      role="toolbar"
      aria-label="Drawing tools"
      className="flex min-h-control-lg shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-popover px-2 py-1"
    >
      <ShapeGroup ink={ink} onInk={onInk} />
      <ColourGroup ink={ink} onInk={onInk} />
      <HistoryGroup {...history} />
    </div>
  )
}
