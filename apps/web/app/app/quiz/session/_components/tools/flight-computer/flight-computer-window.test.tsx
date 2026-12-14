import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useQuizTools } from '../../../_hooks/tools/use-quiz-tools'
import { QuizToolsHost } from '../quiz-tools-host'
import { QuizToolbox } from '../toolbox'

let tools: ReturnType<typeof useQuizTools>
let frames: Map<number, FrameRequestCallback>
let nextFrame: number

const flush = () => {
  const run = [...frames.values()]
  frames.clear()
  act(() => {
    for (const f of run) f(0)
  })
}

function Harness() {
  tools = useQuizTools()
  return (
    <>
      <QuizToolbox tools={tools} />
      <QuizToolsHost tools={tools} />
    </>
  )
}

// One shared rect: 320 x 320 at (100, 100). Face fraction (fx, fy) maps to (100 + 320 fx, 100 + 320 fy).
const FACE = { left: 100, top: 100, width: 320, height: 320 }
const at = (fx: number, fy: number): [number, number] => [
  FACE.left + FACE.width * fx,
  FACE.top + FACE.height * fy,
]

beforeEach(() => {
  frames = new Map()
  nextFrame = 1
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: true,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(nextFrame, cb)
    return nextFrame++
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true })
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => true)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        ...FACE,
        right: FACE.left + FACE.width,
        bottom: FACE.top + FACE.height,
        x: FACE.left,
        y: FACE.top,
      }) as DOMRect,
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function ptr(el: Element, type: string, x: number, y: number, id = 1, button = 0) {
  const e = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button,
  })
  Object.defineProperty(e, 'pointerId', { value: id })
  Object.defineProperty(e, 'pointerType', { value: 'mouse' })
  act(() => {
    el.dispatchEvent(e)
  })
}

const fcToggle = () => screen.getByRole('button', { name: 'Flight computer' })
const dialog = () => screen.getByRole('dialog', { name: 'Flight computer' })
const face = () => screen.getByTestId('fc-face')
const clip = () => screen.getByTestId('fc-clip')
const btn = (name: string | RegExp) => screen.getByRole('button', { name })
const prefix = () => (face().getAttribute('data-side') === 'wind' ? 'wind' : 'calc')
const rearName = () => `${prefix()}-rear`
const layer = (name: string) => {
  const el = dialog().querySelector<HTMLElement>(`[data-fc-layer="${name}"]`)
  if (!el) throw new Error(`no layer ${name}`)
  return el
}
const marks = () => dialog().querySelectorAll('[data-fc-mark]')
const rotation = (name: string) => Number(layer(name).getAttribute('data-rotation'))
const view = () => ({
  z: Number(clip().getAttribute('data-zoom')),
  fx: Number(clip().getAttribute('data-fx')),
  fy: Number(clip().getAttribute('data-fy')),
})

function open() {
  render(<Harness />)
  fireEvent.click(fcToggle())
}

/** Drag the rear ring from its left edge to the top: a clockwise quarter turn about the dial centre. */
function turnQuarter(up = true) {
  const [x0, y0] = at(0.06, 0.5)
  ptr(face(), 'pointerdown', x0, y0)
  const [x1, y1] = at(0.1, 0.25)
  ptr(face(), 'pointermove', x1, y1)
  const [x2, y2] = at(0.25, 0.1)
  ptr(face(), 'pointermove', x2, y2)
  const [x3, y3] = at(0.5, 0.06)
  ptr(face(), 'pointermove', x3, y3)
  flush()
  if (up) ptr(face(), 'pointerup', x3, y3)
}

function stroke(from: [number, number], to: [number, number], steps = 4, id = 1) {
  ptr(face(), 'pointerdown', from[0], from[1], id)
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    ptr(face(), 'pointermove', from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, id)
  }
  flush()
}

