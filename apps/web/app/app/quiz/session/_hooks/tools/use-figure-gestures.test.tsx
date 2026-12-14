import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INITIAL_VIEW, type View } from '@/lib/quiz-tools/figure-view'
import { useFigureGestures } from './use-figure-gestures'

const stage = { w: 800, h: 600 }
const base = { w: 800, h: 400 }

let view: View
const set = vi.fn()

function Harness() {
  const ref = { current: null as HTMLDivElement | null }
  const g = useFigureGestures({ stageRef: ref, getView: () => view, stage, base, set })
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: test stage receives gesture and key events
    <div
      ref={(el) => {
        ref.current = el
      }}
      data-testid="stage"
      onKeyDown={g.onKeyDown}
      {...g.stageHandlers}
    >
      <button type="button" data-testid="outside" />
      <div data-quiz-tool="calculator">
        <input data-testid="calc-input" />
      </div>
    </div>
  )
}

const lastView = (): View => set.mock.calls.at(-1)?.[0]

function pointer(el: Element, type: string, id: number, x: number, y: number) {
  const e = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
  })
  Object.defineProperty(e, 'pointerId', { value: id })
  el.dispatchEvent(e)
}

const PATCHED = [
  [Element.prototype, 'setPointerCapture'],
  [Element.prototype, 'getBoundingClientRect'],
] as const
let saved: Array<PropertyDescriptor | undefined>

beforeEach(() => {
  saved = PATCHED.map(([proto, m]) => Object.getOwnPropertyDescriptor(proto, m))
  view = INITIAL_VIEW
  set.mockReset()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0)
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }) as DOMRect
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  PATCHED.forEach(([proto, m], i) => {
    const d = saved[i]
    if (d) Object.defineProperty(proto, m, d)
    else delete (proto as unknown as Record<string, unknown>)[m]
  })
})

describe('figure gestures', () => {
  it('zooms in on wheel up and prevents the page from scrolling', () => {
    const { getByTestId } = render(<Harness />)
    const e = new WheelEvent('wheel', {
      deltaY: -100,
      clientX: 600,
      clientY: 300,
      cancelable: true,
      bubbles: true,
    })
    getByTestId('stage').dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
    expect(lastView().z).toBeCloseTo(Math.exp(0.15), 5)
  })

  it.each([
    ['pixels', 0, -100],
    ['lines', 1, -100 / 16],
    ['pages', 2, -100 / 600],
  ])('zooms equally for the same distance in %s', (_name, deltaMode, deltaY) => {
    const { getByTestId } = render(<Harness />)
    getByTestId('stage').dispatchEvent(
      new WheelEvent('wheel', { deltaY, deltaMode, cancelable: true, bubbles: true }),
    )
    expect(lastView().z).toBeCloseTo(Math.exp(0.15), 5)
  })

  it('zooms out on wheel down but never below 100%', () => {
    const { getByTestId } = render(<Harness />)
    getByTestId('stage').dispatchEvent(
      new WheelEvent('wheel', { deltaY: 400, cancelable: true, bubbles: true }),
    )
    expect(lastView().z).toBe(1)
  })

  it('pans with one pointer when zoomed in', () => {
    view = { z: 2, tx: 0, ty: 0 }
    const { getByTestId } = render(<Harness />)
    const s = getByTestId('stage')
    pointer(s, 'pointerdown', 1, 400, 300)
    pointer(s, 'pointermove', 1, 360, 300)
    expect(lastView()).toEqual({ z: 2, tx: -40, ty: 0 })
  })

  it('keeps the image centred with one pointer at 100%', () => {
    const { getByTestId } = render(<Harness />)
    const s = getByTestId('stage')
    pointer(s, 'pointerdown', 1, 400, 300)
    pointer(s, 'pointermove', 1, 300, 250)
    expect(set.mock.calls.every(([v]) => v.tx === 0 && v.ty === 0)).toBe(true)
  })

  it('zooms in when two pointers move apart', () => {
    const { getByTestId } = render(<Harness />)
    const s = getByTestId('stage')
    pointer(s, 'pointerdown', 1, 350, 300)
    pointer(s, 'pointerdown', 2, 450, 300)
    pointer(s, 'pointermove', 2, 550, 300)
    expect(lastView().z).toBeCloseTo(2, 5)
  })

  it('stops pinching when a pointer lifts', () => {
    const { getByTestId } = render(<Harness />)
    const s = getByTestId('stage')
    pointer(s, 'pointerdown', 1, 350, 300)
    pointer(s, 'pointerdown', 2, 450, 300)
    pointer(s, 'pointerup', 2, 450, 300)
    set.mockClear()
    pointer(s, 'pointermove', 2, 700, 300)
    expect(set).toHaveBeenCalledTimes(0)
  })

  it.each([
    ['+', 1.25],
    ['=', 1.25],
  ])('zooms in by 1.25 on key %s', (key, z) => {
    const { getByTestId } = render(<Harness />)
    fireEvent.keyDown(getByTestId('outside'), { key })
    expect(lastView().z).toBeCloseTo(z, 5)
  })

  it('zooms out on - and resets on 0', () => {
    view = { z: 2, tx: 10, ty: 0 }
    const { getByTestId } = render(<Harness />)
    fireEvent.keyDown(getByTestId('outside'), { key: '-' })
    expect(lastView().z).toBeCloseTo(1.6, 5)
    fireEvent.keyDown(getByTestId('outside'), { key: '0' })
    expect(lastView()).toEqual(INITIAL_VIEW)
  })

  it('ignores zoom keys typed inside the calculator', () => {
    const { getByTestId } = render(<Harness />)
    fireEvent.keyDown(getByTestId('calc-input'), { key: '+' })
    expect(set).toHaveBeenCalledTimes(0)
  })
})

