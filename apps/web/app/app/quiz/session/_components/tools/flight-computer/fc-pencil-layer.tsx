import { rotateStyle } from '@/lib/quiz-tools/flight-computer/fc-gesture'
import { PENCIL_COLOUR, PENCIL_WIDTH } from '@/lib/quiz-tools/ink'
import type { FcDisc, PencilMark } from '@/lib/quiz-tools/tools-state'

const INK = { stroke: PENCIL_COLOUR, strokeWidth: PENCIL_WIDTH } as const
const STROKE = {
  ...INK,
  fill: 'none',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const

function Mark({ m }: Readonly<{ m: PencilMark }>) {
  switch (m.kind) {
    case 'dot':
      return (
        <circle
          data-fc-mark=""
          cx={m.x}
          cy={m.y}
          r={PENCIL_WIDTH}
          style={{ fill: PENCIL_COLOUR }}
        />
      )
    case 'line':
      return <line data-fc-mark="" x1={m.x1} y1={m.y1} x2={m.x2} y2={m.y2} style={STROKE} />
    default:
      return (
        <path
          data-fc-mark=""
          d={`M${m.pts.map(([x, y]) => `${x} ${y}`).join(' L')}`}
          style={STROKE}
        />
      )
  }
}

/** The marks drawn on one layer (a disc, or `fixed`). Disc frame, centred, -0.5..0.5. */
export function FcMarksLayer({
  layer,
  rotation,
  marks,
}: Readonly<{ layer: FcDisc | 'fixed'; rotation: number; marks: readonly PencilMark[] }>) {
  return (
    <svg
      aria-hidden
      data-fc-marks={layer}
      viewBox="-0.5 -0.5 1 1"
      className="pointer-events-none absolute inset-0 size-full overflow-visible"
      style={{ transform: rotateStyle(rotation) }}
    >
      {marks.map((m) => (
        <Mark key={m.id} m={m} />
      ))}
    </svg>
  )
}

/** The stroke in progress; the gesture writes its `d` and transform straight to the DOM. */
export function FcDraftLayer() {
  return (
    <svg
      aria-hidden
      viewBox="-0.5 -0.5 1 1"
      className="pointer-events-none absolute inset-0 size-full overflow-visible"
    >
      <path data-fc-draft="" d="" style={STROKE} />
    </svg>
  )
}
