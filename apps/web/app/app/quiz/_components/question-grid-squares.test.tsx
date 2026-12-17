import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { buildSquares } from './question-grid-squares'

function squares(currentIndex = 1) {
  render(
    <div>
      {buildSquares({
        totalQuestions: 3,
        currentIndex,
        filter: 'all',
        questionIds: ['q0', 'q1', 'q2'],
        flaggedIds: new Set(),
        pinnedIds: new Set(),
        feedbackMap: new Map(),
        onNavigate: () => {},
      })}
    </div>,
  )
}

describe('question grid squares (Button variant bare)', () => {
  it('renders type=button squares with grid-btn-N testids', () => {
    squares()
    for (const i of [0, 1, 2]) {
      const el = screen.getByTestId(`grid-btn-${i}`)
      expect(el).toHaveAttribute('type', 'button')
      expect(el.tagName).toBe('BUTTON')
    }
  })

  it('marks only the current square aria-current=step', () => {
    squares(1)
    expect(screen.getByTestId('grid-btn-1')).toHaveAttribute('aria-current', 'step')
    expect(screen.getByTestId('grid-btn-0')).not.toHaveAttribute('aria-current')
  })

  it('has the inset focus ring and no press shift or text selection', () => {
    squares()
    const tokens = screen.getByTestId('grid-btn-0').className.split(/\s+/)
    expect(tokens).toContain('focus-visible:outline-focus')
    expect(tokens).toContain('focus-visible:-outline-offset-focus')
    expect(tokens).not.toContain('focus-visible:outline-offset-focus')
    expect(tokens).toContain('select-none')
    expect(tokens).not.toContain('active:translate-y-px')
  })
})

describe('question grid squares — unconfirmed picks', () => {
  function marked() {
    render(
      <div>
        {buildSquares({
          totalQuestions: 3,
          currentIndex: 0,
          filter: 'all',
          questionIds: ['q0', 'q1', 'q2'],
          flaggedIds: new Set(),
          pinnedIds: new Set(),
          feedbackMap: new Map(),
          onNavigate: () => {},
          isExamMode: true,
          unconfirmedIds: new Set(['q1']),
        } as Parameters<typeof buildSquares>[0])}
      </div>,
    )
  }

  it('shows an aria-hidden warning glyph and a spoken label on a marked square', () => {
    marked()
    const btn = screen.getByTestId('grid-btn-1')
    expect(btn.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(btn).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Question 2, pick not confirmed'),
    )
  })

  it('shows neither glyph nor label on a square with no unconfirmed pick', () => {
    marked()
    const btn = screen.getByTestId('grid-btn-2')
    expect(btn.querySelector('svg')).toBeNull()
    expect(btn.getAttribute('aria-label') ?? '').not.toContain('pick not confirmed')
  })
})

describe('question grid squares — refused changes', () => {
  function refusedSquares(answeredIds: string[]) {
    render(
      <div>
        {buildSquares({
          totalQuestions: 3,
          currentIndex: 0,
          filter: 'all',
          questionIds: ['q0', 'q1', 'q2'],
          flaggedIds: new Set(),
          pinnedIds: new Set(),
          feedbackMap: new Map(),
          onNavigate: () => {},
          isExamMode: true,
          answeredIds: new Set(answeredIds),
          unconfirmedIds: new Set(['q1', 'q2']),
          refusedIds: new Set(['q1', 'q2']),
        } as Parameters<typeof buildSquares>[0])}
      </div>,
    )
  }

  it('says the change was not saved when a saved answer exists', () => {
    refusedSquares(['q1'])
    const btn = screen.getByTestId('grid-btn-1')
    expect(btn).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Question 2, change not saved'),
    )
    expect(btn.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('says the answer was not saved when no answer is saved', () => {
    refusedSquares(['q1'])
    expect(screen.getByTestId('grid-btn-2')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Question 3, answer not saved'),
    )
  })

  it('does not say the pick was not confirmed for a refused square', () => {
    refusedSquares(['q1'])
    expect(screen.getByTestId('grid-btn-1').getAttribute('aria-label')).not.toContain('pick not')
  })
})
