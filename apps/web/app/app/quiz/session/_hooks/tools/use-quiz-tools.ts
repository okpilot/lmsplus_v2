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

/**
 * Tool UI state for the whole quiz page. Lives above the per-question body, so the
 * calculator keeps its input, memory and angle mode across question navigation.
 */
export function useQuizTools() {
  const [tools, dispatchTools] = useReducer(toolsReducer, initialToolsState)
  const [calc, dispatchCalc] = useReducer(calculatorReducer, INITIAL_CALCULATOR_STATE)
  const opener = useRef<HTMLElement | null>(null)
  const viewerOpener = useRef<HTMLElement | null>(null)

  const openCalculator = useCallback((from?: HTMLElement) => {
    const active = document.activeElement
    opener.current = from ?? (active instanceof HTMLElement ? active : null)
    dispatchTools({ type: 'tool/open', tool: 'calculator' })
  }, [])
  const closeCalculator = useCallback(() => {
    dispatchTools({ type: 'tool/close', tool: 'calculator' })
    if (focusIfReachable(opener.current)) return
    focusIfReachable(document.querySelector<HTMLElement>('[data-testid="toolbox-calculator"]'))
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
  }
}

export type QuizTools = ReturnType<typeof useQuizTools>
