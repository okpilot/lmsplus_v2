'use client'

import { type ComponentProps, memo, type RefObject } from 'react'
import type { Size } from '@/lib/quiz-tools/clamp'
import { surfaceTransform, type View } from '@/lib/quiz-tools/figure-view'

type FigureStageProps = {
  imageUrl: string
  view: View
  base: Size
  stageRef: RefObject<HTMLDivElement | null>
  surfaceRef: RefObject<HTMLDivElement | null>
  handlers: Omit<ComponentProps<'div'>, 'children' | 'ref' | 'style' | 'className'>
  onNatural?: (natural: Size) => void
}

/** An image with no intrinsic size (a size-less SVG) renders at 300x150 (HTML default object size). */
function loadedSize(el: HTMLImageElement): Size {
  return el.naturalWidth > 0 && el.naturalHeight > 0
    ? { w: el.naturalWidth, h: el.naturalHeight }
    : { w: 300, h: 150 }
}

/** The figure, sized by zoom (layout, not CSS scale) and moved by translate. Memoised: the calculator drag never re-renders it. */
export const FigureStage = memo(function FigureStage({
  imageUrl,
  view,
  base,
  stageRef,
  surfaceRef,
  handlers,
  onNatural,
}: Readonly<FigureStageProps>) {
  return (
    <div
      ref={stageRef}
      tabIndex={-1}
      data-testid="figure-stage"
      data-figure-stage
      data-zoom={String(Number(view.z.toFixed(2)))}
      style={{ touchAction: 'none' }}
      className="relative min-h-0 min-w-0 flex-1 cursor-grab overflow-hidden bg-muted select-none outline-none active:cursor-grabbing"
      {...handlers}
    >
      <div
        ref={surfaceRef}
        className="absolute top-1/2 left-1/2 bg-card shadow-raised"
        style={{
          width: base.w * view.z,
          height: base.h * view.z,
          transform: surfaceTransform(view),
          visibility: base.w > 0 ? 'visible' : 'hidden',
        }}
      >
        {/* biome-ignore lint/performance/noImgElement: raw img — natural size comes from the file */}
        <img
          ref={(el) => {
            if (el?.complete && el.naturalWidth > 0)
              onNatural?.({ w: el.naturalWidth, h: el.naturalHeight })
          }}
          src={imageUrl}
          alt="Question figure"
          draggable={false}
          onLoad={(e) => onNatural?.(loadedSize(e.currentTarget))}
          className="pointer-events-none size-full"
        />
      </div>
    </div>
  )
})
