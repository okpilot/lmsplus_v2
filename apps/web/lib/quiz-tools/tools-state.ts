import { clipSegment } from '@/lib/quiz-tools/mark-path'
import { normaliseDividers, normalisePlotter } from './chart-tools'
import {
  addMark,
  clearMarks,
  eraseMarks,
  type FigureMarks,
  MAX_PEN_POINTS,
  type Mark,
  type MarkColour,
  type MarkHistory,
  type NewMark,
  type Pt,
  redoMark,
  sanitiseMark,
  undoMark,
} from './figure-marks'
import {
  clampView,
  FC_FACE_FLOOR,
  FC_FIT,
  FC_SIZE_MAX,
  type FcView,
} from './flight-computer/fc-view'
import type { ToolChoice } from './ink'

export type ToolId = 'calculator' | 'flightComputer' | 'plotter' | 'dividers'
export type WindowToolId = 'calculator' | 'flightComputer'
export type FcSide = 'calculator' | 'wind'
export type FcDisc =
  | 'calc-rear'
  | 'calc-inner'
  | 'calc-cursor'
  | 'wind-rear'
  | 'wind-inner'
  | 'wind-overlay'

export const PENCIL_BOUND = 0.5
export const MAX_MARKS_PER_FIGURE = 500

export interface InkState {
  shape: ToolChoice
  colour: MarkColour
}

type PencilBase = { id: number; side: FcSide; layer: FcDisc | 'fixed' }
/** Coordinates in the disc frame, centred, -PENCIL_BOUND..PENCIL_BOUND. */
export type PencilMark =
  | (PencilBase & { kind: 'dot'; x: number; y: number })
  | (PencilBase & { kind: 'line'; x1: number; y1: number; x2: number; y2: number })
  | (PencilBase & { kind: 'path'; pts: [number, number][] })

export type NewPencilMark = PencilMark extends infer M
  ? M extends PencilMark
    ? Omit<M, 'id'>
    : never
  : never

export interface PlotterPose {
  x: number
  y: number
  rotation: number
}
export interface DividersPose {
  x: number
  y: number
  rotation: number
  spread: number
}

export interface ToolsState {
  open: ToolId[]
  viewerOpen: boolean
  draw: boolean
  ink: InkState
  card: { minimised: boolean; open: boolean | undefined; pos: Pt | undefined }
  windows: Partial<Record<WindowToolId, Pt>>
  calculator: unknown
  flightComputer: {
    side: FcSide
    rotations: Partial<Record<FcDisc, number>>
    /** Marks and undo history of each side; Undo, Redo and Clear act on the visible side. */
    pencil: Record<FcSide, MarkHistory<PencilMark>>
    /** Face px; undefined = default size. */
    size: number | undefined
    view: FcView
  }
  plotter: PlotterPose | undefined
  dividers: DividersPose | undefined
  figures: Record<string, FigureMarks>
  nextId: number
}

export const initialToolsState: ToolsState = {
  open: [],
  viewerOpen: false,
  draw: false,
  ink: { shape: 'pen', colour: 'red' },
  card: { minimised: false, open: undefined, pos: undefined },
  windows: {},
  calculator: undefined,
  flightComputer: {
    side: 'wind',
    rotations: {},
    pencil: {
      wind: { marks: [], past: [], future: [] },
      calculator: { marks: [], past: [], future: [] },
    },
    size: undefined,
    view: FC_FIT,
  },
  plotter: undefined,
  dividers: undefined,
  figures: {},
  nextId: 1,
}

