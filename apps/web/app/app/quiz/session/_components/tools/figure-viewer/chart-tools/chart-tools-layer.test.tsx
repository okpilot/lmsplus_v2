import { act, cleanup, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dividersGeometry, PROTRACTOR_UNITS } from '@/lib/quiz-tools/chart-tools'
import { ChartToolsLayer } from './chart-tools-layer'

type Props = ComponentProps<typeof ChartToolsLayer>
const BASE = { w: 800, h: 400 }
const PLOTTER = { x: 0.4, y: 0.25, rotation: 0 }
const DIVIDERS = { x: 0.5, y: 0.25, rotation: 0, spread: 0.2 }

let frames: Map<number, FrameRequestCallback>
let nextFrame: number
const cancel = vi.fn()
const flush = () =>
  act(() => {
    const run = [...frames.values()]
    frames.clear()
    for (const cb of run) cb(0)
  })

beforeEach(() => {
  frames = new Map()
  nextFrame = 1
  cancel.mockReset()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(nextFrame, cb)
    return nextFrame++
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    cancel(id)
    frames.delete(id)
  })
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => true)
  Element.prototype.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 800, height: 400, right: 800, bottom: 400, x: 0, y: 0 }) as DOMRect
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function setup(over: Partial<Props> = {}) {
  const onPlotter = vi.fn()
  const onDividers = vi.fn()
  const props: Props = {
    base: BASE,
    z: 1,
    plotter: PLOTTER,
    dividers: DIVIDERS,
    plotterOpen: true,
    dividersOpen: true,
    onPlotter,
    onDividers,
    ...over,
  }
  const view = render(<ChartToolsLayer {...props} />)
  return { onPlotter, onDividers, props, ...view }
}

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
  return e
}

