import type { PointerEvent } from 'react'
import {
  type Ctx,
  type Frame,
  type Live,
  liveAtWidth,
  type PartName,
  type Track,
} from './chart-tool-drag'

export type GestureOptions = {
  /** The surface's current position and size; null when the layer is gone. */
  frame: () => Frame | null
  /** The track for a drag that starts on `part`. */
  begin: (part: PartName, start: Ctx) => Track
  /** Writes the live pose to the DOM; null puts the committed pose back. */
  paint: (live: Live | null) => void
  commit: (live: Live) => void
}

type Client = Ctx['client']
type Drag = {
  id: number
  el: Element
  start: Client
  last: Client
  track: Track
  live: Live | null
}

const clientOf = (e: { clientX: number; clientY: number }): Client => ({
  clientX: e.clientX,
  clientY: e.clientY,
})

type Opts = { current: GestureOptions }
type State = { o: Opts; drag: Drag | null; frame: number }
type Ev = PointerEvent<Element>

function stopFrame(s: State) {
  if (s.frame !== 0) cancelAnimationFrame(s.frame)
  s.frame = 0
}

function evaluate(s: State, d: Drag, client: Client): Live | null {
  const f = s.o.current.frame()
  return f ? d.track({ client, frame: f }) : null
}

function press(s: State, part: PartName, e: Ev) {
  e.stopPropagation()
  if (s.drag && !s.drag.el.isConnected) {
    stopFrame(s)
    s.drag = null
  }
  const f = s.o.current.frame()
  if (e.button !== 0 || (s.drag && s.drag.id !== e.pointerId) || !f) return
  const start = clientOf(e)
  const track = s.o.current.begin(part, { client: start, frame: f })
  e.currentTarget.setPointerCapture(e.pointerId)
  s.drag = { id: e.pointerId, el: e.currentTarget, start, last: start, track, live: null }
}

function move(s: State, e: Ev) {
  const d = s.drag
  if (!d || d.id !== e.pointerId) return
  d.last = clientOf(e)
  if (s.frame !== 0) return
  s.frame = requestAnimationFrame(() => {
    s.frame = 0
    if (s.drag !== d) return
    d.live = evaluate(s, d, d.last)
    if (d.live) s.o.current.paint(d.live)
  })
}

function lift(s: State, e: Ev) {
  if (s.drag && !s.drag.el.isConnected) {
    stopFrame(s)
    s.drag = null
    s.o.current.paint(null)
    return
  }
  const d = s.drag
  if (!d || d.id !== e.pointerId) return
  stopFrame(s)
  s.drag = null
  const to = clientOf(e)
  const still = to.clientX === d.start.clientX && to.clientY === d.start.clientY
  const live = still ? null : evaluate(s, d, to)
  if (live) s.o.current.commit(live)
  else s.o.current.paint(null)
}

function abort(s: State, e: Ev) {
  if (!s.drag || s.drag.id !== e.pointerId) return
  stopFrame(s)
  s.drag = null
  s.o.current.paint(null)
}

/** After a render: the painted drag follows a changed zoom. */
function follow(s: State) {
  if (s.drag && !s.drag.el.isConnected) {
    stopFrame(s)
    s.drag = null
    s.o.current.paint(null)
    return
  }
  const f = s.o.current.frame()
  if (!s.drag?.live || !f) return
  s.drag.live = liveAtWidth(s.drag.live, f.w)
  s.o.current.paint(s.drag.live)
}

/**
 * One drag at a time on a chart tool. Moves keep the latest pointer and paint at most once per frame
 * through `paint`; pointerup calls `commit` once; cancel and lost capture repaint the committed pose.
 */
export function createToolGesture(o: Opts) {
  const s: State = { o, drag: null, frame: 0 }
  return {
    down: (part: PartName) => (e: Ev) => press(s, part, e),
    onMove: (e: Ev) => move(s, e),
    onUp: (e: Ev) => lift(s, e),
    onCancel: (e: Ev) => abort(s, e),
    refresh: () => follow(s),
    /** Unmount: drops the drag and its pending frame, paints nothing. */
    cancel: () => {
      stopFrame(s)
      s.drag = null
    },
  }
}
