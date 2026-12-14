'use client'

import type { QuizTools } from '../../_hooks/tools/use-quiz-tools'
import { CalculatorWindow } from './calculator/calculator-window'

/** Floating tool windows, mounted once per quiz session. */
export function QuizToolsHost({ tools }: Readonly<{ tools: QuizTools }>) {
  return <>{tools.calculatorOpen && <CalculatorWindow tools={tools} />}</>
}