describe('flight computer disc turning', () => {
  it('turns the ring under the pointer by the pointer angle and commits it on pointerup', () => {
    open()
    turnQuarter()
    expect(Math.abs(rotation(rearName()) - 90)).toBeLessThanOrEqual(2)
  })

  it('keeps the committed rotation until pointerup while the disc image turns live', () => {
    open()
    const before = layer(rearName()).style.transform
    turnQuarter(false)
    expect(layer(rearName()).style.transform).not.toBe(before)
    expect(rotation(rearName())).toBe(0)
    const [x, y] = at(0.5, 0.06)
    ptr(face(), 'pointerup', x, y)
    expect(Math.abs(rotation(rearName()) - 90)).toBeLessThanOrEqual(2)
  })

  it('commits nothing and restores the disc on pointercancel', () => {
    open()
    const before = layer(rearName()).style.transform
    turnQuarter(false)
    const [x, y] = at(0.5, 0.06)
    ptr(face(), 'pointercancel', x, y)
    flush()
    expect(rotation(rearName())).toBe(0)
    expect(layer(rearName()).style.transform).toBe(before)
  })

  it('turns nothing when the drag starts on the centre grommet', () => {
    open()
    const [x, y] = at(0.5, 0.5)
    ptr(face(), 'pointerdown', x, y)
    ptr(face(), 'pointermove', x + 40, y + 10)
    ptr(face(), 'pointermove', x + 80, y + 40)
    flush()
    ptr(face(), 'pointerup', x + 80, y + 40)
    const turned = [...dialog().querySelectorAll('[data-fc-layer]')].map((l) =>
      l.getAttribute('data-rotation'),
    )
    expect(turned.every((r) => Number(r) === 0)).toBe(true)
  })

  it('turns nothing on a drag that starts with a secondary button', () => {
    open()
    const [x0, y0] = at(0.06, 0.5)
    ptr(face(), 'pointerdown', x0, y0, 1, 2)
    const [x1, y1] = at(0.5, 0.06)
    ptr(face(), 'pointermove', x1, y1)
    flush()
    ptr(face(), 'pointerup', x1, y1)
    expect(rotation(rearName())).toBe(0)
  })

  it('never turns a disc on a wheel anywhere on the window', () => {
    open()
    fireEvent.wheel(layer(rearName()), { deltaY: -300 })
    fireEvent.wheel(dialog(), { deltaY: 300 })
    fireEvent.wheel(btn('Pencil'), { deltaY: -300 })
    const turned = [...dialog().querySelectorAll('[data-fc-layer]')].map((l) =>
      l.getAttribute('data-rotation'),
    )
    expect(turned.every((r) => Number(r) === 0)).toBe(true)
  })
})

