import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { rosterRow } from '../_test/roster-row-fixture'
import type { AdmitContext } from '../_utils/admit'
import type { RosterRow } from '../queries'
import { useAdmitError } from './use-admit-error'

function row(over: Partial<RosterRow> = {}): RosterRow {
  return rosterRow({
    entryId: 'e-1',
    name: 'Bea',
    subjectShort: 'MET',
    status: 'ready',
    sessionId: null,
    startedAtMs: null,
    totalQuestions: null,
    answeredCount: null,
    timeLimitSeconds: null,
    lastActivity: null,
    score: null,
    passed: null,
    admittedAt: null,
    noteCount: 0,
    endReason: null,
    endActor: null,
    ...over,
  })
}

const OPEN: AdmitContext = { status: 'open', mode: 'in_person' }

function setup(rows: RosterRow[], admit: AdmitContext | null = OPEN) {
  return renderHook(
    (p: { rows: RosterRow[]; admit: AdmitContext | null }) => useAdmitError(p.rows, p.admit),
    { initialProps: { rows, admit } },
  )
}

describe('useAdmitError', () => {
  it('names candidate and subject', () => {
    const { result } = setup([row()])
    act(() => result.current[1]('e-1', 'Nope'))
    expect(result.current[0]).toEqual({ entryId: 'e-1', text: 'Bea (MET): Nope' })
  })

  it('clears only for the same entry', () => {
    const { result } = setup([row()])
    act(() => result.current[1]('e-1', 'Nope'))
    act(() => result.current[1]('e-2', null))
    expect(result.current[0]).not.toBeNull()
    act(() => result.current[1]('e-1', null))
    expect(result.current[0]).toBeNull()
  })

  const NOPE = { entryId: 'e-1', text: 'Bea (MET): Nope' }
  const transitions: ReadonlyArray<[string, { rows: RosterRow[]; admit: AdmitContext | null }]> = [
    ['admitted', { rows: [row({ admittedAt: '2026-11-20T09:30:00Z' })], admit: OPEN }],
    ['closed sitting', { rows: [row()], admit: { ...OPEN, status: 'closed' } }],
    ['missing row', { rows: [], admit: OPEN }],
    ['not admittable', { rows: [row({ status: 'running' })], admit: OPEN }],
  ]

  it.each(transitions)('drops a reported error on %s and stays dropped', (_name, next) => {
    const { result, rerender } = setup([row()])
    act(() => result.current[1]('e-1', 'Nope'))
    expect(result.current[0]).toEqual(NOPE)
    rerender(next)
    expect(result.current[0]).toBeNull()
    rerender({ rows: [row()], admit: OPEN })
    expect(result.current[0]).toBeNull()
  })

  it('keeps the error across a change between admittable statuses', () => {
    const { result, rerender } = setup([row({ status: 'no_code' })])
    act(() => result.current[1]('e-1', 'Nope'))
    rerender({ rows: [row({ status: 'ready' })], admit: OPEN })
    expect(result.current[0]).toEqual({ entryId: 'e-1', text: 'Bea (MET): Nope' })
  })
})
