import { fireEvent, render, screen } from '@testing-library/react'
import { useReducer } from 'react'
import { describe, expect, it } from 'vitest'
import {
  calculatorReducer,
  INITIAL_CALCULATOR_STATE,
} from '@/lib/quiz-tools/calculator/calculator-state'
import { CalculatorPanel } from './calculator-panel'

function Harness() {
  const [state, dispatch] = useReducer(calculatorReducer, INITIAL_CALCULATOR_STATE)
  return <CalculatorPanel state={state} dispatch={dispatch} />
}

const press = (...names: string[]) => {
  for (const n of names) fireEvent.click(screen.getByRole('button', { name: n }))
}

describe('CalculatorPanel', () => {
  it('builds the expression on the display from keypad clicks', () => {
    render(<Harness />)
    press('2', '+', '3')
    expect(screen.getByTestId('calculator-input')).toHaveTextContent('2+3')
  })

  it('shows the result after =', () => {
    render(<Harness />)
    press('2', '+', '3', '=')
    expect(screen.getByTestId('calculator-result')).toHaveTextContent('5')
  })

  it('deletes one token with DEL and clears with AC', () => {
    render(<Harness />)
    press('2', '+', '3', 'DEL')
    expect(screen.getByTestId('calculator-input')).toHaveTextContent('2+')
    press('AC')
    expect(screen.getByTestId('calculator-input')).toHaveTextContent('')
  })

  it('lays the keypad out on five columns', () => {
    render(<Harness />)
    expect(screen.getByTestId('calculator-keypad')).toHaveClass('grid-cols-5')
  })

  it('uses the plain sin key after SHIFT was ended by =', () => {
    render(<Harness />)
    press('SHIFT', '=', 'Sine')
    expect(screen.getByTestId('calculator-input')).toHaveTextContent(/^sin\($/)
  })

  it('multiplies a typed number by 10 to the power from the 10ˣ key', () => {
    render(<Harness />)
    press('2', 'SHIFT', 'Ten to the power', '3', '=')
    expect(screen.getByTestId('calculator-input')).toHaveTextContent('2·10^3')
    expect(screen.getByTestId('calculator-result')).toHaveTextContent('2000')
  })

  it('multiplies a typed number by e to the power from the eˣ key', () => {
    render(<Harness />)
    press('2', 'SHIFT', 'e to the power')
    expect(screen.getByTestId('calculator-input')).toHaveTextContent('2·e^')
  })

  it('names the angle key with the current unit and updates it after pressing', () => {
    render(<Harness />)
    expect(screen.getByRole('button', { name: 'Angle unit, DEG' })).toBeInTheDocument()
    press('Angle unit, DEG')
    expect(screen.getByRole('button', { name: 'Angle unit, RAD' }).textContent).toBe('RAD')
  })

  it('clears the old result from the display when the angle unit changes', () => {
    render(<Harness />)
    press('2', '+', '3', '=')
    expect(screen.getByTestId('calculator-result')).toHaveTextContent('5')
    press('Angle unit, DEG')
    expect(screen.getByTestId('calculator-input')).toHaveTextContent(/^$/)
    expect(screen.getByTestId('calculator-result').textContent).not.toContain('5')
  })

  it('shows the D to DMS key as pressed only while a DMS result is on the display', () => {
    render(<Harness />)
    const dms = () => screen.getByRole('button', { name: 'Toggle degrees-minutes-seconds' })
    press('3', '0', 'Decimal point', '2', '5', '=')
    expect(dms()).toHaveAttribute('aria-pressed', 'false')
    press('Toggle degrees-minutes-seconds')
    expect(dms()).toHaveAttribute('aria-pressed', 'true')
    press('5')
    expect(dms()).toHaveAttribute('aria-pressed', 'false')
  })

  it('shows the typed value in degrees-minutes-seconds when the D to DMS key is pressed without =', () => {
    render(<Harness />)
    press('1', '2', 'Decimal point', '5', 'Toggle degrees-minutes-seconds')
    expect(screen.getByTestId('calculator-result')).toHaveTextContent(`12°30'0"`)
    expect(screen.getByRole('button', { name: 'Toggle degrees-minutes-seconds' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
})