const part = (name: string) => {
  const el = document.querySelector(`[data-part="${name}"]`)
  if (!el) throw new Error(`no part ${name}`)
  return el
}
const protractor = () => screen.getByTestId('chart-protractor')
const translate = (el: Element) => {
  const m = /translate\(\s*(-?[\d.e+-]+)[ ,]+(-?[\d.e+-]+)\s*\)\s*rotate\(\s*(-?[\d.e+-]+)/.exec(
    el.getAttribute('transform') ?? '',
  )
  if (!m) throw new Error(`bad transform ${el.getAttribute('transform')}`)
  return { x: Number(m[1]), y: Number(m[2]), r: Number(m[3]) }
}
const num = (el: Element, a: string) => Number(el.getAttribute(a))
const pt = (name: string) => ({ x: num(part(name), 'cx'), y: num(part(name), 'cy') })

describe('chart tools layer', () => {
  it('draws only the tools that are open, inside an aria-hidden svg that never takes pointers itself', () => {
    const { rerender, props } = setup({ dividersOpen: false })
    const svg = screen.getByTestId('chart-tools')
    expect(svg.tagName.toLowerCase()).toBe('svg')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg.getAttribute('class')).toContain('pointer-events-none')
    expect(screen.queryByTestId('chart-protractor')).not.toBeNull()
    expect(screen.queryByTestId('chart-dividers')).toBeNull()
    rerender(<ChartToolsLayer {...props} plotterOpen={false} dividersOpen />)
    expect(screen.queryByTestId('chart-protractor')).toBeNull()
    expect(screen.queryByTestId('chart-dividers')).not.toBeNull()
  })

  it('sizes the svg by the zoomed image', () => {
    setup({ z: 2 })
    const svg = screen.getByTestId('chart-tools')
    expect(num(svg, 'width')).toBe(1600)
    expect(num(svg, 'height')).toBe(800)
  })

  it.each([1, 2])('puts the protractor centre and edge at the chart fraction at zoom %s', (z) => {
    setup({ z })
    const w = BASE.w * z
    expect(translate(protractor())).toEqual({ x: PLOTTER.x * w, y: PLOTTER.y * w, r: 0 })
    expect(num(protractor(), 'data-size')).toBeCloseTo(PROTRACTOR_UNITS * w, 6)
  })

  it('places the default protractor when no pose is stored', () => {
    setup({ plotter: undefined })
    expect(translate(protractor())).toEqual({ x: 0.4 * 800, y: 0.5 * 0.5 * 800, r: 0 })
  })

  it.each([1, 8])(
    'keeps the head 60 px above the tip midpoint and the handle sizes at zoom %s',
    (z) => {
      setup({ z })
      const a = pt('tip-a')
      const b = pt('tip-b')
      const h = pt('hinge')
      expect(h.x).toBeCloseTo((a.x + b.x) / 2, 6)
      expect(h.y).toBeCloseTo((a.y + b.y) / 2 - 60, 6)
      expect(num(part('hinge'), 'r')).toBe(13)
      expect(num(part('knob'), 'r')).toBe(num(part('hinge'), 'r'))
      expect(num(part('tip-a'), 'r')).toBe(20)
    },
  )

  it('puts the dividers tips where the geometry puts them', () => {
    setup({ z: 2 })
    const g = dividersGeometry(DIVIDERS, 1600)
    expect(pt('tip-a')).toEqual({ x: g.a.x, y: g.a.y })
    expect(pt('tip-b')).toEqual({ x: g.b.x, y: g.b.y })
    expect(pt('knob')).toEqual({ x: g.knob.x, y: g.knob.y })
  })

  it('fills the handles from the tool-handle token', () => {
    setup()
    expect((part('turn') as SVGElement).style.fill).toBe('var(--tool-handle)')
    expect((part('knob') as SVGElement).style.fill).toBe('var(--tool-handle)')
  })

  it('marks no part as a quiz tool window', () => {
    setup()
    expect(document.querySelector('[data-quiz-tool]')).toBeNull()
  })

  it.each(['band', 'centre', 'turn', 'tip-a', 'tip-b', 'hinge', 'knob'])(
    'takes pointers on the %s',
    (name) => {
      setup()
      expect(part(name).getAttribute('pointer-events')).toBe('all')
    },
  )

  it('lets pointers through the protractor art and tint', () => {
    setup()
    const image = protractor().querySelector('image')
    expect(image?.getAttribute('href')).toBe('/quiz-tools/protractor.svg')
    expect(image?.getAttribute('pointer-events')).toBe('none')
    expect(protractor().querySelector('[data-part="band"]')?.getAttribute('pointer-events')).toBe(
      'all',
    )
  })

  it.each([1, 2])('puts a 20 px move circle at the protractor centre at zoom %s', (z) => {
    setup({ z })
    const centre = part('centre')
    expect(protractor()).toContainElement(centre as HTMLElement)
    expect(num(centre, 'r')).toBe(20)
    expect(Number(centre.getAttribute('cx') ?? 0)).toBe(0)
    expect(Number(centre.getAttribute('cy') ?? 0)).toBe(0)
    expect(centre.getAttribute('pointer-events')).toBe('all')
    expect((centre as SVGElement).style.fill).toBe('transparent')
  })
})

