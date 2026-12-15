import { describe, expect, it } from 'vitest'
import { FC_FIT } from './flight-computer/fc-view'
import {
  initialToolsState,
  type ToolId,
  type ToolsAction,
  type ToolsState,
  toolsReducer,
} from './tools-state'

const run = (s: ToolsState, ...as: ToolsAction[]) => as.reduce(toolsReducer, s)
const open = (...tools: ToolId[]): ToolsState => ({ ...initialToolsState, open: tools })
const seg = { colour: 'red', kind: 'line', a: { x: 0.1, y: 0.1 }, b: { x: 0.9, y: 0.9 } } as const

describe('initialToolsState', () => {
  it('starts with everything closed and empty', () => {
    expect(initialToolsState).toEqual({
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
    })
  })
})

describe('tool open, focus, close', () => {
  it('opens a closed tool at the front', () => {
    expect(run(open('plotter'), { type: 'tool/open', tool: 'dividers' }).open).toEqual([
      'plotter',
      'dividers',
    ])
  })

  it('moves an already-open tool to the front without duplicating it', () => {
    const s = run(open('plotter', 'dividers', 'calculator'), { type: 'tool/open', tool: 'plotter' })
    expect(s.open).toEqual(['dividers', 'calculator', 'plotter'])
  })

  it('focus moves an open tool to the front', () => {
    expect(run(open('plotter', 'dividers'), { type: 'tool/focus', tool: 'plotter' }).open).toEqual([
      'dividers',
      'plotter',
    ])
  })

  it('focus and close on an absent tool return the same state', () => {
    const s = open('plotter')
    expect(toolsReducer(s, { type: 'tool/focus', tool: 'dividers' })).toBe(s)
    expect(toolsReducer(s, { type: 'tool/close', tool: 'dividers' })).toBe(s)
  })

  it('close removes the tool and keeps the order of the others', () => {
    expect(
      run(open('plotter', 'dividers', 'calculator'), { type: 'tool/close', tool: 'dividers' }).open,
    ).toEqual(['plotter', 'calculator'])
  })

  it('keeps poses and tool state across close and reopen', () => {
    const calc = { display: '42' }
    const s = run(
      initialToolsState,
      { type: 'tool/open', tool: 'calculator' },
      { type: 'tool/open', tool: 'flightComputer' },
      { type: 'tool/open', tool: 'plotter' },
      { type: 'tool/open', tool: 'dividers' },
      { type: 'window/move', tool: 'calculator', pos: { x: 5, y: 6 } },
      { type: 'plotter/set', pose: { x: 1, y: 2, rotation: 3 } },
      { type: 'dividers/set', pose: { x: 4, y: 5, rotation: 6, spread: 7 } },
      { type: 'calculator/set', value: calc },
      { type: 'fc/rotate', disc: 'calc-inner', angle: 33 },
    )
    const after = run(
      s,
      { type: 'tool/close', tool: 'calculator' },
      { type: 'tool/close', tool: 'flightComputer' },
      { type: 'tool/close', tool: 'plotter' },
      { type: 'tool/close', tool: 'dividers' },
      { type: 'tool/open', tool: 'calculator' },
    )
    expect(after.windows).toEqual({ calculator: { x: 5, y: 6 } })
    expect(after.plotter).toEqual({ x: 1, y: 2, rotation: 3 })
    expect(after.dividers).toEqual({ x: 4, y: 5, rotation: 6, spread: 7 })
    expect(after.calculator).toBe(calc)
    expect(after.flightComputer.rotations).toEqual({ 'calc-inner': 33 })
  })
})

describe('viewer and draw', () => {
  it('viewer/open sets viewerOpen', () => {
    expect(toolsReducer(initialToolsState, { type: 'viewer/open' }).viewerOpen).toBe(true)
  })

  it('viewer/close clears viewerOpen and draw and leaves card, open and figures alone', () => {
    const s = run(
      open('plotter'),
      { type: 'card/set', minimised: true },
      { type: 'marks/add', questionId: 'q', mark: seg },
      { type: 'viewer/open' },
      { type: 'draw/set', on: true },
    )
    expect(s.draw).toBe(true)
    const closed = toolsReducer(s, { type: 'viewer/close' })
    expect(closed.viewerOpen).toBe(false)
    expect(closed.draw).toBe(false)
    expect(closed.card).toBe(s.card)
    expect(closed.open).toBe(s.open)
    expect(closed.figures).toBe(s.figures)
  })

  it('draw/set is ignored while the viewer is closed and toggles while it is open', () => {
    expect(toolsReducer(initialToolsState, { type: 'draw/set', on: true })).toBe(initialToolsState)
    const v = toolsReducer(initialToolsState, { type: 'viewer/open' })
    const on = toolsReducer(v, { type: 'draw/set', on: true })
    expect(on.draw).toBe(true)
    expect(toolsReducer(on, { type: 'draw/set', on: false }).draw).toBe(false)
  })
})

