import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useQuizTools } from '../../../_hooks/tools/use-quiz-tools'
import { QuizToolsHost } from '../quiz-tools-host'
import { FigureViewerHost } from './figure-viewer-host'

const cardFixture = {
  s: {
    currentIndex: 0,
    question: { id: 'q1', question_text: 'Stem', question_type: 'multiple_choice' },
    existingAnswer: null,
    answering: false,
    isExam: false,
    answerSaves: { unsaved: 0, refusedNumbers: [], hasAnswers: false },
    error: null,
    handleSelectAnswer: vi.fn(),
  },
  ui: { pendingOptionId: null },
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: true,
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
  const [allowed, setAllowed] = useState(true)
  const session = { ...cardFixture, tools, viewerVisible: tools.viewerOpen && allowed }
  return (
    <>
      <button type="button" onClick={() => tools.openCalculator()}>
        Header calc
      </button>
      <button type="button" onClick={(e) => tools.openViewer(e.currentTarget)}>
        Figure button
      </button>
      <button type="button" onClick={() => setAllowed(false)}>
        Block viewer
      </button>
      <QuizToolsHost tools={tools} />
      <FigureViewerHost
        session={session as never}
        imageUrl="https://example.com/f.png"
        questionId="q1"
      />
    </>
  )
}

const calcs = () => [...document.querySelectorAll<HTMLElement>('[data-quiz-tool="calculator"]')]
const focusInCalc = () => calcs().some((c) => c.contains(document.activeElement))

async function openBoth() {
  const user = userEvent.setup()
  render(<Harness />)
  await user.click(screen.getByRole('button', { name: 'Header calc' }))
  await user.click(screen.getByRole('button', { name: 'Figure button' }))
  return user
}

describe('figure viewer focus with the real calculator', () => {
  it('moves focus into the calculator, not the stage, when the viewer opens over it', async () => {
    await openBoth()
    await waitFor(() => expect(focusInCalc()).toBe(true))
    expect(document.activeElement?.closest('[data-figure-stage]')).toBeNull()
  })

  it('returns focus to the figure button and keeps the calculator open when the viewer closes', async () => {
    const user = await openBoth()
    await waitFor(() => expect(focusInCalc()).toBe(true))
    const viewer = screen.getByRole('dialog', { name: 'Figure viewer' })
    const close = within(viewer)
      .getAllByRole('button', { name: 'Close' })
      .find((b) => !calcs().some((c) => c.contains(b)))
    if (!close) throw new Error('viewer Close button not found')
    await user.click(close)
    expect(screen.queryByRole('dialog', { name: 'Figure viewer' })).toBeNull()
    expect(calcs().length).toBe(1)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Figure button' }))
  })

  it('remounts the calculator without taking focus when the viewer is force-closed', async () => {
    await openBoth()
    await waitFor(() => expect(focusInCalc()).toBe(true))
    const block = screen.getByText('Block viewer')
    await act(async () => block.click())
    expect(screen.queryByRole('dialog', { name: 'Figure viewer' })).toBeNull()
    expect(calcs().length).toBe(1)
    expect(focusInCalc()).toBe(false)
  })
})
