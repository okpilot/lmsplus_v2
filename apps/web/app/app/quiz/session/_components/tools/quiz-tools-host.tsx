'use client'

import { useIsDesktop } from '../../_hooks/tools/use-is-desktop'
import type { QuizTools } from '../../_hooks/tools/use-quiz-tools'
import { CalculatorWindow } from './calculator/calculator-window'
import { FlightComputerWindow } from './flight-computer/flight-computer-window'

/** Floating tool windows, mounted once per quiz session. The viewer hosts its own while open. */
export function QuizToolsHost({
  tools,
  viewerVisible = false,
}: Readonly<{ tools: QuizTools; viewerVisible?: boolean }>) {
  const desktop = useIsDesktop()
  return (
    <>
      {tools.calculatorOpen && !viewerVisible && <CalculatorWindow tools={tools} />}
      {tools.flightComputerOpen && !viewerVisible && desktop && (
        <FlightComputerWindow tools={tools} />
      )}
    </>
  )
}
