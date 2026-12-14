import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Mark } from '@/lib/quiz-tools/figure-marks'
import { FigureMarksLayer } from './figure-marks-layer'

afterEach(cleanup)

const base = { w: 800, h: 400 }
const marks: Mark[] = [
  { id: 1, colour: 'red', kind: 'line', a: { x: 0.1, y: 0.1 }, b: { x: 0.9, y: 0.9 } },
  { id: 2, colour: 'blue', kind: 'rect', a: { x: 0.2, y: 0.2 }, b: { x: 0.4, y: 0.5 } },
]

describe('FigureMarksLayer', () => {
  it('hides itself from assistive technology and ignores the pointer', () => {
    render(<FigureMarksLayer marks={marks} base={base} />)
    const svg = screen.getByTestId('figure-marks')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).toHaveClass('pointer-events-none')
  })

  it('lays its coordinate system out in base pixels so strokes scale with zoom', () => {
    render(<FigureMarksLayer marks={marks} base={base} />)
    expect(screen.getByTestId('figure-marks')).toHaveAttribute('viewBox', '0 0 800 400')
  })

  it('writes each path in base pixels with a 3 unit stroke that does not ignore zoom', () => {
    render(<FigureMarksLayer marks={marks} base={base} />)
    const path = screen.getAllByTestId('figure-mark')[0]?.querySelector('path') as SVGPathElement
    expect((path.getAttribute('d')?.match(/-?\d*\.?\d+/g) ?? []).map(Number)).toEqual([
      80, 40, 720, 360,
    ])
    expect(
      Number.parseFloat(path.style.strokeWidth || path.getAttribute('stroke-width') || ''),
    ).toBe(3)
    expect(path.style.vectorEffect ?? '').toBe('')
    expect(path.getAttribute('vector-effect')).toBeNull()
  })

  it('renders nothing when the base size is not positive', () => {
    render(<FigureMarksLayer marks={marks} base={{ w: 0, h: 0 }} />)
    expect(screen.queryAllByTestId('figure-mark')).toHaveLength(0)
  })

  it('draws each mark as one ink path in its colour and no halo', () => {
    render(<FigureMarksLayer marks={marks} base={base} />)
    const groups = screen.getAllByTestId('figure-mark')
    expect(groups).toHaveLength(2)
    const paths = groups[0]?.querySelectorAll('path') ?? []
    expect(paths).toHaveLength(1)
    expect((paths[0] as SVGPathElement).style.stroke).toBe('var(--ink-red)')
  })

  it('exposes the stored coordinates of a mark as data attributes', () => {
    render(<FigureMarksLayer marks={marks} base={base} />)
    const g = screen.getAllByTestId('figure-mark')[0]
    expect(JSON.parse(g?.getAttribute('data-mark-a') ?? 'null')).toEqual({ x: 0.1, y: 0.1 })
    expect(JSON.parse(g?.getAttribute('data-mark-b') ?? 'null')).toEqual({ x: 0.9, y: 0.9 })
  })

  it('keeps the draft group empty when no stroke is in progress', () => {
    const { container } = render(<FigureMarksLayer marks={[]} base={base} />)
    const paths = container.querySelectorAll('[data-draft] path')
    expect(paths).toHaveLength(1)
    expect([...paths].map((p) => p.getAttribute('d') ?? '')).toEqual([''])
  })
})
