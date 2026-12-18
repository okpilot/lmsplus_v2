import { describe, expect, it } from 'vitest'
import { emptyModel, hasUncertain, type QuestionModel, reduce } from './answer-model'

const draft = (id: string) => ({ selectedOptionId: id })
const answer = (id: string) => ({ selectedOptionId: id, responseTimeMs: 1 })
const IDLE = { changing: false, ledgerOpen: false }
const SESSION_WIDE = { reason: 'The time limit for this session has passed.', sameResult: false }
const SAME_RESULT = { reason: 'That question is not part of this session.', sameResult: true }

type Event = Record<string, unknown>

function run(events: Event[], inputs: Partial<typeof IDLE> = {}) {
  let model: QuestionModel = emptyModel()
  let effects: Record<string, unknown>[] = []
  for (const event of events) {
    const out = reduce(model, event as never, { ...IDLE, ...inputs })
    model = out.model
    effects = out.effects as Record<string, unknown>[]
  }
  return { model, effects }
}

const seedA: Event = { type: 'seed', answer: answer('a') }
const change = (id: string, seq: number): Event[] => [
  { type: 'record', answer: answer(id) },
  { type: 'sent', draft: draft(id), seq, pin: false },
]
const has = (effects: Record<string, unknown>[], key: string) => effects.some((e) => key in e)

describe('answer model — saved', () => {
  it('acknowledges the answer and shows it saved when the only send is saved', () => {
    const { model } = run([seedA, ...change('b', 1), { type: 'saved', seq: 1 }])
    expect(model.acknowledged).toEqual({ draft: draft('b'), seq: 1 })
    expect(model.saved).toBe(true)
    expect(model.sends).toEqual([])
  })

  it('stays unsaved when a send with a higher seq could still land', () => {
    const { model } = run([seedA, ...change('b', 2), ...change('c', 4), { type: 'saved', seq: 2 }])
    expect(model.acknowledged).toEqual({ draft: draft('b'), seq: 2 })
    expect(model.saved).toBe(false)
    expect(model.sends.map((s) => s.seq)).toEqual([4])
  })

  it('treats a duplicate of the same seq as the same send and settles it', () => {
    const { model } = run([
      seedA,
      ...change('b', 2),
      { type: 'thrown', seq: 2 },
      { type: 'sent', draft: draft('b'), seq: 2, pin: false },
      { type: 'saved', seq: 2 },
    ])
    expect(model.sends).toEqual([])
    expect(model.saved).toBe(true)
  })
})

describe('answer model — stale', () => {
  it('drops the lower sends without acknowledging anything or reading back', () => {
    const { model, effects } = run([seedA, ...change('b', 2), { type: 'stale', seq: 2 }])
    expect(model.sends).toEqual([])
    expect(model.acknowledged).toEqual({ draft: draft('a'), seq: 0 })
    expect(model.saved).toBe(false)
    expect(model.state).toBeUndefined()
    expect(has(effects, 'readBack')).toBe(false)
  })
})

describe('answer model — a refusal after a clean send', () => {
  it('shows the saved answer again as refused when no try threw', () => {
    const { model, effects } = run([
      seedA,
      ...change('b', 2),
      { type: 'rejected', seq: 2, refusal: SAME_RESULT },
    ])
    expect(model.state).toEqual({
      kind: 'refused',
      newId: 'b',
      oldId: 'a',
      reason: SAME_RESULT.reason,
    })
    expect(model.screen).toEqual(answer('a'))
    expect(model.saved).toBe(true)
    expect(has(effects, 'readBack')).toBe(false)
  })

  it('shows nothing lost when the refused draft is the acknowledged answer', () => {
    const { model } = run([
      seedA,
      ...change('a', 2),
      { type: 'rejected', seq: 2, refusal: SESSION_WIDE },
    ])
    expect(model.state).toBeUndefined()
    expect(model.saved).toBe(true)
  })
})

