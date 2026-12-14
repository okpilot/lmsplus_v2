import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as figureView from '@/lib/quiz-tools/figure-view'
import { useQuizTools } from '../../../_hooks/tools/use-quiz-tools'
import { FigureViewerHost } from './figure-viewer-host'

vi.mock('@/lib/quiz-tools/figure-view', async (orig) => {
  const a = await orig<typeof import('@/lib/quiz-tools/figure-view')>()
  return { ...a, surfaceTransform: vi.fn(a.surfaceTransform) }
})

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
  const session = { tools, viewerVisible: tools.viewerOpen }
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
})
