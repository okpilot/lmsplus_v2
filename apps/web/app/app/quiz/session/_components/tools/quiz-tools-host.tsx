'use client'

import type { QuizTools } from '../../_hooks/tools/use-quiz-tools'
import { CalculatorWindow } from './calculator/calculator-window'

/** Floating tool windows, mounted once per quiz session. The viewer hosts its own while open. */
export function QuizToolsHost({
  tools,
  viewerVisible = false,
}: Readonly<{ tools: QuizTools; viewerVisible?: boolean }>) {
  return <>{tools.calculatorOpen && !viewerVisible && <CalculatorWindow tools={tools} />}</>
}
