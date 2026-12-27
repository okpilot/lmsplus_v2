import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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

const card = (id: string, index: number) => ({
  s: {
    currentIndex: index,
    question: { id, question_text: 'Stem', question_type: 'multiple_choice' },
    existingAnswer: null,
    answering: false,
    isExam: false,
    answerSaves: { unsaved: 0, refusedNumbers: [], hasAnswers: false },
    error: null,
    handleSelectAnswer: vi.fn(),
  },
  ui: { pendingOptionId: null },
})

let setQuestion: (id: string) => void = () => {}
function Harness() {
  const tools = useQuizTools()
  const [q, setQ] = useState('q1')
  setQuestion = setQ
  const session = { ...card(q, q === 'q1' ? 0 : 1), tools, viewerVisible: tools.viewerOpen }
  return (
    <>
      <button type="button" onClick={(e) => tools.openViewer(e.currentTarget)}>
        Figure button
      </button>
      <FigureViewerHost
        session={session as never}
        imageUrl="https://example.com/f.png"
        questionId={q}
      />
    </>
  )
}

const PROTO = Element.prototype as unknown as Record<string, unknown>
let savedRect: unknown
beforeEach(() => {
  savedRect = PROTO.getBoundingClientRect
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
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
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0)
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => true)
  Element.prototype.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 800, height: 400, right: 800, bottom: 400, x: 0, y: 0 }) as DOMRect
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  PROTO.getBoundingClientRect = savedRect
})

function ptr(el: Element, type: string, x: number, y: number, id = 1) {
  const e = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
  })
  Object.defineProperty(e, 'pointerId', { value: id })
  Object.defineProperty(e, 'pointerType', { value: 'mouse' })
  act(() => {
    el.dispatchEvent(e)
  })
}

async function openViewer(tools: ('Protractor' | 'Dividers')[] = ['Protractor']) {
  const user = userEvent.setup()
  render(<Harness />)
  await user.click(screen.getByRole('button', { name: 'Figure button' }))
  for (const t of tools) await user.click(screen.getByRole('button', { name: t }))
  return { user, stage: screen.getByTestId('figure-stage') }
}

