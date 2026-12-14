'use client'

import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react'
import type { Size } from '@/lib/quiz-tools/clamp'
import type { Pt } from '@/lib/quiz-tools/figure-marks'
import { clampView, INITIAL_VIEW, type View, ZOOM_STEP, zoomAt } from '@/lib/quiz-tools/figure-view'
import { isToolTarget } from '../quiz-key-actions'

type Gesture =
  | { kind: 'pan'; id: number; start: Pt; v0: View }
  | { kind: 'pinch'; d0: number; mid0: Pt; v0: View }

type Options = {
  stageRef: RefObject<HTMLElement | null>
  getView: () => View
  stage: Size
  base: Size
  set: (v: View) => void
  /** Draw mode: `drawHandlers` run beside the pinch (one pointer draws, never pans); the wheel zooms. */
  drawing?: boolean
  drawHandlers?: StageHandlers
  /** Called after a wheel zoom, e.g. to keep a stroke in progress under the pointer. */
  onWheelZoom?: () => void
}

type StageHandlers = ReturnType<typeof createHandlers>['stageHandlers']

const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y)
const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

/** The view a gesture asks for, given the pointers now down. */
function gestureView(g: Gesture, pointers: Map<number, Pt>, o: Options): View | null {
  const { stage, base } = o
  if (g.kind === 'pan') {
    const p = pointers.get(g.id)
    if (!p) return null
    const view = { z: g.v0.z, tx: g.v0.tx + p.x - g.start.x, ty: g.v0.ty + p.y - g.start.y }
    return clampView({ view, stage, base })
  }
  const [p1, p2] = [...pointers.values()]
  if (!p1 || !p2) return null
  const zoomed = zoomAt({ view: g.v0, factor: dist(p1, p2) / g.d0, at: g.mid0, stage, base })
  const m = mid(p1, p2)
  const view = { z: zoomed.z, tx: zoomed.tx + m.x - g.mid0.x, ty: zoomed.ty + m.y - g.mid0.y }
  return clampView({ view, stage, base })
}

function makeKeyDown(o: { current: Options }) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (isToolTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
    const { getView, stage, base, set } = o.current
    const at = { x: stage.w / 2, y: stage.h / 2 }
    const zoom = (factor: number) => set(zoomAt({ view: getView(), factor, at, stage, base }))
    if (e.key === '+' || e.key === '=') zoom(ZOOM_STEP)
    else if (e.key === '-') zoom(1 / ZOOM_STEP)
    else if (e.key === '0') set(INITIAL_VIEW)
    else return
    e.preventDefault()
  }
}

function createHandlers(o: { current: Options }) {
  const pointers = new Map<number, Pt>()
  let gesture: Gesture | null = null

  const rel = (e: { clientX: number; clientY: number }): Pt => {
    const r = o.current.stageRef.current?.getBoundingClientRect()
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) }
  }

  /** Starts the gesture that matches the pointers now down, from the current view. */
  const seed = () => {
    const [first, second] = [...pointers.entries()]
    const v0 = o.current.getView()
    if (first && second) {
      const d0 = dist(first[1], second[1]) || 1
      gesture = { kind: 'pinch', d0, mid0: mid(first[1], second[1]), v0 }
    } else if (first && !o.current.drawing) {
      gesture = { kind: 'pan', id: first[0], start: first[1], v0 }
    } else {
      gesture = null
    }
  }

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    pointers.set(e.pointerId, rel(e))
    e.currentTarget.setPointerCapture(e.pointerId)
    seed()
  }
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    if (!pointers.has(e.pointerId) || !gesture) return
    pointers.set(e.pointerId, rel(e))
    const next = gestureView(gesture, pointers, o.current)
    if (next) o.current.set(next)
  }
  const onPointerEnd = (e: PointerEvent<HTMLElement>) => {
    if (pointers.delete(e.pointerId)) seed()
  }
  /** Forgets the pointers and the gesture, e.g. after another handler set owned the stage. */
  const reset = () => {
    pointers.clear()
    gesture = null
  }

  return {
    onKeyDown: makeKeyDown(o),
    reset,
    count: () => pointers.size,
    stageHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onLostPointerCapture: onPointerEnd,
    },
  }
}

type Pan = ReturnType<typeof createHandlers>
const HANDLER_KEYS = [
  'onPointerDown',
  'onPointerMove',
  'onPointerUp',
  'onPointerCancel',
  'onLostPointerCapture',
] as const

/**
 * Draw mode: `pan` tracks every pointer, so a second one starts a pinch; the draw handlers see
 * a pointer down only when it is the only one. They never see a pointer that joins another.
 */
function createDrawStage(pan: Pan, o: { current: Options }): StageHandlers {
  const out = { ...pan.stageHandlers }
  for (const k of HANDLER_KEYS)
    out[k] = (e: PointerEvent<HTMLElement>) => {
      pan.stageHandlers[k](e)
      if (k === 'onPointerDown' && pan.count() !== 1) return
      o.current.drawHandlers?.[k]?.(e)
    }
  return out
}

/**
 * One pointer pans, two pinch-zoom, the wheel zooms about the cursor, `+ - 0` zoom.
 * The returned handlers are stable, so the memoised stage does not re-render for them.
 */
export function useFigureGestures(options: Options) {
  const latest = useRef(options)
  useLayoutEffect(() => {
    latest.current = options
  })

  useEffect(() => {
    const el = options.stageRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const { getView, stage, base, set, onWheelZoom } = latest.current
      const r = el.getBoundingClientRect()
      const at = { x: e.clientX - r.left, y: e.clientY - r.top }
      const dy =
        e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * stage.h : e.deltaY
      set(zoomAt({ view: getView(), factor: Math.exp(-dy * 0.0015), at, stage, base }))
      onWheelZoom?.()
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [options.stageRef])

  const pan = useMemo(() => createHandlers(latest), [])
  const { reset } = pan
  // Pointers seen while drawing never reach `pan`; drop stale ones when the mode flips.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `drawing` is the trigger, not a read
  useLayoutEffect(() => reset(), [options.drawing, reset])
  const drawStage = useMemo(() => createDrawStage(pan, latest), [pan])
  const stageHandlers = options.drawing ? drawStage : pan.stageHandlers
  return { onKeyDown: pan.onKeyDown, stageHandlers }
}
