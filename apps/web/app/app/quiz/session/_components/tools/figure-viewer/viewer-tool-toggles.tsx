'use client'

import { Calculator, Disc3 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIsDesktop } from '../../../_hooks/tools/use-is-desktop'
import type { QuizTools } from '../../../_hooks/tools/use-quiz-tools'

export type ViewerToolProps = Pick<
  QuizTools,
  'calculatorOpen' | 'openCalculator' | 'closeCalculator'
> &
  Partial<Pick<QuizTools, 'flightComputerOpen' | 'toggleFlightComputer'>>

/** Calculator and Flight computer toggles of the viewer toolbar; the flight computer is not on a phone. */
export function ViewerToolToggles({ tools }: Readonly<{ tools: ViewerToolProps }>) {
  const { calculatorOpen, openCalculator, closeCalculator } = tools
  const { flightComputerOpen, toggleFlightComputer } = tools
  const desktop = useIsDesktop()
  return (
    <>
      <Button
        type="button"
        variant="toggle"
        size="icon-sm"
        aria-label="Calculator"
        data-testid="viewer-calculator"
        data-calculator-toggle=""
        aria-pressed={calculatorOpen}
        onClick={(e) => (calculatorOpen ? closeCalculator() : openCalculator(e.currentTarget))}
      >
        <Calculator />
      </Button>
      {desktop && toggleFlightComputer && (
        <Button
          type="button"
          variant="toggle"
          size="icon-sm"
          aria-label="Flight computer"
          data-testid="viewer-flight-computer"
          data-fc-toggle=""
          aria-pressed={flightComputerOpen ?? false}
          onClick={(e) => toggleFlightComputer(e.currentTarget)}
        >
          <Disc3 />
        </Button>
      )}
    </>
  )
}