const part = (name: string) => {
  const el = document.querySelector(`[data-part="${name}"]`)
  if (!el) throw new Error(`no part ${name}`)
  return el
}
const protractor = () => screen.getByTestId('chart-protractor')
const tf = () => protractor().getAttribute('transform')
const surface = (stage: Element) => stage.firstElementChild as HTMLElement
const marks = () => screen.queryAllByTestId('figure-mark')
const dragOn = (el: Element, from: [number, number], to: [number, number], id = 1) => {
  ptr(el, 'pointerdown', from[0], from[1], id)
  ptr(el, 'pointermove', (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, id)
  ptr(el, 'pointermove', to[0], to[1], id)
  ptr(el, 'pointerup', to[0], to[1], id)
}

describe('chart tools in the figure viewer', () => {
  it('draws the tool inside the zoomed figure surface only after its toggle is pressed', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    const stage = screen.getByTestId('figure-stage')
    expect(screen.queryByTestId('chart-protractor')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Protractor' }))
    expect(surface(stage)).toContainElement(protractor())
    expect(screen.getByRole('button', { name: 'Protractor' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(screen.getByRole('button', { name: 'Protractor' }))
    expect(screen.queryByTestId('chart-protractor')).toBeNull()
    expect(screen.getByRole('button', { name: 'Protractor' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('keeps the pose when the tool is hidden and shown again', async () => {
    const { user } = await openViewer()
    dragOn(part('band'), [100, 100], [160, 140])
    const moved = tf()
    await user.click(screen.getByRole('button', { name: 'Protractor' }))
    await user.click(screen.getByRole('button', { name: 'Protractor' }))
    expect(tf()).toBe(moved)
  })

  it('keeps both tools pressed and at their poses after the viewer closes and reopens', async () => {
    const { user } = await openViewer(['Protractor', 'Dividers'])
    dragOn(part('band'), [100, 100], [160, 140])
    dragOn(part('tip-a'), [200, 100], [210, 130])
    const p = tf()
    const a = part('tip-a').getAttribute('cx')
    await user.keyboard('{Escape}')
    expect(screen.queryByTestId('chart-protractor')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    expect(screen.getByRole('button', { name: 'Protractor' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'Dividers' })).toHaveAttribute('aria-pressed', 'true')
    expect(tf()).toBe(p)
    expect(part('tip-a').getAttribute('cx')).toBe(a)
  })

  it('shows the same pose on the next question', async () => {
    const { user } = await openViewer()
    dragOn(part('band'), [100, 100], [160, 140])
    const p = tf()
    await user.keyboard('{Escape}')
    act(() => setQuestion('q2'))
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    expect(screen.getByRole('button', { name: 'Protractor' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(tf()).toBe(p)
  })

  it('moves the tool and adds no mark when a drag starts on it with Draw on', async () => {
    const { user, stage } = await openViewer()
    await user.click(screen.getByTestId('draw-toggle'))
    const before = tf()
    dragOn(part('band'), [100, 100], [180, 160])
    expect(tf()).not.toBe(before)
    expect(marks()).toHaveLength(0)
    dragOn(stage, [300, 300], [500, 350])
    expect(marks()).toHaveLength(1)
  })

  it('moves the tool and adds no mark when a drag starts on its centre with Draw on', async () => {
    const { user } = await openViewer()
    await user.click(screen.getByTestId('draw-toggle'))
    const before = tf()
    dragOn(part('centre'), [100, 100], [180, 160])
    expect(tf()).not.toBe(before)
    expect(marks()).toHaveLength(0)
  })

  it('erases nothing and moves the tool when an eraser drag starts on it', async () => {
    const { user, stage } = await openViewer()
    await user.click(screen.getByTestId('draw-toggle'))
    dragOn(stage, [300, 300], [500, 350])
    expect(marks()).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Eraser' }))
    const before = tf()
    dragOn(part('band'), [100, 100], [180, 160])
    expect(tf()).not.toBe(before)
    expect(marks()).toHaveLength(1)
  })

  it('does not pan the chart when a drag starts on the tool with Draw off, and pans on empty chart', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private cb: ResizeObserverCallback) {}
        observe() {
          this.cb(
            [{ contentRect: { width: 800, height: 400 } } as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          )
        }
        disconnect() {}
        unobserve() {}
      },
    )
    const queued = new Map<number, FrameRequestCallback>()
    let nextFrame = 1
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      queued.set(nextFrame, cb)
      return nextFrame++
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => queued.delete(id))
    const flush = () =>
      act(() => {
        for (const [id, cb] of [...queued]) {
          queued.delete(id)
          cb(0)
        }
      })
    const { stage } = await openViewer()
    const img = stage.querySelector('img') as HTMLImageElement
    Object.defineProperty(img, 'naturalWidth', { value: 1600, configurable: true })
    Object.defineProperty(img, 'naturalHeight', { value: 800, configurable: true })
    fireEvent.load(img)
    for (let i = 0; i < 3; i++) {
      const w = new WheelEvent('wheel', {
        deltaY: -100,
        clientX: 400,
        clientY: 200,
        cancelable: true,
        bubbles: true,
      })
      act(() => {
        stage.dispatchEvent(w)
      })
      flush()
    }
    const before = surface(stage).style.transform
    dragOn(part('band'), [100, 100], [180, 160])
    flush()
    expect(surface(stage).style.transform).toBe(before)
    dragOn(stage, [600, 300], [500, 250])
    flush()
    expect(surface(stage).style.transform).not.toBe(before)
  })

  it('zooms the chart when the wheel turns over the tool', async () => {
    const { stage } = await openViewer()
    const before = stage.getAttribute('data-zoom')
    const w = new WheelEvent('wheel', {
      deltaY: -100,
      clientX: 150,
      clientY: 150,
      cancelable: true,
      bubbles: true,
    })
    act(() => {
      part('band').dispatchEvent(w)
    })
    expect(w.defaultPrevented).toBe(true)
    expect(Number(stage.getAttribute('data-zoom'))).toBeGreaterThan(Number(before))
  })

  it('ends a stroke in progress when a second pointer goes down on the tool', async () => {
    const { user, stage } = await openViewer()
    await user.click(screen.getByTestId('draw-toggle'))
    ptr(stage, 'pointerdown', 400, 300, 1)
    ptr(stage, 'pointermove', 450, 320, 1)
    ptr(part('band'), 'pointerdown', 100, 100, 2)
    ptr(stage, 'pointerup', 450, 320, 1)
    expect(marks()).toHaveLength(0)
  })

  it('does not re-render the stage or change the committed pose during a drag, then commits once', async () => {
    const { user } = await openViewer()
    const spy = vi.mocked(figureView.surfaceTransform)
    const band = part('band')
    ptr(band, 'pointerdown', 100, 100)
    const calls = spy.mock.calls.length
    const before = tf()
    for (let i = 1; i <= 5; i++) ptr(band, 'pointermove', 100 + i * 10, 100 + i * 5)
    expect(spy.mock.calls.length).toBe(calls)
    expect(tf()).not.toBe(before)
    ptr(band, 'pointerup', 150, 125)
    const after = tf()
    await user.click(screen.getByRole('button', { name: 'Protractor' }))
    await user.click(screen.getByRole('button', { name: 'Protractor' }))
    expect(tf()).toBe(after)
  })

  it('closes the viewer on Escape with a tool shown and marks the tool as no window', async () => {
    const { user } = await openViewer(['Protractor', 'Dividers'])
    expect(protractor().closest('[data-quiz-tool]')).toBeNull()
    expect(screen.getByTestId('chart-tools')).toHaveAttribute('aria-hidden', 'true')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Figure viewer' })).toBeNull()
  })
})
