import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockRequireAdmin, mockFrom, mockRpc, mockCollectUserData } = vi.hoisted(() => ({
  mockRequireAdmin: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockCollectUserData: vi.fn(),
}))

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))
vi.mock('@repo/db/admin', () => ({ adminClient: { from: mockFrom, rpc: mockRpc } }))
vi.mock('@/lib/gdpr/collect-user-data', () => ({ collectUserData: mockCollectUserData }))

import { exportStudentData } from './export-student-data'

const ORG_ID = 'bbbbbbbb-0000-4000-a000-000000000002'
const STUDENT_ID = 'cccccccc-0000-4000-a000-000000000003'

const PAYLOAD = {
  exported_at: '2026-03-27T10:00:00.000Z',
  warnings: [],
  user: { id: STUDENT_ID },
  quiz_answers: [{ session_id: 's1', question_id: 'q1', is_correct: false }],
  student_responses: [{ session_id: 's1', question_id: 'q1', is_correct: false }],
}

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireAdmin.mockResolvedValue({ userId: 'a', organizationId: ORG_ID })
  mockFrom.mockReturnValue({
    select: () => ({
      eq: () => ({
        eq: () => ({ single: async () => ({ data: { id: STUDENT_ID }, error: null }) }),
      }),
    }),
  })
  mockRpc.mockResolvedValue({ data: [{ source: 'quiz_session_answers' }], error: null })
  mockCollectUserData.mockResolvedValue({ ...PAYLOAD })
})

describe('exportStudentData: staff export of a student with voided exam answers', () => {
  it('keeps both answer sections with is_correct and adds no voided section or note', async () => {
    const result = await exportStudentData({ userId: STUDENT_ID })

    expect(result.success).toBe(true)
    if (!result.success) return
    const data = result.data as unknown as Record<string, unknown>
    expect(data.quiz_answers).toEqual(PAYLOAD.quiz_answers)
    expect(data.student_responses).toEqual(PAYLOAD.student_responses)
    expect(Object.keys(data)).not.toContain('voided_exam_answers')
    expect(Object.keys(data)).not.toContain('notes')
  })

  it('does not call the own-voided-answers function', async () => {
    await exportStudentData({ userId: STUDENT_ID })

    expect(mockCollectUserData).toHaveBeenCalledOnce()
    expect(mockRpc).not.toHaveBeenCalledWith('get_own_voided_answers', expect.anything())
    expect(mockRpc).not.toHaveBeenCalledWith('get_own_voided_answers')
  })
})
