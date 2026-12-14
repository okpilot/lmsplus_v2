'use client'

import { type Dispatch, useCallback, useReducer, useRef } from 'react'
import {
  calculatorReducer,
  INITIAL_CALCULATOR_STATE,
} from '@/lib/quiz-tools/calculator/calculator-state'
import type { Pt } from '@/lib/quiz-tools/figure-marks'
import {
  type DividersPose,
  initialToolsState,
  type PlotterPose,
  type ToolsAction,
  toolsReducer,
} from '@/lib/quiz-tools/tools-state'
import { useMarkActions } from './use-mark-actions'
import { focusIfReachable, focusIfVisible, useWindowTools } from './use-window-tools'

/** Question-card setters. `setCardOpen(false)` returns focus to the viewer's Question toggle. */
function useCardActions(dispatch: Dispatch<ToolsAction>) {
  const moveCard = useCallback((pos: Pt) => dispatch({ type: 'card/move', pos }), [dispatch])
  const setCardMinimised = useCallback(
    (minimised: boolean) => dispatch({ type: 'card/set', minimised }),
    [dispatch],
  )
  const setCardOpen = useCallback(
    (open: boolean) => {
      dispatch({ type: 'card/set', open })
      if (!open) focusIfVisible(document.querySelector<HTMLElement>('[data-card-toggle]'))
    },
    [dispatch],
  )
  return { moveCard, setCardMinimised, setCardOpen }
}

/** Open, close and dismiss the figure viewer; closing returns focus to whatever opened it. */
function useViewerActions(dispatch: Dispatch<ToolsAction>) {
  const viewerOpener = useRef<HTMLElement | null>(null)
  const openViewer = useCallback(
    (from?: HTMLElement) => {
      const active = document.activeElement
      viewerOpener.current = from ?? (active instanceof HTMLElement ? active : null)
      dispatch({ type: 'viewer/open' })
    },
    [dispatch],
  )
  const closeViewer = useCallback(() => {
    dispatch({ type: 'viewer/close' })
    focusIfReachable(viewerOpener.current)
  }, [dispatch])
  const dismissViewer = useCallback(() => dispatch({ type: 'viewer/close' }), [dispatch])
  return { openViewer, closeViewer, dismissViewer }
}

/** Protractor and dividers: shown on the chart while the viewer is open; poses outlive hiding them. */
function useChartToolActions(open: readonly string[], dispatch: Dispatch<ToolsAction>) {
  const toggleChartTool = useCallback(
    (tool: 'plotter' | 'dividers') =>
      dispatch({ type: open.includes(tool) ? 'tool/close' : 'tool/open', tool }),
    [open, dispatch],
  )
  const setPlotter = useCallback(
    (pose: PlotterPose) => dispatch({ type: 'plotter/set', pose }),
    [dispatch],
  )
  const setDividers = useCallback(
    (pose: DividersPose) => dispatch({ type: 'dividers/set', pose }),
    [dispatch],
  )
  return {
    plotterOpen: open.includes('plotter'),
    dividersOpen: open.includes('dividers'),
    toggleChartTool,
    setPlotter,
    setDividers,
  }
}

/**
 * Tool UI state for the whole quiz page. Lives above the per-question body, so the
 * calculator keeps its input, memory and angle mode across question navigation.
 */
export function useQuizTools() {
  const [tools, dispatchTools] = useReducer(toolsReducer, initialToolsState)
  const [calc, dispatchCalc] = useReducer(calculatorReducer, INITIAL_CALCULATOR_STATE)
  const cardActions = useCardActions(dispatchTools)
  const markActions = useMarkActions(dispatchTools)
  const viewerActions = useViewerActions(dispatchTools)
  const chartTools = useChartToolActions(tools.open, dispatchTools)
  const windows = useWindowTools({ open: tools.open, dispatch: dispatchTools })
  const moveCalculator = useCallback((pos: Pt) => {
    dispatchTools({ type: 'window/move', tool: 'calculator', pos })
  }, [])

  const moveFlightComputer = useCallback((pos: Pt) => {
    dispatchTools({ type: 'window/move', tool: 'flightComputer', pos })
  }, [])

  return {
    calculatorOpen: tools.open.includes('calculator'),
    flightComputerOpen: tools.open.includes('flightComputer'),
    flightComputerPos: tools.windows.flightComputer,
    flightComputer: tools.flightComputer,
    dispatchTools,
    moveFlightComputer,
    viewerOpen: tools.viewerOpen,
    calculatorPos: tools.windows.calculator,
    card: tools.card,
    ...cardActions,
    draw: tools.draw,
    ink: tools.ink,
    figures: tools.figures,
    ...markActions,
    ...chartTools,
    plotter: tools.plotter,
    dividers: tools.dividers,
    calc,
    dispatchCalc,
    moveCalculator,
    ...windows,
    ...viewerActions,
  }
}

export type QuizTools = ReturnType<typeof useQuizTools>
