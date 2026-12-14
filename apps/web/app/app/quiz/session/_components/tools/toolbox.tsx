'use client'

import { Calculator, Disc3 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIsDesktop } from '../../_hooks/tools/use-is-desktop'
import type { QuizTools } from '../../_hooks/tools/use-quiz-tools'
import { ToolHelp } from './help/tool-help'

/** Tool buttons for the question card header. The flight computer is for computer and tablet. */
export function QuizToolbox({ tools }: Readonly<{ tools: QuizTools }>) {
  const { calculatorOpen, openCalculator, closeCalculator } = tools
  const { flightComputerOpen, toggleFlightComputer } = tools
  const desktop = useIsDesktop()
  return (
    <>
      <Button
        type="button"
        variant="toggle"
        size="icon"
        data-testid="toolbox-calculator"
        data-calculator-toggle=""
        aria-label="Calculator"
        aria-pressed={calculatorOpen}
        onClick={(e) => (calculatorOpen ? closeCalculator() : openCalculator(e.currentTarget))}
      >
        <Calculator />
      </Button>
      {desktop && (
        <Button
          type="button"
          variant="toggle"
          size="icon"
          data-testid="toolbox-flight-computer"
          data-fc-toggle=""
          aria-label="Flight computer"
          aria-pressed={flightComputerOpen}
          onClick={(e) => toggleFlightComputer(e.currentTarget)}
        >
          <Disc3 />
        </Button>
      )}
      <ToolHelp />
    </>
  )
}