describe('card and window placement', () => {
  it('card/set merges minimised and open independently and starts with open undefined', () => {
    expect(initialToolsState.card.open).toBeUndefined()
    expect('optionsShown' in initialToolsState.card).toBe(false)
    const a = toolsReducer(initialToolsState, { type: 'card/set', minimised: true })
    expect(a.card).toEqual({ minimised: true, open: undefined, pos: undefined })
    const b = toolsReducer(a, { type: 'card/set', open: false })
    expect(b.card).toEqual({ minimised: true, open: false, pos: undefined })
  })

  it('card/move sets the card position', () => {
    expect(
      toolsReducer(initialToolsState, { type: 'card/move', pos: { x: 3, y: 4 } }).card.pos,
    ).toEqual({
      x: 3,
      y: 4,
    })
  })

  it('window/move sets one tool and leaves the other untouched', () => {
    const s = run(
      initialToolsState,
      { type: 'window/move', tool: 'calculator', pos: { x: 1, y: 2 } },
      { type: 'window/move', tool: 'flightComputer', pos: { x: 9, y: 8 } },
      { type: 'window/move', tool: 'calculator', pos: { x: 5, y: 5 } },
    )
    expect(s.windows).toEqual({ calculator: { x: 5, y: 5 }, flightComputer: { x: 9, y: 8 } })
  })
})

describe('calculator slot', () => {
  it('stores the value by reference', () => {
    const value = { anything: [1, 2] }
    expect(toolsReducer(initialToolsState, { type: 'calculator/set', value }).calculator).toBe(
      value,
    )
  })
})

describe('flight computer and poses', () => {
  it('stores side and per-disc rotation as given', () => {
    const s = run(
      initialToolsState,
      { type: 'fc/side', side: 'calculator' },
      { type: 'fc/rotate', disc: 'calc-rear', angle: 400 },
      { type: 'fc/rotate', disc: 'wind-inner', angle: -20 },
    )
    expect(s.flightComputer.side).toBe('calculator')
    expect(s.flightComputer.rotations).toEqual({ 'calc-rear': 400, 'wind-inner': -20 })
  })

  it('assigns unique pencil ids from nextId and clears all pencil marks', () => {
    const s = run(
      initialToolsState,
      {
        type: 'fc/pencil-add',
        mark: { side: 'wind', layer: 'fixed', kind: 'dot', x: 0.1, y: 0.2 },
      },
      {
        type: 'fc/pencil-add',
        mark: {
          side: 'calculator',
          layer: 'calc-inner',
          kind: 'path',
          pts: [
            [0, 0],
            [0.1, 0.1],
          ],
        },
      },
    )
    expect(
      [...s.flightComputer.pencil.wind.marks, ...s.flightComputer.pencil.calculator.marks].map(
        (p) => p.id,
      ),
    ).toEqual([1, 2])
    expect(s.nextId).toBe(3)
    const cleared = toolsReducer(toolsReducer(s, { type: 'fc/pencil-clear' }), {
      type: 'fc/side',
      side: 'calculator',
    })
    expect(
      [
        ...cleared.flightComputer.pencil.wind.marks,
        ...toolsReducer(cleared, { type: 'fc/pencil-clear' }).flightComputer.pencil.calculator
          .marks,
      ].length,
    ).toBe(0)
  })

  it('stores plotter and dividers poses', () => {
    const s = run(
      initialToolsState,
      { type: 'plotter/set', pose: { x: 1, y: 2, rotation: 30 } },
      { type: 'dividers/set', pose: { x: 3, y: 4, rotation: 5, spread: 2 } },
    )
    expect(s.plotter).toEqual({ x: 1, y: 2, rotation: 30 })
    expect(s.dividers).toEqual({ x: 3, y: 4, rotation: 5, spread: 2 })
  })
})

