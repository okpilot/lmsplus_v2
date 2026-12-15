import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FigureCard } from './figure-card'

const CONTAINER = { left: 0, top: 0, width: 800, height: 600 }
const CARD_W = 300
const CARD_H = 200
const FOLDED_H = 40
const TALL_H = 420

let cardH = CARD_H

let frames: Map<number, FrameRequestCallback>
let next: number
const flush = () => {
  const run = [...frames.values()]
  frames.clear()
  for (const f of run) f(0)
}

function rectOf(el: HTMLElement) {
  if (el.getAttribute('data-quiz-tool') === 'question-card') {
    const h = el.querySelector('[aria-label="Restore question"]') ? FOLDED_H : cardH
    return { left: 0, top: 0, width: CARD_W, height: h }
  }
  return CONTAINER
}

let resizeCallbacks: ResizeObserverCallback[]

beforeEach(() => {
  cardH = CARD_H
  frames = new Map()
  next = 1
  resizeCallbacks = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(next, cb)
    return next++
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(cb)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const r = rectOf(this)
    return {
      ...r,
      right: r.left + r.width,
      bottom: r.top + r.height,
      x: r.left,
      y: r.top,
    } as DOMRect
  })
  for (const [prop, pick] of [
    ['clientWidth', (r: typeof CONTAINER) => r.width],
    ['offsetWidth', (r: typeof CONTAINER) => r.width],
    ['clientHeight', (r: typeof CONTAINER) => r.height],
    ['offsetHeight', (r: typeof CONTAINER) => r.height],
  ] as const) {
    vi.spyOn(HTMLElement.prototype, prop, 'get').mockImplementation(function (this: HTMLElement) {
      return pick(rectOf(this))
    })
  }
  HTMLElement.prototype.setPointerCapture = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

type Over = Partial<{
  pos: { x: number; y: number } | undefined
  minimised: boolean
  desktop: boolean
}>

function mount(over: Over = {}) {
  const p = {
    questionNumber: 7,
    summary: 'What is the lift formula?',
    pos: 'pos' in over ? over.pos : { x: 100, y: 100 },
    minimised: over.minimised ?? false,
    desktop: over.desktop ?? true,
    onMove: vi.fn(),
    onMinimised: vi.fn(),
    onClose: vi.fn(),
  }
  const ui = (q: typeof p): ReactNode => (
    <div data-testid="container" style={{ position: 'relative' }}>
      <FigureCard {...q}>
        <p>card body</p>
      </FigureCard>
    </div>
  )
  const r = render(ui(p))
  return { p, rerender: (o: Partial<typeof p>) => r.rerender(ui({ ...p, ...o })) }
}

describe('figure card shell', () => {
  it('is a group named Question marked as a quiz tool', () => {
    mount()
    const card = screen.getByRole('group', { name: 'Question' })
    expect(card).toHaveAttribute('data-quiz-tool', 'question-card')
    expect(card).toHaveTextContent('card body')
  })

  it('titles the header with the question number', () => {
    mount()
    expect(screen.getByText('Question 7')).toBeInTheDocument()
  })

  it('offers a minimise toggle that reports expanded and calls onMinimised', async () => {
    const { p } = mount()
    const b = screen.getByRole('button', { name: 'Minimise question' })
    expect(b).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(b)
    expect(p.onMinimised).toHaveBeenCalledWith(true)
  })

  it('offers a restore toggle that reports collapsed and shows the stem summary when minimised', async () => {
    const { p } = mount({ minimised: true })
    const b = screen.getByRole('button', { name: 'Restore question' })
    expect(b).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('What is the lift formula?')).toBeInTheDocument()
    await userEvent.click(b)
    expect(p.onMinimised).toHaveBeenCalledWith(false)
  })

  it('closes from the close button', async () => {
    const { p } = mount()
    await userEvent.click(screen.getByRole('button', { name: 'Close question card' }))
    expect(p.onClose).toHaveBeenCalledTimes(1)
  })

  it('has no Previous, Next or Skip button', () => {
    mount()
    expect(screen.getAllByRole('button').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /previous|next|skip/i })).toBeNull()
  })
})

describe('figure card placement', () => {
  it('places an unplaced card at the bottom-right with a 16 px margin', () => {
    const { p } = mount({ pos: undefined })
    expect(p.onMove).toHaveBeenCalledTimes(1)
    expect(p.onMove).toHaveBeenCalledWith({ x: 800 - CARD_W - 16, y: 600 - CARD_H - 16 })
  })

  it('does not commit a position when the stored one is already inside', () => {
    const { p } = mount({ pos: { x: 100, y: 100 } })
    expect(p.onMove).toHaveBeenCalledTimes(0)
  })

  it('pulls a stored position that is outside the container back inside on mount', () => {
    const { p } = mount({ pos: { x: 3000, y: 3000 } })
    expect(p.onMove).toHaveBeenCalledWith({ x: 500, y: 400 })
  })

  it('does not place a phone panel', () => {
    const { p } = mount({ pos: undefined, desktop: false })
    expect(p.onMove).toHaveBeenCalledTimes(0)
  })
})

