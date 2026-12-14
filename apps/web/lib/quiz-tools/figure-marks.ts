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

export interface FigureMarks {
  marks: Mark[]
  redo: Mark[]
}

export function addMark(f: FigureMarks | undefined, m: Mark): FigureMarks {
  return { marks: [...(f?.marks ?? []), m], redo: [] }
}

export function undoMark(f: FigureMarks | undefined): FigureMarks | undefined {
  const last = f?.marks.at(-1)
  if (!f || !last) return f
  return { marks: f.marks.slice(0, -1), redo: [...f.redo, last] }
}

export function redoMark(f: FigureMarks | undefined): FigureMarks | undefined {
  const last = f?.redo.at(-1)
  if (!f || !last) return f
  return { marks: [...f.marks, last], redo: f.redo.slice(0, -1) }
}

/** Most points a pen mark keeps. */
export const MAX_PEN_POINTS = 2000

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))
const finite = (p: Pt): boolean => Number.isFinite(p.x) && Number.isFinite(p.y)
const clampPt = (p: Pt): Pt => ({ x: clamp01(p.x), y: clamp01(p.y) })

export function sanitiseMark(m: Mark): Mark | null {
  if (m.kind === 'pen') {
    if (m.points.length === 0 || !m.points.every(finite)) return null
    return { ...m, points: m.points.slice(0, MAX_PEN_POINTS).map(clampPt) }
  }
  if (!finite(m.a) || !finite(m.b)) return null
  return { ...m, a: clampPt(m.a), b: clampPt(m.b) }
}

export type MarkKind = Mark['kind']
