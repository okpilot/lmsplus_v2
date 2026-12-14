import type { ComponentProps, Ref } from 'react'
import {
  ARC_WIDTH,
  dividersGeometry,
  HANDLE_RADIUS,
  HANDLE_STROKE,
  LEG_EDGE_WIDTH,
  LEG_WIDTH,
  NEEDLE_WIDTH,
  ROTATE_CURSOR,
  SHADOW_FILTER,
  STEM_WIDTH,
  TIP_HIT_RADIUS,
} from '@/lib/quiz-tools/chart-tools'
import type { DividersPose } from '@/lib/quiz-tools/tools-state'
import { type DividersParts, dividersParts } from './chart-tool-paint'

type Handlers = Pick<
  ComponentProps<'g'>,
  'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onLostPointerCapture'
>
type Part = 'tip-a' | 'tip-b' | 'hinge' | 'knob'

type DividersProps = {
  pose: DividersPose
  /** Image width in surface px. */
  w: number
  gRef: Ref<SVGGElement>
  bind: (part: Part) => Handlers
}

const ROUND = { strokeLinecap: 'round' } as const
const EDGE = { stroke: 'var(--ink-black)', strokeWidth: LEG_EDGE_WIDTH, ...ROUND } as const
const STEEL = { stroke: 'var(--tool-steel)', strokeWidth: LEG_WIDTH, ...ROUND } as const
const NEEDLE = { stroke: 'var(--ink-black)', strokeWidth: NEEDLE_WIDTH, ...ROUND } as const
const STEM = { stroke: 'var(--ink-black)', strokeWidth: STEM_WIDTH, ...ROUND } as const
const ARC = {
  fill: 'none',
  stroke: 'var(--tool-handle)',
  strokeWidth: ARC_WIDTH,
  ...ROUND,
} as const
const HINGE = {
  fill: 'var(--tool-steel)',
  stroke: 'var(--ink-black)',
  strokeWidth: HANDLE_STROKE,
  cursor: 'move',
} as const
const KNOB = {
  fill: 'var(--tool-handle)',
  stroke: 'var(--tool-plastic)',
  strokeWidth: HANDLE_STROKE,
  cursor: ROTATE_CURSOR,
} as const
const TIP = { fill: 'none', cursor: 'crosshair' } as const

function Leg({ side, parts }: Readonly<{ side: 'a' | 'b'; parts: DividersParts }>) {
  const leg = parts[`leg-${side}`]
  return (
    <>
      <line data-part={`leg-${side}`} {...leg} pointerEvents="none" style={EDGE} />
      <line data-part={`leg-${side}`} {...leg} pointerEvents="none" style={STEEL} />
      <line
        data-part={`needle-${side}`}
        {...parts[`needle-${side}`]}
        pointerEvents="none"
        style={NEEDLE}
      />
    </>
  )
}

/** Two legs, a hinge ball, a red knob and two tip targets. Sizes are screen px; only the tips follow the chart. */
export function DividersTool({ pose, w, gRef, bind }: Readonly<DividersProps>) {
  const parts = dividersParts(dividersGeometry(pose, w))
  return (
    <g ref={gRef} data-testid="chart-dividers" style={{ filter: SHADOW_FILTER }}>
      <Leg side="a" parts={parts} />
      <Leg side="b" parts={parts} />
      <line data-part="stem" {...parts.stem} pointerEvents="none" style={STEM} />
      <path data-part="arc" {...parts.arc} pointerEvents="none" style={ARC} />
      <circle
        data-part="hinge"
        {...parts.hinge}
        r={HANDLE_RADIUS}
        pointerEvents="all"
        style={HINGE}
        {...bind('hinge')}
      />
      <circle
        data-part="knob"
        {...parts.knob}
        r={HANDLE_RADIUS}
        pointerEvents="all"
        style={KNOB}
        {...bind('knob')}
      />
      <circle
        data-part="tip-a"
        {...parts['tip-a']}
        r={TIP_HIT_RADIUS}
        pointerEvents="all"
        style={TIP}
        {...bind('tip-a')}
      />
      <circle
        data-part="tip-b"
        {...parts['tip-b']}
        r={TIP_HIT_RADIUS}
        pointerEvents="all"
        style={TIP}
        {...bind('tip-b')}
      />
    </g>
  )
}
