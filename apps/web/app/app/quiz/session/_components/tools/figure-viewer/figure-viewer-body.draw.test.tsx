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

async function openDrawing() {
  const user = userEvent.setup()
  render(<Harness />)
  await user.click(screen.getByRole('button', { name: 'Figure button' }))
  await user.click(screen.getByTestId('draw-toggle'))
  return { user, stage: screen.getByTestId('figure-stage') }
}

const drag = (stage: Element, from: [number, number], to: [number, number], id = 1) => {
  ptr(stage, 'pointerdown', from[0], from[1], id)
  ptr(stage, 'pointermove', (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, id)
  ptr(stage, 'pointermove', to[0], to[1], id)
  ptr(stage, 'pointerup', to[0], to[1], id)
}
const marks = () => screen.queryAllByTestId('figure-mark')
const choose = (name: string) => act(() => screen.getByRole('button', { name }).click())

describe('drawing in the figure viewer', () => {
  it('turns the Draw toggle and the Drawing tools bar on and off together', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    const toggle = screen.getByTestId('draw-toggle')
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('toolbar', { name: 'Drawing tools' })).toBeNull()
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('toolbar', { name: 'Drawing tools' })).toBeInTheDocument()
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('toolbar', { name: 'Drawing tools' })).toBeNull()
  })

  it('adds exactly one mark for one drag with Draw on', async () => {
    const { stage } = await openDrawing()
    drag(stage, [100, 100], [300, 200])
    expect(marks()).toHaveLength(1)
  })

  it('adds no mark and leaves the marks layer empty when Draw is off', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    drag(screen.getByTestId('figure-stage'), [100, 100], [300, 200])
    expect(screen.getByTestId('figure-marks')).toBeInTheDocument()
    expect(marks()).toHaveLength(0)
  })

  it('stores a line between 25% and 75% of the figure as normalised coordinates', async () => {
    const { stage } = await openDrawing()
    choose('Line')
    drag(stage, [200, 100], [600, 300])
    const g = marks()[0]
    const a = JSON.parse(g?.getAttribute('data-mark-a') ?? 'null')
    const b = JSON.parse(g?.getAttribute('data-mark-b') ?? 'null')
    expect(a.x).toBeCloseTo(0.25, 2)
    expect(a.y).toBeCloseTo(0.25, 2)
    expect(b.x).toBeCloseTo(0.75, 2)
    expect(b.y).toBeCloseTo(0.75, 2)
  })

  it('gives each shape its own path', async () => {
    const { stage } = await openDrawing()
    const ds: string[] = []
    for (const name of ['Pen', 'Line', 'Rectangle', 'Ellipse']) {
      choose(name)
      drag(stage, [100, 100], [300, 250])
      ds.push(marks().at(-1)?.querySelectorAll('path')[0]?.getAttribute('d') ?? '')
    }
    expect(new Set(ds).size).toBe(4)
    expect(ds[3]?.match(/A/g)).toHaveLength(2)
  })

  it('keeps at least five points of a pen drag through five points', async () => {
    const { stage } = await openDrawing()
    ptr(stage, 'pointerdown', 100, 100)
    for (const [x, y] of [
      [150, 120],
      [200, 160],
      [250, 200],
      [300, 230],
      [350, 260],
    ]) {
      ptr(stage, 'pointermove', x as number, y as number)
    }
    ptr(stage, 'pointerup', 350, 260)
    const d = marks()[0]?.querySelectorAll('path')[0]?.getAttribute('d') ?? ''
    expect((d.match(/[ML]/g) ?? []).length).toBeGreaterThanOrEqual(5)
  })

  it('draws a dot for a pen click without movement', async () => {
    const { stage } = await openDrawing()
    ptr(stage, 'pointerdown', 400, 200)
    ptr(stage, 'pointerup', 400, 200)
    expect(marks()).toHaveLength(1)
  })

  it('discards a shape smaller than the minimum', async () => {
    const { stage } = await openDrawing()
    choose('Rectangle')
    drag(stage, [400, 200], [401, 200])
    expect(marks()).toHaveLength(0)
  })

  it('draws the next mark in the chosen colour and keeps colour and shape after close and reopen', async () => {
    const { user, stage } = await openDrawing()
    await user.click(screen.getByRole('button', { name: 'Blue' }))
    expect(screen.getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'true')
    drag(stage, [100, 100], [300, 200])
    expect(marks()[0]?.querySelectorAll('path')[0]?.style.stroke).toBe('var(--ink-blue)')
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    await user.click(screen.getByTestId('draw-toggle'))
    expect(screen.getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('neither re-renders the stage nor changes state while a stroke is in progress', async () => {
    const { stage } = await openDrawing()
    const spy = vi.mocked(figureView.surfaceTransform)
    ptr(stage, 'pointerdown', 100, 100)
    const before = spy.mock.calls.length
    for (let i = 1; i <= 8; i++) ptr(stage, 'pointermove', 100 + i * 20, 100 + i * 10)
    expect(spy.mock.calls.length).toBe(before)
    expect(marks()).toHaveLength(0)
    ptr(stage, 'pointerup', 260, 180)
    expect(marks()).toHaveLength(1)
  })

  it('commits nothing on pointercancel and nothing more on a late lostpointercapture', async () => {
    const { stage } = await openDrawing()
    ptr(stage, 'pointerdown', 100, 100)
    ptr(stage, 'pointermove', 200, 200)
    ptr(stage, 'pointercancel', 200, 200)
    expect(marks()).toHaveLength(0)
    drag(stage, [100, 100], [300, 200])
    ptr(stage, 'lostpointercapture', 300, 200)
    expect(marks()).toHaveLength(1)
  })

  it('cancels the stroke when a second pointer goes down and adds no mark when the first lifts', async () => {
    const { stage } = await openDrawing()
    ptr(stage, 'pointerdown', 100, 100, 1)
    ptr(stage, 'pointermove', 200, 150, 1)
    ptr(stage, 'pointerdown', 500, 300, 2)
    ptr(stage, 'pointermove', 520, 320, 2)
    ptr(stage, 'pointerup', 520, 320, 2)
    ptr(stage, 'pointerup', 150, 150, 1)
    expect(marks()).toHaveLength(0)
  })

  it('removes the unfinished stroke from the marks layer when a second pointer goes down', async () => {
    const { stage } = await openDrawing()
    ptr(stage, 'pointerdown', 100, 100, 1)
    ptr(stage, 'pointermove', 200, 150, 1)
    const layer = screen.getByTestId('figure-marks')
    const draftD = () =>
      [...layer.querySelectorAll('[data-draft] path')].map((p) => p.getAttribute('d') ?? '')
    expect(draftD().some((d) => d !== '')).toBe(true)
    ptr(stage, 'pointerdown', 500, 300, 2)
    expect(draftD()).toEqual([''])
    expect(marks()).toHaveLength(0)
  })

  it('cancels the stroke when a second finger goes down on the question card', async () => {
    const { stage } = await openDrawing()
    const card = document.querySelector('[data-quiz-tool]') as HTMLElement
    ptr(stage, 'pointerdown', 100, 100, 1)
    ptr(stage, 'pointermove', 200, 150, 1)
    ptr(card, 'pointerdown', 20, 20, 2)
    ptr(stage, 'pointerup', 200, 150, 1)
    expect(marks()).toHaveLength(0)
  })

  it('cancels the stroke when a second finger goes down on the calculator window', async () => {
    const { user, stage } = await openDrawing()
    await user.click(screen.getByRole('button', { name: 'Calculator' }))
    const calc = screen.getByRole('dialog', { name: 'Calculator' })
    ptr(stage, 'pointerdown', 100, 100, 1)
    ptr(stage, 'pointermove', 200, 150, 1)
    ptr(calc, 'pointerdown', 20, 20, 2)
    ptr(stage, 'pointerup', 200, 150, 1)
    expect(marks()).toHaveLength(0)
  })

  it('cancels the stroke when a second finger goes down and moves on the stage', async () => {
    const { stage } = await openDrawing()
    ptr(stage, 'pointerdown', 100, 100, 1)
    ptr(stage, 'pointermove', 200, 150, 1)
    ptr(stage, 'pointerdown', 500, 300, 2)
    ptr(stage, 'pointermove', 520, 320, 2)
    ptr(stage, 'pointerup', 520, 320, 2)
    ptr(stage, 'pointerup', 200, 150, 1)
    expect(marks()).toHaveLength(0)
  })

  it('draws a normal stroke after a cancelled one', async () => {
    const { stage } = await openDrawing()
    ptr(stage, 'pointerdown', 100, 100, 1)
    ptr(stage, 'pointerdown', 500, 300, 2)
    ptr(stage, 'pointerup', 500, 300, 2)
    ptr(stage, 'pointerup', 100, 100, 1)
    drag(stage, [100, 100], [300, 200])
    expect(marks()).toHaveLength(1)
  })

  it('zooms with the wheel while Draw stays on', async () => {
    const { stage } = await openDrawing()
    fireEvent.wheel(stage, { deltaY: -200 })
    expect(Number(stage.getAttribute('data-zoom'))).toBeGreaterThan(1)
    expect(screen.getByTestId('draw-toggle')).toHaveAttribute('aria-pressed', 'true')
  })

  it('commits a stroke in progress with its end point under the pointer after a wheel zoom', async () => {
    const { stage } = await openDrawing()
    choose('Line')
    let box: Box = { left: 0, top: 0, width: 800, height: 400 }
    mockSurfaceRect(() => box)
    ptr(stage, 'pointerdown', 200, 100)
    ptr(stage, 'pointermove', 600, 300)
    fireEvent.wheel(stage, { deltaY: -200 })
    expect(Number(stage.getAttribute('data-zoom'))).toBeGreaterThan(1)
    box = { left: 0, top: 0, width: 1600, height: 800 }
    ptr(stage, 'pointerup', 600, 300)
    const g = marks()[0]
    const b = JSON.parse(g?.getAttribute('data-mark-b') ?? 'null')
    expect(marks()).toHaveLength(1)
    expect(b.x).toBeCloseTo(0.375, 2)
    expect(b.y).toBeCloseTo(0.375, 2)
  })

  it('pinch-zooms with two pointers while Draw is on and adds no mark', async () => {
    const { stage } = await openDrawing()
    ptr(stage, 'pointerdown', 350, 200, 1)
    ptr(stage, 'pointerdown', 450, 200, 2)
    ptr(stage, 'pointermove', 550, 200, 2)
    expect(Number(stage.getAttribute('data-zoom'))).toBeGreaterThan(1.5)
    ptr(stage, 'pointerup', 550, 200, 2)
    ptr(stage, 'pointerup', 350, 200, 1)
    expect(marks()).toHaveLength(0)
  })

  it('clears the draft of a stroke that a second finger turns into a pinch', async () => {
    const { stage } = await openDrawing()
    ptr(stage, 'pointerdown', 100, 100, 1)
    ptr(stage, 'pointermove', 200, 150, 1)
    ptr(stage, 'pointerdown', 300, 150, 2)
    ptr(stage, 'pointermove', 500, 150, 2)
    const draft = [...screen.getByTestId('figure-marks').querySelectorAll('[data-draft] path')]
    expect(draft.map((p) => p.getAttribute('d') ?? '')).toEqual([''])
    expect(Number(stage.getAttribute('data-zoom'))).toBeGreaterThan(1)
  })

  it('neither draws nor pans with the remaining pointer after a pinch until all pointers are up', async () => {
    const { stage } = await openDrawing()
    ptr(stage, 'pointerdown', 350, 200, 1)
    ptr(stage, 'pointerdown', 450, 200, 2)
    ptr(stage, 'pointermove', 550, 200, 2)
    const zoom = stage.getAttribute('data-zoom')
    expect(Number(zoom)).toBeGreaterThan(1.5)
    ptr(stage, 'pointerup', 550, 200, 2)
    ptr(stage, 'pointermove', 300, 150, 1)
    ptr(stage, 'pointerup', 300, 150, 1)
    expect(marks()).toHaveLength(0)
    drag(stage, [100, 100], [300, 200])
    expect(marks()).toHaveLength(1)
  })

  it('starts no stroke from a third pointer while another stays down', async () => {
    const { stage } = await openDrawing()
    ptr(stage, 'pointerdown', 350, 200, 1)
    ptr(stage, 'pointerdown', 450, 200, 2)
    ptr(stage, 'pointermove', 550, 200, 2)
    expect(Number(stage.getAttribute('data-zoom'))).toBeGreaterThan(1.5)
    ptr(stage, 'pointerup', 550, 200, 2)
    ptr(stage, 'pointerdown', 100, 100, 3)
    ptr(stage, 'pointermove', 300, 200, 3)
    ptr(stage, 'pointerup', 300, 200, 3)
    expect(marks()).toHaveLength(0)
  })

  it('does not start a stroke from the question card', async () => {
    const { stage } = await openDrawing()
    const card = document.querySelector('[data-quiz-tool]') as HTMLElement
    expect(card).not.toBeNull()
    ptr(card, 'pointerdown', 100, 100)
    ptr(stage, 'pointermove', 300, 200)
    ptr(stage, 'pointerup', 300, 200)
    expect(marks()).toHaveLength(0)
  })

  it('drops an unfinished stroke when Draw is switched off', async () => {
    const { user, stage } = await openDrawing()
    ptr(stage, 'pointerdown', 100, 100)
    ptr(stage, 'pointermove', 300, 200)
    await user.click(screen.getByTestId('draw-toggle'))
    ptr(stage, 'pointerup', 300, 200)
    expect(marks()).toHaveLength(0)
  })

  it('undoes, redoes and clears with the buttons and disables them when idle', async () => {
    const { user, stage } = await openDrawing()
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('button', { name: 'Clear all marks' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    drag(stage, [100, 100], [300, 200])
    drag(stage, [120, 120], [320, 220])
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(marks()).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Redo' }))
    expect(marks()).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    drag(stage, [140, 140], [340, 240])
    expect(screen.getByRole('button', { name: 'Redo' })).toHaveAttribute('aria-disabled', 'true')
    await user.click(screen.getByRole('button', { name: 'Clear all marks' }))
    expect(marks()).toHaveLength(0)
  })

  it('enables Undo after Clear and Undo restores the cleared marks in the layer', async () => {
    const { user, stage } = await openDrawing()
    drag(stage, [100, 100], [300, 200])
    drag(stage, [120, 120], [320, 220])
    await user.click(screen.getByRole('button', { name: 'Clear all marks' }))
    expect(marks()).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Undo' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(marks()).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Clear all marks' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('draws no mark for an ellipse dragged only vertically', async () => {
    const { stage } = await openDrawing()
    choose('Ellipse')
    drag(stage, [400, 100], [400, 300])
    expect(marks()).toHaveLength(0)
  })

  it('toggles Draw once for a held D key', async () => {
    const { stage } = await openDrawing()
    const toggle = screen.getByTestId('draw-toggle')
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(stage, { key: 'd' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    for (let i = 0; i < 5; i++) fireEvent.keyDown(stage, { key: 'd', repeat: true })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
  })

  it('still calls preventDefault on a repeated D key', async () => {
    const { stage } = await openDrawing()
    const e = new KeyboardEvent('keydown', {
      key: 'd',
      repeat: true,
      bubbles: true,
      cancelable: true,
    })
    act(() => {
      stage.dispatchEvent(e)
    })
    expect(e.defaultPrevented).toBe(true)
    expect(screen.getByTestId('draw-toggle')).toHaveAttribute('aria-pressed', 'true')
  })

  it('keeps undoing on a repeated Ctrl+Z', async () => {
    const { stage } = await openDrawing()
    drag(stage, [100, 100], [300, 200])
    drag(stage, [120, 120], [320, 220])
    fireEvent.keyDown(stage, { key: 'z', ctrlKey: true, repeat: true })
    fireEvent.keyDown(stage, { key: 'z', ctrlKey: true, repeat: true })
    expect(marks()).toHaveLength(0)
  })

  it.each(['input', 'textarea'])(
    'ignores D and Ctrl+Z typed in a %s outside the card',
    async (tag) => {
      const { stage } = await openDrawing()
      drag(stage, [100, 100], [300, 200])
      const field = document.createElement(tag)
      stage.appendChild(field)
      expect(field.closest('[data-quiz-tool]')).toBeNull()
      fireEvent.keyDown(field, { key: 'd' })
      fireEvent.keyDown(field, { key: 'z', ctrlKey: true })
      expect(screen.getByTestId('draw-toggle')).toHaveAttribute('aria-pressed', 'true')
      expect(marks()).toHaveLength(1)
    },
  )

  it('still handles D and Ctrl+Z on the stage itself', async () => {
    const { stage } = await openDrawing()
    drag(stage, [100, 100], [300, 200])
    fireEvent.keyDown(stage, { key: 'z', ctrlKey: true })
    expect(marks()).toHaveLength(0)
    fireEvent.keyDown(stage, { key: 'd' })
    expect(screen.getByTestId('draw-toggle')).toHaveAttribute('aria-pressed', 'false')
  })

  it('toggles Draw with D from the stage and undoes with Ctrl+Z and redoes with Ctrl+Shift+Z', async () => {
    const { stage } = await openDrawing()
    drag(stage, [100, 100], [300, 200])
    const z = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    act(() => {
      stage.dispatchEvent(z)
    })
    expect(z.defaultPrevented).toBe(true)
    expect(marks()).toHaveLength(0)
    const y = new KeyboardEvent('keydown', {
      key: 'Z',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    act(() => {
      stage.dispatchEvent(y)
    })
    expect(y.defaultPrevented).toBe(true)
    expect(marks()).toHaveLength(1)
    fireEvent.keyDown(stage, { key: 'd' })
    expect(screen.getByTestId('draw-toggle')).toHaveAttribute('aria-pressed', 'false')
    act(() => {
      stage.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }),
      )
    })
    expect(marks()).toHaveLength(0)
  })

  it('ignores D and Ctrl+Z coming from the question card', async () => {
    const { stage } = await openDrawing()
    drag(stage, [100, 100], [300, 200])
    const card = document.querySelector('[data-quiz-tool]') as HTMLElement
    expect(card).not.toBeNull()
    fireEvent.keyDown(card, { key: 'd' })
    fireEvent.keyDown(card, { key: 'z', ctrlKey: true })
    expect(screen.getByTestId('draw-toggle')).toHaveAttribute('aria-pressed', 'true')
    expect(marks()).toHaveLength(1)
  })

  it('keeps marks per question across a question change and a viewer reopen', async () => {
    const { user, stage } = await openDrawing()
    drag(stage, [100, 100], [300, 200])
    act(() => setQuestion('q2'))
    expect(marks()).toHaveLength(0)
    act(() => setQuestion('q1'))
    expect(marks()).toHaveLength(1)
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    expect(marks()).toHaveLength(1)
  })

  const liveText = () =>
    [...document.querySelectorAll('[aria-live]')].map((n) => n.textContent ?? '').join('|')

  it('announces nothing when the viewer opens', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    expect(liveText()).not.toMatch(/Drawing/)
    expect(screen.queryByText(/^Drawing (on|off)$/)).toBeNull()
  })

  it('announces Drawing on and Drawing off when the toolbar Draw button toggles', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    await user.click(screen.getByTestId('draw-toggle'))
    expect(screen.getByText('Drawing on')).toBeInTheDocument()
    expect(liveText()).toContain('Drawing on')
    await user.click(screen.getByTestId('draw-toggle'))
    expect(screen.getByText('Drawing off')).toBeInTheDocument()
    expect(liveText()).toContain('Drawing off')
  })

  it('announces Drawing on and Drawing off when the D key toggles', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Figure button' }))
    const stage = screen.getByTestId('figure-stage')
    fireEvent.keyDown(stage, { key: 'd' })
    expect(liveText()).toContain('Drawing on')
    fireEvent.keyDown(stage, { key: 'd' })
    expect(liveText()).toContain('Drawing off')
  })
})

type Box = { left: number; top: number; width: number; height: number }
const toRect = (b: Box) =>
  ({ ...b, right: b.left + b.width, bottom: b.top + b.height, x: b.left, y: b.top }) as DOMRect

function mockSurfaceRect(get: () => Box) {
  const surface = document.querySelector('img')?.parentElement as HTMLElement
  expect(surface).toBeInstanceOf(HTMLElement)
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return surface.contains(this)
      ? toRect(get())
      : toRect({ left: 0, top: 0, width: 800, height: 400 })
  }
}

describe('drawing hit area and live surface rect', () => {
  it('adds no mark for a click on the stage margin outside the figure and a dot for a click on it', async () => {
    const { stage } = await openDrawing()
    mockSurfaceRect(() => ({ left: 200, top: 100, width: 400, height: 200 }))
    ptr(stage, 'pointerdown', 10, 10)
    ptr(stage, 'pointerup', 10, 10)
    expect(marks()).toHaveLength(0)
    ptr(stage, 'pointerdown', 300, 200)
    ptr(stage, 'pointerup', 300, 200)
    expect(marks()).toHaveLength(1)
  })

  it('draws at every stage point when the zoomed figure covers the whole stage', async () => {
    const { stage } = await openDrawing()
    mockSurfaceRect(() => ({ left: -1200, top: -600, width: 3200, height: 1600 }))
    ptr(stage, 'pointerdown', 10, 10)
    ptr(stage, 'pointerup', 10, 10)
    ptr(stage, 'pointerdown', 790, 390)
    ptr(stage, 'pointerup', 790, 390)
    expect(marks()).toHaveLength(2)
  })

  it('normalises the line end point against the figure rect at pointer up when the figure zooms mid-stroke', async () => {
    const { stage } = await openDrawing()
    choose('Line')
    let box: Box = { left: 0, top: 0, width: 800, height: 400 }
    mockSurfaceRect(() => box)
    ptr(stage, 'pointerdown', 200, 100)
    ptr(stage, 'pointermove', 600, 300)
    box = { left: 0, top: 0, width: 1600, height: 800 }
    ptr(stage, 'pointerup', 600, 300)
    const g = marks()[0]
    const a = JSON.parse(g?.getAttribute('data-mark-a') ?? 'null')
    const b = JSON.parse(g?.getAttribute('data-mark-b') ?? 'null')
    expect(a.x).toBeCloseTo(0.25, 2)
    expect(b.x).toBeCloseTo(0.375, 2)
    expect(b.y).toBeCloseTo(0.375, 2)
  })
})

describe('line and rectangle dragged past the figure edge', () => {
  let queued: FrameRequestCallback[] = []
  const flush = () => {
    const run = queued
    queued = []
    act(() => {
      for (const cb of run) cb(0)
    })
  }
  beforeEach(() => {
    queued = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queued.push(cb))
  })

  const secondPoint = (d: string) => {
    const n = (d.match(/-?\d*\.?\d+/g) ?? []).map(Number)
    return { x: n[2] ?? Number.NaN, y: n[3] ?? Number.NaN }
  }

  it('keeps the slope of a line dragged past the right edge in the draft and the stored mark', async () => {
    const { stage } = await openDrawing()
    choose('Line')
    ptr(stage, 'pointerdown', 400, 200)
    ptr(stage, 'pointermove', 1200, 300)
    flush()
    const layer = screen.getByTestId('figure-marks')
    const vb = (layer.getAttribute('viewBox') ?? '').split(' ').map(Number)
    const d = layer.querySelector('[data-draft] path')?.getAttribute('d') ?? ''
    const p = secondPoint(d)
    const draft = { x: p.x / (vb[2] ?? 1), y: p.y / (vb[3] ?? 1) }
    expect(draft.x).toBeCloseTo(1, 4)
    expect((draft.y - 0.5) / (draft.x - 0.5)).toBeCloseTo(0.25, 4)
    ptr(stage, 'pointerup', 1200, 300)
    const b = JSON.parse(marks()[0]?.getAttribute('data-mark-b') ?? 'null')
    expect(b.x).toBe(1)
    expect((b.y - 0.5) / (b.x - 0.5)).toBeCloseTo(0.25, 9)
    expect(draft.x).toBeCloseTo(b.x, 4)
    expect(draft.y).toBeCloseTo(b.y, 4)
  })

  it('clamps a rectangle dragged past the right edge on each axis separately', async () => {
    const { stage } = await openDrawing()
    choose('Rectangle')
    ptr(stage, 'pointerdown', 400, 200)
    ptr(stage, 'pointermove', 1200, 300)
    ptr(stage, 'pointerup', 1200, 300)
    const b = JSON.parse(marks()[0]?.getAttribute('data-mark-b') ?? 'null')
    expect(b).toEqual({ x: 1, y: 0.75 })
  })
})
