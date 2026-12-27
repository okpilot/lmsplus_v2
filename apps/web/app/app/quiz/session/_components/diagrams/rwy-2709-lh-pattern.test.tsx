import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { RwyPattern2709Lh } from './rwy-2709-lh-pattern'

type Point = { x: number; y: number }

// Centres of the 9 number badges in viewBox units: the middle of each leg and each corner.
const BADGE_CENTRES: Point[] = [
  { x: 40, y: 13.5 }, // upwind leg
  { x: 16, y: 13.5 }, // crosswind turn
  { x: 16, y: 46.35 }, // crosswind leg
  { x: 16, y: 79.2 }, // downwind turn
  { x: 80, y: 79.2 }, // downwind leg
  { x: 144, y: 79.2 }, // base turn
  { x: 144, y: 46.35 }, // base leg
  { x: 144, y: 13.5 }, // final turn
  { x: 120, y: 13.5 }, // final leg
]
// A badge of 14 px radius on the picture of a 320 px window (236 px wide for 160 units).
const BADGE_RADIUS = 9.5

// The legs of the circuit in flight order, from start to end, in viewBox units.
const LEGS = [
  { name: 'upwind', from: { x: 64, y: 13.5 }, to: { x: 16, y: 13.5 } },
  { name: 'crosswind', from: { x: 16, y: 13.5 }, to: { x: 16, y: 79.2 } },
  { name: 'downwind', from: { x: 16, y: 79.2 }, to: { x: 144, y: 79.2 } },
  { name: 'base', from: { x: 144, y: 79.2 }, to: { x: 144, y: 13.5 } },
  { name: 'final', from: { x: 144, y: 13.5 }, to: { x: 96, y: 13.5 } },
]

/** One SVG transform function applied to a point. */
function applyTransform(name: string, args: number[], { x, y }: Point): Point {
  const [a = 0, b = 0, c = 0] = args
  if (name === 'translate') return { x: x + a, y: y + b }
  if (name === 'scale') return { x: x * a, y: y * (args.length > 1 ? b : a) }
  if (name !== 'rotate') throw new Error(`unknown transform: ${name}`)
  const radians = (a * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return {
    x: b + (x - b) * cos - (y - c) * sin,
    y: c + (x - b) * sin + (y - c) * cos,
  }
}

/** The corners of a shape in viewBox units, after its transforms and those of its groups. */
function drawnCorners(polygon: Element): Point[] {
  const numbers = (text: string) =>
    text
      .trim()
      .split(/[\s,]+/)
      .map(Number)
  const values = numbers(polygon.getAttribute('points') ?? '')
  let corners: Point[] = []
  for (let i = 0; i + 1 < values.length; i += 2) {
    corners.push({ x: values[i] as number, y: values[i + 1] as number })
  }
  for (let node: Element | null = polygon; node && node.tagName !== 'svg'; ) {
    const functions = [...(node.getAttribute('transform') ?? '').matchAll(/(\w+)\(([^)]*)\)/g)]
    // A list of transforms is a matrix product: the last one reaches the point first.
    for (const [, name = '', args = ''] of functions.reverse()) {
      corners = corners.map((corner) => applyTransform(name, numbers(args), corner))
    }
    node = node.parentElement
  }
  return corners
}

/** Position of a point against the line from `from` to `to`: along it and beside it. */
function against(point: Point, from: Point, to: Point) {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const ux = (to.x - from.x) / length
  const uy = (to.y - from.y) / length
  return {
    along: (point.x - from.x) * ux + (point.y - from.y) * uy,
    beside: Math.abs((point.y - from.y) * ux - (point.x - from.x) * uy),
    length,
  }
}

/** Distance from a point to a filled triangle; 0 when the point is inside. */
function distanceToTriangle(point: Point, corners: Point[]): number {
  const edges = corners.map((from, i) => ({ from, to: corners[(i + 1) % corners.length] as Point }))
  const sides = edges.map(({ from, to }) =>
    Math.sign((to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x)),
  )
  if (sides.every((side) => side >= 0) || sides.every((side) => side <= 0)) return 0
  return Math.min(
    ...edges.map(({ from, to }) => {
      const { along, length } = against(point, from, to)
      const t = Math.min(1, Math.max(0, along / length))
      return Math.hypot(
        point.x - from.x - t * (to.x - from.x),
        point.y - from.y - t * (to.y - from.y),
      )
    }),
  )
}

function renderArrows(): Point[][] {
  const { container } = render(<RwyPattern2709Lh />)
  return Array.from(container.querySelectorAll('polygon'), drawnCorners)
}

describe('RwyPattern2709Lh', () => {
  it('renders an accessible SVG schematic with a landscape 16:9 viewBox', () => {
    const { container } = render(<RwyPattern2709Lh />)
    expect(
      screen.getByRole('img', { name: /rwy 27\/09 left-hand traffic pattern/i }),
    ).toBeInTheDocument()
    expect(container.querySelector('svg')).toHaveAttribute('viewBox', '0 0 160 90')
  })

  it('draws a turn marker at each of the 4 circuit corners', () => {
    const { container } = render(<RwyPattern2709Lh />)
    expect(container.querySelectorAll('circle')).toHaveLength(4)
  })

  it('draws a direction arrow for each of the 5 legs', () => {
    const { container } = render(<RwyPattern2709Lh />)
    expect(container.querySelectorAll('polygon')).toHaveLength(5)
  })

  it('draws the runway surface with a centerline and threshold markings', () => {
    const { container } = render(<RwyPattern2709Lh />)
    // main runway surface + 2 thresholds x 4 piano-key stripes each
    expect(container.querySelectorAll('rect')).toHaveLength(9)
    expect(container.querySelectorAll('line')).toHaveLength(1)
  })

  it('keeps each direction arrow clear of the number badges on the smallest phone', () => {
    const arrows = renderArrows()
    expect(arrows.map((corners) => corners.length)).toEqual([3, 3, 3, 3, 3])

    const covered = BADGE_CENTRES.flatMap((centre, i) =>
      arrows
        .filter((corners) => distanceToTriangle(centre, corners) < BADGE_RADIUS)
        .map(() => `badge ${i + 1} covers an arrow`),
    )

    expect(covered).toEqual([])
  })

  it('shows one arrow on each leg pointing in the direction of flight', () => {
    const arrows = renderArrows()
    expect(arrows).toHaveLength(5)

    const found = LEGS.map(({ name, from, to }) => {
      const onLeg = arrows.filter((corners) => {
        const centre = {
          x: corners.reduce((sum, p) => sum + p.x, 0) / corners.length,
          y: corners.reduce((sum, p) => sum + p.y, 0) / corners.length,
        }
        const { along, beside, length } = against(centre, from, to)
        return beside < 0.01 && along > 0 && along < length
      })
      const [tip, left, right] = (onLeg[0] ?? [])
        .map((corner) => against(corner, from, to))
        .sort((a, b) => b.along - a.along)
      const pointsForward =
        tip !== undefined &&
        left !== undefined &&
        right !== undefined &&
        tip.beside < 0.01 &&
        Math.abs(left.along - right.along) < 0.01 &&
        tip.along - left.along > 1
      return { name, arrows: onLeg.length, pointsForward }
    })

    expect(found).toEqual(LEGS.map(({ name }) => ({ name, arrows: 1, pointsForward: true })))
  })
})
