import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnswerSavedCue } from '../_components/answer-saved-cue'
import { QuizNavBar } from '../_components/quiz-nav-bar'
import { answerSlotActions } from './answer-slot-actions'

afterEach(cleanup)

function Harness({ onNext, onSelect }: Readonly<{ onNext: () => void; onSelect: () => void }>) {
  const [changing, setChanging] = useState(false)
  const s = {
    changing,
    startChange: () => setChanging(true),
    keepSaved: () => setChanging(false),
    handleSelectAnswer: async () => {
      onSelect()
      setChanging(false)
      return true
    },
  }
  return (
    <>
      <AnswerSavedCue saved changing={changing} />
      <QuizNavBar
        currentIndex={0}
        totalQuestions={3}
        action={changing ? 'confirm-change' : 'change'}
        canSubmit
        canChange
        submitting={false}
        isExam
        onPrev={() => undefined}
        onNext={onNext}
        {...answerSlotActions(s as never, 'opt-b')}
      />
    </>
  )
}

const cue = () => screen.getByTestId('answer-saved-cue')

describe('answer slot actions', () => {
  it('focuses the status text after Keep, and a second Enter neither leaves nor reopens', async () => {
    const onNext = vi.fn()
    const user = userEvent.setup()
    render(<Harness onNext={onNext} onSelect={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Change Answer' }))
    const keep = screen.getByRole('button', { name: 'Keep saved answer' })
    keep.focus()
    await user.keyboard('{Enter}')
    expect(cue()).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onNext).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Change Answer' })).toBeInTheDocument()
    expect(cue()).toHaveTextContent('Answer saved')
  })

  it('focuses the status text after Confirm and sends the pick once', async () => {
    const onNext = vi.fn()
    const onSelect = vi.fn()
    const user = userEvent.setup()
    render(<Harness onNext={onNext} onSelect={onSelect} />)
    await user.click(screen.getByRole('button', { name: 'Change Answer' }))
    screen.getByRole('button', { name: 'Confirm Answer' }).focus()
    await user.keyboard('{Enter}')
    await user.keyboard('{Enter}')
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(cue()).toHaveFocus()
    expect(onNext).not.toHaveBeenCalled()
  })

  it('sends nothing from Confirm without a pick', async () => {
    const handleSelectAnswer = vi.fn()
    const on = answerSlotActions(
      { changing: true, startChange: vi.fn(), keepSaved: vi.fn(), handleSelectAnswer },
      null,
    )
    await on.onSubmit()
    expect(handleSelectAnswer).not.toHaveBeenCalled()
  })
})
