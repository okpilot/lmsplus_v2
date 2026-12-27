// The container must have the 16:9 ratio of the viewBox: the zones over the artwork are placed in
// percent of the container.

import {
  baseCenter,
  crosswindCenter,
  downwindCenter,
  finalCenter,
  type PatternPoint,
  RWY_2709_PATH_POINTS,
  runwayEast,
  runwayWest,
  upwindCenter,
  RWY_2709_VBH as VBH,
  RWY_2709_VBW as VBW,
} from './rwy-2709-layout'
import { RunwayBody } from './rwy-2709-runway-body'

function scaled(p: PatternPoint) {
  return { x: p.x * VBW, y: p.y * VBH }
}

type DirectionArrowProps = Readonly<{
  center: PatternPoint
  /** Degrees, SVG convention: 0 = pointing +x (east), 90 = pointing +y (south). */
  rotation: number
  /** viewBox units from `center` in the direction of flight: a number sits on the center. */
  along: number
}>

function DirectionArrow({ center, rotation, along }: Readonly<DirectionArrowProps>) {
  const { x, y } = scaled(center)
  return (
    <polygon
      points="-5,-3.6 5,0 -5,3.6"
      transform={`translate(${x} ${y}) rotate(${rotation}) translate(${along} 0)`}
      className="fill-muted-foreground"
    />
  )
}

function TurnMarker({ point }: Readonly<{ point: PatternPoint }>) {
  const { x, y } = scaled(point)
  return (
    <circle
      cx={x}
      cy={y}
      r={2.4}
      className="fill-background stroke-muted-foreground"
      strokeWidth={1.4}
    />
  )
}

const [crosswindTurn, downwindTurn, baseTurn, finalTurn] = RWY_2709_PATH_POINTS

const CIRCUIT_PATH = [runwayWest, crosswindTurn, downwindTurn, baseTurn, finalTurn, runwayEast]
  .map(scaled)
  .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`)
  .join(' ')

const LEG_ARROWS: DirectionArrowProps[] = [
  { center: upwindCenter, rotation: 180, along: -16 }, // upwind: west
  { center: crosswindCenter, rotation: 90, along: 16 }, // crosswind: south
  { center: downwindCenter, rotation: 0, along: 16 }, // downwind: east
  { center: baseCenter, rotation: 270, along: 16 }, // base: north
  { center: finalCenter, rotation: 180, along: 16 }, // final: west
]

export function RwyPattern2709Lh() {
  return (
    <svg
      viewBox={`0 0 ${VBW} ${VBH}`}
      width="100%"
      height="100%"
      role="img"
      aria-label="RWY 27/09 left-hand traffic pattern"
      className="text-foreground"
    >
      <path
        d={CIRCUIT_PATH}
        fill="none"
        className="stroke-muted-foreground"
        strokeWidth={1.4}
        strokeDasharray="4.5 3"
      />
      {[crosswindTurn, downwindTurn, baseTurn, finalTurn].map((corner) => (
        <TurnMarker key={`${corner.x}-${corner.y}`} point={corner} />
      ))}
      {LEG_ARROWS.map((arrow) => (
        <DirectionArrow key={`${arrow.center.x}-${arrow.center.y}`} {...arrow} />
      ))}
      <RunwayBody />
    </svg>
  )
}
