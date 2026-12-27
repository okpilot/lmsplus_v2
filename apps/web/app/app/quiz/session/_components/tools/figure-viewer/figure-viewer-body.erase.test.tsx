import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useQuizTools } from '../../../_hooks/tools/use-quiz-tools'
import { FigureViewerHost } from './figure-viewer-host'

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

function Harness() {
  const tools = useQuizTools()
  const [q] = useState('q1')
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
const ids = () => marks().map((g) => g.getAttribute('data-mark-id'))
const isHidden = (g: Element) =>
  (g as HTMLElement).style.display === 'none' || g.hasAttribute('data-erasing')
const hiddenIds = () =>
  marks()
    .filter(isHidden)
    .map((g) => g.getAttribute('data-mark-id'))
const choose = (name: string) => act(() => screen.getByRole('button', { name }).click())

/** Three horizontal lines, ids 1..3, at y = 50, 150, 300; Eraser chosen. */
async function threeLines() {
  const r = await openDrawing()
  choose('Line')
  drag(r.stage, [100, 50], [300, 50])
  drag(r.stage, [100, 150], [300, 150])
  drag(r.stage, [100, 300], [300, 300])
  expect(ids()).toEqual(['1', '2', '3'])
  choose('Eraser')
  return r
}
/** Two crossing lines, ids 1 and 2, crossing at (200, 200); Eraser chosen. */
async function crossingLines() {
  const r = await openDrawing()
  choose('Line')
  drag(r.stage, [100, 100], [300, 300])
  drag(r.stage, [100, 300], [300, 100])
  expect(ids()).toEqual(['1', '2'])
  choose('Eraser')
  return r
}
/** Pointer 1 down at (200, from), then moves in 10 px steps to `to`. */
function sweep(stage: Element, from: number, to: number, id = 1) {
  ptr(stage, 'pointerdown', 200, from, id)
  for (let y = from + 10; y <= to; y += 10) ptr(stage, 'pointermove', 200, y, id)
}

describe('erasing marks in the figure viewer', () => {
  it('removes the two marks a drag touches and keeps the third', async () => {
    const { stage } = await threeLines()
    sweep(stage, 30, 170)
    ptr(stage, 'pointerup', 200, 170)
    expect(ids()).toEqual(['3'])
  })

  it('hides the touched marks during the drag without removing them', async () => {
    const { stage } = await threeLines()
    sweep(stage, 30, 170)
    expect(marks()).toHaveLength(3)
    expect(hiddenIds()).toEqual(['1', '2'])
    ptr(stage, 'pointerup', 200, 170)
  })

  it('erases the touched marks as one undo step', async () => {
    const { user, stage } = await threeLines()
    sweep(stage, 30, 170)
    ptr(stage, 'pointerup', 200, 170)
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(ids()).toEqual(['1', '2', '3'])
    expect(hiddenIds()).toEqual([])
  })

  it('erases the mark under a tap', async () => {
    const { stage } = await threeLines()
    ptr(stage, 'pointerdown', 200, 150)
    ptr(stage, 'pointerup', 200, 150)
    expect(ids()).toEqual(['1', '3'])
  })

  it('changes nothing and records no undo step for a tap on empty figure', async () => {
    const { user, stage } = await threeLines()
    ptr(stage, 'pointerdown', 200, 220)
    ptr(stage, 'pointerup', 200, 220)
    expect(ids()).toEqual(['1', '2', '3'])
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(ids()).toEqual(['1', '2'])
  })

  it('draws no mark while the Eraser is chosen', async () => {
    const { stage } = await threeLines()
    drag(stage, [400, 100], [600, 250])
    expect(ids()).toEqual(['1', '2', '3'])
  })

  it('restores every mark and removes none when the pointer is cancelled mid-erase', async () => {
    const { stage } = await threeLines()
    sweep(stage, 30, 170)
    expect(hiddenIds()).toEqual(['1', '2'])
    ptr(stage, 'pointercancel', 200, 170)
    expect(ids()).toEqual(['1', '2', '3'])
    expect(hiddenIds()).toEqual([])
    ptr(stage, 'pointerup', 200, 170)
    expect(ids()).toEqual(['1', '2', '3'])
  })

  it('restores every mark and removes none when a second pointer goes down mid-erase', async () => {
    const { stage } = await threeLines()
    sweep(stage, 30, 170)
    ptr(stage, 'pointerdown', 600, 300, 2)
    expect(hiddenIds()).toEqual([])
    ptr(stage, 'pointerup', 600, 300, 2)
    ptr(stage, 'pointerup', 200, 170, 1)
    expect(ids()).toEqual(['1', '2', '3'])
  })

  it('restores every mark and removes none when a second finger goes down on the calculator window mid-erase', async () => {
    const { user, stage } = await threeLines()
    await user.click(screen.getByRole('button', { name: 'Calculator' }))
    const calc = screen.getByRole('dialog', { name: 'Calculator' })
    sweep(stage, 30, 170)
    expect(hiddenIds()).toEqual(['1', '2'])
    ptr(calc, 'pointerdown', 20, 20, 2)
    expect(hiddenIds()).toEqual([])
    ptr(stage, 'pointerup', 200, 170, 1)
    expect(ids()).toEqual(['1', '2', '3'])
  })

  it('restores every mark and removes none when Draw is switched off mid-erase', async () => {
    const { user, stage } = await threeLines()
    sweep(stage, 30, 170)
    await user.click(screen.getByTestId('draw-toggle'))
    ptr(stage, 'pointerup', 200, 170)
    expect(ids()).toEqual(['1', '2', '3'])
    expect(hiddenIds()).toEqual([])
  })

  it('taps erase only the later of two crossing marks', async () => {
    const { stage } = await crossingLines()
    ptr(stage, 'pointerdown', 200, 200)
    ptr(stage, 'pointerup', 200, 200)
    expect(ids()).toEqual(['1'])
  })

  it('erases both crossing marks when a drag passes over the crossing', async () => {
    const { stage } = await crossingLines()
    ptr(stage, 'pointerdown', 150, 200)
    for (let x = 160; x <= 250; x += 10) ptr(stage, 'pointermove', x, 200)
    ptr(stage, 'pointerup', 250, 200)
    expect(ids()).toEqual([])
  })

  it('treats 2 px of jitter as a tap that erases only the topmost mark', async () => {
    const { stage } = await crossingLines()
    ptr(stage, 'pointerdown', 200, 200)
    ptr(stage, 'pointermove', 202, 201)
    ptr(stage, 'pointerup', 202, 201)
    expect(ids()).toEqual(['1'])
  })

  it('leaves no hidden mark and no change when the touched marks were undone mid-drag', async () => {
    const { stage } = await threeLines()
    sweep(stage, 130, 160)
    expect(hiddenIds()).toEqual(['2'])
    fireEvent.keyDown(stage, { key: 'z', ctrlKey: true })
    ptr(stage, 'pointerup', 200, 160)
    expect(ids()).toEqual(['1', '2'])
    expect(hiddenIds()).toEqual([])
  })

  it('keeps Redo available when an erase touched marks that were already gone', async () => {
    const { stage } = await threeLines()
    sweep(stage, 280, 310)
    const redo = screen.getByRole('button', { name: 'Redo' })
    expect(redo).toHaveAttribute('aria-disabled', 'true')
    fireEvent.keyDown(stage, { key: 'z', ctrlKey: true })
    ptr(stage, 'pointerup', 200, 310)
    expect(redo).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('draws again after choosing the Pen following an erase', async () => {
    const { stage } = await threeLines()
    ptr(stage, 'pointerdown', 200, 50)
    ptr(stage, 'pointerup', 200, 50)
    choose('Pen')
    drag(stage, [400, 100], [600, 250])
    expect(marks()).toHaveLength(3)
  })

  describe('at 800% zoom', () => {
    async function zoomedLine() {
      const r = await openDrawing()
      choose('Line')
      drag(r.stage, [100, 50], [300, 50])
      expect(ids()).toEqual(['1'])
      const vb = (screen.getByTestId('figure-marks').getAttribute('viewBox') ?? '').split(' ')
      const w = Number(vb[2]) * 8
      const h = Number(vb[3]) * 8
      expect(w).toBeGreaterThan(0)
      Element.prototype.getBoundingClientRect = () =>
        ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0 }) as DOMRect
      choose('Eraser')
      return { ...r, x: 0.25 * w, y: 0.125 * h }
    }

    it('erases a mark touched at the visible edge of its thick line, 11 px from its centre', async () => {
      const { stage, x, y } = await zoomedLine()
      ptr(stage, 'pointerdown', x, y + 11)
      ptr(stage, 'pointerup', x, y + 11)
      expect(ids()).toEqual([])
    })

    it('keeps a mark touched 30 px beside its thick line', async () => {
      const { stage, x, y } = await zoomedLine()
      ptr(stage, 'pointerdown', x, y + 30)
      ptr(stage, 'pointerup', x, y + 30)
      expect(ids()).toEqual(['1'])
    })
  })
})