describe('protractor gestures', () => {
  it('moves by the pointer delta and commits once when a drag starts on the centre', () => {
    const { onPlotter } = setup()
    const centre = part('centre')
    ptr(centre, 'pointerdown', 320, 200)
    ptr(centre, 'pointermove', 340, 210)
    ptr(centre, 'pointermove', 370, 220)
    flush()
    expect(translate(protractor())).toEqual({ x: 370, y: 220, r: 0 })
    expect(onPlotter).not.toHaveBeenCalled()
    ptr(centre, 'pointerup', 370, 220)
    expect(onPlotter).toHaveBeenCalledTimes(1)
    const pose = onPlotter.mock.calls[0]?.[0]
    expect(pose.x).toBeCloseTo(370 / 800, 6)
    expect(pose.y).toBeCloseTo(220 / 800, 6)
    expect(pose.rotation).toBeCloseTo(0, 6)
  })

  it('moves while dragging without any dispatch, then commits the new pose once on release', () => {
    const { onPlotter } = setup()
    const band = part('band')
    ptr(band, 'pointerdown', 100, 100)
    ptr(band, 'pointermove', 110, 105)
    ptr(band, 'pointermove', 130, 110)
    ptr(band, 'pointermove', 150, 120)
    flush()
    expect(translate(protractor())).toEqual({ x: 370, y: 220, r: 0 })
    expect(onPlotter).not.toHaveBeenCalled()
    ptr(band, 'pointerup', 150, 120)
    expect(onPlotter).toHaveBeenCalledTimes(1)
    const pose = onPlotter.mock.calls[0]?.[0]
    expect(pose.x).toBeCloseTo(370 / 800, 6)
    expect(pose.y).toBeCloseTo(220 / 800, 6)
    expect(pose.rotation).toBeCloseTo(0, 6)
  })

  it('paints at most one frame for many moves', () => {
    setup()
    const band = part('band')
    ptr(band, 'pointerdown', 100, 100)
    for (let i = 1; i <= 6; i++) ptr(band, 'pointermove', 100 + i, 100)
    expect(frames.size).toBe(1)
  })

  it('stops pointerdown from reaching the stage', () => {
    const outer = vi.fn()
    const { container } = render(
      <div onPointerDown={outer}>
        <ChartToolsLayer
          base={BASE}
          z={1}
          plotter={PLOTTER}
          dividers={DIVIDERS}
          plotterOpen
          dividersOpen
          onPlotter={vi.fn()}
          onDividers={vi.fn()}
        />
      </div>,
    )
    expect(container.querySelector('[data-part="band"]')).not.toBeNull()
    for (const name of ['band', 'centre', 'turn', 'tip-a', 'hinge', 'knob']) {
      ptr(container.querySelector(`[data-part="${name}"]`) as Element, 'pointerdown', 50, 50)
    }
    expect(outer).not.toHaveBeenCalled()
  })

  it('turns by the angle the pointer sweeps about the centre and keeps an off-centre grab', () => {
    const { onPlotter } = setup()
    const turn = part('turn')
    ptr(turn, 'pointerdown', 330, 100)
    ptr(turn, 'pointermove', 360, 120)
    ptr(turn, 'pointermove', 400, 160)
    ptr(turn, 'pointermove', 420, 200)
    flush()
    const start = (Math.atan2(100 - 200, 330 - 320) * 180) / Math.PI
    expect(translate(protractor()).r).toBeCloseTo(0 - start, 0)
    ptr(turn, 'pointerup', 420, 200)
    expect(onPlotter).toHaveBeenCalledTimes(1)
    expect(onPlotter.mock.calls[0]?.[0].rotation).toBeCloseTo(0 - start, 0)
    expect(onPlotter.mock.calls[0]?.[0].x).toBe(PLOTTER.x)
  })

  it('does not jump on grab: a turn with no pointer movement keeps the rotation', () => {
    const { onPlotter } = setup({ plotter: { ...PLOTTER, rotation: 40 } })
    const turn = part('turn')
    ptr(turn, 'pointerdown', 330, 100)
    ptr(turn, 'pointerup', 330, 100)
    const r = onPlotter.mock.calls[0]?.[0]?.rotation ?? translate(protractor()).r
    expect(r).toBeCloseTo(40, 0)
  })

  it('restores the committed transform and dispatches nothing on pointercancel', () => {
    const { onPlotter } = setup()
    const band = part('band')
    const before = protractor().getAttribute('transform')
    ptr(band, 'pointerdown', 100, 100)
    ptr(band, 'pointermove', 140, 140)
    flush()
    expect(protractor().getAttribute('transform')).not.toBe(before)
    ptr(band, 'pointercancel', 140, 140)
    expect(protractor().getAttribute('transform')).toBe(before)
    ptr(band, 'pointerup', 140, 140)
    expect(onPlotter).not.toHaveBeenCalled()
  })

  it('ignores a second pointer during a drag', () => {
    const { onPlotter } = setup()
    const band = part('band')
    ptr(band, 'pointerdown', 100, 100, 1)
    ptr(band, 'pointerdown', 300, 300, 2)
    ptr(band, 'pointermove', 400, 400, 2)
    ptr(band, 'pointerup', 400, 400, 2)
    flush()
    expect(translate(protractor())).toEqual({ x: 320, y: 200, r: 0 })
    expect(onPlotter).not.toHaveBeenCalled()
  })

  it('cancels the pending frame when unmounted mid-drag', () => {
    const { unmount, onPlotter } = setup()
    const band = part('band')
    ptr(band, 'pointerdown', 100, 100)
    ptr(band, 'pointermove', 140, 140)
    expect(frames.size).toBe(1)
    unmount()
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(frames.size).toBe(0)
    expect(onPlotter).not.toHaveBeenCalled()
  })

  it('keeps the live pose through a zoom in the middle of a drag', () => {
    const { rerender, props } = setup()
    const band = part('band')
    ptr(band, 'pointerdown', 100, 100)
    ptr(band, 'pointermove', 180, 100)
    flush()
    expect(translate(protractor()).x).toBe(400)
    rerender(<ChartToolsLayer {...props} z={2} />)
    expect(translate(protractor())).toEqual({ x: (400 / 800) * 1600, y: (200 / 800) * 1600, r: 0 })
  })
})

