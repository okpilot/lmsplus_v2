import {
  FlipHorizontal2,
  Hand,
  Maximize,
  Pencil,
  Redo2,
  Slash,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { FcSide } from '@/lib/quiz-tools/tools-state'
import type { FcMode } from './fc-pointer-types'

const OTHER: Record<FcSide, FcSide> = { calculator: 'wind', wind: 'calculator' }
const SIDE_LABEL: Record<FcSide, string> = { calculator: 'calculator side', wind: 'wind side' }

export type FcControlProps = {
  zoom: number
  mode: FcMode
  side: FcSide
  canUndo: boolean
  canRedo: boolean
  canClear: boolean
  onMode: (mode: FcMode) => void
  onZoom: (dir: 'in' | 'out' | 'fit') => void
  onUndo: () => void
  onRedo: () => void
  onClear: () => void
  onSide: (side: FcSide) => void
}

function Toggle({
  label,
  hint,
  on,
  disabled,
  onClick,
  children,
}: Readonly<{
  label: string
  hint?: string
  on: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}>) {
  return (
    <Button
      type="button"
      variant="toggle"
      size="icon-sm"
      aria-label={label}
      title={hint ?? label}
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}

function Plain({
  label,
  disabled,
  onClick,
  children,
}: Readonly<{
  label: string
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}>) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}

/** Zoom, pan and fit; then pencil, line, undo, redo, clear and flip. */
export function FlightComputerControls(p: Readonly<FcControlProps>) {
  const pick = (m: FcMode) => p.onMode(p.mode === m ? 'off' : m)
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="flex items-center justify-center gap-0.5">
        <Plain label="Zoom out of face" onClick={() => p.onZoom('out')}>
          <ZoomOut />
        </Plain>
        <span className="min-w-10 text-center text-caption text-muted-foreground tabular-nums">
          {Math.round(p.zoom * 100)}%
        </span>
        <Plain label="Zoom in on face" onClick={() => p.onZoom('in')}>
          <ZoomIn />
        </Plain>
        <Toggle
          label="Pan"
          hint="Pan: drag the face when zoomed in"
          on={p.mode === 'pan'}
          disabled={p.zoom <= 1}
          onClick={() => pick('pan')}
        >
          <Hand />
        </Toggle>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Fit face"
          title="Fit to window"
          onClick={() => p.onZoom('fit')}
        >
          <Maximize />
          Fit
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-1">
        <Toggle
          label="Pencil"
          hint="Pencil (freehand)"
          on={p.mode === 'path'}
          onClick={() => pick('path')}
        >
          <Pencil />
        </Toggle>
        <Toggle label="Straight line" on={p.mode === 'line'} onClick={() => pick('line')}>
          <Slash />
        </Toggle>
        <Plain label="Undo" disabled={!p.canUndo} onClick={p.onUndo}>
          <Undo2 />
        </Plain>
        <Plain label="Redo" disabled={!p.canRedo} onClick={p.onRedo}>
          <Redo2 />
        </Plain>
        <Plain label="Clear pencil marks" disabled={!p.canClear} onClick={p.onClear}>
          <Trash2 />
        </Plain>
        <Button type="button" variant="outline" size="sm" onClick={() => p.onSide(OTHER[p.side])}>
          <FlipHorizontal2 />
          Flip to {SIDE_LABEL[OTHER[p.side]]}
        </Button>
      </div>
    </div>
  )
}
