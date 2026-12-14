'use client'

import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react'
import { FLOATING_SURFACE } from '@/components/ui/floating-surface'
import type { Pt } from '@/lib/quiz-tools/figure-marks'
import { cn } from '@/lib/utils'
import { useIsDesktop } from '../../_hooks/tools/use-is-desktop'
import { useTitleBarDrag } from '../../_hooks/tools/use-title-bar-drag'
import { useToolWindowKeys } from '../../_hooks/tools/use-tool-window-keys'
import { useToolWindowPos } from '../../_hooks/tools/use-tool-window-pos'
import { ToolTitleBar } from './tool-title-bar'

type ToolWindowProps = {
  toolId: string
  titleId: string
  title: string
  pos: Pt | undefined
  /** Width class applied from `sm` up. */
  widthClass?: string
  onMove: (pos: Pt) => void
  onClose: () => void
  /** Keys pressed with focus inside the window; Escape is handled here. */
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void
  /** Read once on mount: true takes focus. Default: no focus. */
  focusOnMount?: () => boolean
  /** Rank in the window stack: 0 is the back-most. */
  stack?: number
  /** Called when a pointer goes down inside the window. */
  onFront?: () => void
  /** The window element, for a caller that sizes or measures it. */
  rootRef?: RefObject<HTMLDivElement | null>
  style?: CSSProperties
  className?: string
  /** Extra `data-*` attributes on the window element. */
  dataAttrs?: Readonly<Record<`data-${string}`, string | number>>
  children: ReactNode
}

/**
 * Tool window. Non-modal from `sm`; modal below `sm`. From `sm`: fixed, draggable by the
 * title bar, clamped to the viewport. Below `sm`: full screen, `aria-modal`, Tab wraps
 * inside. Escape closes it only with focus inside.
 */
export function ToolWindow({
  toolId,
  titleId,
  title,
  pos,
  widthClass,
  onMove,
  onClose,
  onKeyDown,
  focusOnMount,
  stack = 0,
  onFront,
  rootRef,
  style,
  className,
  dataAttrs,
  children,
}: Readonly<ToolWindowProps>) {
  const local = useRef<HTMLDivElement>(null)
  const root = rootRef ?? local
  const desktop = useIsDesktop()
  useToolWindowPos({ root, pos, desktop, onMove })
  const drag = useTitleBarDrag({ root, pos, desktop, onMove })

  // A committed position replaces the drag transform in the same commit.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `pos` is the trigger, not a read value
  useLayoutEffect(() => {
    if (root.current) root.current.style.transform = ''
  }, [pos])

  // biome-ignore lint/correctness/useExhaustiveDependencies: read once on mount
  useEffect(() => {
    if (focusOnMount?.()) root.current?.focus({ preventScroll: true })
  }, [])

  const handleKeyDown = useToolWindowKeys({ root, desktop, onClose, onKeyDown })

  return (
    <div
      ref={root}
      role="dialog"
      aria-labelledby={titleId}
      aria-modal={!desktop || undefined}
      tabIndex={-1}
      data-quiz-tool={toolId}
      {...dataAttrs}
      onKeyDown={handleKeyDown}
      onPointerDownCapture={onFront}
      style={{
        ...style,
        zIndex: `calc(var(--z-index-tools) + ${stack})`,
        ...(desktop && pos ? { left: pos.x, top: pos.y } : undefined),
      }}
      className={cn(
        FLOATING_SURFACE,
        'fixed inset-0 z-tools flex flex-col outline-none sm:inset-auto sm:rounded-sheet sm:shadow-overlay sm:max-h-(--dialog-max-h)',
        widthClass,
        className,
      )}
    >
      <ToolTitleBar titleId={titleId} title={title} drag={drag} onClose={onClose} />
      <div className="min-h-0 flex-1 overflow-y-auto max-sm:flex max-sm:flex-col">{children}</div>
    </div>
  )
}
