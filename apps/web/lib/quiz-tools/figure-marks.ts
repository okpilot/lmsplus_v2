export interface Pt {
  x: number
  y: number
}

export type MarkColour = 'red' | 'blue' | 'green' | 'black'
export const MARK_COLOURS: readonly MarkColour[] = ['red', 'blue', 'green', 'black']

export type Mark =
  | { id: number; colour: MarkColour; kind: 'pen'; points: Pt[] }
  | { id: number; colour: MarkColour; kind: 'line' | 'rect' | 'ellipse'; a: Pt; b: Pt }

export type NewMark = Mark extends infer M ? (M extends Mark ? Omit<M, 'id'> : never) : never

/** `past` and `future` are snapshots of `marks`; the mark objects are shared. */
export interface MarkHistory<T extends { id: number }> {
  marks: T[]
  past: T[][]
  future: T[][]
}
export type FigureMarks = MarkHistory<Mark>

/** Most undo steps kept per figure. */
export const MAX_UNDO_STEPS = 100
const capPast = <T>(p: T[][]): T[][] => p.slice(-MAX_UNDO_STEPS)

export function addMark<T extends { id: number }>(
  f: MarkHistory<T> | undefined,
  m: T,
): MarkHistory<T> {
  const marks = f?.marks ?? []
  return { marks: [...marks, m], past: capPast([...(f?.past ?? []), marks]), future: [] }
}

export function undoMark<T extends { id: number }>(
  f: MarkHistory<T> | undefined,
): MarkHistory<T> | undefined {
  const prev = f?.past.at(-1)
  if (!f || !prev) return f
  return { marks: prev, past: f.past.slice(0, -1), future: [...f.future, f.marks] }
}

export function redoMark<T extends { id: number }>(
  f: MarkHistory<T> | undefined,
): MarkHistory<T> | undefined {
  const next = f?.future.at(-1)
  if (!f || !next) return f
  return { marks: next, past: [...f.past, f.marks], future: f.future.slice(0, -1) }
}

/** Removes every mark as one undoable step. No marks: nothing changes. */
export function clearMarks<T extends { id: number }>(
  f: MarkHistory<T> | undefined,
): MarkHistory<T> | undefined {
  if (!f || f.marks.length === 0) return f
  return { marks: [], past: capPast([...f.past, f.marks]), future: [] }
}

/** Removes the marks with these ids as one undoable step. No match: nothing changes. */
export function eraseMarks<T extends { id: number }>(
  f: MarkHistory<T> | undefined,
  ids: readonly number[],
): MarkHistory<T> | undefined {
  if (!f?.marks.some((m) => ids.includes(m.id))) return f
  return {
    marks: f.marks.filter((m) => !ids.includes(m.id)),
    past: capPast([...f.past, f.marks]),
    future: [],
  }
}

/** Most points a pen mark keeps. */
export const MAX_PEN_POINTS = 2000

export const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))
const finite = (p: Pt): boolean =>
  p != null && typeof p === 'object' && Number.isFinite(p.x) && Number.isFinite(p.y)
const clampPt = (p: Pt): Pt => ({ x: clamp01(p.x), y: clamp01(p.y) })

export function sanitiseMark(m: Mark): Mark | null {
  if (m.kind === 'pen') {
    if (!Array.isArray(m.points) || m.points.length === 0 || !m.points.every(finite)) return null
    return { ...m, points: m.points.slice(0, MAX_PEN_POINTS).map(clampPt) }
  }
  if (!finite(m.a) || !finite(m.b)) return null
  return { ...m, a: clampPt(m.a), b: clampPt(m.b) }
}

export type MarkKind = Mark['kind']
