'use client'

import { useCallback, useReducer, useRef } from 'react'
import {
  calculatorReducer,
  INITIAL_CALCULATOR_STATE,
} from '@/lib/quiz-tools/calculator/calculator-state'
import type { Pt } from '@/lib/quiz-tools/figure-marks'
import { initialToolsState, toolsReducer } from '@/lib/quiz-tools/tools-state'

/** Focus `el` only when it is still on the page and not inside an inert subtree (modal open). */
function focusIfReachable(el: HTMLElement | null): boolean {
  if (!el?.isConnected || el.closest('[inert]')) return false
  el.focus()
  return true
}

/** Stricter: also rejects nodes Base UI's modal marks `aria-hidden` / `data-base-ui-inert`. */
function focusIfVisible(el: HTMLElement | null): boolean {
  if (el?.closest('[aria-hidden="true"],[data-base-ui-inert]')) return false
  return focusIfReachable(el)
}

/**
 * Tool UI state for the whole quiz page. Lives above the per-question body, so the
 * calculator keeps its input, memory and angle mode across question navigation.
 */
export function useQuizTools() {
  const [tools, dispatchTools] = useReducer(toolsReducer, initialToolsState)
  const [calc, dispatchCalc] = useReducer(calculatorReducer, INITIAL_CALCULATOR_STATE)
  const opener = useRef<HTMLElement | null>(null)
  const viewerOpener = useRef<HTMLElement | null>(null)
  const focusOnMount = useRef(false)

  const openCalculator = useCallback((from?: HTMLElement) => {
    const active = document.activeElement
    opener.current = from ?? (active instanceof HTMLElement ? active : null)
    focusOnMount.current = true
    dispatchTools({ type: 'tool/open', tool: 'calculator' })
  }, [])
  const closeCalculator = useCallback(() => {
    dispatchTools({ type: 'tool/close', tool: 'calculator' })
    const find = (sel: string) => document.querySelector<HTMLElement>(sel)
    if (focusIfVisible(opener.current)) return
    if (focusIfVisible(find('[data-testid="toolbox-calculator"]'))) return
    if (focusIfVisible(find('[data-testid="viewer-calculator"]'))) return
    focusIfVisible(find('[data-figure-stage]'))
  }, [])
  const openViewer = useCallback((from?: HTMLElement) => {
    const active = document.activeElement
    viewerOpener.current = from ?? (active instanceof HTMLElement ? active : null)
    dispatchTools({ type: 'viewer/open' })
  }, [])
  const closeViewer = useCallback(() => {
    dispatchTools({ type: 'viewer/close' })
    focusIfReachable(viewerOpener.current)
  }, [])
  const dismissViewer = useCallback(() => {
    dispatchTools({ type: 'viewer/close' })
  }, [])
  const consumeFocusOnMount = useCallback(() => {
    const v = focusOnMount.current
    focusOnMount.current = false
    return v
  }, [])
  const moveCalculator = useCallback((pos: Pt) => {
    dispatchTools({ type: 'window/move', tool: 'calculator', pos })
  }, [])

  return {
    calculatorOpen: tools.open.includes('calculator'),
    viewerOpen: tools.viewerOpen,
    calculatorPos: tools.windows.calculator,
    calc,
    dispatchCalc,
    openCalculator,
    closeCalculator,
    moveCalculator,
    openViewer,
    closeViewer,
    dismissViewer,
    consumeFocusOnMount,
  }
}

export type QuizTools = ReturnType<typeof useQuizTools>