describe('flight computer pencil', () => {
  it('shows a live draft while drawing and commits one mark on pointerup', () => {
    open()
    fireEvent.click(btn('Pencil'))
    stroke(at(0.06, 0.5), at(0.3, 0.7))
    expect(marks()).toHaveLength(0)
    expect(dialog().querySelector('[data-fc-draft]')?.getAttribute('d')).not.toBe('')
    const [x, y] = at(0.3, 0.7)
    ptr(face(), 'pointerup', x, y)
    expect(marks()).toHaveLength(1)
  })

  it('does not turn a disc while the pencil is on', () => {
    open()
    fireEvent.click(btn('Pencil'))
    stroke(at(0.06, 0.5), at(0.5, 0.06))
    const [x, y] = at(0.5, 0.06)
    ptr(face(), 'pointerup', x, y)
    expect(rotation(rearName())).toBe(0)
  })

  it('discards the stroke on pointercancel', () => {
    open()
    fireEvent.click(btn('Pencil'))
    stroke(at(0.06, 0.5), at(0.3, 0.7))
    const [x, y] = at(0.3, 0.7)
    ptr(face(), 'pointercancel', x, y)
    flush()
    expect(marks()).toHaveLength(0)
    expect(dialog().querySelector('[data-fc-draft]')?.getAttribute('d') ?? '').toBe('')
  })

  it('makes a dot from a tap', () => {
    open()
    fireEvent.click(btn('Pencil'))
    const [x, y] = at(0.06, 0.5)
    ptr(face(), 'pointerdown', x, y)
    ptr(face(), 'pointerup', x, y)
    expect(marks()).toHaveLength(1)
  })

  it('cancels the stroke when a second pointer goes down and adds no mark when both lift', () => {
    open()
    fireEvent.click(btn('Pencil'))
    stroke(at(0.06, 0.5), at(0.3, 0.7))
    const [sx, sy] = at(0.7, 0.3)
    ptr(face(), 'pointerdown', sx, sy, 2)
    ptr(face(), 'pointerup', sx, sy, 2)
    const [x, y] = at(0.3, 0.7)
    ptr(face(), 'pointerup', x, y, 1)
    expect(marks()).toHaveLength(0)
  })

  it('starts no stroke from a secondary-button pointerdown', () => {
    open()
    fireEvent.click(btn('Pencil'))
    const [x0, y0] = at(0.06, 0.5)
    ptr(face(), 'pointerdown', x0, y0, 1, 2)
    const [x1, y1] = at(0.3, 0.7)
    ptr(face(), 'pointermove', x1, y1)
    flush()
    ptr(face(), 'pointerup', x1, y1)
    expect(marks()).toHaveLength(0)
  })

  it('draws a straight line as one mark with its end points', () => {
    open()
    fireEvent.click(btn('Straight line'))
    stroke(at(0.06, 0.5), at(0.3, 0.7))
    const [x, y] = at(0.3, 0.7)
    ptr(face(), 'pointerup', x, y)
    const m = dialog().querySelector('[data-fc-mark]')
    expect(
      ['x1', 'y1', 'x2', 'y2'].map((a) => Number.isFinite(Number(m?.getAttribute(a)))),
    ).toEqual([true, true, true, true])
  })

  it('draws marks in the constant magenta ink with no vector-effect', () => {
    open()
    fireEvent.click(btn('Straight line'))
    stroke(at(0.06, 0.5), at(0.3, 0.7))
    const [x, y] = at(0.3, 0.7)
    ptr(face(), 'pointerup', x, y)
    const m = dialog().querySelector<SVGElement>('[data-fc-mark]')
    expect(m?.getAttribute('stroke') ?? m?.style.stroke).toBe('var(--ink-magenta)')
    expect(dialog().innerHTML).not.toContain('vector-effect')
  })

  it('turns the marks of a disc with it and keeps the stored points', () => {
    open()
    fireEvent.click(btn('Straight line'))
    stroke(at(0.06, 0.5), at(0.06, 0.7))
    const [ux, uy] = at(0.06, 0.7)
    ptr(face(), 'pointerup', ux, uy)
    fireEvent.click(btn('Straight line'))
    const svg = dialog().querySelector<SVGElement>(`svg[data-fc-marks="${rearName()}"]`)
    const before = dialog().querySelector('[data-fc-mark]')?.getAttribute('x1')
    expect(svg?.querySelectorAll('[data-fc-mark]')).toHaveLength(1)
    turnQuarter()
    expect(Math.abs(rotation(rearName()) - 90)).toBeLessThanOrEqual(2)
    expect(svg?.style.transform).toBe(layer(rearName()).style.transform)
    expect(dialog().querySelector('[data-fc-mark]')?.getAttribute('x1')).toBe(before)
  })

  it('undoes, redoes, drops redo on a new mark, and clears as one undoable step', () => {
    open()
    fireEvent.click(btn('Pencil'))
    const draw = () => {
      stroke(at(0.06, 0.5), at(0.3, 0.7))
      const [x, y] = at(0.3, 0.7)
      ptr(face(), 'pointerup', x, y)
    }
    draw()
    fireEvent.click(btn('Undo'))
    expect(marks()).toHaveLength(0)
    expect(btn('Redo')).toBeEnabled()
    fireEvent.click(btn('Redo'))
    expect(marks()).toHaveLength(1)
    fireEvent.click(btn('Undo'))
    draw()
    expect(btn('Redo')).toBeDisabled()
    draw()
    fireEvent.click(btn('Clear pencil marks'))
    expect(marks()).toHaveLength(0)
    fireEvent.click(btn('Undo'))
    expect(marks()).toHaveLength(2)
  })

  it('keeps the marks after the window closes and reopens', () => {
    open()
    fireEvent.click(btn('Pencil'))
    stroke(at(0.06, 0.5), at(0.3, 0.7))
    const [x, y] = at(0.3, 0.7)
    ptr(face(), 'pointerup', x, y)
    fireEvent.click(fcToggle())
    fireEvent.click(fcToggle())
    expect(marks()).toHaveLength(1)
  })
})

