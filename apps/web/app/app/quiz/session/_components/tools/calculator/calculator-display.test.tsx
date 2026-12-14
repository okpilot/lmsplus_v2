import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { INITIAL_CALCULATOR_STATE } from '@/lib/quiz-tools/calculator/calculator-state'
import { CalculatorDisplay } from './calculator-display'

const show = (patch: Partial<typeof INITIAL_CALCULATOR_STATE>) =>
  render(<CalculatorDisplay state={{ ...INITIAL_CALCULATOR_STATE, ...patch }} />)

describe('CalculatorDisplay', () => {
  const STATES = [
    ['idle', {}],
    ['editing', { input: '123' }],
    ['result', { input: '2+3', result: '5', status: 'result' }],
    ['error', { input: '1÷0', result: 'Math ERROR', status: 'error' }],
  ] as const

  it.each(STATES)(
    'keeps the input line at the top, left, at one size in the %s state',
    (_n, patch) => {
      show(patch as Partial<typeof INITIAL_CALCULATOR_STATE>)
      const input = screen.getByTestId('calculator-input')
      expect(input).toHaveClass('h-10', 'text-heading', 'justify-start', 'text-foreground')
      expect(input).not.toHaveClass('text-muted-foreground', 'h-6', 'text-body', 'justify-end')
    },
  )

  it.each(STATES)(
    'keeps the result line at the bottom, right, at one size in the %s state',
    (_n, patch) => {
      show(patch as Partial<typeof INITIAL_CALCULATOR_STATE>)
      const result = screen.getByTestId('calculator-result')
      expect(result).toHaveClass('h-10', 'text-heading', 'justify-end-safe')
      expect(result).not.toHaveClass('text-title')
    },
  )

  it('shows the input text and the result text after equals', () => {
    show({ input: '2+3', result: '5', status: 'result' })
    expect(screen.getByTestId('calculator-input')).toHaveTextContent('2+3')
    expect(screen.getByTestId('calculator-result')).toHaveTextContent('5')
  })

  it('anchors a 100-character input to its end with no scrollbar', () => {
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, value: 900 })
    show({ input: `${'1'.repeat(99)}7` })
    const line = screen.getByTestId('calculator-input')
    expect(line).toHaveClass('justify-start', 'overflow-hidden')
    expect(line.className).not.toMatch(/overflow-(auto|scroll|x-auto|x-scroll)/)
    expect(line.scrollLeft).toBe(900)
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth')
  })

  it('shows an error message in the result line', () => {
    show({ input: '1÷0', result: 'Math ERROR', status: 'error' })
    expect(screen.getByTestId('calculator-result')).toHaveTextContent('Math ERROR')
  })

  it('keeps a long result at the same size as a short one', () => {
    show({ input: '1÷300000000', result: '-0.0000000033333333333', status: 'result' })
    expect(screen.getByTestId('calculator-result')).toHaveClass('text-heading')
  })
})
