import type { PointerEvent, RefObject } from 'react'
import { rotateStyle } from '@/lib/quiz-tools/flight-computer/fc-gesture'
import { FC_LAYERS, layerSrc, layerSrcSet } from '@/lib/quiz-tools/flight-computer/fc-layers'
import { isDraggable, type MaskKey } from '@/lib/quiz-tools/flight-computer/hit-test'
import type { FcDisc, FcSide, PencilMark } from '@/lib/quiz-tools/tools-state'
import { cn } from '@/lib/utils'
import { FcDraftLayer, FcMarksLayer } from './fc-pencil-layer'
import type { FcMode } from './fc-pointer-types'

type FaceProps = {
  faceRef: RefObject<HTMLDivElement | null>
  side: FcSide
  /** Zoom, so the sharper image is picked. */
  zoom: number
  size: number
  rotations: Partial<Record<FcDisc, number>>
  marks: readonly PencilMark[]
  mode: FcMode
  handlers: Record<string, (e: PointerEvent<HTMLElement>) => void>
}

const rotationOf = (r: Partial<Record<FcDisc, number>>, k: MaskKey): number =>
  (r as Partial<Record<MaskKey, number>>)[k] ?? 0

/** One side's discs, bottom to top, with a marks layer over every turning disc. */
function Side({
  side,
  shown,
  ...rest
}: Readonly<
  Pick<FaceProps, 'zoom' | 'size' | 'rotations' | 'marks'> & { side: FcSide; shown: boolean }
>) {
  const { zoom, size, rotations, marks } = rest
  const mine = marks.filter((m) => m.side === side)
  const layers = ['fixed', ...FC_LAYERS[side].filter(isDraggable)] as (FcDisc | 'fixed')[]
  return (
    <div className={cn('absolute inset-0', !shown && 'hidden')} aria-hidden={!shown}>
      {FC_LAYERS[side].map((k) => (
        // biome-ignore lint/performance/noImgElement: static WebP discs, turned by CSS
        <img
          key={k}
          src={layerSrc(k)}
          srcSet={layerSrcSet(k)}
          sizes={`${Math.round(size * zoom)}px`}
          alt=""
          draggable={false}
          loading={shown ? undefined : 'lazy'}
          decoding="async"
          data-fc-layer={k}
          data-rotation={rotationOf(rotations, k)}
          className="pointer-events-none absolute inset-0 size-full select-none will-change-transform"
          style={{ transform: rotateStyle(rotationOf(rotations, k)) }}
        />
      ))}
      {layers.map((l) => (
        <FcMarksLayer
          key={l}
          layer={l}
          rotation={l === 'fixed' ? 0 : rotationOf(rotations, l)}
          marks={mine.filter((m) => m.layer === l)}
        />
      ))}
    </div>
  )
}

const CURSOR: Record<FcMode, string> = {
  off: 'cursor-grab',
  path: 'cursor-crosshair',
  line: 'cursor-crosshair',
  pan: 'cursor-grab',
}

/** Both sides stay mounted, so the hidden one is loaded when flipped. Drag a disc to turn it. */
export function FlightComputerFace({
  faceRef,
  side,
  mode,
  handlers,
  ...rest
}: Readonly<FaceProps>) {
  return (
    <div
      ref={faceRef}
      data-testid="fc-face"
      data-side={side}
      className={cn('relative touch-none rounded-pill', CURSOR[mode])}
      style={{ width: 'var(--fc-size)', height: 'var(--fc-size)' }}
      {...handlers}
    >
      <Side side="calculator" shown={side === 'calculator'} {...rest} />
      <Side side="wind" shown={side === 'wind'} {...rest} />
      <FcDraftLayer />
    </div>
  )
}
