import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Mark } from '@/lib/quiz-tools/figure-marks'
import { FigureMarksLayer } from './figure-marks-layer'

afterEach(cleanup)

const marks: Mark[] = [
  { id: 1, colour: 'red', kind: 'line', a: { x: 0.1, y: 0.1 }, b: { x: 0.9, y: 0.9 } },
  { id: 2, colour: 'blue', kind: 'rect', a: { x: 0.2, y: 0.2 }, b: { x: 0.4, y: 0.5 } },
]

describe('FigureMarksLayer', () => {
  it('hides itself from assistive technology and ignores the pointer', () => {
    render(<FigureMarksLayer marks={marks} />)
    const svg = screen.getByTestId('figure-marks')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).toHaveAttribute('viewBox', '0 0 1 1')
    expect(svg).toHaveClass('pointer-events-none')
  })

  it('draws each mark as a halo path under an ink path in its colour', () => {
    render(<FigureMarksLayer marks={marks} />)
    const groups = screen.getAllByTestId('figure-mark')
    expect(groups).toHaveLength(2)
    const paths = groups[0]?.querySelectorAll('path') ?? []
    expect(paths).toHaveLength(2)
    expect((paths[0] as SVGPathElement).style.stroke).toBe('var(--ink-halo)')
    expect((paths[1] as SVGPathElement).style.stroke).toBe('var(--ink-red)')
  })

  it('exposes the stored coordinates of a mark as data attributes', () => {
    render(<FigureMarksLayer marks={marks} />)
    const g = screen.getAllByTestId('figure-mark')[0]
    expect(JSON.parse(g?.getAttribute('data-mark-a') ?? 'null')).toEqual({ x: 0.1, y: 0.1 })
    expect(JSON.parse(g?.getAttribute('data-mark-b') ?? 'null')).toEqual({ x: 0.9, y: 0.9 })
  })

  it('keeps the draft group empty when no stroke is in progress', () => {
    const { container } = render(<FigureMarksLayer marks={[]} />)
    const paths = container.querySelectorAll('[data-draft] path')
    expect(paths).toHaveLength(2)
    expect([...paths].map((p) => p.getAttribute('d') ?? '')).toEqual(['', ''])
  })
})
