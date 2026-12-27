import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as figureView from '@/lib/quiz-tools/figure-view'
import { useQuizTools } from '../../../_hooks/tools/use-quiz-tools'
import { AnswerDock, AnswerDockProvider } from '../../answer-dock'
import { AnswerInput } from '../../answer-input'
import { FigureViewerHost } from './figure-viewer-host'

vi.mock('@/lib/quiz-tools/figure-view', async (orig) => {
  const a = await orig<typeof import('@/lib/quiz-tools/figure-view')>()
  return { ...a, surfaceTransform: vi.fn(a.surfaceTransform) }
})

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

let bump: () => void = () => {}

function Harness() {
  const tools = useQuizTools()
  const [, setN] = useState(0)
  bump = () => setN((n) => n + 1)
  const session = { ...cardFixture, tools, viewerVisible: tools.viewerOpen }
  return (
    <>
      <button type="button" onClick={(e) => tools.openViewer(e.currentTarget)}>
        Figure button
      </button>
      <FigureViewerHost
        session={session as never}
        imageUrl="https://example.com/f.png"
        questionId="q1"
      />
    </>
  )
}

describe('figure viewer body', () => {
  it('does not re-render the figure stage when the parent re-renders', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    expect(screen.getByRole('dialog', { name: 'Figure viewer' })).toBeInTheDocument()
    const spy = vi.mocked(figureView.surfaceTransform)
    expect(spy.mock.calls.length).toBeGreaterThan(0)
    const after = spy.mock.calls.length
    act(() => bump())
    act(() => bump())
    expect(spy.mock.calls.length).toBe(after)
  })

  it('fits a figure with no intrinsic size as a 2:1 image and shows it', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private cb: ResizeObserverCallback) {}
        observe() {
          this.cb(
            [{ contentRect: { width: 800, height: 600 } } as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          )
        }
        disconnect() {}
        unobserve() {}
      },
    )
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    const stage = screen.getByTestId('figure-stage')
    const img = stage.querySelector('img') as HTMLImageElement
    const surface = img.parentElement as HTMLElement
    expect(surface).not.toBeVisible()
    Object.defineProperty(img, 'naturalWidth', { value: 0, configurable: true })
    Object.defineProperty(img, 'naturalHeight', { value: 0, configurable: true })
    fireEvent.load(img)
    expect(surface).toBeVisible()
    const width = Number.parseFloat(surface.style.width)
    const height = Number.parseFloat(surface.style.height)
    expect(height).toBeGreaterThan(0)
    expect(width).toBe(height * 2)
  })

  it('keeps the zoom when -, 0 and + are typed into the short-answer input in the card', async () => {
    const shortState = {
      ...cardFixture.s,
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
    function ShortHarness() {
      const tools = useQuizTools()
      const session = {
        s: shortState,
        ui: cardFixture.ui,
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
    const user = userEvent.setup()
    render(<ShortHarness />)
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    const stage = screen.getByTestId('figure-stage')
    const dialog = screen.getByRole('dialog', { name: 'Figure viewer' })
    const input = screen.getByTestId('short-answer-input')
    expect(dialog).toContainElement(input)
    const before = stage.getAttribute('data-zoom')
    await user.click(input)
    await user.keyboard('-0+')
    expect(stage).toHaveAttribute('data-zoom', before)
    expect((input as HTMLInputElement).value).toBe('-0+')
  })
})