describe('figure marks', () => {
  it('adds marks in order with unique ids across questions, clearing redo and sanitising', () => {
    const s = run(
      initialToolsState,
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/add', questionId: 'B', mark: seg },
      { type: 'marks/add', questionId: 'A', mark: { ...seg, a: { x: -4, y: 0.5 } } },
    )
    const a = s.figures.A!.marks
    expect(a.map((m) => m.id)).toEqual([1, 3])
    expect(s.figures.B!.marks.map((m) => m.id)).toEqual([2])
    expect(a[1]).toEqual({
      id: 3,
      colour: 'red',
      kind: 'line',
      a: { x: 0, y: 0.5 },
      b: { x: 0.9, y: 0.9 },
    })
  })

  it('clears redo when a new mark is added', () => {
    const s = run(
      initialToolsState,
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/undo', questionId: 'A' },
    )
    expect(s.figures.A!.future.length).toBe(1)
    expect(
      toolsReducer(s, { type: 'marks/add', questionId: 'A', mark: seg }).figures.A!.future,
    ).toEqual([])
  })

  it('drops a non-finite mark and an empty pen mark without changing state', () => {
    expect(
      toolsReducer(initialToolsState, {
        type: 'marks/add',
        questionId: 'A',
        mark: { ...seg, b: { x: Number.NaN, y: 0 } },
      }),
    ).toBe(initialToolsState)
    expect(
      toolsReducer(initialToolsState, {
        type: 'marks/add',
        questionId: 'A',
        mark: { colour: 'blue', kind: 'pen', points: [] },
      }),
    ).toBe(initialToolsState)
  })

  it('undo moves the last mark to redo and redo restores it', () => {
    const added = run(
      initialToolsState,
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/add', questionId: 'A', mark: seg },
    )
    const undone = toolsReducer(added, { type: 'marks/undo', questionId: 'A' })
    expect(undone.figures.A!.marks.map((m) => m.id)).toEqual([1])
    expect(undone.figures.A!.future.map((step) => step.map((m) => m.id))).toEqual([[1, 2]])
    const redone = toolsReducer(undone, { type: 'marks/redo', questionId: 'A' })
    expect(redone.figures.A).toEqual(added.figures.A)
  })

  it('undo and redo on an unknown or empty question return the same state and add no key', () => {
    const s = toolsReducer(initialToolsState, { type: 'marks/add', questionId: 'A', mark: seg })
    expect(toolsReducer(s, { type: 'marks/undo', questionId: 'ghost' })).toBe(s)
    expect(toolsReducer(s, { type: 'marks/redo', questionId: 'ghost' })).toBe(s)
    expect(toolsReducer(s, { type: 'marks/redo', questionId: 'A' })).toBe(s)
    expect(Object.keys(s.figures)).toEqual(['A'])
  })

  it('leaves another question reference-identical when drawing, undoing or clearing', () => {
    const base = run(
      initialToolsState,
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/add', questionId: 'B', mark: seg },
    )
    const a = base.figures.A
    expect(a).toBeTruthy()
    const afterAll = run(
      base,
      { type: 'marks/add', questionId: 'B', mark: seg },
      { type: 'marks/undo', questionId: 'B' },
      { type: 'marks/clear', questionId: 'B' },
    )
    expect(afterAll.figures.A).toBe(a)
  })

  it('clear empties the marks and the redo steps of that question only', () => {
    const s = run(
      initialToolsState,
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/undo', questionId: 'A' },
      { type: 'marks/add', questionId: 'B', mark: seg },
      { type: 'marks/clear', questionId: 'A' },
    )
    expect(s.figures.A!.marks).toEqual([])
    expect(s.figures.A!.future).toEqual([])
    expect(s.figures.B!.marks.length).toBe(1)
  })

  it('clear on a figure with no marks is a no-op even when redo steps remain', () => {
    const s = run(
      initialToolsState,
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/undo', questionId: 'A' },
    )
    expect(s.figures.A!.future).toHaveLength(1)
    expect(toolsReducer(s, { type: 'marks/clear', questionId: 'A' })).toBe(s)
  })

  it('undo after clear restores every cleared mark with the same ids in the same order', () => {
    const drawn = run(
      initialToolsState,
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/add', questionId: 'A', mark: { ...seg, colour: 'blue' } },
      { type: 'marks/add', questionId: 'A', mark: { ...seg, colour: 'green' } },
    )
    const cleared = toolsReducer(drawn, { type: 'marks/clear', questionId: 'A' })
    expect(cleared.figures.A!.marks).toEqual([])
    const restored = toolsReducer(cleared, { type: 'marks/undo', questionId: 'A' })
    expect(restored.figures.A!.marks).toEqual(drawn.figures.A!.marks)
    expect(restored.figures.A!.marks.map((m) => m.id)).toEqual([1, 2, 3])
  })

  it('redo after undoing a clear clears the marks again', () => {
    const s = run(
      initialToolsState,
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/clear', questionId: 'A' },
      { type: 'marks/undo', questionId: 'A' },
    )
    expect(s.figures.A!.marks).toHaveLength(2)
    expect(toolsReducer(s, { type: 'marks/redo', questionId: 'A' }).figures.A!.marks).toEqual([])
  })

  it('a new mark after clear drops the redo step', () => {
    const s = run(
      initialToolsState,
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/clear', questionId: 'A' },
      { type: 'marks/undo', questionId: 'A' },
      { type: 'marks/clear', questionId: 'A' },
    )
    const next = toolsReducer(s, { type: 'marks/add', questionId: 'A', mark: seg })
    expect(next.figures.A!.future).toEqual([])
    expect(toolsReducer(next, { type: 'marks/redo', questionId: 'A' })).toBe(next)
  })

  it('undo can step back through a clear and then through earlier marks', () => {
    const s = run(
      initialToolsState,
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/clear', questionId: 'A' },
      { type: 'marks/undo', questionId: 'A' },
      { type: 'marks/undo', questionId: 'A' },
    )
    expect(s.figures.A!.marks.map((m) => m.id)).toEqual([1])
  })

  it('clear on an unknown or already-empty question returns the same state', () => {
    const s = run(
      initialToolsState,
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/clear', questionId: 'A' },
    )
    expect(toolsReducer(s, { type: 'marks/clear', questionId: 'A' })).toBe(s)
    expect(toolsReducer(s, { type: 'marks/clear', questionId: 'ghost' })).toBe(s)
    expect(Object.keys(s.figures)).toEqual(['A'])
  })
})

