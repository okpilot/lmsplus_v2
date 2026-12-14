'use client'

import { type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { createDiscGesture } from './fc-disc-gesture'
import { createPanGesture, type PanOptions } from './fc-pan-gesture'
import { createPencilGesture } from './fc-pencil-gesture'
import type { FacePointerOptions, Gesture } from './fc-pointer-types'

type Handlers = {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void
  onPointerMove: (e: PointerEvent<HTMLElement>) => void
  onPointerUp: (e: PointerEvent<HTMLElement>) => void
  onPointerCancel: (e: PointerEvent<HTMLElement>) => void
  onLostPointerCapture: (e: PointerEvent<HTMLElement>) => void
}

/** Every event goes to each gesture; a gesture ignores pointers and modes it does not own. */
function merge(list: readonly Gesture[]): Handlers {
  const each = (k: 'onDown' | 'onMove' | 'onUp' | 'onCancel') => (e: PointerEvent<HTMLElement>) => {
    for (const g of list) g[k](e)
  }
  return {
    onPointerDown: each('onDown'),
    onPointerMove: each('onMove'),
    onPointerUp: each('onUp'),
    onPointerCancel: each('onCancel'),
    onLostPointerCapture: each('onCancel'),
  }
}

/**
 * Pointer handlers for the face (turn a disc, pencil, line) and the clip (pan). Live values go
 * to the DOM by ref and rAF; React state changes once, at pointerup. Handlers are stable.
 */
export function useFcPointer(face: FacePointerOptions, pan: PanOptions) {
  const faceLatest = useRef(face)
  const panLatest = useRef(pan)
  useLayoutEffect(() => {
    faceLatest.current = face
    panLatest.current = pan
  })
  const gestures = useMemo(() => {
    const disc = createDiscGesture(faceLatest)
    const pencil = createPencilGesture(faceLatest)
    const panning = createPanGesture(panLatest)
    return { disc, pencil, panning, face: merge([disc, pencil]), clip: merge([panning]) }
  }, [])
  // A mode change, a side flip or an unmount drops a gesture in progress.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `mode` and `side` are triggers, not a read value
  useEffect(
    () => () => {
      gestures.disc.cancel()
      gestures.pencil.cancel()
      gestures.panning.cancel()
    },
    [face.mode, face.side, gestures],
  )
  return { faceHandlers: gestures.face, clipHandlers: gestures.clip }
}
