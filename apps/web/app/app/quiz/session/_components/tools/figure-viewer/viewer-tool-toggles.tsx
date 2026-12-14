'use client'

import { Angle, Calculator, Disc3, DraftingCompass } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIsDesktop } from '../../../_hooks/tools/use-is-desktop'
import type { QuizTools } from '../../../_hooks/tools/use-quiz-tools'

export type ViewerToolProps = Pick<
  QuizTools,
  'calculatorOpen' | 'openCalculator' | 'closeCalculator'
> &
  Partial<
    Pick<
      QuizTools,
      | 'flightComputerOpen'
      | 'toggleFlightComputer'
      | 'plotterOpen'
      | 'dividersOpen'
      | 'toggleChartTool'
    >
  >

/** Calculator, Flight computer, Protractor and Dividers toggles of the viewer toolbar; the flight computer is not on a phone. */
export function ViewerToolToggles({ tools }: Readonly<{ tools: ViewerToolProps }>) {
  const { calculatorOpen, openCalculator, closeCalculator } = tools
  const { flightComputerOpen, toggleFlightComputer } = tools
  const { plotterOpen, dividersOpen, toggleChartTool } = tools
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
      {toggleChartTool && (
        <>
          <Button
            type="button"
            variant="toggle"
            size="icon-sm"
            aria-label="Protractor"
            data-testid="viewer-protractor"
            aria-pressed={plotterOpen ?? false}
            onClick={() => toggleChartTool('plotter')}
          >
            <Angle />
          </Button>
          <Button
            type="button"
            variant="toggle"
            size="icon-sm"
            aria-label="Dividers"
            data-testid="viewer-dividers"
            aria-pressed={dividersOpen ?? false}
            onClick={() => toggleChartTool('dividers')}
          >
            <DraftingCompass />
          </Button>
        </>
      )}
    </>
  )
}