describe('reducer invariants', () => {
  it('keeps open free of duplicates and figures keyed only by dispatched question ids', () => {
    const tools: ToolId[] = ['calculator', 'flightComputer', 'plotter', 'dividers']
    const qs = ['q1', 'q2', 'q3']
    let seed = 0x9e3779b9
    const next = () => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const rnd = (n: number) => Math.floor(next() * n)
    const seen = new Set<string>()
    let s = initialToolsState
    const used = new Set<string>()
    for (let i = 0; i < 500; i++) {
      const t = tools[rnd(4)]!
      const q = qs[rnd(3)]!
      const choices: ToolsAction[] = [
        { type: 'tool/open', tool: t },
        { type: 'tool/focus', tool: t },
        { type: 'tool/close', tool: t },
        { type: 'card/move', pos: { x: rnd(100), y: rnd(100) } },
        { type: 'marks/add', questionId: q, mark: seg },
        { type: 'marks/undo', questionId: q },
        { type: 'marks/redo', questionId: q },
        { type: 'marks/clear', questionId: q },
      ]
      const a = choices[rnd(choices.length)]!
      seen.add(a.type)
      if (a.type === 'marks/add') used.add(a.questionId)
      s = toolsReducer(s, a)
      expect(new Set(s.open).size).toBe(s.open.length)
    }
    expect([...seen].sort()).toEqual([
      'card/move',
      'marks/add',
      'marks/clear',
      'marks/redo',
      'marks/undo',
      'tool/close',
      'tool/focus',
      'tool/open',
    ])
    expect(used.size).toBeGreaterThan(0)
    expect(Object.keys(s.figures).sort()).toEqual([...used].sort())
  }, 30_000)
})

