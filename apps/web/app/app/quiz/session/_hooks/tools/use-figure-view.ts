'use client'

import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import type { Size } from '@/lib/quiz-tools/clamp'
import type { Pt } from '@/lib/quiz-tools/figure-marks'
import {
  clampView,
  fitSize,
  INITIAL_VIEW,
  surfaceTransform,
  type View,
  ZOOM_STEP,
  zoomAt,
} from '@/lib/quiz-tools/figure-view'

const NONE: Size = { w: 0, h: 0 }

function paint(surface: HTMLElement | null, v: View) {
  if (surface) surface.style.transform = surfaceTransform(v)
}

function useStageSize(stageRef: RefObject<HTMLElement | null>): Size {
  const [stage, setStage] = useState<Size>(NONE)
  const seen = useRef<Size>(NONE)
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      const { width, height } = entry.contentRect
      if (seen.current.w === width && seen.current.h === height) return
      seen.current = { w: width, h: height }
      setStage(seen.current)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [stageRef])
  return stage
}

/** Re-clamps the view when the stage or the fitted base size changes. */
function useReclamp(a: {
  latest: RefObject<View>
  stage: Size
  base: Size
  commit: (v: View) => void
}) {
  const { latest, stage, base, commit } = a
  useLayoutEffect(() => {
    const v = latest.current
    const c = clampView({ view: v, stage, base })
    if (c.z !== v.z || c.tx !== v.tx || c.ty !== v.ty) commit(c)
  }, [latest, stage, base, commit])
}

/**
 * Zoom/pan state of one figure. `set` is for gestures: it records the view at once and
 * commits React state once per animation frame. Button zoom commits immediately.
 */
export function useFigureView(a: {
  stageRef: RefObject<HTMLElement | null>
  surfaceRef?: RefObject<HTMLElement | null>
}) {
  const { stageRef, surfaceRef } = a
  const [view, setView] = useState<View>(INITIAL_VIEW)
  const stage = useStageSize(stageRef)
  const [natural, setNaturalRaw] = useState<Size>(NONE)
  const latest = useRef<View>(INITIAL_VIEW)
  const frame = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
    },
    [],
  )

  const setNatural = useCallback(
    (n: Size) => setNaturalRaw((p) => (p.w === n.w && p.h === n.h ? p : n)),
    [],
  )
  const base = useMemo(() => fitSize({ natural, stage }), [natural, stage])

  const commit = useCallback(
    (v: View) => {
      latest.current = v
      paint(surfaceRef?.current ?? null, v)
      setView(v)
    },
    [surfaceRef],
  )
  const set = useCallback(
    (v: View) => {
      latest.current = v
      if (frame.current !== null) return
      frame.current = requestAnimationFrame(() => {
        frame.current = null
        flushSync(() => commit(latest.current))
      })
    },
    [commit],
  )
  useReclamp({ latest, stage, base, commit })
  const getView = useCallback(() => latest.current, [])
  const zoomBy = useCallback(
    (factor: number, at?: Pt) => {
      const p = at ?? { x: stage.w / 2, y: stage.h / 2 }
      commit(zoomAt({ view: latest.current, factor, at: p, stage, base }))
    },
    [commit, stage, base],
  )
  const zoomIn = useCallback(() => zoomBy(ZOOM_STEP), [zoomBy])
  const zoomOut = useCallback(() => zoomBy(1 / ZOOM_STEP), [zoomBy])
  const fit = useCallback(() => commit(INITIAL_VIEW), [commit])

  return { view, stage, base, natural, setNatural, set, getView, zoomBy, zoomIn, zoomOut, fit }
}

export type FigureView = ReturnType<typeof useFigureView>
