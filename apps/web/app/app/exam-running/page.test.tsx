import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SESSION_ID = '00000000-0000-4000-a000-0000000000a1'
const { mockGetId, mockRedirect, mockRpc, state } = vi.hoisted(() => ({
  mockGetId: vi.fn(),
  mockRedirect: vi.fn(),
  mockRpc: vi.fn(),
  state: { row: null as Record<string, unknown> | null },
}))

// Any quiz_sessions read chain resolves to the current `state.row` (single-row and list forms).
function chain(): unknown {
  const done = (single: boolean) =>
    Promise.resolve({ data: single ? state.row : state.row ? [state.row] : [], error: null })
  return new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') {
          return (res: (v: unknown) => void, rej: (e: unknown) => void) =>
            done(false).then(res, rej)
        }
        if (prop === 'single' || prop === 'maybeSingle') return () => done(true)
        return () => chain()
      },
    },
  )
}

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({ from: () => chain(), rpc: mockRpc }),
}))
vi.mock('@/lib/queries/live-internal-exam', () => ({ getLiveInternalExamId: mockGetId }))
vi.mock('next/navigation', () => ({ redirect: mockRedirect }))
vi.mock('@/lib/auth/require-auth-user', () => ({
  requireAuthUser: async () => ({ id: 'u1', email: null }),
}))
vi.mock('../_components/sign-out-button', () => ({
  SignOutButton: () => <button type="button">Sign out</button>,
}))

import ExamRunningPage from './page'

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()
const withinTime = { started_at: ago(10), time_limit_seconds: 3600, extra_seconds: 0 }
const overdue = { started_at: ago(3600 + 600), time_limit_seconds: 3600, extra_seconds: 0 }

describe('ExamRunningPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.row = withinTime
    mockRedirect.mockImplementation((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`)
    })
  })

  it('tells the student an exam is running and shows how to get help', async () => {
    mockGetId.mockResolvedValue(SESSION_ID)

    render(await ExamRunningPage())

    expect(screen.getByText('You have an exam running.')).toBeInTheDocument()
    expect(
      screen.getByText('If the exam does not open, contact your invigilator.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  })

  it('links the Return to exam button to the live exam session', async () => {
    mockGetId.mockResolvedValue(SESSION_ID)

    render(await ExamRunningPage())

    const control = screen.getByRole('link', { name: 'Return to exam' })
    expect(control.getAttribute('href')).toBe(`/app/quiz/session/${SESSION_ID}`)
  })

  it('passes an AbortSignal to the lookup', async () => {
    mockGetId.mockResolvedValue(SESSION_ID)

    await ExamRunningPage()

    expect(mockGetId.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal)
  })

  it('redirects to the dashboard when no exam is live', async () => {
    mockGetId.mockResolvedValue(null)

    await expect(ExamRunningPage()).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(mockRedirect).toHaveBeenCalledWith('/app/dashboard')
  })

  it('throws when the lookup fails', async () => {
    mockGetId.mockRejectedValue(new Error('Failed to check the live exam'))

    await expect(ExamRunningPage()).rejects.toThrow('Failed to check the live exam')
    expect(mockRedirect).not.toHaveBeenCalled()
  })

  describe('#2207: overdue attempt', () => {
    it('offers to show the result when the exam time is over', async () => {
      mockGetId.mockResolvedValue(SESSION_ID)
      state.row = overdue

      const { container } = render(await ExamRunningPage())

      expect(screen.getByText('Your exam time is over.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Show my result' })).toBeInTheDocument()
      const form = container.querySelector('form')
      expect(form?.querySelector(`input[value="${SESSION_ID}"]`)).not.toBeNull()
    })

    it('does not write while rendering an overdue attempt', async () => {
      mockGetId.mockResolvedValue(SESSION_ID)
      state.row = overdue

      render(await ExamRunningPage())

      expect(mockRpc).not.toHaveBeenCalledWith('complete_overdue_exam_session', expect.anything())
      expect(mockRedirect).not.toHaveBeenCalled()
    })

    it('shows no result button while the exam is still within its time', async () => {
      mockGetId.mockResolvedValue(SESSION_ID)

      render(await ExamRunningPage())

      expect(screen.queryByRole('button', { name: 'Show my result' })).toBeNull()
      expect(screen.getByText('You have an exam running.')).toBeInTheDocument()
    })

    it('treats an extension that moves the deadline past now as not overdue', async () => {
      mockGetId.mockResolvedValue(SESSION_ID)
      state.row = { started_at: ago(3600 + 600), time_limit_seconds: 3600, extra_seconds: 1800 }

      render(await ExamRunningPage())

      expect(screen.queryByRole('button', { name: 'Show my result' })).toBeNull()
      expect(screen.getByText('You have an exam running.')).toBeInTheDocument()
    })

    it('treats an attempt with no time limit as not overdue', async () => {
      mockGetId.mockResolvedValue(SESSION_ID)
      state.row = { started_at: ago(86_400), time_limit_seconds: null, extra_seconds: 0 }

      render(await ExamRunningPage())

      expect(screen.queryByRole('button', { name: 'Show my result' })).toBeNull()
      expect(screen.getByText('You have an exam running.')).toBeInTheDocument()
    })
  })
})
