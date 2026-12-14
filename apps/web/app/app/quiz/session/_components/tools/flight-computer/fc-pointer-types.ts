import type { PointerEvent, RefObject } from 'react'
import type { FcDisc, FcSide, NewPencilMark } from '@/lib/quiz-tools/tools-state'

/** What a drag on the face does: nothing special (turns discs), draws, or pans. */
export type FcMode = 'off' | 'path' | 'line' | 'pan'

export type FacePointerOptions = {
  faceRef: RefObject<HTMLElement | null>
  side: FcSide
  rotations: Partial<Record<FcDisc, number>>
  mode: FcMode
  onRotate: (disc: FcDisc, angle: number) => void
  onMark: (mark: NewPencilMark) => void
}

type Ev = PointerEvent<HTMLElement>

/** The handlers of one gesture kind. Each ignores pointers it does not own. */
export type Gesture = {
  cancel: () => void
  onDown: (e: Ev) => void
  onMove: (e: Ev) => void
  onUp: (e: Ev) => void
  onCancel: (e: Ev) => void
}

export const coalesced = (e: Ev): { clientX: number; clientY: number }[] => {
  const list =
    typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : []
  return list.length > 0 ? list : [e]
}
