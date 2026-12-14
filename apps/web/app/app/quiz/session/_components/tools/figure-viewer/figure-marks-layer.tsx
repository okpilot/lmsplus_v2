'use client'

import { memo, type Ref, useImperativeHandle, useRef } from 'react'
import type { Mark, NewMark } from '@/lib/quiz-tools/figure-marks'
import { HALO_WIDTH, INK_COLOURS, INK_HALO, INK_WIDTH } from '@/lib/quiz-tools/ink'
import { markPathD } from '@/lib/quiz-tools/mark-path'
import type { DraftApi } from '../../../_hooks/tools/use-draw-pointer'

type FigureMarksLayerProps = {
  marks: readonly Mark[]
  /** Receives the handle that paints the stroke in progress. */
  draftRef?: Ref<DraftApi>
}

const strokeProps = {
  fill: 'none',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  vectorEffect: 'non-scaling-stroke',
} as const

/** Normalised coordinates of a mark, for tests and tooling: first and last point. */
function ends(m: Mark): { a: string; b: string } {
  if (m.kind === 'pen') {
    const first = m.points[0]
    const last = m.points.at(-1)
    return { a: JSON.stringify(first), b: JSON.stringify(last) }
  }
  return { a: JSON.stringify(m.a), b: JSON.stringify(m.b) }
}

function paint(el: SVGPathElement | null, p: { d: string; stroke: string; width: number }) {
  if (!el) return
  el.setAttribute('d', p.d)
  el.style.stroke = p.stroke
  el.style.strokeWidth = String(p.width)
}

/** Marks as SVG in the 0..1 figure box; it lives in the zoomed surface, so zoom and pan need no maths. */
export const FigureMarksLayer = memo(function FigureMarksLayer({
  marks,
  draftRef,
}: Readonly<FigureMarksLayerProps>) {
  const halo = useRef<SVGPathElement>(null)
  const ink = useRef<SVGPathElement>(null)
  useImperativeHandle(
    draftRef,
    () => ({
      setDraft(mark: NewMark | null) {
        const d = mark ? markPathD(mark) : ''
        paint(halo.current, { d, stroke: INK_HALO, width: HALO_WIDTH })
        paint(ink.current, {
          d,
          stroke: mark ? INK_COLOURS[mark.colour] : INK_HALO,
          width: INK_WIDTH,
        })
      },
    }),
    [],
  )
  return (
    <svg
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
      aria-hidden="true"
      data-testid="figure-marks"
      className="pointer-events-none absolute inset-0 size-full"
    >
      {marks.map((m) => {
        const d = markPathD(m)
        const { a, b } = ends(m)
        return (
          <g key={m.id} data-testid="figure-mark" data-mark-a={a} data-mark-b={b}>
            <path d={d} {...strokeProps} style={{ stroke: INK_HALO, strokeWidth: HALO_WIDTH }} />
            <path
              d={d}
              {...strokeProps}
              style={{ stroke: INK_COLOURS[m.colour], strokeWidth: INK_WIDTH }}
            />
          </g>
        )
      })}
      <g data-draft="">
        <path ref={halo} {...strokeProps} />
        <path ref={ink} {...strokeProps} />
      </g>
    </svg>
  )
})
