'use client'

import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import {
  calculatorReducer,
  INITIAL_CALCULATOR_STATE,
} from '@/lib/quiz-tools/calculator/calculator-state'
import type { Pt } from '@/lib/quiz-tools/figure-marks'
import { initialToolsState, toolsReducer } from '@/lib/quiz-tools/tools-state'

const HIGHLIGHT_MS = 600

/**
 * Tool UI state for the whole quiz page. Lives above the per-question body, so the
 * calculator keeps its input, memory and angle mode across question navigation.
 */
export function useQuizTools() {
  const [tools, dispatchTools] = useReducer(toolsReducer, initialToolsState)
  const [calc, dispatchCalc] = useReducer(calculatorReducer, INITIAL_CALCULATOR_STATE)
  const opener = useRef<HTMLElement | null>(null)
  const [highlight, setHighlight] = useState(false)
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(highlightTimer.current), [])

  const openCalculator = useCallback(() => {
    const active = document.activeElement
    opener.current = active instanceof HTMLElement ? active : null
    dispatchTools({ type: 'tool/open', tool: 'calculator' })
  }, [])
  const focusCalculator = useCallback(() => {
    document
      .querySelector<HTMLElement>('[data-quiz-tool="calculator"]')
      ?.focus({ preventScroll: true })
    clearTimeout(highlightTimer.current)
    setHighlight(true)
    highlightTimer.current = setTimeout(() => setHighlight(false), HIGHLIGHT_MS)
  }, [])
  const closeCalculator = useCallback(() => {
    clearTimeout(highlightTimer.current)
    setHighlight(false)
    dispatchTools({ type: 'tool/close', tool: 'calculator' })
    opener.current?.focus()
  }, [])
  const moveCalculator = useCallback((pos: Pt) => {
    dispatchTools({ type: 'window/move', tool: 'calculator', pos })
  }, [])

  return {
    calculatorOpen: tools.open.includes('calculator'),
    calculatorPos: tools.windows.calculator,
    calc,
    dispatchCalc,
    highlight,
    openCalculator,
    focusCalculator,
    closeCalculator,
    moveCalculator,
  }
}

export type QuizTools = ReturnType<typeof useQuizTools>
