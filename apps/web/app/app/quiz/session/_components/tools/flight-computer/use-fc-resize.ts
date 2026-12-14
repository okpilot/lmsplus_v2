'use client'

import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { createResizeGesture, type ResizeOptions } from './fc-resize-gesture'

/** Stable pointer handlers for the resize grip. */
export function useFcResize(options: ResizeOptions) {
  const latest = useRef(options)
  useLayoutEffect(() => {
    latest.current = options
  })
  const g = useMemo(() => createResizeGesture(latest), [])
  useEffect(() => g.cancel, [g])
  return {
    onPointerDown: g.onDown,
    onPointerMove: g.onMove,
    onPointerUp: g.onUp,
    onPointerCancel: g.onCancel,
    onLostPointerCapture: g.onCancel,
    onKeyDown: g.onKey,
  }
}
