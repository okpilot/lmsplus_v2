'use client'

import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react'
import { type FcView, wheelZoom, zoomView } from '@/lib/quiz-tools/flight-computer/fc-view'

/**
 * Wheel over the face zooms about the pointer. The listener is non-passive so it can stop the
 * page scrolling, and it stops the event so the chart and the page above never see it.
 */
export function useFcWheel(a: {
  clip: RefObject<HTMLElement | null>
  view: FcView
  /** Face size when the clip has no layout box. */
  size: number
  onView: (view: FcView) => void
}) {
  const { clip, view, size, onView } = a
  const latest = useRef({ view, size, onView })
  useLayoutEffect(() => {
    latest.current = { view, size, onView }
  })
  useEffect(() => {
    const el = clip.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const box = el.getBoundingClientRect()
      const cur = latest.current.view
      const at = { x: e.clientX - box.left, y: e.clientY - box.top }
      const next = zoomView(
        cur,
        wheelZoom(cur.z, e.deltaY, e.deltaMode),
        at,
        box.width || latest.current.size,
      )
      latest.current.view = next
      latest.current.onView(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [clip])
}
