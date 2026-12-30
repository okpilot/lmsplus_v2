'use client'

import { type PointerEvent, type RefObject, useLayoutEffect, useMemo, useRef } from 'react'
import type { Size } from '@/lib/quiz-tools/clamp'
import { DEFAULT_IMAGE_SIZE } from '@/lib/quiz-tools/figure-view'
import { useFigureGestures } from '../../../_hooks/tools/use-figure-gestures'
import { useFigureView } from '../../../_hooks/tools/use-figure-view'
import { useIsDesktop } from '../../../_hooks/tools/use-is-desktop'
import type { QuizTools } from '../../../_hooks/tools/use-quiz-tools'
import { useViewerAnnotation } from '../../../_hooks/tools/use-viewer-annotation'
import type { useQuizSession } from '../../../_hooks/use-quiz-session'
import { SaveLine } from '../../save-line'
import { ChartToolsLayer } from './chart-tools/chart-tools-layer'
import { FigureAnnotationBar } from './figure-annotation-bar'
import { FigureCard } from './figure-card'
import { FigureCardBody } from './figure-card-body'
import { FigureMarksLayer } from './figure-marks-layer'
import { FigureStage } from './figure-stage'
import { FigureToolbar } from './figure-toolbar'
import { ViewerTimer, type ViewerTimerProps } from './viewer-timer'

type FigureViewerBodyProps = {
  imageUrl: string
  questionId: string
  tools: QuizTools
  session: Pick<ReturnType<typeof useQuizSession>, 's' | 'ui'>
  examTimer?: ViewerTimerProps
  timeOver?: boolean
  /** Set to the handler that cancels a stroke or erase when another pointer goes down. */
  cancelGestureRef?: RefObject<((e: PointerEvent<HTMLElement>) => void) | null>
}

type ViewerCardProps = Pick<FigureViewerBodyProps, 'tools' | 'session'> & { desktop: boolean }

function ViewerCard({ tools, session, desktop }: Readonly<ViewerCardProps>) {
  const { card } = tools
  if (!session.s.question) return null
  return (
    <FigureCard
      questionNumber={session.s.currentIndex + 1}
      summary={session.s.question.question_text}
      pos={card.pos}
      minimised={card.minimised}
      desktop={desktop}
      onMove={tools.moveCard}
      onMinimised={tools.setCardMinimised}
      onClose={() => tools.setCardOpen(false)}
    >
      <FigureCardBody s={session.s} ui={session.ui} />
    </FigureCard>
  )
}

/** Publishes the handler that ends a stroke or erase to the host, which sees every pointerdown. */
function useCancelGesture(
  ref: FigureViewerBodyProps['cancelGestureRef'],
  handler: (e: PointerEvent<HTMLElement>) => void,
) {
  useLayoutEffect(() => {
    if (!ref) return
    ref.current = handler
    return () => {
      ref.current = null
    }
  }, [ref, handler])
}

type OverlayArgs = {
  ann: Pick<ReturnType<typeof useViewerAnnotation>, 'marks' | 'draftRef'>
  base: Size
  z: number
  tools: QuizTools
}

/** Marks, then the protractor and dividers, drawn inside the zoomed surface. */
function useFigureOverlay({ ann, base, z, tools }: OverlayArgs) {
  const { plotter, dividers, plotterOpen, dividersOpen, setPlotter, setDividers } = tools
  return useMemo(
    () => (
      <>
        <FigureMarksLayer marks={ann.marks} base={base} draftRef={ann.draftRef} />
        <ChartToolsLayer
          base={base}
          z={z}
          plotter={plotter}
          dividers={dividers}
          plotterOpen={plotterOpen}
          dividersOpen={dividersOpen}
          onPlotter={setPlotter}
          onDividers={setDividers}
        />
      </>
    ),
    [
      ann.marks,
      ann.draftRef,
      base,
      z,
      plotter,
      dividers,
      plotterOpen,
      dividersOpen,
      setPlotter,
      setDividers,
    ],
  )
}

/** Toolbar, save line and stage. Mounted per question, so zoom and pan reset when the figure changes. */
export function FigureViewerBody({
  imageUrl,
  questionId,
  tools,
  session,
  examTimer,
  timeOver,
  cancelGestureRef,
}: Readonly<FigureViewerBodyProps>) {
  const desktop = useIsDesktop()
  const { card } = tools
  const cardOpen = card.open ?? desktop
  const stageRef = useRef<HTMLDivElement>(null)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const fv = useFigureView({ stageRef, surfaceRef })
  // The surface stays hidden until the image reports its size; marks and hit tests still need a size.
  const markBase = fv.base.w > 0 ? fv.base : DEFAULT_IMAGE_SIZE
  const ann = useViewerAnnotation({ questionId, tools, surfaceRef, base: markBase })
  const { onKeyDown, stageHandlers } = useFigureGestures({
    stageRef,
    getView: fv.getView,
    stage: fv.stage,
    base: fv.base,
    set: fv.set,
    drawing: ann.draw,
    drawHandlers: ann.drawHandlers,
    onWheelZoom: ann.resync,
  })
  useCancelGesture(cancelGestureRef, ann.onAnyPointerDown)
  const overlay = useFigureOverlay({ ann, base: markBase, z: fv.view.z, tools })
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: delegates zoom keys from the focusable toolbar and stage inside it
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={(e) => ann.onKeyDown(e, onKeyDown)}>
      <FigureToolbar
        zoom={fv.view.z}
        onZoomIn={fv.zoomIn}
        onZoomOut={fv.zoomOut}
        onFit={fv.fit}
        tools={tools}
        card={{ open: cardOpen, onToggle: () => tools.setCardOpen(!cardOpen) }}
        draw={{ on: ann.draw, onToggle: () => ann.setDraw(!ann.draw) }}
        timer={examTimer && <ViewerTimer {...examTimer} />}
      />
      <div className="shrink-0 border-b border-border px-2 py-1">
        <SaveLine s={session.s} timeOver={timeOver} />
      </div>
      {ann.draw && <FigureAnnotationBar {...ann.bar} />}
      <span className="sr-only" aria-live="polite">
        {ann.liveText}
      </span>
      <div className="relative flex min-h-0 flex-1">
        <FigureStage
          imageUrl={imageUrl}
          view={fv.view}
          base={fv.base}
          stageRef={stageRef}
          surfaceRef={surfaceRef}
          handlers={stageHandlers}
          onNatural={fv.setNatural}
          overlay={overlay}
          drawing={ann.draw}
        />
        {cardOpen && <ViewerCard tools={tools} session={session} desktop={desktop} />}
      </div>
    </div>
  )
}