function DrawHarness({ drawing }: Readonly<{ drawing: boolean }>) {
  const ref = { current: null as HTMLDivElement | null }
  const g = useFigureGestures({
    stageRef: ref,
    getView: () => view,
    stage,
    base,
    set,
    drawing,
  } as never)
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: test stage receives gesture and key events
    <div
      ref={(el) => {
        ref.current = el
      }}
      data-testid="stage"
      onKeyDown={g.onKeyDown}
      {...g.stageHandlers}
    />
  )
}

describe('figure gestures while drawing', () => {
  it('zooms on the wheel and stops the page from scrolling', () => {
    const { getByTestId } = render(<DrawHarness drawing />)
    const e = new WheelEvent('wheel', { deltaY: -100, cancelable: true, bubbles: true })
    getByTestId('stage').dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
    expect(lastView().z).toBeCloseTo(Math.exp(0.15), 5)
  })

  it('does not pan with one pointer', () => {
    view = { z: 2, tx: 0, ty: 0 }
    const { getByTestId } = render(<DrawHarness drawing />)
    const s = getByTestId('stage')
    pointer(s, 'pointerdown', 1, 400, 300)
    pointer(s, 'pointermove', 1, 360, 300)
    expect(set).not.toHaveBeenCalled()
  })

  it('pinch-zooms with two pointers', () => {
    const { getByTestId } = render(<DrawHarness drawing />)
    const s = getByTestId('stage')
    pointer(s, 'pointerdown', 1, 350, 300)
    pointer(s, 'pointerdown', 2, 450, 300)
    pointer(s, 'pointermove', 2, 550, 300)
    expect(lastView().z).toBeCloseTo(2, 5)
  })

  it('does not pan with the remaining pointer after a pinch until all pointers are up', () => {
    view = { z: 2, tx: 0, ty: 0 }
    const { getByTestId } = render(<DrawHarness drawing />)
    const s = getByTestId('stage')
    pointer(s, 'pointerdown', 1, 350, 300)
    pointer(s, 'pointerdown', 2, 450, 300)
    pointer(s, 'pointermove', 2, 550, 300)
    expect(set).toHaveBeenCalled()
    pointer(s, 'pointerup', 2, 550, 300)
    set.mockClear()
    pointer(s, 'pointermove', 1, 300, 300)
    expect(set).not.toHaveBeenCalled()
  })

  it('still zooms with the plus key', () => {
    const { getByTestId } = render(<DrawHarness drawing />)
    fireEvent.keyDown(getByTestId('stage'), { key: '+' })
    expect(lastView().z).toBeGreaterThan(1)
  })

  it('pans again once drawing is off', () => {
    view = { z: 2, tx: 0, ty: 0 }
    const { getByTestId } = render(<DrawHarness drawing={false} />)
    const s = getByTestId('stage')
    pointer(s, 'pointerdown', 1, 400, 300)
    pointer(s, 'pointermove', 1, 360, 300)
    expect(lastView()).toEqual({ z: 2, tx: -40, ty: 0 })
  })
})

describe('figure gestures after a drawing session', () => {
  it('pans, not pinches, after drawing is toggled on and off mid-touch', () => {
    view = { z: 2, tx: 0, ty: 0 }
    const { getByTestId, rerender } = render(<DrawHarness drawing={false} />)
    const s = getByTestId('stage')
    pointer(s, 'pointerdown', 1, 300, 300)
    rerender(<DrawHarness drawing />)
    rerender(<DrawHarness drawing={false} />)
    pointer(s, 'pointerdown', 2, 400, 300)
    set.mockClear()
    pointer(s, 'pointermove', 2, 410, 300)
    expect(lastView()).toEqual({ z: 2, tx: 10, ty: 0 })
  })

  it('pans, not pinches, when the first pointer lifts during drawing before drawing ends', () => {
    view = { z: 2, tx: 0, ty: 0 }
    const { getByTestId, rerender } = render(<DrawHarness drawing={false} />)
    const s = getByTestId('stage')
    pointer(s, 'pointerdown', 1, 300, 300)
    rerender(<DrawHarness drawing />)
    pointer(s, 'pointerup', 1, 300, 300)
    rerender(<DrawHarness drawing={false} />)
    pointer(s, 'pointerdown', 2, 400, 300)
    set.mockClear()
    pointer(s, 'pointermove', 2, 410, 300)
    expect(lastView()).toEqual({ z: 2, tx: 10, ty: 0 })
  })
})
