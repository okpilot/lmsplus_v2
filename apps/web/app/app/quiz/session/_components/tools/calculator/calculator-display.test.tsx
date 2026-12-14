import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { INITIAL_CALCULATOR_STATE } from '@/lib/quiz-tools/calculator/calculator-state'
import { CalculatorDisplay } from './calculator-display'

const show = (patch: Partial<typeof INITIAL_CALCULATOR_STATE>) =>
  render(<CalculatorDisplay state={{ ...INITIAL_CALCULATOR_STATE, ...patch }} />)

describe('CalculatorDisplay', () => {
  it('shows typed input on the big line while editing', () => {
    show({ input: '2+3' })
    expect(screen.getByTestId('calculator-input')).toHaveTextContent('2+3')
    expect(screen.getByTestId('calculator-input')).toHaveClass('h-10')
  })

  it('shows the input small on top and the result big after equals', () => {
    show({ input: '2+3', result: '5', status: 'result' })
    expect(screen.getByTestId('calculator-input')).toHaveTextContent('2+3')
    expect(screen.getByTestId('calculator-input')).toHaveClass('h-6')
    expect(screen.getByTestId('calculator-result')).toHaveTextContent('5')
    expect(screen.getByTestId('calculator-result')).toHaveClass('h-10')
  })

  it('keeps the same line heights in every state', () => {
    const { unmount } = show({ input: '2+3' })
    const editing = screen.getByTestId('calculator-result').className.match(/\bh-\d+\b/g)
    unmount()
    show({ input: '2+3', result: '5', status: 'result' })
    const done = screen.getByTestId('calculator-result').className.match(/\bh-\d+\b/g)
    expect(done).toEqual(editing)
  })

  it('anchors a 100-character input to its end with no scrollbar', () => {
    show({ input: `${'1'.repeat(99)}7` })
    const line = screen.getByTestId('calculator-input')
    expect(line).toHaveClass('justify-end', 'overflow-hidden')
    expect(line.className).not.toMatch(/overflow-(auto|scroll|x-auto|x-scroll)/)
  })

  it('shows an error message in the result line', () => {
    show({ input: '1÷0', result: 'Math ERROR', status: 'error' })
    expect(screen.getByTestId('calculator-result')).toHaveTextContent('Math ERROR')
  })

  it('shrinks the result to the heading size when it is long', () => {
    show({ input: '1÷300000000', result: '0.000000003333333333', status: 'result' })
    const result = screen.getByTestId('calculator-result')
    expect(result).toHaveClass('text-heading')
    expect(result).not.toHaveClass('text-title')
  })

  it('keeps the result at the title size when it is short', () => {
    show({ input: '2+3', result: '5', status: 'result' })
    const result = screen.getByTestId('calculator-result')
    expect(result).toHaveClass('text-title')
    expect(result).not.toHaveClass('text-heading')
  })
})
