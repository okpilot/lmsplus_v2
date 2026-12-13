'use client'

import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react'
import { FLOATING_SURFACE } from '@/components/ui/floating-surface'
import type { Pt } from '@/lib/quiz-tools/figure-marks'
import { cn } from '@/lib/utils'
import { useIsDesktop } from '../../_hooks/tools/use-is-desktop'
import { useTitleBarDrag } from '../../_hooks/tools/use-title-bar-drag'
import { useToolWindowPos } from '../../_hooks/tools/use-tool-window-pos'
import { ToolTitleBar } from './tool-title-bar'

type ToolWindowProps = {
  toolId: string
  /** Brief ring shown when the launcher brings the open window to the front. */
  highlight?: boolean
  titleId: string
  title: string
  pos: Pt | undefined
  /** Width class applied from `sm` up. */
  widthClass: string
  onMove: (pos: Pt) => void
  onClose: () => void
  /** Keys pressed with focus inside the window; Escape is handled here. */
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void
  children: ReactNode
}

/**
 * Non-modal tool window. From `sm`: fixed, draggable by the title bar, clamped to the
 * viewport. Below `sm`: full screen. Escape closes it only with focus inside.
 */
export function ToolWindow({
  toolId,
  highlight = false,
  titleId,
  title,
  pos,
  widthClass,
  onMove,
  onClose,
  onKeyDown,
  children,
}: Readonly<ToolWindowProps>) {
  const root = useRef<HTMLDivElement>(null)
  const desktop = useIsDesktop()
  useToolWindowPos({ root, pos, desktop, onMove })
  const drag = useTitleBarDrag({ root, pos, desktop, onMove })

  useEffect(() => {
    const target = root.current?.querySelector<HTMLElement>('[data-autofocus]') ?? root.current
    target?.focus({ preventScroll: true })
  }, [])

  const handleKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
      return
    }
    onKeyDown?.(e)
  }

  return (
    <div
      ref={root}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      data-quiz-tool={toolId}
      data-highlight={highlight ? '' : undefined}
      onKeyDown={handleKeyDown}
      style={desktop && pos ? { left: pos.x, top: pos.y } : undefined}
      className={cn(
        FLOATING_SURFACE,
        'fixed inset-0 z-tools flex flex-col outline-none sm:inset-auto sm:rounded-sheet sm:shadow-overlay sm:max-h-(--dialog-max-h) data-highlight:ring-focus data-highlight:ring-ring',
        widthClass,
      )}
    >
      <ToolTitleBar titleId={titleId} title={title} drag={drag} onClose={onClose} />
      <div className="min-h-0 overflow-y-auto">{children}</div>
    </div>
  )
}