describe('answer model — a refusal after a save call that threw', () => {
  it('rules out the send when the refusal depends only on the input', () => {
    const { model, effects } = run([
      seedA,
      ...change('b', 2),
      { type: 'thrown', seq: 2 },
      { type: 'rejected', seq: 2, refusal: SAME_RESULT },
    ])
    expect(model.sends).toEqual([])
    expect(model.state?.kind).toBe('refused')
    expect(has(effects, 'readBack')).toBe(false)
  })

  it('becomes unknown, naming both answers, and reads back when the refusal is session-wide', () => {
    const { model, effects } = run([
      seedA,
      ...change('b', 2),
      { type: 'thrown', seq: 2 },
      { type: 'rejected', seq: 2, refusal: SESSION_WIDE },
    ])
    expect(model.state).toEqual({
      kind: 'unknown',
      acknowledged: { id: 'a' },
      uncertain: [{ id: 'b' }],
      reason: SESSION_WIDE.reason,
    })
    expect(model.screen).toEqual(answer('b'))
    expect(effects.filter((e) => 'readBack' in e)).toHaveLength(1)
  })

  it('does not read back when a newer send is pending', () => {
    const { effects } = run([
      seedA,
      ...change('b', 2),
      { type: 'thrown', seq: 2 },
      ...change('c', 4),
      { type: 'rejected', seq: 2, refusal: SESSION_WIDE },
    ])
    expect(has(effects, 'readBack')).toBe(false)
  })

  it('names the refused answer apart from the candidates when a later send is refused with no throw', () => {
    const { model } = run([
      seedA,
      ...change('b', 2),
      { type: 'thrown', seq: 2 },
      { type: 'rejected', seq: 2, refusal: SESSION_WIDE },
      ...change('c', 4),
      { type: 'rejected', seq: 4, refusal: SAME_RESULT },
    ])
    expect(model.state).toEqual({
      kind: 'unknown',
      acknowledged: { id: 'a' },
      uncertain: [{ id: 'b' }],
      notSent: { id: 'c', how: 'refused', reason: SAME_RESULT.reason },
    })
  })
})

describe('answer model — Continue without it', () => {
  it('resends the acknowledged answer and shows continued at once when no try threw', () => {
    const { model, effects } = run([seedA, ...change('b', 2), { type: 'skipped', seq: 2 }])
    expect(model.state).toEqual({ kind: 'continued', newId: 'b', oldId: 'a' })
    expect(effects).toContainEqual({ pin: draft('a') })
    expect(model.saved).toBe(false)
  })

  it('does not mark the other screen saved when the stored answer is resent', () => {
    const { model } = run([
      seedA,
      ...change('b', 2),
      { type: 'skipped', seq: 2 },
      { type: 'sent', draft: draft('a'), seq: 3, pin: true },
      { type: 'saved', seq: 3 },
    ])
    expect(model.screen).toEqual(answer('a'))
    expect(model.state).toEqual({ kind: 'continued', newId: 'b', oldId: 'a' })
    expect(model.saved).toBe(true)
  })
})

