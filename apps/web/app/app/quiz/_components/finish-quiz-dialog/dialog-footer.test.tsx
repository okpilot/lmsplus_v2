import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DialogFooter } from './dialog-footer'

afterEach(cleanup)

type Over = Partial<React.ComponentProps<typeof DialogFooter>>

function footer(over: Over = {}) {
  render(
    <DialogFooter
      answeredCount={3}
      submitting={false}
      canDismiss
      canDiscard
      submitWarningShown={false}
      onSubmitClick={vi.fn()}
      onSave={vi.fn()}
      onDiscardOpen={vi.fn()}
      onClose={vi.fn()}
      {...over}
    />,
  )
}

const btn = (name: RegExp) => screen.queryByRole('button', { name })

describe('DialogFooter during the unanswered warning', () => {
  it('shows Submit and Return when no warning is up', () => {
    footer({ submitWarningShown: false })
    expect(btn(/^submit quiz$/i)).toBeInTheDocument()
    expect(btn(/^return to quiz$/i)).toBeInTheDocument()
  })

  it('hides Submit and Return while the warning is up', () => {
    footer({ submitWarningShown: true })
    expect(screen.getAllByRole('button').length).toBeGreaterThan(0)
    expect(btn(/^submit quiz$/i)).toBeNull()
    expect(btn(/^return to quiz$/i)).toBeNull()
  })

  it('hides the exam Submit and Return while the warning is up', () => {
    footer({ submitWarningShown: true, isExam: true, examLabel: 'Practice Exam' })
    expect(btn(/^discard practice exam$/i)).toBeInTheDocument()
    expect(btn(/^submit practice exam$/i)).toBeNull()
    expect(btn(/^return to practice exam$/i)).toBeNull()
  })

  it('keeps Save for Later and Discard while the warning is up', () => {
    footer({ submitWarningShown: true })
    expect(btn(/^save for later$/i)).toBeInTheDocument()
    expect(btn(/^discard quiz$/i)).toBeInTheDocument()
  })

  it('has no children and hides itself in an exam while the warning is up', () => {
    const { container } = render(
      <DialogFooter
        answeredCount={3}
        submitting={false}
        isExam
        examLabel="Internal Exam"
        canDismiss
        canDiscard={false}
        submitWarningShown
        onSubmitClick={vi.fn()}
        onSave={vi.fn()}
        onDiscardOpen={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    const wrapper = container.firstElementChild
    expect(wrapper?.childElementCount).toBe(0)
    expect(wrapper).toHaveClass('empty:hidden')
  })
})