describe('figure card drag', () => {
  function drag(to: { x: number; y: number }) {
    const header = screen.getByText('Question 7')
    fireEvent.pointerDown(header, { button: 0, pointerId: 1, clientX: 110, clientY: 110 })
    fireEvent.pointerMove(header, { pointerId: 1, clientX: to.x, clientY: to.y })
    flush()
    return header
  }

  it('moves by transform during the drag and commits one position on pointer up', () => {
    const { p } = mount()
    const header = drag({ x: 150, y: 130 })
    const card = screen.getByRole('group', { name: 'Question' })
    expect(p.onMove).toHaveBeenCalledTimes(0)
    expect(card.style.transform).toContain('40px')
    fireEvent.pointerUp(header, { pointerId: 1 })
    expect(p.onMove).toHaveBeenCalledTimes(1)
    expect(p.onMove).toHaveBeenCalledWith({ x: 140, y: 120 })
  })

  it('commits nothing and clears the transform when the pointer is cancelled', () => {
    const { p } = mount()
    const header = drag({ x: 200, y: 200 })
    fireEvent.pointerCancel(header, { pointerId: 1 })
    expect(p.onMove).toHaveBeenCalledTimes(0)
    expect(screen.getByRole('group', { name: 'Question' }).style.transform).toBe('')
  })

  it('stays draggable while minimised', () => {
    const { p } = mount({ minimised: true })
    const header = drag({ x: 150, y: 130 })
    fireEvent.pointerUp(header, { pointerId: 1 })
    expect(p.onMove).toHaveBeenCalledWith({ x: 140, y: 120 })
  })

  it('does not start a drag from the minimise button', () => {
    const { p } = mount()
    const b = screen.getByRole('button', { name: 'Minimise question' })
    fireEvent.pointerDown(b, { button: 0, pointerId: 1, clientX: 110, clientY: 110 })
    fireEvent.pointerMove(b, { pointerId: 1, clientX: 300, clientY: 300 })
    fireEvent.pointerUp(b, { pointerId: 1 })
    expect(p.onMove).toHaveBeenCalledTimes(0)
  })
})

describe('figure card fold', () => {
  it('keeps the top edge when a card in the upper half is minimised', async () => {
    const { p, rerender } = mount({ pos: { x: 100, y: 100 } })
    await userEvent.click(screen.getByRole('button', { name: 'Minimise question' }))
    rerender({ minimised: true })
    expect(p.onMove).toHaveBeenCalledTimes(0)
  })

  it('keeps the bottom edge when a card in the lower half is minimised', async () => {
    const { p, rerender } = mount({ pos: { x: 100, y: 380 } })
    await userEvent.click(screen.getByRole('button', { name: 'Minimise question' }))
    rerender({ minimised: true })
    expect(p.onMove).toHaveBeenCalledTimes(1)
    expect(p.onMove).toHaveBeenCalledWith({ x: 100, y: 380 + CARD_H - FOLDED_H })
  })
})

describe('figure card fold of a tall card', () => {
  it('keeps the bottom edge of a tall card whose top is above the midline and centre below, and restores its top', async () => {
    cardH = TALL_H
    const { p, rerender } = mount({ pos: { x: 100, y: 100 } })
    await userEvent.click(screen.getByRole('button', { name: 'Minimise question' }))
    rerender({ minimised: true })
    expect(p.onMove).toHaveBeenLastCalledWith({ x: 100, y: 100 + TALL_H - FOLDED_H })
    rerender({ minimised: true, pos: { x: 100, y: 100 + TALL_H - FOLDED_H } })
    await userEvent.click(screen.getByRole('button', { name: 'Restore question' }))
    rerender({ minimised: false, pos: { x: 100, y: 100 + TALL_H - FOLDED_H } })
    expect(p.onMove).toHaveBeenLastCalledWith({ x: 100, y: 100 })
  })
})

describe('figure card phone panel', () => {
  it('has a close button and neither minimise nor drag', () => {
    const { p } = mount({ desktop: false })
    expect(screen.getByRole('button', { name: 'Close question card' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /minimise|restore/i })).toBeNull()
    const header = screen.getByText('Question 7')
    fireEvent.pointerDown(header, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(header, { pointerId: 1, clientX: 90, clientY: 90 })
    flush()
    fireEvent.pointerUp(header, { pointerId: 1 })
    expect(p.onMove).toHaveBeenCalledTimes(0)
  })

  it('closes only the panel on Escape and stops the key reaching the viewer', async () => {
    const outer = vi.fn()
    const { p } = mount({ desktop: false })
    document.body.addEventListener('keydown', outer)
    await userEvent.click(screen.getByText('card body'))
    await userEvent.keyboard('{Escape}')
    document.body.removeEventListener('keydown', outer)
    expect(p.onClose).toHaveBeenCalledTimes(1)
    expect(outer).toHaveBeenCalledTimes(0)
  })
})