describe('pencil mark sanitising', () => {
  const base = { side: 'wind', layer: 'fixed' } as const
  const add = (mark: Parameters<typeof toolsReducer>[1] extends infer A ? A : never) =>
    toolsReducer(initialToolsState, mark)
  const pencil = (mark: Extract<ToolsAction, { type: 'fc/pencil-add' }>['mark']) =>
    add({ type: 'fc/pencil-add', mark })

  it('drops a dot with a non-finite coordinate and keeps nextId', () => {
    const s = pencil({ ...base, kind: 'dot', x: Number.NaN, y: 0 })
    expect(s).toBe(initialToolsState)
    expect(s.nextId).toBe(1)
  })

  it('drops a line with a non-finite coordinate and keeps nextId', () => {
    const s = pencil({ ...base, kind: 'line', x1: 0, y1: 0, x2: Number.POSITIVE_INFINITY, y2: 0 })
    expect(s).toBe(initialToolsState)
    expect(s.nextId).toBe(1)
  })

  it('keeps at most 2000 points of a longer path', () => {
    const pts: [number, number][] = Array.from({ length: 5000 }, (_, i) => [i / 5000, 0.5])
    const s = pencil({ ...base, kind: 'path', pts })
    const m = s.flightComputer.pencil.wind.marks.at(-1)
    expect(m).toBeDefined()
    if (m?.kind !== 'path') throw new Error('expected a path mark')
    expect(m.pts).toHaveLength(2000)
  })

  it('ignores a path with null pts without throwing', () => {
    const s = pencil({ ...base, kind: 'path', pts: null as unknown as [number, number][] })
    expect(s).toBe(initialToolsState)
  })

  it('ignores a null card or window position without throwing', () => {
    const nul = null as unknown as { x: number; y: number }
    expect(toolsReducer(initialToolsState, { type: 'card/move', pos: nul })).toBe(initialToolsState)
    expect(
      toolsReducer(initialToolsState, { type: 'window/move', tool: 'calculator', pos: nul }),
    ).toBe(initialToolsState)
  })

  it('drops a path with no points', () => {
    const s = pencil({ ...base, kind: 'path', pts: [] })
    expect(s).toBe(initialToolsState)
    expect(s.nextId).toBe(1)
  })

  it.each([
    ['a one-number point', [[0.1]]],
    ['an empty point', [[]]],
    ['a three-number point', [[1, 2, 3]]],
  ])('drops the whole path when it contains %s', (_name, pts) => {
    const s = pencil({ ...base, kind: 'path', pts: pts as unknown as [number, number][] })
    expect(s).toBe(initialToolsState)
    expect(s.nextId).toBe(1)
  })

  it.each([
    ['a null point', [null]],
    ['a point holding null', [[null]]],
  ])('drops a path with %s without throwing', (_name, pts) => {
    const s = pencil({ ...base, kind: 'path', pts: pts as unknown as [number, number][] })
    expect(s).toBe(initialToolsState)
  })

  it('keeps a path of valid two-number points', () => {
    const s = pencil({
      ...base,
      kind: 'path',
      pts: [
        [1, 2],
        [3, 4],
      ],
    })
    const m = s.flightComputer.pencil.wind.marks.at(-1)
    if (m?.kind !== 'path') throw new Error('expected a path mark')
    expect(m.pts).toHaveLength(2)
  })

  it('drops a path containing a non-finite point', () => {
    const s = pencil({
      ...base,
      kind: 'path',
      pts: [
        [Number.NaN, 0],
        [0.1, 0.1],
      ],
    })
    expect(s).toBe(initialToolsState)
  })

  it('drops a longer path whose non-finite point lies beyond the 2000-point cap', () => {
    const pts: [number, number][] = Array.from({ length: 5000 }, (_, i) => [i / 10000, 0.1])
    pts[4000] = [Number.NaN, 0.1]
    const s = pencil({ ...base, kind: 'path', pts })
    expect(s).toBe(initialToolsState)
    expect(s.nextId).toBe(1)
  })

  it('clamps dot, line and path coordinates to -0.5..0.5', () => {
    const dot = pencil({ ...base, kind: 'dot', x: 0.9, y: -0.9 })
    const line = pencil({ ...base, kind: 'line', x1: -2, y1: 0.1, x2: 0.7, y2: -0.6 })
    const path = pencil({
      ...base,
      kind: 'path',
      pts: [
        [0.8, 0.2],
        [-0.9, -0.1],
      ],
    })
    expect(dot.flightComputer.pencil.wind.marks).toEqual([
      { ...base, id: 1, kind: 'dot', x: 0.5, y: -0.5 },
    ])
    const [lineMark] = line.flightComputer.pencil.wind.marks
    if (lineMark?.kind !== 'line') throw new Error('expected a line mark')
    expect([lineMark.x1, lineMark.y1, lineMark.x2]).toEqual([-0.5, 0.1, 0.5])
    expect(lineMark.y2).toBeCloseTo(-29 / 60, 9)
    expect(path.flightComputer.pencil.wind.marks).toEqual([
      {
        ...base,
        id: 1,
        kind: 'path',
        pts: [
          [0.5, 0.2],
          [-0.5, -0.1],
        ],
      },
    ])
  })

  const storedLine = (x1: number, y1: number, x2: number, y2: number) => {
    const m = pencil({ ...base, kind: 'line', x1, y1, x2, y2 }).flightComputer.pencil.wind.marks.at(
      -1,
    )
    if (m?.kind !== 'line') throw new Error('expected a line mark')
    return m
  }

  it('keeps the angle of a line whose end lies past the right edge', () => {
    const m = storedLine(0, 0, 1, 0.25)
    expect([m.x1, m.y1]).toEqual([0, 0])
    expect(m.x2).toBeCloseTo(0.5, 9)
    expect(m.y2).toBeCloseTo(0.125, 9)
  })

  it('keeps the angle of a line whose end lies past the lower-left corner', () => {
    const m = storedLine(0, 0, -1, -0.5)
    expect([m.x1, m.y1]).toEqual([0, 0])
    expect(m.x2).toBeCloseTo(-0.5, 9)
    expect(m.y2).toBeCloseTo(-0.25, 9)
  })

  it('stores a line inside the bound with exactly its own values', () => {
    expect(storedLine(0.1, 0.2, -0.3, 0.45)).toEqual({
      ...base,
      id: 1,
      kind: 'line',
      x1: 0.1,
      y1: 0.2,
      x2: -0.3,
      y2: 0.45,
    })
  })

  it('moves a start outside the bound to the edge and keeps an inside end', () => {
    const m = storedLine(0.75, 0, 0, 0)
    expect([m.x1, m.y1, m.x2, m.y2]).toEqual([0.5, 0, 0, 0])
  })

  it('keeps the angle of a line with both ends outside the bound', () => {
    const m = storedLine(-1, 0.2, 1, 0.4)
    expect(m.x1).toBeCloseTo(-0.5, 9)
    expect(m.y1).toBeCloseTo(0.2, 9)
    expect(m.x2).toBeCloseTo(0.5, 9)
    expect(m.y2).toBeCloseTo(1 / 3, 9)
  })
})

