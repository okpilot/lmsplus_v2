import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { QuizNavBar } from './quiz-nav-bar'

function renderBar(o: Record<string, unknown> = {}) {
  const props = {
    currentIndex: 1,
    totalQuestions: 5,
    action: 'change',
    canSubmit: false,
    submitting: false,
    isExam: true,
    canChange: true,
    onPrev: vi.fn(),
    onNext: vi.fn(),
    onSubmit: vi.fn(),
    onChange: vi.fn(),
    onKeep: vi.fn(),
    ...o,
  }
  render(<QuizNavBar {...(props as unknown as React.ComponentProps<typeof QuizNavBar>)} />)
  return props
}

describe('QuizNavBar — change a confirmed answer', () => {
  it('shows Change Answer and Next for a confirmed answer and calls onChange', () => {
    const p = renderBar()
    expect(screen.getByRole('button', { name: 'Next ›' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Change Answer' }))
    expect(p.onChange).toHaveBeenCalledOnce()
  })

  it('disables Change Answer while the save of the question is unsettled', () => {
    renderBar({ canChange: false })
    expect(screen.getByRole('button', { name: 'Change Answer' })).toBeDisabled()
  })

  it('A7: gives the reason through a wrapping span while Change Answer is off', async () => {
    renderBar({ canChange: false, changeReason: 'Sending answer B…' })
    const button = screen.getByRole('button', { name: 'Change Answer' })
    expect(button).toBeDisabled()
    expect(button).not.toHaveAttribute('title')
    const wrapper = button.closest('span') as HTMLElement
    expect(wrapper).not.toBeNull()
    await userEvent.setup().hover(wrapper)
    const tip = await screen.findByRole('tooltip', {}, { timeout: 1500 })
    expect(tip).toHaveTextContent('Sending answer B…')
  })

  it('shows no tooltip while Change Answer is on', async () => {
    renderBar({ canChange: true, changeReason: undefined })
    await userEvent.setup().hover(screen.getByRole('button', { name: 'Change Answer' }))
    await new Promise((r) => setTimeout(r, 800))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('shows Keep saved answer and Confirm Answer, and no Next, while changing', () => {
    const p = renderBar({ action: 'confirm-change', canSubmit: true })
    fireEvent.click(screen.getByRole('button', { name: 'Keep saved answer' }))
    expect(p.onKeep).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Answer' }))
    expect(p.onSubmit).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: 'Next ›' })).toBeNull()
  })

  it('disables Confirm Answer while changing without a pick', () => {
    renderBar({ action: 'confirm-change', canSubmit: false })
    expect(screen.getByRole('button', { name: 'Confirm Answer' })).toBeDisabled()
  })
})
