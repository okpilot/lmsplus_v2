import { describe, expect, it } from 'vitest'
import type { DraftAnswer } from '../../types'
import { noticeKind, toNumbers, unconfirmedIds } from './unconfirmed-picks'

type Pick = { optionId: string; savedAtPick: string | undefined }

function saved(optionId: string): DraftAnswer {
  return { selectedOptionId: optionId, responseTimeMs: 1000 }
}

describe('unconfirmedIds', () => {
  it('flags a pick that differs from the saved answer', () => {
    const picks = new Map<string, Pick>([['q1', { optionId: 'b', savedAtPick: 'a' }]])
    const answers = new Map([['q1', saved('a')]])
    expect([...unconfirmedIds(picks, answers)]).toEqual(['q1'])
  })

  it('flags a first pick on a question with no saved answer', () => {
    const picks = new Map<string, Pick>([['q2', { optionId: 'b', savedAtPick: undefined }]])
    expect([...unconfirmedIds(picks, new Map())]).toEqual(['q2'])
  })

  it('does not flag a pick equal to the saved answer', () => {
    const picks = new Map<string, Pick>([['q1', { optionId: 'a', savedAtPick: 'a' }]])
    const answers = new Map([['q1', saved('a')]])
    expect([...unconfirmedIds(picks, answers)]).toEqual([])
  })

  it('does not flag a pick once another option was confirmed after it', () => {
    const picks = new Map<string, Pick>([['q1', { optionId: 'b', savedAtPick: 'a' }]])
    const answers = new Map([['q1', saved('c')]])
    expect([...unconfirmedIds(picks, answers)]).toEqual([])
  })

  it('flags the pick again after a rollback restores the saved answer seen at pick time', () => {
    const picks = new Map<string, Pick>([['q1', { optionId: 'b', savedAtPick: 'a' }]])
    const confirmed = new Map([['q1', saved('c')]])
    const rolledBack = new Map([['q1', saved('a')]])
    expect([...unconfirmedIds(picks, confirmed)]).toEqual([])
    expect([...unconfirmedIds(picks, rolledBack)]).toEqual(['q1'])
  })
})

describe('toNumbers', () => {
  it('turns ids into 1-based question numbers in ascending order', () => {
    expect(toNumbers(['q3', 'q1'], ['q1', 'q2', 'q3'])).toEqual([1, 3])
  })
})

describe('noticeKind', () => {
  it('says "changed" when a saved answer exists and the pick differs', () => {
    const picks = new Map<string, Pick>([['q1', { optionId: 'b', savedAtPick: 'a' }]])
    expect(noticeKind('q1', picks, new Map([['q1', saved('a')]]))).toBe('changed')
  })

  it('says "first" when the question has no saved answer', () => {
    const picks = new Map<string, Pick>([['q2', { optionId: 'b', savedAtPick: undefined }]])
    expect(noticeKind('q2', picks, new Map())).toBe('first')
  })

  it('says nothing when the question has no unconfirmed pick', () => {
    expect(noticeKind('q1', new Map(), new Map([['q1', saved('a')]]))).toBeNull()
  })
})

describe('answer states of the unknown shape', () => {
  it('an unknown state with an acknowledged answer had an earlier answer', async () => {
    const { hadEarlierAnswer } = await import('./answer-state')
    expect(
      hadEarlierAnswer({ kind: 'unknown', acknowledged: { id: 'a' }, uncertain: [{ id: 'b' }] }),
    ).toBe(true)
  })

  it('an unknown state without an acknowledged answer is a first answer', async () => {
    const { hadEarlierAnswer } = await import('./answer-state')
    expect(hadEarlierAnswer({ kind: 'unknown', uncertain: [{ id: 'b' }] })).toBe(false)
  })

  it('a refused state still reads its earlier answer from oldId', async () => {
    const { hadEarlierAnswer } = await import('./answer-state')
    expect(hadEarlierAnswer({ kind: 'refused', newId: 'b', oldId: 'a' })).toBe(true)
    expect(hadEarlierAnswer({ kind: 'refused', newId: 'b' })).toBe(false)
  })

  it('classifies an unknown with an acknowledged answer as neither a refused change nor a refused first answer', async () => {
    const { isRefusedChange, isRefusedFirst, isUnknown } = await import('./unconfirmed-picks')
    const state = { kind: 'unknown' as const, acknowledged: { id: 'a' }, uncertain: [{ id: 'b' }] }
    expect([isUnknown(state), isRefusedChange(state), isRefusedFirst(state)]).toEqual([
      true,
      false,
      false,
    ])
  })
})