describe('non-finite numbers in poses and placement', () => {
  const NaN_ = Number.NaN
  const Inf = Number.POSITIVE_INFINITY
  const s = initialToolsState
  const pose = { x: 1, y: 2, rotation: 3 }
  const dpose = { x: 1, y: 2, rotation: 3, spread: 4 }

  it.each<[string, ToolsAction]>([
    ['fc/rotate NaN angle', { type: 'fc/rotate', disc: 'wind-inner', angle: NaN_ }],
    ['plotter NaN rotation', { type: 'plotter/set', pose: { ...pose, rotation: NaN_ } }],
    ['plotter -Infinity x', { type: 'plotter/set', pose: { ...pose, x: -Inf } }],
    ['dividers Infinity spread', { type: 'dividers/set', pose: { ...dpose, spread: Inf } }],
    ['dividers NaN y', { type: 'dividers/set', pose: { ...dpose, y: NaN_ } }],
    ['card/move NaN x', { type: 'card/move', pos: { x: NaN_, y: 0 } }],
    ['window/move Infinity y', { type: 'window/move', tool: 'calculator', pos: { x: 0, y: Inf } }],
  ])('ignores %s and returns the same state', (_name, action) => {
    expect(toolsReducer(s, action)).toBe(s)
  })

  it('window/move with a non-finite position creates no windows entry', () => {
    const out = toolsReducer(s, {
      type: 'window/move',
      tool: 'flightComputer',
      pos: { x: NaN_, y: 1 },
    })
    expect(Object.keys(out.windows)).toEqual([])
  })
})

describe('ink and figure marks (annotation)', () => {
  const viewer = (): ToolsState => run(initialToolsState, { type: 'viewer/open' })

  it('starts with the red pen', () => {
    expect(initialToolsState.ink).toEqual({
      shape: 'pen',
      colour: 'red',
    })
  })

  it('sets the shape and the colour independently', () => {
    const s = run(viewer(), { type: 'ink/set', shape: 'rect' }, { type: 'ink/set', colour: 'blue' })
    expect(s.ink).toEqual({ shape: 'rect', colour: 'blue' })
  })

  it('keeps ink and every figure mark when the viewer closes', () => {
    const s = run(
      viewer(),
      { type: 'ink/set', colour: 'green' },
      { type: 'marks/add', questionId: 'q1', mark: seg },
      { type: 'viewer/close' },
    )
    expect(s.ink.colour).toBe('green')
    expect(s.figures.q1?.marks).toHaveLength(1)
  })

  it('ignores a mark beyond 500 per figure', () => {
    let s = viewer()
    for (let i = 0; i < 500; i++) s = run(s, { type: 'marks/add', questionId: 'q1', mark: seg })
    expect(s.figures.q1?.marks).toHaveLength(500)
    const over = run(s, { type: 'marks/add', questionId: 'q1', mark: seg })
    expect(over).toBe(s)
  })
})

describe('marks/add pen cap', () => {
  it('stores 2000 points for a 10000-point pen mark', () => {
    const points = Array.from({ length: 10000 }, (_, i) => ({ x: (i % 100) / 100, y: 0.5 }))
    const s = run(initialToolsState, {
      type: 'marks/add',
      questionId: 'A',
      mark: { colour: 'red', kind: 'pen', points },
    })
    const stored = s.figures.A?.marks[0]
    expect(stored && stored.kind === 'pen' ? stored.points : null).toEqual(points.slice(0, 2000))
  })
})

describe('marks/erase', () => {
  const three = () =>
    run(
      initialToolsState,
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/add', questionId: 'A', mark: seg },
      { type: 'marks/add', questionId: 'A', mark: seg },
    )

  it('removes the ids, Undo restores them in order and Redo erases again', () => {
    const erased = toolsReducer(three(), { type: 'marks/erase', questionId: 'A', ids: [1, 3] })
    expect(erased.figures.A!.marks.map((m) => m.id)).toEqual([2])
    const undone = toolsReducer(erased, { type: 'marks/undo', questionId: 'A' })
    expect(undone.figures.A!.marks.map((m) => m.id)).toEqual([1, 2, 3])
    const redone = toolsReducer(undone, { type: 'marks/redo', questionId: 'A' })
    expect(redone.figures.A!.marks.map((m) => m.id)).toEqual([2])
  })

  it('returns the same state for unknown ids or an unknown question', () => {
    const s = three()
    expect(toolsReducer(s, { type: 'marks/erase', questionId: 'A', ids: [99] })).toBe(s)
    expect(toolsReducer(s, { type: 'marks/erase', questionId: 'ghost', ids: [1] })).toBe(s)
  })

  it('accepts the eraser as the chosen tool and keeps the colour', () => {
    const s = toolsReducer(initialToolsState, { type: 'ink/set', shape: 'eraser' })
    expect(s.ink).toEqual({ shape: 'eraser', colour: 'red' })
  })
})

