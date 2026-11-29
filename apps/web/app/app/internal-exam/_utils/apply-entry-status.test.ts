import { describe, expect, it } from 'vitest'
import type { AvailableInternalExam } from '../queries'
import { applyEntryStatus } from './apply-entry-status'

function sittingRow(id: string, over: Partial<AvailableInternalExam> = {}): AvailableInternalExam {
  return {
    id,
    subjectId: `subj-${id}`,
    subjectName: 'Air Law',
    subjectShort: '010',
    expiresAt: '2026-11-29T23:00:00.000Z',
    issuedAt: '2026-11-29T09:00:00.000Z',
    admitted: false,
    briefing: 'brief',
    sitting: {
      id: `sit-${id}`,
      scheduledAt: '2026-11-29T09:00:00.000Z',
      mode: 'remote',
      status: 'open',
      permittedMaterials: 'calculator',
    },
    ...over,
  } as unknown as AvailableInternalExam
}

const legacy = (id: string) => sittingRow(id, { sitting: null })

describe('applyEntryStatus', () => {
  it('overwrites only status and admitted for a present id', () => {
    const row = sittingRow('a')
    const [out] = applyEntryStatus(
      [row],
      new Map([['a', { admitted: true, sittingStatus: 'scheduled' as const }]]),
    )
    expect(out).toEqual({
      ...row,
      admitted: true,
      sitting: { ...row.sitting, status: 'scheduled' },
    })
    expect(out).toBeDefined()
    expect((out as unknown as { briefing: string }).briefing).toBe('brief')
    expect((out!.sitting as unknown as { permittedMaterials: string }).permittedMaterials).toBe(
      'calculator',
    )
  })

  it('drops a sitting row whose id is absent from live', () => {
    const out = applyEntryStatus(
      [sittingRow('a'), sittingRow('b')],
      new Map([['b', { admitted: false, sittingStatus: 'open' as const }]]),
    )
    expect(out.map((r) => r.id)).toEqual(['b'])
  })

  it('keeps a legacy row (sitting null) even when absent from live', () => {
    const out = applyEntryStatus([legacy('l')], new Map())
    expect(out).toEqual([legacy('l')])
  })

  it('keeps a sitting row with null status unchanged when absent from live', () => {
    const base = sittingRow('n')
    const row = { ...base, sitting: { ...base.sitting, status: null } } as AvailableInternalExam
    expect(applyEntryStatus([row], new Map())).toEqual([row])
  })

  it.each(['closed', 'cancelled'])('keeps a %s sitting row absent from live', (status) => {
    const base = sittingRow('c')
    const row = { ...base, sitting: { ...base.sitting, status } } as AvailableInternalExam
    expect(applyEntryStatus([row], new Map())).toEqual([row])
  })

  it('never adds ids that are not in the props', () => {
    const out = applyEntryStatus(
      [sittingRow('a')],
      new Map([
        ['a', { admitted: true, sittingStatus: 'open' as const }],
        ['zzz', { admitted: true, sittingStatus: 'open' as const }],
      ]),
    )
    expect(out.map((r) => r.id)).toEqual(['a'])
  })
})