describe('dividers gestures', () => {
  const start = () => dividersGeometry(DIVIDERS, 800)

  it('moves one tip and keeps the other fixed', () => {
    const { onDividers } = setup()
    const tip = part('tip-a')
    const g = start()
    ptr(tip, 'pointerdown', g.a.x, g.a.y)
    ptr(tip, 'pointermove', g.a.x - 5, g.a.y + 20)
    ptr(tip, 'pointermove', g.a.x - 10, g.a.y + 40)
    ptr(tip, 'pointermove', g.a.x - 20, g.a.y + 60)
    flush()
    expect(onDividers).not.toHaveBeenCalled()
    expect(pt('tip-a').x).toBeCloseTo(g.a.x - 20, 6)
    expect(pt('tip-a').y).toBeCloseTo(g.a.y + 60, 6)
    expect(pt('tip-b')).toEqual({ x: g.b.x, y: g.b.y })
    ptr(tip, 'pointerup', g.a.x - 20, g.a.y + 60)
    expect(onDividers).toHaveBeenCalledTimes(1)
    const after = dividersGeometry(onDividers.mock.calls[0]?.[0], 800)
    expect(after.b.x).toBeCloseTo(g.b.x, 6)
    expect(after.b.y).toBeCloseTo(g.b.y, 6)
    expect(after.a.x).toBeCloseTo(g.a.x - 20, 6)
  })

  it('carries both tips when the hinge moves', () => {
    const { onDividers } = setup()
    const hinge = part('hinge')
    const g = start()
    ptr(hinge, 'pointerdown', g.hinge.x, g.hinge.y)
    ptr(hinge, 'pointermove', g.hinge.x + 10, g.hinge.y + 10)
    ptr(hinge, 'pointermove', g.hinge.x + 20, g.hinge.y + 20)
    ptr(hinge, 'pointermove', g.hinge.x + 40, g.hinge.y + 30)
    flush()
    expect(pt('tip-a').x).toBeCloseTo(g.a.x + 40, 6)
    expect(pt('tip-b').x).toBeCloseTo(g.b.x + 40, 6)
    expect(pt('tip-b').y).toBeCloseTo(g.b.y + 30, 6)
    ptr(hinge, 'pointerup', g.hinge.x + 40, g.hinge.y + 30)
    expect(onDividers).toHaveBeenCalledTimes(1)
    expect(onDividers.mock.calls[0]?.[0].spread).toBeCloseTo(DIVIDERS.spread, 6)
  })

  it('turns both tips about the midpoint with the knob and keeps the spread', () => {
    const { onDividers } = setup()
    const knob = part('knob')
    const g = start()
    ptr(knob, 'pointerdown', g.knob.x, g.knob.y)
    ptr(knob, 'pointermove', g.knob.x + 20, g.knob.y + 20)
    ptr(knob, 'pointermove', g.knob.x + 60, g.knob.y + 60)
    ptr(knob, 'pointermove', 490, 200)
    flush()
    ptr(knob, 'pointerup', 490, 200)
    expect(onDividers).toHaveBeenCalledTimes(1)
    const pose = onDividers.mock.calls[0]?.[0]
    expect(pose.rotation).toBeCloseTo(90, 0)
    expect(pose.spread).toBeCloseTo(DIVIDERS.spread, 6)
    expect(pose.x).toBeCloseTo(DIVIDERS.x, 6)
    expect(pose.y).toBeCloseTo(DIVIDERS.y, 6)
  })

  it('restores the committed tips and dispatches nothing on pointercancel', () => {
    const { onDividers } = setup()
    const tip = part('tip-b')
    const g = start()
    ptr(tip, 'pointerdown', g.b.x, g.b.y)
    ptr(tip, 'pointermove', g.b.x + 50, g.b.y)
    flush()
    expect(pt('tip-b').x).toBeCloseTo(g.b.x + 50, 6)
    ptr(tip, 'pointercancel', g.b.x + 50, g.b.y)
    expect(pt('tip-b')).toEqual({ x: g.b.x, y: g.b.y })
    expect(onDividers).not.toHaveBeenCalled()
  })

  it('lets a tip go anywhere on the chart without a spread cap', () => {
    const { onDividers } = setup()
    const tip = part('tip-b')
    const g = start()
    ptr(tip, 'pointerdown', g.b.x, g.b.y)
    ptr(tip, 'pointermove', 790, 10)
    ptr(tip, 'pointerup', 790, 10)
    const after = dividersGeometry(onDividers.mock.calls[0]?.[0], 800)
    expect(after.b.x).toBeCloseTo(790, 6)
    expect(after.b.y).toBeCloseTo(10, 6)
  })
})