describe('answer model — read-back', () => {
  const unknownAB: Event[] = [
    seedA,
    ...change('b', 2),
    { type: 'thrown', seq: 2 },
    { type: 'rejected', seq: 2, refusal: SESSION_WIDE },
  ]

  it('accepts the stored answer without a resend when no other send could land after it', () => {
    const first = run(unknownAB)
    const { model, effects } = run([
      ...unknownAB,
      { type: 'readBack', epoch: first.model.epoch, result: { kind: 'draft', optionId: 'b' } },
    ])
    expect(model.saved).toBe(true)
    expect(model.state).toBeUndefined()
    expect(has(effects, 'pin')).toBe(false)
  })

  it('resends the stored answer when a send with a higher seq could still land', () => {
    const base: Event[] = [
      seedA,
      ...change('b', 2),
      { type: 'thrown', seq: 2 },
      { type: 'rejected', seq: 2, refusal: SESSION_WIDE },
      ...change('c', 4),
      { type: 'thrown', seq: 4 },
      ...change('b', 6),
      { type: 'thrown', seq: 6 },
      { type: 'rejected', seq: 6, refusal: SESSION_WIDE },
    ]
    const first = run(base)
    const { effects } = run([
      ...base,
      { type: 'readBack', epoch: first.model.epoch, result: { kind: 'draft', optionId: 'b' } },
    ])
    expect(effects).toContainEqual({ pin: draft('b') })
  })

  it('keeps unknown when the read is unreachable', () => {
    const first = run(unknownAB)
    const { model } = run([
      ...unknownAB,
      { type: 'readBack', epoch: first.model.epoch, result: { kind: 'unreachable' } },
    ])
    expect(model.state?.kind).toBe('unknown')
  })

  it('drops a result that arrives after the answer changed', () => {
    const first = run(unknownAB)
    const { model } = run([
      ...unknownAB,
      { type: 'record', answer: answer('d') },
      { type: 'readBack', epoch: first.model.epoch, result: { kind: 'draft', optionId: 'b' } },
    ])
    expect(model.screen).toEqual(answer('d'))
    expect(model.saved).toBe(false)
  })

  it('never offers a read-back pin while the student is changing the answer', () => {
    const base: Event[] = [
      seedA,
      ...change('b', 2),
      { type: 'thrown', seq: 2 },
      { type: 'rejected', seq: 2, refusal: SESSION_WIDE },
      ...change('c', 4),
      { type: 'thrown', seq: 4 },
      ...change('b', 6),
      { type: 'thrown', seq: 6 },
      { type: 'rejected', seq: 6, refusal: SESSION_WIDE },
    ]
    const first = run(base)
    const { effects } = run(
      [
        ...base,
        { type: 'readBack', epoch: first.model.epoch, result: { kind: 'draft', optionId: 'b' } },
      ],
      { changing: true },
    )
    expect(has(effects, 'pin')).toBe(false)
  })
})

describe('answer model — a pin that threw', () => {
  it('stays among the sends and keeps a lower saved from being final', () => {
    const { model } = run([
      seedA,
      ...change('b', 2),
      { type: 'sent', draft: draft('a'), seq: 3, pin: true },
      { type: 'thrown', seq: 3 },
      { type: 'saved', seq: 2 },
    ])
    expect(model.sends.map((s) => s.seq)).toEqual([3])
    expect(model.saved).toBe(false)
  })

  it('marks a send thrown once however many tries throw', () => {
    const { model } = run([
      seedA,
      ...change('b', 2),
      { type: 'thrown', seq: 2 },
      { type: 'thrown', seq: 2 },
    ])
    expect(model.sends).toHaveLength(1)
    expect(model.sends[0]?.threw).toBe(true)
  })
})

describe('answer model — change in progress', () => {
  it('closes the open change when a refusal puts the saved answer back on screen', () => {
    const { effects } = run(
      [seedA, ...change('b', 2), { type: 'rejected', seq: 2, refusal: SAME_RESULT }],
      { changing: true },
    )
    expect(effects).toContainEqual({ closeChange: true })
  })
})