export type ToolsAction =
  | { type: 'tool/open'; tool: ToolId }
  | { type: 'tool/focus'; tool: ToolId }
  | { type: 'tool/close'; tool: ToolId }
  | { type: 'viewer/open' }
  | { type: 'viewer/close' }
  | { type: 'draw/set'; on: boolean }
  | { type: 'ink/set'; shape?: ToolChoice; colour?: MarkColour }
  | { type: 'card/set'; minimised?: boolean; open?: boolean }
  | { type: 'card/move'; pos: Pt }
  | { type: 'window/move'; tool: WindowToolId; pos: Pt }
  | { type: 'calculator/set'; value: unknown }
  | { type: 'fc/side'; side: FcSide }
  | { type: 'fc/rotate'; disc: FcDisc; angle: number }
  | { type: 'fc/pencil-add'; mark: NewPencilMark }
  | { type: 'fc/pencil-clear' }
  | { type: 'fc/undo' }
  | { type: 'fc/redo' }
  | { type: 'fc/size'; size: number }
  | { type: 'fc/view'; view: FcView }
  | { type: 'plotter/set'; pose: PlotterPose }
  | { type: 'dividers/set'; pose: DividersPose }
  | { type: 'marks/add'; questionId: string; mark: NewMark }
  | { type: 'marks/undo'; questionId: string }
  | { type: 'marks/redo'; questionId: string }
  | { type: 'marks/clear'; questionId: string }
  | { type: 'marks/erase'; questionId: string; ids: readonly number[] }

const finitePt = (p: Pt): boolean =>
  p != null && typeof p === 'object' && Number.isFinite(p.x) && Number.isFinite(p.y)

function toFront(s: ToolsState, tool: ToolId): ToolsState {
  return { ...s, open: [...s.open.filter((t) => t !== tool), tool] }
}

function setFigure(s: ToolsState, questionId: string, next: FigureMarks | undefined): ToolsState {
  if (next === s.figures[questionId]) return s
  if (!next) return s
  return { ...s, figures: { ...s.figures, [questionId]: next } }
}

function addFigureMark(s: ToolsState, questionId: string, mark: NewMark): ToolsState {
  if ((s.figures[questionId]?.marks.length ?? 0) >= MAX_MARKS_PER_FIGURE) return s
  const clean = sanitiseMark({ ...mark, id: s.nextId } as Mark)
  if (!clean) return s
  return {
    ...setFigure(s, questionId, addMark(s.figures[questionId], clean)),
    nextId: s.nextId + 1,
  }
}

function clearFigure(s: ToolsState, questionId: string): ToolsState {
  return setFigure(s, questionId, clearMarks(s.figures[questionId]))
}

const clampPencil = (n: number): number => Math.max(-PENCIL_BOUND, Math.min(PENCIL_BOUND, n))

function sanitisePencil(mark: NewPencilMark): NewPencilMark | undefined {
  switch (mark.kind) {
    case 'dot':
      if (!Number.isFinite(mark.x) || !Number.isFinite(mark.y)) return undefined
      return { ...mark, x: clampPencil(mark.x), y: clampPencil(mark.y) }
    case 'line':
      if (![mark.x1, mark.y1, mark.x2, mark.y2].every(Number.isFinite)) return undefined
      if ([mark.x1, mark.y1, mark.x2, mark.y2].every((n) => Math.abs(n) <= PENCIL_BOUND))
        return mark
      {
        const x1 = clampPencil(mark.x1)
        const y1 = clampPencil(mark.y1)
        const end = clipSegment(
          { x: x1 + PENCIL_BOUND, y: y1 + PENCIL_BOUND },
          { x: mark.x2 + PENCIL_BOUND, y: mark.y2 + PENCIL_BOUND },
        )
        return { ...mark, x1, y1, x2: end.x - PENCIL_BOUND, y2: end.y - PENCIL_BOUND }
      }
    case 'path': {
      if (
        !Array.isArray(mark.pts) ||
        mark.pts.length < 1 ||
        !mark.pts.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))
      )
        return undefined
      const pts = mark.pts.slice(0, MAX_PEN_POINTS)
      return { ...mark, pts: pts.map(([x, y]) => [clampPencil(x), clampPencil(y)]) }
    }
    default:
      return undefined
  }
}

function addPencil(s: ToolsState, raw: NewPencilMark): ToolsState {
  const mark = sanitisePencil(raw)
  if (!mark) return s
  const history = s.flightComputer.pencil[mark.side]
  if (history.marks.length >= MAX_MARKS_PER_FIGURE) return s
  const next = addMark(history, { ...mark, id: s.nextId } as PencilMark)
  return {
    ...setPencil(s, mark.side, next),
    nextId: s.nextId + 1,
  }
}

function setPencil(
  s: ToolsState,
  side: FcSide,
  history: MarkHistory<PencilMark> | undefined,
): ToolsState {
  if (!history || history === s.flightComputer.pencil[side]) return s
  return setFc(s, { pencil: { ...s.flightComputer.pencil, [side]: history } })
}