describe('flight computer pan', () => {
  function zoomedIn() {
    open()
    const [cx, cy] = at(0.5, 0.5)
    for (let i = 0; i < 40; i++) fireEvent.wheel(clip(), { deltaY: -500, clientX: cx, clientY: cy })
    fireEvent.click(btn('Pan'))
  }

  it('commits the pan once on pointerup, not during the drag', () => {
    zoomedIn()
    const start = view()
    const [x, y] = at(0.5, 0.5)
    ptr(clip(), 'pointerdown', x, y)
    ptr(clip(), 'pointermove', x - 15, y - 15)
    ptr(clip(), 'pointermove', x - 30, y - 30)
    ptr(clip(), 'pointermove', x - 45, y - 45)
    flush()
    expect(view()).toEqual(start)
    ptr(clip(), 'pointerup', x - 45, y - 45)
    expect([view().fx, view().fy]).not.toEqual([start.fx, start.fy])
  })

  it('commits nothing on pointercancel', () => {
    zoomedIn()
    const start = view()
    const [x, y] = at(0.5, 0.5)
    ptr(clip(), 'pointerdown', x, y)
    ptr(clip(), 'pointermove', x - 30, y - 30)
    flush()
    ptr(clip(), 'pointercancel', x - 30, y - 30)
    flush()
    expect(view()).toEqual(start)
  })
})

describe('flight computer resize', () => {
  const grip = () => screen.getByRole('separator', { name: 'Resize flight computer' })
  const size = () => dialog().getAttribute('data-size')

  it('shows the live size in --fc-size and commits data-size once on pointerup', () => {
    open()
    expect(size()).toBe('320')
    const [x, y] = at(1, 1)
    ptr(grip(), 'pointerdown', x, y)
    ptr(grip(), 'pointermove', x + 20, y + 20)
    ptr(grip(), 'pointermove', x + 40, y + 40)
    ptr(grip(), 'pointermove', x + 60, y + 60)
    flush()
    expect(dialog().style.getPropertyValue('--fc-size')).toBe('380px')
    expect(size()).toBe('320')
    ptr(grip(), 'pointerup', x + 60, y + 60)
    expect(size()).toBe('380')
  })

  it('does not shrink below 260 px', () => {
    open()
    const [x, y] = at(1, 1)
    ptr(grip(), 'pointerdown', x, y)
    ptr(grip(), 'pointermove', x - 100, y - 100)
    ptr(grip(), 'pointermove', x - 300, y - 300)
    flush()
    ptr(grip(), 'pointerup', x - 300, y - 300)
    expect(size()).toBe('260')
  })

  it('commits nothing and restores --fc-size on pointercancel', () => {
    open()
    const [x, y] = at(1, 1)
    ptr(grip(), 'pointerdown', x, y)
    ptr(grip(), 'pointermove', x + 30, y + 30)
    ptr(grip(), 'pointermove', x + 60, y + 60)
    flush()
    ptr(grip(), 'pointercancel', x + 60, y + 60)
    flush()
    expect(size()).toBe('320')
    expect(dialog().style.getPropertyValue('--fc-size')).toBe('320px')
  })

  it('keeps the size and zoom after closing and reopening', () => {
    open()
    const [x, y] = at(1, 1)
    ptr(grip(), 'pointerdown', x, y)
    ptr(grip(), 'pointermove', x + 30, y + 30)
    ptr(grip(), 'pointermove', x + 60, y + 60)
    flush()
    ptr(grip(), 'pointerup', x + 60, y + 60)
    fireEvent.wheel(clip(), { deltaY: -300 })
    const z = view().z
    fireEvent.click(fcToggle())
    fireEvent.click(fcToggle())
    expect([size(), view().z]).toEqual(['380', z])
  })
})

