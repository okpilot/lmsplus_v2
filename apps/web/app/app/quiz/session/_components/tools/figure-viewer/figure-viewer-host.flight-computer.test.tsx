import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useQuizTools } from '../../../_hooks/tools/use-quiz-tools'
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

async function openBoth() {
  const user = userEvent.setup()
  render(<Harness />)
  await user.click(screen.getByRole('button', { name: 'Figure button' }))
  await user.click(screen.getByRole('button', { name: 'Calculator' }))
  await user.click(screen.getByRole('button', { name: 'Flight computer' }))
  return user
}

const viewer = () => screen.getByRole('dialog', { name: 'Figure viewer' })
const rank = (name: string) =>
  Number(screen.getByRole('dialog', { name }).style.zIndex.replace(/.*\+ (\d+)\)/, '$1'))

describe('flight computer in the figure viewer', () => {
  it('mounts the flight computer once, inside the viewer dialog', async () => {
    await openBoth()
    const fcs = screen.getAllByRole('dialog', { name: 'Flight computer' })
    expect(fcs).toHaveLength(1)
    expect(viewer().contains(fcs[0] as HTMLElement)).toBe(true)
  })

  it('closes the front window first on Escape, then the next, then the viewer', async () => {
    const user = await openBoth()
    screen.getByRole('button', { name: 'Zoom in' }).focus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Flight computer' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Calculator' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Calculator' })).toBeNull()
    expect(viewer()).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Figure viewer' })).toBeNull()
  })

  it('closes only the calculator on Escape with focus inside the back calculator window', async () => {
    const user = await openBoth()
    const calc = screen.getByRole('dialog', { name: 'Calculator' })
    const inside = calc.querySelector('button') as HTMLElement
    inside.focus()
    expect(calc.contains(document.activeElement)).toBe(true)
    await user.keyboard('{Escape}')
    expect([
      screen.queryByRole('dialog', { name: 'Calculator' }) === null,
      screen.queryByRole('dialog', { name: 'Flight computer' }) !== null,
      screen.queryByRole('dialog', { name: 'Figure viewer' }) !== null,
    ]).toEqual([true, true, true])
  })

  it('brings a clicked window above the other one inside the viewer', async () => {
    await openBoth()
    expect(rank('Flight computer')).toBeGreaterThan(rank('Calculator'))
    fireEvent.pointerDown(screen.getByRole('dialog', { name: 'Calculator' }))
    expect(rank('Calculator')).toBeGreaterThan(rank('Flight computer'))
    fireEvent.pointerDown(screen.getByRole('dialog', { name: 'Flight computer' }))
    expect(rank('Flight computer')).toBeGreaterThan(rank('Calculator'))
  })

  it('does not zoom the chart when the wheel turns over the flight computer', async () => {
    await openBoth()
    const stage = screen.getByTestId('figure-stage')
    const before = stage.outerHTML
    fireEvent.wheel(screen.getByTestId('fc-clip'), { deltaY: -300 })
    expect(stage.outerHTML).toBe(before)
  })

  it('sets the toolbar toggle pressed while the flight computer is open', async () => {
    await openBoth()
    expect(screen.getByTestId('viewer-flight-computer')).toHaveAttribute('aria-pressed', 'true')
  })
})