/** The history of the visible side. */
const visiblePencil = (s: ToolsState): MarkHistory<PencilMark> =>
  s.flightComputer.pencil[s.flightComputer.side]

function setFc(s: ToolsState, patch: Partial<ToolsState['flightComputer']>): ToolsState {
  return { ...s, flightComputer: { ...s.flightComputer, ...patch } }
}

function reduceTools(s: ToolsState, a: ToolsAction): ToolsState | undefined {
  switch (a.type) {
    case 'tool/open':
      return toFront(s, a.tool)
    case 'tool/focus':
      return s.open.includes(a.tool) && s.open.at(-1) !== a.tool ? toFront(s, a.tool) : s
    case 'tool/close':
      return s.open.includes(a.tool) ? { ...s, open: s.open.filter((t) => t !== a.tool) } : s
    case 'viewer/open':
      return { ...s, viewerOpen: true }
    case 'viewer/close':
      return { ...s, viewerOpen: false, draw: false }
    case 'draw/set':
      return s.viewerOpen ? { ...s, draw: a.on } : s
    case 'ink/set':
      return { ...s, ink: { shape: a.shape ?? s.ink.shape, colour: a.colour ?? s.ink.colour } }
    case 'card/set':
      return {
        ...s,
        card: {
          ...s.card,
          minimised: a.minimised ?? s.card.minimised,
          open: a.open ?? s.card.open,
        },
      }
    case 'card/move':
      if (!finitePt(a.pos)) return s
      return { ...s, card: { ...s.card, pos: a.pos } }
    case 'window/move':
      if (!finitePt(a.pos)) return s
      return { ...s, windows: { ...s.windows, [a.tool]: a.pos } }
    case 'calculator/set':
      return { ...s, calculator: a.value }
    default:
      return undefined
  }
}

function reduceTrays(s: ToolsState, a: ToolsAction): ToolsState | undefined {
  switch (a.type) {
    case 'fc/side':
      return { ...s, flightComputer: { ...s.flightComputer, side: a.side } }
    case 'fc/rotate':
      if (!Number.isFinite(a.angle)) return s
      return {
        ...s,
        flightComputer: {
          ...s.flightComputer,
          rotations: { ...s.flightComputer.rotations, [a.disc]: a.angle },
        },
      }
    case 'fc/pencil-add':
      return addPencil(s, a.mark)
    case 'fc/pencil-clear':
      return setPencil(s, s.flightComputer.side, clearMarks(visiblePencil(s)))
    case 'fc/undo':
      return setPencil(s, s.flightComputer.side, undoMark(visiblePencil(s)))
    case 'fc/redo':
      return setPencil(s, s.flightComputer.side, redoMark(visiblePencil(s)))
    case 'fc/size':
      if (!Number.isFinite(a.size)) return s
      return setFc(s, { size: Math.min(FC_SIZE_MAX, Math.max(FC_FACE_FLOOR, a.size)) })
    case 'fc/view':
      if (![a.view.z, a.view.fx, a.view.fy].every(Number.isFinite)) return s
      return setFc(s, { view: clampView(a.view) })
    case 'plotter/set': {
      const plotter = normalisePlotter(a.pose)
      return plotter ? { ...s, plotter } : s
    }
    case 'dividers/set': {
      const dividers = normaliseDividers(a.pose)
      return dividers ? { ...s, dividers } : s
    }
    default:
      return undefined
  }
}

export function toolsReducer(s: ToolsState, a: ToolsAction): ToolsState {
  const base = reduceTools(s, a) ?? reduceTrays(s, a)
  if (base) return base
  switch (a.type) {
    case 'marks/add':
      return addFigureMark(s, a.questionId, a.mark)
    case 'marks/undo':
      return setFigure(s, a.questionId, undoMark(s.figures[a.questionId]))
    case 'marks/redo':
      return setFigure(s, a.questionId, redoMark(s.figures[a.questionId]))
    case 'marks/clear':
      return clearFigure(s, a.questionId)
    case 'marks/erase':
      return setFigure(s, a.questionId, eraseMarks(s.figures[a.questionId], a.ids))
    default:
      return s
  }
}
