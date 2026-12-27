import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useQuizTools } from '../../../_hooks/tools/use-quiz-tools'
import { AnswerDock, AnswerDockProvider } from '../../answer-dock'
import { AnswerInput } from '../../answer-input'
import { FigureViewerHost } from './figure-viewer-host'

const shortState = {
  currentIndex: 0,
  isExam: false,
  answerSaves: { unsaved: 0, refusedNumbers: [], hasAnswers: false },
  answering: false,
  existingAnswer: null,
  error: null,
  handleSelectAnswer: vi.fn(),
  handleTextAnswer: vi.fn(),
  submitting: false,
  currentFeedback: null,
  question: {
    id: 'q1',
    question_text: 'Stem',
    question_image_url: null,
    options: [],
    question_type: 'short_answer',
    dialog_template: null,
    blanks_safe: null,
    ordering_items: null,
    diagram_config: null,
  },
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: false,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function Harness() {
  const tools = useQuizTools()
  const session = {
    s: shortState,
    ui: { pendingOptionId: null },
    tools,
    viewerVisible: tools.viewerOpen,
  }
  return (
    <AnswerDockProvider>
      <AnswerDock>
        <AnswerInput s={shortState as never} />
      </AnswerDock>
      <button type="button" onClick={(e) => tools.openViewer(e.currentTarget)}>
        Figure button
      </button>
      <FigureViewerHost
        session={session as never}
        imageUrl="https://example.com/f.png"
        questionId="q1"
      />
    </AnswerDockProvider>
  )
}

describe('figure viewer host on a phone', () => {
  it('closes only the question card on Escape in the docked answer control and keeps the viewer open', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    const dialog = screen.getByRole('dialog', { name: 'Figure viewer' })
    let card = screen.queryByRole('group', { name: 'Question' })
    if (!card) {
      await user.click(screen.getByRole('button', { name: 'Question' }))
      card = screen.getByRole('group', { name: 'Question' })
    }
    const input = screen.getByTestId('short-answer-input')
    expect(card).toContainElement(input)
    input.focus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('group', { name: 'Question' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Figure viewer' })).toBe(dialog)
  })
})