describe('flight computer first placement', () => {
  it('opens inside the viewport at the calculator rule position', () => {
    open()
    expect([dialog().style.left, dialog().style.top]).toEqual(['944px', '564px'])
  })

  it('opens the calculator and the flight computer both inside the viewport', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Calculator' }))
    fireEvent.click(fcToggle())
    const inside = ['Calculator', 'Flight computer'].map((n) => {
      const d = screen.getByRole('dialog', { name: n })
      const x = Number.parseFloat(d.style.left)
      const y = Number.parseFloat(d.style.top)
      return x >= 0 && y >= 0 && x + 320 <= 1280 && y + 320 <= 900
    })
    expect(inside).toEqual([true, true])
  })
})

function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true })
}
const resizeWindow = (w: number, h: number) => {
  setViewport(w, h)
  act(() => {
    window.dispatchEvent(new Event('resize'))
  })
}
const cssSize = () => Number.parseFloat(dialog().style.getPropertyValue('--fc-size'))
const gripEl = () => screen.getByRole('separator', { name: 'Resize flight computer' })

function dragGrip(dx: number) {
  const [x, y] = at(1, 1)
  ptr(gripEl(), 'pointerdown', x, y)
  ptr(gripEl(), 'pointermove', x + dx / 3, y + dx / 3)
  ptr(gripEl(), 'pointermove', x + (2 * dx) / 3, y + (2 * dx) / 3)
  ptr(gripEl(), 'pointermove', x + dx, y + dx)
  flush()
  ptr(gripEl(), 'pointerup', x + dx, y + dx)
}

describe('flight computer fits the viewport', () => {
  it('shrinks the face on a short viewport, keeps the stored size, and restores it when the viewport grows', () => {
    open()
    dragGrip(380)
    expect(dialog().getAttribute('data-size')).toBe('700')
    expect(cssSize()).toBe(700)
    resizeWindow(1024, 500)
    expect(cssSize()).toBeLessThan(500)
    expect(cssSize()).toBeGreaterThanOrEqual(160)
    expect(dialog().getAttribute('data-size')).toBe('700')
    resizeWindow(1280, 900)
    expect(cssSize()).toBe(700)
  })

  it('lets the resize grip go below 260 px when the viewport is too short for it', () => {
    setViewport(1024, 200)
    open()
    const min = Number(gripEl().getAttribute('aria-valuemin'))
    const max = Number(gripEl().getAttribute('aria-valuemax'))
    expect(min).toBeLessThanOrEqual(max)
    expect(min).toBeLessThan(260)
    dragGrip(-300)
    expect(dialog().getAttribute('data-size')).toBe(String(min))
  })
})

describe('flight computer pencil history per side', () => {
  const drawOne = () => {
    if (btn('Pencil').getAttribute('aria-pressed') !== 'true') fireEvent.click(btn('Pencil'))
    stroke(at(0.06, 0.5), at(0.3, 0.7))
    const [x, y] = at(0.3, 0.7)
    ptr(face(), 'pointerup', x, y)
  }
  const flip = () => fireEvent.click(btn(/^Flip to/))

  it('keeps wind marks when the calculator side is undone or cleared, and shows them again on flipping back', () => {
    open()
    drawOne()
    expect(marks()).toHaveLength(1)
    flip()
    expect(btn('Undo')).toBeDisabled()
    expect(btn('Clear pencil marks')).toBeDisabled()
    drawOne()
    expect(btn('Undo')).toBeEnabled()
    fireEvent.click(btn('Clear pencil marks'))
    expect(btn('Clear pencil marks')).toBeDisabled()
    flip()
    expect(face().getAttribute('data-side')).toBe('wind')
    expect(marks()).toHaveLength(1)
    expect(btn('Undo')).toBeEnabled()
    fireEvent.click(btn('Undo'))
    expect(marks()).toHaveLength(0)
  })
})

