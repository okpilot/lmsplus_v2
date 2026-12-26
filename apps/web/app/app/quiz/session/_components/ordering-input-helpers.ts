import type { DragEndEvent, SensorDescriptor, SensorOptions } from '@dnd-kit/core'

export type OrderingItem = { id: string; text: string }

export type UseOrderingInputOpts = {
  /** Items in the server-shuffled delivery order — the student's starting sequence. */
  items: OrderingItem[]
  onSubmit: (order: string[]) => void
  /** Disabled while a session-level submit is in flight. */
  disabled: boolean
  /** True while an answer of the session is checked, also of another question. */
  submitting: boolean
  /** Whether an answer has been submitted (locks dragging + drives reveal). */
  submitted: boolean
  /** Canonical order (item ids) once submitted, used to mark each slot. */
  correctOrder?: string[]
  /** The student's previously submitted id sequence, used to restore arrangement
   *  on revisit (the runner remounts with `items` back in delivery order). */
  submittedOrder?: string[]
}

export type UseOrderingInputResult = {
  order: OrderingItem[]
  // SensorDescriptor<SensorOptions>[] is exactly what useSensors() returns, kept as a
  // pure type import so this helper file stays hook-free.
  sensors: SensorDescriptor<SensorOptions>[]
  locked: boolean
  graded: boolean
  allCorrect: boolean
  handleDragEnd: (event: DragEndEvent) => void
  handleSubmit: () => void
  slotResult: (index: number) => 'correct' | 'incorrect' | undefined
}

/** The delivered order, unless `submittedOrder` has each delivered item once: it can be corrupt. */
export function orderFromSubmitted(
  items: OrderingItem[],
  submitted: boolean,
  submittedOrder?: string[],
): OrderingItem[] {
  if (!submitted || !submittedOrder || submittedOrder.length !== items.length) return items
  if (new Set(submittedOrder).size !== items.length) return items
  const byId = new Map(items.map((it) => [it.id, it]))
  const restored = submittedOrder
    .map((id) => byId.get(id))
    .filter((it): it is OrderingItem => it != null)
  return restored.length === items.length ? restored : items
}
