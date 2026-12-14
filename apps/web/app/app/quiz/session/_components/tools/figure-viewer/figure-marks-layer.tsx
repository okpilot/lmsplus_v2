'use client'

import { memo, type Ref, useImperativeHandle, useRef } from 'react'
import type { Size } from '@/lib/quiz-tools/clamp'
import type { Mark, NewMark } from '@/lib/quiz-tools/figure-marks'
import { INK_COLOURS, INK_WIDTH } from '@/lib/quiz-tools/ink'
import { markPathD } from '@/lib/quiz-tools/mark-path'
import type { DraftApi } from '../../../_hooks/tools/use-draw-pointer'

type FigureMarksLayerProps = {
  marks: readonly Mark[]
  /** Fitted figure size in px: the layer's coordinate system, so strokes scale with zoom. */
  base: Size
  /** Receives the handle that paints the stroke in progress and hides marks while erasing. */
  draftRef?: Ref<DraftApi>
}

const strokeProps = {
  fill: 'none',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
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

/** Marks as SVG in base px, laid out at base x zoom: zoom and pan need no maths and ink scales with zoom. */
export const FigureMarksLayer = memo(function FigureMarksLayer({
  marks,
  base,
  draftRef,
}: Readonly<FigureMarksLayerProps>) {
  const svg = useRef<SVGSVGElement>(null)
  const ink = useRef<SVGPathElement>(null)
  const hidden = useRef(new Set<SVGElement>())
  const baseRef = useRef(base)
  baseRef.current = base
  useImperativeHandle(
    draftRef,
    () => ({
      setDraft(mark: NewMark | null) {
        const el = ink.current
        if (!el) return
        el.setAttribute('d', mark ? markPathD(mark, baseRef.current) : '')
        el.style.stroke = mark ? INK_COLOURS[mark.colour] : ''
        el.style.strokeWidth = String(INK_WIDTH)
      },
      hide(ids: readonly number[]) {
        for (const id of ids) {
          const g = svg.current?.querySelector<SVGElement>(`[data-mark-id="${id}"]`)
          if (!g) continue
          g.style.display = 'none'
          hidden.current.add(g)
        }
      },
      restoreHidden() {
        for (const g of hidden.current) g.style.display = ''
        hidden.current.clear()
      },
    }),
    [],
  )
  if (base.w <= 0 || base.h <= 0) return null
  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${base.w} ${base.h}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      data-testid="figure-marks"
      className="pointer-events-none absolute inset-0 size-full"
    >
      {marks.map((m) => {
        const { a, b } = ends(m)
        return (
          <g
            key={m.id}
            data-testid="figure-mark"
            data-mark-id={m.id}
            data-mark-a={a}
            data-mark-b={b}
          >
            <path
              d={markPathD(m, base)}
              {...strokeProps}
              style={{ stroke: INK_COLOURS[m.colour], strokeWidth: INK_WIDTH }}
            />
          </g>
        )
      })}
      <g data-draft="">
        <path ref={ink} {...strokeProps} />
      </g>
    </svg>
  )
})
