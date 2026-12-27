import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useQuizTools } from '../../../_hooks/tools/use-quiz-tools'
import { FigureViewerHost } from './figure-viewer-host'

// Real ToolWindow focuses itself on mount and would mask the host's initialFocus.
vi.mock('../calculator/calculator-window', () => ({
  CalculatorWindow: () => (
    <div data-quiz-tool="calculator" role="dialog" aria-label="Calculator" tabIndex={-1}>
      <input aria-label="calc-input" />
    </div>
  ),
}))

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

function Harness({ allowed = true }: Readonly<{ allowed?: boolean }>) {
  const tools = useQuizTools()
  const session = { ...cardFixture, tools, viewerVisible: tools.viewerOpen && allowed }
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

async function openViewer() {
  const user = userEvent.setup()
  render(<Harness />)
  await user.click(screen.getByRole('button', { name: 'Figure button' }))
  return user
}

describe('figure viewer host', () => {
  it('opens a dialog named Figure viewer', async () => {
    await openViewer()
    expect(screen.getByRole('dialog', { name: 'Figure viewer' })).toBeInTheDocument()
  })

  it('renders the figure inside the dialog', async () => {
    await openViewer()
    const dialog = screen.getByRole('dialog', { name: 'Figure viewer' })
    expect(dialog.querySelector('img')).toHaveAttribute('src', 'https://example.com/f.png')
  })

  it('returns focus to the figure button when closed', async () => {
    const user = await openViewer()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Figure viewer' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Figure button' }))
  })

  it('does not open while the guard refuses the viewer', async () => {
    const user = userEvent.setup()
    render(<Harness allowed={false} />)
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    expect(screen.queryByRole('dialog', { name: 'Figure viewer' })).toBeNull()
  })

  it('mounts the calculator inside the viewer dialog', async () => {
    const user = await openViewer()
    await user.click(screen.getByRole('button', { name: 'Calculator' }))
    const dialog = screen.getByRole('dialog', { name: 'Figure viewer' })
    expect(dialog.contains(screen.getByRole('dialog', { name: 'Calculator' }))).toBe(true)
  })

  it('closes only the calculator on Escape pressed inside it, then the viewer on the next', async () => {
    const user = await openViewer()
    await user.click(screen.getByRole('button', { name: 'Calculator' }))
    const calc = screen.getByRole('dialog', { name: 'Calculator' })
    calc.focus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Calculator' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Figure viewer' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Figure viewer' })).toBeNull()
  })

  it('closes only the calculator on Escape pressed outside it while it is open', async () => {
    const user = await openViewer()
    await user.click(screen.getByRole('button', { name: 'Calculator' }))
    const dialog = screen.getByRole('dialog', { name: 'Figure viewer' })
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' })
    zoomIn.focus()
    expect(dialog.contains(document.activeElement)).toBe(true)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Calculator' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Figure viewer' })).toBeInTheDocument()
  })

  it('closes the viewer on Escape when the calculator is closed', async () => {
    const user = await openViewer()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Figure viewer' })).toBeNull()
  })

  it('makes no network request and no history entry on open and close', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const push = vi.spyOn(window.history, 'pushState')
    const before = window.history.length
    const user = await openViewer()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(fetchSpy).toHaveBeenCalledTimes(0)
    expect(push).toHaveBeenCalledTimes(0)
    expect(window.history.length).toBe(before)
  })

  it('moves focus into the open calculator window when the viewer opens', async () => {
    function CalcOpen() {
      const tools = useQuizTools()
      const session = { ...cardFixture, tools, viewerVisible: tools.viewerOpen }
      return (
        <>
          <button type="button" onClick={() => tools.openCalculator()}>
            Header calc
          </button>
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
    const user = userEvent.setup()
    render(<CalcOpen />)
    await user.click(screen.getByRole('button', { name: 'Header calc' }))
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    await waitFor(() => {
      const calc = document.querySelector('[data-quiz-tool="calculator"]')
      expect(calc).not.toBeNull()
      expect(calc?.contains(document.activeElement)).toBe(true)
    })
    expect(document.activeElement?.closest('[data-figure-stage]')).toBeNull()
  })
})
