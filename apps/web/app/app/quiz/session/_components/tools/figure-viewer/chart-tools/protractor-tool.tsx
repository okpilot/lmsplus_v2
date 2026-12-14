import type { ComponentProps, Ref } from 'react'
import {
  CENTRE_HIT_RADIUS,
  HANDLE_FONT,
  HANDLE_GAP,
  HANDLE_RADIUS,
  HANDLE_STROKE,
  PROTRACTOR_BAND,
  PROTRACTOR_UNITS,
  ROTATE_CURSOR,
  SHADOW_OFFSET,
  STEM_WIDTH,
} from '@/lib/quiz-tools/chart-tools'
import type { PlotterPose } from '@/lib/quiz-tools/tools-state'
import { placementTransform } from './chart-tool-paint'

type Handlers = Pick<
  ComponentProps<'g'>,
  'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onLostPointerCapture'
>

type ProtractorProps = {
  pose: PlotterPose
  /** Image width in surface px. */
  w: number
  gRef: Ref<SVGGElement>
  bind: (part: 'band' | 'centre' | 'turn') => Handlers
}

const BAND_STYLE = { fill: 'var(--tool-plastic)', fillOpacity: 0.8, cursor: 'move' } as const
const CENTRE_STYLE = { fill: 'transparent', cursor: 'move' } as const
const TINT_STYLE = { fill: 'var(--tool-plastic)', fillOpacity: 0.14 } as const
const SHADOW_STYLE = { fill: 'var(--ink-black)', fillOpacity: 0.16 } as const
const STEM_STYLE = { stroke: 'var(--tool-handle)', strokeWidth: STEM_WIDTH } as const
const HANDLE_STYLE = {
  fill: 'var(--tool-handle)',
  stroke: 'var(--tool-plastic)',
  strokeWidth: HANDLE_STROKE,
  cursor: ROTATE_CURSOR,
} as const
const LETTER_STYLE = {
  fill: 'var(--tool-plastic)',
  fontSize: HANDLE_FONT,
  fontWeight: 700,
} as const

/** Ring path: the outer square and the square inside the band; even-odd fill leaves the middle clear. */
function bandPath(half: number, band: number): string {
  const sq = (h: number) => `M${-h} ${-h}H${h}V${h}H${-h}Z`
  return `${sq(half)}${sq(half - band)}`
}

/** The turn handle: stem, red disc and the letter N. */
function TurnHandle({ half, bind }: Readonly<{ half: number; bind: ProtractorProps['bind'] }>) {
  const y = -half - HANDLE_GAP
  return (
    <>
      <line x1={0} y1={-half} x2={0} y2={y} pointerEvents="none" style={STEM_STYLE} />
      <circle
        data-part="turn"
        cx={0}
        cy={y}
        r={HANDLE_RADIUS}
        pointerEvents="all"
        style={HANDLE_STYLE}
        {...bind('turn')}
      />
      <text
        x={0}
        y={y}
        textAnchor="middle"
        dominantBaseline="central"
        pointerEvents="none"
        style={LETTER_STYLE}
      >
        N
      </text>
    </>
  )
}

/** A clear square protractor: frosted band or centre zone to move it, red handle to turn it. Only those and the handle take pointers. */
export function ProtractorTool({ pose, w, gRef, bind }: Readonly<ProtractorProps>) {
  const size = PROTRACTOR_UNITS * w
  const half = size / 2
  const at = { x: pose.x * w, y: pose.y * w, rotation: pose.rotation }
  return (
    <g
      ref={gRef}
      data-testid="chart-protractor"
      data-size={size}
      transform={placementTransform(at)}
    >
      <rect
        x={-half + SHADOW_OFFSET.x}
        y={-half + SHADOW_OFFSET.y}
        width={size}
        height={size}
        pointerEvents="none"
        style={SHADOW_STYLE}
      />
      <rect
        x={-half}
        y={-half}
        width={size}
        height={size}
        pointerEvents="none"
        style={TINT_STYLE}
      />
      <path
        data-part="band"
        d={bandPath(half, size * PROTRACTOR_BAND)}
        fillRule="evenodd"
        pointerEvents="all"
        style={BAND_STYLE}
        {...bind('band')}
      />
      <image
        href="/quiz-tools/protractor.svg"
        x={-half}
        y={-half}
        width={size}
        height={size}
        pointerEvents="none"
      />
      <circle
        data-part="centre"
        cx={0}
        cy={0}
        r={CENTRE_HIT_RADIUS}
        pointerEvents="all"
        style={CENTRE_STYLE}
        {...bind('centre')}
      />
      <TurnHandle half={half} bind={bind} />
    </g>
  )
}