describe('flight computer pan at zoom 1', () => {
  const zoomIn = () => {
    const [cx, cy] = at(0.5, 0.5)
    for (let i = 0; i < 40; i++) fireEvent.wheel(clip(), { deltaY: -500, clientX: cx, clientY: cy })
  }

  it('shows Pan as not pressed once the zoom returns to 1', () => {
    open()
    zoomIn()
    fireEvent.click(btn('Pan'))
    expect(btn('Pan').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(btn(/^fit/i))
    expect(view().z).toBe(1)
    expect(btn('Pan').getAttribute('aria-pressed')).toBe('false')
  })

  it('resumes Pan when zooming back in', () => {
    open()
    zoomIn()
    fireEvent.click(btn('Pan'))
    fireEvent.click(btn(/^fit/i))
    zoomIn()
    expect(btn('Pan').getAttribute('aria-pressed')).toBe('true')
  })
})

describe('flight computer face layer order', () => {
  it.each(['wind', 'calculator'])(
    'draws each disc marks directly after its image and the fixed marks directly after the topmost image on the %s side',
    (side) => {
      open()
      const sideEl = face().querySelector(`[data-fc-side="${side}"]`)
      expect(sideEl).toBeInstanceOf(HTMLElement)
      const imgs = [...(sideEl?.querySelectorAll<HTMLElement>('img[data-fc-layer]') ?? [])]
      expect(imgs.length).toBeGreaterThan(2)
      const top = imgs.at(-1)
      expect(top).toBeDefined()
      if (!top) throw new Error('no images')
      expect(top.getAttribute('data-fc-layer')).toBe(`${side === 'wind' ? 'wind' : 'calc'}-center`)
      for (const img of imgs.slice(0, -1)) {
        const next = img.nextElementSibling
        expect(next?.tagName.toLowerCase()).toBe('svg')
        expect(next?.getAttribute('data-fc-marks')).toBe(img.getAttribute('data-fc-layer'))
      }
      const after = top.nextElementSibling
      expect(after?.tagName.toLowerCase()).toBe('svg')
      expect(after?.getAttribute('data-fc-marks')).toBe('fixed')
    },
  )
})

describe('flight computer pan with a wheel zoom mid-drag', () => {
  function zoomedTo() {
    open()
    const [cx, cy] = at(0.5, 0.5)
    for (let i = 0; i < 3; i++) fireEvent.wheel(clip(), { deltaY: -200, clientX: cx, clientY: cy })
    fireEvent.click(btn('Pan'))
    return [cx, cy] as const
  }

  it('keeps the zoom of a wheel turn made during a pan and pans only by the movement after it', () => {
    const [cx, cy] = zoomedTo()
    const z0 = view().z
    expect(z0).toBeGreaterThan(1)
    expect(z0).toBeLessThan(4)
    ptr(clip(), 'pointerdown', cx, cy)
    ptr(clip(), 'pointermove', cx - 20, cy - 20)
    flush()
    fireEvent.wheel(clip(), { deltaY: -200, clientX: cx, clientY: cy })
    const post = view()
    expect(post.z).toBeGreaterThan(z0)
    ptr(clip(), 'pointermove', cx - 30, cy - 30)
    ptr(clip(), 'pointermove', cx - 50, cy - 50)
    flush()
    ptr(clip(), 'pointerup', cx - 50, cy - 50)
    const end = view()
    expect(end.z).toBeCloseTo(post.z, 6)
    expect(end.fx).toBeCloseTo(post.fx - 20 / FACE.width, 3)
    expect(end.fy).toBeCloseTo(post.fy - 20 / FACE.height, 3)
  })

  it('keeps the wheel zoom when the pointer is released with no move after the wheel', () => {
    const [cx, cy] = zoomedTo()
    ptr(clip(), 'pointerdown', cx, cy)
    ptr(clip(), 'pointermove', cx - 20, cy - 20)
    flush()
    fireEvent.wheel(clip(), { deltaY: -200, clientX: cx, clientY: cy })
    const post = view()
    ptr(clip(), 'pointerup', cx - 20, cy - 20)
    expect(view()).toEqual(post)
  })
})

describe('flight computer gesture that ends where it began', () => {
  it('repaints the face to the committed view when a pan returns to its start before pointerup', () => {
    open()
    const [cx, cy] = at(0.5, 0.5)
    for (let i = 0; i < 40; i++) fireEvent.wheel(clip(), { deltaY: -500, clientX: cx, clientY: cy })
    fireEvent.click(btn('Pan'))
    const committed = view()
    const inner = () => clip().firstElementChild as HTMLElement
    const before = inner().style.transform
    ptr(clip(), 'pointerdown', cx, cy)
    ptr(clip(), 'pointermove', cx - 30, cy - 30)
    flush()
    expect(inner().style.transform).not.toBe(before)
    ptr(clip(), 'pointermove', cx, cy)
    ptr(clip(), 'pointerup', cx, cy)
    expect(inner().style.transform).toBe(before)
    expect(view()).toEqual(committed)
  })

  it('repaints the disc to its start angle when a turn returns to its start before pointerup', () => {
    open()
    const before = layer(rearName()).style.transform
    const [x0, y0] = at(0.06, 0.5)
    ptr(face(), 'pointerdown', x0, y0)
    const [x1, y1] = at(0.1, 0.25)
    ptr(face(), 'pointermove', x1, y1)
    const [x2, y2] = at(0.5, 0.06)
    ptr(face(), 'pointermove', x2, y2)
    flush()
    expect(layer(rearName()).style.transform).not.toBe(before)
    ptr(face(), 'pointermove', x0, y0)
    ptr(face(), 'pointerup', x0, y0)
    const deg = (t: string) => Number.parseFloat(/rotate\((-?[\d.]+)deg\)/.exec(t)?.[1] ?? '0')
    expect(deg(layer(rearName()).style.transform)).toBe(deg(before))
    expect(rotation(rearName())).toBe(0)
  })
})

describe('flight computer resize grip keyboard', () => {
  const grip = () => screen.getByRole('separator', { name: 'Resize flight computer' })
  const size = () => Number(dialog().getAttribute('data-size'))
  const key = (k: string) => fireEvent.keyDown(grip(), { key: k })
  const num = (a: string) => Number(grip().getAttribute(a))

  it('is focusable with the keyboard', () => {
    open()
    expect(grip().getAttribute('tabindex')).toBe('0')
  })

  it('grows the window by 16 px on ArrowUp and shrinks it by 16 px on ArrowDown', () => {
    open()
    key('ArrowUp')
    expect(size()).toBe(336)
    expect(num('aria-valuenow')).toBe(336)
    key('ArrowDown')
    key('ArrowDown')
    expect(size()).toBe(304)
    expect(num('aria-valuenow')).toBe(304)
  })

  it('jumps to the minimum on Home and the maximum on End', () => {
    open()
    key('Home')
    expect(size()).toBe(num('aria-valuemin'))
    expect(num('aria-valuenow')).toBe(num('aria-valuemin'))
    key('End')
    expect(size()).toBe(num('aria-valuemax'))
    expect(num('aria-valuenow')).toBe(num('aria-valuemax'))
  })

  it('keeps the window inside the viewport after End', () => {
    open()
    key('End')
    const left = Number.parseFloat(dialog().style.left)
    const top = Number.parseFloat(dialog().style.top)
    expect(left + size() + 16).toBeLessThanOrEqual(1280 - 8)
    expect(top + 120 + size()).toBeLessThanOrEqual(900 - 8)
  })
})

describe('flight computer gestures broken by another change', () => {
  const inner = () => clip().firstElementChild as HTMLElement
  const allRotations = () =>
    [...dialog().querySelectorAll('[data-fc-layer]')].map((l) => l.getAttribute('data-rotation'))
  const flip = () => fireEvent.click(btn(/^Flip to/))

  it('repaints a cancelled pan to the view committed by a wheel turn made during it', () => {
    open()
    const [cx, cy] = at(0.5, 0.5)
    for (let i = 0; i < 3; i++) fireEvent.wheel(clip(), { deltaY: -200, clientX: cx, clientY: cy })
    fireEvent.click(btn('Pan'))
    expect(view().z).toBeGreaterThan(1)
    ptr(clip(), 'pointerdown', cx, cy)
    ptr(clip(), 'pointermove', cx - 20, cy - 20)
    flush()
    const beforeWheel = inner().style.transform
    fireEvent.wheel(clip(), { deltaY: -200, clientX: cx, clientY: cy })
    const committed = inner().style.transform
    expect(committed).not.toBe(beforeWheel)
    ptr(clip(), 'pointercancel', cx - 20, cy - 20)
    flush()
    expect(inner().style.transform).toBe(committed)
  })

  it('adds no turn when the face moves under a held disc and the pointer returns to the same screen point', () => {
    // Face rect depends on the view: scaled about the clip origin, offset by the view's fx/fy.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      let r = { ...FACE }
      if (this.getAttribute('data-testid') === 'fc-face') {
        const c = clip()
        const z = Number(c.getAttribute('data-zoom'))
        const fx = Number(c.getAttribute('data-fx'))
        const fy = Number(c.getAttribute('data-fy'))
        r = {
          left: FACE.left - (z - 1) * FACE.width * (fx - 0.25),
          top: FACE.top - (z - 1) * FACE.height * (fy - 0.25),
          width: FACE.width * z,
          height: FACE.height * z,
        }
      }
      return {
        ...r,
        right: r.left + r.width,
        bottom: r.top + r.height,
        x: r.left,
        y: r.top,
      } as DOMRect
    })
    open()
    const [cx, cy] = at(0.5, 0.5)
    for (let i = 0; i < 2; i++) fireEvent.wheel(clip(), { deltaY: -200, clientX: cx, clientY: cy })
    expect(view().z).toBeGreaterThan(1)
    const start = allRotations()
    const scaled = face().getBoundingClientRect()
    const x0 = scaled.left + scaled.width * 0.06
    const y0 = scaled.top + scaled.height * 0.5
    ptr(face(), 'pointerdown', x0, y0)
    for (let i = 0; i < 40; i++) fireEvent.wheel(clip(), { deltaY: 500, clientX: cx, clientY: cy })
    expect(view().z).toBe(1)
    const after = face().getBoundingClientRect()
    expect([after.left, after.top, after.width]).not.toEqual([
      scaled.left,
      scaled.top,
      scaled.width,
    ])
    ptr(face(), 'pointermove', x0, y0)
    flush()
    ptr(face(), 'pointerup', x0, y0)
    expect(allRotations()).toEqual(start)
  })

  it('adds no pencil mark on either side when the side is flipped mid-stroke', () => {
    open()
    fireEvent.click(btn('Pencil'))
    expect(marks()).toHaveLength(0)
    stroke(at(0.06, 0.5), at(0.3, 0.7))
    flip()
    const [x, y] = at(0.3, 0.7)
    ptr(face(), 'pointerup', x, y)
    flush()
    expect(btn('Undo')).toBeDisabled()
    expect(marks()).toHaveLength(0)
    expect(dialog().querySelector('[data-fc-draft]')?.getAttribute('d') ?? '').toBe('')
    flip()
    expect(face().getAttribute('data-side')).toBe('wind')
    expect(marks()).toHaveLength(0)
    expect(btn('Undo')).toBeDisabled()
  })

  it('leaves every disc unturned when the side is flipped mid-grab', () => {
    open()
    const start = allRotations()
    const [x0, y0] = at(0.06, 0.5)
    ptr(face(), 'pointerdown', x0, y0)
    const [x1, y1] = at(0.1, 0.25)
    ptr(face(), 'pointermove', x1, y1)
    const [x2, y2] = at(0.5, 0.06)
    ptr(face(), 'pointermove', x2, y2)
    flush()
    flip()
    ptr(face(), 'pointerup', x2, y2)
    flush()
    expect(allRotations()).toEqual(start)
    flip()
    expect(allRotations()).toEqual(start)
  })
})
