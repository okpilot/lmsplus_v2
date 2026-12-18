import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnswerDockProvider } from '../../answer-dock'
import { FigureCardBody } from './figure-card-body'

type Props = Parameters<typeof FigureCardBody>[0]

afterEach(cleanup)

function mount(over: {
  changing: boolean
  canChange?: boolean
  pending?: string | null
  savingText?: string | null
}) {
  const fns = {
    startChange: vi.fn(),
    keepSaved: vi.fn(),
    handleSelectAnswer: vi.fn(),
  }
  const s = {
    question: { id: 'q1', question_text: 'Stem', question_type: 'multiple_choice' },
    isExam: true,
    answering: false,
    existingAnswer: { selectedOptionId: 'a' },
    error: null,
    changing: over.changing,
    canChange: over.canChange ?? true,
    savingText: over.savingText ?? null,
    ...fns,
  }
  const ui = { pendingOptionId: over.pending ?? null }
  render(
    <AnswerDockProvider>
      <FigureCardBody s={s as unknown as Props['s']} ui={ui as unknown as Props['ui']} />
    </AnswerDockProvider>,
  )
  return fns
}

describe('figure card — change a confirmed exam answer', () => {
  it('shows Change Answer and no Next for a confirmed answer', async () => {
    const f = mount({ changing: false })
    await userEvent.click(screen.getByRole('button', { name: 'Change Answer' }))
    expect(f.startChange).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: /next/i })).toBeNull()
  })

  it('disables Change Answer while a save is unsettled', () => {
    mount({ changing: false, canChange: false })
    expect(screen.getByRole('button', { name: 'Change Answer' })).toBeDisabled()
  })

  it('A7: gives the sending text as the reason through a wrapping span while Change Answer is off', async () => {
    mount({ changing: false, canChange: false, savingText: 'Sending answer B…' })
    const button = screen.getByRole('button', { name: 'Change Answer' })
    expect(button).toBeDisabled()
    await userEvent.setup().hover(button.closest('span') as HTMLElement)
    const tip = await screen.findByRole('tooltip', {}, { timeout: 1500 })
    expect(tip).toHaveTextContent('Sending answer B…')
  })

  it('shows Keep saved answer and Confirm Answer, and no Next, while changing', async () => {
    const f = mount({ changing: true, pending: 'b' })
    await userEvent.click(screen.getByRole('button', { name: 'Keep saved answer' }))
    expect(f.keepSaved).toHaveBeenCalledOnce()
    await userEvent.click(screen.getByRole('button', { name: 'Confirm Answer' }))
    expect(f.handleSelectAnswer).toHaveBeenCalledWith('b')
    expect(screen.queryByRole('button', { name: /next/i })).toBeNull()
  })

  it('disables Confirm Answer without a pick', () => {
    mount({ changing: true })
    expect(screen.getByRole('button', { name: 'Confirm Answer' })).toBeDisabled()
  })
})