describe('hinge drag through a zoom', () => {
  const fitRectToSvg = () => {
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const width = Number(this.getAttribute('width') ?? 800)
      const height = Number(this.getAttribute('height') ?? 400)
      return { left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0 } as DOMRect
    }
  }

  it('keeps the hinge under the pointer when the chart is zoomed mid-drag', () => {
    fitRectToSvg()
    const { onDividers, rerender, props } = setup()
    const hinge = part('hinge')
    const g = dividersGeometry(DIVIDERS, 800)
    ptr(hinge, 'pointerdown', g.hinge.x + 3, g.hinge.y - 2)
    rerender(<ChartToolsLayer {...props} z={2} />)
    const P = { x: 900, y: 300 }
    ptr(hinge, 'pointermove', P.x - 20, P.y - 20)
    ptr(hinge, 'pointermove', P.x - 10, P.y - 10)
    ptr(hinge, 'pointermove', P.x, P.y)
    flush()
    expect(pt('hinge').x).toBeCloseTo(P.x - 3, 0)
    expect(pt('hinge').y).toBeCloseTo(P.y + 2, 0)
    ptr(hinge, 'pointerup', P.x, P.y)
    expect(onDividers).toHaveBeenCalledTimes(1)
    const pose = onDividers.mock.calls[0]?.[0]
    expect(pose.x).toBeCloseTo((P.x - 3) / 1600, 3)
    expect(pose.y).toBeCloseTo((P.y + 2 + 60) / 1600, 3)
  })

  it('moves the midpoint by the pointer delta over the width when not zoomed', () => {
    fitRectToSvg()
    const { onDividers } = setup()
    const hinge = part('hinge')
    const g = dividersGeometry(DIVIDERS, 800)
    ptr(hinge, 'pointerdown', g.hinge.x, g.hinge.y)
    ptr(hinge, 'pointermove', g.hinge.x + 10, g.hinge.y + 5)
    ptr(hinge, 'pointermove', g.hinge.x + 30, g.hinge.y + 15)
    ptr(hinge, 'pointerup', g.hinge.x + 40, g.hinge.y + 20)
    const pose = onDividers.mock.calls[0]?.[0]
    expect(pose.x).toBeCloseTo(DIVIDERS.x + 40 / 800, 6)
    expect(pose.y).toBeCloseTo(DIVIDERS.y + 20 / 800, 6)
  })
})

