import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockBootstrap, mockPoll, quizProps, mockRefresh } = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  mockBootstrap: vi.fn(),
  mockPoll: vi.fn(),
  quizProps: { current: null as Record<string, unknown> | null },
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }))
vi.mock('../_hooks/use-server-session-bootstrap', () => ({
  useServerSessionBootstrap: (...a: unknown[]) => mockBootstrap(...a),
}))
vi.mock('../_hooks/use-session-status-poll', () => ({
  useSessionStatusPoll: (...a: unknown[]) => mockPoll(...a),
}))
vi.mock('./quiz-session', () => ({
  QuizSession: (p: Record<string, unknown>) => {
    quizProps.current = p
    return <div data-testid="quiz-session" />
  },
}))

import type { SessionRunnerData } from '../_loaders/load-session-entry'
import { ServerSessionLoader } from './server-session-loader'

const Q = [{ id: 'q1' }, { id: 'q2' }]
const FB_Q1 = { questionType: 'multiple_choice', isCorrect: true, correctOptionId: 'a' }
const FB_GONE = { questionType: 'multiple_choice', isCorrect: false, correctOptionId: 'b' }
const RUNNER = {
  questions: Q,
  flaggedIds: ['q1'],
  feedback: { q1: FB_Q1, gone: FB_GONE },
} as unknown as SessionRunnerData
const ENTRY = {
  kind: 'open' as const,
  sessionId: 's1',
  mode: 'quick_quiz' as const,
  questionIds: ['q1', 'q2'],
  startedAt: '2026-10-01T10:00:00.000Z',
  subjectName: 'Air Law',
  subjectCode: 'ALW',
  seed: {
    answers: {
      q1: { selectedOptionId: 'a', responseTimeMs: 5 },
      gone: { selectedOptionId: 'b', responseTimeMs: 1 },
    },
    pinnedQuestionIds: ['q2'],
    currentIndex: 1,
  },
}

const mockFetch = vi.fn()

afterEach(() => {
  vi.unstubAllGlobals()
})

beforeEach(() => {
  vi.resetAllMocks()
  mockFetch.mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', mockFetch)
  quizProps.current = null
  mockBootstrap.mockReturnValue({ claimError: null })
  mockPoll.mockImplementation((o: { initialExtraSeconds?: number }) => ({
    extraSeconds: o.initialExtraSeconds ?? 0,
  }))
})

describe('ServerSessionLoader', () => {
  it('shows the first question before the claim has settled', () => {
    render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={RUNNER} />)

    expect(screen.getByTestId('quiz-session')).toBeInTheDocument()
  })

  it('shows the load error without claiming the session', () => {
    render(
      <ServerSessionLoader userId="u1" entry={ENTRY} runner={{ error: 'No questions found' }} />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('No questions found')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(mockBootstrap).not.toHaveBeenCalled()
  })

  it('keeps the running quiz when a later server render fails to load the questions', () => {
    const { rerender } = render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={RUNNER} />)

    rerender(
      <ServerSessionLoader userId="u1" entry={ENTRY} runner={{ error: 'No questions found' }} />,
    )

    expect(screen.getByTestId('quiz-session')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps the first questions when a later server render reloads them', () => {
    const next = {
      questions: [{ id: 'reshuffled' }],
      flaggedIds: [],
    } as unknown as SessionRunnerData
    const { rerender } = render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={RUNNER} />)

    rerender(<ServerSessionLoader userId="u1" entry={ENTRY} runner={next} />)

    expect(quizProps.current?.questions).toBe(Q)
  })

  it('shows the quiz when a later server render loads the questions after a failed first load', () => {
    const { rerender } = render(
      <ServerSessionLoader userId="u1" entry={ENTRY} runner={{ error: 'No questions found' }} />,
    )
    expect(screen.getByRole('alert')).toBeInTheDocument()

    rerender(<ServerSessionLoader userId="u1" entry={ENTRY} runner={RUNNER} />)

    expect(screen.getByTestId('quiz-session')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('claims the session for this tab without handing the bootstrap any questions', () => {
    render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={RUNNER} />)

    expect(mockBootstrap).toHaveBeenCalledWith({ userId: 'u1', sessionId: 's1' })
  })

  it('seeds the runner with the restored feedback of the served questions only', () => {
    render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={RUNNER} />)

    expect(quizProps.current?.initialFeedback).toEqual(new Map([['q1', FB_Q1]]))
  })

  it('continues where the student left off', () => {
    render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={RUNNER} />)

    expect(quizProps.current).toMatchObject({
      userId: 'u1',
      sessionId: 's1',
      questions: Q,
      initialFlaggedIds: ['q1'],
      initialIndex: 1,
      initialPinnedIds: ['q2'],
      mode: 'study',
      startedAt: ENTRY.startedAt,
      subjectName: 'Air Law',
      subjectCode: 'ALW',
      initialSaveError: null,
    })
    expect(quizProps.current?.initialAnswers).toEqual({
      q1: { selectedOptionId: 'a', responseTimeMs: 5 },
    })
  })

  it('opens an exam as an exam of its mode with its clock and pass mark', () => {
    render(
      <ServerSessionLoader
        userId="u1"
        entry={{ ...ENTRY, mode: 'mock_exam', timeLimitSeconds: 600, passMark: 75 }}
        runner={RUNNER}
      />,
    )

    expect(quizProps.current).toMatchObject({
      mode: 'exam',
      examMode: 'mock_exam',
      timeLimitSeconds: 600,
      passMark: 75,
    })
  })

  it('passes extraSeconds to the runner and keeps timeLimitSeconds as the base limit', () => {
    render(
      <ServerSessionLoader
        userId="u1"
        entry={{
          ...ENTRY,
          mode: 'internal_exam',
          timeLimitSeconds: 600,
          passMark: 75,
          extraSeconds: 300,
        }}
        runner={RUNNER}
      />,
    )

    expect(quizProps.current).toMatchObject({ timeLimitSeconds: 600, extraSeconds: 300 })
  })

  it('passes the claim error to the runner save error', () => {
    mockBootstrap.mockReturnValue({ claimError: 'Another tab' })

    render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={RUNNER} />)

    expect(quizProps.current?.initialSaveError).toBe('Another tab')
  })

  it('still mounts the runner when the claim failed', () => {
    mockBootstrap.mockReturnValue({ claimError: 'Another tab' })

    render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={RUNNER} />)

    expect(screen.getByTestId('quiz-session')).toBeInTheDocument()
  })

  // 3.18 AC 16
  it('polls the session status for an internal exam, seeded with the entry extraSeconds', () => {
    render(
      <ServerSessionLoader
        userId="u1"
        entry={{ ...ENTRY, mode: 'internal_exam', timeLimitSeconds: 600, extraSeconds: 300 }}
        runner={RUNNER}
      />,
    )

    expect(mockPoll).toHaveBeenCalledWith({
      userId: 'u1',
      sessionId: 's1',
      enabled: true,
      initialExtraSeconds: 300,
      startedAt: ENTRY.startedAt,
      timeLimitSeconds: 600,
    })
  })

  // 3.18 AC 13, 16
  it('does not enable the status poll for a non-internal-exam session', () => {
    render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={RUNNER} />)

    expect(mockPoll).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }))
  })

  // 3.18 AC 16
  it('passes the polled extraSeconds to the runner while timeLimitSeconds stays the base limit', () => {
    mockPoll.mockReturnValue({ extraSeconds: 900 })
    render(
      <ServerSessionLoader
        userId="u1"
        entry={{ ...ENTRY, mode: 'internal_exam', timeLimitSeconds: 600, extraSeconds: 300 }}
        runner={RUNNER}
      />,
    )

    expect(quizProps.current).toMatchObject({ timeLimitSeconds: 600, extraSeconds: 900 })
  })

  // 3.18 AC 16
  it('keeps the first questions when a poll result raises extraSeconds on a later render', () => {
    const entry = { ...ENTRY, mode: 'internal_exam' as const, timeLimitSeconds: 600 }
    const { rerender } = render(<ServerSessionLoader userId="u1" entry={entry} runner={RUNNER} />)
    mockPoll.mockReturnValue({ extraSeconds: 300 })
    rerender(<ServerSessionLoader userId="u1" entry={entry} runner={RUNNER} />)

    expect(quizProps.current?.questions).toBe(Q)
    expect(quizProps.current?.extraSeconds).toBe(300)
  })
})

