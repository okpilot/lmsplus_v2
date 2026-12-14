import { act, cleanup, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as figureView from '@/lib/quiz-tools/figure-view'
import { FigureStage } from './figure-stage'

vi.mock('@/lib/quiz-tools/figure-view', async (orig) => {
  const a = await orig<typeof import('@/lib/quiz-tools/figure-view')>()
  return { ...a, surfaceTransform: vi.fn(a.surfaceTransform) }
})

afterEach(cleanup)

const props = {
  imageUrl: 'https://example.com/fig.png',
  view: { z: 2.5, tx: 0, ty: 0 },
  base: { w: 400, h: 300 },
  stageRef: { current: null },
  surfaceRef: { current: null },
  handlers: {},
}

describe('FigureStage', () => {
  it('shows the figure with its zoom and disables browser touch gestures', () => {
    render(<FigureStage {...props} />)
    expect(screen.getByRole('img')).toHaveAttribute('src', props.imageUrl)
    const stage = screen.getByTestId('figure-stage')
    expect(stage).toHaveAttribute('data-zoom', '2.5')
    expect(stage.style.touchAction).toBe('none')
    expect(stage).toHaveAttribute('tabindex', '-1')
  })

  it('does not re-render when the parent re-renders with the same props', () => {
    let bump: () => void = () => {}
    function Parent() {
      const [, setN] = useState(0)
      bump = () => setN((n) => n + 1)
      return <FigureStage {...props} />
    }
    render(<Parent />)
    const spy = vi.mocked(figureView.surfaceTransform)
    expect(spy.mock.calls.length).toBeGreaterThan(0)
    const after = spy.mock.calls.length
    act(() => bump())
    expect(spy.mock.calls.length).toBe(after)
  })
})

describe('FigureStage annotation', () => {
  it('renders the overlay inside the zoomed surface after the image', () => {
    render(<FigureStage {...props} overlay={<svg data-testid="overlay-probe" />} />)
    const surface = screen.getByRole('img').parentElement
    expect(surface?.lastElementChild).toBe(screen.getByTestId('overlay-probe'))
  })

  it('marks the stage as drawing and shows a crosshair instead of the grab cursor', () => {
    render(<FigureStage {...props} drawing />)
    const stage = screen.getByTestId('figure-stage')
    expect(stage).toHaveAttribute('data-drawing')
    expect(stage).toHaveClass('cursor-crosshair')
    expect(stage).not.toHaveClass('cursor-grab')
  })
})