describe('stored poses outside the figure', () => {
  it('draws a stored protractor below the figure at the bottom edge', () => {
    setup({ plotter: { x: 0.5, y: 1.4, rotation: 0 } })
    expect(translate(protractor())).toEqual({ x: 400, y: 0.5 * 800, r: 0 })
  })

  it('draws both tips of stored dividers inside the figure', () => {
    setup({ dividers: { x: 0.5, y: 1.4, rotation: 0, spread: 0.2 } })
    for (const name of ['tip-a', 'tip-b']) {
      const p = pt(name)
      expect(p.x).toBeGreaterThanOrEqual(0)
      expect(p.x).toBeLessThanOrEqual(800)
      expect(p.y).toBeGreaterThanOrEqual(0)
      expect(p.y).toBeLessThanOrEqual(400)
    }
    expect(pt('tip-a')).not.toEqual(pt('tip-b'))
  })

  it('starts a drag on a clamped protractor from the drawn position', () => {
    setup({ plotter: { x: 0.5, y: 1.4, rotation: 0 } })
    const band = part('band')
    ptr(band, 'pointerdown', 100, 100)
    ptr(band, 'pointermove', 105, 95)
    ptr(band, 'pointermove', 108, 92)
    ptr(band, 'pointermove', 110, 90)
    flush()
    expect(translate(protractor())).toEqual({ x: 410, y: 390, r: 0 })
  })
})

describe('hiding a tool mid-drag', () => {
  it('drops the stale drag so the next press on another tool works', () => {
    const { onPlotter, onDividers, rerender, props } = setup()
    const g = dividersGeometry(DIVIDERS, 800)
    const knob = part('knob')
    ptr(knob, 'pointerdown', g.knob.x, g.knob.y, 7)
    ptr(knob, 'pointermove', g.knob.x + 20, g.knob.y + 20, 7)
    expect(frames.size).toBe(1)
    rerender(<ChartToolsLayer {...props} dividersOpen={false} />)
    const band = part('band')
    ptr(band, 'pointerdown', 100, 100, 8)
    expect(frames.size).toBe(0)
    ptr(band, 'pointermove', 110, 105, 8)
    ptr(band, 'pointermove', 130, 110, 8)
    ptr(band, 'pointermove', 150, 120, 8)
    flush()
    expect(translate(protractor())).toEqual({ x: 370, y: 220, r: 0 })
    ptr(band, 'pointerup', 150, 120, 8)
    expect(onPlotter).toHaveBeenCalledTimes(1)
    expect(onDividers).not.toHaveBeenCalled()
  })

  it('still ignores a second pointer while the first drag element is shown', () => {
    const { onPlotter, onDividers } = setup()
    const g = dividersGeometry(DIVIDERS, 800)
    const knob = part('knob')
    ptr(knob, 'pointerdown', g.knob.x, g.knob.y, 1)
    const band = part('band')
    ptr(band, 'pointerdown', 100, 100, 2)
    ptr(band, 'pointermove', 200, 200, 2)
    ptr(band, 'pointerup', 200, 200, 2)
    flush()
    expect(translate(protractor())).toEqual({ x: 320, y: 200, r: 0 })
    expect(onPlotter).not.toHaveBeenCalled()
    ptr(knob, 'pointermove', g.knob.x + 20, g.knob.y + 20, 1)
    ptr(knob, 'pointermove', g.knob.x + 60, g.knob.y + 60, 1)
    ptr(knob, 'pointerup', g.knob.x + 60, g.knob.y + 60, 1)
    expect(onDividers).toHaveBeenCalledTimes(1)
  })
})

