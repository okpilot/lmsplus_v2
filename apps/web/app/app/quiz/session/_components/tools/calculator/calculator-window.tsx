'use client'

import type { KeyboardEvent } from 'react'
import type { QuizTools } from '../../../_hooks/tools/use-quiz-tools'
import { ToolWindow } from '../tool-window'
import { keyToAction } from './calculator-keys'
import { CalculatorPanel } from './calculator-panel'

/** The calculator as a non-modal window (floating from `sm`, full screen below). */
export function CalculatorWindow({ tools }: Readonly<{ tools: QuizTools }>) {
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const native = e.target instanceof HTMLButtonElement && !e.target.hasAttribute('data-calc-key')
    if (e.key === 'Enter' && native) return
    const action = keyToAction(e)
    if (!action) return
    e.preventDefault()
    tools.dispatchCalc(action)
  }
  return (
    <ToolWindow
      toolId="calculator"
      highlight={tools.highlight}
      titleId="quiz-calculator-title"
      title="Calculator"
      pos={tools.calculatorPos}
      widthClass="sm:w-dialog-xs"
      onMove={tools.moveCalculator}
      onClose={tools.closeCalculator}
      onKeyDown={onKeyDown}
    >
      <CalculatorPanel state={tools.calc} dispatch={tools.dispatchCalc} />
    </ToolWindow>
  )
}
