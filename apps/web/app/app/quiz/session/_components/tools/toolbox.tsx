'use client'

import { Calculator } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { QuizTools } from '../../_hooks/tools/use-quiz-tools'

/** Tool buttons for the question card header. */
export function QuizToolbox({ tools }: Readonly<{ tools: QuizTools }>) {
  const { calculatorOpen, openCalculator, closeCalculator } = tools
  return (
    <Button
      type="button"
      variant="toggle"
      size="icon"
      data-testid="toolbox-calculator"
      aria-label="Calculator"
      aria-pressed={calculatorOpen}
      aria-haspopup="dialog"
      onClick={calculatorOpen ? closeCalculator : openCalculator}
    >
      <Calculator />
    </Button>
  )
}
