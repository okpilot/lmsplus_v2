import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { dividersGeometry } from '@/lib/quiz-tools/chart-tools'
import type { DividersPose, PlotterPose } from '@/lib/quiz-tools/tools-state'
import { beginDrag, type Live, type PartName, type Poses } from './chart-tool-drag'
import { createToolGesture, type GestureOptions } from './chart-tool-gesture'
import { paintDividers, placementTransform } from './chart-tool-paint'

export type ChartToolGestureOptions = {
  svgRef: RefObject<SVGSVGElement | null>
  plotterRef: RefObject<SVGGElement | null>
  dividersRef: RefObject<SVGGElement | null>
  /** Image width and height in surface px (base size times zoom). */
  size: { w: number; h: number }
  /** Committed poses, defaults applied. */
  poses: Poses
  onPlotter: (pose: PlotterPose) => void
  onDividers: (pose: DividersPose) => void
}

/** Writes the live drag, or the committed poses when `live` is null, to the tool elements. */
function paintLive(o: ChartToolGestureOptions, live: Live | null) {
  const { w } = o.size
  const protractor = o.plotterRef.current
  if (protractor) {
    const at =
      live?.tool === 'plotter'
        ? live.at
        : { x: o.poses.plotter.x * w, y: o.poses.plotter.y * w, rotation: o.poses.plotter.rotation }
    protractor.setAttribute('transform', placementTransform(at))
  }
  const dividers = o.dividersRef.current
  if (dividers)
    paintDividers(
      dividers,
      live?.tool === 'dividers' ? live.geo : dividersGeometry(o.poses.dividers, w),
    )
}

function gestureOptions(latest: { current: ChartToolGestureOptions }): GestureOptions {
  return {
    frame: () => {
      const r = latest.current.svgRef.current?.getBoundingClientRect()
      return r ? { left: r.left, top: r.top, ...latest.current.size } : null
    },
    begin: (part, start) => beginDrag(part, latest.current.poses, start),
    paint: (live) => paintLive(latest.current, live),
    commit: (live) =>
      live.tool === 'plotter'
        ? latest.current.onPlotter(live.pose)
        : latest.current.onDividers(live.pose),
  }
}

/**
 * Pointer handlers for the parts of both tools. A drag paints straight to the DOM (one frame at most
 * per move burst) and commits once on release, so nothing above the layer renders during it.
 */
export function useChartToolGestures(o: ChartToolGestureOptions) {
  const latest = useRef(o)
  const [gesture] = useState(() => createToolGesture({ current: gestureOptions(latest) }))
  // After every render: React has just rewritten attributes from the committed pose.
  useLayoutEffect(() => {
    latest.current = o
    gesture.refresh()
  })
  useEffect(() => gesture.cancel, [gesture])
  return (part: PartName) => ({
    onPointerDown: gesture.down(part),
    onPointerMove: gesture.onMove,
    onPointerUp: gesture.onUp,
    onPointerCancel: gesture.onCancel,
    onLostPointerCapture: gesture.onCancel,
  })
}
