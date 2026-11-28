import { describe, expect, it } from 'vitest'
import { mapAttemptRow } from './_row-mappers'

const base = {
  id: 's1',
  student_id: 'u1',
  subject_id: 'sub1',
  started_at: '2026-04-27T12:00:00.000Z',
  ended_at: '2026-04-27T12:30:00.000Z',
  total_questions: 10,
  correct_count: 0,
  score_percentage: null,
  passed: null,
  easa_subjects: null,
  users: null,
  internal_exam_codes: null,
}

describe('mapAttemptRow voided', () => {
  it('maps voided_at to voidedAt', () => {
    const r = mapAttemptRow({ ...base, voided_at: '2026-04-27T12:20:00.000Z' } as never, 0)
    expect(r).toMatchObject({ voidedAt: '2026-04-27T12:20:00.000Z' })
  })

  it('maps a null voided_at to a null voidedAt', () => {
    expect(mapAttemptRow({ ...base, voided_at: null } as never, 0)).toMatchObject({
      voidedAt: null,
    })
  })
})