describe('answer model — a first answer continued without that reads back as none', () => {
  const firstSkipped: Event[] = [
    { type: 'record', answer: answer('b') },
    { type: 'sent', draft: draft('b'), seq: 1, pin: false },
    { type: 'thrown', seq: 1 },
    { type: 'skipped', seq: 1 },
  ]
  const readBack = (base: Event[], result: Record<string, unknown>, inputs = {}) => {
    const first = run(base, inputs)
    const out = run([...base, { type: 'readBack', epoch: first.model.epoch, result }], inputs)
    return { first, ...out }
  }

  it('ends as a continued first answer: question open, no answer', () => {
    const { first, model, effects } = readBack(firstSkipped, { kind: 'none' })
    expect(model.state).toEqual({ kind: 'continued', newId: 'b', oldId: undefined })
    expect(model.screen).toBeUndefined()
    expect(model.saved).toBe(false)
    expect(model.sends).toEqual([])
    expect(model.resolvesAs).toBeUndefined()
    expect(model.epoch).toBeGreaterThan(first.model.epoch)
    expect(has(effects, 'pin')).toBe(false)
    expect(has(effects, 'readBack')).toBe(false)
  })

  it('names the answer that was not sent when a later answer was also skipped', () => {
    const { model } = readBack(
      [
        { type: 'record', answer: answer('b') },
        { type: 'sent', draft: draft('b'), seq: 1, pin: false },
        { type: 'thrown', seq: 1 },
        { type: 'skipped', seq: 1 },
        { type: 'record', answer: answer('c') },
        { type: 'sent', draft: draft('c'), seq: 2, pin: false },
        { type: 'skipped', seq: 2 },
      ],
      { kind: 'none' },
    )
    expect(model.state).toEqual({ kind: 'continued', newId: 'c', oldId: undefined })
  })

  it('stays unknown while an earlier send is still pending', () => {
    const base: Event[] = [
      { type: 'record', answer: answer('b') },
      { type: 'sent', draft: draft('b'), seq: 1, pin: false },
      { type: 'record', answer: answer('c') },
      { type: 'sent', draft: draft('c'), seq: 2, pin: false },
      { type: 'thrown', seq: 2 },
      { type: 'skipped', seq: 2 },
    ]
    const { model } = readBack(base, { kind: 'none' })
    expect(model.state?.kind).toBe('unknown')
    expect(model.sends).toContainEqual(expect.objectContaining({ seq: 1, pending: true }))
  })

  it('stays unknown for a changed answer that has an acknowledged answer', () => {
    const { model } = readBack(
      [seedA, ...change('b', 2), { type: 'thrown', seq: 2 }, { type: 'skipped', seq: 2 }],
      { kind: 'none' },
    )
    expect(model.state?.kind).toBe('unknown')
    expect(model.screen).toEqual(answer('b'))
  })

  it('unlocks the question as continued after the read-back', () => {
    const base: Event[] = [...firstSkipped, { type: 'lock' }]
    const first = run(base)
    const { model } = run([
      ...base,
      { type: 'readBack', epoch: first.model.epoch, result: { kind: 'none' } },
      { type: 'unlock' },
    ])
    expect(model.resolving).toBeUndefined()
    expect(model.state).toEqual({ kind: 'continued', newId: 'b', oldId: undefined })
  })

  it('stays unknown when the read is unreachable', () => {
    const { model } = readBack(firstSkipped, { kind: 'unreachable' })
    expect(model.state?.kind).toBe('unknown')
  })

  it('stays unknown when the stored answer is another one', () => {
    const { model } = readBack(firstSkipped, { kind: 'other' })
    expect(model.state?.kind).toBe('unknown')
  })
})

describe('answer model — a first answer refused after a throw that reads back as none', () => {
  const firstRefused: Event[] = [
    { type: 'record', answer: answer('b') },
    { type: 'sent', draft: draft('b'), seq: 1, pin: false },
    { type: 'thrown', seq: 1 },
    { type: 'rejected', seq: 1, refusal: SESSION_WIDE },
  ]

  it('ends as a refused first answer with the server reason: question open, no answer', () => {
    const first = run(firstRefused)
    const { model, effects } = run([
      ...firstRefused,
      { type: 'readBack', epoch: first.model.epoch, result: { kind: 'none' } },
    ])
    expect(model.state).toEqual({
      kind: 'refused',
      newId: 'b',
      oldId: undefined,
      reason: SESSION_WIDE.reason,
    })
    expect(model.screen).toBeUndefined()
    expect(model.sends).toEqual([])
    expect(has(effects, 'pin')).toBe(false)
  })
})

describe('answer model — an uncertain send', () => {
  it('does not count a thrown send of the acknowledged answer', () => {
    const { model } = run([
      seedA,
      ...change('b', 2),
      { type: 'sent', draft: draft('a'), seq: 3, pin: true },
      { type: 'thrown', seq: 3 },
    ])
    expect(model.sends.some((s) => s.threw && s.pin)).toBe(true)
    expect(hasUncertain(model)).toBe(false)
  })

  it('counts a thrown read-back pin of an answer that is not the acknowledged one', () => {
    const { model } = run([
      seedA,
      ...change('b', 2),
      { type: 'sent', draft: draft('c'), seq: 3, pin: true },
      { type: 'thrown', seq: 3 },
    ])
    expect(hasUncertain(model)).toBe(true)
  })
})
