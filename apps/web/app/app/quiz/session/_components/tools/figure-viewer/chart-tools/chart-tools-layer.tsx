'use client'

import { useRef } from 'react'
import {
  clampCentre,
  clampTip,
  DEFAULT_DIVIDERS,
  DEFAULT_PROTRACTOR,
  dividersFromTips,
  dividersGeometry,
} from '@/lib/quiz-tools/chart-tools'
import type { Size } from '@/lib/quiz-tools/clamp'
import type { DividersPose, PlotterPose } from '@/lib/quiz-tools/tools-state'
import { DividersTool } from './dividers-tool'
import { ProtractorTool } from './protractor-tool'
import { useChartToolGestures } from './use-chart-tool-gestures'

type ChartToolsLayerProps = {
  /** Fitted figure size in px; the layer is `base` times `z` and moves with the figure surface. */
  base: Size
  z: number
  /** Last committed poses in chart units; undefined = default placement. */
  plotter: PlotterPose | undefined
  dividers: DividersPose | undefined
  plotterOpen: boolean
  dividersOpen: boolean
  onPlotter: (pose: PlotterPose) => void
  onDividers: (pose: DividersPose) => void
}

const insidePlotter = (pose: PlotterPose, aspect: number): PlotterPose => ({
  ...pose,
  ...clampCentre(pose, aspect),
})

/** The stored pose, or one with both tips pulled back inside the figure. */
function insideDividers(pose: DividersPose, size: Size): DividersPose {
  const { a, b } = dividersGeometry(pose, size.w)
  const inside = (p: { x: number; y: number }) =>
    p.x >= 0 && p.x <= size.w && p.y >= 0 && p.y <= size.h
  if (inside(a) && inside(b)) return pose
  return dividersFromTips(clampTip(a, size), clampTip(b, size), pose, size.w)
}

/**
 * Protractor and dividers drawn on the chart, inside the zoomed figure surface. Pixels here are screen
 * pixels, so a tool keeps its chart position through zoom and pan with no maths.
 */
export function ChartToolsLayer(props: Readonly<ChartToolsLayerProps>) {
  const { base, z, plotterOpen, dividersOpen } = props
  const svgRef = useRef<SVGSVGElement>(null)
  const plotterRef = useRef<SVGGElement>(null)
  const dividersRef = useRef<SVGGElement>(null)
  const size = { w: base.w * z, h: base.h * z }
  const aspect = base.h / base.w
  const poses = {
    plotter: insidePlotter(props.plotter ?? DEFAULT_PROTRACTOR(aspect), aspect),
    dividers: insideDividers(props.dividers ?? DEFAULT_DIVIDERS(aspect), size),
  }
  const bind = useChartToolGestures({
    svgRef,
    plotterRef,
    dividersRef,
    size,
    poses,
    onPlotter: props.onPlotter,
    onDividers: props.onDividers,
  })
  return (
    <svg
      ref={svgRef}
      aria-hidden
      data-testid="chart-tools"
      width={size.w}
      height={size.h}
      className="pointer-events-none absolute inset-0 size-full overflow-visible select-none"
    >
      {plotterOpen && (
        <ProtractorTool pose={poses.plotter} w={size.w} gRef={plotterRef} bind={bind} />
      )}
      {dividersOpen && (
        <DividersTool pose={poses.dividers} w={size.w} gRef={dividersRef} bind={bind} />
      )}
    </svg>
  )
}
