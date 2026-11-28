import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSummary, mockQuestions } = vi.hoisted(() => ({
  mockSummary: vi.fn(),
  mockQuestions: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
}))
vi.mock('@/lib/queries/admin-quiz-report', () => ({
  getAdminQuizReportSummary: mockSummary,
  getAdminQuizReportQuestions: mockQuestions,
}))

import { loadAdminInternalExamReport } from './load-admin-internal-exam-report'

const SESSION_ID = '11111111-2222-3333-4444-555555555555'

beforeEach(() => vi.resetAllMocks())

describe('loadAdminInternalExamReport voided session', () => {
  it('returns the voided summary with no questions and does not redirect', async () => {
    const summary = { mode: 'internal_exam', voided: true }
    mockSummary.mockResolvedValue(summary)
    mockQuestions.mockResolvedValue({ ok: true, questions: [], totalCount: 0 })
    await expect(loadAdminInternalExamReport({ sessionId: SESSION_ID })).resolves.toEqual({
      summary,
      questions: [],
      totalCount: 0,
      page: 1,
    })
  })
})
