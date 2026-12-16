import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSummary, mockQuestions, mockExtensions } = vi.hoisted(() => ({
  mockSummary: vi.fn(),
  mockQuestions: vi.fn(),
  mockExtensions: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
}))

vi.mock('@/lib/queries/admin-quiz-report', () => ({
  getAdminQuizReportSummary: mockSummary,
  getAdminQuizReportQuestions: mockQuestions,
  getAdminReportExtensions: mockExtensions,
}))

import { loadAdminInternalExamReport } from './load-admin-internal-exam-report'

const SESSION_ID = '11111111-2222-3333-4444-555555555555'
const LIST_URL = '/app/admin/internal-exams?tab=attempts'
const SITTING_ID = '99999999-8888-4777-8666-555555555555'
const SITTING_URL = `/app/admin/internal-exams/sittings/${SITTING_ID}`

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('loadAdminInternalExamReport', () => {
  it('redirects to the attempts list when the session id is missing', async () => {
    await expect(loadAdminInternalExamReport({})).rejects.toThrow(`REDIRECT:${LIST_URL}`)
    expect(mockSummary).not.toHaveBeenCalled()
    expect(mockExtensions).not.toHaveBeenCalled()
  })

  it('redirects to the attempts list when the session id is not a UUID', async () => {
    await expect(loadAdminInternalExamReport({ sessionId: 'nope' })).rejects.toThrow(
      `REDIRECT:${LIST_URL}`,
    )
    expect(mockSummary).not.toHaveBeenCalled()
    expect(mockExtensions).not.toHaveBeenCalled()
  })

  it('redirects to the attempts list when the summary is missing', async () => {
    mockSummary.mockResolvedValue(null)
    mockQuestions.mockResolvedValue({ ok: true, questions: [], totalCount: 0 })
    await expect(loadAdminInternalExamReport({ sessionId: SESSION_ID })).rejects.toThrow(
      `REDIRECT:${LIST_URL}`,
    )
    expect(mockExtensions).not.toHaveBeenCalled()
  })

  it('redirects a non internal-exam session to the admin session report', async () => {
    mockSummary.mockResolvedValue({ mode: 'quick_quiz' })
    mockQuestions.mockResolvedValue({ ok: true, questions: [], totalCount: 0 })
    await expect(loadAdminInternalExamReport({ sessionId: SESSION_ID })).rejects.toThrow(
      `REDIRECT:/app/admin/dashboard/sessions/${SESSION_ID}`,
    )
    expect(mockExtensions).not.toHaveBeenCalled()
  })

  it('redirects to the attempts list when the questions read fails', async () => {
    mockSummary.mockResolvedValue({ mode: 'internal_exam' })
    mockQuestions.mockResolvedValue({ ok: false })
    await expect(loadAdminInternalExamReport({ sessionId: SESSION_ID })).rejects.toThrow(
      `REDIRECT:${LIST_URL}`,
    )
    expect(mockExtensions).not.toHaveBeenCalled()
  })

  it('redirects to the last page when the requested page overflows', async () => {
    mockSummary.mockResolvedValue({ mode: 'internal_exam' })
    mockQuestions.mockResolvedValue({ ok: true, questions: [], totalCount: 25 })
    await expect(
      loadAdminInternalExamReport({ sessionId: SESSION_ID, pageParam: '9' }),
    ).rejects.toThrow(`REDIRECT:/app/admin/internal-exams/report?session=${SESSION_ID}&page=3`)
    expect(mockExtensions).not.toHaveBeenCalled()
  })

  it('keeps the sitting in the overflow redirect when a sitting is given', async () => {
    mockSummary.mockResolvedValue({ mode: 'internal_exam' })
    mockQuestions.mockResolvedValue({ ok: true, questions: [], totalCount: 25 })
    await expect(
      loadAdminInternalExamReport({ sessionId: SESSION_ID, pageParam: '9', sittingId: SITTING_ID }),
    ).rejects.toThrow(
      `REDIRECT:/app/admin/internal-exams/report?session=${SESSION_ID}&page=3&sitting=${SITTING_ID}`,
    )
  })

  it('starts the summary and questions reads before either resolves', async () => {
    const summary = deferred<unknown>()
    mockSummary.mockReturnValue(summary.promise)
    mockQuestions.mockResolvedValue({ ok: true, questions: [], totalCount: 1 })

    const result = loadAdminInternalExamReport({ sessionId: SESSION_ID })
    await vi.waitFor(() => expect(mockQuestions).toHaveBeenCalledTimes(1))
    expect(mockSummary).toHaveBeenCalledTimes(1)

    summary.resolve({ mode: 'internal_exam' })
    await expect(result).resolves.toMatchObject({ page: 1 })
  })

  it('returns the summary, questions, total count and page', async () => {
    const summary = { mode: 'internal_exam' }
    const questions = [{ id: 'q1' }]
    const extensions = { status: 'ok', extensions: [{ id: 'e1' }] }
    mockExtensions.mockResolvedValue(extensions)
    mockSummary.mockResolvedValue(summary)
    mockQuestions.mockResolvedValue({ ok: true, questions, totalCount: 25 })

    const result = await loadAdminInternalExamReport({ sessionId: SESSION_ID, pageParam: '2' })

    expect(result).toEqual({ summary, questions, totalCount: 25, page: 2, extensions })
    expect(mockExtensions).toHaveBeenCalledWith(SESSION_ID)
    expect(mockQuestions).toHaveBeenCalledWith({ sessionId: SESSION_ID, page: 2 })
  })

  it('passes a failed extensions read through unchanged', async () => {
    mockSummary.mockResolvedValue({ mode: 'internal_exam' })
    mockQuestions.mockResolvedValue({ ok: true, questions: [], totalCount: 1 })
    mockExtensions.mockResolvedValue({ status: 'failed' })
    await expect(loadAdminInternalExamReport({ sessionId: SESSION_ID })).resolves.toMatchObject({
      extensions: { status: 'failed' },
    })
  })

  it('redirects to the sitting when the session id is invalid and a sitting is given', async () => {
    await expect(
      loadAdminInternalExamReport({ sessionId: 'nope', sittingId: SITTING_ID }),
    ).rejects.toThrow(`REDIRECT:${SITTING_URL}`)
  })

  it('redirects to the sitting when the summary is missing and a sitting is given', async () => {
    mockSummary.mockResolvedValue(null)
    mockQuestions.mockResolvedValue({ ok: true, questions: [], totalCount: 0 })
    await expect(
      loadAdminInternalExamReport({ sessionId: SESSION_ID, sittingId: SITTING_ID }),
    ).rejects.toThrow(`REDIRECT:${SITTING_URL}`)
  })

  it('redirects to the sitting when the questions read fails and a sitting is given', async () => {
    mockSummary.mockResolvedValue({ mode: 'internal_exam' })
    mockQuestions.mockResolvedValue({ ok: false })
    await expect(
      loadAdminInternalExamReport({ sessionId: SESSION_ID, sittingId: SITTING_ID }),
    ).rejects.toThrow(`REDIRECT:${SITTING_URL}`)
  })
})
