'use client'

import { Calculator } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { QuizTools } from '../../_hooks/tools/use-quiz-tools'

/** Tool buttons for the question card header. */
export function QuizToolbox({ tools }: Readonly<{ tools: QuizTools }>) {
  const { calculatorOpen, openCalculator, focusCalculator } = tools
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      data-testid="toolbox-calculator"
      aria-label="Calculator"
      aria-haspopup="dialog"
      aria-expanded={calculatorOpen}
      onClick={calculatorOpen ? focusCalculator : openCalculator}
    >
      <Calculator />
    </Button>
  )
}