describe('ServerSessionLoader — Try again', () => {
  const FAILED = { error: 'Failed to load questions. Please try again.' }

  it('offers Try again when the questions cannot load', () => {
    render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={FAILED} />)

    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })

  it('asks the server for a fresh render once when Try again is pressed', async () => {
    render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={FAILED} />)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1))
  })

  it('keeps the card and asks for a connection check while the network is down', async () => {
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'))
    render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={FAILED} />)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to load questions. Check your connection and try again.',
    )
    expect(mockRefresh).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })

  it('refreshes once the network is back and shows the server error again', async () => {
    mockFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={FAILED} />)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText(/Check your connection/)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('alert')).toHaveTextContent(FAILED.error)
  })

  it('opens the quiz with the saved answers of the render that loaded the questions', () => {
    const fresh = {
      ...ENTRY,
      seed: {
        answers: { q2: { selectedOptionId: 'c', responseTimeMs: 9 } },
        pinnedQuestionIds: [],
        currentIndex: 0,
      },
    }
    const { rerender } = render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={FAILED} />)

    rerender(<ServerSessionLoader userId="u1" entry={fresh} runner={RUNNER} />)

    expect(quizProps.current?.initialAnswers).toEqual({
      q2: { selectedOptionId: 'c', responseTimeMs: 9 },
    })
    expect(quizProps.current?.initialIndex).toBe(0)
  })

  it('shows the newest error text and an enabled button when the retry fails again', async () => {
    const { rerender } = render(<ServerSessionLoader userId="u1" entry={ENTRY} runner={FAILED} />)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    rerender(<ServerSessionLoader userId="u1" entry={ENTRY} runner={{ error: 'Still failing' }} />)

    expect(screen.getByRole('alert')).toHaveTextContent('Still failing')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })

  const INVIGILATOR = 'If the exam does not open, contact your invigilator.'

  it('tells an internal-exam student to contact the invigilator when the questions cannot load', () => {
    render(
      <ServerSessionLoader
        userId="u1"
        entry={{ ...ENTRY, mode: 'internal_exam', timeLimitSeconds: 600 }}
        runner={FAILED}
      />,
    )

    expect(screen.getByText(INVIGILATOR)).toBeVisible()
  })

  it.each(['mock_exam', 'vfr_rt_exam', 'quick_quiz'] as const)(
    'does not mention the invigilator for a %s session',
    (mode) => {
      render(<ServerSessionLoader userId="u1" entry={{ ...ENTRY, mode }} runner={FAILED} />)

      expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
      expect(screen.queryByText(INVIGILATOR)).not.toBeInTheDocument()
    },
  )
})
