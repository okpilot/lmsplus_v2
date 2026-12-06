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
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
}))
vi.mock('@/app/app/invigilation/report-queries', () => ({
  getInvigilationReportSummary: mockSummary,
  getInvigilationReportQuestions: mockQuestions,
  getInvigilationReportExtensions: mockExtensions,
}))

import { loadInvigilationReport } from './load-invigilation-report'

const SITTING = '00000000-0000-4000-a000-0000000000a1'
const OTHER_SITTING = '00000000-0000-4000-a000-0000000000a9'
const SESSION = '11111111-2222-3333-4444-555555555555'
const ROSTER = `/app/invigilation/${SITTING}`
const ok = (totalCount = 0) => ({ ok: true, questions: [], totalCount })
const summary = (o: Record<string, unknown> = {}) => ({
  mode: 'internal_exam',
  sittingId: SITTING,
  voided: false,
  ...o,
})

beforeEach(() => {
  vi.resetAllMocks()
  mockExtensions.mockResolvedValue({ status: 'ok', extensions: [] })
})

describe('loadInvigilationReport', () => {
  it('redirects to the roster when the session id is missing', async () => {
    await expect(loadInvigilationReport({ sittingId: SITTING })).rejects.toThrow(
      `REDIRECT:${ROSTER}`,
    )
    expect(mockSummary).not.toHaveBeenCalled()
  })

  it('redirects to the roster when the session id is not a UUID', async () => {
    await expect(loadInvigilationReport({ sittingId: SITTING, sessionId: 'nope' })).rejects.toThrow(
      `REDIRECT:${ROSTER}`,
    )
    expect(mockSummary).not.toHaveBeenCalled()
  })

  it('redirects to the roster when the summary is null', async () => {
    mockSummary.mockResolvedValue(null)
    mockQuestions.mockResolvedValue(ok())
    await expect(
      loadInvigilationReport({ sittingId: SITTING, sessionId: SESSION }),
    ).rejects.toThrow(`REDIRECT:${ROSTER}`)
  })

  it('redirects to the roster when the questions result is not ok', async () => {
    mockSummary.mockResolvedValue(summary())
    mockQuestions.mockResolvedValue({ ok: false, error: 'boom' })
    await expect(
      loadInvigilationReport({ sittingId: SITTING, sessionId: SESSION }),
    ).rejects.toThrow(`REDIRECT:${ROSTER}`)
  })

  it('returns not found when the session belongs to another sitting', async () => {
    mockSummary.mockResolvedValue(summary({ sittingId: OTHER_SITTING }))
    mockQuestions.mockResolvedValue(ok())
    await expect(
      loadInvigilationReport({ sittingId: SITTING, sessionId: SESSION }),
    ).rejects.toThrow('NOT_FOUND')
  })

  it('returns not found for a session that is not an internal exam', async () => {
    mockSummary.mockResolvedValue(summary({ mode: 'quick_quiz' }))
    mockQuestions.mockResolvedValue(ok())
    await expect(
      loadInvigilationReport({ sittingId: SITTING, sessionId: SESSION }),
    ).rejects.toThrow('NOT_FOUND')
  })

  it('redirects to the last page when the requested page overflows', async () => {
    mockSummary.mockResolvedValue(summary())
    mockQuestions.mockResolvedValue(ok(25))
    await expect(
      loadInvigilationReport({ sittingId: SITTING, sessionId: SESSION, pageParam: '9' }),
    ).rejects.toThrow(`REDIRECT:/app/invigilation/${SITTING}/report?session=${SESSION}&page=3`)
  })

  it('loads the questions for a voided summary like any ended attempt', async () => {
    const s = summary({ voided: true })
    const qs = [{ questionId: 'q1', correctOptionId: 'b' }]
    mockSummary.mockResolvedValue(s)
    mockQuestions.mockResolvedValue({ ok: true, questions: qs, totalCount: 1 })
    await expect(
      loadInvigilationReport({ sittingId: SITTING, sessionId: SESSION }),
    ).resolves.toEqual({
      summary: s,
      questions: qs,
      totalCount: 1,
      page: 1,
      extensions: { status: 'ok', extensions: [] },
    })
    expect(mockQuestions).toHaveBeenCalledTimes(1)
  })

  it('returns the extensions read for the session', async () => {
    const extensions = { status: 'ok', extensions: [{ id: 'e1', addedMinutes: 5 }] }
    mockSummary.mockResolvedValue(summary())
    mockQuestions.mockResolvedValue(ok(0))
    mockExtensions.mockResolvedValue(extensions)
    const r = await loadInvigilationReport({ sittingId: SITTING, sessionId: SESSION })
    expect(r.extensions).toEqual(extensions)
    expect(mockExtensions).toHaveBeenCalledWith(SESSION)
  })

  it('reads no extensions when the summary is null', async () => {
    mockSummary.mockResolvedValue(null)
    await expect(
      loadInvigilationReport({ sittingId: SITTING, sessionId: SESSION }),
    ).rejects.toThrow(`REDIRECT:${ROSTER}`)
    expect(mockExtensions).not.toHaveBeenCalled()
  })

  it('reads no extensions when the session belongs to another sitting', async () => {
    mockSummary.mockResolvedValue(summary({ sittingId: OTHER_SITTING }))
    await expect(
      loadInvigilationReport({ sittingId: SITTING, sessionId: SESSION }),
    ).rejects.toThrow('NOT_FOUND')
    expect(mockExtensions).not.toHaveBeenCalled()
  })

  it('reads no extensions for a session that is not an internal exam', async () => {
    mockSummary.mockResolvedValue(summary({ mode: 'quick_quiz' }))
    await expect(
      loadInvigilationReport({ sittingId: SITTING, sessionId: SESSION }),
    ).rejects.toThrow('NOT_FOUND')
    expect(mockExtensions).not.toHaveBeenCalled()
  })

  it('returns summary, questions, total and page on success', async () => {
    const s = summary()
    mockSummary.mockResolvedValue(s)
    mockQuestions.mockResolvedValue(ok(0))
    await expect(
      loadInvigilationReport({ sittingId: SITTING, sessionId: SESSION }),
    ).resolves.toEqual({
      summary: s,
      questions: [],
      totalCount: 0,
      page: 1,
      extensions: { status: 'ok', extensions: [] },
    })
  })
})