describe('flight computer pencil history', () => {
  const dot = (x: number): ToolsAction => ({
    type: 'fc/pencil-add',
    mark: { side: 'wind', layer: 'fixed', kind: 'dot', x, y: 0 },
  })
  const two = () => run(initialToolsState, dot(0.1), dot(0.2))
  const xs = (s: ToolsState) =>
    s.flightComputer.pencil.wind.marks.map((m) => (m.kind === 'dot' ? m.x : Number.NaN))

  it('undo removes the last mark and keeps it for redo', () => {
    const s = run(two(), { type: 'fc/undo' })
    expect(xs(s)).toEqual([0.1])
    expect(s.flightComputer.pencil.wind.future).toHaveLength(1)
  })

  it('redo restores the undone mark', () => {
    expect(xs(run(two(), { type: 'fc/undo' }, { type: 'fc/redo' }))).toEqual([0.1, 0.2])
  })

  it('a new mark after undo discards the redo history', () => {
    const s = run(two(), { type: 'fc/undo' }, dot(0.3))
    expect(xs(s)).toEqual([0.1, 0.3])
    expect(s.flightComputer.pencil.wind.future).toEqual([])
  })

  it('clear is one undoable step', () => {
    const cleared = run(two(), { type: 'fc/pencil-clear' })
    expect(xs(cleared)).toEqual([])
    expect(xs(run(cleared, { type: 'fc/undo' }))).toEqual([0.1, 0.2])
  })

  it('undo and redo with nothing to do return the same state', () => {
    const s = two()
    expect(toolsReducer(initialToolsState, { type: 'fc/undo' })).toBe(initialToolsState)
    expect(toolsReducer(s, { type: 'fc/redo' })).toBe(s)
  })

  it('ignores a mark once 500 marks exist', () => {
    let s = initialToolsState
    for (let i = 0; i < 500; i++) s = toolsReducer(s, dot(0.1))
    expect(s.flightComputer.pencil.wind.marks).toHaveLength(500)
    expect(toolsReducer(s, dot(0.2))).toBe(s)
  })
})

describe('flight computer size and view', () => {
  it('clamps the face size to 160..4000', () => {
    const size = (n: number) =>
      run(initialToolsState, { type: 'fc/size', size: n }).flightComputer.size
    expect([size(100), size(300), size(9000)]).toEqual([160, 300, 4000])
  })

  it('keeps a face size between the floor 160 and 260 as dragged', () => {
    const size = (n: number) =>
      run(initialToolsState, { type: 'fc/size', size: n }).flightComputer.size
    expect([size(100), size(200), size(300), size(9000)]).toEqual([160, 200, 300, 4000])
  })

  it('stores a view with its zoom clamped to 1..4', () => {
    const v = run(initialToolsState, { type: 'fc/view', view: { z: 9, fx: 0, fy: 0 } })
    expect(v.flightComputer.view.z).toBe(4)
    const low = run(initialToolsState, { type: 'fc/view', view: { z: 0.2, fx: 0, fy: 0 } })
    expect(low.flightComputer.view.z).toBe(1)
  })

  it('ignores a non-finite size or view', () => {
    const sized = run(initialToolsState, { type: 'fc/size', size: 400 })
    expect(toolsReducer(sized, { type: 'fc/size', size: Number.NaN })).toBe(sized)
    const viewed = run(initialToolsState, { type: 'fc/view', view: { z: 2, fx: 0, fy: 0 } })
    expect(
      toolsReducer(viewed, {
        type: 'fc/view',
        view: { z: 2, fx: Number.POSITIVE_INFINITY, fy: 0 },
      }),
    ).toBe(viewed)
  })

  it('keeps size, view and marks when the window closes and reopens', () => {
    const s = run(
      open('flightComputer'),
      { type: 'fc/size', size: 400 },
      { type: 'fc/view', view: { z: 2, fx: 0, fy: 0 } },
      { type: 'fc/pencil-add', mark: { side: 'wind', layer: 'fixed', kind: 'dot', x: 0, y: 0 } },
    )
    const again = run(
      s,
      { type: 'tool/close', tool: 'flightComputer' },
      { type: 'tool/open', tool: 'flightComputer' },
    )
    expect(again.flightComputer).toEqual(s.flightComputer)
  })
})

describe('focus on the front window', () => {
  it('returns the same state when the tool is already in front', () => {
    const s = open('calculator', 'flightComputer')
    expect(toolsReducer(s, { type: 'tool/focus', tool: 'flightComputer' })).toBe(s)
  })
})

