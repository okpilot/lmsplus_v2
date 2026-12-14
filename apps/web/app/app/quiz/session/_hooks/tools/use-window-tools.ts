'use client'

import { type Dispatch, useCallback, useRef } from 'react'
import type { ToolId, ToolsAction, WindowToolId } from '@/lib/quiz-tools/tools-state'
import { useIsDesktop } from './use-is-desktop'

/** Focus `el` only when it is still on the page and not inside an inert subtree (modal open). */
export function focusIfReachable(el: HTMLElement | null): boolean {
  if (!el?.isConnected || el.closest('[inert]')) return false
  el.focus()
  return true
}

/** Stricter: also rejects nodes Base UI's modal marks `aria-hidden` / `data-base-ui-inert`. */
export function focusIfVisible(el: HTMLElement | null): boolean {
  if (el?.closest('[aria-hidden="true"],[data-base-ui-inert]')) return false
  return focusIfReachable(el)
}

const TOGGLE: Record<WindowToolId, string> = {
  calculator: '[data-calculator-toggle]',
  flightComputer: '[data-fc-toggle]',
}

const isWindowTool = (t: ToolId): t is WindowToolId => t === 'calculator' || t === 'flightComputer'

/**
 * Open, close, stack and focus the tool windows. `open` is the stack, last = front.
 * A window closing returns focus to its opener, else to its own visible toggle.
 */
export function useWindowTools(a: { open: readonly ToolId[]; dispatch: Dispatch<ToolsAction> }) {
  const { open, dispatch } = a
  const desktop = useIsDesktop()
  const opener = useRef<Partial<Record<WindowToolId, HTMLElement | null>>>({})
  const focusOnMount = useRef<Partial<Record<WindowToolId, boolean>>>({})

  const openTool = useCallback(
    (tool: WindowToolId, from?: HTMLElement) => {
      const active = document.activeElement
      opener.current[tool] =
        from ?? (active instanceof HTMLElement && active !== document.body ? active : null)
      focusOnMount.current[tool] = true
      dispatch({ type: 'tool/open', tool })
    },
    [dispatch],
  )
  const closeTool = useCallback(
    (tool: WindowToolId) => {
      dispatch({ type: 'tool/close', tool })
      if (focusIfVisible(opener.current[tool] ?? null)) return
      const toggles = Array.from(document.querySelectorAll<HTMLElement>(TOGGLE[tool]))
      if (toggles.some(focusIfVisible)) return
      focusIfVisible(document.querySelector<HTMLElement>('[data-figure-stage]'))
    },
    [dispatch],
  )
  const toggleTool = (tool: WindowToolId, from?: HTMLElement) =>
    open.includes(tool) ? closeTool(tool) : openTool(tool, from)

  const focusTool = useCallback(
    (tool: WindowToolId) => dispatch({ type: 'tool/focus', tool }),
    [dispatch],
  )
  const consumeFocusOnMount = useCallback((tool: WindowToolId = 'calculator') => {
    const v = focusOnMount.current[tool] ?? false
    focusOnMount.current[tool] = false
    return v
  }, [])
  /** The front-most window tool that is mounted: the flight computer only from `sm`. */
  const frontTool = (): WindowToolId | undefined =>
    open.filter(isWindowTool).findLast((t) => t === 'calculator' || desktop)

  return {
    openCalculator: (from?: HTMLElement) => openTool('calculator', from),
    closeCalculator: () => closeTool('calculator'),
    toggleFlightComputer: (from?: HTMLElement) => toggleTool('flightComputer', from),
    closeFlightComputer: () => closeTool('flightComputer'),
    focusTool,
    frontTool,
    closeTool,
    stackRank: (tool: ToolId) => open.indexOf(tool),
    consumeFocusOnMount,
  }
}