describe('dividers keep their spread at the figure edge', () => {
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y)
  const expectInside = (pose: Parameters<typeof dividersGeometry>[0]) => {
    const g = dividersGeometry(pose, 800)
    for (const t of [g.a, g.b]) {
      expect(t.x).toBeGreaterThanOrEqual(-1e-9)
      expect(t.x).toBeLessThanOrEqual(800 + 1e-9)
      expect(t.y).toBeGreaterThanOrEqual(-1e-9)
      expect(t.y).toBeLessThanOrEqual(400 + 1e-9)
    }
  }

  it('keeps the spread when a hinge drag pushes a tip past the right edge', () => {
    const { onDividers } = setup()
    const hinge = part('hinge')
    const g = dividersGeometry(DIVIDERS, 800)
    ptr(hinge, 'pointerdown', g.hinge.x, g.hinge.y)
    ptr(hinge, 'pointermove', g.hinge.x + 100, g.hinge.y)
    ptr(hinge, 'pointermove', g.hinge.x + 300, g.hinge.y)
    ptr(hinge, 'pointermove', g.hinge.x + 380, g.hinge.y)
    flush()
    expect(dist(pt('tip-a'), pt('tip-b'))).toBeCloseTo(DIVIDERS.spread * 800, 4)
    ptr(hinge, 'pointerup', g.hinge.x + 380, g.hinge.y)
    expect(onDividers).toHaveBeenCalledTimes(1)
    const pose = onDividers.mock.calls[0]?.[0]
    expect(pose.spread).toBeCloseTo(DIVIDERS.spread, 6)
    expectInside(pose)
  })

  it('keeps the spread when a knob turn would swing a tip outside', () => {
    const near = { x: 0.5, y: 0.05, rotation: 0, spread: 0.2 }
    const { onDividers } = setup({ dividers: near })
    const knob = part('knob')
    const g = dividersGeometry(near, 800)
    ptr(knob, 'pointerdown', g.knob.x, g.knob.y)
    ptr(knob, 'pointermove', 420, 60)
    ptr(knob, 'pointermove', 460, 45)
    ptr(knob, 'pointermove', 490, 40)
    flush()
    ptr(knob, 'pointerup', 490, 40)
    expect(onDividers).toHaveBeenCalledTimes(1)
    const pose = onDividers.mock.calls[0]?.[0]
    expect(pose.rotation).toBeCloseTo(90, 0)
    expect(pose.spread).toBeCloseTo(near.spread, 6)
    expectInside(pose)
  })
})

describe('tip drag through a zoom', () => {
  it('keeps the tip the same pixels from the pointer when the chart is zoomed mid-drag', () => {
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const width = Number(this.getAttribute('width') ?? 800)
      const height = Number(this.getAttribute('height') ?? 400)
      return { left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0 } as DOMRect
    }
    const { rerender, props } = setup()
    const tip = part('tip-a')
    const g = dividersGeometry(DIVIDERS, 800)
    ptr(tip, 'pointerdown', g.a.x + 15, g.a.y)
    rerender(<ChartToolsLayer {...props} z={2} />)
    const P = { x: 900, y: 300 }
    ptr(tip, 'pointermove', P.x - 20, P.y - 20)
    ptr(tip, 'pointermove', P.x - 10, P.y - 10)
    ptr(tip, 'pointermove', P.x, P.y)
    flush()
    expect(pt('tip-a').x).toBeCloseTo(P.x - 15, 0)
    expect(pt('tip-a').y).toBeCloseTo(P.y, 0)
    expect(pt('tip-b').x).toBeCloseTo(g.b.x * 2, 0)
    expect(pt('tip-b').y).toBeCloseTo(g.b.y * 2, 0)
  })
})

describe('a drag whose element is gone', () => {
  it('is dropped on the next frame, leaving the dividers at the committed pose', () => {
    const { onDividers, rerender, props } = setup()
    const g = dividersGeometry(DIVIDERS, 800)
    const hinge = part('hinge')
    ptr(hinge, 'pointerdown', g.hinge.x, g.hinge.y, 7)
    ptr(hinge, 'pointermove', g.hinge.x + 10, g.hinge.y + 10, 7)
    ptr(hinge, 'pointermove', g.hinge.x + 40, g.hinge.y + 30, 7)
    flush()
    expect(pt('hinge').x).toBeCloseTo(g.hinge.x + 40, 6)
    rerender(<ChartToolsLayer {...props} dividersOpen={false} />)
    rerender(<ChartToolsLayer {...props} dividersOpen />)
    expect(pt('hinge').x).toBeCloseTo(g.hinge.x, 6)
    expect(pt('hinge').y).toBeCloseTo(g.hinge.y, 6)
    rerender(<ChartToolsLayer {...props} dividersOpen />)
    expect(pt('hinge').x).toBeCloseTo(g.hinge.x, 6)
    expect(pt('hinge').y).toBeCloseTo(g.hinge.y, 6)
    expect(onDividers).not.toHaveBeenCalled()
  })

  it('still repaints the live pose of a connected drag after a rerender', () => {
    const { rerender, props } = setup()
    const g = dividersGeometry(DIVIDERS, 800)
    const hinge = part('hinge')
    ptr(hinge, 'pointerdown', g.hinge.x, g.hinge.y, 7)
    ptr(hinge, 'pointermove', g.hinge.x + 10, g.hinge.y + 10, 7)
    ptr(hinge, 'pointermove', g.hinge.x + 40, g.hinge.y + 30, 7)
    flush()
    rerender(<ChartToolsLayer {...props} />)
    expect(pt('hinge').x).toBeCloseTo(g.hinge.x + 40, 6)
    expect(pt('hinge').y).toBeCloseTo(g.hinge.y + 30, 6)
  })
})