describe('flight computer pencil history per side', () => {
  const mark = (side: 'wind' | 'calculator', x: number): ToolsAction => ({
    type: 'fc/pencil-add',
    mark: {
      side,
      layer: side === 'wind' ? 'fixed' : 'calc-inner',
      kind: 'dot',
      x,
      y: 0,
    },
  })
  const xsOf = (s: ToolsState, side: 'wind' | 'calculator') =>
    s.flightComputer.pencil[side].marks.map((m) => (m.kind === 'dot' ? m.x : Number.NaN))

  it('undo and clear on the calculator side leave the wind marks alone', () => {
    const s = run(
      initialToolsState,
      mark('wind', 0.1),
      mark('calculator', 0.2),
      { type: 'fc/side', side: 'calculator' },
      { type: 'fc/undo' },
    )
    expect(xsOf(s, 'calculator')).toEqual([])
    expect(xsOf(s, 'wind')).toEqual([0.1])
    const cleared = run(
      initialToolsState,
      mark('wind', 0.1),
      mark('calculator', 0.2),
      { type: 'fc/side', side: 'calculator' },
      { type: 'fc/pencil-clear' },
    )
    expect(xsOf(cleared, 'wind')).toEqual([0.1])
    expect(xsOf(cleared, 'calculator')).toEqual([])
  })

  it('undo is a no-op on a side with no marks even when the other side has some', () => {
    const s = run(initialToolsState, mark('wind', 0.1), { type: 'fc/side', side: 'calculator' })
    expect(toolsReducer(s, { type: 'fc/undo' })).toBe(s)
  })

  it('a mark added to the hidden side does not enable undo on the visible side', () => {
    const s = run(initialToolsState, mark('calculator', 0.2))
    expect(s.flightComputer.pencil.wind.past).toEqual([])
    expect(toolsReducer(s, { type: 'fc/undo' })).toBe(s)
  })

  it('flipping back shows the wind marks and undo removes them', () => {
    const s = run(
      initialToolsState,
      mark('wind', 0.1),
      { type: 'fc/side', side: 'calculator' },
      { type: 'fc/side', side: 'wind' },
      { type: 'fc/undo' },
    )
    expect(xsOf(s, 'wind')).toEqual([])
    expect(s.flightComputer.pencil.wind.future).toHaveLength(1)
  })

  it('counts the 500-mark cap on each side separately', () => {
    let s = initialToolsState
    for (let i = 0; i < 500; i++) s = toolsReducer(s, mark('wind', 0.1))
    const next = toolsReducer(s, mark('calculator', 0.3))
    expect(next.flightComputer.pencil.wind.marks).toHaveLength(500)
    expect(xsOf(next, 'calculator')).toEqual([0.3])
  })
})

describe('chart tool poses', () => {
  const P = { x: 0.4, y: 0.2, rotation: 30 }
  const D = { x: 0.6, y: 0.3, rotation: 10, spread: 0.16 }

  it('stores a finite plotter pose and a finite dividers pose', () => {
    expect(run(initialToolsState, { type: 'plotter/set', pose: P }).plotter).toEqual(P)
    expect(run(initialToolsState, { type: 'dividers/set', pose: D }).dividers).toEqual(D)
  })

  it.each([
    ['NaN x', { ...P, x: Number.NaN }],
    ['infinite rotation', { ...P, rotation: Number.POSITIVE_INFINITY }],
    ['x above 10', { ...P, x: 10.5 }],
    ['y below -10', { ...P, y: -10.5 }],
  ])('rejects a plotter pose with %s', (_n, pose) => {
    expect(toolsReducer(initialToolsState, { type: 'plotter/set', pose })).toBe(initialToolsState)
  })

  it.each([
    ['NaN spread', { ...D, spread: Number.NaN }],
    ['negative spread', { ...D, spread: -0.01 }],
    ['spread above 10', { ...D, spread: 10.5 }],
    ['y above 10', { ...D, y: 11 }],
  ])('rejects a dividers pose with %s', (_n, pose) => {
    expect(toolsReducer(initialToolsState, { type: 'dividers/set', pose })).toBe(initialToolsState)
  })

  it('accepts the bounds themselves: spread 0 and spread 10', () => {
    expect(
      run(initialToolsState, { type: 'dividers/set', pose: { ...D, spread: 0 } }).dividers?.spread,
    ).toBe(0)
    expect(
      run(initialToolsState, { type: 'dividers/set', pose: { ...D, spread: 10 } }).dividers?.spread,
    ).toBe(10)
  })

  it.each([
    [370, 10],
    [-90, 270],
    [720, 0],
  ])('normalises plotter rotation %s to %s', (given, want) => {
    const s = run(initialToolsState, { type: 'plotter/set', pose: { ...P, rotation: given } })
    expect(s.plotter?.rotation).toBeCloseTo(want, 6)
  })

  it('normalises dividers rotation into [0, 360)', () => {
    const s = run(initialToolsState, { type: 'dividers/set', pose: { ...D, rotation: -45 } })
    expect(s.dividers?.rotation).toBeCloseTo(315, 6)
  })

  it('opens and closes each chart tool without touching its pose', () => {
    const posed = run(
      initialToolsState,
      { type: 'plotter/set', pose: P },
      { type: 'dividers/set', pose: D },
    )
    for (const tool of ['plotter', 'dividers'] as const) {
      const opened = toolsReducer(posed, { type: 'tool/open', tool })
      expect(opened.open).toEqual([tool])
      const closed = toolsReducer(opened, { type: 'tool/close', tool })
      expect(closed.open).toEqual([])
      expect(closed.plotter).toEqual(P)
      expect(closed.dividers).toEqual(D)
    }
  })
})
