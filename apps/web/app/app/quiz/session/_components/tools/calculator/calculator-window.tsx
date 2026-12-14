'use client'

import type { KeyboardEvent } from 'react'
import type { QuizTools } from '../../../_hooks/tools/use-quiz-tools'
import { ToolWindow } from '../tool-window'
import { keyToAction } from './calculator-keys'
import { CalculatorPanel } from './calculator-panel'

/** The calculator window. Non-modal from `sm`; modal below `sm`. */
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
      titleId="quiz-calculator-title"
      title="Calculator"
      pos={tools.calculatorPos}
      widthClass="sm:w-dialog-xs"
      onMove={tools.moveCalculator}
      onClose={tools.closeCalculator}
      onKeyDown={onKeyDown}
      focusOnMount={() => tools.consumeFocusOnMount('calculator')}
      stack={tools.stackRank('calculator')}
      onFront={() => tools.focusTool('calculator')}
    >
      <CalculatorPanel state={tools.calc} dispatch={tools.dispatchCalc} />
    </ToolWindow>
  )
}
