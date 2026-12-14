'use client'

import type { KeyboardEvent, RefObject } from 'react'
import { wrapTarget } from '@/lib/quiz-tools/focus-wrap'

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * Keys of a tool window: Escape closes it; below `sm` Tab wraps inside it; every other key
 * goes to `onKeyDown`.
 */
export function useToolWindowKeys(a: {
  root: RefObject<HTMLElement | null>
  desktop: boolean
  onClose: () => void
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void
}) {
  const { root, desktop, onClose, onKeyDown } = a
  return (e: KeyboardEvent<HTMLElement>) => {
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
}
