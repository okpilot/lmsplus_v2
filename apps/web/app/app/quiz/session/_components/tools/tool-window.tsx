'use client'

import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import { FLOATING_SURFACE } from '@/components/ui/floating-surface'
import type { Pt } from '@/lib/quiz-tools/figure-marks'
import { wrapTarget } from '@/lib/quiz-tools/focus-wrap'
import { cn } from '@/lib/utils'
import { useIsDesktop } from '../../_hooks/tools/use-is-desktop'
import { useTitleBarDrag } from '../../_hooks/tools/use-title-bar-drag'
import { useToolWindowPos } from '../../_hooks/tools/use-tool-window-pos'
import { ToolTitleBar } from './tool-title-bar'

type ToolWindowProps = {
  toolId: string
  titleId: string
  title: string
  pos: Pt | undefined
  /** Width class applied from `sm` up. */
  widthClass: string
  onMove: (pos: Pt) => void
  onClose: () => void
  /** Keys pressed with focus inside the window; Escape is handled here. */
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void
  /** Read once on mount: true takes focus. Default: no focus. */
  focusOnMount?: () => boolean
  children: ReactNode
}

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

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
  children,
}: Readonly<ToolWindowProps>) {
  const root = useRef<HTMLDivElement>(null)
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

  const handleKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
      return
    }
    if (e.key === 'Tab' && !desktop && root.current) {
      const list = Array.from(root.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
      )
      const target = wrapTarget(list, document.activeElement, e.shiftKey)
      if (target) {
        e.preventDefault()
        target.focus()
        return
      }
    }
    onKeyDown?.(e)
  }

  return (
    <div
      ref={root}
      role="dialog"
      aria-labelledby={titleId}
      aria-modal={!desktop || undefined}
      tabIndex={-1}
      data-quiz-tool={toolId}
      onKeyDown={handleKeyDown}
      style={desktop && pos ? { left: pos.x, top: pos.y } : undefined}
      className={cn(
        FLOATING_SURFACE,
        'fixed inset-0 z-tools flex flex-col outline-none sm:inset-auto sm:rounded-sheet sm:shadow-overlay sm:max-h-(--dialog-max-h)',
        widthClass,
      )}
    >
      <ToolTitleBar titleId={titleId} title={title} drag={drag} onClose={onClose} />
      <div className="min-h-0 flex-1 overflow-y-auto max-sm:flex max-sm:flex-col">{children}</div>
    </div>
  )
}
