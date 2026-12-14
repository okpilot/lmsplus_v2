'use client'

import { useRef } from 'react'
import { useFigureGestures } from '../../../_hooks/tools/use-figure-gestures'
import { useFigureView } from '../../../_hooks/tools/use-figure-view'
import type { QuizTools } from '../../../_hooks/tools/use-quiz-tools'
import { FigureStage } from './figure-stage'
import { FigureToolbar } from './figure-toolbar'
import { ViewerTimer, type ViewerTimerProps } from './viewer-timer'

type FigureViewerBodyProps = {
  imageUrl: string
  tools: QuizTools
  examTimer?: ViewerTimerProps
}

/** Toolbar and stage. Mounted per question, so zoom and pan reset when the figure changes. */
export function FigureViewerBody({ imageUrl, tools, examTimer }: Readonly<FigureViewerBodyProps>) {
  const stageRef = useRef<HTMLDivElement>(null)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const fv = useFigureView({ stageRef, surfaceRef })
  const { onKeyDown, stageHandlers } = useFigureGestures({
    stageRef,
    getView: fv.getView,
    stage: fv.stage,
    base: fv.base,
    set: fv.set,
  })
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: delegates zoom keys from the focusable toolbar and stage inside it
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <FigureToolbar
        zoom={fv.view.z}
        onZoomIn={fv.zoomIn}
        onZoomOut={fv.zoomOut}
        onFit={fv.fit}
        tools={tools}
        timer={examTimer && <ViewerTimer {...examTimer} />}
      />
      <FigureStage
        imageUrl={imageUrl}
        view={fv.view}
        base={fv.base}
        stageRef={stageRef}
        surfaceRef={surfaceRef}
        handlers={stageHandlers}
        onNatural={fv.setNatural}
      />
    </div>
  )
}