describe('cursors on the tool parts', () => {
  const cursor = (name: string) => (part(name) as SVGElement).style.cursor

  it('shows the rotate cursor on the protractor turn handle and move on band and centre', () => {
    setup({ dividersOpen: false })
    expect(cursor('turn')).toContain('rotate-cursor.svg')
    expect(cursor('turn')).toMatch(/, grab$/)
    expect(cursor('band')).toBe('move')
    expect(cursor('centre')).toBe('move')
  })

  it('shows the rotate cursor on the dividers knob and crosshair on the tips', () => {
    setup({ plotterOpen: false })
    expect(cursor('knob')).toContain('rotate-cursor.svg')
    expect(cursor('knob')).toMatch(/, grab$/)
    expect(cursor('tip-a')).toBe('crosshair')
    expect(cursor('tip-b')).toBe('crosshair')
  })
})

describe('dividers tip pulled across the other tip', () => {
  const head = () => {
    const a = pt('tip-a')
    const b = pt('tip-b')
    const h = pt('hinge')
    return (Math.atan2(h.y - (a.y + b.y) / 2, h.x - (a.x + b.x) / 2) * 180) / Math.PI
  }
  const turn = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180

  it('keeps the head above both tips through every move and after the commit', () => {
    const { onDividers } = setup({ plotterOpen: false })
    const g = dividersGeometry(DIVIDERS, 800)
    const tip = part('tip-b')
    const dir = Math.sign(g.b.x - g.a.x) || 1
    ptr(tip, 'pointerdown', g.b.x, g.b.y)
    let x = g.b.x
    for (let i = 0; i < 14; i++) {
      x -= dir * 25
      ptr(tip, 'pointermove', x, g.b.y)
      flush()
      expect(pt('tip-b').x).toBeCloseTo(x, 6)
      expect(pt('hinge').y).toBeLessThan(Math.min(pt('tip-a').y, pt('tip-b').y))
    }
    expect(Math.sign(pt('tip-b').x - pt('tip-a').x)).toBe(-dir)
    ptr(tip, 'pointerup', x, g.b.y)
    expect(onDividers).toHaveBeenCalledTimes(1)
    const after = dividersGeometry(onDividers.mock.calls[0]?.[0], 800)
    expect(after.hinge.y).toBeLessThan(Math.min(after.a.y, after.b.y))
  })

  it('turns the head continuously when a tip swings half a circle around the other', () => {
    setup({ plotterOpen: false })
    const g = dividersGeometry(DIVIDERS, 800)
    const tip = part('tip-b')
    const r = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y)
    const phi0 = Math.atan2(g.b.y - g.a.y, g.b.x - g.a.x)
    const start = head()
    ptr(tip, 'pointerdown', g.b.x, g.b.y)
    let prev = start
    let total = 0
    for (let i = 1; i <= 12; i++) {
      const phi = phi0 + (i * Math.PI) / 12
      ptr(tip, 'pointermove', g.a.x + r * Math.cos(phi), g.a.y + r * Math.sin(phi))
      flush()
      const now = head()
      expect(Math.abs(turn(prev, now))).toBeLessThan(30)
      total += turn(prev, now)
      prev = now
    }
    expect(Math.abs(total)).toBeGreaterThan(170)
    expect(Math.abs(total)).toBeLessThan(190)
  })
})
